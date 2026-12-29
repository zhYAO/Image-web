import { describe, expect, it } from 'vitest';
import {
  APPAREL_SHOTS,
  GARMENT_PHOTO_VERSION,
  commercePlanSchema,
  compileCommerceSlot,
  garmentAllowsDetail,
  garmentCoverId,
  garmentDefaultFrame,
  garmentFocusLabel,
  garmentFrame,
  garmentShotReferences,
  garmentSlotFrame,
  validateCommercePlan,
  type CommerceApparel,
  type CommercePlan,
  type CommerceSlot,
  type GarmentPresentation,
  type GarmentShot,
} from '../src';

type Photo = GarmentPresentation['inputs'][number];
const front: Photo = { id: crypto.randomUUID(), view: 'front' };
const back: Photo = { id: crypto.randomUUID(), view: 'back' };
const worn: Photo = { id: crypto.randomUUID(), view: 'worn' };
const profile: Photo = { id: crypto.randomUUID(), view: 'side', sideFacing: 'back' };
const pocket = { x: 0.23, y: 0.28, w: 0.24, h: 0.25 };
const detail = (parent: Photo, box = pocket): Photo => ({
  id: crypto.randomUUID(),
  view: 'detail',
  extract: { id: parent.id, box },
});

// Start at the API boundary. The browser's draft normalizer must not repair
// a stale association between a paid slot, its source and its focus here.
function catalog(
  productName: string,
  inputs: Photo[],
  shots: GarmentShot[],
  options: Partial<Pick<GarmentPresentation, 'version' | 'fabricFocus'>> = {},
  logo?: string,
) {
  const presentation: GarmentPresentation = {
    version: GARMENT_PHOTO_VERSION,
    garment: 'auto',
    heroStyle: 'auto',
    inputs,
    ...options,
  };
  const products = inputs.map((p) => p.id);
  const styles = logo ? [logo] : [];
  const slots: CommerceSlot[] = shots.map((id) => ({
    id: crypto.randomUUID(),
    role: APPAREL_SHOTS[id].name,
    provider: 'openai',
    model: 'gpt-image-2.6-flare',
    aspectRatio: '3:4',
    resolution: '1K',
    instruction: '',
    textMode: 'none',
    exactText: '',
    referenceIds: garmentShotReferences(presentation, id, products, styles),
  }));
  const apparel: CommerceApparel = {
    renderVersion: 1,
    productName,
    presentation,
    logoReferenceId: logo,
    sizeColumns: [],
    sizeRows: [],
    modules: shots.map((id, i) => ({ id, kind: 'ai', slotId: slots[i]!.id })),
  };
  return {
    scene: 'apparel-catalog',
    templateId: 'soft-studio',
    slots,
    apparel,
    brief: {
      name: productName,
      platform: 'taobao',
      placement: '商品展示',
      facts: '',
      sellingPoints: '',
      productReferenceIds: products,
      styleReferenceIds: styles,
      description: '',
    },
  } satisfies CommercePlan;
}

function render(input: CommercePlan) {
  const p = commercePlanSchema.parse(JSON.parse(JSON.stringify(input)));
  validateCommercePlan(p.brief, p.scene, p.slots, p.templateId, p.apparel);
  return p.slots.map((slot) => compileCommerceSlot(p.brief, slot, p.templateId, p.slots, p.apparel));
}

describe('ordered product evidence across saved garment plans', () => {
  it('selects a real face per module without reordering the uploaded evidence', () => {
    const photos = [worn, back, front];
    const plan = catalog('系带风衣', photos, ['hero', 'angles', 'outfit']);
    const frames = plan.slots.map((s) => garmentSlotFrame(plan.apparel, s));
    expect(garmentCoverId(photos)).toBe(front.id);
    expect(frames.map((f) => f?.index)).toEqual([2, 1, 0]);
    expect(frames.map((f) => f?.view)).toEqual(['front', 'back', 'worn']);
    const [hero, rear, look] = render(plan);
    expect(hero).toMatch(/第3张的可见结构.*正面/);
    expect(hero).toContain('带尾');
    expect(rear).toMatch(/第2张的可见结构.*仅拍已知背面/);
    expect(look).toMatch(/第1张的可见结构/);
    expect(plan.brief.productReferenceIds).toEqual(photos.map((p) => p.id));
    expect(commercePlanSchema.safeParse({ ...plan, slots: [...plan.slots].reverse() }).success).toBe(false);
  });

  it.each([15, 16, 17] as const)(
    'replays v%i with a second face, two identical boxes and a logo',
    (version) => {
      const flap = detail(front);
      const other = detail(back);
      const logo = crypto.randomUUID();
      const photos = [back, other, front, flap];
      const plan = catalog(
        '双袋衬衫',
        photos,
        ['fabric', 'hero'],
        { version, fabricFocus: flap.extract },
        logo,
      );
      const full = [...photos.map((p) => p.id), logo];
      const [macro, hero] = render(plan);
      expect(plan.slots[0]?.referenceIds).toEqual(version === 15 ? full : [flap.id, logo]);
      expect(plan.slots[1]?.referenceIds).toEqual(full);
      expect(hero).toContain('第5张仅为透明品牌标识');
      expect(macro).toContain(version === 15 ? '第4张实拍裁片' : '第1张实拍裁片');
      expect(macro).toContain(version === 15 ? '第5张仅为透明品牌标识' : '第2张仅为透明品牌标识');
      expect(macro).not.toMatch(/横向放大|第2张实拍裁片/);
      expect(garmentAllowsDetail(plan.apparel, plan.slots[0])).toBe(false);
      plan.slots[0]!.referenceIds = [other.id, logo];
      expect(commercePlanSchema.safeParse(plan).success).toBe(false);
    },
  );

  it('keeps a marked pocket in original coordinates until its exact crop is attached', () => {
    const cuff = detail(front, { ...pocket, y: 0.7 });
    const focus = { id: front.id, box: pocket };
    const plan = catalog('衬衫', [front, cuff], ['fabric'], { fabricFocus: focus });
    const slot = plan.slots[0]!;
    slot.instruction = '画面左侧的胸袋袋盖';
    expect(garmentFocusLabel(pocket)).toContain('左侧');
    expect(slot.referenceIds).toEqual([front.id, cuff.id]);
    expect(render(plan)[0]).toContain('横向23%到47%');
    expect(garmentDefaultFrame(plan.apparel, slot)).toEqual({ fit: 'contain' });
    expect(garmentAllowsDetail(plan.apparel, slot)).toBe(true);
    slot.instruction = '画面右侧的胸袋袋盖';
    expect(() => render(plan)).toThrow(/左右方向相反/);
    expect(garmentAllowsDetail(plan.apparel, slot)).toBe(false);
  });

  it('rejects orphaned, chained, almost identical and full-frame extracts before compilation', () => {
    const original = detail(front);
    const bad = [
      detail(back),
      detail(original),
      detail(front, { ...pocket, x: pocket.x + 1e-8 }),
      detail(front, { x: 0, y: 0, w: 1, h: 1 }),
    ];
    for (const photo of bad) {
      const plan = catalog('针织开衫', [front, original, photo], ['fabric']);
      expect(commercePlanSchema.safeParse(plan).success).toBe(false);
    }
    expect(commercePlanSchema.safeParse(catalog('针织开衫', [original], ['hero'])).success).toBe(false);
    const plain: Photo = { id: crypto.randomUUID(), view: 'detail' };
    expect(commercePlanSchema.safeParse(catalog('针织开衫', [plain], ['hero'])).success).toBe(false);
    const macro = catalog('针织开衫', [plain], ['fabric']);
    expect(garmentSlotFrame(macro.apparel, macro.slots[0])).toMatchObject({ macro: true, view: 'detail' });
    expect(render(macro)[0]).toContain('只重拍清楚的局部');
  });
});

describe('presentation respects the photographed structure and explicit limits', () => {
  it('uses a side-back photo for a single layout or a hanging companion, never a full rear', () => {
    const alone = catalog('白色长裤', [profile], ['angles']);
    const pair = catalog('白色长裤', [profile], ['hero', 'angles']);
    for (const [plan, support] of [
      [alone, 'flat'],
      [pair, 'hanger'],
    ] as const) {
      const slot = plan.slots.at(-1)!;
      expect(garmentSlotFrame(plan.apparel, slot)).toMatchObject({
        view: 'side',
        sideFacing: 'back',
        support,
      });
      expect(render(plan).at(-1)).toContain('依据实拍侧后方');
      slot.instruction = '主拍侧前方';
      expect(() => render(plan)).toThrow(/侧前方/);
      slot.instruction = '仅拍背面';
      expect(() => render(plan)).toThrow(/上传并标明背面/);
    }
  });

  it('distinguishes a locked camera from background-only work and denies contradictory setups', () => {
    const plan = catalog('短身夹克', [front], ['hero', 'angles']);
    plan.brief.description = '仅换背景';
    expect(() => render(plan)).toThrow(/一张 AI 图片/);
    plan.brief.description = '保持原图机位';
    const [hero, second] = render(plan);
    expect(hero).toContain('重新布光');
    expect(second).toContain('可见侧缝');
    expect(second).not.toContain('偏转');
    plan.brief.description = '不要平铺，不要衣架，不要隐形人台';
    expect(() => render(plan)).toThrow(/展示方式/);
    const cutout = catalog('短身夹克', [front], ['hero']);
    cutout.slots[0]!.instruction = '仅换背景';
    expect(render(cutout)[0]).not.toMatch(/重新布光|重新整理/);
  });

  it('keeps requested motion local to the chosen shot and respects a retained inner layer', () => {
    const dress = catalog('吊带连衣裙', [worn], ['hero', 'angles']);
    const stills = dress.slots.map((slot) => garmentSlotFrame(dress.apparel, slot));
    expect(stills.map((shot) => shot?.support)).toEqual(['flat', 'hanger']);
    expect(stills[0]?.caution).toContain('静止全貌');
    dress.slots[1]!.instruction = '表现裙摆随风飘动';
    const [cover, moving] = render(dress);
    expect(cover).toContain('肩带');
    expect(moving).toContain('按指定动态');
    const knit = catalog('镂空针织开衫', [worn], ['hero']);
    expect(garmentFrame(knit.apparel, 'hero', '', '').caution).toContain('内搭');
    expect(garmentFrame(knit.apparel, 'hero', '保留内搭', '').caution).toBeUndefined();
    expect(render(knit)[0]).toContain('透空');
  });

  it('keeps legacy fastening semantics and scopes new accessory instructions to the right shot', () => {
    const plan = (version: 16 | 17) => {
      const p = catalog('大格纹外套', [worn], ['outfit'], { version });
      p.brief.description = '去掉围巾和挎包，敞开穿着';
      p.slots[0]!.instruction = '沿衣扣上下的主料核对花纹';
      return p;
    };
    expect(render(plan(16))[0]).toContain('沿原有开合状态');
    const p = plan(17);
    const [surface] = render(p);
    expect(surface).toContain('两条原有衣边');
    expect(surface).toContain('沿袖身追到肩点');
    expect(surface).toContain('包带与包身一起移出');
    p.slots[0]!.instruction = '扣上外套，保留挎包';
    const [closed] = render(p);
    expect(closed).toContain('沿原有开合状态');
    expect(closed).not.toContain('包带与包身一起移出');
  });
});
