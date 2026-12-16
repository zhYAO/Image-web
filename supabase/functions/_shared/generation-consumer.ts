export type ClaimOutcome = 'processed' | 'idle' | 'failed';

const CLAIM_WINDOW_MS = 12_000;

// Never lengthen a lease intake window or put four image buffers in one isolate.
// A helper has no helper of its own. A full root may signal once at intake and
// once on release if it is too late to refill its own lanes (e.g. image 5 of 5).
export function createGenerationAssist(wake: (session: string) => void, now = () => performance.now()) {
  const deadline = now() + CLAIM_WINDOW_MS;
  const seen = new Set<string>();
  let active: string | undefined;
  let released = false;
  return {
    claimed(session: string) {
      if (active) return;
      if (seen.has(session)) {
        active = session;
        wake(session);
      } else seen.add(session);
    },
    completed(session: string) {
      if (active !== session || released || now() < deadline) return;
      released = true;
      wake(session);
    },
  };
}

// The SQL claim RPC remains the sole admission point, including for helpers.
// This is only a best-effort, non-retrying wake. Cron covers missed wakes.
export async function dispatchGenerationAssist({
  url, apiKey, secret, pending, helper, fetcher = fetch,
}: {
  url?: string; apiKey?: string | null; secret: string; pending: () => Promise<boolean>;
  helper: boolean; fetcher?: typeof fetch;
}) {
  if (helper || !apiKey || !secret || !url || !/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(url)) return false;
  try {
    if (!await pending()) return false;
    const response = await fetcher(`${new URL(url).origin}/functions/v1/generation-worker?assist=1`, {
      method: 'POST', redirect: 'error', body: '{}', signal: AbortSignal.timeout(120_000),
      headers: {
        'content-type': 'application/json', apikey: apiKey,
        'x-worker-secret': secret, 'x-zimage-assist': '1',
      },
    });
    await response.body?.cancel();
    return response.ok;
  } catch { return false; }
}

// Leave a full per-claim execution budget and room for the last claim RPC.
export async function consumeGenerationQueue(runOne: () => Promise<ClaimOutcome>) {
  const latestStart = performance.now() + CLAIM_WINDOW_MS;
  async function consumeLane() {
    let processed = 0;
    do {
      const result = await runOne();
      if (result === 'failed') return { processed, failed: true };
      if (result === 'idle') break;
      processed++;
    } while (processed < 4 && performance.now() < latestStart);
    return { processed, failed: false };
  }
  const lanes = await Promise.all([consumeLane(), consumeLane()]);
  return {
    processed: lanes.reduce((sum, lane) => sum + lane.processed, 0),
    failed: lanes.some(lane => lane.failed),
  };
}
