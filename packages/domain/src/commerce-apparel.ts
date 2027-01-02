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
export const sideFacingSchema = z.enum(['front', 'back']);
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
// 11 separates a marked field of view from whole-garment composition.
// 12 distinguishes which panel a profile exposes. It remains a side view.
// 13 isolates patterned panels and anchors hanging trouser hems to the photographed plane.
// 14 separates the visible face from the arrangement of empty legs and checks clothing beneath overlays.
// 15 frames separate hems on side flat lays and preserves the visible width of the detail field.
// 16 sends only a bound extract and the optional logo to its focused macro.
// 17 disambiguates button placement and fastening on patterned outfits.
// 18 keeps the observed face independent of how the garment was photographed.
// 19 adds independent confirmation of structure even on an unprinted garment.
// 20 separates print and construction evidence on worn views.
export const garmentDetailStateSchema = z.enum(['print', 'partial-print', 'missing', 'clear', 'complete']);
// 21 distinguishes the visible outline of a worn garment from a temporary pose.
// 22 follows each visible edge. 23 keeps fastening, cuff and trim evidence independent of pose.
// A pose belongs to an uploaded view. It is never evidence of a hidden
// construction, print, body measurement or garment category.
const cuffSchema = z.enum(['outer', 'inner', 'straight', 'tucked']);
const visibleSides = z.enum(['left', 'right', 'both']);
export const MAX_VISIBLE_BUTTONS = 16;
export const wornDetailsSchema = z
  .strictObject({
    placket: z.enum(['open', 'closed', 'partial']).optional(),
    // A side without its complete visible count is not a row observation.
    buttonRow: z
      .strictObject({
        side: z.enum(['left', 'right']),
        count: z.number().int().min(1).max(MAX_VISIBLE_BUTTONS),
      })
      .optional(),
    chestFlaps: visibleSides.optional(),
    waistFlaps: visibleSides.optional(),
    leftCuff: cuffSchema.optional(),
    rightCuff: cuffSchema.optional(),
    facing: z.enum(['left', 'right']).optional(),
    hemLifted: z.literal(true).optional(),
  })
  .refine((value) => Object.values(value).some(Boolean), '请标明一项实拍细节或清除标注。');
export type WornDetails = z.infer<typeof wornDetailsSchema>;
export function hasFrontMarks(d?: WornDetails) {
  return !!(d?.buttonRow || d?.chestFlaps || d?.waistFlaps);
}

// Describe what can be seen on this particular panel. A hidden flap is
// neither evidence for a mirrored pocket nor evidence of a missing pocket.
export function frontPanelNotes(d?: WornDetails) {
  if (!d) return '';
  const side = { left: '左', right: '右' };
  const row = d.buttonRow;
  const flap = (name: string, position?: WornDetails['chestFlaps']) =>
    !position
      ? ''
      : name + '袋盖' + (position === 'both' ? '在画面两侧可见。' : '只在画面' + side[position] + '侧可见。');
  return (
    (row ? '画面' + side[row.side] + '襟共' + row.count + '颗明扣，对襟不加明扣。' : '') +
    flap('胸前', d.chestFlaps) +
    flap('腰间', d.waistFlaps)
  );
}

export function hiddenCuff(details?: WornDetails) {
  return details?.leftCuff === 'tucked' || details?.rightCuff === 'tucked';
}
// 24 records the photographed opening, cuffs, profile and temporary hem lift.
// 25 refines unmarked front proofs without changing saved directions.
// 26 preserves the position of visible buttons independently on each edge.
// 27 traces sleeve surfaces and occlusion on each side of a worn garment.
// 28 follows the photographed wrists and pocket rows on an automatic front cover.
// 29 keeps confirmed cuff faces at the observed wrists and preserves rear occlusion.
// 30 binds observed fasteners to the photographed front panel only.
// 31 preserves the opening and arm positions of a single worn front.
// 32 isolates the original silhouette on a single worn front cover.
// 33 guards worn-to-still-life detail fidelity, strict local macro boundaries, and explicit view degradation.
export const GARMENT_PHOTO_VERSION = 33;
export const garmentPresentationSchema = z
  .strictObject({
    version: z.literal([
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
      10,
      11,
      12,
      13,
      14,
      15,
      16,
      17,
      18,
      19,
      20,
      21,
      22,
      23,
      24,
      25,
      26,
      27,
      28,
      29,
      30,
      31,
      32,
      GARMENT_PHOTO_VERSION,
    ]),
    fabricFocus: garmentFocusSchema.optional(),
    garment: garmentKindSchema,
    heroStyle: garmentHeroSchema,
    inputs: z
      .array(
        z.strictObject({
          id: z.uuid(),
          view: garmentViewSchema,
          sideFacing: sideFacingSchema.optional(),
          onBody: z.literal(true).optional(),
          detailState: garmentDetailStateSchema.optional(),
          wornDetails: wornDetailsSchema.optional(),
          extract: garmentFocusSchema.optional(),
        }),
      )
      .min(1)
      .max(10),
  })
  .superRefine(({ version, inputs }, ctx) => {
    inputs.forEach((photo, i) => {
      const d = photo.wornDetails;
      if (d) {
        const facing = photo.view;
        const unavailable =
          version < 24 ||
          !photo.onBody ||
          photo.extract ||
          !(facing === 'front' || facing === 'side' || facing === 'back');
        if (
          unavailable ||
          (d.placket && facing !== 'front') ||
          (hasFrontMarks(d) && (version < 30 || facing !== 'front')) ||
          (d.facing && facing !== 'side') ||
          (d.hemLifted && facing === 'back') ||
          ((d.leftCuff || d.rightCuff) && facing === 'side') ||
          (hiddenCuff(d) && facing !== 'back')
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['inputs', i, 'wornDetails'],
            message: '穿搭细节须与本张原片的视图对应，请重新核对。',
          });
        } else if (hiddenCuff(d) && garmentStructureConfirmed(photo)) {
          ctx.addIssue({
            code: 'custom',
            path: ['inputs', i, 'detailState'],
            message: '袖口收在身前时不能确认关键结构完整可见，请核对穿搭细节或补图。',
          });
        }
      }
      if (!photo.onBody && !photo.detailState) return;
      if (
        version < 18 ||
        (version < 19 && photo.detailState === 'clear') ||
        (version < 20 && photo.detailState === 'complete') ||
        photo.extract ||
        photo.view === 'detail' ||
        (photo.onBody && (photo.view === 'auto' || photo.view === 'worn'))
      )
        ctx.addIssue({
          code: 'custom',
          path: ['inputs', i],
          message: '请在新版服装原片上核对穿搭、可见面与印花。实拍局部不能替代全貌。',
        });
    });
  });
export type GarmentPresentation = z.infer<typeof garmentPresentationSchema>;
export type GarmentView = z.infer<typeof garmentViewSchema>;
export type GarmentShot = (typeof APPAREL_AI)[number];

type SourcePhoto = GarmentPresentation['inputs'][number];
export function garmentPrintConfirmed(photo: Pick<SourcePhoto, 'detailState'>) {
  return photo.detailState === 'print' || photo.detailState === 'complete';
}

export function garmentStructureConfirmed(photo: Pick<SourcePhoto, 'detailState'>) {
  return photo.detailState === 'clear' || photo.detailState === 'complete';
}

// Only named, matching full views can supply complementary evidence.
// An unspecified worn view, crop or opposite side cannot fill a gap.
export function sameGarmentFace(first: SourcePhoto, other: SourcePhoto) {
  return (
    (first.view === 'front' || first.view === 'back' || first.view === 'side') &&
    first.view === other.view &&
    first.sideFacing === other.sideFacing &&
    !first.extract &&
    !other.extract
  );
}

export function garmentPrintSource(p: GarmentPresentation, index: number) {
  const selected = p.inputs[index]!;
  if (garmentPrintConfirmed(selected)) return index;
  if (p.version < 20) return -1;
  return p.inputs.findIndex((photo) => sameGarmentFace(selected, photo) && garmentPrintConfirmed(photo));
}

export function wornPhoto(photo: SourcePhoto) {
  return photo.view === 'worn' || !!photo.onBody;
}

// Evidence and human review use the same vocabulary. This does not
// identify a motif from pixels or change an archived shot.
export function mentionsGarmentPrint(text: string) {
  return /印花|图案|绣字|绣花|刺绣|贴花|花纹|织标|字样|字母|绣标|印字|徽标|纹样|lettering|graphics?|embroid|\b(?:letters?|emblems?|logos?|prints?|printed|printing)\b/iu.test(
    text,
  );
}

// Do not change the older print classifier, which also guards paid replays.
export function mentionsGarmentPattern(text: string) {
  return (
    mentionsGarmentPrint(text) ||
    /格纹|格子|菱纹|菱格|条纹|提花|字牌|贴布字|贴章|徽章|标志|印字|织字|\b(?:stripes?|striped|plaid|argyle|jacquard|monograms?|patches|patch)\b/iu.test(
      text,
    )
  );
}

// Keep a reported gap out of the full-shot prompt, including when another
// upload looks usable. A new upload ID cannot establish a matching print.
export function garmentGap(p: GarmentPresentation) {
  if (p.version < 18) return;
  const i = p.inputs.findIndex(
    (photo) => photo.detailState === 'partial-print' || photo.detailState === 'missing',
  );
  if (i < 0) return;
  const part = p.inputs[i]!.detailState === 'partial-print' ? '印花被挡住或未拍全' : '关键部位看不清';
  return (
    '图 ' +
    (i + 1) +
    ' 的' +
    part +
    '。请补拍同款同色同面的清晰全貌，替换或移除这张图。' +
    (p.version >= 20 ? '补拍后请重新核对视图、标注和仍适用的遮挡说明。' : '')
  );
}

// The full brief stays ordered for ownership, re-editing and comparison.
// Only a matching, explicitly uploaded detail changes the provider input.
export function garmentFocusedDetail(p: GarmentPresentation | undefined) {
  if (!p?.fabricFocus) return;
  const key = garmentExtractKey(p.fabricFocus);
  return p.inputs.find(
    (photo) => photo.view === 'detail' && photo.extract && garmentExtractKey(photo.extract) === key,
  );
}

export function garmentShotReferences(
  p: GarmentPresentation | undefined,
  shot: GarmentShot | undefined,
  products: string[],
  styles: string[],
) {
  const detail = p && p.version >= 16 && shot === 'fabric' ? garmentFocusedDetail(p) : undefined;
  return detail ? [detail.id, ...styles] : [...products, ...styles];
}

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
      if (photo.sideFacing && (presentation!.version < 12 || photo.view !== 'side'))
        ctx.addIssue({ code: 'custom', message: '仅新版侧面照片可标注偏前或偏后方向。' });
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
    if (
      focus &&
      data.presentation &&
      data.presentation.version >= 33 &&
      ((focus.box.w === 1 && focus.box.h === 1) || focus.box.w * focus.box.h > 0.85)
    ) {
      ctx.addIssue({ code: 'custom', message: '微距选区不能覆盖整张原图，请缩小到真实服装局部。' });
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
