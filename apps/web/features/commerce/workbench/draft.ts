import { z } from 'zod';
import {
  directionSchema,
  garmentViewSchema,
  garmentDetailStateSchema,
  wornDetailsSchema,
  sideFacingSchema,
  garmentFocusSchema,
  GARMENT_PHOTO_VERSION,
  garmentCoverId,
  garmentHeroSchema,
  garmentKindSchema,
  photoViewSchema,
  productRegionSchema,
  sampleReportSchema,
  studyAreaSchema,
  APPAREL_AI,
  APPAREL_MODULES,
  DETAIL_MODULES,
  commerceSettingsSchema,
  commerceSceneSchema,
  sizingSchema,
  commercePlanSchema,
  filledSizeRows,
  type CommercePlan,
  type CommerceTask,
  type ApparelModuleId,
} from '@zimage/domain';
import { packageRecoverySchema } from '@/gateways/commerce-package-gateway';
import type { SetMode } from '@/features/workspace/workspace-route';
import { examples } from './set-examples';
import { tools, toolFor, type ToolId } from './tools';
import type { CommerceGenerationSettings } from '../commerce-presets';

export const photoSchema = z.object({
  key: z.uuid(),
  sourceScene: commerceSceneSchema.optional(),
  bindTo: z.uuid().optional(),
  garmentGroup: z.uuid().optional(),
  purpose: z.enum(['primary', 'supplement', 'member', 'excluded', 'apparel']).optional(),
  facts: z.string().max(4000).optional(),
  pieces: z.number().int().min(1).max(100).optional(),
  region: productRegionSchema.optional(),
  view: photoViewSchema.optional(),
  garmentView: garmentViewSchema.optional(),
  sideFacing: sideFacingSchema.optional(),
  onBody: z.literal(true).optional(),
  detailState: garmentDetailStateSchema.optional(),
  wornDetails: wornDetailsSchema.optional(),
  extract: garmentFocusSchema.optional(),
  report: sampleReportSchema.optional(),
  // Public camera choices only, never the source receipt or its prices.
  priorShoot: z
    .object({
      variants: z.array(directionSchema.shape.variant).min(1).max(16),
      study: studyAreaSchema.optional(),
      rooms: sampleReportSchema.shape.recentRooms,
      scenes: z.array(directionSchema.shape.variant.nullable()).max(5),
    })
    .optional(),
  otherDraftScenes: z.array(z.array(directionSchema.shape.variant).min(1).max(5)).max(6).optional(),
  otherDraftCameras: z
    .object({
      scope: z.enum(['detail', 'background', 'custom', 'style']),
      variants: z.array(directionSchema.shape.variant).max(6),
    })
    .optional(),
  observationFailed: z.boolean().optional(),
  role: z.enum(['product', 'style', 'background', 'logo']),
  name: z.string(),
  id: z.uuid().optional(),
  error: z.string().optional(),
});
export type Photo = z.infer<typeof photoSchema>;
const moduleSchema = z.object({
  name: z.enum(DETAIL_MODULES),
  enabled: z.boolean(),
  mode: z.enum(['auto', 'exact', 'none']),
  text: z.string(),
});
export type DetailModule = z.infer<typeof moduleSchema>;
export const detailPreset = (count: number): DetailModule[] =>
  DETAIL_MODULES.slice(0, count).map((name) => ({ name, enabled: true, mode: 'auto', text: '' }));
const modes = z.enum(['listing', 'compact', 'custom']);
const edits = z.record(z.string(), z.string());
export const formSchema = z.object({
  id: z.uuid(),
  tool: z.enum(tools.map((t) => t.id)),
  settings: commerceSettingsSchema,
  sessionId: z.string().optional(),
  taskId: z.string().optional(),
  revision: z.number().optional(),
  uploadGroupId: z.uuid(),
  template: z.string(),
  photos: z.array(photoSchema),
  description: z.string(),
  notice: z.string().optional(),
  noticeLevel: z.enum(['success', 'warning']).optional(),
  reused: z.boolean().optional(),
  family: z.uuid().optional(),
  intentScope: z.union([z.uuid(), z.literal('all')]).optional(),
  previous: z.record(z.string(), z.uuid()).optional(),
  creativeMain: z.boolean().optional(),
  keepMood: z.boolean().optional(),
  orientation: directionSchema.shape.orientation.optional(),
  variant: directionSchema.shape.variant.optional(),
  alternatives: directionSchema.shape.override,
  reservedScenes: directionSchema.shape.avoidScenes,
  arrangement: directionSchema.shape.arrangement,
  manual: z.boolean().optional(),
  previousPlan: commercePlanSchema.optional(),
  retouchMode: z.enum(['first', 'reference']).optional(),
  backgroundOnly: z.boolean().optional(),
  approvedOriginalIds: z.array(z.uuid()).min(2).max(10).optional(),
  retained: z.array(z.uuid()).optional(),
  forceSlots: z.array(z.uuid()).optional(),
  reviewedLegacy: z.boolean().optional(),
  set: z.object({
    mode: modes,
    count: z.number().int().min(1).max(4),
    source: z.enum(['recommended', 'custom', 'background']),
    sceneIndex: z.number().int().min(-1).max(3),
    prompt: z.string(),
    edits: z.record(modes, z.array(z.string())),
    sourceEdits: z.record(z.string(), z.array(z.string())).optional(),
  }),
  clone: z.object({
    mode: z.enum(['style', 'faithful']),
    common: z.string(),
    overrides: edits,
    url: z.string(),
  }),
  detail: z.object({
    advanced: z.boolean(),
    modules: z.array(moduleSchema),
    strategy: z.string(),
    package: z.boolean(),
  }),
  apparel: sizingSchema.extend({
    garment: garmentKindSchema.optional(),
    heroStyle: garmentHeroSchema.optional(),
    legacyCamera: z.boolean().optional(),
    latestCamera: z.boolean().optional(),
    fabricFocus: garmentFocusSchema.optional(),
    sizeColumns: z
      .array(z.object({ key: z.string(), label: z.string(), unit: z.string().optional() }))
      .max(12),
    productName: z.string(),
    color: z.string(),
    order: z.array(z.enum(APPAREL_MODULES)),
    selected: z.array(z.enum(APPAREL_MODULES)),
    edits,
  }),
});
export type Form = z.infer<typeof formSchema>;
export type Change = (next: Form | ((draft: Form) => Form)) => void;
export const recoverySchema = z.object({
  creation: z
    .object({
      requestId: z.uuid(),
      plan: commercePlanSchema,
      sessionId: z.string(),
      taskId: z.string().optional(),
      expectedRevision: z.number().optional(),
    })
    .optional(),
  packageRecovery: packageRecoverySchema.optional(),
  packagePending: z.enum(['plan', 'submit']).optional(),
  saved: z.object({ taskId: z.string(), sessionId: z.string(), revision: z.number() }).optional(),
});
export type Recovery = z.infer<typeof recoverySchema>;

export const idsFor = (form: Form, role: Photo['role']) =>
  form.photos.filter((p) => p.role === role && p.purpose !== 'excluded').flatMap((p) => (p.id ? [p.id] : []));
export const garmentVersion = (form: Form) =>
  form.apparel.latestCamera
    ? GARMENT_PHOTO_VERSION
    : (form.previousPlan?.apparel?.presentation?.version ?? GARMENT_PHOTO_VERSION);
// An old direct plan can still be adjusted or bought as-is. Starting a
// new proof requires explicit adoption of the current camera and quote.
export function cameraUpgradeForProof(form: Form) {
  if (form.tool !== 'apparel-catalog' || garmentVersion(form) >= GARMENT_PHOTO_VERSION) return;
  if (form.previousPlan?.retouch?.stage !== 'preview' || !form.taskId)
    return '请先升级拍摄方式，再美化新图。原任务和已购图片会保留。';
}
export const garmentInputs = (form: Form) =>
  form.photos.flatMap((p) =>
    p.role === 'product' && p.purpose !== 'excluded' && p.id
      ? [
          {
            id: p.id,
            view: p.garmentView ?? ('auto' as const),
            ...(p.garmentView === 'side' &&
              p.sideFacing &&
              garmentVersion(form) >= 12 && { sideFacing: p.sideFacing }),
            ...(p.onBody && { onBody: p.onBody }),
            ...(p.detailState && { detailState: p.detailState }),
            ...(p.wornDetails && { wornDetails: p.wornDetails }),
            ...(p.extract && { extract: p.extract }),
          },
        ]
      : [],
  );
export const sizePhotoId = (form: Form) =>
  form.apparel.legacyCamera
    ? idsFor(form, 'product')[0]
    : garmentCoverId(garmentInputs(form), garmentVersion(form));
export const usesPhoto = (form: Form, p: Photo) =>
  p.purpose !== 'excluded' &&
  (p.role !== 'background' || (form.set.mode === 'custom' && form.set.source === 'background'));
const firstSubject = (d: Form) =>
  d.photos.find((p) => p.role === 'product' && (!p.purpose || p.purpose === 'primary'));
export function withSubjectUpdate(before: Form, next: Form): Form {
  if (before.photos === next.photos) return next;
  if (next.tool === 'apparel-catalog') {
    // A removed or replaced whole photo must not leave an old product's
    // cropped details in the next order. The relation is id-based on reorder.
    const whole = new Set(
      next.photos
        .filter(
          (p) =>
            p.role === 'product' &&
            p.id &&
            !p.extract &&
            p.garmentView !== 'detail' &&
            p.purpose !== 'excluded',
        )
        .map((p) => p.id),
    );
    const photos = next.photos
      .filter((p) => !p.extract || whole.has(p.extract.id))
      .map((p) => {
        if (!p.onBody && !p.detailState && !p.wornDetails) return p;
        const old = before.photos.find((item) => item.key === p.key);
        if (
          (old?.id && old.id !== p.id) ||
          p.role !== 'product' ||
          p.purpose === 'excluded' ||
          p.extract ||
          p.garmentView === 'detail'
        )
          return { ...p, onBody: undefined, detailState: undefined, wornDetails: undefined };
        if (
          p.wornDetails &&
          (!p.onBody ||
            !p.id ||
            old?.id !== p.id ||
            old.garmentView !== p.garmentView ||
            old.sideFacing !== p.sideFacing ||
            !old.onBody ||
            garmentVersion(next) < 24)
        )
          return { ...p, wornDetails: undefined };
        return p;
      });
    if (photos.length !== next.photos.length || photos.some((p, i) => p !== next.photos[i]))
      next = { ...next, photos };
    if (
      next.approvedOriginalIds &&
      JSON.stringify(garmentInputs(before)) !== JSON.stringify(garmentInputs(next))
    )
      next = { ...next, approvedOriginalIds: undefined };
    const focus = next.apparel.fabricFocus;
    if (focus && !idsFor(next, 'product').includes(focus.id))
      return { ...next, apparel: { ...next.apparel, fabricFocus: undefined } };
    return next;
  }
  if (before.intentScope === 'all' && next.intentScope === 'all') {
    const subjects = (d: Form) =>
      d.photos
        .filter((p) => p.role === 'product' && (!p.purpose || p.purpose === 'primary'))
        .map((p) => p.key)
        .sort()
        .join();
    if (subjects(before) !== subjects(next)) next = { ...next, intentScope: undefined };
  }
  const a = firstSubject(before),
    b = firstSubject(next);
  if (
    a?.key === b?.key &&
    (!a?.id || !b?.id || a.id === b.id) &&
    JSON.stringify(a?.region) === JSON.stringify(b?.region)
  )
    return next;
  // A changed primary or selection needs a fresh default. Keep the purchased
  // snapshot and any explicitly typed text for comparison and confirmation.
  return {
    ...next,
    variant: undefined,
    reservedScenes: undefined,
    arrangement: undefined,
    alternatives: undefined,
  };
}
export const moved = <T>(items: T[], index: number, next: number) => {
  if (next < 0 || next >= items.length || index < 0 || index >= items.length) return items;
  const result = items.slice();
  result.splice(next, 0, ...result.splice(index, 1));
  return result;
};
export function initialDraft(
  tool: ToolId,
  settings: CommerceGenerationSettings,
  mode: SetMode = 'listing',
): Form {
  const columns = ['尺码', '衣长', '胸围', '肩宽', '袖长', '体重推荐'].map((label, i) => ({
    label,
    key: 'c' + i,
    unit: i === 0 ? '' : i === 5 ? 'kg' : 'cm',
  }));
  return {
    id: crypto.randomUUID(),
    tool,
    uploadGroupId: crypto.randomUUID(),
    settings: { ...settings, aspectRatio: tool === 'apparel-catalog' ? '3:4' : settings.aspectRatio },
    photos: [],
    description: '',
    template: tool === 'detail' ? 'detail-hero' : 'soft-studio',
    set: {
      mode,
      count: 2,
      source: 'recommended',
      // -1 is the local adaptive option, never sent as a preset index.
      sceneIndex: -1,
      prompt: '',
      edits: { listing: [], compact: [], custom: [] },
    },
    clone: { mode: 'style', common: '', overrides: {}, url: '' },
    detail: { advanced: false, modules: detailPreset(4), strategy: '', package: false },
    apparel: {
      order: [...APPAREL_MODULES],
      selected: [...APPAREL_AI],
      edits: {},
      productName: '',
      color: '',
      sizeColumns: columns,
      sizeRows: [],
      sku: '',
      fabric: '',
      care: '',
    },
  };
}
export function refPhoto(id: string, role: Photo['role'], index = 0): Photo {
  return {
    id,
    key: id,
    role,
    name:
      { product: '商品原图', style: '参考图', background: '背景图', logo: 'Logo' }[role] + ' ' + (index + 1),
  };
}
/** Keep empty table rows editable in this tab, without inventing a task in the history. */
export function hasDraftContent(draft: Form) {
  if (draft.photos.length || draft.description.trim() || draft.taskId || draft.reused) return true;
  const { apparel, set, clone, detail } = draft;
  const anyText = (fields: (string | undefined)[]) => fields.some((field) => field?.trim());
  switch (draft.tool) {
    case 'apparel-catalog':
      return (
        (apparel.garment ?? 'auto') !== 'auto' ||
        (apparel.heroStyle ?? 'auto') !== 'auto' ||
        filledSizeRows(apparel).length > 0 ||
        anyText([
          apparel.productName,
          apparel.color,
          apparel.sku,
          apparel.fabric,
          apparel.care,
          ...Object.values(apparel.edits),
        ])
      );
    case 'product-set':
      return anyText([set.prompt, ...Object.values(set.edits).flat()]);
    case 'clone':
      return anyText([clone.common, clone.url]);
    case 'detail':
      return anyText([detail.strategy, ...detail.modules.map((m) => m.text)]);
  }
}
export function titleFor(draft: Form) {
  const name = draft.tool === 'apparel-catalog' && draft.apparel.productName.trim();
  return (
    name ||
    draft.description
      .trim()
      .split(/[\n。！？，,]/)[0]
      ?.trim()
      .slice(0, 40) ||
    toolFor(draft.tool)!.title
  );
}

export function slotIdentity(plan: CommercePlan, index: number) {
  const slot = plan.slots[index]!;
  if (plan.scene === 'clone') return 'clone-' + slot.referenceIds.at(-1);
  if (plan.scene === 'detail') return slot.outputSpec + '-' + slot.module;
  if (plan.apparel)
    return 'apparel-' + plan.apparel.modules.find((m) => m.kind === 'ai' && m.slotId === slot.id)?.id;
  return plan.scene + '-' + index;
}

// A draft supplies the UUID namespace. Each possible slot has a fixed
// ordinal independent of ordering and deselection. Clone references already
// have immutable UUIDs. An adjusted revision retains its saved identities.
export function assignSlotIds(draft: Form, plan: CommercePlan) {
  for (const [i, s] of plan.slots.entries()) {
    const name = slotIdentity(plan, i);
    const part = plan.apparel?.modules.find((m) => m.kind === 'ai' && m.slotId === s.id);
    const ordinal = s.module
      ? 32 + DETAIL_MODULES.indexOf(s.module) + ['standard', 'mobile', 'desktop'].indexOf(s.outputSpec!) * 16
      : part
        ? 90 + APPAREL_MODULES.indexOf(part.id)
        : plan.scene === 'product-main'
          ? 16 + i
          : i;
    const stable =
      draft.id.slice(0, -2) +
      (Number.parseInt(draft.id.slice(-2), 16) ^ ordinal).toString(16).padStart(2, '0');
    s.id = draft.previous?.[name] ?? (plan.scene === 'clone' ? s.referenceIds.at(-1)! : stable);
    if (part?.kind === 'ai') part.slotId = s.id;
  }
}
function loadSettings(plan: CommercePlan) {
  const { provider, model, aspectRatio, resolution } = plan.slots[0]!;
  return { provider, model, aspectRatio, resolution };
}

/** Reuse copies layout and structure only. Adjustment rehydrates the exact revision. */
export function fromTask(task: CommerceTask, action: 'adjust' | 'reuse', includeLogo = false): Form {
  const paid = task;
  const retouch = paid.retouch;
  if (retouch) {
    // The projected single photograph does not describe the complete order.
    // A promoted image is never re-imported as a garment, logo or style.
    task = { ...paid, apparel: undefined, editor: undefined, ...retouch.goal, retouch: undefined };
  }
  const tool = toolFor(task.scene);
  if (!tool) throw Error('原工具已下线，请返回工具目录。');
  const adjust = action === 'adjust',
    { brief, editor, apparel } = task;
  const draft = initialDraft(
    tool.id,
    loadSettings(task),
    task.scene === 'product-main' ? 'custom' : task.slots.length === 3 ? 'compact' : 'listing',
  );
  draft.template = task.templateId;
  if (adjust) {
    draft.sessionId = task.sessionId;
    draft.taskId = task.id;
    draft.revision = task.revision;
    draft.description = brief.description ?? '';
    draft.previous = Object.fromEntries(task.slots.map((s, i) => [slotIdentity(task, i), s.id]));
    draft.previousPlan = commercePlanSchema.parse(paid);
    if (retouch?.stage === 'preview') {
      draft.retouchMode = retouch.mode;
      draft.approvedOriginalIds = retouch.approvedOriginalIds;
    }
    draft.retained = task.selections
      .filter(
        (s) =>
          s.compatibilityHash === task.slotHashes[s.slotId] &&
          task.runs.some((r) =>
            r.items.some((i) => i.generationId === s.generationId && i.status === 'succeeded' && !i.expired),
          ),
      )
      .map((s) => s.slotId);
    draft.photos = brief.productReferenceIds.map((id, i) => refPhoto(id, 'product', i));
    if (!apparel)
      draft.photos.push(
        ...brief.styleReferenceIds.map((id, i) =>
          refPhoto(id, task.scene === 'product-main' ? 'background' : 'style', i),
        ),
      );
  }
  const direction = editor?.direction;
  if (adjust && !apparel) {
    if (direction) {
      draft.family = direction.family;
      draft.variant = direction.variant;
      draft.alternatives = direction.override;
      draft.orientation = direction.orientation;
      draft.keepMood = direction.keepMood;
      draft.creativeMain = direction.creativeMain;
      draft.manual = direction.manual;
    }
    const primary = direction?.groupId ?? draft.photos[0]?.key;
    draft.photos = draft.photos.map((p, i) => {
      const ref = direction?.inputs.find((r) => r.id === p.id);
      const photo = {
        ...p,
        region: ref?.region,
        view: ref?.view,
        report: ref?.profile ? { profile: ref.profile, recent: [], historyAvailable: true } : undefined,
      };
      if (p.role !== 'product') return photo;
      return i === 0
        ? { ...photo, key: primary!, pieces: direction?.pieces }
        : {
            ...photo,
            bindTo: primary,
            purpose: ref?.role === 'member' ? ('member' as const) : ('supplement' as const),
          };
    });
    if (!direction) {
      const multi = brief.productReferenceIds.length > 1;
      if (multi) draft.reviewedLegacy = false;
      draft.notice =
        (multi ? '旧方案含多张商品图，请核对是否为同一款。不同商品请新建独立草稿。' : '') +
        '此任务使用旧版策划。按新版重新生成将对全部画面报价。仅查看或下载原图无需重拍。';
      draft.noticeLevel = 'warning';
    }
  }
  if (tool.id === 'product-set') {
    const set = draft.set;
    if (adjust)
      set.edits[set.mode] = task.slots.map((s, i) => {
        if (direction) return direction.edited.includes(s.id) ? s.instruction : '';
        // Old custom plans rotated the four example strings through every
        // source. Remove only an exact match for that exact position.
        const example = examples[((editor?.sceneIndex ?? 1) + i) % examples.length];
        return set.mode === 'custom' && s.instruction === example?.prompt ? '' : s.instruction;
      });
    if (set.mode === 'custom') {
      set.count = task.slots.length;
      set.sceneIndex = direction?.sampleScene ? -1 : (editor?.sceneIndex ?? (direction ? -1 : 1));
      if (adjust) {
        set.source = editor?.sceneSource ?? 'recommended';
        set.prompt = editor?.common ?? '';
      }
    }
  } else if (tool.id === 'clone') {
    draft.clone.mode = brief.cloneMode ?? 'style';
    if (adjust) {
      draft.clone.common = editor?.common ?? '';
      draft.clone.overrides =
        editor?.overrides ??
        Object.fromEntries(
          task.slots.flatMap((slot, i) =>
            slot.instruction && brief.styleReferenceIds[i]
              ? [[brief.styleReferenceIds[i], slot.instruction]]
              : [],
          ),
        );
    }
  } else if (tool.id === 'detail') {
    draft.detail.advanced = task.slots.some((slot) => slot.outputSpec === 'desktop');
    const modules = task.slots.filter((slot) => slot.outputSpec !== 'mobile' && slot.module);
    if (modules.length)
      draft.detail.modules = modules.map((s) => ({
        name: s.module!,
        enabled: true,
        mode: adjust ? (s.textMode ?? 'auto') : s.textMode === 'none' ? 'none' : 'auto',
        text: adjust && s.textMode === 'exact' ? s.exactText : '',
      }));
    if (adjust) draft.detail.strategy = brief.visualStrategy ?? '';
  } else if (apparel) {
    const order: ApparelModuleId[] = apparel.modules.map((m) => m.id);
    draft.apparel.order = [...order, ...APPAREL_MODULES.filter((m) => !order.includes(m))];
    draft.apparel.selected = order.filter((id) => adjust || id !== 'size');
    draft.apparel.sizeColumns = apparel.sizeColumns.map((c) => ({ ...c }));
    draft.apparel.heroStyle = apparel.presentation?.heroStyle;
    if (adjust) {
      draft.apparel.legacyCamera = !apparel.presentation;
      draft.apparel.garment = apparel.presentation?.garment;
      draft.apparel.fabricFocus = apparel.presentation?.fabricFocus;
      for (const photo of draft.photos) {
        const input = apparel.presentation?.inputs.find((input) => input.id === photo.id);
        photo.garmentView = input?.view;
        photo.sideFacing = input?.sideFacing;
        if (input?.onBody) photo.onBody = true;
        if (input?.detailState) photo.detailState = input.detailState;
        if (input?.wornDetails) photo.wornDetails = { ...input.wornDetails };
        if (input?.extract) photo.extract = input.extract;
      }
      Object.assign(draft.apparel, {
        sizeRows: apparel.sizeRows,
        productName: apparel.productName ?? '',
        color: apparel.color ?? '',
        sku: apparel.sku,
        fabric: apparel.fabric,
        care: apparel.care,
      });
      for (const m of apparel.modules)
        if (m.kind === 'ai')
          draft.apparel.edits[m.id] = task.slots.find((s) => s.id === m.slotId)?.instruction ?? '';
    }
    if ((adjust || includeLogo) && apparel.logoReferenceId) {
      draft.photos.push(refPhoto(apparel.logoReferenceId, 'logo'));
      draft.sessionId = task.sessionId;
    }
  }
  if (adjust && retouch) {
    draft.noticeLevel = 'warning';
    draft.notice =
      retouch.stage === 'accepted'
        ? '已带回整套方案的实拍原片。另存调整会撤销本次采纳，已付图片保留在原版本。继续拍余图请回结果页。'
        : '正在调整美化方案。修改原片、可见面或拍摄要求后，需重新核对美化图。';
  }
  if (!adjust) {
    draft.reused = true;
    draft.notice = '已复用版式和规格，请上传新款商品图。';
  }
  return draft;
}

export function transferDetail(task: CommerceTask, ids: string[], skipped: number) {
  if (
    task.scene === 'detail' ||
    !task.brief.productReferenceIds.length ||
    ids.length > 6 ||
    new Set(ids).size !== ids.length ||
    ids.some((id) => !task.brief.productReferenceIds.includes(id))
  )
    throw Error('请选择 1–6 张有效商品原图。');
  const draft = initialDraft('detail', loadSettings(task));
  if (ids.length) draft.sessionId = task.sessionId;
  draft.photos = task.brief.productReferenceIds
    .filter((id) => ids.includes(id))
    .map((id, i) => ({
      ...refPhoto(id, 'product', i),
      sourceScene: task.apparel ? ('apparel-catalog' as const) : task.scene,
    }));
  // The apparel description holds shooting directions. Only product fields are A+ facts.
  const name = task.apparel?.productName?.trim() ?? '';
  const color = task.apparel?.color?.trim() ?? '';
  draft.description = task.apparel
    ? name.includes(color)
      ? name
      : color + name
    : (task.brief.description ?? '');
  if (!ids.length || skipped) draft.noticeLevel = 'warning';
  if (!ids.length) draft.notice = '原图已过期，请重新上传商品图。已保留确认过的描述。';
  else if (skipped) draft.notice = `已带入 ${ids.length} 张商品原图，已跳过 ${skipped} 张过期图片。`;
  return draft;
}
