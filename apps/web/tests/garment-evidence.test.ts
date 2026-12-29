import { describe, expect, it } from 'vitest';
import {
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
    expect(p.apparel?.presentation?.version).toBe(10);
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
    expect(buildPlan(again).apparel!.presentation!.version).toBe(10);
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
    d.apparel.edits.fabric = '只拍正面';
    expect(shots(d)[2]).toContain('以第3张');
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
