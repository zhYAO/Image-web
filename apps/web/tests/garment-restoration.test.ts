import { describe, expect, it } from 'vitest';
import {
  applyRetouch,
  compileCommerceSlot,
  garmentSlotFrame,
  type CommercePlan,
  type GarmentView,
} from '@zimage/domain';
import { buildPlan } from '@/features/commerce/workbench/plans';
import { completed, draft, id } from './workbench-fixtures';

function product(name: string, view: GarmentView = 'worn') {
  const f = draft('apparel-catalog');
  f.apparel.productName = name;
  f.apparel.selected = ['hero'];
  f.photos[0]!.garmentView = view;
  f.description = '';
  f.retouchMode = 'first';
  return f;
}
function read(plan: CommercePlan, index = 0) {
  const slot = plan.slots[index]!;
  return {
    frame: garmentSlotFrame(plan.apparel, slot, plan.brief.description, slot.retouch?.version),
    prompt: compileCommerceSlot(plan.brief, slot, plan.templateId, plan.slots, plan.apparel),
  };
}

describe('restyling a worn example from its actual projection', () => {
  it.each(['first', 'reference', undefined] as const)(
    'uses the waist, pocket and outside seam for %s instead of imposing an overhead view',
    (mode) => {
      const f = product('宽腿牛仔裤');
      f.retouchMode = mode;
      const { frame, prompt } = read(buildPlan(f));
      expect(frame).toMatchObject({ support: 'volume', trousers: true });
      expect(prompt).toContain('后腰标');
      expect(prompt).toContain('侧缝');
      expect(prompt).not.toMatch(/垂直俯拍|重新平铺|等距|两侧对称摊开/);
      expect(prompt).toContain('翻折');
    },
  );
  it('keeps a worn side-back view on both shots and on a separately ordered angle without forcing a new turn', () => {
    const f = product('弹力长裤', 'side');
    Object.assign(f.photos[0]!, { onBody: true, sideFacing: 'back' });
    f.apparel.selected = ['hero', 'angles'];
    const proof = completed(f);
    const plan = applyRetouch(proof, {
      taskId: proof.id,
      revision: proof.revision,
      generationId: proof.runs[0]!.items[0]!.generationId,
      selectionVersion: 1,
      ...(proof.retouch!.guideSlotIds.length && { referenceId: id() }),
    });
    f.apparel.selected = ['angles'];
    for (const shot of [read(plan), read(plan, 1), read(buildPlan(f))]) {
      expect(shot.prompt).toContain('实拍侧后方');
      expect(shot.prompt).not.toMatch(/垂直俯拍|斜俯拍|偏转|转至|朝正面|等距/);
      expect(shot.frame?.support).toBe('volume');
    }
    expect(read(plan).prompt).not.toBe(read(plan, 1).prompt);
  });
  it('honours an explicit flat shot without changing the visible side or the existing camera for flat-lay inputs', () => {
    const f = product('水洗长裤', 'side');
    Object.assign(f.photos[0]!, { onBody: true, sideFacing: 'front' });
    f.apparel.heroStyle = 'flat';
    const { frame, prompt } = read(buildPlan(f));
    expect(frame?.support).toBe('flat');
    expect(prompt).toContain('实拍侧前方');
    expect(prompt).toContain('侧叠');
    expect(prompt).not.toContain('等距');
    f.apparel.heroStyle = 'auto';
    f.description = '禁止隐形人台，要求平铺';
    expect(read(buildPlan(f)).frame?.support).toBe('flat');
    delete f.photos[0]!.onBody;
    f.description = '';
    expect(read(buildPlan(f)).frame?.support).toBe('flat');
  });
  it('aligns a visible graphic to its panel, without inferring a print from a necklace or a logo', () => {
    const f = product('短袖T恤', 'front');
    f.photos[0]!.onBody = true;
    f.photos[0]!.detailState = 'print';
    const parent = f.photos[0]!.id!;
    f.photos.push({
      ...f.photos[0]!,
      id: id(),
      key: id(),
      garmentView: 'detail',
      onBody: undefined,
      detailState: undefined,
      extract: { id: parent, box: { x: 0.22, y: 0.2, w: 0.45, h: 0.2 } },
    });
    const { prompt } = read(buildPlan(f));
    expect(prompt).toContain('负形');
    expect(prompt).toContain('第2张');
    expect(prompt).toMatch(/衣片.*图案|图案.*衣片/);
    expect(prompt).toMatch(/吊坠|悬垂/);
    expect(prompt).not.toContain('贴回');
    f.photos[0]!.detailState = undefined;
    f.apparel.productName = '印花针织衫';
    expect(read(buildPlan(f)).prompt).toContain('负形');
  });
  it('counts placket, pocket, and sleeve hardware separately even on a generic outer layer and never prescribes a closure state', () => {
    const f = product('外套');
    const { prompt } = read(buildPlan(f));
    expect(prompt).toContain('明暗两面');
    expect(prompt).toContain('扣眼');
    expect(prompt).toContain('袖');
    expect(prompt).toContain('负形');
    expect(prompt).not.toMatch(/扣好门襟|摆成左右镜像/);
  });
  it('does not replace the independent angle of an unlabelled catalogue shirt', () => {
    const f = product('双袋衬衫', 'auto');
    f.apparel.selected = ['angles'];
    const plan = buildPlan(f);
    expect(read(plan).frame?.oblique).toBe(true);
    expect(plan.retouch?.version).toBe(10);
  });
  it('does not transfer a print crop from another photograph', () => {
    const f = product('绣字夹克', 'front');
    f.photos[0]!.detailState = 'print';
    const other = { ...f.photos[0]!, key: id(), id: id(), garmentView: 'back' as const };
    f.photos.push(other, {
      ...other,
      key: id(),
      id: id(),
      garmentView: 'detail',
      detailState: undefined,
      extract: { id: other.id, box: { x: 0.2, y: 0.2, w: 0.3, h: 0.3 } },
    });
    f.approvedOriginalIds = f.photos.slice(0, 2).map((p) => p.id!);
    const { prompt } = read(buildPlan(f));
    expect(prompt).not.toContain('第3张只核对本件');
  });
  it.each(['back', 'side'] as const)(
    'keeps a worn jacket at the %s with no front closure instructions',
    (view) => {
      const f = product('红色绣字棒球夹克', view);
      Object.assign(f.photos[0]!, { onBody: true, sideFacing: view === 'side' ? 'back' : undefined });
      const { prompt } = read(buildPlan(f));
      expect(prompt).toContain('后领');
      expect(prompt).toContain('色序');
      expect(prompt).not.toMatch(/主襟|领尖到下摆|数明扣|敞开的保持敞开/);
    },
  );
  it('distinguishes an actual skirt, a long coat, and the separate pieces in a set', () => {
    const f = product('百褶半身裙', 'front');
    f.photos[0]!.onBody = true;
    f.apparel.heroStyle = 'hanger';
    const skirt = read(buildPlan(f)).prompt;
    expect(skirt).toContain('裤裙夹');
    expect(skirt).toContain('腰头');
    expect(skirt).toContain('裙摆');
    expect(skirt).not.toMatch(/袖窿|领口|袖花|裤脚|裤管/);
    f.apparel.productName = '系带长款风衣';
    const coat = read(buildPlan(f)).prompt;
    expect(coat).toContain('带尾');
    expect(coat).not.toMatch(/裙量|肩带连接点|裤脚/);
    f.apparel.productName = '印花上衣与半裙两件套';
    const set = read(buildPlan(f)).prompt;
    expect(set).toContain('每件');
    expect(set).not.toContain('内搭');
  });
  it('does not invent shoulder straps or change an empty dress into a fitted silhouette', () => {
    const f = product('抹胸连衣裙', 'front');
    f.photos[0]!.onBody = true;
    f.apparel.heroStyle = 'hanger';
    const strapless = read(buildPlan(f)).prompt;
    expect(strapless).toContain('软夹');
    expect(strapless).not.toMatch(/追踪肩带|肩带连接点/);
    f.apparel.productName = '垂领吊带连衣裙';
    const slip = read(buildPlan(f)).prompt;
    expect(slip).toContain('垂领');
    expect(slip).toContain('领缘');
    expect(slip).toContain('静止');
    expect(slip).toContain('肩带');
  });
  it('keeps frontal trousers and flat layers out of a back-only recipe', () => {
    const f = product('牛仔长裤', 'front');
    f.photos[0]!.onBody = true;
    f.apparel.heroStyle = 'flat';
    const { prompt } = read(buildPlan(f));
    expect(prompt).not.toMatch(/侧叠|后腰标|后片贴袋|后袋与育克/);
    expect(prompt).toContain('腰扣');
    expect(prompt).toContain('不补');
  });
  it('retains the at-rest drape but never adds a back neckline or buckles to ambiguous straps', () => {
    const d = product('细肩带垂领连衣裙');
    const p = read(buildPlan(d));
    expect(p.prompt).toContain('静止');
    expect(p.prompt).toContain('后领');
    expect(p.prompt).toContain('调节扣');
    expect(p.prompt).toContain('领缘');
    d.apparel.productName = '宽袖长连衣裙';
    expect(read(buildPlan(d)).prompt).toContain('遮住的领口');
    d.description = '保留跑动时的自然动态';
    expect(read(buildPlan(d)).prompt).not.toContain('调节扣');
    d.description = '仅换背景';
    expect(() => buildPlan(d)).toThrow(/原图/);
    d.retouchMode = undefined;
    expect(read(buildPlan(d)).prompt).not.toContain('遮住的领口');
  });
  it('keeps a draped wrap separate from fitted armholes, sleeves and an unproven underlayer', () => {
    const d = product('金边纱丽');
    d.apparel.garment = 'dress';
    const { prompt } = read(buildPlan(d));
    expect(prompt).toContain('包边');
    expect(prompt).toContain('绕披');
    expect(prompt).not.toContain('让肩峰');
  });
  it('keeps the requested face, material-only zoom and cutout paths independent', () => {
    const f = product('印花卫衣');
    f.retouchMode = undefined;
    f.apparel.selected = ['fabric'];
    expect(read(buildPlan(f)).prompt).not.toContain('负形');
    f.apparel.selected = ['hero'];
    f.description = '仅换背景';
    expect(read(buildPlan(f)).prompt).not.toContain('负形');
    f.description = '只看背面';
    f.apparel.edits.hero = '拍背面';
    expect(() => buildPlan(f)).toThrow(/背面/);
  });
});
