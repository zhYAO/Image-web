import { MAX_PRODUCT_REFERENCES, MAX_STYLE_REFERENCES, MAX_UPLOAD_BYTES, REFERENCE_MIME_TYPES } from './reference-image';
import { creditConfirmationSchema } from "./credits";
import { compileCommerceSlot } from './commerce-prompt';
import { z } from "zod";
import { COMMERCE_SCENES } from "./commerce-templates";
import { resolveImageModel } from "./model-registry";
import { APLUS_SPECS, DETAIL_MODULES, SELLING_LAYOUTS, maxCommerceSlots } from './commerce-workflows';
import type { UploadReference } from "./types";
import type { ApparelGateway, ApparelTask, ApparelPlan } from './apparel';

export { compileCommerceSlot };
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
export const commerceSlotSchema = commerceSettingsSchema.extend({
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
export const commercePlanSchema = z.object({
  scene: commerceSceneSchema,
  brief: commerceBriefSchema,
  templateId: z.string().min(1),
  slots: z.array(commerceSlotSchema).min(1).max(32),
}).superRefine((plan, context) => {
  if (plan.scene === "apparel-catalog") context.addIssue({ code: "custom", path: ["scene"], message: "服装商品图片须使用固定排版契约。" });
  if (plan.slots.length > maxCommerceSlots(plan.scene, plan.slots.some(slot => slot.outputSpec === 'desktop' || slot.outputSpec === 'mobile')))
    context.addIssue({ code: 'custom', path: ['slots'], message: '图片数量超过当前流程上限。' });
});
export type CommercePlan = z.infer<typeof commercePlanSchema>;
export const commerceItemSchema = z.object({
  slotId: z.uuid(),
  batchId: z.uuid(),
  generationId: z.uuid(),
  status: z.enum(["pending", "processing", "succeeded", "failed"]),
  url: z.string().optional(),
  expired: z.boolean().optional(),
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
  packageOrderId:z.uuid().optional(),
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
  billing: creditConfirmationSchema.optional(),
  requestId: z.uuid(),
  revision: z.number().int().positive(),
  slotIds: z.array(z.uuid()).min(1).max(32),
  recreate: z.boolean().default(false),
  source: z.enum(["direct", "chat_tool"]).default("direct"),
});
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
export const commerceDownloadSchema = commerceExportSchema.extend({
  mode: z.enum(['single', 'zip', 'long', 'preview']),
  format: z.enum(['jpg', 'png']),
  focus: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
  safeExport: z.literal('ec03-white-8').optional(),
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
export interface CommerceGateway {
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
  list(sessionId: string): Promise<CommerceTask[]>;
  get(taskId: string): Promise<CommerceTask>;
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
  templateId = "soft-studio",
) {
  commerceBriefSchema.parse(brief);
  z.array(commerceSlotSchema).min(1).max(32).parse(slots);
  if (slots.length > maxCommerceSlots(scene, slots.some(slot => slot.outputSpec === 'desktop' || slot.outputSpec === 'mobile')))
    throw new Error('图片数量超过当前流程上限。');
  const question = nextCommerceQuestion(brief, scene);
  if (question) throw new Error(question);
  const references = [...brief.productReferenceIds, ...brief.styleReferenceIds];
  if (brief.productReferenceIds.length > 6 || brief.styleReferenceIds.length > (scene === 'clone' ? 20 : 8) || new Set(references).size !== references.length)
    throw new Error("商品图最多 6 张，复刻参考图最多 20 张，且素材不可重复。");
  if (new Set(slots.map((s) => s.id)).size !== slots.length)
    throw new Error("图片序号重复。");
  for (const slot of slots) {
    if (slot.outputSpec) {
      const size = APLUS_SPECS[slot.outputSpec];
      if (scene !== 'detail' || slot.targetWidth !== size.width || slot.targetHeight !== size.height)
        throw new Error('A+ 输出规格与目标像素不一致。');
    } else if (slot.targetWidth || slot.targetHeight) throw new Error('缺少 A+ 输出规格。');
    compileCommerceSlot(brief, slot, templateId, slots);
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
      slot.referenceIds.some((id) => !references.includes(id)) ||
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
