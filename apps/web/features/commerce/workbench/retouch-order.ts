import {
  lastRetouchAttempt,
  garmentSlotFrame,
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

// The reference-only proof drops out of the delivered slots. Its target
// angle still needs a check even when the original was labelled "front".
export function garmentProofCheck(plan: CommercePlan) {
  const r = plan.retouch;
  if (!r?.goal.apparel) return;
  const { goal } = r;
  const angle = goal.apparel?.modules.find((m) => m.id === 'angles' && m.kind === 'ai');
  const notes: string[] = [];
  if (r.stage === 'preview' && hasUnconfirmedView(plan)) {
    const slot = plan.slots.find((s) => s.id === r.sampleId);
    const frame = garmentSlotFrame(plan.apparel, slot, plan.brief.description);
    if (frame?.trousers) notes.push('先核对后袋或前门襟，防止裤子翻面。裤脚逐只检查卷边和长短。');
    else if (frame?.coat) notes.push('从领口到下摆数主襟扣，袋盖扣和袖口扣分开核对。确认开合和带尾位置。');
    else if (frame?.hem === 'natural' || frame?.hem === 'designed')
      notes.push('沿真实裙边核对开衩和拖尾，风吹或手提造成的空隙不能证明剪裁。');
    else if (frame?.kind === 'top') notes.push('先看吊坠末端与印花的边界，单侧装饰不要复制到另一面。');
  }
  if (angle?.kind === 'ai' && (angle.slotId === r.sampleId || r.guideSlotIds.includes(angle.slotId))) {
    const slot = goal.slots.find((s) => s.id === angle.slotId);
    const frame = garmentSlotFrame(
      goal.apparel,
      slot,
      goal.brief.description,
      r.version === 1 ? undefined : r.version,
    );
    if (frame?.oblique && frame.support === 'volume' && frame.kind !== 'bottom') {
      notes.push(
        frame.coat
          ? '斜侧图请核对领口里布的颜色和范围、袖口收边与扣件。看不清时请补拍侧面。'
          : '斜侧图请核对近侧收边和单侧装饰，未拍到的内侧不宜作为商品依据。',
      );
    }
  }
  return notes.join('');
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
