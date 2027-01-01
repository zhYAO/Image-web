import { setTimeout as delay } from "node:timers/promises";
import {
  generationQueueRpc,
  parseClaim,
  processClaim,
} from "../../../supabase/functions/_shared/generation-runner.ts";
import {
  parseClaim as cleanupClaim,
  processCleanup,
} from "../../../supabase/functions/_shared/cleanup-runner.ts";
import { database, service, transaction } from "../server/native/database.ts";
import { nativeAdmin } from "../server/native/client.ts";
import { resolveGeometry } from "../server/native/commerce-canvas.ts";
import { purgeUnlinked } from "../server/native/storage.ts";
import { providerEnabled } from "../server/native/relay.ts";

const admin = nativeAdmin();
let stopping = false;
let wake = () => {};
let nextCleanup = 0;
let nextPrune = 0;

async function generation() {
  if (!providerEnabled()) return false;
  const claim = parseClaim(
    await generationQueueRpc(admin, "claim_image_generation"),
  );
  if (!claim) return false;
  if (claim.action === "archive") {
    await generationQueueRpc(admin, "archive_image_message", {
      p_message_id: claim.messageId,
    });
    return true;
  }
  const timings = {};
  const result = await processClaim(
    admin,
    claim,
    { resolveGeometry },
    undefined,
    timings,
  );
  console.log(
    JSON.stringify({
      queue: "generation",
      id: claim.generationId,
      action: result.action,
      code: result.code,
      timings,
    }),
  );
  return true;
}

async function cleanup() {
  if (Date.now() < nextCleanup) return false;
  if (Date.now() >= nextPrune) {
    const { error } = await admin.rpc("prune_preview_usage");
    if (error) throw new Error("preview_prune_failed");
    await transaction(service, async (db) => {
      await db.query("delete from auth.sessions where not_after<=now()");
      await db.query("delete from auth.challenges where expires_at<=now()");
    });
    nextPrune = Date.now() + 300000;
  }
  await purgeUnlinked();
  const { data, error } = await admin.rpc("claim_cleanup_work");
  if (error) throw new Error("cleanup_claim_failed");
  const claim = cleanupClaim(data);
  if (!claim) {
    nextCleanup = Date.now() + 30000;
    return false;
  }
  const result = await processCleanup(admin, claim, 110000);
  console.log(
    JSON.stringify({
      queue: "cleanup",
      id: claim.jobId,
      action: result.action,
      kind: claim.jobType,
    }),
  );
  if (result.action === "dead" || result.action === "retry")
    nextCleanup = Date.now() + 10000;
  return true;
}

async function run() {
  if (process.env.ZIMAGE_BACKEND !== "native")
    throw new Error("native_backend_required");
  const once = process.argv.includes("--once");
  const listener = await database().connect();
  const stop = () => {
    stopping = true;
    wake();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  let notified = false;
  listener.on("notification", () => {
    notified = true;
    wake();
  });
  listener.on("error", () => {
    process.exitCode = 1;
    stop();
  });
  try {
    // One worker and one live generation at a time on this shared machine.
    // LISTEN only reduces latency. Polling, leases and checkpoints are durable.
    const { rows } = await listener.query(
      "select pg_try_advisory_lock(hashtextextended('zimage-native-worker',0)) as acquired",
    );
    if (!rows[0].acquired) throw new Error("worker_already_active");
    await listener.query("listen zimage_generation");
    do {
      notified = false;
      let progress = false;
      for (const task of [cleanup, generation]) {
        if (stopping) break;
        try {
          progress = (await task()) || progress;
        } catch {
          console.error(
            `[native] ${task === cleanup ? "cleanup" : "generation"} worker step failed`,
          );
          if (once) process.exitCode = 1;
          else await delay(2500);
        }
      }
      if (once || stopping) break;
      if (!progress && !notified)
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 10000);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
    } while (!stopping);
  } finally {
    listener.release(true);
    await database().end();
  }
}

run().catch(() => {
  console.error("[native] worker unavailable");
  process.exitCode = 1;
});
