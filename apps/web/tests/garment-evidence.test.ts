import { describe, expect, it } from 'vitest';
import {
  GARMENT_PHOTO_VERSION,
  commercePlanSchema,
  compileCommerceSlot,
  garmentSlotFrame,
  type CommercePlan,
  type GarmentView,
} from '@zimage/domain';
import { chargeableSlots } from '@/features/commerce/workbench/billing';
import {
  formSchema,
  fromTask,
  refPhoto,
  withSubjectUpdate,
  type Form,
} from '@/features/commerce/workbench/draft';
import { buildPlan } from '@/features/commerce/workbench/plans';
import { completed, draft, id } from './workbench-fixtures';

function sample(name: string, view: GarmentView = 'worn') {
  const d = draft('apparel-catalog', 1);
  d.apparel.productName = name;
  d.description = '';
  d.photos[0]!.garmentView = view;
  return d;
}
function prompts(p: CommercePlan) {
  return p.slots.map((s) => compileCommerceSlot(p.brief, s, p.templateId, p.slots, p.apparel));
}
const shots = (d: Form) => prompts(buildPlan(d));
// Compare pre-19 camera changes against the last release before explicit
// panel checks and head/hem margins changed the whole-garment prompts.
function beforeMargins(plan: CommercePlan) {
  const reference = structuredClone(plan);
  reference.apparel!.presentation!.version = 18;
  return prompts(reference);
}
const box = { x: 0.24, y: 0.25, w: 0.19, h: 0.48 };
function withCrop() {
  const d = sample('米色针织开衫');
  d.photos.push({
    ...refPhoto(id(), 'product'),
    garmentView: 'detail',
    extract: { id: d.photos[0]!.id!, box },
  });
  return d;
}
describe('evidence for new garment shots', () => {
  it('does not confuse a worn open knit, a closed jacket and a button placket', () => {
    const knit = sample('米色镂空针织开衫');
    const p = buildPlan(knit),
      [cover, turn, detail, look] = prompts(p);
    expect(p.apparel?.presentation?.version).toBe(GARMENT_PHOTO_VERSION);
    const archived = structuredClone(p);
    archived.apparel!.presentation!.version = 17;
    expect(prompts(archived)).toEqual(beforeMargins(p));
    expect(look).toContain('上下各留');
    expect(cover).toContain('垂直俯拍');
    for (const shot of [cover, turn]) {
      expect(shot).toContain('组内');
      expect(shot).toContain('内搭');
      expect(shot).toContain('透空');
    }
    expect(turn).toContain('近侧');
    expect(detail).not.toContain('垂直俯拍');
    expect(look).toContain('成年模特');
    expect(look).not.toContain('仅剩衣物');
    const [front] = shots(sample('落肩立领皮夹克', 'front'));
    expect(front).toContain('隐形人台');
    expect(front).toContain('拉链');
    expect(front).not.toMatch(/透空|组内/);
    const belt = shots(sample('系带风衣', 'front'))[1];
    expect(belt).toContain('带尾');
    expect(belt).not.toContain('裙片');
  });
  it('settles a dress at rest, without sealing a documented slit or laying out every long coat', () => {
    const d = sample('吊带露肩连衣裙');
    const [front, turn, , model] = shots(d);
    expect(front).toContain('垂直俯拍');
    expect(front).toContain('静止');
    expect(turn).toMatch(/衣架.*横杆|横杆.*衣架/);
    expect(turn).toContain('肩带');
    expect(turn).not.toMatch(/人台|30°/);
    expect(model).toContain('成年模特');
    expect(model).not.toContain('静止');
    d.description = '保留原有开衩，不要道具';
    expect(shots(d)[1]).not.toMatch(/横杆|挂钩|挂拍/);
    expect(garmentSlotFrame(buildPlan(d).apparel, buildPlan(d).slots[1], d.description)?.support).not.toBe(
      'hanger',
    );
    expect(shots(d)[1]).toContain('真实开衩');
    d.description = '保持原图角度';
    expect(shots(d)[1]).not.toContain('横杆');
    d.description = '';
    d.apparel.heroStyle = 'volume';
    expect(shots(d)[0]).toContain('隐形人台');
    expect(shots(sample('吊带裙', 'side'))[1]).not.toContain('偏转');
  });
  it('protects the original edge while removing the pose, only for trousers', () => {
    const d = sample('浅色牛仔裤', 'back');
    d.description = '保留可见卷边、原长与洗水';
    const [front, angle] = shots(d);
    for (const shot of [front, angle]) {
      expect(shot).toContain('翻折');
      expect(shot).toContain('折线');
      expect(shot).not.toMatch(/薄薄的厚度|假设浅色/);
    }
    expect(angle).toContain('斜俯拍');
    expect(angle).toContain('后袋');
    d.description = '不要卷裤脚，原款无卷边';
    expect(shots(d)[1]).not.toContain('保留翻起');
    expect(shots(sample('浅色牛仔半裙', 'back'))[1]).not.toMatch(/裤口|翻折层|裤管/);
  });
  it('respects locked cutouts, a protected face, multiple pieces and explicit support', () => {
    const d = sample('米色开衫');
    d.apparel.selected = ['hero'];
    d.description = '仅换背景';
    expect(shots(d)[0]).not.toMatch(/组内|静止|挂钩|内搭|透空/);
    d.description = '禁止平铺';
    expect(shots(d)[0]).not.toContain('垂直俯拍');
    d.description = '主拍背面';
    expect(() => shots(d)).toThrow(/背面/);
    d.description = '';
    d.apparel.productName = '开衫两件套';
    expect(shots(d)[0]).not.toMatch(/独立内搭|取下内搭/);
  });
});
describe('optional true detail references', () => {
  it('preserves input order and the original through a reorder, adjustment and logo', () => {
    const d = withCrop();
    d.photos.reverse();
    d.photos.unshift(refPhoto(id(), 'logo'));
    d.apparel.fabricFocus = d.photos[1]!.extract;
    const p = buildPlan(formSchema.parse(d)),
      [cover, , macro] = prompts(p);
    const f = p.apparel!.presentation!;
    expect(f.inputs[0]!.extract).toEqual({ id: d.photos[2]!.id, box });
    expect(cover).toContain('以第2张');
    expect(cover).toContain('第1张是第2张');
    expect(cover).toContain('第3张仅为透明');
    expect(macro).toContain('实拍裁片');
    expect(macro).toContain('选区外');
    expect(garmentSlotFrame(p.apparel, p.slots[2])?.index).toBe(1);
    const task = completed(d),
      edit = fromTask(task, 'adjust');
    expect(edit.photos.find((p) => p.garmentView === 'detail')?.extract?.id).toBe(d.photos[2]!.id);
    expect(chargeableSlots(edit, buildPlan(edit))).toEqual([]);
    expect(fromTask(task, 'reuse').photos.every((p) => !p.extract)).toBe(true);
  });
  it('does not mistake an unrelated crop for the framed region or promote details to a whole garment', () => {
    const d = withCrop();
    d.apparel.fabricFocus = { id: d.photos[0]!.id!, box: { ...box, x: 0.75 } };
    const p = buildPlan(d);
    expect(prompts(p)[2]).not.toContain('以这张实拍裁片');
    expect(prompts(p)[2]).toContain('选区外');
    d.apparel.edits.fabric = '聚焦画面左侧';
    expect(() => buildPlan(d)).toThrow(/选区/);
  });
  it('rejects orphan, cyclic, duplicate, old-format and mislabeled references at the plan boundary', () => {
    const invalid = (
      mutate: (p: NonNullable<NonNullable<CommercePlan['apparel']>['presentation']>) => void,
    ) => {
      const p = buildPlan(withCrop());
      mutate(p.apparel!.presentation!);
      expect(commercePlanSchema.safeParse(p).success).toBe(false);
    };
    invalid((f) => (f.inputs[1]!.extract!.id = id()));
    invalid((f) => (f.inputs[1]!.extract!.id = f.inputs[1]!.id));
    invalid((f) => (f.inputs[1]!.view = 'back'));
    invalid((f) => (f.inputs[0]!.view = 'detail'));
    invalid((f) => (f.version = 7));
    invalid((f) => (f.inputs[1]!.extract!.box.x = 0.99));
    const d = withCrop();
    d.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'detail', extract: d.photos[1]!.extract });
    expect(() => buildPlan(d)).toThrow(/重复/);
  });
  it('keeps a crop through sorting and removes it and dependent focus together with a replaced source', () => {
    const d = withCrop();
    d.apparel.fabricFocus = { id: d.photos[1]!.id!, box };
    const sorted = withSubjectUpdate(d, { ...d, photos: [...d.photos].reverse() });
    expect(sorted.photos).toHaveLength(2);
    const updated = withSubjectUpdate(sorted, {
      ...sorted,
      photos: [sorted.photos[0]!, refPhoto(id(), 'product')],
    });
    expect(updated.photos).toHaveLength(1);
    expect(updated.apparel.fabricFocus).toBeUndefined();
  });
  it('changes the compiler price even for a retained background-only prompt', () => {
    const d = sample('衬衣', 'front');
    d.apparel.selected = ['hero'];
    d.description = '仅换背景';
    const old = completed(d);
    old.apparel!.presentation!.version = 7;
    const next = fromTask(old, 'adjust');
    next.apparel.latestCamera = true;
    const p = buildPlan(next);
    expect(prompts(p)).toEqual(prompts(old));
    expect(chargeableSlots(next, p)).toEqual([old.slots[0]!.id]);
  });
  it('retains paid v7 plans and computes the actual price change only when opted in', () => {
    const d = sample('针织开衫');
    const v7 = completed(d);
    v7.apparel!.presentation!.version = 7;
    const again = fromTask(v7, 'adjust'),
      p = buildPlan(again);
    expect(p.apparel!.presentation!.version).toBe(7);
    expect(prompts(p)[0]).not.toContain('组内');
    expect(chargeableSlots(again, p)).toEqual([]);
    again.apparel.latestCamera = true;
    expect(buildPlan(again).apparel!.presentation!.version).toBe(GARMENT_PHOTO_VERSION);
    expect(chargeableSlots(again, buildPlan(again))).toContain(v7.slots[0]!.id);
    again.apparel.latestCamera = false;
    expect(chargeableSlots(again, buildPlan(again))).toEqual([]);
  });
});

describe('projection and resting shape, camera 9', () => {
  it('separates a moving skirt from a verified cut before quoting and preserves v8', () => {
    const d = sample('露肩吊带长连衣裙');
    const p = buildPlan(d);
    const [cover, angle, macro, look] = prompts(p);
    expect(cover).toMatch(/纵褶.*自然重叠/);
    expect(angle).toContain('离地');
    expect(angle).toContain('留白');
    expect(garmentSlotFrame(p.apparel, p.slots[0])?.caution).toMatch(/开衩.*静止/);
    for (const other of [macro, look]) expect(other).not.toContain('自然重叠');
    p.apparel!.presentation!.version = 8;
    expect(prompts(p)[0]).not.toContain('自然重叠');
    expect(prompts(p)[1]).toContain('静止的空裙');
    expect(garmentSlotFrame(p.apparel, p.slots[0])?.caution).toBeUndefined();
    const task = completed(d);
    task.apparel!.presentation!.version = 8;
    const edit = fromTask(task, 'adjust');
    expect(chargeableSlots(edit, buildPlan(edit))).toEqual([]);
  });
  it('keeps a real slit or train, a locked view and deliberate action independent from the still image', () => {
    const d = sample('高开衩不对称拖尾礼服裙');
    d.description = '按实物展示高开衩和不等长拖尾';
    expect(shots(d)[0]).toContain('真实开衩');
    expect(shots(d)[0]).not.toMatch(/自然重叠|同一高度/);
    d.apparel.productName = '吊带连衣裙';
    d.description = '保留裙摆的风吹动感';
    for (const s of shots(d).slice(0, 2)) {
      expect(s).not.toMatch(/静止|放回|不受风|去掉站姿|风吹造成的瞬时变形/);
      expect(s).toContain('动态');
    }
    d.description = '不要风吹效果，裙摆自然下垂';
    expect(shots(d)[0]).toContain('自然重叠');
    d.apparel.edits.angles = '保留原图构图';
    expect(shots(d)[1]).not.toMatch(/自然重叠|纵褶|偏转/);
    d.apparel.edits.angles = '侧拍';
    expect(() => shots(d)).toThrow(/侧面/);
    d.apparel.edits.angles = '从斜前方偏向一侧拍到衣片的厚度';
    expect(shots(d)[1]).toContain('偏转');
  });
  it('keeps a profile, a known rear or a named face even when a supporting detail has a different side', () => {
    const d = sample('白色衬衫', 'back');
    d.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'front' });
    d.photos.push({
      ...refPhoto(id(), 'product'),
      garmentView: 'detail',
      extract: { id: d.photos[0]!.id!, box },
    });
    d.apparel.edits.fabric = '只拍正面';
    const p = buildPlan(d);
    expect(prompts(p)[2]).toContain('以第2张');
    expect(prompts(p)[2]).not.toContain('第3张是第1张的实拍裁片');
    d.apparel.edits.angles = '不要背面';
    expect(shots(d)[1]).not.toContain('第3张是第1张的实拍裁片');
    d.apparel.edits.angles = '展示背面';
    expect(shots(d)[1]).toContain('第3张是第1张的实拍裁片');
    d.apparel.fabricFocus = { id: d.photos[2]!.id!, box };
    expect(() => shots(d)).toThrow(/微距选区/);
  });
  it('distinguishes an oblique supported view from a duplicate even with an explicit support', () => {
    const d = sample('镂空开衫', 'front');
    d.description = '用挂拍展示';
    expect(shots(d)[0]).not.toContain('偏转');
    expect(shots(d)[1]).toMatch(/挂钩.*偏转/);
    d.description = '平铺';
    expect(shots(d)[1]).toContain('斜俯拍');
    expect(shots(d)[1]).not.toContain('垂直俯拍');
    d.description = '平铺，垂直俯拍';
    expect(shots(d)[1]).not.toContain('斜俯拍');
    d.description = '平铺，禁止侧拍';
    expect(shots(d)[1]).not.toContain('斜俯拍');
    d.description = '隐形人台';
    expect(shots(d)[1]).toContain('近侧');
    d.photos[0]!.garmentView = 'side';
    expect(shots(d)[1]).not.toMatch(/偏转|约30°/);
  });
  it('separates conditional garment cues, a non-dress, an obscured jacket and a rear flat lay', () => {
    const d = sample('dress pants', 'back');
    const p = buildPlan(d);
    expect(garmentSlotFrame(p.apparel, p.slots[0])?.kind).toBe('bottom');
    expect(prompts(p)[1]).toContain('共面');
    expect(prompts(p)[1]).not.toContain('静止的空裙');
    d.apparel.productName = '牛仔短裙';
    expect(shots(d)[1]).not.toMatch(/裤口|后袋与育克线共面/);
    d.apparel.productName = '立领皮夹克';
    expect(shots(d)[1]).toContain('袖口');
    expect(shots(d)[1]).toContain('暗扣');
    d.apparel.productName = '衬衫裙';
    d.photos[0]!.garmentView = 'auto';
    expect(shots(d)[0]).toContain('自然重叠');
    d.apparel.productName = '';
    d.apparel.garment = 'dress';
    d.photos[0]!.garmentView = 'worn';
    expect(shots(d)[0]).toContain('若为裙装');
    d.apparel.garment = 'set';
    expect(shots(d)[0]).not.toMatch(/自然重叠|若为裙装/);
  });
});

describe('visible evidence in a layered photo', () => {
  it('protects the open neck and printed front, leaving a sewn panel, a set and a requested inner layer alone', () => {
    const d = sample('印花开衫');
    const p = buildPlan(d);
    expect(prompts(p)[1]).toContain('领口内的空隙');
    expect(prompts(p)[0]).toContain('不左右复制印花');
    expect(prompts(p)[3]).not.toContain('领口内的空隙');
    expect(garmentSlotFrame(p.apparel, p.slots[0])?.caution).toContain('内搭');
    d.description = '保留内搭和蕾丝背心';
    expect(shots(d)[0]).not.toContain('领口内的空隙');
    d.description = '';
    for (const sku of ['假两件开衫', '开衫两件套', '一体式开衫', '连帽夹克']) {
      d.apparel.productName = sku;
      expect(shots(d)[0]).not.toContain('领口内的空隙');
    }
    d.apparel.productName = '开衫';
    d.photos[0]!.garmentView = 'back';
    expect(shots(d)[0]).not.toContain('领口内的空隙');
    d.photos[0]!.garmentView = 'worn';
    d.apparel.selected = ['hero'];
    d.description = '只抠图';
    expect(shots(d)[0]).not.toContain('领口内的空隙');
    d.description = '';
    const old = buildPlan(d);
    old.apparel!.presentation!.version = 8;
    expect(prompts(old)[0]).not.toContain('领口内的空隙');
  });
  it('does not select a back crop as a requested front when the only full alternative is auto or worn', () => {
    const d = withCrop();
    d.photos[0]!.garmentView = 'back';
    d.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'worn' });
    const old = buildPlan(d);
    old.apparel!.presentation!.version = 17;
    old.slots[2]!.instruction = '只拍正面';
    expect(prompts(old)[2]).toContain('以第3张');
    d.apparel.edits.fabric = '只拍正面';
    expect(() => buildPlan(d)).toThrow(/标明正面/);
    d.photos[2]!.garmentView = 'front';
    expect(shots(d)[2]).toContain('以第3张');
    d.photos[2]!.garmentView = 'worn';
    d.apparel.edits.fabric = '只拍背面';
    expect(shots(d)[2]).toContain('以第2张');
    d.apparel.edits.fabric = '禁止背面';
    expect(shots(d)[2]).toContain('以第3张');
    expect(shots(d)[2]).not.toContain('第2张是第1张的实拍裁片');
  });
  it('does not narrow an ordinary skirt or guess a support for a strapless dress', () => {
    const short = sample('牛仔半身裙', 'front');
    expect(shots(short)[0]).not.toMatch(/纵褶|放回|飞起/);
    const strapless = sample('抹胸连衣裙');
    expect(shots(strapless)[1]).not.toContain('挂钩');
    strapless.apparel.edits.angles = '挂拍';
    expect(shots(strapless)[1]).toContain('软夹');
    const coat = sample('长款风衣');
    expect(shots(coat)[0]).not.toMatch(/裙片|动态|开口也只露/);
  });
});

describe('framing and asymmetric surface cues', () => {
  it('uses the actual field of view instead of asking for a collar or both pockets in a tight detail', () => {
    const d = sample('浅色双口袋衬衫', 'front');
    d.apparel.fabricFocus = { id: d.photos[0]!.id!, box: { x: 0.23, y: 0.26, w: 0.24, h: 0.28 } };
    d.apparel.edits.fabric = '聚焦画面左侧的胸袋袋盖和相邻面料';
    d.description = '米色长袖衬衫，保留翻领、双胸袋、袋盖纽扣、弧形下摆和织物纹理。';
    const p = buildPlan(d);
    const [hero, angle, macro] = prompts(p);
    expect(macro).toContain('横向放大约4.2倍');
    expect(macro).toContain('单个胸袋');
    expect(macro).toContain('仅限定商品身份');
    expect(macro).not.toMatch(/若原图中央门襟|让纹理占画面约三分之二/);
    expect(hero).not.toContain('横向放大');
    expect(angle).not.toContain('单个胸袋');
    d.apparel.edits.fabric = '不要拍袋盖，拍左侧花纹';
    expect(shots(d)[2]).not.toContain('单个胸袋');
    d.apparel.fabricFocus.box = { x: 0.44, y: 0.26, w: 0.06, h: 0.28 };
    expect(shots(d)[2]).toContain('只取原画面左侧');
    d.apparel.edits.fabric = '画面右侧的胸袋';
    expect(() => buildPlan(d)).toThrow(/左右方向/);
    d.apparel.edits.fabric = '两个口袋之间的开合';
    expect(shots(d)[2]).not.toContain('单个胸袋');
    p.apparel!.presentation!.version = 8;
    expect(prompts(p)[2]).toContain('若原图中央门襟');
  });
  it('keeps an asymmetric sleeve on its confirmed side and separates the hems of trousers in profile', () => {
    const s = sample('灰色卫衣', 'auto');
    expect(shots(s)[1]).toContain('条带所在侧');
    expect(shots(s)[0]).toContain('独立核对两袖');
    s.apparel.selected = ['hero'];
    s.description = '只换背景';
    expect(shots(s)[0]).not.toContain('独立核对两袖');
    const pants = sample('白色直筒长裤', 'side');
    expect(shots(pants)[1]).toContain('两处独立接缝');
    pants.apparel.productName = '半身裙';
    expect(shots(pants)[1]).not.toContain('两处独立接缝');
  });
});

describe('obscured sleeves and tight framing', () => {
  it('turns only an unverified outer sleeve away on an upright cover, never a confirmed pair', () => {
    for (const view of ['worn', 'auto'] as const) {
      const d = sample('浅灰卫衣', view);
      const p = buildPlan(d);
      const [hero, ...others] = prompts(p);
      expect(hero).toContain('只露可见的内袖面');
      expect(hero).toContain('两侧装饰都确有依据时照实保留');
      for (const other of others) expect(other).not.toContain('只露可见的内袖面');
      p.apparel!.presentation!.version = 9;
      expect(prompts(p)[0]).not.toContain('只露可见的内袖面');
      d.apparel.heroStyle = 'flat';
      expect(shots(d)[0]).not.toContain('只露可见的内袖面');
      d.apparel.heroStyle = 'hanger';
      expect(shots(d)[0]).not.toContain('只露可见的内袖面');
    }
    expect(shots(sample('不对称长袖卫衣'))[0]).toContain('只露可见的内袖面');
    const front = sample('运动上衣', 'front');
    expect(shots(front)[0]).not.toContain('只露可见的内袖面');
    for (const name of ['无袖背心', '针织马甲', 'sleeveless shirt', '吊带背心']) {
      expect(shots(sample(name))[0]).not.toContain('只露可见的内袖面');
    }
    for (const note of [
      '按实物平展双袖',
      '左右袖口均有条带',
      '不要旋转袖子',
      '袖子不要转动',
      '保留袖口原来的姿态',
      'do not turn the sleeve',
      '保持原机位',
      '只换背景',
      'show both sleeves',
    ]) {
      const d = sample('针织上衣', 'auto');
      d.apparel.selected = ['hero'];
      d.description = note;
      expect(shots(d)[0]).not.toContain('只露可见的内袖面');
    }
  });
  it('guides a tight pocket shot without removing requested features or replacing a linked crop', () => {
    const d = sample('带胸袋的衬衫', 'front');
    const focus = { id: d.photos[0]!.id!, box: { x: 0.23, y: 0.26, w: 0.24, h: 0.28 } };
    d.apparel.fabricFocus = focus;
    d.apparel.edits.fabric = '聚焦画面左侧的胸袋袋盖、实拍扣件和相邻织物';
    const p = buildPlan(d);
    expect(prompts(p)[2]).toContain('袋盖两端');
    p.apparel!.presentation!.version = 9;
    expect(prompts(p)[2]).not.toContain('袋盖两端');
    for (const text of [
      '画面左侧胸袋连同门襟',
      '胸袋与领口之间',
      '右侧的织纹',
      '不要拍胸袋',
      '两个胸袋',
      '胸袋旁的刺绣，不要袋盖',
    ]) {
      d.apparel.edits.fabric = text;
      expect(shots(d)[2]).not.toContain('袋盖两端');
    }
    d.apparel.edits.fabric = '画面左侧胸袋袋盖';
    d.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'detail', extract: focus });
    expect(shots(d)[2]).toContain('以这张实拍裁片限定取景');
    expect(shots(d)[2]).not.toContain('袋盖两端');
  });
  it('replays paid v9 edits without moving the camera, even when there is now a better default', () => {
    const d = sample('灰色卫衣', 'auto');
    const t = completed(d);
    t.apparel!.presentation!.version = 9;
    const old = fromTask(t, 'adjust');
    expect(prompts(buildPlan(old))).toEqual(prompts(t));
    expect(chargeableSlots(old, buildPlan(old))).toEqual([]);
    old.apparel.latestCamera = true;
    expect(prompts(buildPlan(old))[0]).toContain('只露可见的内袖面');
    expect(chargeableSlots(old, buildPlan(old))).toEqual(t.slots.map((s) => s.id));
  });
});

describe('using the right field of view for each garment photograph', () => {
  it('separates a marked close-up from the full-garment checklist, including when the name is ambiguous', () => {
    const d = sample('米白色短袖针织衫');
    d.apparel.fabricFocus = { id: d.photos[0]!.id!, box: { x: 0.4, y: 0.38, w: 0.26, h: 0.31 } };
    const p = buildPlan(d);
    const [cover, , macro] = prompts(p);
    expect(macro).toContain('选区中心在原片横向53%、纵向53.5%');
    expect(macro).toContain('竖向放大约3.2倍');
    expect(macro).toContain('上下端点');
    expect(macro).not.toMatch(/逐一对照可见裁片|干净中性背景|版型比例|纽扣数量|穿着姿态/);
    expect(cover).toContain('版型比例');
    d.apparel.edits.fabric = '拍袖口和接缝，黑色背景，保留边缘';
    expect(shots(d)[2]).toContain('拍袖口和接缝，黑色背景');
    expect(shots(d)[2]).not.toMatch(/上下端点|填满四边/);
  });

  it('sends only the exact attached crop to a macro, followed by the optional logo', () => {
    const d = withCrop();
    d.photos[0]!.garmentView = 'back';
    const target = d.photos[1]!.extract!;
    d.photos.unshift({
      ...refPhoto(id(), 'product'),
      garmentView: 'detail',
      extract: { ...target, box: { ...box, y: 0 } },
    });
    d.photos.push(refPhoto(id(), 'logo'));
    d.apparel.fabricFocus = target;
    const p = buildPlan(d),
      [cover, , macro] = prompts(p);
    expect(macro).toMatch(/^.*以第1张实拍裁片/);
    expect(macro).toContain('背面');
    expect(macro).toContain('第2张仅为透明');
    expect(macro).not.toMatch(/第[34]张|相对原片横向放大|多图是同款|不增加件数|只核实原件/);
    expect(cover).toContain('以第2张');
    expect(cover).toContain('第1张是第2张');
    const ids = d.photos.map((ph) => ph.id!);
    expect(p.brief.productReferenceIds).toEqual(ids.slice(0, 3));
    expect(p.slots.map((s) => s.referenceIds)).toEqual([ids, ids, ids.slice(2), ids]);
    expect(commercePlanSchema.safeParse(p).success).toBe(true);
    for (const wrong of [ids, [ids[0]!, ids[3]!], [ids[2]!], [id(), ids[3]!], ids.slice(2).reverse()]) {
      const forged = structuredClone(p);
      forged.slots[2]!.referenceIds = wrong;
      expect(commercePlanSchema.safeParse(forged).success).toBe(false);
    }
    const older = structuredClone(p);
    older.apparel!.presentation!.version = 15;
    expect(commercePlanSchema.safeParse(older).success).toBe(false);
    older.slots[2]!.referenceIds = ids;
    expect(commercePlanSchema.safeParse(older).success).toBe(true);
    expect(prompts(older)[2]).toContain('以第3张实拍裁片');
    expect(prompts(older)[2]).toContain('第2张只核实原件');
    expect(prompts(older)[2]).toContain('第4张仅为透明');
    expect(prompts(older)[0]).toBe(cover);
    d.apparel.fabricFocus = { id: d.photos[2]!.id!, box };
    expect(buildPlan(d).slots[2]!.referenceIds).toEqual(ids);
    const subregion = shots(d)[2]!;
    expect(subregion).toContain('第3张实拍校正旋转后');
    expect(subregion).not.toContain('以第3张实拍裁片');
    d.apparel.edits.fabric = '禁止背面';
    expect(() => buildPlan(d)).toThrow(/选区|背面/);
  });

  it('keeps the full brief at ten photos and restricts only the selected shot, even when reordered', () => {
    const d = withCrop();
    d.apparel.order = ['fabric', 'hero', 'outfit', 'angles', 'size'];
    for (let i = 2; i < 10; i++) d.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'front' });
    const parent = d.photos[0]!.id!;
    d.apparel.fabricFocus = { id: parent, box: { ...box, x: box.x + 1e-10 } };
    const task = completed(d);
    expect(task.brief.productReferenceIds).toHaveLength(10);
    expect(task.slots[0]!.referenceIds).toEqual([d.photos[1]!.id]);
    expect(task.slots[1]!.referenceIds).toEqual(task.brief.productReferenceIds);
    const forged = buildPlan(d);
    expect(commercePlanSchema.safeParse(forged).success).toBe(true);
    forged.slots[1]!.referenceIds = [d.photos[1]!.id!];
    expect(commercePlanSchema.safeParse(forged).success).toBe(false);
    const same = fromTask(task, 'adjust');
    expect(chargeableSlots(same, buildPlan(same))).toEqual([]);
    for (const mark of [
      undefined,
      { id: parent, box: { ...box, y: box.y + 0.01 } },
      { id: d.photos[2]!.id!, box },
    ]) {
      same.apparel.fabricFocus = mark;
      const moved = buildPlan(same);
      expect(moved.slots[0]!.referenceIds).toEqual(task.brief.productReferenceIds);
      expect(chargeableSlots(same, moved)).toEqual([task.slots[0]!.id]);
    }
    const old = structuredClone(task);
    old.apparel!.presentation!.version = 15;
    old.slots[0]!.referenceIds = [...task.brief.productReferenceIds];
    const replay = fromTask(old, 'adjust');
    expect(buildPlan(replay).slots[0]!.referenceIds).toEqual(old.slots[0]!.referenceIds);
    expect(chargeableSlots(replay, buildPlan(replay))).toEqual([]);
    replay.apparel.latestCamera = true;
    expect(buildPlan(replay).slots[0]!.referenceIds).toEqual([d.photos[1]!.id]);
    expect(chargeableSlots(replay, buildPlan(replay))).toEqual(task.slots.map((s) => s.id));
  });

  it('keeps the visible seam and occlusion when presenting a profile, a tied coat and a hanging skirt', () => {
    const side = sample('直筒牛仔裤', 'side');
    expect(shots(side)[1]).toContain('侧缝两边');
    expect(shots(sample('牛仔半裙', 'side'))[1]).not.toContain('侧缝两边');
    expect(shots(sample('直筒裤', 'front'))[1]).not.toContain('侧缝两边');
    const belt = sample('系带短外套');
    expect(shots(belt)[1]).toContain('带尾相对下摆');
    expect(shots(belt)[2]).not.toContain('带尾相对下摆');
    expect(shots(sample('连衣裙'))[1]).toContain('对应层的透光');
    expect(shots(sample('网纱拖尾长裙'))[0]).not.toContain('对应层的透光');
    const coat = sample('格纹外套');
    coat.description = '去掉围巾和包';
    expect(shots(coat)[3]).toContain('原片被围巾遮住');
    expect(shots(coat)[2]).not.toContain('原片被围巾遮住');
    coat.description = '保留围巾';
    expect(shots(coat)[3]).not.toContain('原片被围巾遮住');
  });

  it('retains a paid matching macro when adding a different swatch for the whole garment', () => {
    const form = withCrop();
    form.apparel.fabricFocus = form.photos[1]!.extract;
    form.apparel.selected = ['hero', 'fabric', 'outfit'];
    const old = completed(form);
    const edit = fromTask(old, 'adjust');
    edit.photos.push({
      ...refPhoto(id(), 'product'),
      garmentView: 'detail',
      extract: { id: edit.photos[0]!.id!, box: { ...box, x: 0.58 } },
    });
    const plan = buildPlan(edit);
    expect(plan.slots[1]).toEqual(old.slots[1]);
    expect(prompts(plan)[1]).toEqual(prompts(old)[1]);
    expect(chargeableSlots(edit, plan)).toEqual([old.slots[0]!.id, old.slots[2]!.id]);
    expect(plan.slots[0]!.referenceIds).toEqual(edit.photos.map((p) => p.id));
    expect(plan.slots[2]!.referenceIds).toEqual(edit.photos.map((p) => p.id));
    edit.apparel.fabricFocus = edit.photos[2]!.extract;
    expect(chargeableSlots(edit, buildPlan(edit))).toEqual(old.slots.map((s) => s.id));
  });
  it('does not change the v10 quote on replay, or change an unrelated module when moving a mark', () => {
    const d = withCrop();
    d.apparel.fabricFocus = d.photos[1]!.extract;
    const task = completed(d);
    expect(task.apparel!.presentation!.version).toBe(GARMENT_PHOTO_VERSION);
    const move = fromTask(task, 'adjust');
    move.apparel.fabricFocus = { id: d.photos[0]!.id!, box: { ...box, x: 0.32 } };
    expect(chargeableSlots(move, buildPlan(move))).toEqual([task.slots[2]!.id]);
    task.apparel!.presentation!.version = 10;
    task.slots[2]!.referenceIds = [...task.brief.productReferenceIds];
    const before = fromTask(task, 'adjust');
    expect(prompts(buildPlan(before))).toEqual(prompts(task));
    expect(prompts(task)[2]).toContain('逐一对照可见裁片');
    expect(chargeableSlots(before, buildPlan(before))).toEqual([]);
    before.apparel.latestCamera = true;
    const switched = buildPlan(before);
    expect(switched.apparel!.presentation!.version).toBe(GARMENT_PHOTO_VERSION);
    expect(chargeableSlots(before, switched)).toEqual(task.slots.map((s) => s.id));
    before.apparel.latestCamera = false;
    expect(prompts(buildPlan(before))).toEqual(prompts(task));
  });
});

describe('visible side and local boundaries', () => {
  it('keeps a profile tied to its own input on reorder, replays the other view and never promotes it to a full back', () => {
    const d = sample('直筒长裤', 'side');
    d.photos[0]!.sideFacing = 'back';
    d.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'side', sideFacing: 'front' });
    const p = buildPlan(d);
    expect(p.apparel!.presentation!.inputs.map((v) => v.sideFacing)).toEqual(['back', 'front']);
    const [cover, angle] = prompts(p);
    expect(cover).toContain('依据实拍侧后方');
    expect(cover).not.toContain('依据实拍侧前方');
    expect(angle).toContain('依据实拍侧前方');
    expect(angle).toContain('以第2张');
    const old = completed(d),
      next = fromTask(old, 'adjust');
    expect(overlay(next)).toEqual(['back', 'front']);
    expect(chargeableSlots(next, buildPlan(next))).toEqual([]);
    next.photos.reverse();
    expect(shots(next)[0]).toContain('依据实拍侧前方');
    next.apparel.edits.angles = '主拍背面';
    expect(() => buildPlan(next)).toThrow(/背面/);
    expect(fromTask(old, 'reuse').photos.every((q) => !q.sideFacing)).toBe(true);
    function overlay(f: Form) {
      return formSchema.parse(f).photos.map((q) => q.sideFacing);
    }
  });
  it('uses an expressly requested profile across multiple sources and refuses an opposite-only reference', () => {
    const d = sample('棕色短外套', 'side');
    d.photos[0]!.sideFacing = 'back';
    d.apparel.edits.angles = '只拍侧前方';
    expect(() => buildPlan(d)).toThrow(/侧前方/);
    d.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'side', sideFacing: 'front' });
    expect(shots(d)[1]).toContain('以第2张');
    d.apparel.edits.angles = '主拍侧后方';
    expect(shots(d)[1]).toContain('以第1张');
    d.apparel.edits.angles = '不要侧后方';
    expect(shots(d)[1]).toContain('以第2张');
    d.apparel.edits.fabric = '主拍侧前方';
    d.apparel.fabricFocus = { id: d.photos[0]!.id!, box };
    expect(() => buildPlan(d)).toThrow(/选区/);
  });
  it('validates profile labels at the API and falls back to an available view for an excluded angle', () => {
    const d = sample('夹克', 'side');
    d.photos[0]!.sideFacing = 'back';
    const p = buildPlan(d);
    p.apparel!.presentation!.inputs[0]!.view = 'front';
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
    const legacy = buildPlan(d);
    legacy.apparel!.presentation!.version = 11;
    expect(commercePlanSchema.safeParse(legacy).success).toBe(false);
    d.apparel.edits.hero = '不要背面';
    expect(() => buildPlan(d)).toThrow(/侧后方|侧面/);
    d.photos.push({ ...refPhoto(id(), 'product'), garmentView: 'side', sideFacing: 'front' });
    expect(shots(d)[0]).toContain('依据实拍侧前方');
    d.apparel.fabricFocus = { id: d.photos[0]!.id!, box };
    d.apparel.edits.fabric = '禁止背面';
    expect(() => buildPlan(d)).toThrow(/选区/);
    d.apparel.edits.fabric = '';
    expect(shots(d)[2]).toContain('依据实拍侧后方');
  });
  it('handles the direction of a side detail through its parent and respects locked shots', () => {
    const d = withCrop();
    d.photos[0]!.garmentView = 'side';
    d.photos[0]!.sideFacing = 'front';
    d.apparel.edits.fabric = '只拍侧面';
    expect(shots(d)[2]).toContain('依据实拍侧前方');
    d.apparel.edits.angles = '保持原视角';
    expect(shots(d)[1]).not.toContain('裤管从膝下');
    d.apparel.edits.fabric = '不要正面';
    expect(() => buildPlan(d)).toThrow(/侧前方|侧面|排除/);
  });
  it('derives the four edges from the requested pocket, not a fixed product or the other garment modules', () => {
    const d = sample('工装上衣', 'front');
    d.apparel.fabricFocus = { id: d.photos[0]!.id!, box: { x: 0.59, y: 0.33, w: 0.2, h: 0.29 } };
    d.apparel.edits.fabric = '画面右侧胸袋袋盖';
    expect(shots(d)[2]).toContain('左边停在');
    expect(shots(d)[2]).not.toMatch(/只收一颗|右边停在/);
    expect(shots(d)[0]).not.toContain('左边停在');
    d.apparel.fabricFocus.box.x = 0.13;
    d.apparel.edits.fabric = '画面左侧胸袋袋盖';
    expect(shots(d)[2]).toContain('右边停在');
    d.apparel.edits.fabric = '胸袋袋盖连同门襟';
    expect(shots(d)[2]).not.toContain('右边停在');
    d.apparel.edits.fabric = '两个胸袋袋盖';
    expect(shots(d)[2]).not.toContain('右边停在');
  });
  it('borrows pattern only from unoccluded matching panels of a checked garment, when a distinct scarf is excluded', () => {
    const d = sample('格纹大衣');
    d.description = '去掉围巾和帽子';
    expect(shots(d)[3]).toContain('未遮挡的同料衣片');
    d.description = '保留围巾';
    expect(shots(d)[3]).not.toContain('未遮挡的同料衣片');
    d.apparel.productName = '围巾领格纹外套';
    d.description = '去掉围巾';
    expect(shots(d)[3]).not.toContain('未遮挡的同料衣片');
  });
});
describe('verified garment surfaces, camera 13', () => {
  it('keeps the texture on the garment instead of reciting the excluded pattern as part of an outfit', () => {
    const d = sample('灰白大格纹外套');
    d.description = '敞开穿着，保留可见黑扣，去掉围巾和包';
    const now = shots(d);
    expect(now[3]).toContain('一一对应');
    expect(now[3]).toContain('两条原有衣边');
    expect(now[3]).toContain('未遮挡的同料衣片');
    expect(now[3]).not.toContain('格纹、细长条');
    expect(now[3]).not.toMatch(/只有一枚|只留一颗|仅一粒/);
    expect(now[3]).toContain('包带');
    expect(now[0]).toContain('格纹、细长条');
    const old = completed(d);
    old.apparel!.presentation!.version = 12;
    const replay = fromTask(old, 'adjust');
    expect(prompts(buildPlan(replay))).toEqual(prompts(old));
    expect(prompts(old)[3]).toContain('格纹、细长条');
    expect(prompts(old).slice(0, 3)).toEqual(beforeMargins(old).slice(0, 3));
    expect(chargeableSlots(replay, buildPlan(replay))).toEqual([]);
  });
  it.each(['格纹大衣', '条纹夹克', 'checked coat', 'striped jacket'])(
    'only uses the pattern of %s when there is an explicit removable layer',
    (name) => {
      const d = sample(name);
      d.description = 'remove the scarf';
      expect(shots(d)[3]).toContain('一一对应');
      expect(shots(d)[3]).not.toContain('两条原有衣边');
      d.apparel.edits.outfit = '保留围巾，扣起来';
      expect(shots(d)[3]).not.toContain('一一对应');
      d.apparel.edits.outfit = '去掉包，围巾保留';
      expect(shots(d)[3]).not.toContain('一一对应');
      d.apparel.edits.outfit = '保持原视角';
      expect(shots(d)[3]).not.toContain('一一对应');
    },
  );
  it('never opens a closed placket or projects the styling of an excluded layer onto a sewn panel', () => {
    const d = sample('格纹外套');
    d.description = '去掉围巾，保持敞开';
    d.apparel.edits.outfit = '不要敞开，扣好外套';
    expect(shots(d)[3]).not.toContain('两条原有衣边');
    d.apparel.edits.outfit = '扣好外套';
    expect(shots(d)[3]).not.toContain('两条原有衣边');
    d.apparel.edits.outfit = '';
    d.description = '不要敞开，去掉围巾';
    expect(shots(d)[3]).not.toContain('两条原有衣边');
    for (const other of ['拼接围巾领格纹夹克', '纯色大衣', '披肩式条纹外套']) {
      d.apparel.productName = other;
      d.description = '去掉围巾和披肩，保留大衣本身的异料拼接';
      expect(shots(d)[3]).not.toContain('一一对应');
    }
  });
  it('keeps button coordinates separate from styling instructions, including on replay', () => {
    const d = sample('灰白格纹外套');
    d.description = '去掉围巾，敞开穿着';
    const edges = '两条原有衣边';
    const originals = shots(d);
    for (const location of [
      '以这枚扣上下的主料核对整件衣物的颜色和格纹大小。',
      '黑扣上方是大格纹',
      '第一枚扣上边有撞色缝线',
      '保留纽扣上的雕花',
      '明扣上印有字母',
      '扣上面是浅色的格纹',
    ]) {
      d.apparel.edits.outfit = location;
      const current = shots(d);
      expect(current[3], location).toContain(edges);
      expect(current[3]).toContain(location);
      expect(current.slice(0, 3)).toEqual(originals.slice(0, 3));
    }
    const old = completed(d);
    old.apparel!.presentation!.version = 16;
    expect(prompts(old)[3]).not.toContain(edges);
    const replay = fromTask(old, 'adjust');
    expect(prompts(buildPlan(replay))).toEqual(prompts(old));
    expect(chargeableSlots(replay, buildPlan(replay))).toEqual([]);
    d.apparel.edits.outfit = '';
    d.description = '去掉围巾，敞开穿着，保留纽扣上的花纹';
    expect(shots(d)[3]).toContain(edges);
    d.description = '去掉围巾，黑扣上方是浅色格纹';
    expect(shots(d)[3]).not.toContain(edges);
    d.description = '去掉围巾，扣好外套';
    d.apparel.edits.outfit = '敞开前襟，不要扣上';
    expect(shots(d)[3]).toContain(edges);
    d.photos[0]!.garmentView = 'back';
    d.apparel.edits.outfit = '保留黑扣上方的缝线';
    d.description = '去掉围巾，敞开穿着';
    expect(shots(d)[3]).not.toContain(edges);
  });
  it('still respects genuine closure requests even next to a button position', () => {
    const d = sample('条纹夹克');
    d.description = '去掉围巾，敞开穿着';
    for (const instruction of [
      '请扣上',
      '扣上外套',
      '扣上第一颗',
      '扣上下一颗',
      '扣上下面的扣子',
      '扣上左边的暗扣',
      '只扣上面一颗',
      '只扣上面的纽扣',
      '扣上方形纽扣',
      '扣上最上面那枚，保留衣扣上的花纹',
      '扣上方有条纹，扣上衣服',
      '扣紧',
      '扣好',
      '拉上拉链',
      '不要敞开',
      '不要打开门襟',
      '不要敞开，也不要扣上最上面的扣子',
      'worn closed',
    ]) {
      d.apparel.edits.outfit = instruction;
      expect(shots(d)[3], instruction).not.toContain('两条原有衣边');
    }
  });
  it('levels the hanger and translates both matching cuffs sideways, keeping a real high-low edge', () => {
    const d = sample('直筒长裤', 'side');
    d.photos[0]!.sideFacing = 'back';
    const [cover, angle, macro, look] = shots(d);
    expect(angle).toContain('裤脚最低点');
    expect(angle).toContain('侧缝两边');
    expect(angle).toContain('依据实拍侧后方');
    expect(angle).not.toContain('从膝下逐渐');
    for (const other of [cover, macro, look]) expect(other).not.toContain('裤脚最低点');
    d.apparel.edits.angles = '左边裤脚高于右边，保留原有不等长设计';
    expect(shots(d)[1]).not.toMatch(/裤脚最低点|同一高度|从膝下逐渐/);
    d.apparel.edits.angles = '保持原视角';
    expect(shots(d)[1]).not.toContain('裤脚最低点');
    d.apparel.edits.angles = '';
    d.apparel.productName = '高低摆长裙';
    expect(shots(d)[1]).not.toContain('裤脚最低点');
    d.apparel.productName = '直筒长裤';
    const legacy = buildPlan(d);
    legacy.apparel!.presentation!.version = 12;
    expect(prompts(legacy)[1]).toContain('从膝下逐渐');
  });
});
describe('the excluded part of the photograph', () => {
  it.each([
    '去掉围巾上的标签',
    '去掉围巾的流苏',
    '去掉围巾领上的污点',
    'remove the tag on the scarf',
    'remove the scarf print',
    '去掉包上的贴纸',
  ])('does not strip the whole accessory for %s', (text) => {
    const d = sample('格纹外套');
    d.description = text;
    for (const shot of shots(d)) expect(shot).not.toMatch(/原片被围巾遮住|包带、扣环|一一对应/);
  });
  it('separates items in a list in either language without treating sewn edges as separate garments', () => {
    const d = sample('格纹外套');
    d.description = '围巾和挎包都去掉';
    expect(shots(d)[3]).toContain('一一对应');
    expect(shots(d)[3]).toContain('包带');
    d.description = 'remove the scarf and bag';
    expect(shots(d)[3]).toContain('一一对应');
    expect(shots(d)[3]).toContain('包带');
    d.description = '只去掉包带上的贴纸，保留这个包';
    expect(shots(d)[3]).not.toContain('包带、扣环');
  });
});
describe('the item inside an attached detail', () => {
  it('maps the field to the actual fabric, not the wearer, shoes or road in the sample', () => {
    const d = withCrop();
    d.photos[0]!.garmentView = 'back';
    d.apparel.productName = '九分牛仔裤';
    d.apparel.fabricFocus = d.photos[1]!.extract;
    d.apparel.fabricFocus!.box = { x: 0.39, y: 0.69, w: 0.2, h: 0.14 };
    d.apparel.selected = ['fabric'];
    const plan = buildPlan(d);
    const detail = prompts(plan)[0]!;
    expect(detail).toContain('以第1张实拍裁片');
    expect(detail).toContain('空裤管');
    expect(detail).toContain('画面中只有商品');
    expect(detail).not.toContain('四边所见物');
    plan.apparel!.presentation!.version = 12;
    expect(prompts(plan)[0]).toContain('四边所见物');
    const top = withCrop();
    top.apparel.fabricFocus = top.photos[1]!.extract;
    expect(shots(top)[2]).not.toContain('空裤管');
    expect(shots(top)[2]).toContain('画面中只有商品');
    expect(shots(top)[0]).not.toContain('画面中只有商品');
    top.apparel.edits.fabric = '保持原机位';
    expect(shots(top)[2]).toContain('沿用原片机位');
    expect(shots(top)[2]).not.toContain('平放');
  });
});

describe('separating overlapping surfaces and trouser legs', () => {
  it('traces an outer layer to visible seams without copying its styling accessory', () => {
    const d = sample('格纹外套');
    d.description = '保留原有明扣，敞开穿着，去掉围巾、帽子和包';
    const p = buildPlan(d);
    const now = prompts(p);
    expect(now[3]).toContain('袖窿');
    expect(now[3]).toContain('衣扣');
    expect(now[3]).toContain('独立垂挂');
    expect(now[3]).not.toMatch(/灰白|单个扣|只保留一|所有衣片都/);
    p.apparel!.presentation!.version = 13;
    expect(prompts(p)[3]).not.toContain('独立垂挂');
    expect(prompts(p).slice(0, 3)).toEqual(beforeMargins(p).slice(0, 3));
    for (const name of ['撞色拼接格纹外套', '条纹背心', '无袖格纹连衣裙', 'striped sleeveless jacket']) {
      d.apparel.productName = name;
      expect(shots(d)[3]).not.toContain('独立垂挂');
    }
    d.apparel.productName = '条纹西装';
    d.apparel.garment = 'top';
    d.description = '去掉围巾';
    expect(shots(d)[3]).toContain('独立垂挂');
    d.apparel.edits.outfit = '保留围巾';
    expect(shots(d)[3]).not.toContain('独立垂挂');
    d.apparel.edits.outfit = '固定机位';
    expect(shots(d)[3]).not.toContain('独立垂挂');
  });

  it.each([
    '去掉包但保留围巾',
    '去掉帽子并留下围巾',
    '去掉围巾扣上的吊牌',
    '不要去掉围巾',
    '去掉外套的围巾图案',
    'remove the bag and keep the scarf',
    'remove the scarf buckle',
  ])('keeps excluded neighbours and subparts local in %s', (text) => {
    const d = sample('格纹外套');
    d.description = text;
    expect(shots(d)[3]).not.toMatch(/独立垂挂|整条移除|一一对应/);
  });
  it.each([
    '去掉围巾，保留包',
    '围巾和包都去掉',
    '保留包并移除围巾',
    'keep the bag and remove the scarf',
    '不保留围巾',
  ])('still removes explicitly rejected accessories in %s', (text) => {
    const d = sample('格纹外套');
    d.description = text;
    expect(shots(d)[3]).toContain('独立垂挂');
  });
  it('organises the two openings of a side view without inferring a complete rear or a shorter leg', () => {
    const d = sample('直筒长裤', 'side');
    const current = buildPlan(d);
    const now = prompts(current);
    expect(now[1]).toContain('背景缝隙');
    expect(now[1]).toContain('侧缝两边');
    expect(now[1]).not.toMatch(/腿向画面左|腿向画面右|同一竖直平面/);
    expect(now.filter((s) => s.includes('背景缝隙'))).toHaveLength(1);
    current.apparel!.presentation!.version = 13;
    expect(prompts(current)[1]).toContain('同一竖直平面');
    expect(prompts(current).filter((_, i) => i !== 1)).toEqual(
      beforeMargins(current).filter((_, i) => i !== 1),
    );
    d.apparel.edits.angles = '原款一高一低，保留高低差';
    expect(shots(d)[1]).not.toContain('同一高度');
    d.apparel.edits.angles = '按实物平铺';
    expect(shots(d)[1]).not.toContain('横杆');
    d.apparel.edits.angles = '保留裤管重叠，禁止分开两条裤腿';
    expect(shots(d)[1]).not.toMatch(/背景缝隙|横向移开|平行错开/);
    d.apparel.edits.angles = '只露一只裤脚';
    expect(shots(d)[1]).not.toMatch(/背景缝隙|横向移开|两道原有/);
    d.apparel.edits.angles = '';
    for (const name of ['半身裙', '假两件裤裙', '连衣裙', '背带裤套装']) {
      d.apparel.productName = name;
      expect(shots(d)[1]).not.toContain('背景缝隙');
    }
  });
  it('lets a single side trouser shot use a table without overriding a request or duplicating a flat cover', () => {
    const d = sample('棉质七分裤', 'side');
    d.apparel.selected = ['angles'];
    d.photos[0]!.sideFacing = 'front';
    const plan = buildPlan(d);
    expect(prompts(plan)[0]).toContain('依据实拍侧前方');
    expect(prompts(plan)[0]).toContain('近侧外缝朝上');
    expect(prompts(plan)[0]).not.toMatch(/挂钩|横杆|垂坠/);
    plan.apparel!.presentation!.version = 13;
    expect(prompts(plan)[0]).toContain('横杆');
    d.apparel.selected = ['hero', 'angles'];
    expect(shots(d)[1]).toContain('横杆');
    d.apparel.selected = ['angles'];
    for (const request of [
      '平视',
      '挂拍',
      '隐形人台',
      '不允许平铺',
      '保持原角度',
      '按原机位拍',
      '只露一只裤脚',
      'eye-level',
      'no overhead',
    ]) {
      d.apparel.edits.angles = request;
      expect(shots(d)[0], request).not.toContain('近侧外缝朝上');
    }
    d.apparel.edits.angles = '平铺，保持裤管重叠';
    expect(shots(d)[0]).not.toMatch(/背景缝隙|错开少许/);
    d.apparel.productName = '百褶裙';
    d.apparel.edits.angles = '';
    expect(shots(d)[0]).not.toContain('近侧外缝朝上');
  });
  it('settles the local trouser fabric only on eligible, unlocked and static views', () => {
    const d = withCrop();
    d.photos[0]!.garmentView = 'back';
    d.apparel.productName = '浅蓝牛仔裤';
    d.apparel.fabricFocus = d.photos[1]!.extract;
    const p = buildPlan(d);
    const now = prompts(p);
    expect(now[2]).toContain('接触台面');
    expect(now[2]).not.toContain('四边所见物');
    p.apparel!.presentation!.version = 13;
    expect(prompts(p)[2]).not.toContain('接触台面');
    expect(prompts(p).filter((_, i) => i !== 2)).toEqual(beforeMargins(p).filter((_, i) => i !== 2));
    for (const restriction of [
      '禁止平铺',
      '不要俯拍',
      '按原机位',
      '挂拍',
      '保持原视角',
      'no flat lay',
      'eye level',
      '保留卷边开口的弧度',
    ]) {
      d.apparel.edits.fabric = restriction;
      expect(shots(d)[2], restriction).not.toContain('接触台面');
    }
    d.apparel.edits.fabric = '';
    d.apparel.productName = '长裙';
    expect(shots(d)[2]).not.toContain('接触台面');
  });
});

describe('trouser framing across the table and the real detail field', () => {
  it('keeps the photographed panel and the space between leg hems independent of left or right', () => {
    for (const sideFacing of [undefined, 'back', 'front'] as const) {
      const d = sample('牛仔直筒裤', 'side');
      d.photos[0]!.sideFacing = sideFacing;
      d.apparel.selected = ['angles'];
      const plan = buildPlan(d);
      const current = prompts(plan)[0]!;
      expect(current).toContain('三角形台面');
      expect(current).toContain('侧缝两边');
      expect(current).not.toMatch(/画面左|画面右|裤口朝左|裤口朝右|横杆/);
      if (sideFacing) expect(current).toContain(sideFacing === 'back' ? '依据实拍侧后方' : '依据实拍侧前方');
      plan.apparel!.presentation!.version = 14;
      expect(prompts(plan)[0]).toContain('腰头按原侧向叠放');
      expect(prompts(plan)[0]).not.toContain('三角形台面');
    }
  });
  it('does not add a leg, separate a fold, level an asymmetric hem or move a locked view', () => {
    const d = sample('休闲裤', 'side');
    d.apparel.selected = ['angles'];
    for (const request of [
      '平铺，只看一条裤管',
      '保持原有重叠',
      '按原机位',
      '不要分开',
      'keep the cuffs together',
      '仅展示左裤脚',
      '平铺，保留裤腿自然交叉',
    ]) {
      d.apparel.edits.angles = request;
      expect(shots(d)[0], request).not.toMatch(/三角形台面|背景缝隙|两道裤脚|两个独立裤脚/);
    }
    d.apparel.edits.angles = '单边卷起，保留原长';
    expect(shots(d)[0]).toContain('不拉齐');
    expect(shots(d)[0]).not.toContain('同一高度');
    d.apparel.edits.angles = '';
    for (const name of ['单腿运动裤', 'single-leg trousers', '连脚打底裤', '裤裙', '半身裙']) {
      d.apparel.productName = name;
      expect(shots(d)[0], name).not.toMatch(/三角形台面|背景缝隙/);
    }
    d.apparel.productName = '七分裤';
    d.apparel.selected = ['hero', 'angles'];
    expect(shots(d).join('')).not.toContain('三角形台面');
  });
  it('uses a one-sided or a wide real crop as-is without prescribing a cuff count', () => {
    for (const crop of [
      { x: 0.4, y: 0.69, w: 0.16, h: 0.14 },
      { x: 0.43, y: 0.74, w: 0.05, h: 0.08 },
    ]) {
      const d = withCrop();
      d.apparel.productName = '浅蓝牛仔裤';
      d.photos[0]!.garmentView = 'back';
      d.photos[1]!.extract!.box = crop;
      d.apparel.fabricFocus = d.photos[1]!.extract;
      const p = buildPlan(d);
      const now = prompts(p);
      expect(now[2]).toContain('横向不能只取其中一边');
      expect(now[2]).toContain('不补另一边');
      expect(now[2]).not.toMatch(/两个裤口|两只裤脚|三角形台面/);
      p.apparel!.presentation!.version = 14;
      expect(prompts(p)[2]).toContain('若选区含裤脚');
      expect(prompts(p).filter((_, i) => i !== 2)).toEqual(beforeMargins(p).filter((_, i) => i !== 2));
      d.apparel.edits.fabric = '只展示后腰的皮标与暗线';
      expect(shots(d)[2]).not.toMatch(/裤脚|裤管|翻边|裤口/);
      d.apparel.edits.fabric = '按原机位';
      expect(shots(d)[2]).not.toContain('横向不能只取其中一边');
    }
  });
  it('does not infer a hem from a high pocket crop or an unrelated garment', () => {
    const d = withCrop();
    d.apparel.productName = '水洗宽腿裤';
    d.photos[1]!.extract!.box = { x: 0.38, y: 0.12, w: 0.3, h: 0.17 };
    d.apparel.fabricFocus = d.photos[1]!.extract;
    expect(shots(d)[2]).not.toMatch(/裤脚|裤管|翻边|裤口/);
    d.apparel.productName = '水洗牛仔裙';
    expect(shots(d)[2]).not.toContain('横向不能只取其中一边');
  });
});
