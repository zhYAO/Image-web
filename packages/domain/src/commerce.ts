import { retouchEdition, retouchPictureSchema, retouchSourceSchema, checkRetouchProjection } from './commerce-retouch';
import { automaticCaption, captionLines } from './commerce-caption';
import { planShot } from './shot-planner';
import { garmentKind } from './garment-photography';
import {
  directionSchema,
  studioBase,
  isAutoStudy,
  evidenceProblem,
  shotDesignSchema,
  sampleReportSchema,
  sampleRequestSchema,
} from './commerce-direction';
import { commerceApparelSchema, garmentShotReferences, wornPhoto, type CommerceApparel } from './commerce-apparel';
import {
  MAX_APPAREL_REFERENCES,
  MAX_PRODUCT_REFERENCES,
  MAX_STYLE_REFERENCES,
  MAX_UPLOAD_BYTES,
  REFERENCE_MIME_TYPES,
} from './reference-image';
import { creditConfirmationSchema } from './credits';
import { compileCommerceSlot } from './commerce-prompt';
import { z } from 'zod';
import { COMMERCE_SCENES } from './commerce-templates';
import { resolveImageModel } from './model-registry';
import { APLUS_SPECS, DETAIL_MODULES, SELLING_LAYOUTS, maxCommerceSlots } from './commerce-workflows';
import type { UploadReference } from './types';
import type { ApparelGateway, ApparelTask, ApparelPlan } from './apparel';

export { compileCommerceSlot };
export { commerceImageInputs } from './commerce-prompt';
export { commerceTextMode } from './commerce-copy';

export const commerceSceneSchema = z.enum([
  "product-main",
  "product-set",
  "detail",
  "clone",
  "social",
  "style-reference",
  "model",
  "xhs-poster",
  "apparel-catalog",
]);
export type CommerceScene = z.infer<typeof commerceSceneSchema>;
export const commerceSettingsSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  aspectRatio: z.enum(["1:1", "3:4", "4:3", "9:16", "16:9"]),
  resolution: z.enum(["1K", "2K"]),
});
export const commerceBriefSchema = z.object({
  description: z.string().max(4000).optional(),
  contentMode: z.enum(["product", "content"]).optional(),
  name: z.string().max(160),
  facts: z.string().max(4000),
  sellingPoints: z.string().max(2000),
  platform: z.enum(["taobao", "tmall", "jd", "pinduoduo", "douyin", "xiaohongshu", "amazon", "shopee", "tiktok", "shopify"]),
  region: z.enum(['cn','us','eu','jp','kr','sea','other']).optional(),
  language: z.enum(['zh-CN','en','ja','ko','es','de','fr','none']).optional(),
  cloneMode: z.enum(['style', 'faithful']).optional(),
  sourceUrl: z.url().max(2048).optional(),
  listingCopy: z.object({ title: z.string().max(300), highlights: z.string().max(2000), description: z.string().max(4000), keywords: z.string().max(1000) }).optional(),
  visualStrategy: z.string().max(2000).optional(),
  analysisReview: z.object({referenceSignature:z.string().max(12000),facts:z.string().max(4000),styleSummary:z.string().max(2000)}).strict().optional(),
  moduleCopy: z.record(z.string(), z.string().max(1000)).optional(),
  // Absence preserves the legacy undefined/empty/nonempty moduleCopy meaning.
  moduleTextModes: z.record(z.string(), z.enum(['auto', 'exact', 'none'])).optional(),
  placement: z.string().max(120),
  productReferenceIds: z.array(z.uuid()).max(MAX_PRODUCT_REFERENCES),
  styleReferenceIds: z.array(z.uuid()).max(MAX_STYLE_REFERENCES),
});
export type CommerceBrief = z.infer<typeof commerceBriefSchema>;
// Only a plan has the scene discriminator needed to raise the photo limit.
const planBriefSchema = commerceBriefSchema.extend({
  productReferenceIds: z.array(z.uuid()).max(MAX_APPAREL_REFERENCES),
});
export const commerceSlotSchema = commerceSettingsSchema.extend({
  shoot: shotDesignSchema.optional(),
  retouch: retouchPictureSchema.optional(),
  textMode: z.enum(['auto', 'exact', 'none']).optional(),
  id: z.uuid(),
  role: z.string().min(1).max(80),
  instruction: z.string().max(2000),
  exactText: z.string().max(1000),
  referenceIds: z.array(z.uuid()).max(14),
  category: z.enum(['white', 'selling', 'scene', 'other']).optional(),
  layout: z.enum(SELLING_LAYOUTS).optional(),
  module: z.enum(DETAIL_MODULES).optional(),
  outputSpec: z.enum(['standard', 'desktop', 'mobile']).optional(),
  targetWidth: z.number().int().min(1).max(8192).optional(),
  targetHeight: z.number().int().min(1).max(8192).optional(),
});
export type CommerceSlot = z.infer<typeof commerceSlotSchema>;
export const commerceEditorSchema = z
  .object({
    version: z.literal(1),
    direction: directionSchema.optional(),
    mode: z.enum(['listing', 'compact', 'custom']).optional(),
    sceneSource: z.enum(['recommended', 'custom', 'background']).optional(),
    sceneIndex: z.number().int().min(0).max(3).optional(),
    common: z.string().max(2000).optional(),
    overrides: z.record(z.uuid(), z.string().max(2000)).optional(),
  })
  .strict();

function checkReferences(brief: CommerceBrief, scene: CommerceScene) {
  const product = brief.productReferenceIds.length,
    style = brief.styleReferenceIds.length;
  if (new Set([...brief.productReferenceIds, ...brief.styleReferenceIds]).size !== product + style)
    return '同一张素材只能使用一次。';
  if (scene === 'apparel-catalog') {
    if (!product || style > 1 || product + style > 10)
      return '至少上传 1 张服装照片，照片与 Logo 合计最多 10 张。';
  } else if (product > MAX_PRODUCT_REFERENCES) return '商品图最多 6 张。';
  else if (scene === 'detail') {
    if (product + style > 10) return '商品图与风格图合计最多 10 张。';
  } else if (style > (scene === 'clone' ? 20 : 8)) return '参考图超过当前场景上限。';
}

const targetFields = z
  .object({
    engine: z.never().optional(),
    apparel: commerceApparelSchema.optional(),
    editor: commerceEditorSchema.optional(),
    scene: commerceSceneSchema,
    brief: planBriefSchema,
    templateId: z.string().min(1),
    slots: z.array(commerceSlotSchema).min(1).max(32),
  });
export type CommerceTarget = z.infer<typeof targetFields>;
function validateTarget(plan: CommerceTarget, context: z.RefinementCtx) {
    const issue = (message: string, path = 'slots') =>
      context.addIssue({ code: 'custom', path: [path], message });
    const { brief, scene, apparel, editor, slots } = plan;
    if (slots.some(s => s.retouch)) issue('美化机位缺少原方案或包含嵌套的美化图。');
    const referenceError = checkReferences(brief, scene);
    if (referenceError) issue(referenceError, 'brief');
    if (new Set(slots.map((s) => s.id)).size !== slots.length) issue('槽位 ID 重复。');
    if (scene === 'apparel-catalog') {
      const ai = apparel?.modules.filter((m) => m.kind === 'ai');
      if (
        !apparel ||
        !ai ||
        ai.length !== slots.length ||
        ai.some((m, index) => m.slotId !== slots[index]?.id)
      )
        issue('服装 AI 模块必须与付费图片逐一对应，尺码图不计费。', 'apparel');
      const presentation = apparel?.presentation;
      if (presentation) {
        if (
          presentation.inputs.length !== brief.productReferenceIds.length ||
          presentation.inputs.some((photo, i) => photo.id !== brief.productReferenceIds[i])
        )
          issue('请按原始顺序核对服装视图，Logo 不参与视图选择。', 'apparel');
        const outfitOnly = presentation.inputs.every(
          (photo) => wornPhoto(photo) || photo.view === 'detail',
        );
        if (
          presentation.inputs.some(wornPhoto) &&
          !apparel.productName?.trim() &&
          (presentation.version === 1
            ? presentation.garment === 'auto' && !brief.description?.trim()
            : outfitOnly && garmentKind(apparel, brief.description) === 'auto')
        )
          issue('穿搭照请填写目标单品，或选择服装品类。', 'apparel');
        if (
          presentation.inputs.every((photo) => photo.view === 'detail') &&
          ai?.some((mod) => mod.id !== 'fabric')
        )
          issue('请补充能看清全貌的服装照片，只有细节图时可单独生成微距。', 'apparel');
        if (
          slots.some(
            (s) =>
              s.exactText ||
              (s.textMode && s.textMode !== 'none') ||
              s.module ||
              s.category ||
              s.outputSpec ||
              s.layout,
          )
        )
          issue('服装摄影不接受额外文案或其他场景的版式。');
      }
      if (
        apparel?.logoReferenceId !== brief.styleReferenceIds[0] ||
        slots.some((s, index) => {
          const expected = garmentShotReferences(
            presentation, ai?.[index]?.id, brief.productReferenceIds, brief.styleReferenceIds,
          );
          return s.referenceIds.join() !== expected.join() || s.aspectRatio !== slots[0]?.aspectRatio;
        })
      )
        issue('请核对各镜头的服装照片、微距选区、透明 Logo 顺序与画面比例。');
    } else if (apparel) issue('仅服装商品图使用服装模块。', 'apparel');
    if (editor?.direction) {
      const direction = editor.direction;
      if (direction.sceneLight &&
          (!slots.some((s) => s.shoot?.styling?.sceneLight) ||
            !(editor.mode === 'compact' && slots.length === 3 ||
              editor.mode === 'listing' && slots.length === 5 &&
                (direction.sceneLight === 2 || slots[0]?.shoot?.styling?.sceneLight === 1)) ||
            !(direction.sceneLight === 2 ? [12, 20] : [12, 13, 20]).includes(direction.styling ?? 0) || direction.inputs.length !== 1 ||
            !direction.creativeMain || direction.manual || !direction.keepMood))
        issue('请核对商品套图的场景布光设置。', 'editor');
      if (direction.footwearPose && !direction.styling) issue('请核对商品分镜的摆放设置。', 'editor');
      if (direction.styling && (direction.cameraVersion !== 4 || (scene !== 'product-set' && !direction.sampleScene)))
        issue('仅当前版自动商品分镜支持按样品选景。', 'editor');
      if ((direction.styling ?? 0) >= 7 && scene !== 'product-set')
        issue('自动分景仅适用于商品套图。', 'editor');
      if (direction.styling === 6 && scene !== 'product-set')
        issue('新近摄方案仅适用于商品套图。', 'editor');
      if (direction.perspective && !['product-set', 'product-main'].includes(scene))
        issue('该方案不支持立面透视调整。', 'editor');
      if (!['product-set', 'product-main', 'clone', 'detail'].includes(scene))
        issue('此场景不支持独立分镜。');
      if (direction.studyShift && (studioBase(direction.styling) !== 12 ||
          !slots.some((s) => isAutoStudy(s.shoot?.styling?.version) && s.shoot?.staging?.kind === 'study')))
        issue('仅当前自动套图的可见细节支持轮换取景部位。', 'editor');
      const error = evidenceProblem(direction, brief.productReferenceIds, brief.styleReferenceIds, scene);
      if (error) issue(error, 'editor');
      else if (
        slots.some((slot, index) => {
          if (!slot.shoot || !slot.referenceIds.every((id) => direction.inputs.some((r) => r.id === id)))
            return true;
          // The slot count and scene may also be invalid. Keep validation failures
          // inside safeParse, even if no design exists for an out-of-range slot.
          const expected = shotDesignSchema.safeParse(planShot(plan as CommercePlan, slot, index));
          return !expected.success || JSON.stringify(slot.shoot) !== JSON.stringify(expected.data);
        })
      )
        issue('分镜与样品或确认的方案不一致，请重新策划。');
      if (
        scene !== 'clone' &&
        slots.some(
          (s) => s.referenceIds.join() !== [...brief.productReferenceIds, ...brief.styleReferenceIds].join(),
        )
      )
        issue('分镜只能引用本组已核对的有序素材。');
      if (
        [...direction.edited, ...Object.keys(direction.override ?? {})].some(
          (id) => !slots.some((s) => s.id === id),
        )
      )
        issue('单张调整不属于当前方案。');
      const arrangement = direction.arrangement;
      if (
        arrangement &&
        (direction.cameraVersion !== 4 ||
          (scene !== 'product-set' && !direction.sampleScene) ||
          arrangement.length !== slots.length ||
          direction.variant !== arrangement[0] ||
          new Set(arrangement).size !== arrangement.length)
      )
        issue('布景分配与本组画面不一致，请重新策划。');
      if (
        direction.sampleScene &&
        (scene !== 'product-main' || editor.sceneSource !== 'recommended' || editor.sceneIndex !== undefined)
      )
        issue('按样品策划和固定场景不能同时使用。');
      if (
        scene === 'product-main' &&
        (!editor.sceneSource ||
          (editor.sceneSource === 'custom' &&
            (!editor.common?.trim() || brief.visualStrategy !== editor.common)))
      )
        issue('自定义要求与画面计划不一致。');
      if (scene === 'detail')
        for (const slot of slots) {
          if (
            slot.textMode === 'auto' &&
            slot.exactText !== automaticCaption(brief.description ?? '', slot.module)
          )
            issue('自动文案与原始证据不一致。');
          if (slot.textMode === 'none' && slot.exactText) issue('无字模块不能加入文案。');
          if (slot.exactText) {
            try {
              captionLines(slot.exactText);
            } catch (cause) {
              issue(cause instanceof Error ? cause.message : '请检查文案。');
            }
          }
        }
      if (
        scene === 'detail' &&
        slots.some(
          (s) =>
            s.outputSpec === 'mobile' &&
            !slots.some(
              (d) =>
                d.outputSpec === 'desktop' &&
                s.module === d.module &&
                d.textMode === s.textMode &&
                d.exactText === s.exactText,
            ),
        )
      )
        issue('同一模块的桌面和移动文案必须一致。');
    } else if (slots.some((s) => s.shoot)) issue('缺少分镜来源。');
    if (editor) {
      if (!brief.name.trim() || (scene !== 'clone' && !brief.productReferenceIds.length))
        issue('请检查商品原图和任务名称。', 'brief');
      if (
        scene === 'product-set' &&
        (brief.styleReferenceIds.length ||
          !['listing', 'compact'].includes(editor.mode ?? '') ||
          slots.length !== (editor.mode === 'listing' ? 5 : 3))
      )
        issue('套图数量或背景参考不符合当前模式。');
      if (
        scene === 'product-main' &&
        (editor.mode !== 'custom' ||
          brief.styleReferenceIds.length !== Number(editor.sceneSource === 'background'))
      )
        issue('请检查自定义背景参考。');
      if (
        scene === 'clone' &&
        (slots.length !== brief.styleReferenceIds.length ||
          slots.some(
            (s, i) =>
              s.referenceIds.join() !== [...brief.productReferenceIds, brief.styleReferenceIds[i]].join(),
          ))
      )
        issue('每张图片只能使用对应的复刻参考。');
      if (scene === 'detail') {
        if (!brief.description?.trim()) issue('请填写商品描述。', 'brief');
        const advanced = slots.some((s) => s.outputSpec === 'desktop' || s.outputSpec === 'mobile');
        const modules = new Set<string>();
        for (const [index, slot] of slots.entries()) {
          const spec = advanced ? (index < slots.length / 2 ? 'desktop' : 'mobile') : 'standard';
          if (
            !slot.module ||
            slot.outputSpec !== spec ||
            slot.targetWidth !== APLUS_SPECS[spec].width ||
            slot.targetHeight !== APLUS_SPECS[spec].height ||
            (slot.textMode === 'exact' && !slot.exactText.trim()) ||
            (spec === 'mobile'
              ? slot.module !== slots[index - slots.length / 2]?.module
              : modules.has(slot.module))
          ) {
            issue('A+ 模块、文案或桌面与移动规格不匹配。');
            break;
          }
          modules.add(slot.module);
        }
        if (advanced && slots.length % 2 !== 0) issue('高级 A+ 需要桌面与移动两版。');
      }
    }
    if (
      plan.slots.length >
      maxCommerceSlots(
        plan.scene,
        plan.slots.some((slot) => slot.outputSpec === 'desktop' || slot.outputSpec === 'mobile'),
      )
    )
      context.addIssue({ code: 'custom', path: ['slots'], message: '图片数量超过当前流程上限。' });
}
const targetSchema = targetFields.strict().superRefine(validateTarget);
const retouchBase = z.strictObject({
  version: z.union([z.literal(1),retouchEdition]), goal: targetSchema, mode: z.enum(['first', 'reference']), sampleId: z.uuid(),
  guideSlotIds:z.array(z.uuid()).max(32),
  approvedOriginalIds:z.array(z.uuid()).min(2).max(10).optional(),
});
const retouchSchema = z.discriminatedUnion('stage', [
  retouchBase.extend({stage:z.literal('preview')}),
  retouchBase.extend({...retouchSourceSchema.shape,stage:z.literal('accepted')}),
]);
export type Retouch = z.infer<typeof retouchSchema>;
export const commercePlanSchema = targetFields.extend({retouch:retouchSchema.optional()}).superRefine((plan,ctx) => {
  if (plan.retouch) {
    try { checkRetouchProjection(plan); }
    catch (error) { ctx.addIssue({code:'custom',path:['retouch'],message:error instanceof Error ? error.message : '美化方案不一致。'}); }
    return;
  }
  validateTarget(plan, ctx);
});
export type CommercePlan = z.infer<typeof commercePlanSchema>;
export const commerceItemSchema = z.object({
  slotId: z.uuid(),
  batchId: z.uuid(),
  generationId: z.uuid(),
  status: z.enum(['pending', 'processing', 'succeeded', 'failed']),
  url: z.string().optional(),
  expired: z.boolean().optional(),
  assetExpiresAt: z.string().optional(),
  canRetry: z.boolean().optional(),
  needsReview: z.boolean().optional(),
  error: z.string().optional(),
  compatibilityHash: z.string(),
  selectionVersion: z.number().int().nonnegative(),
});
export const commerceRunSchema = z.object({
  id: z.uuid(),
  revision: z.number().int().positive(),
  requestId: z.uuid(),
  createdAt: z.string(),
  items: z.array(commerceItemSchema),
});
export const commerceSelectionSchema = z.object({
  slotId: z.uuid(),
  generationId: z.uuid(),
  compatibilityHash: z.string(),
  version: z.number().int().nonnegative(),
});
export const commerceTaskSchema = commercePlanSchema.safeExtend({
  id: z.uuid(),
  packageOrderId: z.uuid().optional(),
  referenceExpiresAt: z.record(z.uuid(), z.string()).optional(),
  admission: z.object({ requestId: z.uuid(), state: z.enum(['accepted', 'unknown']) }).optional(),
  sessionId: z.string().min(1),
  revision: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  runs: z.array(commerceRunSchema),
  selections: z.array(commerceSelectionSchema),
  slotHashes: z.record(z.string(), z.string()).default({}),
  archived: z.boolean().default(false),
});
export type CommerceTask = z.infer<typeof commerceTaskSchema>;
export type CommerceRun = z.infer<typeof commerceRunSchema>;
export type CommerceItem = z.infer<typeof commerceItemSchema>;
export const commerceCreateSchema = z.object({
  requestId: z.uuid(),
  sessionId: z.string().min(1),
  plan: commercePlanSchema,
});
export const commerceSaveSchema = z.object({
  requestId: z.uuid(),
  expectedRevision: z.number().int().positive(),
  plan: commercePlanSchema,
});
export const commerceSubmitSchema = z.object({
  retouch:z.strictObject({
    stage:z.enum(['preview','accepted']),
    previousGenerationId:z.uuid().optional(),
  }).optional(),
  billing: creditConfirmationSchema.optional(),
  requestId: z.uuid(),
  revision: z.number().int().positive(),
  slotIds: z.array(z.uuid()).min(1).max(32),
  recreate: z.boolean().default(false),
  source: z.enum(["direct", "chat_tool"]).default("direct"),
});
export type CommerceSubmit = z.infer<typeof commerceSubmitSchema>;
export const commerceSelectSchema = z.object({
  requestId: z.uuid(),
  revision: z.number().int().positive(),
  slotId: z.uuid(),
  generationId: z.uuid(),
  expectedSelectionVersion: z.number().int().nonnegative(),
});
export const commerceExportSchema = z.object({
  requestId: z.uuid(),
  revision: z.number().int().positive(),
  selections: z
    .array(z.object({ slotId: z.uuid(), generationId: z.uuid() }))
    .min(1)
    .max(32),
});
const coordinate = z.number().min(0).max(1);
export const commerceFrameSchema = z.discriminatedUnion('fit', [
  z.object({ fit: z.literal('contain') }).strict(),
  z.object({ fit: z.literal('original') }).strict(),
  z.object({ fit: z.literal('detail') }).strict(),
  z.object({ fit: z.literal('cover'), x: coordinate, y: coordinate }).strict(),
]);
export type CommerceFrame = z.infer<typeof commerceFrameSchema>;
export const commerceDownloadSchema = commerceExportSchema.extend({
  mode: z.enum(['single', 'zip', 'long', 'preview', 'proof']),
  frames: z.record(z.uuid(), commerceFrameSchema).optional(),
  format: z.enum(['jpg', 'png']),
  focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
  safeExport: z.literal('ec03-white-8').optional(),
}).superRefine((input, ctx) => {
  const ids = new Set(input.selections.map((s) => s.slotId));
  if (ids.size !== input.selections.length || Object.keys(input.frames ?? {}).some(id => !ids.has(id)))
    ctx.addIssue({ code: 'custom', message: '每个版面只能绑定一张当前选图。' });
  if (input.mode === 'long' && Object.values(input.frames ?? {}).some((frame) => frame.fit === 'original'))
    ctx.addIssue({ code: 'custom', message: '原画幅仅支持单图和打包。拼长图请改用成品画幅。' });
  if ((input.frames && (input.focus || input.safeExport || input.mode === 'preview')) ||
      (input.mode === 'proof' && (input.selections.length !== 1 || input.safeExport || input.focus)))
    ctx.addIssue({ code: 'custom', message: '每张图只能使用一种适配方式。' });
});
export const commerceExportResultSchema = z.object({
  id: z.uuid(),
  revision: z.number().int().positive(),
  createdAt: z.string(),
  items: z.array(
    z.object({
      slotId: z.uuid(),
      generationId: z.uuid(),
      url: z.string().optional(),
      expired: z.boolean().optional(),
    }),
  ),
});
export const commercePromoteSchema = z.object({
  requestId: z.uuid(),
  generationId: z.uuid(),
});
export const commercePromoteResultSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  mimeType: z.enum(REFERENCE_MIME_TYPES),
  size: z
    .number()
    .int()
    .positive()
    .max(MAX_UPLOAD_BYTES),
});
export const commerceArchiveSchema = z.object({
  requestId: z.uuid(),
  revision: z.number().int().positive(),
});
export const commerceCancelSchema = commerceArchiveSchema.extend({
  runId: z.uuid(),
});
export const retouchAccessSchema = z.strictObject({ enabled: z.boolean(), submit: z.boolean() });
export type RetouchAccess = z.infer<typeof retouchAccessSchema>;

export interface CommerceGateway {
  retouchAccess?(): Promise<RetouchAccess>;
  assetUrl?(generationId: string, refresh?: boolean): Promise<{ url?: string; expired: boolean }>;
  previewForDelivery?(taskId: string, revision: number, slotId: string, generationId: string): Promise<Blob>;
  referenceUrl?(referenceId: string, refresh?: boolean): Promise<{ url?: string; expired: boolean }>;
  apparel?: ApparelGateway;
  archive(
    taskId: string,
    input: z.infer<typeof commerceArchiveSchema>,
  ): Promise<CommerceTask>;
  cancel(
    taskId: string,
    input: z.infer<typeof commerceCancelSchema>,
  ): Promise<CommerceTask>;
  promote(
    taskId: string,
    input: z.infer<typeof commercePromoteSchema>,
  ): Promise<z.infer<typeof commercePromoteResultSchema>>;
  observeSample?(input:z.infer<typeof sampleRequestSchema>):Promise<z.infer<typeof sampleReportSchema>>;
  list(sessionId: string): Promise<CommerceTask[]>;
  get(taskId: string, requestId?:string): Promise<CommerceTask>;
  create(input: z.infer<typeof commerceCreateSchema>): Promise<CommerceTask>;
  save(
    taskId: string,
    input: z.infer<typeof commerceSaveSchema>,
  ): Promise<CommerceTask>;
  submit(
    taskId: string,
    input: z.input<typeof commerceSubmitSchema>,
  ): Promise<CommerceTask>;
  select(
    taskId: string,
    input: z.infer<typeof commerceSelectSchema>,
  ): Promise<CommerceTask>;
  export(
    taskId: string,
    input: z.infer<typeof commerceExportSchema>,
  ): Promise<z.infer<typeof commerceExportResultSchema>>;
  upload(sessionId: string, reference: UploadReference, uploadGroupId?: string): Promise<string>;
}
export type CreativeCommerceTask = CommerceTask | ApparelTask;
export type CreativeCommercePlan = CommercePlan | ApparelPlan;

export function nextCommerceQuestion(
  brief: CommerceBrief,
  scene: CommerceScene,
): string | undefined {
  if (brief.contentMode === "content") {
    if (scene !== "xhs-poster") return "通用内容仅支持小红书海报。";
    if (brief.productReferenceIds.length) return "通用内容请将参考图设为风格图。";
    if (!brief.name.trim()) return "请填写海报标题。";
    if (!brief.facts.trim()) return "请填写海报内容。";
    if (brief.platform !== "xiaohongshu") return "小红书海报请选择小红书平台。";
    return;
  }
  if (scene === "xhs-poster" && brief.platform !== "xiaohongshu") return "小红书海报请选择小红书平台。";
  if (!brief.productReferenceIds.length && scene !== 'clone')
    return "请上传至少一张清晰的真实商品图。";
  if (!brief.name.trim()) return "这个商品的名称是什么？";
  if ((scene === "style-reference" || scene === 'clone') && !brief.styleReferenceIds.length)
    return "请添加一张风格参考图。";
}
export function buildCommerceSlots(
  brief: CommerceBrief,
  scene: CommerceScene,
  count: number,
  settings: z.infer<typeof commerceSettingsSchema>,
): CommerceSlot[] {
  z.number().int().min(1).max(maxCommerceSlots(scene, true)).parse(count);
  const definition = COMMERCE_SCENES.find((x) => x.id === scene)!;
  const paragraphs = (brief.contentMode === "content" ? brief.facts : brief.sellingPoints || brief.facts).split(/\n+/).map((s) => s.trim())
    .filter(Boolean);
  if (scene === "xhs-poster" && count > 1 && paragraphs.length < count - 1)
    throw new Error(
      `内容不足以分配 ${count} 张图片，请补充至少 ${count - 1} 段内容或减少图片数量。`,
    );
  return Array.from({ length: count }, (_, index) => {
    const exactText =
      scene !== "xhs-poster"
        ? ""
        : count === 1
          ? [brief.name, ...paragraphs].join("\n")
          : index === 0
            ? brief.name
            : paragraphs
                .slice(
                  Math.floor(((index - 1) * paragraphs.length) / (count - 1)),
                  Math.floor((index * paragraphs.length) / (count - 1)),
                )
                .join("\n");
    if (exactText.length > 1000)
      throw new Error(
        `第 ${index + 1} 张内容过长：每张文案最多 1000 字符。请精简内容，或按段落拆分并增加图片数量。`,
      );
    const role = scene === 'xhs-poster'
      ? index === 0 ? '海报封面' : '内容卡片'
      : definition.roles[index % definition.roles.length];
    return commerceSlotSchema.parse({
      ...settings,
      id: crypto.randomUUID(),
      role,
      ...(scene === 'product-set' && role === '商品主图' ? { category: 'white' } : {}),
      instruction: "",
      exactText,
      referenceIds: scene === 'clone'
        ? [...brief.productReferenceIds, brief.styleReferenceIds[index]].filter((id): id is string => Boolean(id))
        : [...brief.productReferenceIds, ...brief.styleReferenceIds].slice(0, 14),
    });
  });
}
export function validateCommercePlan(
  brief: CommerceBrief,
  scene: CommerceScene,
  slots: CommerceSlot[],
  templateId = 'soft-studio',
  apparel?: CommerceApparel,
  retouch?: Retouch,
) {
  (scene === 'apparel-catalog' ? planBriefSchema : commerceBriefSchema).parse(brief);
  z.array(commerceSlotSchema).min(1).max(32).parse(slots);
  if (
    slots.length >
    maxCommerceSlots(
      scene,
      slots.some((slot) => slot.outputSpec === 'desktop' || slot.outputSpec === 'mobile'),
    )
  )
    throw new Error('图片数量超过当前流程上限。');
  const question = nextCommerceQuestion(brief, scene);
  if (question) throw new Error(question);
  const references = [...brief.productReferenceIds, ...brief.styleReferenceIds];
  const guide = retouch?.stage === 'accepted' ? retouch.referenceId : undefined;
  const referenceError=checkReferences(brief,scene);
  if(referenceError) throw new Error(referenceError);
  if (new Set(slots.map((s) => s.id)).size !== slots.length)
    throw new Error("图片序号重复。");
  const submittedShots = new Map<string, number>();
  for (const [index, slot] of slots.entries()) {
    if (slot.outputSpec) {
      const size = APLUS_SPECS[slot.outputSpec];
      if (scene !== 'detail' || slot.targetWidth !== size.width || slot.targetHeight !== size.height)
        throw new Error('A+ 输出规格与目标像素不一致。');
    } else if (slot.targetWidth || slot.targetHeight) throw new Error('缺少 A+ 输出规格。');
    const prompt = compileCommerceSlot(brief, slot, templateId, slots, apparel);
    const garment =
      scene === 'apparel-catalog' && !!apparel?.presentation && apparel.presentation.version >= 2;
    if (garment || (slot.shoot && (scene === 'product-main' || scene === 'product-set'))) {
      // Resolve all locks and defaults first. Different slot IDs and labels
      // alone cannot justify buying the exact same material and shot twice.
      const normalized =
        garment || slot.shoot?.staging?.revision === 4
          ? prompt.normalize('NFKC').replace(/[\s，,。;；！!？?]+/gu, '')
          : prompt;
      const key = JSON.stringify([
        slot.referenceIds,
        slot.provider,
        slot.model,
        slot.aspectRatio,
        slot.resolution,
        normalized,
      ]);
      const previous = submittedShots.get(key);
      if (previous !== undefined) {
        throw new Error(
          `第 ${previous + 1} 张与第 ${index + 1} 张的原图与拍摄要求完全相同，请调整取景或减少张数。`,
        );
      }
      submittedShots.set(key, index);
    }
    const capability = resolveImageModel(slot).capability;
    const maxReferences = capability.maxReferences ?? 10;
    if (slot.referenceIds.length > maxReferences)
      throw new Error(`当前图片模型每张最多 ${maxReferences} 张参考图，请调整引用后再保存。`);
    if (
      !capability.aspectRatios.includes(slot.aspectRatio) ||
      !capability.resolutions.includes(slot.resolution)
    )
      throw new Error("暂不支持当前尺寸，请调整比例或分辨率。");
    if (
      new Set(slot.referenceIds).size !== slot.referenceIds.length ||
      slot.referenceIds.some((id) => !references.includes(id) && !(
        id === guide && slot.retouch?.kind==='guide' && slot.retouch.referenceId===id &&
        retouch?.guideSlotIds.includes(slot.id)
      )) ||
      (brief.contentMode !== "content" && scene !== 'clone' && !slot.referenceIds.some((id) => brief.productReferenceIds.includes(id))) ||
      (scene === 'clone' && slot.referenceIds.filter(id => brief.styleReferenceIds.includes(id)).length !== 1)
    )
      throw new Error("每张销售图片都需要有效商品引用，且不能引用方案外素材。");
  }
}
export function parseCommerceEdit(
  message: string,
  count: number,
): { indexes: number[]; instruction: string } | undefined {
  if (
    /[?？]|不(?:要)?(?:改|生成)|先.*(?:讨论|分析)/.test(message) ||
    !/改|换|调整|替换|去掉|添加/.test(message)
  )
    return;
  if (/整套|这一套|全部/.test(message))
    return {
      indexes: Array.from({ length: count }, (_, i) => i),
      instruction: message,
    };
  const match = message.match(/第\s*(\d{1,2}|[一二三四五六七八九十]+)\s*张/);
  if (!match?.[1]) return;
  const number = Number(match[1]) || (match[1] === '十' ? 10 : match[1].startsWith('十') ? 10 + '一二三四五六七八九'.indexOf(match[1][1]!) + 1 : '一二三四五六七八九'.indexOf(match[1]) + 1);
  if (number < 1 || number > count) return;
  return { indexes: [number - 1], instruction: message };
}
export function commerceSlotFingerprint(
  plan: CommercePlan,
  slot: CommerceSlot,
) {
  return JSON.stringify({
    brief: plan.brief,
    templateId: plan.templateId,
    slot,
  });
}
