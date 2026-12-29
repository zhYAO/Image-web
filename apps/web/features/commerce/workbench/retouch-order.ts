import {
  lastRetouchAttempt,
  applyRetouch,
  commerceSaveSchema,
  type CommerceGateway,
  type CommercePlan,
  type CommerceTask,
} from '@zimage/domain';

export function hasUnconfirmedView(plan?: CommercePlan) {
  return !!plan?.retouch?.goal.apparel?.presentation?.inputs.some(
    (p) => !p.extract && (p.view === 'auto' || p.view === 'worn'),
  );
}

export function retouchRemainder(task: CommerceTask) {
  const proof = task.retouch;
  if (!proof) return [];
  // A failed first attempt is still a purchase. It has its own retry UI.
  const attempted = new Set(task.slots.filter((s) => lastRetouchAttempt(task, s.id)).map((s) => s.id));
  for (const pick of task.selections)
    if (pick.compatibilityHash === task.slotHashes[pick.slotId]) attempted.add(pick.slotId);
  if (proof.stage === 'accepted') attempted.add(proof.sampleId);
  return task.slots.map((s) => s.id).filter((id) => !attempted.has(id));
}

export function proofSelection(task: CommerceTask) {
  const proof = task.retouch;
  if (
    proof?.stage !== 'preview' ||
    task.archived ||
    task.packageOrderId ||
    task.runs.some((r) =>
      r.items.some((i) => i.needsReview || i.status === 'pending' || i.status === 'processing'),
    )
  )
    return;
  const pick = task.selections.find((s) => s.slotId === proof.sampleId);
  const last = task.runs
    .filter((r) => r.revision <= task.revision)
    .flatMap((r) => r.items)
    .filter((item) => item.slotId === proof.sampleId)
    .at(-1);
  if (
    !pick ||
    !last ||
    last.status !== 'succeeded' ||
    last.expired ||
    !last.assetExpiresAt ||
    !(Date.parse(last.assetExpiresAt) > Date.now()) ||
    pick.generationId !== last.generationId ||
    pick.compatibilityHash !== last.compatibilityHash ||
    pick.compatibilityHash !== task.slotHashes[pick.slotId]
  )
    return;
  return pick;
}

// Only opaque request IDs survive a reload. The server still verifies the
// current task, revision, choice and asset under lock before it accepts a save.
function approvalId(key: string) {
  const name = 'zimage:approve:' + key;
  const existing = sessionStorage.getItem(name);
  if (existing) return existing;
  const id = crypto.randomUUID();
  sessionStorage.setItem(name, id);
  if (sessionStorage.getItem(name) !== id) throw Error('无法保存确认编号，请检查浏览器存储。');
  return id;
}
export async function adoptionInput(
  gateway: CommerceGateway,
  task: CommerceTask,
  reviewed: NonNullable<ReturnType<typeof proofSelection>>,
) {
  const pick = proofSelection(task);
  if (
    !pick ||
    pick.slotId !== reviewed.slotId ||
    pick.generationId !== reviewed.generationId ||
    pick.compatibilityHash !== reviewed.compatibilityHash ||
    pick.version !== reviewed.version
  )
    throw Error('当前选图已经变化或失效，请刷新后重新核对。');
  const key = [task.id, task.revision, pick.generationId, pick.version].join(':');
  const requestId = approvalId(key);
  const reference = task.retouch!.guideSlotIds.length
    ? await gateway.promote(task.id, {
        requestId: approvalId('ref:' + key),
        generationId: pick.generationId,
      })
    : undefined;
  if (!proofSelection(task)) throw Error('美化图已失效，请补图或改用原片。');
  const plan = applyRetouch(task, {
    taskId: task.id,
    revision: task.revision,
    generationId: pick.generationId,
    selectionVersion: pick.version,
    ...(reference && { referenceId: reference.id }),
  });
  return commerceSaveSchema.parse({ requestId, expectedRevision: task.revision, plan });
}
