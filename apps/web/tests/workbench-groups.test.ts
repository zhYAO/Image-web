import { expect, it, describe } from 'vitest';
import { commercePlanSchema, compileCommerceSlot, productOrientation, sequenceOf } from '@zimage/domain';
import { draft, completed, id } from './workbench-fixtures';
import { buildPlan, formProblem, outputCount } from '@/features/commerce/workbench/plans';
import { refPhoto, fromTask } from '@/features/commerce/workbench/draft';
import {
  allocateScenes,
  splitProducts,
  groupProblem,
  switchSource,
  preferFirstProof,
} from '@/features/commerce/workbench/groups';
const photo = () => refPhoto(id(), 'product');
describe('commerce evidence and groups', () => {
  it('L/M independent photos are never swallowed, even in reverse order', () => {
    const d = draft('product-set', 2);
    d.set.mode = 'compact';
    d.description = '';
    const [a, b] = d.photos;
    const ids = new Set(d.photos.map((p) => p.id));
    for (const order of [
      [a!, b!],
      [b!, a!],
    ]) {
      d.photos = order;
      expect(formProblem(d)).toMatch(/分组|逐件/);
      expect(() => buildPlan(d)).toThrow();
      const children = splitProducts(d);
      expect(children).toHaveLength(2);
      expect(children.reduce((n, c) => n + outputCount(c), 0)).toBe(6);
      expect(new Set(children.map((c) => c.photos[0]?.id))).toEqual(ids);
      for (const c of children)
        expect(buildPlan(c).slots.every((s) => s.referenceIds.join() === c.photos[0]!.id)).toBe(true);
    }
  });
  it('locks confirmed multi-angle and kit counts and rejects injected members, roles and dangling photos', () => {
    const d = draft('product-set', 3);
    const [a, b, c] = d.photos;
    a!.bindTo = b!.key;
    a!.purpose = 'supplement';
    c!.purpose = 'excluded';
    const plan = buildPlan(d);
    expect(plan.brief.productReferenceIds).toEqual([b!.id, a!.id]);
    expect(plan.slots[0]!.referenceIds).toEqual([b!.id, a!.id]);
    expect(buildPlan(fromTask(completed(d), 'adjust')).slots.map((s) => s.id)).toEqual(
      plan.slots.map((s) => s.id),
    );
    plan.slots[1]!.referenceIds.reverse();
    expect(commercePlanSchema.safeParse(plan).success).toBe(false);
    a!.purpose = 'member';
    expect(formProblem(d)).toContain('件数');
    b!.pieces = 2;
    expect(buildPlan(d).editor?.direction?.pieces).toBe(2);
    d.photos = [a!, c!];
    expect(groupProblem(d)).toMatch(/失效|主图/);
  });
  it('keeps group-specific references, product evidence and clothing separate', () => {
    const d = draft('detail', 3),
      [a, b, c] = d.photos;
    const style = refPhoto(id(), 'style');
    style.bindTo = a!.key;
    d.photos.push(style);
    a!.facts = '蓝瓶';
    b!.facts = '红杯';
    c!.purpose = 'apparel';
    const [bottle, cup, shirt] = splitProducts(d);
    expect(buildPlan(bottle!).brief.styleReferenceIds).toEqual([style.id]);
    expect(buildPlan(cup!).brief.styleReferenceIds).toEqual([]);
    expect(cup!.description).toBe('红杯');
    expect(shirt!.tool).toBe('apparel-catalog');
    expect(shirt!.photos).toHaveLength(1);
    expect(splitProducts(draft('apparel-catalog', 3))).toHaveLength(1);
  });
  it('binds one reference at a time for clones without cross-group leakage and supports regions', () => {
    const d = draft('clone', 2),
      a = photo(),
      b = photo();
    b.id = a.id;
    b.region = { x: 0.5, y: 0, w: 0.5, h: 1 };
    a.region = { x: 0, y: 0, w: 0.5, h: 1 };
    d.photos.push(a, b);
    const groups = splitProducts(d);
    expect(groups).toHaveLength(2);
    for (const child of groups) {
      const p = buildPlan(child);
      expect(p.slots.map((s) => s.referenceIds)).toEqual(d.photos.slice(0, 2).map((s) => [a.id, s.id]));
      expect(p.editor?.direction?.inputs[0]?.region).toEqual(child.photos[0]!.region);
    }
    b.region.x = 0.75;
    expect(() => splitProducts(d)).toThrow(/选区/);
  });
  it('freezes slot identities, keeps user edits per source, never promotes defaults to overrides on recovery', () => {
    const d = draft();
    d.set.mode = 'custom';
    d.set.count = 4;
    d.set.edits.custom = ['手工侧拍'];
    const p = buildPlan(d),
      recovered = fromTask(completed(d), 'adjust');
    expect(buildPlan(d)).toEqual(p);
    expect(recovered.set.edits.custom.filter(Boolean)).toEqual(['手工侧拍']);
    const custom = switchSource(recovered, 'custom');
    custom.set.prompt = '夜色，不要白底，无人';
    expect(buildPlan(custom).slots.every((s) => !s.instruction)).toBe(true);
    expect(switchSource(custom, 'recommended').set.edits.custom[0]).toBe('手工侧拍');
  });
  it('C extracts direction inside a noun phrase without lifting negations or ambiguity', () => {
    expect(productOrientation('只取前排中央横躺、鞋头朝画面右侧的一只棕色旧徒步鞋，保留磨损。')).toContain(
      '鞋跟在画面左侧',
    );
    for (const text of [
      '鞋头朝右的不要',
      '不要鞋头朝左的那只',
      '鞋头朝右还是朝左不确定',
      '鞋头朝右的或鞋头朝左的',
    ])
      expect(productOrientation(text)).toBe('');
  });
  it.each(['custom', 'background'] as const)(
    'E/F no implicit white or studio direction at any position, %s',
    (source) => {
      for (let sceneIndex = 0; sceneIndex <= 3; sceneIndex++)
        for (let count = 1; count <= 4; count++) {
          const d = draft();
          Object.assign(d.set, {
            mode: 'custom',
            count,
            sceneIndex,
            source,
            prompt: '夜晚霓虹，深蓝街景与洋红色边缘光，禁止白底，不要展台，不出现人。',
          });
          if (source === 'background') d.photos.push(refPhoto(id(), 'background'));
          const p = buildPlan(d);
          for (const s of p.slots) {
            expect(s.role).not.toContain('白底');
            const prompt = compileCommerceSlot(p.brief, s, p.templateId, p.slots);
            expect(prompt).not.toMatch(/纯白|白底主图|两级错位|浅色石台|棚拍模板|成年人自然示范/);
            expect(prompt).toContain(source === 'background' ? '背景' : '夜晚霓虹');
          }
        }
    },
  );
});

it('promoting an explicitly linked photo moves evidence and scoped references together', async () => {
  const { promotePhoto } = await import('@/features/commerce/workbench/groups');
  const d = draft('detail', 3),
    [a, b, c] = d.photos;
  a!.facts = '红杯';
  a!.pieces = 1;
  b!.purpose = 'supplement';
  b!.bindTo = a!.key;
  b!.view = 'side';
  const ref = refPhoto(id(), 'style');
  ref.bindTo = a!.key;
  d.photos.push(ref);
  const grouped = promotePhoto(d, b!.key);
  const child = splitProducts(grouped).find((child) => child.photos[0]!.id === b!.id)!;
  expect(child.photos.map((p) => p.id)).toEqual([b!.id, a!.id, ref.id]);
  expect(child.photos[0]!.view).toBe('side');
  expect(child.description).toBe('红杯');
  expect(child.photos[0]!.pieces).toBe(1);
  expect(grouped.photos.find((p) => p.id === c!.id)?.bindTo).toBeUndefined();
});
it('does not drop a missing background or silently apply an excluded image to package orders', async () => {
  const d = draft('product-set', 2);
  Object.assign(d.set, { mode: 'custom', source: 'background' });
  const bg = refPhoto(id(), 'background');
  bg.bindTo = d.photos[0]!.key;
  d.photos.push(bg);
  expect(() => splitProducts(d)).toThrow(/背景/);
  const { fingerprint } = await import('@/features/commerce/workbench/Order');
  const detail = draft('detail', 3);
  const [a, b, c] = detail.photos;
  a!.purpose = 'supplement';
  a!.bindTo = b!.key;
  c!.purpose = 'excluded';
  const input = JSON.parse(fingerprint(detail));
  expect(input.selection.referenceCount).toBe(2);
  expect(input.references.map((p: { id: string }) => p.id)).toEqual([b!.id, a!.id]);
});

it('invalidates a quote on changes to regions, views, facts, locks, copy or planned direction, but not temporary UI notices', async () => {
  const { fingerprint } = await import('@/features/commerce/workbench/Order');
  const d = draft('detail');
  const before = fingerprint(d);
  expect(fingerprint({ ...d, notice: '上传完成' })).toBe(before);
  for (const patch of [
    { variant: 3 },
    { orientation: 'toe-left' as const },
    { description: '新确认的商品信息' },
    {
      detail: {
        ...d.detail,
        modules: d.detail.modules.map((m) => ({ ...m, mode: 'exact' as const, text: '标题' })),
      },
    },
    { photos: [{ ...d.photos[0]!, region: { x: 0, y: 0, w: 0.5, h: 0.5 } }] },
    { photos: [{ ...d.photos[0]!, view: 'side' as const }] },
  ])
    expect(fingerprint({ ...d, ...patch })).not.toBe(before);
});

it('requires a destination for exact text and camera locks when splitting products, and never copies unassigned copy', () => {
  const d = draft('detail', 2),
    [cup, bottle] = d.photos;
  cup!.facts = '红色随行杯';
  bottle!.facts = '蓝色瓶子';
  d.detail.modules[0]!.mode = 'exact';
  d.detail.modules[0]!.text = '红杯限定';
  d.detail.strategy = '突出杯盖';
  d.orientation = 'handle-left';
  expect(groupProblem(d)).toMatch(/适用范围/);
  d.intentScope = cup!.key;
  const [a, b] = splitProducts(d);
  expect(buildPlan(a!).slots[0]!.exactText).toBe('红杯限定');
  expect(JSON.stringify(b)).not.toMatch(/红杯限定|突出杯盖|handle-left/);
  expect(buildPlan(b!).slots[0]!.exactText).toBe('');
  expect(b!.intentScope).toBeUndefined();
  expect(groupProblem({ ...d, photos: [bottle!] })).toMatch(/适用范围/);
  d.intentScope = 'all';
  expect(splitProducts(d).every((c) => c.detail.modules[0]?.text === '红杯限定')).toBe(true);
});
it('keeps an item-specific instruction with its SKU when reordered and leaves other children editable', () => {
  const d = draft('product-set', 2);
  d.set.edits.listing = ['只拍鞋底'];
  d.set.prompt = '保留左侧鞋扣';
  d.set.sourceEdits = { custom: ['鞋扣特写'] };
  d.intentScope = d.photos[0]!.key;
  const [other, mine] = splitProducts({ ...d, photos: d.photos.slice().reverse() });
  expect(mine!.set.edits.listing[0]).toBe('只拍鞋底');
  expect(JSON.stringify(other)).not.toContain('鞋');
  expect(buildPlan(other!).slots).toHaveLength(5);
});

it('keeps same-position history ahead of a repeat in a different position even when the catalog is full', () => {
  const planned = [
    [7, 6, 14, 8, 4],
    [8, 12, 10, 5, 7],
    [13, 7, 11, 2, 15],
  ];
  const previous = [
    [7, 10, 13, 1, 6],
    [0, 1, 9, 6, 13],
    [8, 6, 15, 2, 14],
    [15, 0, 12, 10, 5],
    [11, 13, 14, 8, 0],
  ];
  const avoid = [9, 7, 6, 14, 8, 4, 12, 10, 5, 13, 11, 2, 15, 1, 0, 3];
  const choices = [0, 2, 3, 4, 5, 9, 10, 11, 12, 15];
  const best = allocateScenes(choices, 5, avoid, previous, planned);
  expect(new Set(best.sequence)).toHaveLength(5);
  expect(best.sequence).toEqual(sequenceOf(best.variant, best.order, 5));
  best.sequence.forEach((n, i) => {
    expect(planned.some((row) => row[i] === n)).toBe(false);
    expect(previous[i]).not.toContain(n);
  });
  expect(new Set(best.order)).toEqual(new Set(avoid));
  expect(allocateScenes(choices, 5, avoid, previous, planned)).toEqual(best);
});

describe('first shot preference before checkout', () => {
  it('keeps manual sets, old plans, split groups and linked evidence untouched', () => {
    const d = draft('product-set'),
      root = d.photos[0]!;
    expect(preferFirstProof(d, root)).toBe(true);
    for (const patch of [
      { manual: true },
      { creativeMain: false },
      { keepMood: false },
      { taskId: id() },
      { backgroundOnly: true },
      { family: id() },
      { detail: { ...d.detail, package: true } },
      { set: { ...d.set, edits: { ...d.set.edits, listing: ['手动构图'] } } },
      { photos: [root, photo()] },
    ]) {
      expect(preferFirstProof({ ...d, ...patch }, root)).toBe(false);
    }
    expect(preferFirstProof(d, { ...root, view: 'detail' })).toBe(false);
    expect(preferFirstProof(d, { ...root, bindTo: id() })).toBe(false);
    d.set.mode = 'custom';
    expect(preferFirstProof(d, root)).toBe(false);
    const a = draft('apparel-catalog');
    a.apparel.legacyCamera = true;
    expect(preferFirstProof(a, a.photos[0]!)).toBe(false);
    a.apparel.legacyCamera = false;
    a.apparel.selected = ['size', 'outfit'];
    expect(preferFirstProof(a, a.photos[0]!)).toBe(false);
  });
  it('applies only the explicit batch choice when moving apparel into its own tool', () => {
    const d = draft('product-set', 2);
    d.photos[1]!.purpose = 'apparel';
    d.description = '';
    expect(splitProducts(d).map((g) => g.retouchMode)).toEqual([undefined, undefined]);
    d.retouchMode = 'first';
    const children = splitProducts(d);
    expect(children.map((g) => g.tool)).toEqual(['product-set', 'apparel-catalog']);
    expect(children.map((g) => g.retouchMode)).toEqual(['first', 'first']);
    d.set.mode = 'custom';
    expect(() => splitProducts(d)).toThrow(/当前方案不支持美化首图/);
  });
});
