import {
  lastRetouchAttempt,
  usesNightCoverProjection,
  garmentSlotFrame,
  frontPanelNotes,
  wornPhoto,
  garmentPrintConfirmed,
  mentionsGarmentPrint,
  mentionsGarmentPattern,
  applyRetouch,
  commerceSaveSchema,
  type CommerceGateway,
  type CommercePlan,
  type CommerceTask,
} from '@zimage/domain';
import type { Photo } from './draft';

export function nightProofCheck(plan?: CommercePlan) {
  const r = plan?.retouch;
  if (!r || r.stage !== 'preview') return;
  const main = r.goal.slots.find((s) => s.id === r.sampleId);
  if (
    r.goal.slots.some((s) => r.guideSlotIds.includes(s.id) && usesNightCoverProjection(s.shoot, main?.shoot))
  )
    return '暗场远景会沿用首图的水平机位与比例，重新布景和打光。请先看顶部是否只露窄边、底部是否贴地，体型和标识是否与原片一致。若有偏差，请勿采用。';
}

export function hasUnconfirmedView(plan?: CommercePlan) {
  return !!plan?.retouch?.goal.apparel?.presentation?.inputs.some(
    (p) => !p.extract && (p.view === 'auto' || p.view === 'worn'),
  );
}

export function checkGarmentPrint(plan: CommercePlan) {
  const goal = plan.retouch?.goal;
  return (
    goal?.apparel?.presentation?.inputs.some(garmentPrintConfirmed) ||
    ((goal?.apparel?.presentation?.version ?? 0) >= 19 ? mentionsGarmentPattern : mentionsGarmentPrint)(
      [
        goal?.apparel?.productName,
        goal?.brief.facts,
        goal?.brief.description,
        plan.slots[0]?.instruction,
        ...((goal?.apparel?.presentation?.version ?? 0) >= 19 ? goal!.slots.map((s) => s.instruction) : []),
      ].join('。'),
    )
  );
}

export function needsGarmentComparison(plan: CommercePlan) {
  const p = plan.retouch?.goal.apparel?.presentation;
  return (
    !!p &&
    p.version >= 18 &&
    (p.inputs.some((photo) => wornPhoto(photo) || photo.view === 'auto') || checkGarmentPrint(plan))
  );
}

// In the editor, the picker still displays excluded uploads. On a saved
// task, only the references included in that task are numbered.
function wornSource(plan: CommercePlan, index: number, photos?: readonly Photo[]) {
  const p = plan.apparel?.presentation;
  const source = p?.inputs[index];
  if (
    !p ||
    p.version < 24 ||
    !source?.onBody ||
    source.extract ||
    (source.view !== 'front' && source.view !== 'side' && !(source.view === 'back' && p.version >= 29))
  )
    return;
  const i = photos
    ? photos
        .filter((photo) => photo.role === 'product')
        .findIndex((photo) => photo.id === source.id && photo.purpose !== 'excluded')
    : index;
  if (i < 0) return;
  return { view: source.view, label: '图 ' + (i + 1) + ' 的穿搭细节' };
}

// The reference-only proof drops out of the delivered slots. Its target
// angle still needs a check even when the original was labelled "front".
export function garmentProofCheck(plan: CommercePlan, photos?: readonly Photo[]) {
  const r = plan.retouch;
  if (!r?.goal.apparel) return;
  const { goal } = r;
  const angle = goal.apparel?.modules.find((m) => m.id === 'angles' && m.kind === 'ai');
  const notes: string[] = [];
  if (r.stage === 'preview' && (hasUnconfirmedView(plan) || needsGarmentComparison(plan))) {
    const slot = plan.slots.find((s) => s.id === r.sampleId);
    const frame = garmentSlotFrame(
      plan.apparel,
      slot,
      plan.brief.description,
      slot?.retouch?.version,
      plan.brief.facts,
    );
    const back = frame?.view === 'back' || frame?.sideFacing === 'back';
    const source = frame?.wear && wornSource(plan, frame.index, photos);
    const observed = frame?.wear && plan.apparel?.presentation?.inputs[frame.index]?.wornDetails;
    if (frame?.trousers)
      notes.push(
        back
          ? '核对后腰标、后袋、侧缝与两只裤脚的遮挡和翻边，防止翻到正面。'
          : '先核对后袋或前门襟，防止裤子翻面。裤脚逐只检查卷边和长短。',
      );
    else if (frame?.kind === 'bottom')
      notes.push('核对腰头、侧缝与下摆的走向和长度，检查前后遮挡与真实开衩。');
    else if (frame?.kind === 'set') notes.push('对照实拍逐件核对套装的件数、边界和层次。');
    else if (frame?.setup?.wrap) notes.push('顺着绕披方向核对包边与叠褶，垂下的披布不能变成袖口。');
    else if (back) notes.push('核对后领、肩线、背部图案和下摆。侧后方只核对露出的部分，不能展开成整背。');
    else if (frame?.view === 'side')
      notes.push('核对近侧衣片、袖口与侧缝，不能添加被挡住的扣件或另一侧的装饰。');
    else if (frame?.pose === 'front') {
      notes.push('沿领口到下摆核对前襟开合、明扣在哪一侧，再分别核对两只袖口的卷边。');
      if ((plan.apparel?.presentation?.version ?? 0) >= 29)
        notes.push('分别看左右胸口和腰间，核对每片袋盖与袋扣的位置，袋扣不要算入前襟。');
      if (source?.view === 'front') {
        const missing = [];
        if (!observed?.placket) missing.push('前襟');
        if (!observed?.leftCuff && !observed?.rightCuff) missing.push('两侧袖口');
        else if (!observed.leftCuff) missing.push('画面左袖');
        else if (!observed.rightCuff) missing.push('画面右袖');
        if (missing.length)
          notes.push('若开合或翻面容易看错，可在' + source.label + '中标明' + missing.join('和') + '。');
      } else notes.push('若不符，请在拍摄要求中补充后重新核对。');
    } else if (frame?.coat) notes.push('从领口到下摆数主襟扣，袋盖扣和袖口扣分开核对。确认开合和带尾位置。');
    else if (
      frame?.kind === 'dress' &&
      /吊带|肩带|slip dress|straps?\b/iu.test(plan.apparel?.productName ?? '') &&
      !/无肩带|无吊带|抹胸|strapless/iu.test(plan.apparel?.productName ?? '')
    )
      notes.push('核对肩带宽度与接点，不应新添调节扣。垂领处不能多出后领，开衩要有真实收边。');
    else if (frame?.hem === 'natural' || frame?.hem === 'designed')
      notes.push('沿真实裙边核对开衩和拖尾，风吹或手提造成的空隙不能证明剪裁。');
    else if (frame?.kind === 'top')
      notes.push(
        checkGarmentPrint(plan)
          ? '若有配饰，先看眼镜、吊坠与印花的边界，再核对单侧装饰。'
          : '检查领边、肩线、袖口与下摆的位置，单侧装饰不要复制到另一面。',
      );
    if (observed?.placket)
      notes.push(
        '前襟应' +
          { open: '从上到下敞开', closed: '按原扣位闭合', partial: '仅部分扣合' }[observed.placket] +
          '。',
      );
    const panels = frontPanelNotes(observed);
    if (panels) notes.push(panels + '请将袋扣与门襟扣分开核对。');
    const leftHidden = observed?.leftCuff === 'tucked';
    const rightHidden = observed?.rightCuff === 'tucked';
    if (leftHidden || rightHidden)
      notes.push(
        leftHidden && rightHidden
          ? '两侧都只见弯肘，肘下应直接露出背景。'
          : (leftHidden ? '画面左侧' : '画面右侧') + '只见弯肘，另一侧按实拍单独核对袖缘。',
      );
    else if (observed?.leftCuff || observed?.rightCuff)
      notes.push('按画面左右核对袖口的正反面、颜色和可见范围。');
    if (observed?.facing)
      notes.push('衣身应朝画面' + (observed.facing === 'left' ? '左' : '右') + '方，核对近侧与远侧的遮挡。');
    if (frame?.pose === 'settle') {
      if (source && source.view !== 'back' && frame.hem === 'natural' && !observed?.hemLifted)
        notes.push('若实拍时裙边离地，可在' + source.label + '中标明裙摆被提起或吹起。');
      notes.push('检查松手后的垂坠和层次。若裙角仍悬在空中或真实裙片被抹平，请勿采用。');
    }
    if (frame?.pose === 'rear') {
      notes.push('对照两侧弯肘和肩袖条带。已露出的袖缘要保留，没拍到的袖口若被补画，请勿采用。');
      if (source?.view === 'back' && (!observed?.leftCuff || !observed?.rightCuff))
        notes.push('若前臂收在身前且只见弯肘，可在' + source.label + '中标明对应的一侧。');
    } else if (
      (goal.apparel?.presentation?.version ?? 0) >= 20 &&
      (frame?.kind === 'top' || frame?.coat) &&
      frame.pose !== 'front' &&
      frame.worn
    )
      notes.push('逐侧对照肩袖条带和袖口，未拍到的位置若出现新纹样，请勿采用。');
  }
  if (angle?.kind === 'ai' && (angle.slotId === r.sampleId || r.guideSlotIds.includes(angle.slotId))) {
    const slot = goal.slots.find((s) => s.id === angle.slotId);
    const frame = garmentSlotFrame(
      goal.apparel,
      slot,
      goal.brief.description,
      r.version === 1 ? undefined : r.version,
      goal.brief.facts,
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
  const { productReferenceIds, styleReferenceIds } = task.retouch!.goal.brief;
  const now = Date.now();
  if (
    [...productReferenceIds, ...styleReferenceIds].some(
      (id) => !(Date.parse(task.referenceExpiresAt?.[id] ?? '') > now),
    )
  )
    throw Error('原片或参考图已过期或无法核实，请刷新后再采纳。');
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
