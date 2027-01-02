import { describe, it, expect } from 'vitest';
import {
  commercePlanSchema,
  garmentPresentationSchema,
  garmentSlotFrame,
  garmentCoverId,
  retouchPreview,
  type GarmentView,
} from '@zimage/domain';
import { formSchema, fromTask, garmentInputs, withSubjectUpdate } from '@/features/commerce/workbench/draft';
import { buildPlan } from '@/features/commerce/workbench/plans';
import { garmentProofCheck } from '@/features/commerce/workbench/retouch-order';
import { guardGarmentPreview } from '@/server/commerce/retouch';
import { completed, draft, id } from './workbench-fixtures';

function worn(view: GarmentView = 'side') {
  const d = draft('apparel-catalog');
  d.description = '';
  d.apparel.productName = '印花夹克';
  d.apparel.selected = ['hero', 'angles'];
  d.photos[0]!.garmentView = view;
  if (view === 'side') d.photos[0]!.sideFacing = 'back';
  if (view === 'side' || view === 'front' || view === 'back') d.photos[0]!.onBody = true;
  d.photos[0]!.detailState = 'print';
  return d;
}

describe('garment photo evidence', () => {
  it('asks the reviewer to check only applicable sleeve or drape risks', () => {
    const form = worn('back');
    form.retouchMode = 'first';
    expect(garmentProofCheck(buildPlan(form))).toContain('两侧弯肘');
    expect(garmentProofCheck(buildPlan(form))).toContain('图 1 的穿搭细节');
    form.photos[0]!.wornDetails = { leftCuff: 'tucked' };
    expect(garmentProofCheck(buildPlan(form))).toContain('画面左侧只见弯肘');
    form.photos[0]!.wornDetails = { rightCuff: 'tucked' };
    expect(garmentProofCheck(buildPlan(form))).toContain('画面右侧只见弯肘');
    form.photos[0]!.wornDetails.leftCuff = 'tucked';
    const check = garmentProofCheck(buildPlan(form));
    expect(check).toContain('两侧都只见弯肘');
    expect(check).not.toMatch(/袖口的正反面|的穿搭细节/);
    form.photos[0]!.wornDetails = undefined;
    form.apparel.fabric = '纯棉，袖口罗纹';
    expect(garmentProofCheck(buildPlan(form))).not.toContain('两侧弯肘');
    form.apparel.fabric = '';
    form.photos[0]!.detailState = 'complete';
    expect(garmentProofCheck(buildPlan(form))).not.toContain('两侧弯肘');
    const dress = worn('front');
    dress.retouchMode = 'first';
    dress.apparel.productName = '红色吊带连衣裙';
    const note = garmentProofCheck(buildPlan(dress));
    expect(note).toContain('松手后的垂坠');
    expect(note).toContain('肩带');
    expect(note).not.toContain('弯肘');
  });

  it('records a worn side-back view independently of a print and restores both by upload ID', () => {
    const form = worn();
    form.retouchMode = 'first';
    const proof = completed(formSchema.parse(form));
    const p = proof.retouch!.goal.apparel!.presentation!;
    expect(p.version).toBe(32);
    expect(p.inputs).toEqual([
      { id: form.photos[0]!.id, view: 'side', sideFacing: 'back', onBody: true, detailState: 'print' },
    ]);
    expect(garmentInputs(fromTask(proof, 'adjust'))).toEqual(p.inputs);
    expect(garmentInputs(fromTask(proof, 'reuse'))).toEqual([]);
  });

  it('requires a target even if the customer knows which side the outfit shows', () => {
    const form = worn('back');
    form.apparel.productName = '';
    expect(() => buildPlan(form)).toThrow('目标单品');
  });

  it('allows the new attributes on original photos only and never reads them as v17 settings', () => {
    const p = buildPlan(worn()).apparel!.presentation!;
    const parse = (version: number, attrs: object) =>
      garmentPresentationSchema.safeParse({
        ...p,
        version,
        inputs: [{ id: id(), view: 'front', ...attrs }],
      }).success;
    expect(parse(18, { onBody: true, detailState: 'print' })).toBe(true);
    expect(parse(19, { detailState: 'complete' })).toBe(false);
    expect(parse(20, { detailState: 'complete', onBody: true })).toBe(true);
    expect(parse(20, { detailState: 'complete', view: 'detail' })).toBe(false);
    expect(parse(17, {})).toBe(true);
    for (const attributes of [{ onBody: true }, { detailState: 'print' }])
      expect(parse(17, attributes)).toBe(false);
    for (const attributes of [
      { view: 'detail', detailState: 'partial-print' },
      { view: 'auto', onBody: true },
      { view: 'worn', onBody: true },
      { view: 'detail', onBody: true },
      { detailState: 'move buttons' },
      { view: 'detail', extract: { id: id(), box: { x: 0, y: 0, w: 0.3, h: 0.3 } }, detailState: 'print' },
    ])
      expect(parse(18, attributes)).toBe(false);
  });

  it.each(['partial-print', 'missing'] as const)(
    'blocks whole shots with %s, not a legitimate detail or background edit',
    (state) => {
      const form = worn('front');
      form.photos[0]!.detailState = state;
      for (const view of ['auto', 'detail', 'side', 'back', 'front', 'worn'] as const) {
        form.photos[1] = {
          ...form.photos[0]!,
          key: id(),
          id: id(),
          garmentView: view,
          onBody: undefined,
          detailState: 'print',
        };
        if (view === 'detail') form.photos[1].detailState = undefined;
        expect(() => buildPlan(form)).toThrow(/补拍|替换/);
        expect(() => buildPlan({ ...form, retouchMode: 'first' })).toThrow(/补拍|替换/);
      }
      form.photos.pop();
      form.apparel.selected = ['fabric'];
      expect(buildPlan(form).slots).toHaveLength(1);
      form.apparel.selected = ['hero'];
      form.backgroundOnly = true;
      expect(buildPlan(form).slots).toHaveLength(1);
    },
  );

  it('keeps evidence on reorder and drops it on replacement, exclusion or conversion to detail', () => {
    const form = worn();
    const first = form.photos[0]!;
    const second = { ...first, key: id(), id: id(), detailState: undefined };
    form.photos.push(second);
    const changed = withSubjectUpdate(form, { ...form, photos: [second, first] });
    expect(garmentInputs(changed)[1]?.detailState).toBe('print');
    for (const patch of [
      { id: id() },
      { purpose: 'excluded' as const },
      { garmentView: 'detail' as const },
    ]) {
      const update = withSubjectUpdate(form, { ...form, photos: [{ ...first, ...patch }, second] });
      expect(update.photos[0]?.detailState).toBeUndefined();
      expect(update.photos[0]?.onBody).toBeUndefined();
    }
  });

  it('binds an explicitly obscured print to clear full evidence rather than auto or unrelated views', () => {
    const d = worn('worn');
    d.description = '胸前印花被墨镜遮住';
    d.photos[0]!.detailState = undefined;
    d.retouchMode = 'first';
    d.photos[1] = { ...d.photos[0]!, key: id(), id: id(), garmentView: 'front' };
    d.approvedOriginalIds = d.photos.map((p) => p.id!);
    expect(() => buildPlan(d)).toThrow(/印花/);
    d.photos[1].detailState = 'print';
    d.photos[1].garmentView = 'back';
    expect(() => buildPlan(d)).toThrow(/印花/);
    d.photos[1].garmentView = 'front';
    expect(buildPlan(d).retouch?.stage).toBe('preview');
    d.description = '请不要遮住胸前印花';
    d.photos[1].detailState = undefined;
    expect(buildPlan(d).retouch?.stage).toBe('preview');
  });
  it.each([
    '背后绣字下半部分未拍全',
    '印花被裁切了一半',
    '袖子上的贴花无法辨认',
    'the back lettering is cropped out',
  ])('does not treat an incomplete design as a short garment or a clean original (%s)', (description) => {
    const d = worn('worn');
    d.apparel.productName = '绣字卫衣';
    d.description = description;
    d.retouchMode = 'first';
    expect(() => buildPlan(d)).toThrow(/印花|补同款/);
    d.description = '保留短款版型，不要裁切印花，背后绣字没有被遮挡。Cropped jacket, do not crop the print.';
    expect(buildPlan(d).retouch?.stage).toBe('preview');
  });
  it.each([
    '胸前印花不完整',
    '后背印花被挡',
    '印花未拍全且被挡',
    '图案没有拍全还被袖子挡住',
    '图案被头发遮去一半',
    '前胸字样没拍完整',
    '印花看不到',
    '贴花只剩半边',
    '印花未完全入镜',
    '胸前图案未完全展示',
    'the print is partially hidden',
    'the logo cannot be seen',
    'chest logo can’t be seen',
    '袖子上的贴花不清晰',
    '图案有一半被手挡了',
    '背面刺绣只露出一半',
    '印花被剪掉',
    '背面印花被截掉',
    '背面字样在照片里缺了一部分',
    '胸前绣字没拍全，请保留原样',
    'logo is partially obscured',
    'the letters are cut off',
    'only part of the print is visible',
    'the back graphic is incomplete',
  ])('asks for evidence when a print is explicitly incomplete (%s)', (description) => {
    const d = worn('worn');
    d.description = description;
    d.retouchMode = 'first';
    expect(() => buildPlan(d)).toThrow(/印花/);
  });
  it.each([
    '图案没被遮挡',
    '图案没有被挡',
    '背后印花没有被头发遮住',
    '请不要让印花被包挡',
    '不要遮去胸口的字样',
    'the print is not partially hidden',
    "the logo isn't hidden",
    'do not partially hide the print',
    '印花没被裁掉',
    '保持原有的残缺风格印花',
    '保留做旧印花设计，不能遮盖图案',
    '请勿裁切印花',
    '原图印花未被截断',
    '印花没有被剪掉',
    'the print is not obscured by accessories',
    'the lettering is not cropped out',
    'do not obscure the graphic',
    'cropped top with graphic print',
  ])('permits clear prints, design choices and requests to keep them visible (%s)', (description) => {
    const d = worn('worn');
    d.description = description;
    d.retouchMode = 'first';
    expect(buildPlan(d).retouch?.stage).toBe('preview');
  });
  it('does not clear a stated two-sided print gap with a front-only second photo', () => {
    const d = worn('worn');
    d.photos[0]!.detailState = undefined;
    d.description = '正反面印花都没拍全';
    d.retouchMode = 'first';
    d.photos.push(worn('front').photos[0]!);
    d.approvedOriginalIds = d.photos.map((p) => p.id!);
    expect(() => buildPlan(d)).toThrow(/背面印花/);
    d.photos.push(worn('back').photos[0]!);
    d.approvedOriginalIds = d.photos.map((p) => p.id!);
    expect(buildPlan(d).retouch?.stage).toBe('preview');
  });
  it.each([
    ['正面和侧后方的印花都没拍全', '正面印花'],
    ['后背与斜后方的印花均未拍全', '背面印花'],
    ['侧前和侧后的印花都不完整', '侧前方印花'],
    ['side front and side back graphics are cut off', '侧前方印花'],
  ])('checks each missing print face in the same clause (%s)', (description, missing) => {
    const d = worn('worn');
    d.retouchMode = 'first';
    d.photos[0]!.detailState = undefined;
    d.description = description;
    d.photos.push(worn('side').photos[0]!);
    d.approvedOriginalIds = d.photos.map((p) => p.id!);
    expect(() => buildPlan(d)).toThrow(missing);
    const other = worn(missing === '正面印花' ? 'front' : missing === '背面印花' ? 'back' : 'side')
      .photos[0]!;
    if (other.garmentView === 'side') other.sideFacing = 'front';
    d.photos.push(other);
    d.approvedOriginalIds = d.photos.map((p) => p.id!);
    expect(buildPlan(d).retouch?.stage).toBe('preview');
  });
  it('requires a side-back print on the same face, not a differently labelled side or a square front', () => {
    const d = worn('worn');
    d.retouchMode = 'first';
    d.photos[0]!.detailState = undefined;
    d.description = '侧后方的印花被裁掉';
    d.photos.push({ ...worn('front').photos[0]!, key: id(), id: id() });
    expect(() => buildPlan(d)).toThrow(/侧后方/);
    d.photos[1]!.garmentView = 'side';
    d.photos[1]!.sideFacing = 'front';
    expect(() => buildPlan(d)).toThrow(/侧后方/);
    d.photos[1]!.sideFacing = 'back';
    d.approvedOriginalIds = d.photos.map((p) => p.id!);
    expect(buildPlan(d).retouch?.stage).toBe('preview');
  });
  it('uses a checked same-face original ahead of an obstructed view without reordering provider references', () => {
    const d = worn('front');
    const checked = d.photos[0]!;
    d.photos.unshift({ ...checked, key: id(), id: id(), detailState: undefined });
    d.description = '正面印花被眼镜挡住';
    d.retouchMode = 'first';
    d.approvedOriginalIds = d.photos.map((p) => p.id!);
    const proof = buildPlan(d);
    expect(garmentCoverId(garmentInputs(d))).toBe(checked.id);
    expect(garmentSlotFrame(proof.apparel, proof.slots[0], d.description)?.index).toBe(1);
    expect(proof.slots[0]!.referenceIds).toEqual(d.approvedOriginalIds);
  });
  it('does not force an unlabelled worn or auto photo into a requested frontal view', () => {
    for (const face of ['auto', 'worn'] as const) {
      const d = worn(face);
      d.apparel.selected = ['hero'];
      d.description = '只拍正面';
      expect(() => buildPlan(d)).toThrow(/正面/);
      d.photos[0]!.garmentView = 'front';
      expect(buildPlan(d).slots).toHaveLength(1);
    }
  });
  it('requires an actual side-back source even if the entire set has no facing labels', () => {
    const d = worn('side');
    d.photos[0]!.sideFacing = undefined;
    d.apparel.edits.hero = '只拍侧后方';
    expect(() => buildPlan(d)).toThrow(/侧面|侧后方/);
  });
  it('respects an explicit angle and selects a clear secondary print without dropping the source order', () => {
    const d = worn('front');
    const rear = { ...d.photos[0]!, key: id(), id: id(), garmentView: 'back' as const };
    d.photos.push({ ...rear, key: id(), id: id(), detailState: undefined }, rear);
    const plan = buildPlan(d);
    expect(garmentSlotFrame(plan.apparel, plan.slots[1])?.index).toBe(2);
    expect(plan.slots[1]!.referenceIds).toEqual(d.photos.map((p) => p.id));
    d.apparel.edits.angles = '仅拍正面';
    const front = buildPlan(d);
    expect(garmentSlotFrame(front.apparel, front.slots[1])?.index).toBe(0);
  });
  it('keeps a worn original as outfit evidence even when its side is no longer unknown', () => {
    const d = worn('side');
    d.photos.unshift({
      ...d.photos[0]!,
      key: id(),
      id: id(),
      garmentView: 'front',
      onBody: undefined,
      sideFacing: undefined,
    });
    d.apparel.selected = ['hero', 'outfit'];
    const p = buildPlan(d);
    expect(garmentSlotFrame(p.apparel, p.slots[0])?.index).toBe(0);
    expect(garmentSlotFrame(p.apparel, p.slots[1])?.index).toBe(1);
    d.description = '只拍正面';
    const q = buildPlan(d);
    expect(garmentSlotFrame(q.apparel, q.slots[1], d.description)?.index).toBe(0);
  });
  it('rejects a new v17 preview and a downgrade but permits a matching archived revision', () => {
    const form = worn('worn');
    form.photos[0]!.detailState = undefined;
    const current = completed(form);
    const goal = commercePlanSchema.parse(current);
    goal.apparel!.presentation!.version = 17;
    const proof = retouchPreview(goal, 'first');
    const old = { ...current, ...proof };
    const hash = current.slotHashes[proof.slots[0]!.id]!;
    expect(() => guardGarmentPreview(proof)).toThrow();
    expect(() => guardGarmentPreview(proof, old, hash)).not.toThrow();
    form.retouchMode = 'first';
    expect(() => guardGarmentPreview(proof, completed(form), hash)).toThrow();
  });
});

describe('v23 fastening checks and missing garment evidence', () => {
  it('distinguishes each cuff on a frontal jacket and respects the editor facts', () => {
    const d = worn('front');
    d.retouchMode = 'first';
    expect(garmentProofCheck(buildPlan(d))).toContain('卷边');
    d.apparel.fabric = '附腰带，结头在左侧';
    expect(garmentProofCheck(buildPlan(d))).not.toContain('卷边');
  });

  for (const mode of ['first', undefined] as const) {
    const form = (description: string) => {
      const d = worn('front');
      d.description = description;
      d.retouchMode = mode;
      return d;
    };
    it.each([
      '袖口、门襟都不清楚',
      '袖口，拍得不清楚',
      '前襟，模糊不清',
      '胸前字母拍糊了',
      '门襟没拍清楚',
      '袖口不太清晰',
      '拉链看不清',
      '门襟有一部分未入镜',
      '避免领口模糊但袖口拍糊了',
      '袖口没有模糊，字母却模糊不清',
      'the front placket is blurry',
      'the cuffs are out of focus',
      'cannot see the zipper',
    ])('requests evidence for an actual reported gap (' + String(mode) + ') %s', (text) => {
      expect(() => buildPlan(form(text))).toThrow(/补|遮挡/);
    });

    it.each([
      '袖口颜色不清楚叫什么',
      '避免袖口看不清楚',
      '请勿让印花不清晰',
      '没有看不清的袖口',
      '袖口清楚，背景看不清',
      '背景模糊但门襟清晰',
      '袖口不要拍糊，背景有点虚化',
      '印花是故意模糊的设计',
      '请保持背后的背景虚化',
      '门襟旁的墙面模糊',
      '袖口并不模糊',
      '腰带不遮挡门襟',
      '保留重叠门襟遮住内搭的位置',
      '袖口和门襟都有图案，不清楚这件衣服多少钱',
      'do not make the cuffs blurry',
      'do not blur the cuffs',
      'the cuffs are not blurry',
      'the print is clearly visible',
    ])(
      'avoids interpreting a constraint or unrelated blur as missing evidence (' + String(mode) + ') %s',
      (text) => {
        expect(() => buildPlan(form(text))).not.toThrow();
      },
    );
    it('requires a same-face witness for both a print and a fastener (' + String(mode) + ')', () => {
      const d = form('正面印花和纽扣都拍糊了');
      const second = { ...d.photos[0]!, id: id(), key: id() };
      d.photos.push(second);
      d.approvedOriginalIds = d.photos.map((p) => p.id!);
      expect(() => buildPlan(d)).toThrow(/补/);
      second.detailState = 'clear';
      expect(() => buildPlan(d)).toThrow(/补/);
      second.detailState = 'complete';
      second.garmentView = 'back';
      expect(() => buildPlan(d)).toThrow(/补/);
      second.garmentView = 'front';
      expect(() => buildPlan(d)).not.toThrow();
    });
  }
});

describe('v24 location and lifecycle of worn details', () => {
  it('points to the photographed wearer only for relevant and missing details', () => {
    const d = worn('front');
    d.retouchMode = 'first';
    const check = () => garmentProofCheck(buildPlan(d));
    expect(check()).toMatch(/图 1 的穿搭细节.*前襟.*两侧袖口/);
    expect(check()).toContain('袋盖与袋扣');
    const first = d.photos[0]!;
    const picker = [
      { ...first, role: 'background' as const },
      { ...first, purpose: 'excluded' as const },
      first,
    ];
    expect(garmentProofCheck(buildPlan(d), picker)).toContain('图 2 的穿搭细节');
    expect(garmentProofCheck(buildPlan(d), picker.slice(0, 2))).not.toContain('的穿搭细节');
    const old = buildPlan(d);
    old.apparel!.presentation!.version = 23;
    expect(garmentProofCheck(old)).not.toContain('的穿搭细节');
    d.photos[0]!.wornDetails = { placket: 'open', rightCuff: 'inner' };
    expect(check()).toMatch(/图 1 的穿搭细节.*画面左袖/);
    d.photos[0]!.wornDetails.leftCuff = 'outer';
    expect(check()).not.toContain('图 1 的穿搭细节');
    d.photos[0]!.wornDetails = undefined;
    d.apparel.productName = '吊带长连衣裙';
    expect(check()).toMatch(/图 1 的穿搭细节.*提起/);
    d.photos[0]!.wornDetails = { hemLifted: true };
    expect(check()).not.toContain('图 1 的穿搭细节');
    d.photos[0]!.wornDetails = undefined;
    d.apparel.productName = '高低摆连衣裙';
    expect(check()).not.toContain('图 1 的穿搭细节');
  });
  it('shows the exact facing and fastening for the proof under review', () => {
    const d = worn('front');
    d.retouchMode = 'first';
    d.photos[0]!.wornDetails = { placket: 'open', rightCuff: 'inner' };
    expect(garmentProofCheck(buildPlan(d))).toMatch(/从上到下敞开.*袖口的正反面/);
    const side = worn('side');
    side.retouchMode = 'first';
    side.photos[0]!.wornDetails = { facing: 'right' };
    expect(garmentProofCheck(buildPlan(side))).toContain('应朝画面右方');
  });
  it('only accepts nonempty observations matching an original named view and the current camera', () => {
    const p = buildPlan(worn('front')).apparel!.presentation!;
    const valid = (attributes: object, version = 24) =>
      garmentPresentationSchema.safeParse({
        ...p,
        version,
        inputs: [{ id: id(), view: 'front', onBody: true, ...attributes }],
      }).success;
    const fields = { wornDetails: { placket: 'open', leftCuff: 'inner' } };
    expect(valid(fields)).toBe(true);
    expect(valid(fields, 23)).toBe(false);
    expect(valid({}, 23)).toBe(true);
    expect(valid({ view: 'side', wornDetails: { facing: 'right', hemLifted: true } })).toBe(true);
    expect(valid({ view: 'back', wornDetails: { rightCuff: 'tucked' } })).toBe(true);
    for (const patch of [
      { ...fields, onBody: undefined },
      { ...fields, view: 'detail' },
      { ...fields, view: 'auto' },
      { ...fields, view: 'worn' },
      { ...fields, view: 'side' },
      { ...fields, view: 'back' },
      { ...fields, extract: { id: id(), box: { x: 0, y: 0, w: 0.3, h: 0.3 } } },
      { wornDetails: {} },
      { wornDetails: { hemLifted: false } },
      { wornDetails: { leftCuff: 'tucked' } },
      { wornDetails: { rightCuff: 'crop' } },
      { wornDetails: { anything: 'yes' } },
      { wornDetails: { facing: 'right' } },
      { view: 'back', wornDetails: { hemLifted: true } },
      { view: 'side', wornDetails: { leftCuff: 'inner' } },
      { view: 'back', wornDetails: { leftCuff: 'tucked' }, detailState: 'clear' },
      { view: 'back', wornDetails: { rightCuff: 'tucked' }, detailState: 'complete' },
    ])
      expect(valid(patch), JSON.stringify(patch)).toBe(false);
  });
  it('binds each choice to its own original, preserves reorder and invalidates confirmation and stale marks', () => {
    const d = worn('front');
    d.photos[0]!.wornDetails = { placket: 'open', leftCuff: 'outer' };
    expect(garmentInputs(fromTask(completed(formSchema.parse(d)), 'adjust'))).toEqual(garmentInputs(d));
    expect(garmentInputs(d)[0]?.wornDetails?.placket).toBe('open');
    d.photos.push(worn('back').photos[0]!);
    d.approvedOriginalIds = d.photos.map((p) => p.id!);
    const reorder = withSubjectUpdate(d, { ...d, photos: [...d.photos].reverse() });
    expect(reorder.photos[1]?.wornDetails).toEqual(d.photos[0]!.wornDetails);
    expect(reorder.approvedOriginalIds).toBeUndefined();
    for (const patch of [
      { purpose: 'excluded' },
      { onBody: undefined },
      { id: id() },
      { role: 'logo' },
      { garmentView: 'back' },
      { garmentView: 'detail' },
    ] as const) {
      const next = withSubjectUpdate(d, { ...d, photos: [{ ...d.photos[0]!, ...patch }, d.photos[1]!] });
      expect(next.photos[0]!.wornDetails).toBeUndefined();
      expect(next.approvedOriginalIds).toBeUndefined();
    }
    const edited = withSubjectUpdate(d, {
      ...d,
      photos: [{ ...d.photos[0]!, wornDetails: { placket: 'closed' } }, d.photos[1]!],
    });
    expect(edited.approvedOriginalIds).toBeUndefined();
    const side = worn('side');
    side.photos[0]!.wornDetails = { facing: 'right' };
    expect(
      withSubjectUpdate(side, { ...side, photos: [{ ...side.photos[0]!, sideFacing: 'front' }] }).photos[0]!
        .wornDetails,
    ).toBeUndefined();
  });
  it('does not turn an unconfirmed print or a missing part into new evidence', () => {
    for (const state of ['missing', 'partial-print'] as const) {
      const d = worn('back');
      d.retouchMode = 'first';
      d.photos[0]!.wornDetails = { leftCuff: 'tucked', rightCuff: 'tucked' };
      d.photos[0]!.detailState = state;
      expect(() => buildPlan(d)).toThrow(/补|遮挡|缺/);
    }
  });
});

describe('front panel marks', () => {
  const details = {
    buttonRow: { side: 'left' as const, count: 5 },
    chestFlaps: 'left' as const,
    waistFlaps: 'both' as const,
  };
  it('round trips the exact marks and names them at adoption', () => {
    const form = worn('front');
    form.retouchMode = 'first';
    form.photos[0]!.wornDetails = details;
    const order = completed(formSchema.parse(form));
    const proof = buildPlan(form);
    expect(fromTask(order, 'adjust').photos[0]?.wornDetails).toEqual(details);
    const note = garmentProofCheck(proof);
    expect(note).toContain('画面左襟共5颗明扣');
    expect(note).toContain('腰间袋盖在画面两侧可见');
    expect(garmentPresentationSchema.safeParse({ ...proof.apparel!.presentation, version: 29 }).success).toBe(
      false,
    );
  });
  it('refuses partial rows, stale views and impossible counts', () => {
    const form = worn('front'),
      p = buildPlan(form).apparel!.presentation!;
    const parse = (value: unknown, patch = {}) =>
      garmentPresentationSchema.safeParse({
        ...p,
        inputs: [{ ...p.inputs[0], wornDetails: value, ...patch }],
      }).success;
    expect(parse(details)).toBe(true);
    for (const buttonRow of [
      { side: 'right' },
      { count: 4 },
      { side: 'both', count: 3 },
      ...[0, 1.1, 17, '5'].map((count) => ({ side: 'left', count })),
    ])
      expect(parse({ buttonRow })).toBe(false);
    for (const patch of [{ view: 'side' }, { view: 'back' }, { view: 'detail' }, { onBody: undefined }]) {
      expect(parse(details, patch)).toBe(false);
      expect(parse({ waistFlaps: 'right' }, patch)).toBe(false);
    }
    expect(parse({ chestFlaps: 'none' })).toBe(false);
    expect(parse({ buttonRow: { side: 'right', count: 16 } })).toBe(true);
  });
});
