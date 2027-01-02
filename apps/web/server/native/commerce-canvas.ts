import {
  garmentAllowsOriginal,
  type CommerceApparel,
  type CommerceSlot,
} from "@zimage/domain";
import {
  isImageModel,
  type ProviderImageInput,
} from "../../../../supabase/functions/_shared/image-providers.ts";
import { service, transaction } from "./database.ts";

type CanvasClaim = {
  action: string;
  generationId: string;
  batchId: string;
  userId: string;
  sessionId: string;
  provider: string;
  model: string;
  params: Pick<
    ProviderImageInput,
    "aspectRatio" | "resolution" | "targetWidth" | "targetHeight"
  > & {
    referenceIds?: string[];
  };
};

// Use the exact purchased revision, including preview and accepted shots.
// Prompt text, mutable task revisions and browser geometry are not evidence.
export async function resolveGeometry(
  claim: CanvasClaim,
  signal: AbortSignal,
): Promise<ProviderImageInput["canvas"]> {
  const { params } = claim;
  const ids = params.referenceIds;
  if (
    claim.action !== "process" ||
    claim.provider !== "openai" ||
    !isImageModel(claim.model) ||
    params.aspectRatio !== "3:4" ||
    params.resolution !== "1K" ||
    params.targetWidth !== undefined ||
    params.targetHeight !== undefined ||
    !ids?.length
  )
    return;

  signal.throwIfAborted();
  const record = await transaction(service, async (db) => {
    signal.throwIfAborted();
    await db.query("set local statement_timeout='2500ms'");
    const result = await db.query<{
      apparel: CommerceApparel;
      slot: CommerceSlot;
    }>(
      `select v.plan->'apparel' as apparel, slot
       from public.commerce_run_items i
       join public.commerce_runs r on r.id=i.run_id and r.task_id=i.task_id
       join public.commerce_revisions v on v.task_id=r.task_id and v.revision=r.revision
       join public.commerce_tasks t on t.id=i.task_id
       join lateral jsonb_array_elements(v.plan->'slots') slot on slot->>'id'=i.slot_id::text
       where i.generation_id=$1 and i.batch_id=$2 and t.user_id=$3 and t.session_id=$4
         and v.plan->>'scene'='apparel-catalog'`,
      [claim.generationId, claim.batchId, claim.userId, claim.sessionId],
    );
    return result.rows.length === 1 ? result.rows[0] : undefined;
  });
  signal.throwIfAborted();
  if (!record) return;
  const { apparel, slot } = record;
  if (
    (apparel?.presentation?.version === 20 ||
      apparel?.presentation?.version === 21 ||
      apparel?.presentation?.version === 22 ||
      apparel?.presentation?.version === 23 ||
      apparel?.presentation?.version === 24 ||
      apparel?.presentation?.version === 25 ||
      apparel?.presentation?.version === 26 ||
      apparel?.presentation?.version === 27 ||
      apparel?.presentation?.version === 28 ||
      apparel?.presentation?.version === 29 ||
      apparel?.presentation?.version === 30 ||
      apparel?.presentation?.version === 31 ||
      apparel?.presentation?.version === 32 ||
      apparel?.presentation?.version === 33) &&
    !apparel.logoReferenceId &&
    Array.isArray(apparel.modules) &&
    slot?.provider === claim.provider &&
    slot.model === claim.model &&
    slot.aspectRatio === params.aspectRatio &&
    slot.resolution === params.resolution &&
    slot.referenceIds?.length === ids.length &&
    ids.every((id, i) => slot.referenceIds[i] === id) &&
    garmentAllowsOriginal(apparel, slot)
  )
    return "1056x1408";
}
