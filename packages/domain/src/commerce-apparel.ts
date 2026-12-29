import { z } from 'zod';
import { productRegionSchema } from './commerce-direction';

export const APPAREL_AI = ['hero', 'angles', 'fabric', 'outfit'] as const;
export const APPAREL_MODULES = [...APPAREL_AI, 'size'] as const;
export type ApparelModuleId = (typeof APPAREL_MODULES)[number];
export const APPAREL_SHOTS = {
  hero: {
    name: '整套首屏',
    caption: '展示完整廓形，保留领口和衣身细节',
    prompt: '单件成衣正面全貌。保持真实廓形、面料、领口、袖口、门襟和下摆，干净柔和的棚拍背景。',
  },
  angles: {
    name: '多角度版型',
    caption: '展示正面、侧面或后背轮廓',
    prompt: '在一张画面内有序展示原图可见的不同角度与垂坠感，只表现有照片依据的角度，避免虚构背面结构。',
  },
  fabric: {
    name: '面料与工艺微距',
    caption: '放大织物、缝线与细节',
    prompt: '自然侧光微距摄影。聚焦一处照片可证实的面料、缝线或收边细节，保留可辨认的上下文。',
  },
  outfit: {
    name: '穿搭场景展示',
    caption: '自然光下展示穿搭与上身比例',
    prompt: '自然光生活场景，一位成年模特穿着同款成衣，配饰简洁，完整展示服装与上身比例。',
  },
  size: { name: '尺码与面料信息', caption: '按填写内容直接排版，不经过 AI 重绘', prompt: '' },
} as const;
const columnKey = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/)
  .refine((k) => !Object.hasOwn(Object.prototype, k));
export const sizeColumnSchema = z
  .object({
    key: columnKey,
    label: z.string().trim().min(1).max(32),
    unit: z.string().trim().max(12).optional(),
  })
  .strict();
export const sizeRowSchema = z.record(columnKey, z.string().max(64));
export const sizingSchema = z.object({
  sizeColumns: z.array(sizeColumnSchema).max(12),
  sizeRows: z.array(sizeRowSchema).max(40),
  sku: z.string().max(80).optional(),
  fabric: z.string().max(500).optional(),
  care: z.string().max(500).optional(),
});
export type Sizing = z.infer<typeof sizingSchema>;
export function filledSizeRows(data: Sizing) {
  return data.sizeRows.filter((row) => data.sizeColumns.some((col) => row[col.key]?.trim()));
}
export function hasSizing(data: Sizing) {
  return Boolean(data.fabric?.trim() || filledSizeRows(data).length);
}
// Input labels describe the uploaded garment, never a generated view or a logo.
// No projection defaults here. Older paid tasks must remain byte-compatible.
export const garmentViewSchema = z.enum(['auto', 'front', 'back', 'side', 'worn', 'detail']);
export const garmentKindSchema = z.enum(['auto', 'top', 'bottom', 'dress', 'set']);
export const garmentHeroSchema = z.enum(['auto', 'flat', 'volume', 'hanger']);
export const garmentFocusSchema = z.strictObject({ id: z.uuid(), box: productRegionSchema });
// Keep coordinates on the upright source. Normalize floating point noise
// after pointer drags before checking for a duplicate on the same photo.
export function garmentExtractKey({ id, box }: z.infer<typeof garmentFocusSchema>) {
  return [id, ...[box.x, box.y, box.w, box.h].map((n) => Math.round(n * 100000))].join(':');
}
// Every change to a paid prompt preserves its previous compiler for replay.
// 1 views, 2 constraints, 3 fabric focus, 4 pose, 5 rail, 6 layers, 7 rear and profile support.
// 8 binds optional detail extracts to their original and separates garment construction from pose.
// 9 separates posing from garment cuts, and respects the visible face of each extract.
// 10 positions unverified sleeves and frames tight details independently from full shots.
export const GARMENT_PHOTO_VERSION = 10;
export const garmentPresentationSchema = z.strictObject({
  version: z.literal([1, 2, 3, 4, 5, 6, 7, 8, 9, GARMENT_PHOTO_VERSION]),
  fabricFocus: garmentFocusSchema.optional(),
  garment: garmentKindSchema,
  heroStyle: garmentHeroSchema,
  inputs: z
    .array(z.strictObject({ id: z.uuid(), view: garmentViewSchema, extract: garmentFocusSchema.optional() }))
    .min(1)
    .max(10),
});
export type GarmentPresentation = z.infer<typeof garmentPresentationSchema>;
export type GarmentView = z.infer<typeof garmentViewSchema>;
export type GarmentShot = (typeof APPAREL_AI)[number];

export const commerceApparelSchema = sizingSchema
  .extend({
    renderVersion: z.literal(1),
    presentation: garmentPresentationSchema.optional(),
    logoReferenceId: z.uuid().optional(),
    productName: z.string().max(160).optional(),
    color: z.string().max(80).optional(),
    modules: z
      .array(
        z.discriminatedUnion('kind', [
          z.strictObject({ id: z.enum(APPAREL_AI), kind: z.literal('ai'), slotId: z.uuid() }),
          z.strictObject({ id: z.literal('size'), kind: z.literal('rendered') }),
        ]),
      )
      .min(1)
      .max(5),
  })
  .strict()
  .superRefine((data, ctx) => {
    const presentation = data.presentation;
    const seen = new Set<string>();
    for (const photo of presentation?.inputs ?? []) {
      if (!photo.extract) continue;
      const { id, box } = photo.extract;
      const parent = presentation!.inputs.find((p) => p.id === id);
      if (
        presentation!.version < 8 ||
        photo.view !== 'detail' ||
        !parent ||
        parent.view === 'detail' ||
        parent.extract ||
        id === photo.id
      ) {
        ctx.addIssue({
          code: 'custom',
          message: '实拍局部须来自同组服装全图，不能来自 Logo、另一张局部或旧版方案。',
        });
      }
      const key = garmentExtractKey(photo.extract);
      if (seen.has(key) || (box.w === 1 && box.h === 1))
        ctx.addIssue({ code: 'custom', message: '请勿重复添加相同选区或整张原图。' });
      seen.add(key);
    }
    const focus = presentation?.fabricFocus;
    if (
      focus &&
      (!data.presentation ||
        data.presentation.version < 3 ||
        !data.presentation.inputs.some((photo) => photo.id === focus.id) ||
        !data.modules.some((m) => m.id === 'fabric'))
    ) {
      ctx.addIssue({ code: 'custom', message: '微距选区必须对应本次服装原图和已选择的微距模块。' });
    }
    const keys = new Set(data.sizeColumns.map((col) => col.key));
    if (
      keys.size !== data.sizeColumns.length ||
      data.sizeRows.some((row) => Object.keys(row).some((key) => !keys.has(key)))
    )
      ctx.addIssue({ code: 'custom', message: '请检查尺码列名和对应的数值。' });
    if (new Set(data.modules.map((mod) => mod.id)).size !== data.modules.length)
      ctx.addIssue({ code: 'custom', message: '每项服装模块只能选择一次。' });
    if (data.modules.some((mod) => mod.kind === 'rendered') && !hasSizing(data))
      ctx.addIssue({ code: 'custom', message: '请先填写尺码或面料。' });
  });
export type CommerceApparel = z.infer<typeof commerceApparelSchema>;
