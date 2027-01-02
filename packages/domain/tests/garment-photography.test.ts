import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  APPAREL_SHOTS,
  retouchPreview,
  applyRetouch,
  retouchRoute,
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
  validateCommercePlan(p.brief, p.scene, p.slots, p.templateId, p.apparel, p.retouch);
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

describe('retouching follows the garment evidence', () => {
  const source = () => ({
    taskId: crypto.randomUUID(),
    revision: 1,
    generationId: crypto.randomUUID(),
    selectionVersion: 1,
  });
  it('buys one photograph first, keeps its paid identity and never passes it to the bound crop', () => {
    const crop = detail(front);
    const logo = crypto.randomUUID();
    const goal = catalog(
      '不对称扣衬衫',
      [front, crop],
      ['fabric', 'hero', 'outfit'],
      { fabricFocus: crop.extract },
      logo,
    );
    const snapshot = structuredClone(goal);
    const preview = retouchPreview(goal, 'first');
    expect(preview.slots.map((s) => s.id)).toEqual([goal.slots[1]!.id]);
    expect(preview.slots[0]!.referenceIds).toEqual([front.id, crop.id, logo]);
    expect(preview.apparel?.modules.map((m) => m.id)).toEqual(['hero']);
    expect(render(preview)[0]).toContain('商品精修');
    const guide = crypto.randomUUID();
    const next = applyRetouch(preview, { ...source(), referenceId: guide });
    expect(next.brief).toEqual(goal.brief);
    expect(next.slots.map((s) => s.id)).toEqual(goal.slots.map((s) => s.id));
    expect(next.slots.map((s) => s.referenceIds)).toEqual([
      [crop.id, logo],
      [front.id, crop.id, logo],
      [front.id, crop.id, guide, logo],
    ]);
    const prompts = render(next);
    expect(prompts[1]).toEqual(render(preview)[0]);
    expect(prompts[0]).toEqual(render(goal)[0]);
    expect(prompts[2]).toContain('第3张是已确认的美化图');
    expect(prompts[2]).toContain('第4张仅为透明品牌标识');
    expect(goal).toEqual(snapshot);
    expect(() => retouchPreview(next, 'first')).toThrow();
    expect(() => applyRetouch(next, source())).toThrow();
    for (const attack of [
      { ...preview, slots: goal.slots },
      { ...next, retouch: undefined },
      { ...next, slots: next.slots.map((s, i) => (i ? s : { ...s, referenceIds: [guide, logo] })) },
      { ...next, brief: { ...next.brief, productReferenceIds: [guide, front.id, crop.id] } },
      { ...next, retouch: { ...next.retouch!, goal: next } },
    ])
      expect(commercePlanSchema.safeParse(attack).success).toBe(false);
  });

  it('withholds the guide on other faces, constrained retakes, close views and full reference sets', () => {
    const goal = catalog('外套', [front, back], ['hero', 'angles', 'fabric']);
    expect(retouchRoute(goal, 'first').guided).toEqual([]);
    expect(() => retouchPreview(goal, 'first')).toThrow(/同款同色/);
    const checked = retouchPreview(goal, 'first', crypto.randomUUID(), goal.brief.productReferenceIds);
    expect(
      commercePlanSchema.safeParse({
        ...checked,
        retouch: { ...checked.retouch, approvedOriginalIds: [back.id, front.id] },
      }).success,
    ).toBe(false);
    const approved = applyRetouch(checked, source());
    expect(render(approved).slice(1)).toEqual(render(goal).slice(1));
    expect(() => applyRetouch(checked, { ...source(), referenceId: crypto.randomUUID() })).toThrow();
    const full = catalog(
      '上衣',
      Array.from({ length: 10 }, () => ({ ...front, id: crypto.randomUUID() })),
      ['hero', 'outfit'],
    );
    expect(retouchRoute(full, 'first').guided).toEqual([]);
    expect(retouchRoute(full, 'first').warning).toMatch(/名额|上限/);
    expect(() => retouchPreview(full, 'reference')).toThrow();
    expect(() => retouchPreview(catalog('外套', [front], ['outfit']), 'first')).toThrow();
    expect(() => retouchPreview(catalog('上衣', [front], ['fabric']), 'reference')).toThrow();
    expect(() => retouchPreview(catalog('上衣', [front], ['hero'], { version: 7 }), 'first')).toThrow();
  });

  it('adds one separate clean proof for a worn scene and never replaces an original', () => {
    const goal = catalog('系带外套', [worn], ['outfit']);
    goal.brief.description = '换一位成年模特在室内自然穿着系带外套。';
    const preview = retouchPreview(goal, 'reference');
    expect(preview.slots[0]!.id).not.toBe(goal.slots[0]!.id);
    expect(render(preview)[0]).toContain('只拍衣物');
    expect(() => applyRetouch(preview, source())).toThrow();
    expect(() => applyRetouch(preview, { ...source(), referenceId: worn.id })).toThrow();
    const guide = crypto.randomUUID();
    const applied = applyRetouch(preview, { ...source(), referenceId: guide });
    expect(applied.slots[0]!.referenceIds).toEqual([worn.id, guide]);
    expect(render(applied)[0]).toContain('成年模特');
    expect(render(applied)[0]).toContain('第2张是已确认的美化图');
    expect(render(goal)[0]).not.toContain('美化图');
  });
});

it('never sells a reconstruction of hidden apparel details as confirmed evidence', () => {
  const look = catalog('大格纹外套', [worn], ['outfit']);
  look.brief.description = '内搭保持朴素，去掉围巾、帽子和包。';
  expect(() => retouchPreview(look, 'reference')).toThrow(/补.*无遮挡/);
  const occluded = catalog('上衣', [front], ['hero']);
  occluded.brief.description = '胸前被手挡住，把手拿掉';
  expect(() => retouchPreview(occluded, 'first')).toThrow(/补.*无遮挡/);
  const clean = catalog('双层翻领', [front], ['hero']);
  clean.brief.description = '不要添加围巾和帽子。';
  expect(retouchPreview(clean, 'first').slots).toHaveLength(1);
});

it('requires a full photo of a stated missing garment edge before paying for reconstruction', () => {
  for (const text of [
    '实拍下摆被截断',
    '衣身印花拍不全',
    '后袋超出画面',
    '裤脚未拍全',
    '门襟被裁掉',
    '袖口没入镜',
    'hem is cut off',
    'back pocket out of frame',
  ]) {
    const g = catalog('工装外套', [worn, detail(worn)], ['hero'], { version: 18 });
    g.brief.description = text;
    expect(() => retouchRoute(g, 'first'), text).toThrow(/全貌实拍/);
    expect(() => retouchRoute(g, 'reference'), text).toThrow(/全貌实拍/);
    expect(render(g).length).toBe(1);
  }
  for (const text of [
    '印花没有被截断',
    '不要让衣摆超出画面',
    '下摆未被裁掉',
    '不能把裤脚裁掉',
    '不允许袖口没入镜',
    '下摆整齐，吊牌超出画面',
    'a cropped jacket',
    'do not cut off the hem',
    'hem is not cut off',
    '衣服没有遮挡',
    '保留毛边和裁断设计',
    '袖口和衣摆完整入镜',
  ]) {
    const g = catalog('毛边外套', [worn], ['hero']);
    g.brief.description = text;
    expect(retouchRoute(g, 'first').first, text).toBe(g.slots[0]!.id);
  }
  const backOnly = catalog('牛仔裤', [worn, front], ['hero']);
  backOnly.brief.description = '后袋标识出了画面';
  expect(() => retouchRoute(backOnly, 'first')).toThrow(/背面/);
  const complete = catalog('牛仔裤', [worn, { ...back, detailState: 'clear' }], ['hero']);
  complete.brief.description = backOnly.brief.description;
  expect(retouchRoute(complete, 'first').first).toBe(complete.slots[0]!.id);
});

it('makes the supplied evidence match the garment face that is obscured, without treating precautions as defects', () => {
  const front2 = { ...front, id: crypto.randomUUID() };
  for (const message of ['胸前被手挡住', '围巾盖住了领口', '围巾请拿掉', 'remove the scarf', '领子看不见']) {
    for (const photos of [[worn], [front, back], [worn, detail(worn)]]) {
      const blocked = catalog('外套', photos, ['hero']);
      blocked.brief.description = message;
      expect(() => retouchRoute(blocked, 'first'), message).toThrow(/无遮挡/);
    }
    const supported = catalog('外套', [worn, { ...front, detailState: 'clear' }], ['hero']);
    supported.brief.description = message;
    expect(retouchRoute(supported, 'first').first).toBe(supported.slots[0]!.id);
  }
  const wrongSide = catalog('外套', [front, front2], ['angles']);
  wrongSide.brief.facts = '后背被头发挡住';
  expect(() => retouchRoute(wrongSide, 'first')).toThrow(/背面/);
  const both = catalog('外套', [worn, front, { ...back, detailState: 'clear' }], ['angles']);
  both.brief.facts = wrongSide.brief.facts;
  expect(retouchRoute(both, 'first').first).toBe(both.slots[0]!.id);
  for (const clean of [
    '不要挡住领口',
    '不要去掉围巾',
    '请避免遮住衣领',
    '无任何遮挡',
    '领口没有被遮住',
    'do not remove the scarf',
    '衣领清楚，不添加围巾',
  ]) {
    const goal = catalog('外套', [worn], ['hero']);
    goal.brief.description = clean;
    expect(retouchRoute(goal, 'first').first, clean).toBe(goal.slots[0]!.id);
  }
});

it('the old paid snapshot does not require the model to still be for sale', () => {
  const preview = retouchPreview(catalog('不对称黑上衣', [front], ['hero', 'outfit']), 'first');
  const archived = JSON.parse(JSON.stringify(preview).replaceAll('gpt-image-2.6-flare', 'retired-model'));
  expect(commercePlanSchema.safeParse(archived).success).toBe(true);
  expect(() => render(archived)).toThrow();
});

describe('curated second edition and legacy proofs', () => {
  it('arranges a windblown dress as one resting surface while respecting a real slit or motion brief', () => {
    const shot = (name: string, request = '') => {
      const g = catalog(name, [worn], ['hero', 'angles']);
      g.brief.description = request;
      return retouchPreview(g, 'first');
    };
    const proof = shot('细肩带长连衣裙');
    expect(proof.retouch?.version).toBe(9);
    const first = render(proof)[0]!;
    expect(first).toContain('连续的布面');
    expect(first).toContain('褶谷形成细长的同色暗线');
    const third = retouchPreview(proof.retouch!.goal, 'first', undefined, undefined, 8);
    third.retouch!.version = 3;
    third.slots[0]!.retouch!.version = 3;
    expect(render(commercePlanSchema.parse(third))[0]).toContain('轻纱最外沿');
    expect(first).not.toContain('轻纱最外沿');
    const accept = (p: CommercePlan) =>
      applyRetouch(p, {
        taskId: crypto.randomUUID(),
        generationId: crypto.randomUUID(),
        revision: 1,
        selectionVersion: 1,
        referenceId: crypto.randomUUID(),
      });
    const eighth = retouchPreview(proof.retouch!.goal, 'first', undefined, undefined, 8);
    expect(render(accept(eighth))[1]).toContain('下缘到画面底边');
    expect(render(accept(third))[1]).not.toContain('下缘到画面底边');
    expect(
      render(accept(retouchPreview(shot('缎面拖尾长裙').retouch!.goal, 'first', undefined, undefined, 8)))[1],
    ).not.toContain('下缘到画面底边');
    const second = structuredClone(proof);
    second.retouch!.version = 2;
    second.slots[0]!.retouch!.version = 2;
    expect(render(commercePlanSchema.parse(second))[0]).toContain('充分搭合');
    expect(render(commercePlanSchema.parse(second))[0]).not.toContain('褶谷形成细长的同色暗线');
    expect(first).not.toMatch(/开[衩叉]|窄缝|拖尾|风吹/);
    for (const p of [
      shot('不对称开衩长裙'),
      shot('晚礼裙', '保持原有开衩'),
      shot('抹胸裙', '保留风吹动态'),
      shot('系带长外套'),
    ])
      expect(render(p)[0]).not.toContain('连续的布面');
    const old = structuredClone(proof);
    old.retouch!.version = 1;
    delete old.slots[0]!.retouch!.version;
    expect(render(commercePlanSchema.parse(old))[0]).toContain('开衩');
    expect(commercePlanSchema.safeParse({ ...old, slots: proof.slots }).success).toBe(false);
  });
  it('distinguishes back, front and hidden trousers without adding a second cuff to a profile lock', () => {
    const g = catalog('白色直筒裤', [profile], ['angles']);
    const proof = retouchPreview(g, 'first');
    expect(render(proof)[0]).toMatch(/后片.*|侧后方/);
    expect(render(proof)[0]).toContain('两只脚口互不相切');
    g.brief.description = '裤腿按原图重叠，不要分开';
    expect(render(retouchPreview(g, 'first'))[0]).not.toContain('两只脚口互不相切');
    const single = catalog('连脚裤', [profile], ['angles']);
    expect(render(retouchPreview(single, 'first'))[0]).not.toContain('两只脚口互不相切');
  });
  it('preserves a finished studio garment and applies directional fill to supported shoulders or flat back legs only', () => {
    const studio = catalog('黑色短袖上衣', [front], ['hero']);
    const selected = retouchPreview(studio, 'first');
    expect(render(selected)[0]).toContain('原片已平整');
    expect(render(selected)[0]).toContain('肩峰');
    expect(render(selected)[0]).toContain('侧后方');
    expect(render(selected)[0]).toContain('深色');
    const old = retouchPreview(studio, 'first', undefined, undefined, 4);
    expect(render(commercePlanSchema.parse(old))[0]).not.toContain('肩峰');
    studio.brief.description = '保留现有光线，以正面平光拍摄';
    expect(render(retouchPreview(studio, 'first'))[0]).not.toContain('侧后方');
    const jeans = retouchPreview(catalog('浅蓝牛仔裤', [back], ['angles']), 'first');
    expect(render(jeans)[0]).toContain('后膝');
    expect(render(jeans)[0]).toContain('胯部到裤脚');
    expect(render(jeans)[0]).not.toContain('肩峰');
    const silhouette = retouchPreview(catalog('白色直筒裤', [profile], ['angles']), 'first');
    expect(render(silhouette)[0]).not.toContain('胯部到裤脚');
    const wornShot = retouchPreview(catalog('长袖夹克', [worn], ['hero']), 'first');
    expect(render(wornShot)[0]).toContain('穿着时');
    expect(render(wornShot)[0]).not.toContain('原片已平整');
  });
  it('asks the secondary angle to show different construction information without importing framing', () => {
    const g = catalog('系带短夹克', [front], ['hero', 'angles', 'fabric']);
    const p = retouchPreview(g, 'first');
    const a = applyRetouch(p, {
      taskId: crypto.randomUUID(),
      generationId: crypto.randomUUID(),
      selectionVersion: 1,
      revision: 1,
      referenceId: crypto.randomUUID(),
    });
    const [hero, other, detail] = render(a);
    expect(hero).toEqual(render(p)[0]);
    // Two front-facing references must not pin an oblique result to the same silhouette.
    expect(other).toMatch(/^立体四分之三视图/);
    expect(other).not.toMatch(/原图坐标为准|保持原有外轮廓|原片已平整/);
    expect(other).toContain('只参考色调与材质受光');
    expect(other).toContain('实拍可见的袖口');
    expect(other).not.toContain('内缘自然可见');
    const v7 = retouchPreview(g, 'first', undefined, undefined, 7);
    expect(
      render(
        applyRetouch(v7, {
          taskId: crypto.randomUUID(),
          generationId: crypto.randomUUID(),
          selectionVersion: 1,
          revision: 1,
          referenceId: crypto.randomUUID(),
        }),
      )[1],
    ).toContain('近侧袖口的内缘');
    const previous = retouchPreview(g, 'first', undefined, undefined, 5);
    const prior = applyRetouch(previous, {
      taskId: crypto.randomUUID(),
      generationId: crypto.randomUUID(),
      selectionVersion: 1,
      revision: 1,
      referenceId: crypto.randomUUID(),
    });
    expect(render(prior)[0]).toEqual(hero);
    expect(render(prior)[1]).toContain('原图坐标为准');
    expect(render(prior)[1]).toContain('保持原有外轮廓');
    const rear = catalog('皮夹克', [back], ['angles']);
    const rearView = render(retouchPreview(rear, 'first'))[0];
    expect(rearView).toContain('背面');
    expect(rearView).not.toMatch(/强制正面|从正面向/);
    expect(other).toContain('四分之三视图');
    expect(other!.indexOf('四分之三视图')).toBeLessThan(other!.indexOf('已确认的美化图'));
    expect(hero).not.toContain('四分之三视图');
    expect(other).toContain('腰带');
    expect(detail).toEqual(render(g)[2]);
  });
});

describe('resting edges and evidence in apparel proofs', () => {
  it('releases the unsupported corners of a resting dress without flattening designed or requested motion', () => {
    for (const view of [worn, { ...front, view: 'auto' as const }]) {
      const g = catalog('褶饰长连衣裙', [view], ['hero', 'angles']);
      const p = retouchPreview(g, 'first', undefined, undefined, 8);
      const angles = applyRetouch(p, {
        taskId: crypto.randomUUID(),
        generationId: crypto.randomUUID(),
        revision: 1,
        selectionVersion: 1,
        referenceId: crypto.randomUUID(),
      });
      const [flat, hanging] = render(angles);
      expect(flat).toContain('逐段放平');
      expect(hanging).toContain('铅垂');
      for (const photo of [flat, hanging]) {
        expect(photo).toContain('真实裁边');
        expect(photo).not.toContain('原图坐标为准');
      }
      expect(render(retouchPreview(g, 'first', undefined, undefined, 6))[0]).toContain('原图坐标为准');
      expect(render(g)[0]).not.toContain('逐段放平');
    }
    for (const name of ['前短后长裙', '开衩长裙', '鱼尾长裙', '拖尾长裙', '不对称连衣裙']) {
      expect(render(retouchPreview(catalog(name, [worn], ['hero']), 'first'))[0]).not.toContain('逐段放平');
    }
    const dynamic = catalog('连衣裙', [worn], ['hero']);
    dynamic.brief.description = '保留风吹动态';
    expect(render(retouchPreview(dynamic, 'first'))[0]).not.toContain('逐段放平');
  });
  it('keeps the void inside an asymmetric outline distinct from an actual pocket or an underlayer', () => {
    const g = catalog('轻薄卫衣', [{ ...worn, view: 'auto' }], ['hero', 'angles', 'fabric']);
    const p = retouchPreview(g, 'first');
    const a = applyRetouch(p, {
      taskId: crypto.randomUUID(),
      generationId: crypto.randomUUID(),
      revision: 1,
      selectionVersion: 1,
      referenceId: crypto.randomUUID(),
    });
    const [hero, side, macro] = render(a);
    expect(hero).toContain('沿收边追踪');
    expect(side).toContain('沿收边追踪');
    expect(hero).toContain('原有口袋');
    expect(macro).not.toContain('沿收边追踪');
    expect(render(retouchPreview(g, 'first', undefined, undefined, 6))[0]).not.toContain('沿收边追踪');
    expect(render(retouchPreview(catalog('衬衫', [front], ['hero']), 'first'))[0]).not.toContain(
      '沿收边追踪',
    );
  });
  it('separates the belt and silhouette, and distinguishes a visible turned cuff from an edge seam', () => {
    const jeans = catalog('水洗牛仔裤', [back], ['angles']);
    expect(render(retouchPreview(jeans, 'first'))[0]).toContain('折边上沿');
    jeans.brief.description = '不要卷裤脚';
    expect(render(retouchPreview(jeans, 'first'))[0]).not.toContain('折边上沿');
    const side = catalog('直筒裤', [profile], ['angles']);
    expect(render(retouchPreview(side, 'first'))[0]).toContain('等距');
    side.brief.description = '按原图重叠，不要分开裤腿';
    expect(render(retouchPreview(side, 'first'))[0]).not.toContain('等距');
    const coat = catalog('系带短外套', [worn], ['hero']);
    expect(render(retouchPreview(coat, 'first'))[0]).toContain('结点下方');
  });
});
describe('source face and removable objects in fashion photographs', () => {
  const preview = (title: string, face: Photo, description = '', mode: 'first' | 'reference' = 'first') => {
    const goal = catalog(title, [face], ['hero', 'angles', 'fabric']);
    goal.brief.description = description;
    return retouchPreview(goal, mode);
  };
  it('checks visible shoulders and panel overlap before choosing how to place the garment', () => {
    for (const face of [worn, { ...worn, view: 'auto' as const }]) {
      for (const name of ['提花大摆连衣裙', '风衣外套', '休闲长裤']) {
        const proof = preview(name, face);
        const text = render(proof)[0]!;
        expect(text).toContain('重叠的那一侧');
        expect(text).toContain('不旋成正面');
        expect(text.indexOf('不旋成正面')).toBeLessThan(text.indexOf('单幅服装商品摄影'));
        const previous = retouchPreview(proof.retouch!.goal, 'first', undefined, undefined, 7);
        expect(render(commercePlanSchema.parse(previous))[0]).not.toContain('重叠的那一侧');
      }
    }
  });
  it('shows both hems on a standalone side proof without turning other flat previews into split legs', () => {
    for (const mode of ['reference', 'first'] as const) {
      const p = preview('侧缝直筒长裤', profile, '', mode);
      const shot = render(p)[0];
      expect(shot).toContain('两只脚口互不相切');
      expect(shot).not.toContain('沿中线叠放');
      expect(shot).toContain('侧后方');
      expect(render(retouchPreview(p.retouch!.goal, mode, undefined, undefined, 7))[0]).toContain(
        '沿中线叠放',
      );
      for (const name of ['半身裙', '连脚裤', '单腿长裤', '西装上衣']) {
        expect(render(preview(name, profile, '', mode))[0]).not.toContain('两只脚口互不相切');
      }
      for (const text of ['只显示一条裤腿', '不要分开裤腿', '自然挂拍', 'keep the legs together']) {
        expect(render(preview('长裤', profile, text, mode))[0]).not.toContain('两只脚口互不相切');
      }
    }
    const target = catalog('直筒长裤', [profile], ['angles']);
    const neutral = retouchPreview(target, 'reference');
    expect(render(neutral)[0]).toContain('两只脚口互不相切');
    expect(render(neutral)[0]).toContain('三角形台面');
    expect(render(retouchPreview(target, 'reference', undefined, undefined, 8))[0]).not.toContain(
      '三角形台面',
    );
    const kept = catalog('长裤', [profile], ['hero']);
    kept.brief.description = '只显示一条裤腿';
    expect(render(retouchPreview(kept, 'first'))[0]).not.toContain('三角形台面');
    const unlevel = catalog('不等长牛仔裤', [profile], ['hero']);
    const note = render(retouchPreview(unlevel, 'first'))[0];
    expect(note).toContain('三角形台面');
    expect(note).toContain('不拉齐');
    expect(retouchPreview(target, 'first').retouch?.version).toBe(7);
  });
  it('separates objects on a neck chain from real fixed lettering or sewn trim on the same panel', () => {
    const p = preview('图案帽衫', worn);
    const eighth = retouchPreview(p.retouch!.goal, 'first', undefined, undefined, 8);
    const [archived, otherArchived] = render(
      applyRetouch(eighth, {
        taskId: crypto.randomUUID(),
        generationId: crypto.randomUUID(),
        revision: 1,
        selectionVersion: 1,
        referenceId: crypto.randomUUID(),
      }),
    );
    expect(archived).toContain('独立吊坠');
    expect(archived).toContain('不转印');
    expect(archived).toContain('随布面');
    expect(otherArchived).toContain('独立吊坠');
    const approved = applyRetouch(p, {
      taskId: crypto.randomUUID(),
      generationId: crypto.randomUUID(),
      revision: 1,
      selectionVersion: 1,
      referenceId: crypto.randomUUID(),
    });
    const [hero, other, detail] = render(approved);
    expect(hero).toContain('链条的末端');
    expect(hero).toContain('贴布字');
    expect(hero).toContain('原有侧向遮挡');
    expect(other).toMatch(/^立体四分之三视图/);
    expect(other).toContain('链条的末端');
    expect(other).not.toContain('不旋成正面');
    expect(detail).not.toContain('独立吊坠');
    expect(render(preview('上衣', worn, '', 'reference'))[0]).toContain('独立吊坠');
    expect(render(preview('高腰长裤', worn))[0]).not.toMatch(/独立吊坠|领缘、开合/);
  });
  it('retains explicit inclusions and does not add new face wording to an identified view, a moving look or prior orders', () => {
    for (const name of ['可拆项链套装', '带金属吊饰的衣服', 'charm necklace with top']) {
      expect(render(preview(name, worn))[0]).not.toContain('独立吊坠');
    }
    for (const text of ['连项链一起展示', '不要去掉吊坠', '保留胸针和腕表', 'include the pendant']) {
      expect(render(preview('羊绒上衣', worn, text))[0]).not.toContain('独立吊坠');
    }
    expect(render(preview('吊带连衣裙', worn))[0]).toContain('独立吊坠');
    expect(render(preview('连衣裙', worn, '保留跑动时的自然动态'))[0]).not.toContain('不旋成正面');
    for (const face of [front, back, profile]) {
      const p = preview('衬衫', face);
      const current = render(p)[0];
      const previous = retouchPreview(p.retouch!.goal, 'first', undefined, undefined, 7);
      // The plan records one edition even when only the second shot turns.
      expect(p.slots[0]!.id).toBe(previous.slots[0]!.id);
      expect(current).toBe(render(previous)[0]);
      expect(current).not.toMatch(/独立吊坠|不旋成正面/);
    }
  });
});

describe('apparel transfer by physical support', () => {
  const source = () => ({
    taskId: crypto.randomUUID(),
    generationId: crypto.randomUUID(),
    revision: 1,
    selectionVersion: 1,
  });

  it('reserves a flat first shot but gives the hanging skirt its own real source and no guide charge', () => {
    const goal = catalog('吊带长连衣裙', [worn], ['hero', 'angles', 'fabric'], {}, crypto.randomUUID());
    const route = retouchRoute(goal, 'first');
    expect(route.guided).toEqual([]);
    expect(route.warning).toMatch(/平铺.*挂拍/);
    const proof = retouchPreview(goal, 'first');
    expect(proof.retouch?.version).toBe(9);
    expect(render(proof)[0]).toContain('放在同一平面');
    const accepted = applyRetouch(proof, source());
    expect(accepted.slots.slice(1)).toEqual(goal.slots.slice(1));
    expect(render(accepted).slice(1)).toEqual(render(goal).slice(1));
    expect(() => applyRetouch(proof, { ...source(), referenceId: crypto.randomUUID() })).toThrow();
    const forged = structuredClone(proof);
    forged.retouch!.guideSlotIds = [goal.slots[1]!.id];
    expect(commercePlanSchema.safeParse(forged).success).toBe(false);
  });

  it('routes a separate dress proof to matching slots only and does not reinterpret its saved predecessor', () => {
    const goal = catalog('褶饰连衣裙', [worn], ['hero', 'angles']);
    const proof = retouchPreview(goal, 'reference');
    expect(proof.retouch?.guideSlotIds).toEqual([goal.slots[0]!.id]);
    const accepted = applyRetouch(proof, { ...source(), referenceId: crypto.randomUUID() });
    expect(accepted.slots[0]!.retouch?.kind).toBe('guide');
    expect(accepted.slots[1]).toEqual(goal.slots[1]);
    const old = retouchPreview(goal, 'first', undefined, undefined, 8);
    expect(old.retouch?.guideSlotIds).toEqual([goal.slots[1]!.id]);
    const then = applyRetouch(old, { ...source(), referenceId: crypto.randomUUID() });
    expect(render(commercePlanSchema.parse(then))[1]).toContain('铅垂');
    expect(render(old)[0]).not.toContain('放在同一平面');
  });

  it('keeps compatible tailoring, explicit cut and body movement independent from flat-lay rules', () => {
    for (const name of ['裙摆开衩长裙', '斜裁拖尾连衣裙', '前短后长裙', '鱼尾长裙']) {
      const goal = catalog(name, [worn], ['hero', 'angles']);
      expect(render(retouchPreview(goal, 'first'))[0]).not.toContain('放在同一平面');
    }
    const g = catalog('外套', [worn], ['hero', 'angles', 'fabric']);
    expect(retouchRoute(g, 'first').guided).toEqual([g.slots[1]!.id]);
    const t = catalog('百褶裙', [worn], ['hero']);
    t.brief.description = '保留跑动的动态';
    expect(render(retouchPreview(t, 'first'))[0]).not.toContain('放在同一平面');
  });

  it('reads visible fasteners by panel before styling a coat, without changing an explicit face or tie', () => {
    for (const image of [worn, { ...worn, view: 'auto' as const }]) {
      for (const name of ['敞襟牛仔外套', '西装', 'puffer jacket']) {
        const goal = catalog(name, [image], ['hero', 'angles', 'fabric']);
        const proof = retouchPreview(goal, 'first');
        const accepted = applyRetouch(proof, { ...source(), referenceId: crypto.randomUUID() });
        const [sample, alternate, detail] = render(accepted);
        expect(sample).toContain('逐排');
        expect(sample).toContain('敞开');
        expect(sample).not.toContain('链条的末端');
        expect(alternate).toContain('逐排');
        expect(detail).toEqual(render(goal)[2]);
        expect(render(retouchPreview(goal, 'reference'))[0]).toContain('逐排');
        expect(render(retouchPreview(goal, 'first', undefined, undefined, 8))[0]).not.toContain('逐排');
      }
    }
    const belted = catalog('系带外套', [worn], ['hero']);
    expect(render(retouchPreview(belted, 'first', undefined, undefined, 9))[0]).not.toContain('逐排');
    expect(render(retouchPreview(belted, 'first'))[0]).toContain('逐排');
    for (const [name, face] of [
      ['系带外套', front],
      ['拉链皮衣', front],
      ['夹克', profile],
      ['带扣外套', back],
      ['衬衫', worn],
    ] as const) {
      const initial = retouchPreview(catalog(name, [face], ['hero']), 'first');
      expect(render(initial)[0]).not.toContain('逐排');
    }
  });
  it('uses the pockets and rise of an unlabelled pair without opening an unseen face', () => {
    for (const image of [worn, { ...worn, view: 'auto' as const }]) {
      for (const name of ['九分牛仔裤', '水洗长裤', 'denim jeans']) {
        const goal = catalog(name, [image], ['hero', 'angles']);
        const proof = retouchPreview(goal, 'first');
        const prompt = render(proof)[0]!;
        expect(prompt).toContain('后袋');
        expect(prompt).toContain('背面朝向');
        expect(prompt).toContain('前门襟');
        expect(prompt).toContain('不旋成正面');
        expect(render(retouchPreview(goal, 'first', undefined, undefined, 8))[0]).not.toContain('背面朝向');
      }
    }
    for (const [name, face] of [
      ['半裙', worn],
      ['皮裤', front],
      ['直筒裤', back],
      ['长裤', profile],
      ['腰带上衣', worn],
    ] as const) {
      expect(render(retouchPreview(catalog(name, [face], ['hero']), 'first'))[0]).not.toContain('背面朝向');
    }
  });
  it('checks a separate charm against the print and leaves true cutouts legible', () => {
    for (const face of [worn, { ...worn, view: 'auto' as const }]) {
      const goal = catalog('印花连帽卫衣', [face], ['hero', 'angles', 'fabric']);
      const current = retouchPreview(goal, 'first');
      expect(current.retouch?.version).toBe(10);
      expect(render(retouchPreview(goal, 'first', undefined, undefined, 9))[0]).toContain('链条的末端');
      const preview = render(current)[0]!;
      expect(preview).toContain('链条的末端');
      expect(preview).toContain('背景连通');
      expect(preview).toContain('单侧');
      const accepted = applyRetouch(current, { ...source(), referenceId: crypto.randomUUID() });
      expect(render(accepted)[1]).toContain('背景连通');
      expect(render(accepted)[2]).toEqual(render(goal)[2]);
      expect(render(retouchPreview(goal, 'first', undefined, undefined, 8))[0]).not.toContain('链条的末端');
      for (const text of ['保留本款项链', 'include original brooch', '不要去掉挂件']) {
        goal.brief.description = text;
        expect(render(retouchPreview(goal, 'first'))[0]).not.toContain('链条的末端');
      }
    }
    for (const face of [back, front, profile]) {
      expect(render(retouchPreview(catalog('印花卫衣', [face], ['hero']), 'first'))[0]).not.toContain(
        '链条的末端',
      );
    }
  });
});

describe('camera- and source-specific garment finishing', () => {
  const use = (proof: CommercePlan) =>
    applyRetouch(proof, {
      taskId: crypto.randomUUID(),
      generationId: crypto.randomUUID(),
      revision: 1,
      selectionVersion: 1,
      referenceId: crypto.randomUUID(),
    });

  it('preserves only the visible edges on an angled first shot and on an eligible follow-up', () => {
    for (const name of ['立领夹克', '长袖衬衫', '双排扣长大衣']) {
      const solo = catalog(name, [front], ['angles']);
      const now = retouchPreview(solo, 'first');
      expect(now.retouch?.version, name).toBe(10);
      expect(render(now)[0]).toContain('实拍可见的袖口');
      expect(render(now)[0]).not.toContain('内缘自然可见');
      expect(render(now)[0]).toContain('近侧肩');
      expect(render(retouchPreview(solo, 'first', undefined, undefined, 9))[0]).toContain('内缘自然可见');
      const goal = catalog(name, [front], ['hero', 'angles', 'fabric']);
      for (const mode of ['first', 'reference'] as const) {
        const proof = retouchPreview(goal, mode);
        expect(proof.retouch?.version).toBe(10);
        const before = retouchPreview(goal, mode, proof.slots[0]!.id, undefined, 7);
        expect(render(proof)).toEqual(render(before));
        const [, turned, detail] = render(use(proof));
        expect(turned).toMatch(/实拍可见的袖口/);
        expect(turned).not.toContain('内缘自然可见');
        expect(detail).toBe(render(goal)[2]);
        if (name !== '长袖衬衫') expect(turned).toContain('里布');
      }
    }
  });

  it('resolves a named coat in a new proof without reinterpreting an old automatic shot', () => {
    for (const name of ['双排扣大衣', '短款大衣', 'single-breasted coat', '茄克']) {
      const goal = catalog(name, [front], ['angles']);
      const proof = retouchPreview(goal, 'first');
      expect(proof.retouch?.version, name).toBe(10);
      expect(render(proof)[0]).toContain('里布');
      expect(render(proof)[0]).not.toContain('若实物是裤装');
      expect(render(retouchPreview(goal, 'first', undefined, undefined, 9))[0]).toContain('若实物是裤装');
      expect(render(goal)[0]).toContain('若实物是裤装');
    }
    const unknown = catalog('复古款', [front], ['angles']);
    expect(retouchRoute(unknown, 'first').edition).toBe(7);
  });

  it('respects a known face, an exposed lining and a full reference set', () => {
    const rear = catalog('无袖夹克', [back], ['angles']);
    rear.slots[0]!.instruction = '保留翻出的内里，不加袖子';
    const turned = render(retouchPreview(rear, 'first'))[0]!;
    expect(turned).toContain('背面');
    expect(turned).toContain('保留翻出的内里');
    expect(turned).not.toMatch(/内缘自然可见|逐排点数|袖管向|露出袖口/);
    const all = [front, ...Array.from({ length: 9 }, () => ({ ...front, id: crypto.randomUUID() }))];
    const capped = catalog('立领外套', all, ['hero', 'angles']);
    expect(retouchRoute(capped, 'first')).toMatchObject({ edition: 7, guided: [] });
    expect(() => retouchPreview(capped, 'reference')).toThrow(/名额/);
    const plain = catalog('立领外套', [front], ['hero', 'fabric']);
    expect(retouchRoute(plain, 'first').edition).toBe(7);
  });

  it('keeps an open placket independent of the belt, pocket and cuff hardware', () => {
    for (const name of ['腰带短外套', '菱纹短夹克', 'belted trench coat']) {
      const goal = catalog(name, [worn], ['hero', 'angles']);
      const proof = retouchPreview(goal, 'first');
      const text = render(proof)[0]!;
      expect(proof.retouch!.version).toBe(10);
      expect(text).toMatch(/原本敞开.*敞开/);
      expect(text).toContain('主襟');
      expect(text).toContain('双排');
      expect(text).toContain('袋盖');
      expect(text).toContain('扣眼');
      expect(text).not.toMatch(/五枚|六枚|逐一对照可见裁片、纽扣/);
      if (name !== '菱纹短夹克') expect(text).toContain('带尾');
      const prior = render(retouchPreview(goal, 'first', undefined, undefined, 9))[0]!;
      expect(prior).not.toContain('双排');
      expect(text.length).toBeLessThan(prior.length);
    }
  });

  it('distinguishes a product ornament from a separate pendant, without deriving inclusion from art direction', () => {
    const shot = (description: string, visualStrategy = '') => {
      const g: CommercePlan = catalog('印花帽衫', [worn], ['hero']);
      g.brief.description = description;
      g.brief.visualStrategy = visualStrategy;
      return render(retouchPreview(g, 'first'))[0]!;
    };
    for (const ask of ['去掉项链', '不要保留项链', '不含吊坠', 'remove the necklace', 'without a pendant']) {
      const prompt = shot(ask);
      expect(prompt).toContain('指定移除的独立配饰');
      expect(prompt).not.toContain('保留指定配饰');
    }
    for (const ask of [
      '不要去掉项链',
      '保留胸针',
      '不要改变胸针位置',
      'do not remove the pendant',
      'include original brooch',
      'never alter the charm',
    ]) {
      expect(shot(ask)).toContain('保留指定配饰');
      expect(shot(ask)).not.toContain('指定移除的独立配饰');
    }
    for (const ask of ['项链归属待确认', '保留胸针，移除项链', '保留胸针并去掉项链', '项链不要改成胸标']) {
      const text = shot(ask);
      expect(text).not.toContain('指定移除的独立配饰');
      expect(text).not.toContain('随链悬垂');
    }
    const plain = catalog('圆领短袖', [worn], ['hero']);
    plain.brief.description = '摘下吊坠';
    expect(render(retouchPreview(plain, 'first'))[0]).toContain('指定移除的独立配饰');
    expect(render(retouchPreview(plain, 'first'))[0]).not.toContain('挖空或露腰');
    const neutral = shot('', '搭配项链的街头风');
    expect(neutral).toContain('链条的末端');
    expect(neutral).not.toContain('保留指定配饰');
    expect(neutral).toContain('贴布字');
    expect(neutral).toContain('背景连通');
    expect(neutral).toContain('禁止镜像');
    expect(neutral).not.toContain('原有标识。逐一对照');
  });
});

it('retains the original subject and instructions for every paid garment camera through 18', () => {
  const versions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18] as const;
  const archived = versions.map((version) => {
    const input = catalog('印花卫衣', [worn], ['hero', 'angles', 'outfit'], { version });
    const paid =
      version === 18
        ? render(
            retouchPreview(
              catalog('印花卫衣', [{ ...front, onBody: true, detailState: 'print' }], ['hero', 'outfit'], {
                version,
              }),
              'first',
            ),
          )
        : [];
    return [...render(input), ...paid];
  });
  expect(createHash('sha256').update(JSON.stringify(archived)).digest('hex')).toBe(
    '5623e31eac53f322e16c33c629722fb67e0b412287d8f8b885f82f440881f3e8',
  );
});

describe('original evidence on new garment shoots', () => {
  const marked = { ...front, onBody: true as const, detailState: 'print' as const };
  it('keeps a verified design on the observed panels and leaves space around the model', () => {
    const goal = catalog('红色绣字卫衣', [marked], ['hero', 'outfit']);
    const [hero, outfit] = render(goal);
    const [proof] = render(retouchPreview(goal, 'first'));
    for (const shot of [hero, proof, outfit]) {
      expect(shot).toContain('逐行');
      expect(shot).toContain('字距');
      expect(shot).not.toContain('金属字牌、外框和投影属于同一件首饰');
    }
    expect(proof).toContain('固定在衣片');
    expect(outfit).toContain('上下各留');
    expect(outfit).not.toContain('尽量放大实物');
    expect(hero).not.toContain('上下各留');
    const side = catalog('单侧菱纹夹克', [profile], ['hero']);
    expect(render(side)[0]).toContain('第1张侧后方');
  });
  it('does not let brief fields, an extra crop, a wrong view, or unverified uploads fill a reported gap', () => {
    const goal = catalog('印花卫衣', [worn, { ...front }, detail(worn), { ...back }], ['hero', 'outfit']);
    goal.brief.facts = '取下盖在胸前的项链字牌';
    expect(() => render(goal)).toThrow(/正面印花/);
    expect(() => retouchRoute(goal, 'first')).toThrow(/正面印花/);
    goal.apparel.presentation!.inputs[3]!.detailState = 'print';
    expect(() => render(goal)).toThrow(/正面印花/);
    goal.apparel.presentation!.inputs[1]!.detailState = 'print';
    expect(render(goal)).toHaveLength(2);
    expect(retouchPreview(goal, 'first', undefined, [worn.id, front.id, back.id]).retouch!.stage).toBe(
      'preview',
    );
  });
  it('requires independently verified structure on occluded worn photos, never a fictitious print', () => {
    const setup = catalog('素色大衣', [worn, { ...front, onBody: true }], ['hero']);
    setup.brief.description = '头发遮住了前襟';
    expect(() => render(setup)).toThrow(/正面/);
    setup.apparel.presentation!.inputs[1]!.detailState = 'clear';
    expect(render(setup)).toHaveLength(1);
    setup.apparel.presentation!.version = 18;
    expect(commercePlanSchema.safeParse(setup).success).toBe(false);
  });
  it.each([
    '请勿让头发遮挡印花',
    '去掉围巾上的标签',
    '项链没有盖住印花',
    '去掉项链，衣片字牌清楚',
    '不要让头发盖在胸前',
    '去掉披肩上的流苏',
    'Do not cover the print with hair',
  ])('distinguishes instructions from observations (%s)', (description) => {
    const goal = catalog('印花卫衣', [worn], ['hero']);
    goal.brief.description = description;
    expect(retouchRoute(goal, 'first').first).toBe(goal.slots[0]!.id);
    expect(render(goal)).toHaveLength(1);
  });
  it.each([
    '胸前印花不完整',
    '袖口未入镜',
    '头发遮住了后背字样',
    '侧面格纹只拍到一半',
    '侧后方被背包挡住了图案',
    '原图前片被手挡住，字母只露出一半',
    'the back lettering is cut off',
  ])('blocks explicit evidence gaps on direct orders too (%s)', (description) => {
    const goal = catalog('印花卫衣', [worn], ['hero']);
    goal.brief.description = description;
    expect(() => render(goal)).toThrow(/全貌|补拍/);
    goal.apparel.presentation!.version = 18;
    if (description.startsWith('侧后方')) expect(() => render(goal)).toThrow(/侧后方照片/);
    else expect(render(goal)).toHaveLength(1);
  });
});

describe('v20 observed garment, separate structure and pattern evidence', () => {
  const varsity = { ...back, onBody: true as const, detailState: 'print' as const };
  const full = { ...back, id: crypto.randomUUID(), detailState: 'complete' as const };
  it.each([
    '袖口藏在身前',
    '袖口藏在背后',
    '原片袖口没有露出来',
    '袖口，被手臂压住',
    '袖口没露全',
    '袖口在图外',
    '背面袖口没拍到',
    '看不到袖口',
    '双手插兜，袖口完全不可见',
    'cuffs are not visible',
    'the cuffs are tucked away',
    '袖口藏在胸前',
    '袖口藏在身体后面',
    '袖口藏在前面',
    '袖口被手压在胸前',
    '右袖口收在身后',
    '袖口只有一部分入镜',
    '袖口没有被压住但下摆被挡住',
    '袖口没有露全，衣领没有被压住',
    '袖口并未露出',
    'left cuff is hidden',
    '衣摆无遮挡，但袖口被遮住了',
    '袖口没有被遮住，下摆却看不见',
  ])('stops reported structural gaps on the observed rear panel in both purchase modes (%s)', (text) => {
    const t = catalog('绣字外套', [varsity], ['hero', 'outfit']);
    t.brief.description = text;
    expect(() => render(t)).toThrow(/背面/);
    expect(() => retouchPreview(t, 'first')).toThrow(/背面/);
    const unconfirmed = catalog('绣字外套', [varsity, { ...full, detailState: 'print' }], ['hero']);
    unconfirmed.brief.description = text;
    expect(() => render(unconfirmed)).toThrow(/背面/);
    const covered = catalog('绣字外套', [varsity, full], ['hero']);
    covered.brief.description = text;
    expect(render(covered)[0]).toContain('第2张的可见结构');
  });
  it.each([
    '字母被手臂压住',
    '后背印花只有一半可见',
    '后背字母，被包带压住了',
    'the sleeves hide part of the lettering',
    '袖口无遮挡，但刺绣被包带挡住',
  ])('rejects incomplete graphics and structural-only witnesses (%s)', (description) => {
    const t = catalog('绣字夹克', [back, { ...full, detailState: 'clear' }], ['hero']);
    t.brief.description = description;
    expect(() => render(t)).toThrow(/背面印花/);
    t.apparel.presentation!.inputs[1] = full;
    expect(render(t)[0]).toContain('逐行');
  });
  it.each([
    '袖口无遮挡',
    '印花无遮挡',
    '不要挡住袖口',
    '别让头发挡住图案',
    '下摆没被裁掉',
    '袖口和下摆都看得清楚',
    '图案是残缺风格',
    '袖口完整可见，双手背在身后',
    '请把双手藏在身后',
    'cropped jacket with print',
    'the cuffs are not hidden',
    'do not hide the cuffs',
    '袖口没有被压住',
    '袖口未被手臂压住',
    '袖口并未藏在身后',
    '袖口没有藏在胸前',
    '不是看不见袖口',
    '袖口并非看不见',
    '袖口不在图外',
    'the cuffs are not tucked away',
    'cuffs are not tucked behind her back',
    '保持背面看不到的部分',
    '外套只有一半拉链',
    '衣服只有一部分绣花',
    'the lettering is not obscured',
    '不要把字母裁掉',
    '上衣盖住裤腰，展示上衣',
  ])('allows precautions, clothes terms and pose instructions (%s)', (text) => {
    const t = catalog('夹克', [varsity], ['hero', 'outfit']);
    t.brief.description = text;
    expect(() => render(t)).not.toThrow();
    expect(retouchPreview(t, 'first').retouch?.stage).toBe('preview');
  });
  it.each([
    'cuffs tucked behind her back',
    'tucked behind the back are the cuffs',
    '袖口藏在后背',
    '袖口被手压在背后',
  ])('matches the photographed side when hand position is %s', (description) => {
    const t = catalog('夹克', [front], ['hero']);
    t.brief.description = description;
    expect(() => render(t)).toThrow(/正面/);
    expect(() => retouchPreview(t, 'first')).toThrow(/正面/);
    const proof = catalog('夹克', [front, { ...full, view: 'front', detailState: 'clear' }], ['hero']);
    proof.brief.description = description;
    expect(() => render(proof)).not.toThrow();
  });
  it('treats body position separately from the view and preserves oblique orientation', () => {
    for (const [photo, label] of [
      [front, '正面'],
      [profile, '侧后方'],
      [{ ...profile, sideFacing: 'front' as const }, '侧前方'],
    ] as const) {
      const t = catalog('外套', [photo], ['hero']);
      t.brief.description = '袖口藏在背后';
      expect(() => render(t)).toThrow(new RegExp(label));
    }
    const mixed = catalog('夹克', [front, back], ['hero']);
    mixed.brief.description = '袖口被挡住了';
    expect(() => render(mixed)).toThrow(/哪一面|对应视图/);
  });
  it('keeps hidden wrists out of view without changing shoulder stripes or inventing a cuff from the collar', () => {
    const t = catalog('红色绣字夹克', [varsity], ['hero', 'outfit']);
    const [hero, model] = render(t);
    const [proof] = render(retouchPreview(t, 'first'));
    for (const shot of [hero, model, proof]) {
      expect(shot).toContain('袖口不可见');
      expect(shot).toContain('领口或下摆');
      expect(shot).toContain('观看者');
      expect(shot).not.toContain('展开到袖口');
    }
    expect(model).toContain('指尖');
    expect(model).not.toContain('竖幅全身取景');
    expect(model).not.toContain('双手垂放');
    const dress = render(catalog('吊带连衣裙', [{ ...front, onBody: true }], ['outfit']))[0];
    expect(dress).toContain('鞋底');
    expect(dress).not.toContain('袖口不可见');
    const tee = render(catalog('短袖T恤', [varsity], ['hero']))[0];
    expect(tee).not.toContain('袖口不可见');
  });
  it('selects the complete same-face view without moving uploads and rejects it on v19', () => {
    const t = catalog('绣字夹克', [varsity, front, full], ['hero', 'outfit']);
    const p = t.apparel.presentation!;
    expect(garmentCoverId([varsity, full])).toBe(full.id);
    const single = catalog('夹克', [full], ['hero']);
    const [oldProof] = render(retouchPreview(single, 'first'));
    expect(oldProof).toContain('固定在衣片');
    expect(oldProof).toContain('纹样与结构完整');
    expect(oldProof).not.toContain('袖口不可见');
    expect(t.slots[0]?.referenceIds).toEqual([varsity.id, front.id, full.id]);
    p.version = 19;
    expect(commercePlanSchema.safeParse(t).success).toBe(false);
  });
  it('keeps print and construction on their respective same-face originals after a supplementary shot', () => {
    const structure = { ...full, detailState: 'clear' as const };
    for (const inputs of [
      [varsity, structure],
      [structure, varsity],
    ]) {
      const t = catalog('夹克', inputs, ['hero', 'outfit']);
      t.brief.description = '袖口藏在身前';
      expect(garmentCoverId(inputs)).toBe(structure.id);
      const outline = inputs.indexOf(structure) + 1;
      const pattern = inputs.indexOf(varsity) + 1;
      for (const shot of [
        ...render(t),
        ...render(retouchPreview(t, 'first', undefined, t.brief.productReferenceIds)),
      ]) {
        expect(shot).toContain('以第' + outline + '张的可见结构');
        expect(shot).toContain('印花以第' + pattern + '张为准');
        expect(shot).not.toContain('禁止照搬领口');
      }
      expect(t.slots[0]?.referenceIds).toEqual(inputs.map((x) => x.id));
    }
    const old = catalog('夹克', [varsity, structure], ['hero'], { version: 19 });
    expect(render(old)[0]).toContain('以第1张的可见结构');
    const opposite = catalog('夹克', [varsity, { ...structure, view: 'front' }], ['hero']);
    expect(render(opposite)[0]).not.toContain('印花以第1张为准');
  });
  it.each(['针织开衫', '棉服', 'hoodie', 'blazer', '羽绒服'])(
    'allows ordinary waistband coverage for %s only as the upper garment',
    (name) => {
      const t = catalog(name, [front], ['hero']);
      t.brief.description = '上衣盖住裤腰';
      expect(() => render(t)).not.toThrow();
      expect(() => retouchPreview(t, 'first')).not.toThrow();
    },
  );
  it('does not let the upper garment hide the product when the target is trousers or a set', () => {
    for (const name of ['长裤', '上衣长裤套装']) {
      const t = catalog(name, [front], ['hero']);
      t.brief.description = '上衣盖住裤腰';
      expect(() => render(t)).toThrow(/正面/);
    }
  });
  it('allows an outfit without people and does not ask for a standing model', () => {
    const t = catalog('夹克', [varsity], ['outfit']);
    t.brief.description = '不要模特，平铺展示';
    const [shot] = render(t);
    expect(shot).not.toMatch(/人物自然站立|头顶|指尖|双手垂放/);
  });
  it('keeps v19 acceptance and v19 composition frozen', () => {
    const t = catalog('绣字夹克', [varsity], ['hero', 'outfit'], { version: 19 });
    t.brief.description = '袖口藏在身前';
    const [, model] = render(t);
    expect(model).toContain('竖幅全身取景');
    expect(model).not.toContain('袖口不可见');
  });
});

describe('visible outline on worn garments', () => {
  const rear: Photo = { ...back, onBody: true, detailState: 'print' };
  const gown: Photo = { ...front, onBody: true };

  it('keeps bent sleeves on the far side only where supported, through proof and outfit', () => {
    const t = catalog('红色绣字夹克', [rear], ['hero', 'outfit']);
    const [hero, model] = render(t);
    const proof = retouchPreview(t, 'first');
    expect(proof.apparel?.presentation?.version).toBe(GARMENT_PHOTO_VERSION);
    for (const shot of [hero, model, ...render(proof)]) {
      expect(shot).toContain('逐侧');
      expect(shot).toContain('弯肘');
      expect(shot).toContain('前臂');
      expect(shot).toContain('直袖');
      expect(shot).toContain('条带');
      expect(shot).toContain('可见外缘');
      expect(shot).not.toMatch(
        /衣物完整入镜|完整保留衣摆、袖缘|袖口装饰留在|人物自然站立|复刻参考人物身份、脸或姿态/,
      );
    }
    expect(model).toContain('指尖');
    expect(hero).toContain('白');
    expect(model).not.toContain('隐形人台');
  });

  it('does not project a back pose onto supporting, oblique, short or fixed views', () => {
    for (const [name, inputs, instruction] of [
      ['短袖夹克', [rear], ''],
      ['半袖上衣', [rear], ''],
      ['五分袖衬衫', [rear], ''],
      ['T恤', [rear], ''],
      ['连帽背心', [rear], ''],
      ['夹克', [rear], '仅换背景'],
      ['夹克', [rear], '保持原图姿态'],
      ['夹克', [rear], '平铺'],
      ['夹克', [rear], '挂拍'],
      ['夹克', [rear], '双臂自然下垂'],
      ['夹克', [rear], '直袖，袖口完整可见'],
      ['夹克', [rear], '短袖款'],

      ['夹克', [rear, { ...back, id: crypto.randomUUID() }], ''],
      ['夹克', [rear, { ...back, id: crypto.randomUUID(), detailState: 'complete' }], ''],
      ['夹克', [{ ...rear, detailState: 'clear' }], ''],
      ['夹克', [{ ...rear, detailState: 'complete' }], ''],
      ['夹克', [{ ...profile, onBody: true }], ''],
      ['夹克', [back], ''],
      ['夹克', [gown], ''],
      ['夹克套装', [rear], ''],
    ] as [string, Photo[], string][]) {
      const t = catalog(name, inputs, ['hero']);
      t.brief.description = instruction;
      expect(render(t)[0], name + instruction).not.toContain('弯肘');
    }
  });

  it('preserves v23 decisions that treated an extra crop as a competing pose', () => {
    expect(render(catalog('夹克', [rear, detail(rear)], ['hero'], { version: 23 }))[0]).not.toContain('弯肘');
  });

  it('keeps archived v20 prompts intact and treats unknown structure as unknown', () => {
    const t = catalog('绣字夹克', [rear], ['hero', 'outfit'], { version: 20 });
    const [still, model] = render(t);
    expect(still).toContain('衣物完整入镜');
    expect(still).not.toContain('弯肘');
    expect(model).toContain('完整保留衣摆、袖缘');
    expect(render(catalog('长款风衣', [{ ...back, onBody: true }], ['hero']))[0]).toContain('弯肘');
    const marked = catalog('绣字夹克', [{ ...rear, detailState: 'missing' }], ['hero']);
    expect(() => render(marked)).toThrow(/关键部位/);
  });

  it('relaxes temporary pulls on a still skirt without losing real overlap at either stage', () => {
    const t = catalog('红色吊带露肩长连衣裙', [gown], ['hero', 'outfit']);
    for (const shot of [...render(t), ...render(retouchPreview(t, 'first'))]) {
      expect(shot).toContain('无风');
      expect(shot).toContain('外层');
      expect(shot).toContain('交叠');
      expect(shot).not.toContain('近侧与远侧的宽度比');
    }
    for (const [name, request] of [
      ['裹身不对称连衣裙', ''],
      ['长拖尾礼服', ''],
      ['吊带连衣裙', '保留风吹动感'],
      ['吊带连衣裙', '保持手提裙摆的姿势'],
      ['吊带连衣裙', '只换背景'],
      ['吊带连衣裙', '平铺'],
      ['吊带连衣裙', '挂拍'],
      ['吊带连衣裙', '保持原图角度'],
      ['长款风衣', ''],
      ['连身裤', ''],
    ]) {
      const t = catalog(name!, [gown], ['hero']);
      t.brief.description = request!;
      expect(render(t)[0], name! + request).not.toContain('无风');
    }
    expect(render(catalog('吊带连衣裙', [gown], ['hero'], { version: 20 }))[0]).not.toContain('无风');
  });
});

describe('v22 pose evidence and explicit directions', () => {
  const rear: Photo = { ...back, onBody: true, detailState: 'print' };
  const dress: Photo = { ...front, onBody: true };

  it('prioritizes the actual visible outline before decorative detail without inventing the rest', () => {
    const t = catalog('绣字夹克', [rear], ['hero', 'outfit']);
    for (const shot of [...render(t), ...render(retouchPreview(t, 'first'))]) {
      expect(shot.slice(0, 170)).toContain('肘下');
      expect(shot).not.toContain('隐形人台');
      expect(shot).toContain('直袖');
      expect(shot).toContain('条带');
      expect(shot).not.toContain('衣摆是最低点');
    }
    for (const description of [
      '不是短袖，不要内搭T恤',
      '并非短袖',
      '不要短袖',
      'not a short sleeve jacket',
      '里面搭白色T恤',
    ]) {
      t.brief.description = description;
      for (const shot of render(t)) expect(shot).toContain('肘下');
    }
  });

  it.each([
    '手臂自然垂放',
    '不要弯肘',
    '不要屈肘',
    '双臂下垂',
    '双手插袋',
    'arms down',
    '手腕交叉',
    '保持直袖',
    '袖子自然垂下',
    '手插口袋',
  ])('does not impose a second pose over the explicit request %s', (description) => {
    const t = catalog('绣字夹克', [rear], ['hero', 'outfit']);
    t.brief.description = description;
    for (const shot of render(t)) {
      expect(shot).not.toMatch(/肘下|前臂在身前|手臂沿原有方向自然屈肘|上臂落至弯肘/);
      expect(shot).toContain(description);
    }
  });

  it('distinguishes a request to let go from an intentionally gathered skirt', () => {
    const t = catalog('红色长连衣裙', [dress], ['hero', 'outfit']);
    for (const description of [
      '放下手提的裙摆',
      '松开提起的裙角',
      '原图模特提起裙角，这次静止垂落',
      '放下被提起的裙摆',
      'let go of the skirt',
    ]) {
      t.brief.description = description;
      for (const shot of render(t)) expect(shot.slice(0, 160)).toContain('无风');
    }
    for (const description of [
      '双手轻轻提起裙摆',
      '按原图手提裙摆',
      '保持原图模特提起裙角的姿势',
      '模特一手提起裙角，另一手放下',
      '请保留不对称拖尾',
    ]) {
      t.brief.description = description;
      for (const shot of render(t)) expect(shot).not.toContain('无风静止');
    }
  });

  it('keeps explicit model gestures independent of the drape correction', () => {
    const t = catalog('连衣裙', [dress], ['outfit']);
    t.brief.description = '右手叉腰，左手抬起';
    const [outfit] = render(t);
    expect(outfit).toContain(t.brief.description);
    expect(outfit).not.toContain('双手放松');
  });

  it('replays the v21 proof exactly with its previous pose rule', () => {
    const t = catalog('绣字夹克', [rear], ['hero', 'outfit'], { version: 21 });
    expect(render(retouchPreview(t, 'first'))[0]).toContain('仅当该侧原本向身前屈曲');
    t.brief.description = '不是短袖，不要内搭T恤';
    expect(render(t)[0]).not.toContain('弯肘');
  });
});

describe('v23 front construction and edge order', () => {
  const worn: Photo = { ...front, onBody: true, detailState: 'print' };
  const cue = '先沿画面左右两条前襟';

  it.each([undefined, 'print', 'clear', 'complete'] as const)(
    'reads the visible gap and each cuff before embellishments without declaring an opening (%s)',
    (detailState) => {
      const t = catalog('蓝色菱纹短外套', [{ ...worn, detailState }], ['hero', 'outfit']);
      const sample = render(retouchPreview(t, 'first'))[0];
      for (const shot of [...render(t), sample!]) {
        expect(shot.slice(0, 150)).toContain(shot === sample ? '前中线' : cue);
        expect(shot).toContain('连续露出内搭');
        expect(shot).toContain(shot === sample ? '原扣位相接处照旧' : '部分扣合');
        expect(shot).toContain('逐侧');
        expect(shot).toContain('反面');
        expect(shot).not.toMatch(/自然展开到袖口|手臂沿原有方向自然屈肘|将该侧空袖沿原弯向/);
      }
      expect(render(t)[1]).not.toContain('取走人物');
    },
  );

  it('does not infer fronts on other panels, supports, sets or secondary angles', () => {
    for (const [title, inputs] of [
      ['短袖外套', [worn]],
      ['有腰带的大衣', [worn]],
      ['夹克套装', [worn]],
      ['无袖背心', [worn]],
      ['皮夹克', [front]],
      ['夹克', [worn, back]],
      ['夹克', [{ ...worn, view: 'side', sideFacing: 'front' }]],
      ['夹克', [{ ...worn, view: 'back' }]],
      ['开衫', [worn]],
    ] as [string, Photo[]][]) {
      for (const shot of render(catalog(title, inputs, ['hero', 'outfit'])))
        expect(shot, title).not.toContain(cue);
    }
    const t = catalog('夹克', [worn], ['hero', 'angles', 'outfit']);
    expect(render(t)[1]).not.toContain(cue);
    t.apparel!.presentation!.heroStyle = 'hanger';
    expect(render(t)[0]).not.toContain(cue);
  });

  it.each([
    '只换背景',
    '袖子放下来',
    '展开左侧袖口',
    '保持敞开',
    '只扣上面两颗扣子',
    '前襟全部扣好',
    '不要拉开拉链',
    '模特双手插袋',
    '搭配披肩',
    '左侧打结系好腰带',
    '平铺',
    '右袖放下，左侧保持原卷边',
    '不展示内搭',
    'keep the original pose',
    'both sleeves rolled up',
    'do not open the jacket',
    'buttoned front',
    'wear it with a belt',
  ])('honors an explicit instruction about this view or garment (%s)', (value) => {
    const t = catalog('短外套', [worn], ['hero', 'outfit']);
    t.brief.description = value;
    if (value === '只换背景') expect(() => render(t)).toThrow(/指定模块/);
    else expect(render(t)[0]).not.toContain(cue);
    t.brief.description = '';
    t.slots[0]!.instruction = value;
    const [hero, other] = render(t);
    expect(hero).not.toContain(cue);
    expect(other).toContain(cue);
  });

  it('isolates new hints from old photos and from deliberately uneven hems', () => {
    const v22 = catalog('蓝色菱纹短外套', [worn], ['hero', 'outfit'], { version: 22 });
    expect(render(v22).join('')).not.toContain(cue);
    for (const name of ['绣字夹克', '短袖上衣']) {
      const t = catalog(name, [{ ...worn, view: 'back' }], ['hero', 'outfit']);
      for (const shot of render(t)) expect(shot).toContain('最外一道');
    }
    const dress = catalog('长连衣裙', [worn], ['hero', 'outfit']);
    for (const shot of [...render(dress), ...render(retouchPreview(dress, 'first'))]) {
      expect(shot).toContain('连续的落边');
      expect(shot).not.toMatch(/向外飞起|提起时的外扩|解除提拉/);
    }
    expect(render(catalog('长连衣裙', [worn], ['hero'], { version: 22 }))[0]).toContain('向外飞起');
    expect(render(catalog('高低摆连衣裙', [worn], ['hero']))[0]).not.toContain('连续的落边');
  });
});

describe('v24 observed worn arrangements and physical views', () => {
  const wearing: Photo = { ...front, onBody: true, detailState: 'print' };
  const casual: Photo = {
    ...wearing,
    wornDetails: { placket: 'open', leftCuff: 'outer', rightCuff: 'inner' },
  };
  const tucked: Photo = {
    ...wearing,
    id: back.id,
    view: 'back',
    wornDetails: { leftCuff: 'tucked', rightCuff: 'tucked' },
  };
  const skirt: Photo = { ...wearing, detailState: undefined, wornDetails: { hemLifted: true } };
  const side: Photo = {
    ...profile,
    onBody: true,
    sideFacing: 'front',
    detailState: 'print',
    wornDetails: { facing: 'left' },
  };
  it('keeps the verified opening and individual cuff surfaces near the start of the preview and outfit', () => {
    const plan = catalog('菱纹短外套', [casual], ['hero', 'outfit']);
    for (const photo of [...render(plan), ...render(retouchPreview(plan, 'first'))]) {
      expect(photo.slice(0, 220)).toContain('两片前襟从领口到下摆完全分开');
      expect(photo).toContain('画面左袖翻边露出正面');
      expect(photo).toContain('画面右袖翻边露出反面');
      expect(photo).not.toMatch(/若中间连续|自然展开到袖口|部分扣合|两袖整理成对称/);
    }
    for (const [value, match] of [
      ['closed', '前襟按原扣位闭合'],
      ['partial', '只有实拍相接的那一段扣合'],
    ] as const) {
      const t = catalog('短外套', [{ ...wearing, wornDetails: { placket: value } }], ['hero']);
      expect(render(t)[0]!.slice(0, 200)).toContain(match);
    }
  });
  it('does not draw cuffs behind a bent arm, or treat real attached crops as a new pose', () => {
    const t = catalog('绣字夹克', [tucked, detail(tucked)], ['hero', 'outfit', 'fabric']);
    const [cover, model, macro] = render(t);
    for (const photo of [cover, model, ...render(retouchPreview(t, 'first'))]) {
      expect(photo!.slice(0, 220)).toContain('两边都只见上臂和弯肘');
      expect(photo).toContain('下摆最外一道');
      expect(photo).not.toMatch(/左右袖缘各自|双手垂放|伸直手臂|展开到袖口/);
    }
    expect(macro).not.toMatch(/只见上臂|最外一道/);
    const one: Photo = { ...tucked, wornDetails: { rightCuff: 'tucked', leftCuff: 'straight' } };
    const split = render(catalog('外套', [one], ['hero']))[0]!;
    expect(split).toContain('画面右侧只见上臂和弯肘');
    expect(split).toContain('画面左袖平放至可见袖缘');
    expect(split).not.toContain('两边都');
    const original = { ...tucked, wornDetails: undefined };
    for (const source of [[original], [detail(original), original]]) {
      const automatic = render(catalog('绣字夹克', source, ['hero', 'outfit']));
      for (const shot of automatic) expect(shot.slice(0, 200)).toContain('肘下是背景');
    }
    expect(render(catalog('短袖上衣', [original], ['hero']))[0]).not.toContain('肘下是背景');
  });
  it('keeps the visible shoulder and arm occlusion through a new model and does not mirror the chosen profile', () => {
    for (const facing of ['left', 'right'] as const) {
      const t = catalog('蕾丝连衣裙', [{ ...side, wornDetails: { facing } }], ['hero', 'outfit']);
      for (const shot of [...render(t), ...render(retouchPreview(t, 'first'))]) {
        expect(shot.slice(0, 180)).toContain(facing === 'left' ? '衣身朝画面左方' : '衣身朝画面右方');
        expect(shot).toContain('近肩');
        expect(shot).not.toMatch(/脸或姿态|所选面朝向镜头|左右保留裙摆和手臂|双手放松离开裙边|身份、姿势/);
      }
      const outfit = render(t)[1]!;
      expect(outfit).toContain('新的成年模特');
      expect(outfit).toContain('远臂');
    }
    const plain = render(catalog('礼服长裙', [{ ...side, wornDetails: undefined }], ['outfit']))[0]!;
    expect(plain).toContain('近肩');
    expect(plain).not.toMatch(/衣身朝画面[左右]方/);
  });
  it('releases captured gusts without shortening the garment or imposing a static pose on explicit movement', () => {
    for (const src of [skirt, { ...skirt, wornDetails: undefined }]) {
      const t = catalog('长连衣裙', [src], ['hero', 'outfit']);
      for (const shot of [...render(t), ...render(retouchPreview(t, 'first'))]) {
        expect(shot.slice(0, 210)).toContain('两侧最外层都落到裙脚');
        expect(shot).toContain('层差');
      }
    }
    const t = catalog('连衣裙', [{ ...skirt, wornDetails: undefined }], ['hero']);
    t.brief.description = '表现裙摆随风飞扬';
    expect(render(t)[0]).not.toContain('两侧最外层都落到裙脚');
    const high = catalog('高低摆连衣裙', [skirt], ['hero']);
    expect(render(high)[0]).not.toContain('两侧最外层都落到裙脚');
  });
  it('keeps added facts off other photos, a locked view, macro and a superseding clear structure shot', () => {
    const locks = catalog('短外套', [casual], ['hero']);
    locks.brief.description = '按原机位拍摄';
    expect(render(locks)[0]).not.toContain('两片前襟从领口到下摆完全分开');
    const two = catalog('夹克', [casual, tucked], ['hero', 'angles', 'outfit']);
    const [hero, other, model] = render(two);
    expect(hero).not.toContain('两边都只见上臂');
    expect(other).toContain('两边都只见上臂');
    expect(other).not.toContain('两片前襟从领口到下摆完全分开');
    expect(model).not.toContain('两边都只见上臂');
    const complete: Photo = { id: crypto.randomUUID(), view: 'front', detailState: 'complete' };
    const replaced = render(catalog('短外套', [casual, complete], ['hero']));
    expect(replaced[0]).not.toContain('两片前襟从领口到下摆完全分开');
  });
  it('keeps accessory fastenings, light direction, underlayers and the far shoulder independent', () => {
    const t = catalog('短外套', [casual], ['hero', 'outfit']);
    t.brief.description = '搭配吊带内搭，口袋扣好，前襟保持全开。';
    for (const shot of render(t)) expect(shot).toContain('从领口到下摆完全分开');
    const g = catalog('侧面长裙', [side], ['outfit']);
    g.brief.description = '光线由左向右，人物朝左。';
    expect(render(g)[0]).toContain('朝画面左方');
    const trouser = catalog('牛仔长裤', [side], ['hero', 'outfit']);
    for (const shot of render(trouser)) {
      expect(shot).not.toMatch(/近肩|远肩|远臂|裙摆最低处/);
      expect(shot).toContain('腰胯');
    }
    const one = catalog('外套', [{ ...tucked, wornDetails: { leftCuff: 'tucked' } }], ['outfit']);
    expect(render(one)[0]).not.toContain('两手保持在身前');
  });
  it('stops mutually inconsistent visible facts rather than taking a paid guess', () => {
    for (const [src, name, text] of [
      [tucked, '夹克', '请把双臂伸直放下'],
      [tucked, '夹克', '挂拍'],
      [tucked, '夹克', '平铺'],
      [tucked, '短袖上衣', ''],
      [casual, '外套', '前襟全部扣好'],
      [casual, '外套', '不要敞开'],
      [casual, '外套', 'close the jacket'],
      [side, '礼服长裙', '模特面向画面右侧'],
      [skirt, '连衣裙', '保留裙摆随风飞扬'],
      [skirt, '短袖上衣', ''],
      [skirt, '牛仔长裤', ''],
      [casual, '夹克', '左右袖口都不卷起'],
      [casual, '夹克', '前襟扣好，不改变口袋位置'],
      [casual, '夹克', '前襟不要全开'],
      [{ ...casual, wornDetails: { placket: 'closed' } }, '夹克', '请不要扣上'],
      [{ ...casual, wornDetails: { placket: 'closed' } }, '夹克', 'open the jacket'],
    ] as const) {
      const t = catalog(name, [src], ['hero']);
      t.brief.description = text;
      expect(() => render(t), name + text).toThrow(/穿搭细节/);
    }
    const kept = catalog('外套', [casual], ['hero']);
    kept.brief.description = '前襟保持敞开，不要扣好。';
    expect(render(kept)[0]).toContain('两片前襟从领口到下摆完全分开');
  });
});

describe('front proof geometry without a pose override', () => {
  const source: Photo = { ...front, onBody: true };
  const hero = (p: CommercePlan) => render(retouchPreview(p, 'first'))[0]!;
  const focus = /腰线中点|前中线/;
  it.each(['吊带长连衣裙', '薄纱半身长裙', 'maxi dress', 'pleated skirt'])(
    'drops loose skirt panels below the waist on %s',
    (name) => {
      const p = catalog(name, [source], ['hero', 'outfit']);
      const proof = retouchPreview(p, 'first');
      const text = render(proof)[0]!;
      expect(text.slice(0, 180)).toContain('腰线中点');
      expect(text).toContain('两侧最外层都落到裙脚');
      expect(text).toContain('层差');
      expect(text).not.toMatch(/风吹|悬空|横向受力|开衩|拖尾|独立吊坠|袖花|领扣|不推定为正面/);
      const accepted = applyRetouch(proof, {
        taskId: crypto.randomUUID(),
        revision: 1,
        generationId: crypto.randomUUID(),
        selectionVersion: 1,
        referenceId: crypto.randomUUID(),
      });
      expect(render(accepted)[0]).toBe(text);
      expect(render(accepted)[1]).not.toMatch(focus);
      expect(render(p).join('')).not.toMatch(focus);
      expect(render(retouchPreview(p, 'reference'))[0]).not.toMatch(focus);
    },
  );
  it('keeps pattern, neckline, identity and safety instructions while reading the two front edges', () => {
    const p = catalog('蓝色菱纹短外套', [{ ...source, detailState: 'print' }], ['hero', 'outfit']);
    const t = hero(p);
    expect(t.slice(0, 160)).toContain('前中线');
    expect(t).toMatch(/领口.*内搭/);
    expect(t).toContain('扣位');
    expect(t).toContain('格纹');
    expect(t).toContain('字形');
    expect(t).toContain('卷边');
    expect(t).toContain('菱纹短外套');
    expect(t).toContain('实物证据优先');
    expect(t).not.toMatch(/不推定为正面|独立吊坠|完全分开/);
    const dress = catalog('吊带连衣裙', [source], ['hero']);
    dress.brief.description = '展示肩带、袖带、胸前交叠和腰线。';
    const text = hero(dress);
    expect(text).toMatch(focus);
    expect(text).toContain('调节扣');
    expect(text).toContain(dress.brief.description);
  });
  it.each([
    '系带连衣裙',
    '开衩长裙',
    '羊毛大衣',
    '围巾与连衣裙套装',
    '高低摆连衣裙',
    '斗篷长裙',
    '衬衫',
    '斜襟短外套',
    'belted dress',
    'trench coat',
    'asymmetric maxi dress',
  ])('leaves %s on its ordinary path', (name) => {
    const p = catalog(name, [source], ['hero', 'outfit']);
    expect(hero(p)).not.toMatch(focus);
  });
  it('does not overwrite annotations, explicit placement, multi-view, back, nonwhite or saved photography', () => {
    const options = catalog('短外套', [source], ['hero', 'outfit']);
    const side = structuredClone(options);
    side.brief.description = '侧拍';
    expect(() => hero(side)).toThrow(/侧面/);
    const locked = structuredClone(options);
    locked.brief.description = '按原姿态';
    expect(() => hero(locked)).toThrow(/已锁定视图/);
    for (const keyword of ['扣好纽扣', '保留原背景', '保留胸针', '浅蓝背景']) {
      const p = structuredClone(options);
      p.brief.description = keyword;
      expect(hero(p), keyword).not.toMatch(focus);
    }
    const edited = structuredClone(options);
    edited.slots[0]!.instruction = '不要包';
    expect(hero(edited)).not.toMatch(focus);
    for (const photo of [
      { ...source, onBody: undefined },
      { ...back, onBody: true as const },
      { ...source, wornDetails: { placket: 'closed' as const } },
    ]) {
      expect(hero(catalog('短外套', [photo], ['hero']))).not.toMatch(focus);
    }
    const marked = catalog('长裙', [{ ...source, wornDetails: { hemLifted: true } }], ['hero']);
    expect(hero(marked)).not.toMatch(focus);
    expect(hero(marked)).toContain('放下原片');
    expect(hero(catalog('短外套', [source, detail(source)], ['hero', 'fabric']))).not.toMatch(focus);
    for (const name of ['外套', '长裙']) {
      const saved = catalog(name, [source], ['hero'], { version: 24 });
      expect(hero(saved)).not.toMatch(focus);
    }
  });
  it('does not mirror a marked cuff on the unspecified side or change previous versions', () => {
    const photo: Photo = { ...source, wornDetails: { leftCuff: 'inner' } };
    const p = catalog('外套', [photo], ['hero', 'outfit']);
    for (const t of [hero(p), ...render(p)]) {
      expect(t).toContain('画面左袖翻边露出反面');
      expect(t).toContain('画面右袖单独按实拍');
    }
    expect(hero(p)).toMatch(focus);
    for (const t of render(catalog('外套', [photo], ['hero', 'outfit'], { version: 28 }))) {
      expect(t).toContain('画面右袖单独按实拍');
      expect(t).not.toMatch(focus);
    }
    expect(hero(catalog('外套', [photo], ['hero'], { version: 24 }))).not.toContain('画面右袖单独按实拍');
  });
  it('keeps requested wind motion local to the specified shot and original release for the others', () => {
    const item = catalog('长裙', [source], ['hero', 'outfit']);
    item.slots[1]!.instruction = 'Keep the wind-blown pose';
    expect(hero(item)).toMatch(focus);
    expect(render(item)[1]).not.toContain('无风静止');
    item.slots[1]!.instruction = 'avoid a windblown pose';
    expect(render(item)[1]).toContain('无风静止');
    item.slots[1]!.instruction = '';
    item.brief.description = 'Keep the windblown shape';
    expect(hero(item)).not.toMatch(focus);
    const marked = catalog('长裙', [{ ...source, wornDetails: { hemLifted: true } }], ['hero']);
    marked.brief.description = 'keep the wind-blown pose';
    expect(() => hero(marked)).toThrow(/穿搭细节|动作/);
  });
  it('recognizes explicit partial closure without treating opposing whole-garment commands as compatible', () => {
    const p = catalog('上衣外套', [{ ...source, wornDetails: { placket: 'partial' } }], ['hero']);
    for (const text of ['上面两颗扣上，下面敞开', '上面两颗扣上，下面不要扣', '下面扣好，上面敞开']) {
      p.brief.description = text;
      expect(hero(p)).toContain('只有实拍相接');
      for (const placket of ['closed', 'open'] as const) {
        const whole = catalog('外套', [{ ...source, wornDetails: { placket } }], ['hero']);
        whole.brief.description = text;
        expect(() => hero(whole)).toThrow(/穿搭细节/);
      }
    }
    for (const text of ['门襟全部扣子保留', '保留全部扣眼', '口袋全部扣好，门襟半开', '不要全开，保持半开']) {
      p.brief.description = text;
      expect(hero(p)).toContain('只有实拍相接');
    }
    for (const text of [
      '全开，全扣',
      '上面两颗扣上，下面敞开。全部扣好',
      '门襟全部合上',
      '门襟全开',
      '半开，全部扣好',
      '半开。请全部合拢',
      '半扣。fully open',
    ]) {
      p.brief.description = text;
      expect(() => hero(p)).toThrow(/门襟|穿搭细节/);
    }
  });
});

describe('v26 front fastening evidence', () => {
  const coat = '蓝色菱纹短外套';
  const sample: Photo = { ...front, onBody: true, detailState: 'print' };
  const marked: Photo = {
    ...sample,
    wornDetails: { placket: 'open', leftCuff: 'outer', rightCuff: 'inner' },
  };
  const cue = '单侧一列就只留这一列';
  it('replays the original unmarked proof, open cuffs, supporting crop and outfit in v25', () => {
    const frozen = [[sample], [marked], [sample, detail(sample)]].map((photos) => {
      const plan = catalog(coat, photos, ['hero', 'outfit'], { version: 25 });
      return [
        ...render(plan),
        ...render(retouchPreview(plan, 'first')),
        ...render(retouchPreview(plan, 'reference')),
      ];
    });
    expect(createHash('sha256').update(JSON.stringify(frozen)).digest('hex')).toBe(
      '14fcd46002aab5bb7175477efa94dea199d21611e2bb7dcac051b639da631763',
    );
  });
  it('reads buttonholes, single rows and double rows on their own edges once throughout adoption', () => {
    for (const photos of [[sample], [marked], [sample, detail(sample)]]) {
      const plan = catalog(coat, photos, ['hero', 'outfit']);
      const proof = retouchPreview(plan, 'first');
      const accepted = applyRetouch(proof, {
        taskId: crypto.randomUUID(),
        revision: 1,
        generationId: crypto.randomUUID(),
        selectionVersion: 1,
        referenceId: crypto.randomUUID(),
      });
      expect(render(accepted)[0]).toBe(render(proof)[0]);
      for (const t of [...render(plan), ...render(accepted), ...render(retouchPreview(plan, 'reference'))]) {
        expect(t.split(cue)).toHaveLength(2);
        if (photos.length === 1 && t === render(proof)[0]) {
          expect(t).toContain('逐边按原间距');
          expect(t).not.toContain('双排');
        } else expect(t).toContain('双排');
        expect(t).toContain('扣眼');
        expect(t).toContain('袋扣');
        expect(t).toContain('原间距');
        expect(t).not.toMatch(/逐边数清可见明扣|逐侧数明扣/);
      }
    }
  });
  it('leaves unrelated views, competing evidence and authored directions alone', () => {
    for (const [name, inputs] of [
      ['长袖衬衫', [marked]],
      ['长袖连衣裙', [marked]],
      [coat, [marked, back]],
      [coat, [front]],
      [coat, [worn]],
      [coat, [{ ...profile, onBody: true }]],
      [coat, [{ ...front, view: 'auto' }]],
    ] as [string, Photo[]][]) {
      expect(render(catalog(name, inputs, ['hero', 'outfit'])).join(''), name).not.toContain(cue);
    }
    expect(render(catalog(coat, [sample], ['hero', 'angles']))[1]).not.toContain(cue);
    for (const description of ['按原机位拍摄', '前襟全部扣好']) {
      const p = catalog(coat, [sample], ['hero']);
      p.brief.description = description;
      expect(render(p)[0]).not.toContain(cue);
    }
    for (const style of ['flat', 'hanger'] as const) {
      const p = catalog(coat, [marked], ['hero']);
      p.apparel!.presentation!.heroStyle = style;
      expect(render(p)[0]).not.toContain(cue);
    }
  });
});

describe('v27 visible sleeve surfaces', () => {
  it('traces each folded edge once without guessing its material or repeating the other sleeve', () => {
    for (const inputs of [
      [face],
      [face, detail(face)],
      [{ ...face, wornDetails: { placket: 'open' as const } }],
    ]) {
      const p = catalog(coat, inputs, ['hero', 'outfit']);
      for (const t of [...render(p), ...render(retouchPreview(p, 'first'))]) {
        expect(t.split('各自的折线')).toHaveLength(2);
        expect(t).toContain('未翻折');
        expect(t).toContain('单侧一列');
        expect(t).toContain('禁止镜像、替字、改色或跨缝续花');
        expect(t).not.toMatch(/翻折仍露出|有几层翻几层|纹样随布面转折/);
      }
    }
  });
  it('does not overwrite visible, explicitly directed or uncertain sleeves', () => {
    for (const inputs of [
      [marked],
      [{ ...face, wornDetails: { rightCuff: 'inner' as const } }],
      [rear],
      [face, back],
      [{ ...face, onBody: undefined }],
    ]) {
      const p = catalog(coat, inputs, ['hero', 'outfit']);
      expect(render(p).join('')).not.toContain('各自的折线');
    }
    for (const name of ['短袖外套', '长袖衬衣', '连衣裙']) {
      const p = catalog(name, [face], ['hero', 'outfit']);
      expect(render(p).join('')).not.toContain('各自的折线');
    }
  });
  const face: Photo = { ...front, onBody: true, detailState: 'print' };
  const rear: Photo = { ...back, onBody: true, detailState: 'print' };
  const marked: Photo = { ...face, wornDetails: { placket: 'open', leftCuff: 'outer', rightCuff: 'inner' } };
  const coat = '蓝色菱纹短外套';
  it('checks the actual sleeve endpoints on each back view without imposing an arm shape or a hem height', () => {
    for (const name of ['绣字夹克', '长款风衣']) {
      const [hero, outfit] = render(catalog(name, [rear], ['hero', 'outfit']));
      for (const shot of [hero!, outfit!]) {
        expect(shot.slice(0, 200)).toContain('沿肩缝逐侧');
        expect(shot.slice(0, 200)).toContain('肘下是背景');
        expect(shot).toContain('直袖');
        expect(shot).toContain('领口或下摆');
        expect(shot).not.toContain('延伸到腰边');
      }
      expect(hero).toContain('用内撑');
      expect(outfit).toContain('前臂收在身前');
      expect(outfit).not.toContain('用内撑');
    }
    const [angle] = render(catalog(coat, [rear], ['angles']));
    expect(angle).toContain('沿肩缝逐侧');
  });
  it('defers to a marked arm and checks only the other side in a single rear view', () => {
    for (const leftCuff of ['tucked', 'straight', 'outer'] as const) {
      const left: Photo = { ...rear, wornDetails: { leftCuff } };
      const right: Photo = { ...rear, wornDetails: { rightCuff: leftCuff } };
      for (const [photo, side] of [
        [left, '右'],
        [right, '左'],
      ] as const) {
        const [hero, model] = render(catalog(coat, [photo, detail(photo)], ['hero', 'outfit']));
        for (const shot of [hero!, model!]) {
          expect(shot).toContain('画面' + side + '袖单独按实拍');
          expect(shot).toContain('只看这一侧');
          expect(shot).not.toContain('沿肩缝逐侧');
          expect(shot).not.toContain('两边都只见');
        }
      }
    }
    const fully: Photo = { ...rear, wornDetails: { leftCuff: 'straight', rightCuff: 'tucked' } };
    for (const t of render(catalog(coat, [fully], ['hero', 'outfit']))) {
      expect(t).toContain('画面左袖平放');
      expect(t).toContain('画面右侧只见上臂');
      expect(t).not.toContain('两边都只见');
    }
    expect(render(catalog(coat, [fully], ['hero', 'outfit'], { version: 27 }))).toEqual(
      render(catalog(coat, [fully], ['hero', 'outfit'], { version: 26 })),
    );
    for (const photo of [
      { ...rear, detailState: 'complete' as const },
      { ...rear, detailState: 'clear' as const },
    ]) {
      expect(render(catalog(coat, [photo], ['hero'])).join('')).not.toContain('沿肩缝逐侧');
    }
  });
  it('can still render v26 proofs and outfits for marked, automatic and cropped evidence', () => {
    const frozen = [
      [face],
      [face, detail(face)],
      [marked],
      [rear],
      [{ ...rear, detailState: 'complete' as const }],
      [{ ...rear, wornDetails: { leftCuff: 'tucked' as const } }],
    ].map((inputs) => {
      const p = catalog(coat, inputs, ['hero', 'outfit'], { version: 26 });
      return [...render(p), ...render(retouchPreview(p, 'first')), ...render(retouchPreview(p, 'reference'))];
    });
    expect(createHash('sha256').update(JSON.stringify(frozen)).digest('hex')).toBe(
      'a0cf3a2e8053ee157809d299032a0b7c07aeddb4695e864fa157e533a0d6b629',
    );
  });
  it('keeps original, sample, reference and accepted v28 frames stable', () => {
    const frozen = [
      [face],
      [face, detail(face)],
      [marked],
      [{ ...face, wornDetails: { leftCuff: 'straight' as const } }],
      [rear],
      [{ ...rear, detailState: 'complete' as const }],
      [{ ...rear, wornDetails: { leftCuff: 'tucked' as const } }],
      [{ ...rear, wornDetails: { leftCuff: 'tucked' as const, rightCuff: 'tucked' as const } }],
    ].map((inputs) => {
      const p = catalog(coat, inputs, ['hero', 'outfit'], { version: 28 });
      const proof = retouchPreview(p, 'first');
      const accepted = applyRetouch(proof, {
        taskId: crypto.randomUUID(),
        revision: 1,
        generationId: crypto.randomUUID(),
        selectionVersion: 1,
        referenceId: proof.retouch!.guideSlotIds.length ? crypto.randomUUID() : undefined,
      });
      return [...render(p), ...render(proof), ...render(retouchPreview(p, 'reference')), ...render(accepted)];
    });
    expect(createHash('sha256').update(JSON.stringify(frozen)).digest('hex')).toBe(
      'afac46e0bc84d7af9a68272b904d9b2f178724c19c7dedbfe788edcbfbd013e4',
    );
  });
  it('freezes both proof modes and the wearer before changing the automatic front view', () => {
    const frozen = [
      [face],
      [face, detail(face)],
      [marked],
      [rear],
      [{ ...rear, detailState: 'complete' as const }],
      [{ ...rear, wornDetails: { leftCuff: 'tucked' as const } }],
    ].map((inputs) => {
      const p = catalog(coat, inputs, ['hero', 'outfit'], { version: 27 });
      return [...render(p), ...render(retouchPreview(p, 'first')), ...render(retouchPreview(p, 'reference'))];
    });
    expect(createHash('sha256').update(JSON.stringify(frozen)).digest('hex')).toBe(
      '5b2084160820f29f9b6a28c6a02aa94142fbfb050e3d72018b280f7e76716fc1',
    );
  });
});

describe('wrist and pocket landmarks on a worn front jacket', () => {
  const face: Photo = { ...front, onBody: true, detailState: 'print' };
  const name = '蓝色菱纹短外套';
  const purchase = (p: CommercePlan, mode: 'first' | 'reference' = 'first') => {
    const proof = retouchPreview(p, mode);
    return applyRetouch(proof, {
      taskId: crypto.randomUUID(),
      revision: 1,
      generationId: crypto.randomUUID(),
      selectionVersion: 1,
      referenceId: proof.retouch!.guideSlotIds.length ? crypto.randomUUID() : undefined,
    });
  };
  it('uses confirmed cloth faces without losing wrist height or turning pockets into front buttons', () => {
    const choices: NonNullable<Photo['wornDetails']>[] = [
      { leftCuff: 'outer', rightCuff: 'inner', placket: 'open' },
      { leftCuff: 'inner', rightCuff: 'outer', placket: 'closed' },
      { leftCuff: 'straight', placket: 'partial' },
      { rightCuff: 'straight' },
      {},
    ];
    for (const choice of choices) {
      const src = { ...face, wornDetails: Object.keys(choice).length ? choice : undefined };
      const task = catalog(name, [src], ['hero', 'outfit']);
      const accepted = purchase(task);
      expect(accepted.slots[1]!.referenceIds[0]).toBe(src.id);
      const [still, person] = render(accepted);
      expect(still).toEqual(render(retouchPreview(task, 'first'))[0]);
      expect(person).not.toMatch(/内撑|移走内搭|正面空衣|空袖/);
      for (const t of [still!, person!]) {
        expect(t).toContain('手腕与袖缘');
        expect(t).toContain('胸口和腰间');
        expect(t).toContain('四个区域');
        expect(t).toContain('袋扣');
        expect(t).not.toMatch(/袖平放|五颗|5颗|补成一对.*补成一对/);
        for (const [side, mark] of [
          ['左', choice.leftCuff],
          ['右', choice.rightCuff],
        ] as const)
          if (mark)
            expect(t).toContain(
              '画面' +
                side +
                '袖' +
                { inner: '翻边露出反面', outer: '翻边露出正面', straight: '未翻起', tucked: '禁止' }[mark],
            );
        if (!choice.placket) expect(t).toContain('连续露出内搭');
        else expect(t).not.toContain('连续露出内搭');
      }
    }
  });
  it.each([
    '画面左下有带扣袋盖',
    '画面左下的袋盖上有一颗扣子',
    '右胸袋盖有两颗金属扣子',
    'The lower left pocket flap has a button.',
  ])('keeps a factual flap observation separate from fastening and posing requests (%s)', (description) => {
    const t = catalog(name, [face], ['hero', 'outfit']);
    t.brief.description = description;
    for (const text of render(purchase(t))) {
      expect(text).toContain('四个区域');
      expect(text).toContain(description);
    }
    for (const mode of ['direct', 'reference'] as const) {
      const texts = render(mode === 'direct' ? t : retouchPreview(t, mode));
      expect(texts.join('')).not.toContain('四个区域');
    }
  });
  it('does not override arm or fastening instructions, even on a marked sleeve', () => {
    const m = { ...face, wornDetails: { leftCuff: 'outer' as const } };
    for (const description of [
      '手插口袋',
      'hands in pockets',
      '不要卷袖',
      '双臂放下',
      '扣好前襟',
      '前襟敞开',
      '把袋盖扣好',
      '左下袋盖有扣子，前襟要扣好',
      '右胸袋盖有扣子。不要敞开',
      'the left pocket flap has a button. hands in pockets',
      '拉链外套',
      '无袖上衣',
    ]) {
      const task = catalog(name, [m], ['hero', 'outfit']);
      task.brief.description = description;
      if (description === '不要卷袖' || description === '无袖上衣')
        expect(() => purchase(task), description).toThrow(/请核对穿搭细节/);
      else expect(render(purchase(task)).join(''), description).not.toContain('四个区域');
    }
  });
  it('keeps the curve on a back proof without extending either hidden cuff', () => {
    for (const both of [true, false]) {
      const rear: Photo = {
        ...back,
        onBody: true,
        detailState: 'print',
        wornDetails: both ? { leftCuff: 'tucked', rightCuff: 'tucked' } : undefined,
      };
      const task = catalog('背印夹克', [rear], ['hero', 'outfit']);
      const [still, person] = render(purchase(task));
      for (const t of [still!, person!]) {
        expect(t).toContain('相对后摆');
        if (both) expect(t).toContain('两边都只见上臂和弯肘');
        else expect(t).toContain('直袖');
        expect(t).not.toMatch(/自然下落|露出的指尖|与袖袢另算|袖端不入镜/);
      }
      expect(person).not.toContain('用内撑');
    }
  });
  it('anchors each exposed cuff before removing the wearer and keeps those bends on the model', () => {
    const p = catalog(name, [face], ['hero', 'outfit']);
    const order = purchase(p);
    const [hero, model] = render(order);
    expect(order.slots[1]?.referenceIds[0]).toBe(face.id);
    expect(hero).toBe(render(retouchPreview(p, 'first'))[0]);
    expect(hero).toContain('内撑');
    expect(model).not.toMatch(/内撑|空袖|移走内搭|双手、头发和配饰避开/);
    expect(model).toContain('手腕仍在原位');
    for (const t of [hero!, model!]) {
      expect(t).toContain('手腕与袖缘');
      expect(t).toContain('腰线的高度');
      expect(t).toContain('胸口和腰间');
      expect(t).toContain('不补对称');
      expect(t).not.toMatch(/左袖.*正面|右袖.*反面|五颗|5颗/);
    }
  });
  it('does not infer the opening over a confirmed placket or infer cuffs over annotations', () => {
    const open = catalog(name, [{ ...face, wornDetails: { placket: 'open' } }], ['hero', 'outfit']);
    const shut = catalog(name, [{ ...face, wornDetails: { placket: 'closed' } }], ['hero', 'outfit']);
    for (const t of render(purchase(open))) {
      expect(t).toContain('手腕与袖缘');
      expect(t).toContain('两片前襟从领口到下摆完全分开');
    }
    for (const t of render(purchase(shut))) {
      expect(t).toContain('按原扣位闭合');
      expect(t).not.toMatch(/两片前襟从领口|移走内搭后仍/);
    }
    const marked = catalog(name, [{ ...face, wornDetails: { leftCuff: 'straight' } }], ['hero', 'outfit'], {
      version: 28,
    });
    expect(render(purchase(marked)).join('')).not.toContain('手腕与袖缘');
  });
  it('leaves older cameras intact and removes only the uncertainty about a known front on the new direct and neutral views', () => {
    const p = catalog(name, [face], ['hero', 'outfit'], { version: 31 });
    const neutral = purchase(p, 'reference');
    const original = catalog(name, [face], ['hero', 'outfit'], { version: 27 });
    const older = catalog(name, [face], ['hero', 'outfit'], { version: 30 });
    expect(render(older)).toEqual(render(original));
    expect(render(purchase(older, 'reference'))).toEqual(render(purchase(original, 'reference')));
    const known = (t: string) =>
      t
        .replace('仅按能看清的一面拍摄，不推定为正面。', '只取实拍可见范围。')
        .replace('用穿搭实拍确认衣身朝向', '不沿用它的背景或构图。用穿搭实拍确认衣身朝向');
    expect(render(p)).toEqual(render(original).map(known));
    expect(render(neutral)).toEqual(render(purchase(original, 'reference')).map(known));
    for (const [label, photos] of [
      [name, [face, detail(face)]],
      ['短袖夹克', [face]],
      ['长款风衣', [face]],
      ['双排扣大衣', [face]],
      ['蓝色夹克', [{ ...back, onBody: true, detailState: 'print' }]],
    ] as [string, Photo[]][]) {
      expect(render(purchase(catalog(label, photos, ['hero', 'outfit']))).join('')).not.toContain(
        '手腕与袖缘',
      );
    }
    const edited = structuredClone(p);
    edited.slots[1]!.instruction = '双手自然垂放';
    const [cover, model] = render(purchase(edited));
    expect(cover).toContain('手腕与袖缘');
    expect(model).not.toContain('手腕与袖缘');
  });
});

describe('front fasteners observed on a worn photo', () => {
  const jacket = '菱纹短外套';
  const first: Photo = { ...front, onBody: true, detailState: 'print' };
  const marked: Photo = {
    ...first,
    wornDetails: {
      placket: 'open',
      leftCuff: 'outer',
      rightCuff: 'inner',
      buttonRow: { side: 'left', count: 5 },
      chestFlaps: 'left',
      waistFlaps: 'left',
    },
  };
  function sequence(p: CommercePlan) {
    const proof = retouchPreview(p, 'first');
    const accepted = applyRetouch(proof, {
      taskId: crypto.randomUUID(),
      revision: 1,
      generationId: crypto.randomUUID(),
      selectionVersion: 1,
      referenceId: proof.retouch!.guideSlotIds.length ? crypto.randomUUID() : undefined,
    });
    return [...render(p), ...render(proof), ...render(retouchPreview(p, 'reference')), ...render(accepted)];
  }

  it('keeps old automatic, annotated, cropped and rear orders byte identical', () => {
    const old: Photo = { ...first, wornDetails: { placket: 'open', leftCuff: 'outer', rightCuff: 'inner' } };
    const views: Photo[][] = [
      [first],
      [old],
      [old, detail(old)],
      [{ ...back, onBody: true, detailState: 'print' }],
    ];
    const answers = views.map((inputs) =>
      sequence(catalog(jacket, inputs, ['hero', 'outfit'], { version: 29 })),
    );
    expect(createHash('sha256').update(JSON.stringify(answers)).digest('hex')).toBe(
      '4e377f52e62c5c07d8e5b677e9a257c3b5db91bf18d21d478f5b71775a8bea7d',
    );
    const v30 = [...views, [marked], [marked, detail(marked)]].map((inputs) =>
      sequence(catalog(jacket, inputs, ['hero', 'outfit'], { version: 30 })),
    );
    expect(createHash('sha256').update(JSON.stringify(v30)).digest('hex')).toBe(
      'b511f5b37170ae6d88d38433acf0552141c1f7c06472d06f74eb20e7d64de834',
    );
    const v31 = [...views, [marked], [marked, detail(marked)]].map((inputs) =>
      sequence(catalog(jacket, inputs, ['hero', 'outfit'], { version: 31 })),
    );
    expect(createHash('sha256').update(JSON.stringify(v31)).digest('hex')).toBe(
      '0f76da7576571012ba98ffc3fc6c6f96c8a2797873454fa282e42b78ca26ed95',
    );
  });
  it('uses a single observed shape for a new front sample without listing other ways to fasten or pose', () => {
    const shots = sequence(catalog(jacket, [first], ['hero', 'outfit'], { version: 32 }));
    const previous = sequence(catalog(jacket, [first], ['hero', 'outfit'], { version: 31 }));
    expect(shots[2]).toBe(shots[4]);
    expect(shots[2]).not.toBe(previous[2]);
    for (const i of [0, 1, 3, 5]) expect(shots[i]).toBe(previous[i]);
    const proof = shots[2]!;
    expect(proof.length).toBeLessThan(480);
    expect(proof).toContain('移走内搭');
    expect(proof).toContain('两襟之间');
    expect(proof).toContain('独立');
    expect(proof).toContain('白底');
    expect(proof).toContain('不执行图中');
    expect(proof).toContain(jacket);
    expect(proof).not.toMatch(
      /闭合或部分扣合|直袖仍伸直|确有双排|肩袖条带|贴章|尽量放大|若有条纹|[1-9]颗|[0-9]+%/,
    );
  });
  it('keeps the confirmed placket, sleeve faces, observed pockets, identity and brand separate', () => {
    const annotated = catalog(jacket, [marked], ['hero', 'outfit'], {}, crypto.randomUUID());
    annotated.brief.description = '只取蓝款';
    const proof = sequence(annotated)[2]!;
    for (const evidence of [
      '画面左襟共5颗明扣',
      '胸前袋盖只在画面左侧可见',
      '腰间袋盖只在画面左侧可见',
      '画面左袖翻边露出正面',
      '画面右袖翻边露出反面',
      '从领口到下摆完全分开',
      '第2张仅为透明品牌标识',
      '只取蓝款',
    ]) {
      expect(proof).toContain(evidence);
    }
    expect(proof).not.toMatch(/闭合处|扣合处|确有双排/);
    const partial: Photo = { ...first, wornDetails: { placket: 'partial' } };
    expect(sequence(catalog(jacket, [partial], ['hero', 'outfit']))[2]).toContain('只有实拍相接的那一段扣合');
  });
  it('keeps the width and height measurements tied to the same observed jacket on both views', () => {
    for (const source of [first, marked]) {
      const p = catalog('条纹菱格短外套', [source], ['hero', 'outfit'], {}, crypto.randomUUID());
      const [direct, worn, sample, neutral, still, model] = sequence(p);
      expect(still).toBe(sample);
      for (const t of [direct, worn, neutral]) expect(t).not.toContain('袖端相对下摆');
      for (const t of [still!, model!]) {
        expect(t).toContain('占同处衣身宽度');
        expect(t).toContain('袖端相对下摆');
        expect(t).toContain('肩、肘、袖端');
        expect(t).toContain('若有条纹');
        expect(t).toContain('字距');
        expect(t).not.toMatch(/不推定为正面|不能推定为正面|找正形体|35%|27%|18%/);
      }
      expect(still).toContain('内撑');
      expect(model).toContain('不复制人物身份和街景');
      expect(model).toContain('第2张是已确认的美化图');
      expect(model).toContain('不沿用它的背景');
      expect(model).not.toMatch(/内撑|移走内搭|人离开后/);
    }
  });
  it('draws no gap on an explicitly fastened jacket, and never opens the unobserved side', () => {
    const closed: Photo = { ...first, wornDetails: { placket: 'closed', rightCuff: 'straight' } };
    for (const t of sequence(catalog(jacket, [closed], ['hero', 'outfit'])).slice(-2)) {
      expect(t).toContain('按原扣位闭合');
      expect(t).toContain('画面右袖未翻起');
      expect(t).not.toMatch(/占同处衣身宽度|空隙里|两片前襟从领口到下摆完全分开/);
    }
  });
  it('yields to explicit gestures in either word order, motion and concealed fasteners only on new orders', () => {
    const preview = (text: string, version = GARMENT_PHOTO_VERSION as GarmentPresentation['version']) => {
      const p = catalog(jacket, [first], ['hero', 'outfit'], { version });
      p.brief.description = text;
      return sequence(p).slice(-2);
    };
    for (const direction of [
      '请把左臂向上抬',
      '右臂不要抬起',
      '缓缓放下左臂',
      '不要弯曲右胳膊',
      '将单臂向前伸',
      'walking pose',
      'model sitting',
      '自然走动',
      '坐着',
      '正面抓拍',
      '暗扣',
      '盘扣',
      '隐形扣',
      '魔术贴',
      'concealed snaps',
    ]) {
      for (const t of preview(direction)) {
        expect(t, direction).not.toMatch(/袖端相对下摆|双袖仍由内撑固定|手腕仍在原位/);
      }
    }
    for (const detail of ['左臂有刺绣', '右臂有小标志', '衣料有弹性']) {
      expect(preview(detail)[0]).toContain('袖端相对下摆');
    }
    expect(preview('不要转身')[0]).toContain('袖端相对下摆');
    expect(preview('不要转身')[1]).not.toContain('手臂按明确要求摆放');
    expect(preview('请把左臂向上抬', 30)[0]).toContain('双袖仍由内撑固定');
    const edited = catalog(jacket, [first], ['hero', 'outfit']);
    edited.slots[1]!.instruction = '请把左臂向上抬';
    const [cover, model] = sequence(edited).slice(-2);
    expect(cover).toContain('袖端相对下摆');
    expect(model).toContain('请把左臂向上抬');
    expect(model).not.toMatch(/沿画面左右两条前襟|沿原弯向|双袖仍由内撑|手腕仍在原位|双手垂放/);
  });
  it('distinguishes concealed closures from fastenings on pockets, cuffs and the inner layer', () => {
    for (const description of [
      '暗扣',
      '暗门襟',
      '磁吸扣',
      '四合扣',
      '隐形扣',
      '盘扣',
      '魔术贴',
      'concealed snaps',
    ]) {
      for (const photo of [first, { ...first, wornDetails: { placket: 'closed' as const } }]) {
        const p = catalog(jacket, [photo], ['hero', 'outfit']);
        p.brief.description = description;
        for (const t of sequence(p).slice(-2)) {
          expect(t, description).not.toMatch(
            /逐排数明扣|逐侧数明扣|背向仍拍背面|不推定为正面|不能推定为正面/,
          );
          expect(t, description).toContain('不补明扣或扣眼');
        }
      }
    }
    for (const description of ['袋盖暗扣', '左胸口袋按扣', '内搭暗扣', '不要暗扣', '适合日常行走']) {
      const p = catalog(jacket, [first], ['hero', 'outfit']);
      p.brief.description = description;
      expect(sequence(p).at(-1), description).toContain('袖端相对下摆');
    }
  });
  it('does not transfer a pattern past an inner cuff, or manufacture an obscured one', () => {
    for (const source of [marked, { ...first, wornDetails: { rightCuff: 'inner' as const } }]) {
      const p = catalog(jacket, [source], ['hero', 'outfit']);
      for (const t of sequence(p).slice(-2)) {
        expect(t).toContain('画面右袖翻边露出反面');
        expect(t).toContain('正面花纹止于折线');
        expect(t).not.toContain('纹样随布面转折');
      }
    }
    for (const t of sequence(catalog(jacket, [first], ['hero', 'outfit'])).slice(-2)) {
      expect(t).toContain('袖缘被挡时');
      expect(t).toContain('袋扣不并入门襟');
    }
  });
  it('keeps an edited model pose independent of the sample and avoids inferring a white cover', () => {
    for (const edit of [
      '请把左臂朝上抬',
      '请把右臂向上方抬',
      '左臂水平展开',
      '放下她的右胳膊',
      'raise her left forearm',
    ]) {
      const p = catalog(jacket, [first], ['hero', 'outfit']);
      p.slots[1]!.instruction = edit;
      const [still, model] = sequence(p).slice(-2);
      expect(still).toContain('袖端相对下摆');
      expect(model).toContain(edit);
      expect(model, edit).not.toMatch(
        /沿画面左右两条前襟|以实拍可见范围为限|手腕仍在原位|沿原有方向自然屈肘|不推定为正面/,
      );
    }
    const p = catalog(jacket, [first], ['hero', 'outfit']);
    p.brief.description = '浅蓝背景';
    const [still, model] = sequence(p).slice(-2);
    expect(still).not.toContain('袖端相对下摆');
    expect(model).not.toMatch(/不沿用它的白底|袖端相对下摆|不推定为正面/);
    const obj = catalog(jacket, [first], ['hero', 'outfit']);
    obj.slots[1]!.instruction = '柔和自然光';
    const edited = sequence(obj).at(-1)!;
    expect(edited).toContain('柔和自然光');
    expect(edited).not.toMatch(/不推定为正面|不能推定为正面/);
    expect(edited).toContain('不沿用它的背景');
  });
  it('leaves crops and multi-view evidence out of the single-photo treatment', () => {
    const crop = detail(marked);
    const p = catalog(jacket, [marked, crop], ['hero', 'outfit']);
    for (const t of sequence(p).slice(-2)) {
      expect(t).toContain('第2张是第1张的实拍裁片');
      expect(t).not.toContain('袖端相对下摆');
    }
    const other = { id: crypto.randomUUID(), view: 'detail' as const };
    const goal = catalog(jacket, [marked, other], ['hero', 'outfit']);
    expect(render(retouchPreview(goal, 'first', undefined, [marked.id, other.id]))[0]).not.toContain(
      '袖端相对下摆',
    );
  });
  it('keeps hand positions when removing the wearer but never tells the model to remove itself', () => {
    const p = catalog(jacket, [first], ['hero', 'outfit'], { version: 30 });
    const proof = retouchPreview(p, 'first');
    const accepted = applyRetouch(proof, {
      taskId: crypto.randomUUID(),
      revision: 1,
      generationId: crypto.randomUUID(),
      selectionVersion: 1,
      referenceId: proof.retouch!.guideSlotIds.length ? crypto.randomUUID() : undefined,
    });
    const [empty, companion] = render(accepted);
    expect(empty).toContain('人离开后，双袖仍由内撑固定');
    expect(companion).toContain('手腕仍在原位');
    expect(companion).toContain('相对腰线的高度');
    expect(companion).not.toMatch(/内撑固定|人离开后/);
    expect(render(retouchPreview(p, 'reference'))[0]).not.toContain('双袖仍由内撑固定');
    for (const t of [empty!, companion!]) {
      expect(t).toContain('沿前中线描出两条独立襟边');
      expect(t).toContain('单独对齐');
      expect(t).not.toMatch(/按惯例|敞开到底|左右对称/);
    }
  });
  it('anchors one complete row independently of flaps across sample, adoption and direct photos', () => {
    const p = catalog(jacket, [marked], ['hero', 'outfit']);
    for (const t of sequence(p)) {
      expect(t).toContain('画面左襟共5颗明扣');
      expect(t).toContain('胸前袋盖只在画面左侧可见');
      expect(t).toContain('腰间袋盖只在画面左侧可见');
      expect(t).not.toContain('确有双排');
      expect(t.match(/共5颗明扣/g)).toHaveLength(1);
    }
  });
  it('never presumes five buttons or both pockets on a different jacket', () => {
    const other: Photo = {
      ...first,
      wornDetails: { buttonRow: { side: 'right', count: 3 }, waistFlaps: 'both' },
    };
    for (const t of sequence(catalog('短款夹克', [other], ['hero', 'outfit']))) {
      expect(t).toContain('画面右襟共3颗明扣');
      expect(t).toContain('腰间袋盖在画面两侧可见');
      expect(t).not.toContain('胸前袋盖只在');
    }
    for (const t of sequence(catalog(jacket, [first], ['hero', 'outfit'])))
      expect(t).not.toMatch(/共\d+颗明扣|袋盖只在画面/);
  });
  it('rejects direct conflicts rather than combining incompatible marks and written directions', () => {
    for (const name of [
      '双排扣外套',
      '右襟单排明扣的外套',
      '四颗门襟扣的外套',
      '无口袋夹克',
      'jacket without pockets',
      '夹克，前襟改成６颗明扣',
      '夹克，明扣在画面右襟',
      '夹克，只保留画面右侧胸前袋盖',
      '外套，腰间不要袋盖',
      'jacket with 3 front buttons',
    ]) {
      expect(() => render(catalog(name, [marked], ['hero']))).toThrow(/穿搭细节/);
    }
    for (const name of [
      '外套，袋扣为金色，画面右侧有光',
      '短外套，左襟共五颗明扣，袖口有两颗扣子',
      '夹克，胸前左侧有袋盖，左襟保留 5 颗明扣，右襟是扣眼',
      '外套，右侧柔光，内搭没有口袋，避免双排扣',
      '夹克，纸质吊牌上有尺码 3，保留衣服原色',
    ])
      expect(() => render(catalog(name, [marked], ['hero'])), name).not.toThrow();
  });
});

describe('v33 apparel detail fidelity, strict macro boundaries, and view degradation', () => {
  const jacket = '菱纹短外套';
  const wornFrontPhoto: Photo = { ...front, onBody: true, detailState: 'print' };
  const wornUnlabelled: Photo = { id: crypto.randomUUID(), view: 'worn' };
  const plainDetail: Photo = { id: crypto.randomUUID(), view: 'detail' };

  it('guards worn-to-still-life fidelity and blocks scarf, posture and background texture bleed without explicit removal text', () => {
    const direct = catalog(jacket, [wornFrontPhoto], ['hero', 'angles', 'outfit']);
    const [hero, angles, outfit] = render(direct);
    for (const stillShot of [hero!, angles!]) {
      expect(stillShot).toContain('保留真实版型、领型、卷边、扣件数量、口袋、车线与遮挡结构');
      expect(stillShot).toContain('禁止把围巾、人体姿态或背景纹理带入服装');
    }
    expect(outfit).toContain('保留真实版型、领型、卷边、扣件数量、口袋、车线与原有遮挡结构');
    expect(outfit).toContain('禁止把原图围巾或背景纹理带入服装');
    expect(outfit).not.toContain('人体姿态或背景纹理带入服装');

    const proof = render(retouchPreview(direct, 'first'))[0]!;
    expect(proof).toContain('保留真实版型、领型、卷边、扣件数量、口袋、车线与遮挡结构');
    expect(proof).toContain('禁止把围巾、人体姿态或背景纹理带入服装');
  });

  it('strictly restricts macro and local references to real selections and forbids neck or expanded framing', () => {
    const box = { x: 0.2, y: 0.3, w: 0.25, h: 0.25 };
    const crop: Photo = { id: crypto.randomUUID(), view: 'detail', extract: { id: wornFrontPhoto.id, box } };
    const focused = catalog(jacket, [wornFrontPhoto, crop], ['fabric'], {
      fabricFocus: { id: wornFrontPhoto.id, box },
    });
    const [focusedPrompt] = render(focused);
    expect(focusedPrompt).toContain('严格限制在真实选区画面内取景');
    expect(focusedPrompt).toContain('严禁扩大选区');
    expect(focusedPrompt).toContain('脖子');

    const standalone = catalog(jacket, [wornFrontPhoto, plainDetail], ['fabric']);
    const [detailPrompt] = render(standalone);
    expect(detailPrompt).toContain('第2张实拍局部为唯一取景依据');
    expect(detailPrompt).toContain('严禁扩大选区');
    expect(detailPrompt).toContain('脖子');
    expect(detailPrompt).not.toContain('退到清楚的接缝尺度');

    const unboxed = catalog(jacket, [wornFrontPhoto], ['fabric']);
    const [unboxedPrompt] = render(unboxed);
    expect(unboxedPrompt).toContain('严禁扩大选区');
    expect(unboxedPrompt).toContain('脖子');
    expect(unboxedPrompt).not.toContain('退到清楚的接缝尺度');

    const oversized = catalog(jacket, [wornFrontPhoto], ['fabric'], {
      fabricFocus: { id: wornFrontPhoto.id, box: { x: 0.02, y: 0.02, w: 0.96, h: 0.96 } },
    });
    expect(commercePlanSchema.safeParse(oversized).success).toBe(false);
    const legacyOversized = catalog(jacket, [wornFrontPhoto], ['fabric'], {
      version: 32,
      fabricFocus: { id: wornFrontPhoto.id, box: { x: 0.02, y: 0.02, w: 0.96, h: 0.96 } },
    });
    expect(commercePlanSchema.safeParse(legacyOversized).success).toBe(true);
  });

  it('blocks missing whole-garment or dual-face references and flags explicit view degradation when direction is unconfirmed', () => {
    expect(() => render(catalog(jacket, [plainDetail], ['hero']))).toThrow(/请补充能看清全貌的服装照片/);
    const detailOnlyPlan = catalog(jacket, [plainDetail], ['fabric']);
    expect(
      garmentFrame(detailOnlyPlan.apparel!, 'hero', '', '').problem,
    ).toMatch(/仅有局部细节参考/);

    const dualMissingBack = catalog(jacket, [front], ['hero']);
    dualMissingBack.brief.description = '同时展示正面和背面';
    expect(() => render(dualMissingBack)).toThrow(/缺少已标注的背面完整实拍/);

    const dualComplete = catalog(jacket, [front, back], ['hero']);
    dualComplete.brief.description = '同时展示正面和背面';
    expect(() => render(dualComplete)).not.toThrow();

    const unconfirmed = catalog(jacket, [wornUnlabelled], ['hero']);
    const unconfirmedFrame = garmentSlotFrame(unconfirmed.apparel, unconfirmed.slots[0]);
    expect(unconfirmedFrame?.degraded).toContain('缺少明确的前后方向标注');
    expect(render(unconfirmed)[0]).toContain('未确认前后方向，已降级为仅按实拍可见面取景');

    const plainSide = catalog(jacket, [{ id: crypto.randomUUID(), view: 'side' }], ['hero']);
    expect(garmentSlotFrame(plainSide.apparel, plainSide.slots[0])?.degraded).toContain('侧面未标注偏前或偏后朝向');

    const backOnlyHero = catalog(jacket, [back], ['hero', 'angles']);
    expect(garmentSlotFrame(backOnlyHero.apparel, backOnlyHero.slots[0])?.degraded).toContain('缺少正面参考');
    expect(garmentSlotFrame(backOnlyHero.apparel, backOnlyHero.slots[1])?.degraded).toContain('缺少多面实拍参考');
  });
});
