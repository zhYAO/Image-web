import { describe, expect, it } from 'vitest';
import { GARMENT_PHOTO_VERSION, commercePlanSchema, compileCommerceSlot, type CommercePlan } from '@zimage/domain';
import { chargeableSlots } from '@/features/commerce/workbench/billing';
import { fromTask, refPhoto, formSchema } from '@/features/commerce/workbench/draft';
import { buildPlan } from '@/features/commerce/workbench/plans';
import { completed, draft, id } from './workbench-fixtures';

function shirt(photos = 1) {
  const d = draft('apparel-catalog', photos);
  d.apparel.productName = '浅色双口袋衬衫';
  d.description = '保留翻领、双胸袋、袋盖纽扣、弧形下摆和织物纹理。';
  return d;
}
function prompts(p: CommercePlan) {
  return p.slots.map((s) => compileCommerceSlot(p.brief, s, p.templateId, p.slots, p.apparel));
}
describe('garment photography', () => {
  it('re-shoots one still per module without the generic silhouette / crop restrictions on macro shots', () => {
    const d = shirt();
    const plan = buildPlan(d);
    const [hero, angle, detail, outfit] = prompts(plan);
    expect(angle).toContain('斜向');
    expect(angle).toContain('近侧');
    expect(angle).not.toMatch(/一张画面内有序展示|方案板|13%/);
    expect(hero).toContain('隐形人台');
    expect(hero).toContain('悬空');
    expect(detail).toContain('出框');
    expect(detail).not.toMatch(/完整入镜|全画布|出血|不裁切|整件入镜|全身入镜/);
    expect(outfit).toContain('成年模特');
    expect(outfit).toContain('大腿');
    for (const p of prompts(plan)) {
      expect(p).toContain('双胸袋');
      expect(p).not.toContain('风格图');
    }
    d.apparel.selected = ['angles'];
    expect(prompts(buildPlan(d))).toEqual([angle]);
  });
  it('binds only actual garment photos to views, keeps the logo last and assigns the angle and detail by evidence after reordering', () => {
    const d = shirt(3);
    const [back, close, front] = d.photos;
    back!.garmentView = 'back';
    close!.garmentView = 'detail';
    front!.garmentView = 'front';
    d.photos.splice(1, 0, refPhoto(id(), 'logo'));
    d.apparel.fabric = '棉麻';
    d.apparel.order = ['fabric', 'size', 'hero', 'angles', 'outfit'];
    d.apparel.selected = [...d.apparel.order];
    const p = buildPlan(formSchema.parse(d));
    const [macro, hero, angle] = prompts(p);
    expect(hero).toContain('以第3张');
    expect(macro).toContain('以第2张');
    expect(angle).toContain('以第1张');
    expect(angle).toContain('背面');
    expect(angle).not.toContain('斜向');
    for (const prompt of prompts(p)) {
      expect(prompt).toContain('第4张');
      expect(prompt).toContain('透明');
      expect(prompt).not.toContain('风格图');
    }
    expect(p.slots).toHaveLength(4);
    const invalid = structuredClone(p);
    invalid.apparel!.presentation!.inputs[0]!.id = d.photos[1]!.id!;
    expect(commercePlanSchema.safeParse(invalid).success).toBe(false);
    p.apparel!.presentation!.inputs.reverse();
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
    d.photos.reverse();
    expect(prompts(buildPlan(d))[2]).toContain('以第3张');
  });
  it('does not turn extra front shots into a back, and refuses unsupported full views before charging', () => {
    const d = shirt(2);
    for (const p of d.photos) p.garmentView = 'front';
    expect(prompts(buildPlan(d))[1]).toContain('斜向');
    d.apparel.edits.angles = '只拍背面';
    expect(() => buildPlan(d)).toThrow(/背面/);
    d.photos[1]!.garmentView = 'back';
    expect(prompts(buildPlan(d))[1]).toContain('以第2张');
    d.apparel.edits.angles = '不要背面，请保持原图角度';
    expect(prompts(buildPlan(d))[1]).not.toContain('斜向');
    d.photos.forEach((p) => (p.garmentView = 'detail'));
    expect(() => buildPlan(d)).toThrow(/全貌/);
    d.apparel.selected = ['fabric'];
    expect(prompts(buildPlan(d))[0]).toContain('出框');
  });
  it('honors the chosen form, the real category and explicit restrictions including no-person styling', () => {
    const d = shirt();
    d.description = '不要模特，不要白底';
    d.apparel.productName = '高腰阔腿裤';
    d.apparel.heroStyle = 'flat';
    const [h, , , o] = prompts(buildPlan(d));
    expect(h).toContain('垂直俯拍');
    expect(h).toContain('裤脚');
    expect(h).not.toMatch(/纯白|肩线|袖口/);
    expect(o).toContain('静物');
    expect(o).not.toContain('成年模特');
    d.description = '';
    d.apparel.edits.hero = '不要平铺，挂拍';
    expect(prompts(buildPlan(d))[0]).toContain('衣架');
    expect(prompts(buildPlan(d))[3]).toContain('脚下');
    d.apparel.productName = '儿童套装';
    expect(prompts(buildPlan(d))[3]).not.toContain('成年模特');
  });
  it('keeps a retained garment paid once, excludes size-only changes and never carries photo labels to a new SKU', () => {
    const d = shirt();
    d.photos[0]!.garmentView = 'front';
    d.apparel.heroStyle = 'flat';
    d.apparel.garment = 'top';
    const t = completed(d);
    const a = fromTask(t, 'adjust');
    expect(buildPlan(a).apparel).toEqual(t.apparel);
    a.apparel.sizeRows = [{ c0: 'M' }];
    a.apparel.order.reverse();
    expect(chargeableSlots(a, buildPlan(a))).toEqual([]);
    a.apparel.heroStyle = 'volume';
    expect(chargeableSlots(a, buildPlan(a))).toEqual([t.slots[0]!.id]);
    a.forceSlots = [t.slots[1]!.id];
    expect(chargeableSlots(a, buildPlan(a))).toHaveLength(2);
    a.photos[0]!.id = id();
    expect(chargeableSlots(a, buildPlan(a))).toHaveLength(4);
    const fresh = fromTask(t, 'reuse');
    expect(fresh.photos).toEqual([]);
    expect(fresh.apparel.garment ?? 'auto').toBe('auto');
    expect(fresh.apparel.heroStyle).toBe('flat');
  });
  it('round-trips a paid legacy revision unchanged and only opts it in deliberately', () => {
    const t = completed(shirt());
    delete t.apparel!.presentation;
    const a = fromTask(t, 'adjust');
    expect(buildPlan(a).apparel).toEqual(t.apparel);
    expect(chargeableSlots(a, buildPlan(a))).toHaveLength(4);
    a.apparel.legacyCamera = false;
    expect(buildPlan(a).apparel?.presentation?.version).toBe(GARMENT_PHOTO_VERSION);
  });
});

import { comparisons } from '@/features/commerce/workbench/Viewer';
import { outputsOf } from '@/features/commerce/workbench/delivery';
import { groupProblem, splitProducts } from '@/features/commerce/workbench/groups';
import { garmentCoverId } from '@zimage/domain';
describe('views across the workbench', () => {
  it('follows the chosen input in comparisons, even when the detail is first and the logo is last', () => {
    const d = shirt(3);
    d.photos[0]!.garmentView = 'detail';
    d.photos[1]!.garmentView = 'front';
    d.photos[2]!.garmentView = 'back';
    d.photos.push(refPhoto(id(), 'logo'));
    const task = completed(d);
    const [hero, angle, detail] = outputsOf(task);
    expect(garmentCoverId(task.apparel?.presentation?.inputs ?? [])).toBe(d.photos[1]!.id);
    const compare = (o: NonNullable<typeof hero>) => comparisons(task, o);
    expect(compare(hero!)[0]).toEqual({ id: d.photos[1]!.id, label: '图 2 · 正面' });
    expect(compare(angle!)[0]).toEqual({ id: d.photos[2]!.id, label: '图 3 · 背面' });
    expect(compare(detail!)[0]).toEqual({ id: d.photos[0]!.id, label: '图 1 · 局部细节' });
    expect(compare(angle!).at(-1)?.label).toBe('Logo');
    task.referenceExpiresAt = { [d.photos[2]!.id!]: '2020-01-01' };
    expect(compare(angle!).some((x) => x.id === d.photos[2]!.id)).toBe(false);
  });
  it('transfers view labels when separating a garment group but never treats packaging as a garment', () => {
    const f = draft('product-set', 2);
    const [top, back] = f.photos;
    top!.purpose = 'apparel';
    top!.view = 'front';
    back!.purpose = 'supplement';
    back!.bindTo = top!.key;
    back!.view = 'back';
    const one = splitProducts(f)[0]!;
    expect(one.photos.map((p) => p.garmentView)).toEqual(['front', 'back']);
    expect(prompts(buildPlan(one))[1]).toContain('以第2张');
    back!.view = 'packaging';
    expect(groupProblem(f)).toContain('包装');
  });
  it('requires a product target for an unlabeled street outfit but does not block a single product on auto', () => {
    const f = shirt();
    f.apparel.productName = '';
    f.description = '';
    expect(() => buildPlan(f)).not.toThrow();
    f.photos[0]!.garmentView = 'worn';
    expect(() => buildPlan(f)).toThrow(/单品/);
    f.apparel.garment = 'bottom';
    expect(prompts(buildPlan(f))[0]).toContain('裤脚');
  });
});

describe('evidence-driven garment constraints', () => {
  function bottoms() {
    const f = shirt();
    f.apparel.productName = '水洗九分牛仔裤';
    f.photos[0]!.garmentView = 'back';
    f.description = '保留后袋、卷边和洗水。不要皮包和上衣。';
    return f;
  }
  it('lays out trousers and sets automatically, without inflating hips or rotating an unknown front into view', () => {
    const f = bottoms();
    const plan = buildPlan(f);
    expect(plan.apparel!.presentation!.version).toBe(GARMENT_PHOTO_VERSION);
    const [hero, angle] = prompts(plan);
    expect(hero).toContain('垂直俯拍');
    expect(hero).toContain('背面');
    expect(hero).not.toContain('隐形人台');
    expect(angle).toContain('从背面');
    expect(angle).not.toMatch(/斜前方|隐形人台/);
    f.apparel.heroStyle = 'volume';
    expect(prompts(buildPlan(f))[0]).toContain('隐形人台');
    f.apparel.heroStyle = 'auto';
    f.apparel.garment = 'set';
    expect(prompts(buildPlan(f))[0]).toContain('垂直俯拍');
    f.description = '不要俯拍，不要衣架。';
    expect(prompts(buildPlan(f))[0]).not.toMatch(/垂直俯拍|使用衣架/);
  });
  it('keeps a known profile, preserves asymmetry and switches presentation instead of inventing the opposite side', () => {
    const f = bottoms();
    f.photos[0]!.garmentView = 'side';
    const [hero, angle] = prompts(buildPlan(f));
    expect(hero).toContain('侧面');
    expect(hero).not.toContain('两腿自然分开');
    expect(angle).toContain('侧面');
    expect(angle).not.toMatch(/斜前方|正对衣身|两腿自然分开/);
    expect(angle).toContain('垂坠');
    f.apparel.garment = 'top';
    expect(prompts(buildPlan(f))[0]).toContain('左右');
  });
  it('will not buy the same cutout repeatedly or a forbidden macro, but allows an intentional individual background edit', () => {
    const d = shirt();
    d.description = '仅换背景';
    expect(() => buildPlan(d)).toThrow(/背景.*一张/);
    d.apparel.selected = ['hero'];
    expect(prompts(buildPlan(d))[0]).not.toMatch(/重新|按新机位|人台/);
    d.description = '保持原机位，不要模特，不要微距。';
    expect(prompts(buildPlan(d))[0]).not.toMatch(/按新机位|斜向|隐形人台/);
    d.apparel.selected = ['fabric'];
    expect(() => buildPlan(d)).toThrow(/微距/);
    d.description = '不要固定原图机位。';
    d.apparel.selected = ['angles'];
    expect(prompts(buildPlan(d))[0]).toContain('斜向');
  });
  it.each(['不改角度', '保持原图机位', '不要移动相机', 'keep the camera still', '不要旋转'])(
    'locks the camera for %s',
    (text) => {
      const d = shirt();
      d.description = text;
      expect(prompts(buildPlan(d)).join('\n')).not.toMatch(/按新机位|斜前方|校正随手拍|中长焦平视/);
    },
  );
  it('resolves negative face constraints before defaults and does not generate unverified faces', () => {
    const d = bottoms();
    d.description = '不要背面';
    expect(() => buildPlan(d)).toThrow(/背面/);
    d.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'front' });
    const p = prompts(buildPlan(d));
    expect(p.every((x) => x.includes('以第2张'))).toBe(true);
    d.description = '只拍正面，不要侧拍。';
    expect(prompts(buildPlan(d))[1]).not.toMatch(/斜前方|相机绕到/);
    d.description = '只要侧面';
    expect(() => buildPlan(d)).toThrow(/侧面/);
    d.description = '仅展示背面';
    expect(prompts(buildPlan(d))[0]).toContain('以第1张');
  });
  it('applies per-module still-life requests and does not mistake a set-wide flat lay for a modeled look', () => {
    const d = shirt();
    d.apparel.edits.angles = '需要平铺';
    expect(prompts(buildPlan(d))[1]).toContain('垂直俯拍');
    d.description = '全组平铺，纯白底，不能出现人物。';
    expect(prompts(buildPlan(d))[3]).not.toMatch(/成年模特|生活场景/);
    d.description = '全组平铺。';
    expect(prompts(buildPlan(d))[3]).not.toContain('成年模特');
    d.description = '不使用隐形人台，不允许平铺，拒绝挂拍。';
    d.apparel.edits.angles = '';
    expect(() => buildPlan(d)).toThrow(/展示方式/);
  });
  it('keeps the exact version of existing paid presentations when adjusting', () => {
    const t = completed(bottoms());
    t.apparel!.presentation!.version = 1;
    const d = fromTask(t, 'adjust');
    const plan = buildPlan(d);
    expect(plan.apparel!.presentation!.version).toBe(1);
    expect(prompts(plan)[0]).toContain('隐形人台');
    expect(chargeableSlots(d, plan)).toEqual([]);
  });
});

describe('priority and source safeguards', () => {
  it('does not imply that a logo is the garment if all original garments have expired', () => {
    const d = shirt();
    d.photos.push(refPhoto(id(), 'logo'));
    const task = completed(d);
    task.referenceExpiresAt = { [d.photos[0]!.id!]: '2020-01-01' };
    expect(comparisons(task, outputsOf(task)[0]!)).toEqual([]);
  });
  it('does not send a cutout request when the only request is to do more than cut out the original', () => {
    const d = shirt();
    d.description = '不仅是单纯的抠图，还要优化展示，不要只换背景';
    expect(prompts(buildPlan(d))[1]).toContain('斜向');
  });
  it.each(['仅背面', '只看后背', '仅拍正背面', '需要后视图', 'only rear view'])(
    'requires actual evidence for %s',
    (request) => {
      const d = shirt();
      d.photos[0]!.garmentView = 'front';
      d.apparel.edits.angles = request;
      expect(() => buildPlan(d)).toThrow(/背面/);
    },
  );
  it('does not mistake a reference set that includes a worn shot for an unidentified full outfit', () => {
    const f = shirt(2);
    f.description = '';
    f.apparel.productName = '';
    f.photos[0]!.garmentView = 'worn';
    f.photos[1]!.garmentView = 'front';
    const p = prompts(buildPlan(f));
    expect(p[0]).toContain('以第2张');
    expect(p[3]).toContain('以第1张');
  });
  it('does not infer a target from a generic backdrop request for a whole outfit', () => {
    const f = shirt();
    f.apparel.productName = '';
    f.photos[0]!.garmentView = 'worn';
    f.description = '白底，不要手提包';
    expect(() => buildPlan(f)).toThrow(/单品/);
    f.description = '请只展示照片中的蓝色外套，白底，不要手提包';
    expect(prompts(buildPlan(f))[0]).toContain('肩线');
  });
  it('preserves laid out and hanging preferences with negative words nearby, and avoids accidental people', () => {
    const f = shirt();
    f.description = '不允许出现模特，全套保持白底，去掉衣架。';
    f.apparel.heroStyle = 'hanger';
    const p = prompts(buildPlan(f));
    expect(p[3]).not.toContain('成年模特');
    expect(p[0]).not.toContain('挂钩');
    f.description = '全程不要人，拒绝微距';
    expect(() => buildPlan(f)).toThrow(/微距/);
    f.description = '不能出现人物；不要全部平铺，首屏保持原机位';
    expect(prompts(buildPlan(f))[0]).not.toContain('挂钩');
  });
  it('keeps the requested product type and does not confuse a dress shirt with a dress', () => {
    const f = shirt();
    f.apparel.productName = 'formal dress shirt';
    expect(prompts(buildPlan(f))[0]).toContain('肩线');
    f.apparel.productName = '吊带裙';
    expect(prompts(buildPlan(f))[0]).toContain('腰线');
  });
  it('rejects two conflicting individual face directives and preserves a negative about unexpected inventions', () => {
    const d = shirt(2);
    d.photos[0]!.garmentView = 'front';
    d.photos[1]!.garmentView = 'back';
    d.apparel.edits.angles = '仅展示背面，请不要拍背面';
    expect(() => buildPlan(d)).toThrow(/背面/);
    d.apparel.edits.angles = '不要凭空补背面，保持原机位';
    expect(prompts(buildPlan(d))[1]).not.toMatch(/相机绕到/);
  });
});

describe('when a shopper provides almost no direction', () => {
  it('leaves layout conditional on visible evidence for unnamed uploads rather than defaulting all garments to a torso', () => {
    const f = shirt();
    f.description = '';
    f.apparel.productName = '';
    const [hero, angle] = prompts(buildPlan(f));
    expect(hero).toContain('裤装');
    expect(hero).toContain('平铺');
    expect(hero).toContain('上衣');
    expect(angle).not.toContain('斜前方');
    expect(angle).toContain('可见');
    f.apparel.heroStyle = 'hanger';
    expect(prompts(buildPlan(f))[0]).not.toContain('平铺');
    f.apparel.heroStyle = 'auto';
    f.description = '不要俯拍';
    expect(prompts(buildPlan(f))[0]).not.toContain('垂直俯拍');
  });
  it('keeps the evidence for asymmetric details and distinguishes a label from a demand to generate an unobserved face', () => {
    const d = shirt();
    d.photos[0]!.garmentView = 'front';
    const [hero, angle] = prompts(buildPlan(d));
    expect(hero).toContain('以实拍正面');
    expect(angle).toContain('左右');
    d.description = '不要只抠图，保留后背看不到的区域，不要虚构背面细节';
    expect(prompts(buildPlan(d))[1]).toContain('斜向');
    d.description = '只拍背面';
    expect(() => buildPlan(d)).toThrow(/标明背面/);
  });
  it('does not ask for imaginary texture in a fabric close-up with a missing seam or an obscured clasp', () => {
    const d = shirt();
    d.photos[0]!.garmentView = 'detail';
    d.apparel.selected = ['fabric'];
    const [detail] = prompts(buildPlan(d));
    expect(detail).toContain('不补织纹');
    expect(detail).not.toContain('重新布光和构图，让布料');
  });
});

describe('selecting the actual region for a garment detail', () => {
  const box = { x: 0.16, y: 0.29, w: 0.28, h: 0.31 };
  it('keeps the selected reference through reordering and changes only the charged detail', () => {
    const d = shirt(2);
    d.photos[0]!.garmentView = 'front';
    d.photos[1]!.garmentView = 'detail';
    const task = completed(d),
      a = fromTask(task, 'adjust');
    const id = d.photos[0]!.id!;
    a.apparel.fabricFocus = { id, box };
    const p = buildPlan(a);
    expect(p.apparel!.presentation!.fabricFocus).toEqual({ id, box });
    expect(chargeableSlots(a, p)).toEqual([task.slots[2]!.id]);
    const detail = prompts(p)[2];
    expect(detail).toContain('以第1张');
    expect(detail).toMatch(/横向16%到44%/);
    expect(detail).toMatch(/观看者.*左/);
    expect(detail).toContain('右侧');
    expect(prompts(p)[0]).not.toContain('横向16%');
    a.photos.reverse();
    expect(prompts(buildPlan(a))[2]).toContain('以第2张');
    const saved = completed(a);
    expect(fromTask(saved, 'adjust').apparel.fabricFocus).toEqual({ id, box });
    expect(fromTask(saved, 'reuse').apparel.fabricFocus).toBeUndefined();
    a.apparel.selected = ['hero'];
    expect(buildPlan(a).apparel!.presentation!.fabricFocus).toBeUndefined();
  });
  it('rejects an out-of-bounds region, a missing reference, a logo and a contradictory pose', () => {
    const d = shirt(2);
    d.photos[0]!.garmentView = 'back';
    d.photos[1]!.garmentView = 'front';
    d.photos.push(refPhoto(id(), 'logo'));
    d.apparel.fabricFocus = { id: d.photos[0]!.id!, box };
    const p = buildPlan(d),
      f = p.apparel!.presentation!;
    f.fabricFocus = { id: d.photos[2]!.id!, box };
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
    f.fabricFocus = { id: id(), box };
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
    f.fabricFocus = { id: d.photos[1]!.id!, box: { ...box, x: 0.98 } };
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
    f.fabricFocus = { id: d.photos[0]!.id!, box };
    f.version = 1;
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
    d.apparel.edits.fabric = '只拍正面';
    expect(() => buildPlan(d)).toThrow(/选区/);
    d.apparel.edits.fabric = '仅换背景';
    expect(() => buildPlan(d)).toThrow(/选区/);
  });
  it('can mark middle and right areas without reversing them or mistaking a wearer’s left for screen left', () => {
    const d = shirt();
    d.apparel.fabricFocus = { id: d.photos[0]!.id!, box: { ...box, x: 0.62 } };
    expect(prompts(buildPlan(d))[2]).toMatch(/观看者.*右/);
    d.apparel.fabricFocus.box.x = 0.38;
    expect(prompts(buildPlan(d))[2]).toContain('中部');
  });
});

it('keeps the same side of side-rear trousers facing the lens and does not display just one rigid leg', () => {
  const d = shirt();
  d.apparel.productName = '白色长裤';
  d.photos[0]!.garmentView = 'side';
  d.description = '';
  const p = buildPlan(d);
  expect(p.apparel!.presentation!.version).toBe(GARMENT_PHOTO_VERSION);
  const [hero, angle] = prompts(p);
  for (const t of [hero, angle]) {
    expect(t).toContain('侧后');
    expect(t).toContain('未拍清的腰扣');
    expect(t).not.toContain('两腿自然分开');
  }
  expect(angle).toContain('两只裤脚');
  expect(angle).toContain('受力');
  p.apparel!.presentation!.version = 2;
  expect(prompts(p)[0]).not.toContain('未拍清的腰扣');
});

describe('arranging clothing independently of the reference pose', () => {
  function walking() {
    const d = shirt();
    d.apparel.productName = '白色直筒长裤';
    d.photos[0]!.garmentView = 'side';
    d.description = '只展示白色长裤，保持侧边轮廓、原长与裤脚形态。';
    return d;
  }
  it('lays the actual side of the pants on a surface instead of preserving a walking stance', () => {
    const d = walking();
    const p = buildPlan(d);
    const [cover, profile, macro, look] = prompts(p);
    expect(cover).toContain('垂直俯拍');
    expect(cover).toContain('侧缝');
    expect(cover).toContain('腰头朝上');
    expect(cover).toContain('裤脚');
    expect(cover).not.toMatch(/下垂|松垂|垂坠|人体臀腿|近远两侧/);
    expect(profile).toContain('垂坠');
    expect(profile).toContain('屈膝');
    expect(profile).not.toMatch(/垂直俯拍|近远两侧/);
    expect(macro).not.toMatch(/屈膝|迈步/);
    expect(look).toContain('成年模特');
    expect(look).not.toMatch(/人体臀腿|腰头朝上|支撑不可见|不可合并成一根圆柱/);
  });
  it.each(['side', 'back', 'front', 'worn', 'auto'] as const)(
    'separates support, perspective and fabric handling for %s photos even on a secondary shot',
    (view) => {
      const d = walking();
      d.photos[0]!.garmentView = view;
      d.apparel.heroStyle = 'hanger';
      d.apparel.edits.angles = '按实物平铺';
      const [cover, profile] = prompts(buildPlan(d));
      expect(cover).toContain('挂钩');
      expect(cover).not.toContain('腰头朝上');
      expect(profile).toContain('垂直俯拍');
      expect(profile).toContain('腰头朝上');
      expect(profile).not.toMatch(/下垂|松垂|人体臀腿|挂钩|衣架/);
    },
  );
  it('keeps flat lays distinct from natural poses for a dress, a skirt and a set', () => {
    const d = walking();
    d.photos[0]!.garmentView = 'worn';
    d.apparel.heroStyle = 'flat';
    d.description = '';
    for (const product of ['鱼尾半身裙', '不对称连衣裙', '两件套']) {
      d.apparel.productName = product;
      const [hero] = prompts(buildPlan(d));
      expect(hero).toContain('贴底');
      expect(hero).not.toMatch(/自然落下|垂坠量|松垂|撑出人体|贴着人体/);
      if (product.includes('连衣裙')) expect(hero).toContain('开衩');
      if (product.includes('两件套')) expect(hero).toContain('件数');
    }
  });
  it('respects original angles and does not migrate already-paid flat lays on open', () => {
    const d = walking();
    const old = completed(d);
    old.apparel!.presentation!.version = 3;
    const restored = fromTask(old, 'adjust');
    const saved = buildPlan(restored);
    expect(prompts(saved)[0]).toContain('下垂');
    expect(prompts(saved)[0]).not.toContain('腰头朝上');
    expect(chargeableSlots(restored, saved)).toEqual([]);
    d.description = '保留原构图和角度，保持原机位';
    expect(prompts(buildPlan(d))[0]).not.toMatch(/腰头朝上|垂直俯拍/);
  });
});

it('uses volume on request without also demanding a flattened or unfilled garment', () => {
  const d = shirt();
  d.description = '';
  d.apparel.productName = '水洗牛仔裤';
  d.apparel.heroStyle = 'volume';
  const [hero] = prompts(buildPlan(d));
  expect(hero).toContain('隐形人台');
  expect(hero).not.toMatch(/不撑出人体|贴底展平/);
});

describe('physically supported lower garment shots', () => {
  function pants() {
    const d = shirt();
    d.apparel.productName = '九分牛仔裤';
    d.description = '';
    d.photos[0]!.garmentView = 'side';
    return d;
  }
  it('uses a rail and two waist clips for a side view, never mirrors it or bills it again for a different hero', () => {
    const d = pants();
    const [hero, angle, detail, look] = prompts(buildPlan(d));
    expect(hero).toContain('平铺');
    expect(angle).toMatch(/挂钩.*横杆/);
    expect(angle).toMatch(/夹.*腰头/);
    expect(angle).toContain('离地');
    expect(angle).toContain('侧后');
    expect(angle).not.toMatch(/支撑不可见|移去支撑|斜前方/);
    for (const text of [hero, detail, look]) expect(text).not.toContain('横杆');
    const t = completed(d);
    const f = fromTask(t, 'adjust');
    f.apparel.heroStyle = 'hanger';
    expect(chargeableSlots(f, buildPlan(f))).toEqual([t.slots[0]!.id]);
    d.photos[0]!.garmentView = 'back';
    expect(prompts(buildPlan(d))[1]).toMatch(/从背面.*斜俯拍/);
    d.apparel.edits.angles = '不要平铺';
    expect(prompts(buildPlan(d))[1]).toContain('横杆');
    d.apparel.productName = '牛仔半裙';
    expect(prompts(buildPlan(d))[1]).toContain('腰头');
    d.apparel.productName = '白色衬衫';
    expect(prompts(buildPlan(d))[1]).not.toContain('横杆');
  });
  it.each([
    '不要衣架',
    '不要出现挂钩',
    '不使用道具',
    '不要裤夹',
    '无支撑物',
    'no props',
    'without a hanger',
    '保持原图机位',
    '要求平铺',
    '立体陈列',
  ])('respects %s instead of adding equipment', (text) => {
    const d = pants();
    d.apparel.edits.angles = text;
    expect(prompts(buildPlan(d))[1]).not.toContain('横杆');
  });
  it('leaves a pre-rail pose unchanged on adjustment', () => {
    const t = completed(pants());
    t.apparel!.presentation!.version = 4;
    const f = fromTask(t, 'adjust');
    const p = buildPlan(f);
    expect(prompts(p)[1]).toContain('移去支撑');
    expect(chargeableSlots(f, p)).toEqual([]);
  });
});

it('conditions a blank brief on the photographed garment without forcing a waistband onto tops', () => {
  const d = shirt();
  d.description = '';
  d.apparel.productName = '';
  const [, second] = prompts(buildPlan(d));
  expect(second).toMatch(/若.*裤装.*横杆/);
  expect(second).toContain('其他款式');
  d.description = '不要道具。';
  expect(prompts(buildPlan(d))[1]).not.toContain('横杆');
  d.description = '';
  d.apparel.productName = '高领毛衣';
  expect(prompts(buildPlan(d))[1]).not.toContain('横杆');
});

describe('separating accessories from visible garment design', () => {
  function street() {
    const d = shirt();
    d.apparel.productName = '灰白格纹外套';
    d.description = '只取外套，去掉围巾、帽子和内搭。';
    d.photos[0]!.garmentView = 'worn';
    return d;
  }
  it.each([
    '去掉围巾、鞋和帽子',
    '不要帽子、围巾和包',
    '移除披肩',
    '不要出现围脖',
    'remove the scarf',
    'without scarf',
  ])('keeps accessory trim off the hem when asked to %s', (text) => {
    const d = street();
    d.description = text;
    const p = buildPlan(d);
    for (const t of prompts(p)) {
      expect(t).toContain('流苏');
      expect(t).toContain('门襟');
      expect(t).toContain('收边');
    }
    p.apparel!.presentation!.version = 5;
    expect(prompts(p)[0]).not.toContain('流苏');
  });
  it.each([
    '保留围巾，去掉帽子',
    '不要去掉围巾',
    '只去掉帽子。围巾保留',
    '不要把围巾去掉',
    'keep scarf, remove hat',
    '保留原图，只换背景',
  ])('does not strip a requested accessory for %s', (text) => {
    const d = street();
    d.apparel.selected = ['hero'];
    d.description = text;
    expect(prompts(buildPlan(d))[0]).not.toContain('流苏');
  });
  it('protects the actual target and respects the per-frame styling request', () => {
    const d = street();
    d.apparel.edits.outfit = '搭配时保留围巾';
    const p = prompts(buildPlan(d));
    expect(p[0]).toContain('流苏');
    expect(p[3]).not.toContain('流苏');
    d.apparel.productName = '带围巾领的斗篷';
    expect(prompts(buildPlan(d))[0]).not.toContain('流苏');
    d.apparel.productName = '大格纹外套';
    d.description = '请把包和围巾都去掉';
    expect(prompts(buildPlan(d))[1]).toContain('流苏');
  });
  it('does not turn a purse strap into a garment seam or add support in a macro shot', () => {
    const d = street();
    d.apparel.productName = '水洗牛仔裤';
    d.description = '不要皮包和上衣';
    d.photos[0]!.garmentView = 'back';
    const p = prompts(buildPlan(d));
    expect(p[0]).toMatch(/包带.*缝/);
    expect(p[2]).not.toMatch(/全身|完整入镜|衣架/);
    d.description = '不要包装文字。';
    expect(prompts(buildPlan(d))[0]).not.toContain('包带');
  });
});

it('retains the version 6 thin-plane turn for paid hanging jeans', () => {
  const d = shirt();
  d.apparel.productName = '水洗牛仔裤';
  d.photos[0]!.garmentView = 'back';
  d.description = '保留卷边';
  const p = buildPlan(d);
  p.apparel!.presentation!.version = 6;
  expect(prompts(p)[0]).not.toContain('衣架整体');
  expect(prompts(p)[1]).toMatch(/从背面.*衣架整体.*偏转/);
  expect(prompts(p)[1]).toContain('同一薄平面');
  p.apparel!.presentation!.version = 5;
  expect(prompts(p)[1]).not.toContain('同一薄平面');
});

describe('empty garments from street references', () => {
  function pair() {
    const d = shirt();
    d.description = '保留后袋和卷边，去掉皮包与上衣';
    d.apparel.productName = '水洗牛仔裤';
    d.photos[0]!.garmentView = 'back';
    return d;
  }
  it('keeps rear denim on a surface and tilts the camera instead of filling the seat', () => {
    const d = pair();
    const [hero, angle, macro, look] = prompts(buildPlan(d));
    expect(hero).toContain('垂直俯拍');
    expect(angle).toMatch(/背面.*贴.*台面/);
    expect(angle).toMatch(/斜俯拍.*近侧/);
    expect(angle).not.toMatch(/衣架|挂拍|悬挂|挂钩|垂直俯拍|腰头夹|人体臀腿|松垂|人台/);
    expect(angle).toContain('包带');
    for (const other of [hero, macro, look]) expect(other).not.toContain('斜俯拍');
    const paid = completed(d);
    const f = fromTask(paid, 'adjust');
    f.apparel.heroStyle = 'hanger';
    expect(chargeableSlots(f, buildPlan(f))).toEqual([paid.slots[0]!.id]);
  });
  it('retains the actual rear reference when it is a second view, and keeps a skirt intact', () => {
    const d = pair();
    d.photos.unshift({ ...refPhoto(id(), 'product'), garmentView: 'front' });
    d.apparel.productName = '牛仔半裙';
    d.description = '保留开衩';
    const [cover, angle] = prompts(buildPlan(d));
    expect(cover).toContain('以第1张');
    expect(angle).toContain('以第2张');
    expect(angle).toContain('斜俯拍');
    expect(angle).toContain('裙型');
    expect(angle).not.toContain('远侧裤管');
  });
  it.each([
    '禁止平铺',
    '不要俯拍',
    '不要高机位',
    '保持原图角度',
    '平视拍摄',
    '正后方平视',
    '低机位',
    '按实物挂拍',
    '立体陈列',
    '按原样平铺',
    'no overhead',
    'eye-level',
  ])('does not insert a tilted camera over %s', (req) => {
    const d = pair();
    d.apparel.edits.angles = req;
    expect(prompts(buildPlan(d))[1]).not.toContain('斜俯拍');
  });
  it('shows the far cuff in profile without inventing a second product, or applying it to other views', () => {
    const d = pair();
    d.photos[0]!.garmentView = 'side';
    d.description = '';
    const p = buildPlan(d);
    const [cover, profile, macro, outfit] = prompts(p);
    expect(profile).toMatch(/裤装.*远侧裤管.*两道.*裤脚/);
    expect(profile).toMatch(/侧后.*夹.*腰头/);
    for (const other of [cover, macro, outfit]) expect(other).not.toContain('两道独立');
    d.apparel.edits.angles = '不要衣架';
    expect(prompts(buildPlan(d))[1]).not.toContain('横杆');
    d.apparel.edits.angles = '保持原视角';
    expect(prompts(buildPlan(d))[1]).not.toContain('两道独立');
  });
  it('can reopen a version 6 rear or side order without requesting new shots', () => {
    for (const v of ['back', 'side'] as const) {
      const d = pair();
      d.photos[0]!.garmentView = v;
      const t = completed(d);
      t.apparel!.presentation!.version = 6;
      const f = fromTask(t, 'adjust'),
        plan = buildPlan(f);
      expect(plan.apparel!.presentation!.version).toBe(6);
      expect(prompts(plan)[1]).toContain('横杆');
      expect(prompts(plan)[1]).not.toMatch(/斜俯拍|两道独立/);
      expect(chargeableSlots(f, plan)).toEqual([]);
    }
  });
});
