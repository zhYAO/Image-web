import { z } from 'zod';
import type { CommercePlan, CommerceSlot, CommerceTarget, CommerceTask, Retouch } from './commerce';
import { garmentFrame, garmentSlotFrame } from './garment-photography';
import { retouchEvidenceProblem } from './garment-evidence';
export { retouchEvidenceProblem } from './garment-evidence';
import { garmentFinish } from './garment-retouch';
import {
  isGuidedNightEdition,
  isNightEdition,
  studioBase,
  usesCoverProjection,
  usesNightCoverProjection,
  usesRoomSeries,
  usesStagedCover,
} from './commerce-direction';
import { shotCamera, coloredNight, measuredNightRim } from './shot-planner';
import { resolveImageModel } from './model-registry';
import { MAX_APPAREL_REFERENCES, MAX_PRODUCT_REFERENCES } from './reference-image';

// Runs survive a revision. A commercial edit can inherit a paid image only
// when its compiled inputs, prompt, provider and output settings still match.
export function lastRetouchAttempt(task: CommerceTask, slotId: string) {
  return task.runs
    .filter((r) => r.revision <= task.revision)
    .flatMap((r) =>
      r.items.filter(
        (i) =>
          i.slotId === slotId &&
          (r.revision === task.revision || i.compatibilityHash === task.slotHashes[slotId]),
      ),
    )
    .at(-1);
}

export const retouchEdition = z.literal([2, 3, 4, 5, 6, 7, 8, 9, 10]);
export type RetouchEdition = z.infer<typeof retouchEdition>;
export const retouchPictureSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('sample'), neutral: z.boolean(), version: retouchEdition.optional() }),
  z.strictObject({ kind: z.literal('guide'), referenceId: z.uuid(), version: retouchEdition.optional() }),
]);
export const retouchSourceSchema = z.strictObject({
  taskId: z.uuid(),
  revision: z.number().int().positive(),
  generationId: z.uuid(),
  selectionVersion: z.number().int().nonnegative(),
  referenceId: z.uuid().optional(),
});
export type RetouchSource = z.infer<typeof retouchSourceSchema>;
export type RetouchMode = 'first' | 'reference';
export type RetouchRoute = {
  first?: string;
  guided: string[];
  warning?: string;
  edition: RetouchEdition;
};

function frameFor(plan: CommerceTarget, slot: CommerceSlot, edition?: RetouchEdition) {
  const part = plan.apparel?.modules.find((m) => m.kind === 'ai' && m.slotId === slot.id);
  if (part?.kind === 'ai' && plan.apparel?.presentation)
    return garmentFrame(
      plan.apparel,
      part.id,
      plan.brief.description ?? '',
      slot.instruction,
      edition,
      plan.brief.facts,
    );
}

function firstGarmentPart(a: NonNullable<CommerceTarget['apparel']>) {
  const whole = a.modules.filter((m) => m.kind === 'ai' && (m.id === 'hero' || m.id === 'angles'));
  return whole.find((m) => m.id === 'hero') ?? whole[0];
}

function apparelRoute(plan: CommerceTarget, mode: RetouchMode, previous?: Retouch['version']): RetouchRoute {
  const a = plan.apparel!;
  if (!a.presentation || a.presentation.version < 17) throw Error('请先升级服装取景方案并核对原片。');
  const first = firstGarmentPart(a);
  const onlyMacro = a.modules.every((m) => m.id === 'fabric' || m.id === 'size');
  if (onlyMacro) throw Error('仅做工艺微距时请直接使用原片或添加实拍局部。');
  if (mode === 'first' && !first) throw Error('请选整套首屏或版型，或单独美化一张作参考。');
  const firstId = mode === 'first' && first?.kind === 'ai' ? first.slotId : undefined;
  const anchor = firstId ? plan.slots.find((s) => s.id === firstId)! : cleanSlot(plan, plan.slots[0]!.id);
  const camera = previous === undefined || previous === 10 ? 10 : undefined;
  const frame = firstId
    ? frameFor(plan, anchor, camera)!
    : garmentFrame(
        { ...a, modules: [{ id: 'hero', kind: 'ai', slotId: anchor.id }] },
        'hero',
        plan.brief.description ?? '',
        '',
        camera,
        plan.brief.facts,
      );
  if (frame.problem || frame.cutout || frame.locked)
    throw Error(frame.problem || '已锁定视图或只换背景，请直接按原图生成。');
  let changedSupport = false;
  const guided = plan.slots.filter((s) => {
    if (s.id === firstId) return false;
    const other = frameFor(plan, s, camera);
    if (
      !other ||
      other.macro ||
      other.cutout ||
      other.locked ||
      other.problem ||
      other.index !== frame.index ||
      other.view !== frame.view ||
      other.sideFacing !== frame.sideFacing
    )
      return false;
    // A flat outline can give a hanger the footprint of a dress resting on
    // the floor. Keep the real inputs and do not promote a guide just for it.
    if (
      (previous === undefined || previous >= 9) &&
      ((frame.support === 'flat' && other.support === 'hanger') ||
        (frame.support === 'hanger' && other.support === 'flat'))
    ) {
      changedSupport = true;
      return false;
    }
    return true;
  });
  // Base a new proof on its actual primary view. Auxiliary photographs and
  // macro crops must not change an already identified camera treatment.
  const subject = [a.productName, plan.brief.facts, plan.brief.description, anchor.instruction].join('。');
  const casual = frame.worn || frame.view === 'auto';
  const trim =
    casual &&
    frame.kind === 'top' &&
    !frame.coat &&
    /卫衣|帽衫|印花|图案|绣花|刺绣|不对称|镂空|挖空|露腰|hoodie|sweatshirt|print|graphic|embroider|asymmetr|cut.?out/iu.test(
      subject,
    );
  const preservePanels = casual && (frame.trousers || (frame.coat && !frame.belt));
  const finish = garmentFinish(frame, firstId && first?.id === 'angles' ? 'angles' : 'hero', subject);
  const edition =
    finish || frame.namedCoat
      ? 10
      : changedSupport ||
          preservePanels ||
          trim ||
          frame.sideCover ||
          (frame.hem === 'natural' && frame.support === 'flat')
        ? 9
        : casual
          ? 8
          : 7;
  const warning = changedSupport ? '平铺与挂拍的受力不同，切换时只用实拍原图。' : undefined;
  return { first: firstId, guided: guided.map((s) => s.id), edition, warning };
}

function cleanSlot(goal: CommerceTarget, id: string): CommerceSlot {
  const { provider, model, resolution, aspectRatio } = goal.slots[0]!;
  return {
    id,
    provider,
    model,
    resolution,
    aspectRatio,
    role: '商品美化',
    exactText: '',
    textMode: 'none',
    instruction: '',
    referenceIds: [...goal.brief.productReferenceIds, ...(goal.apparel ? goal.brief.styleReferenceIds : [])],
  };
}

function routeFor(
  goal: CommerceTarget,
  mode: RetouchMode,
  limit: (slot: CommerceSlot) => number,
  previous?: Retouch['version'],
): RetouchRoute {
  if (!goal.slots.length || !goal.brief.productReferenceIds.length || goal.slots.some((s) => s.retouch))
    throw Error('请使用未经美化的原始商品方案。');
  const route = goal.apparel ? apparelRoute(goal, mode, previous) : productRoute(goal, mode);
  const products = goal.brief.productReferenceIds.length,
    total = products + goal.brief.styleReferenceIds.length;
  const full = goal.apparel
    ? total >= MAX_APPAREL_REFERENCES
    : products >= MAX_PRODUCT_REFERENCES || (goal.scene === 'detail' && total >= 10);
  const guided = route.guided.filter((id) => {
    const s = goal.slots.find((item) => item.id === id)!;
    return !full && s.referenceIds.length < Math.min(10, limit(s));
  });
  const warning =
    [
      route.warning,
      guided.length < route.guided.length && '参考图名额已满的机位只使用实拍原图，不替换照片或 Logo。',
    ]
      .filter(Boolean)
      .join('') || undefined;
  if (!guided.length && !route.first) throw Error(warning || '没有可使用美化参考的机位，请直接用原图。');
  // A neutral cover has no turn of its own. Only connected follow-up
  // views can affect the choice, after reserving the original uploads.
  const a = goal.apparel;
  const turned =
    a &&
    route.edition !== 10 &&
    goal.slots.some((s) => {
      if (!guided.includes(s.id)) return false;
      const frame = garmentSlotFrame(a, s, goal.brief.description, 10, goal.brief.facts);
      const facts = [a.productName, goal.brief.facts, goal.brief.description, s.instruction].join('。');
      return frame && !!garmentFinish(frame, frame.id, facts);
    });
  return { ...route, guided, warning, edition: turned ? 10 : route.edition };
}

// The saved edition determines the appearance of a purchased proof. An
// edited set, even when reusing that proof, receives today's routing rules.
type PriorProof = Retouch['version'] | Retouch;
export function retouchRoute(goal: CommerceTarget, mode: RetouchMode, previous?: PriorProof) {
  // New writes re-check today's evidence policy. Reading an already issued
  // receipt only reconstructs the archived projection and needs no new photo.
  const issue = retouchEvidenceProblem(goal);
  if (issue) throw Error(issue);
  const saved =
    typeof previous === 'object' && previous.mode === mode && identity(previous.goal) === identity(goal)
      ? previous
      : undefined;
  const routing = typeof previous === 'number' ? previous : saved?.version;
  const route = routeFor(goal, mode, (s) => resolveImageModel(s).capability.maxReferences ?? 10, routing);
  // Reopening an edited old proof must not restore a guide lost on the first
  // edit, even if that edition would have allowed a transfer across supports.
  if (saved && goal.apparel) {
    const guided = route.guided.filter((id) => saved.guideSlotIds.includes(id));
    if (!route.first && !guided.length) throw Error('当前机位无法沿用美化参考，请重新核对。');
    if (guided.length !== route.guided.length) {
      route.guided = guided;
      route.warning ||= '沿用已保存的可参考机位，其他机位只用实拍原图。';
    }
  }
  return route;
}

function productRoute(goal: CommerceTarget, mode: RetouchMode): RetouchRoute {
  const d = goal.editor?.direction;
  if (
    !d ||
    d.cameraVersion !== 4 ||
    !['product-set', 'product-main', 'detail', 'clone'].includes(goal.scene) ||
    goal.brief.cloneMode === 'faithful' ||
    ['detail', 'packaging'].includes(d.inputs[0]?.view ?? '')
  )
    throw Error('请用当前版商品全貌方案。高度复刻或只有局部时沿用原流程。');
  if ((d.styling ?? 0) >= 7 && mode !== 'first')
    throw Error('自动分景只适用于首张计入套图，请重新选择预拍方式。');
  if (d.styling === 6 && mode !== 'first')
    throw Error('此组近摄方案只适用于首张计入套图，请重新选择预拍方式。');
  const main = goal.slots[0]!;
  const viewFor = (s: CommerceSlot) => s.shoot && !s.shoot.limited && shotCamera(goal.brief, s, goal.slots);
  const cover = viewFor(main);
  if (mode === 'first' && (goal.scene !== 'product-set' || !cover || cover.macro))
    throw Error('请选择单独美化作参考，或直接使用原片生成。');
  const first = mode === 'first' ? main.id : undefined;
  const original = goal.brief.productReferenceIds[0];
  const nightProjection =
    isGuidedNightEdition(d.styling) &&
    !!first &&
    !!cover &&
    !cover.userFrame &&
    ((goal.editor?.mode === 'compact' && goal.slots.length === 3) ||
      (goal.editor?.mode === 'listing' && goal.slots.length === 5)) &&
    d.inputs.length === 1 &&
    d.inputs[0]?.id === original &&
    goal.brief.productReferenceIds.length === 1 &&
    !goal.brief.styleReferenceIds.length &&
    coloredNight(d.inputs[0]?.profile) &&
    measuredNightRim(d.inputs[0]?.profile) &&
    !d.edited.length &&
    !Object.keys(d.override ?? {}).length &&
    goal.slots.every(
      (s) => !s.instruction.trim() && s.referenceIds.length === 1 && s.referenceIds[0] === original,
    );
  const sharesProjection =
    first &&
    !isNightEdition(d.styling) &&
    usesStagedCover(studioBase(d.styling)) &&
    (d.styling === 10 || (d.inputs[0]?.profile?.upperArc && !d.inputs[0].region)) &&
    d.perspective === 3 &&
    d.inputs.length === 1 &&
    goal.brief.productReferenceIds.length === 1 &&
    !goal.brief.styleReferenceIds.length &&
    d.inputs[0]?.id === goal.brief.productReferenceIds[0] &&
    !main.instruction.trim() &&
    main.referenceIds.length === 1 &&
    main.referenceIds[0] === goal.brief.productReferenceIds[0];
  const guided = goal.slots
    .filter((s) => {
      if (s.id === first || s.shoot?.camera?.angle) return false;
      const camera = viewFor(s);
      if (!camera || camera.macro) return false;
      // Never fall through to the general guide rule after a camera edit.
      if (isGuidedNightEdition(d.styling))
        return nightProjection && !camera.userFrame && usesNightCoverProjection(s.shoot, main.shoot);
      // A styled guide can make even a wide shot repeat the first set.
      // Only reuse a verified level view of this exact same single input.
      if (mode === 'first' && s.shoot?.sideRest) return false;
      const kind = s.shoot?.staging?.kind;
      if (mode === 'first' && s.shoot?.styling?.version === 7 && kind === 'context') return false;
      if (
        mode === 'first' &&
        usesRoomSeries(studioBase(d.styling)) &&
        d.creativeMain &&
        (kind === 'context' || kind === 'balance') &&
        s.shoot?.source === 'sample' &&
        !(
          sharesProjection &&
          usesCoverProjection(s.shoot, main.shoot) &&
          !camera.userFrame &&
          !s.instruction.trim() &&
          s.referenceIds.length === 1 &&
          s.referenceIds[0] === main.referenceIds[0]
        )
      )
        return false;
      if (d.styling && (camera.view?.graphic || camera.view?.fixed || s.shoot?.source === 'custom'))
        return false;
      return !/(?:特写|细节|工艺|材质|微距|背面|反面|俯拍|鸟瞰|仰拍|close[- ]?up|macro|overhead|rear view)/iu.test(
        [s.module, s.instruction].join(' '),
      );
    })
    .map((s) => s.id);
  const cleanCover =
    mode === 'reference' && goal.scene === 'product-set' && (main.shoot?.styling?.version ?? 0) >= 4;
  return { first, guided, edition: cleanCover ? 8 : 2 };
}

// One paid slot in the proof revision. The rest is an inert, validated
// proposal, never a set of jobs queued before the merchant accepts it.
function projection(retouch: Retouch): CommercePlan {
  const { goal, mode, sampleId } = retouch;
  if (retouch.version >= 9 && !goal.apparel) throw Error('请使用适用于此类商品的美化方案。');
  const photos = goal.apparel?.presentation?.inputs.filter((p) => !p.extract).map((p) => p.id);
  if (photos && photos.length > 1) {
    if (photos.join() !== retouch.approvedOriginalIds?.join())
      throw Error('请逐张核对是否同款同色，其他款式或颜色请分开生成。');
  } else if (retouch.approvedOriginalIds) throw Error('商品照片已变化，请重新核对。');
  // Issued snapshots retain their actual compatible slots even when a model
  // retires or its advertised input limit changes.
  const { first, guided: eligible } = routeFor(goal, mode, () => 10, retouch.version);
  const guided = retouch.guideSlotIds;
  if (eligible.filter((id) => guided.includes(id)).join() !== guided.join() || (!first && !guided.length))
    throw Error('美化参考的机位不匹配。');
  const sample = goal.slots.find((s) => s.id === first);
  if (first ? first !== sampleId : goal.slots.some((s) => s.id === sampleId))
    throw Error('美化图与待交付机位不匹配。');
  const edition = retouch.version !== 1 ? { version: retouch.version } : {};
  const master: CommerceSlot = {
    ...(sample ?? cleanSlot(goal, sampleId)),
    retouch: { kind: 'sample', neutral: !first, ...edition },
  };
  const a = goal.apparel;
  if (retouch.stage === 'preview') {
    const part = a?.modules.find((m) => m.kind === 'ai' && m.slotId === sampleId);
    const apparel = a && {
      ...a,
      presentation: a.presentation && { ...a.presentation, fabricFocus: undefined },
      modules: [part ?? { id: 'hero' as const, kind: 'ai' as const, slotId: sampleId }],
    };
    if (!a && !first)
      return {
        scene: 'product-main',
        templateId: goal.templateId,
        brief: { ...goal.brief, cloneMode: undefined, styleReferenceIds: [] },
        editor: { version: 1, mode: 'custom' },
        slots: [master],
        retouch,
      };
    return { ...goal, apparel, slots: [master], retouch };
  }
  const id = retouch.referenceId;
  const { productReferenceIds, styleReferenceIds } = goal.brief;
  if (!!id !== !!guided.length || (id && [...productReferenceIds, ...styleReferenceIds].includes(id)))
    throw Error('请先核对美化图的来源和可用机位。');
  const slots = goal.slots.map((s): CommerceSlot => {
    if (s.id === first) return master;
    if (!id || !guided.includes(s.id)) return s;
    const referenceIds = [...s.referenceIds];
    // Keep the transparent logo last. Other tools number style references
    // explicitly, so their order stays intact and the guide follows them.
    referenceIds.splice(referenceIds.length - Number(!!a?.logoReferenceId), 0, id);
    return { ...s, referenceIds, retouch: { kind: 'guide', referenceId: id, ...edition } };
  });
  return { ...goal, slots, retouch };
}

export function retouchPreview(
  goal: CommercePlan,
  mode: RetouchMode,
  newId: string = crypto.randomUUID(),
  approvedOriginalIds?: string[],
  previous?: PriorProof,
): CommercePlan {
  if (goal.retouch) throw Error('请从实拍原图开始美化。');
  const prior =
    typeof previous === 'object' &&
    (previous.mode !== mode || previous.stage !== 'preview' || !!previous.goal.apparel !== !!goal.apparel)
      ? undefined
      : previous;
  const { first, guided, edition } = retouchRoute(goal, mode, prior);
  const version = typeof prior === 'object' ? prior.version : prior;
  return projection({
    version: version ?? edition,
    goal,
    mode,
    guideSlotIds: guided,
    ...(approvedOriginalIds && { approvedOriginalIds: [...approvedOriginalIds] }),
    stage: 'preview',
    sampleId: first ?? newId,
  });
}

export function applyRetouch(preview: CommercePlan, source: RetouchSource): CommercePlan {
  if (preview.retouch?.stage !== 'preview') throw Error('只能采用已完成的单张美化图。');
  return projection({ ...preview.retouch, ...retouchSourceSchema.parse(source), stage: 'accepted' });
}

// Compare only plan fields, never task receipts, deadlines or generated links.
// Postgres JSONB can reorder object keys. Array order is part of the contract.
function identity(p: CommerceTarget) {
  return JSON.stringify([p.scene, p.brief, p.templateId, p.apparel, p.editor, p.slots], (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  );
}
export function checkRetouchProjection(plan: CommercePlan) {
  if (plan.retouch && identity(plan) !== identity(projection(plan.retouch)))
    throw Error('美化图、原始商品和机位顺序不一致，请重新核对。');
}
