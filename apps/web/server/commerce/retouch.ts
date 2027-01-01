import { isDeepStrictEqual } from 'node:util';
import {
  GARMENT_PHOTO_VERSION,
  lastRetouchAttempt,
  retouchEvidenceProblem,
  retouchRoute,
  type CommercePlan,
  type CommerceSubmit,
  type CommerceTask,
} from '@zimage/domain';
import { ApiRouteError } from '../api-error';

function conflict(): never {
  throw new ApiRouteError({
    code: 'conflict',
    status: 409,
    retryable: false,
    message: '商品、选图或购买状态已变化，请刷新原任务后重新核对。',
  });
}
export function retouchPaused(): never {
  throw new ApiRouteError({
    code: 'service_not_ready',
    status: 503,
    retryable: false,
    message: '先美化功能尚未开放或已暂停。已有图片仍可查看和下载。',
  });
}

function requireEvidence(r: NonNullable<CommercePlan['retouch']>) {
  const message = retouchEvidenceProblem(r.goal);
  if (message) throw new ApiRouteError({ code: 'bad_request', status: 400, retryable: false, message });
}

// Old plans must still parse and replay. For a fresh write the client cannot
// choose an older edition by supplying an internally consistent projection.
export function guardGarmentPreview(plan: CommercePlan, current?: CommerceTask, hash?: string) {
  const r = plan.retouch;
  if (r?.stage !== 'preview' || !r.goal.apparel) conflict();
  requireEvidence(r);
  const prior = current?.retouch;
  const camera = r.goal.apparel.presentation?.version;
  const sameCamera = !!camera && prior?.goal.apparel?.presentation?.version === camera;
  // Only a persisted proof on this very task can keep an older camera.
  if (camera !== GARMENT_PHOTO_VERSION && (!sameCamera || prior?.stage !== 'preview')) conflict();
  const reuse =
    sameCamera &&
    prior?.stage === 'preview' &&
    prior.goal.apparel &&
    prior.mode === r.mode &&
    prior.sampleId === r.sampleId &&
    prior.version === r.version &&
    hash &&
    current?.slotHashes[r.sampleId] === hash;
  if (reuse && isDeepStrictEqual(prior, r)) return;
  let route;
  try {
    route = retouchRoute(r.goal, r.mode, reuse ? prior : undefined);
  } catch {
    conflict();
  }
  if ((!reuse && r.version !== route.edition) || !isDeepStrictEqual(r.guideSlotIds, route.guided)) conflict();
}

// The source link belongs to the server's promotion service. An arbitrary
// upload, even an identical file name or a user-supplied asset URL, is not it.
export function retouchAssets(
  plan: CommercePlan,
  rows: { id: string; source_generation_id?: string | null }[],
) {
  const r = plan.retouch;
  const original = r?.goal ?? plan;
  // Studio 7 and 8 are set recipes that include a paid cover. A copied
  // goal is a valid draft, but cannot be saved as a stand-alone direct order.
  if ((original.editor?.direction?.styling ?? 0) >= 7 && r?.mode !== 'first') conflict();
  if (!r) return;
  requireEvidence(r);
  const originals = [...r.goal.brief.productReferenceIds, ...r.goal.brief.styleReferenceIds];
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (originals.some((id) => byId.get(id)?.source_generation_id !== null)) conflict();
  if (
    r.stage === 'accepted' &&
    r.referenceId &&
    byId.get(r.referenceId)?.source_generation_id !== r.generationId
  )
    conflict();
}

function inactive(task: CommerceTask) {
  return (
    task.archived ||
    task.packageOrderId ||
    task.runs.some((r) =>
      r.items.some((i) => i.needsReview || i.status === 'pending' || i.status === 'processing'),
    )
  );
}
function proofSource(
  task: CommerceTask,
  r: Extract<NonNullable<CommercePlan['retouch']>, { stage: 'accepted' }>,
) {
  const last = task.runs
    .filter((run) => run.revision <= r.revision)
    .flatMap((run) => run.items)
    .filter((item) => item.slotId === r.sampleId)
    .at(-1);
  if (
    !last ||
    last.generationId !== r.generationId ||
    last.status !== 'succeeded' ||
    last.expired ||
    last.needsReview ||
    !last.assetExpiresAt ||
    !(Date.parse(last.assetExpiresAt) > Date.now())
  )
    conflict();
  if (task.revision === r.revision || r.mode === 'first') {
    const pick = task.selections.find((v) => v.slotId === r.sampleId);
    if (
      !pick ||
      pick.version !== r.selectionVersion ||
      pick.generationId !== r.generationId ||
      pick.compatibilityHash !== last.compatibilityHash ||
      task.slotHashes[r.sampleId] !== last.compatibilityHash
    )
      conflict();
  }
}

// Old committed receipts may omit this map. A fresh guided night preview
// requires the live reference metadata returned by get, including its guide
// after adoption. Already admitted request IDs bypass this purchase guard.
function requireLiveInputs(task: CommerceTask, references: string[]) {
  const dates = task.referenceExpiresAt;
  const r = task.retouch;
  if (!dates && !(r?.goal.editor?.direction?.styling === 21 && r.guideSlotIds.length)) return;
  const now = Date.now();
  for (const id of references) {
    const expires = dates?.[id];
    if (!expires || !(Date.parse(expires) > now))
      throw new ApiRouteError({
        code: 'asset_expired',
        status: 410,
        retryable: false,
        message: '原片或参考图已过期或不可用，请补图后再确认。已购结果仍可下载。',
      });
  }
}

// The transaction repeats these checks under the task lock. A prior save
// with the same request id is recovered before entering this guard.
export function guardAdoption(task: CommerceTask, plan: CommercePlan, expectedRevision: number) {
  const r = plan.retouch;
  if (
    r?.stage !== 'accepted' ||
    inactive(task) ||
    expectedRevision !== task.revision ||
    r.taskId !== task.id ||
    r.revision !== task.revision ||
    task.retouch?.stage !== 'preview'
  )
    conflict();
  const { version, mode, sampleId, goal, guideSlotIds, approvedOriginalIds } = r;
  const expected = {
    version,
    mode,
    sampleId,
    goal,
    guideSlotIds,
    stage: 'preview',
    ...(approvedOriginalIds && { approvedOriginalIds }),
  };
  if (!isDeepStrictEqual(expected, task.retouch)) conflict();
  requireEvidence(r);
  proofSource(task, r);
  requireLiveInputs(task, [...goal.brief.productReferenceIds, ...goal.brief.styleReferenceIds]);
}

export function guardPurchase(task: CommerceTask, input: CommerceSubmit) {
  const r = task.retouch;
  const intent = input.retouch;
  if (
    !r ||
    !intent ||
    inactive(task) ||
    r.stage !== intent.stage ||
    input.revision !== task.revision ||
    !input.slotIds.length ||
    new Set(input.slotIds).size !== input.slotIds.length
  )
    conflict();
  requireEvidence(r);
  if (r.stage === 'accepted') {
    if (task.id !== r.taskId || task.revision !== r.revision + 1 || input.slotIds.includes(r.sampleId))
      conflict();
    proofSource(task, r);
  }
  for (const id of input.slotIds) {
    const slot = task.slots.find((s) => s.id === id);
    if (!slot) conflict();
    requireLiveInputs(task, slot.referenceIds);
    const last = lastRetouchAttempt(task, id);
    if (input.recreate) {
      if (
        input.slotIds.length !== 1 ||
        !last ||
        last.generationId !== intent.previousGenerationId ||
        (last.status === 'failed' && !last.canRetry)
      )
        conflict();
    } else if (
      last ||
      intent.previousGenerationId ||
      task.selections.some((s) => s.slotId === id && s.compatibilityHash === task.slotHashes[id])
    )
      conflict();
  }
}
