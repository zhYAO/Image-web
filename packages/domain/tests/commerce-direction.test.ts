import { describe, expect, it } from 'vitest';
import {
  automaticCaption,
  retouchPreview,
  applyRetouch,
  retouchRoute,
  candidateDirections,
  captionFor,
  captionLines,
  commercePlanSchema,
  comparePhotos,
  compileCommerceSlot,
  decodeInspection,
  differentDimensions,
  evidenceProblem,
  inspectPair,
  planShot,
  productRegionSchema,
  productSetPlan,
  sampleReportSchema,
  sequenceOf,
  shotCamera,
  shootConflict,
  type CommerceBrief,
  type DirectionPlan,
  type PictureSketch,
  type SampleProfile,
} from '../src';

const profile: SampleProfile = {
  version: 1,
  fingerprint: '8'.repeat(32),
  structure: 'a'.repeat(16),
  tone: 'cool',
  light: 'low',
  ground: 'dark',
  angle: 'right',
  palette: ['18264f', 'bb3a8b'],
  contrast: 'high',
  clarity: 'usable',
  geometry: { axis: 'diagonal', busy: false },
};
function listing(patch: Partial<DirectionPlan> = {}) {
  const id = crypto.randomUUID();
  const brief: CommerceBrief = {
    name: '手表',
    description: '黑色手表，熄屏',
    facts: '',
    sellingPoints: '',
    platform: 'taobao',
    placement: '商品展示',
    productReferenceIds: [id],
    styleReferenceIds: [],
  };
  const p = productSetPlan(
    brief,
    { provider: 'openai', model: 'gpt-image-2.6-flare', aspectRatio: '1:1', resolution: '1K' },
    5,
    [],
  );
  p.editor = {
    version: 1,
    mode: 'listing',
    direction: {
      version: 2,
      groupId: crypto.randomUUID(),
      inputs: [{ id, role: 'primary', profile }],
      creativeMain: true,
      keepMood: true,
      variant: 2,
      manual: false,
      edited: [],
      orientation: 'auto',
      avoidScenes: [7, 12],
      cameraVersion: 3,
      ...patch,
    },
  };
  p.slots.forEach((slot, i) => {
    slot.shoot = planShot(p, slot, i);
  });
  return p;
}

describe('evidence, versioned plan and replay', () => {
  it('keeps the upright hero separate from overhead and close-up views after a saved plan is reopened', () => {
    const p = listing({ cameraVersion: 4, perspective: 1 });
    p.brief.description = '红色随行杯，侧面有黑色按钮';
    p.brief.name = '随行杯';
    p.slots[0]!.instruction = '低机位，完整展示';
    p.slots[1]!.instruction = '正上方垂直俯拍';
    const source = p.editor!.direction!.inputs[0]!;
    source.profile = { ...profile, geometry: { axis: 'vertical', busy: false } };
    const save = () => {
      p.slots.forEach((s, i) => {
        s.shoot = planShot(p, s, i);
      });
      return commercePlanSchema.parse(JSON.parse(JSON.stringify(p)));
    };
    const saved = save();
    const prompts = saved.slots.map((s) =>
      compileCommerceSlot(saved.brief, s, saved.templateId, saved.slots),
    );
    expect(saved.slots[0]!.shoot?.perspective).toBe(1);
    expect(prompts[0]).toContain('重新投影');
    expect(saved.slots[1]!.shoot?.camera?.angle).toBe('high');
    expect(prompts[1]).not.toContain('重新投影');
    const macro = saved.slots.findIndex((s) => shotCamera(saved.brief, s, saved.slots).macro);
    expect(macro).toBeGreaterThan(1);
    expect(prompts[macro]).not.toContain('重新投影');

    // A low resolution replacement must be re-planned, even with the same placement and text.
    source.profile.clarity = 'limited';
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
    const limited = save();
    expect(limited.slots.every((s) => s.shoot?.camera?.whole && !s.shoot.perspective)).toBe(true);
    expect(limited.slots.some((s) => shotCamera(limited.brief, s, limited.slots).macro)).toBe(false);
    expect(saved.slots[0]!.shoot?.perspective).toBe(1);
  });

  it('freezes the chosen sample scenes and rejects a substituted or duplicated arrangement', () => {
    const arrangement = [2, 4, 6, 8, 10];
    const p = listing({ cameraVersion: 4, arrangement });
    const saved = commercePlanSchema.parse(p);
    expect(saved.slots.map((s) => s.shoot?.environment)).toEqual(arrangement);
    const direction = p.editor!.direction!;
    direction.arrangement = [2, 4, 6, 8, 11];
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
    p.slots[4]!.shoot = planShot(p, p.slots[4]!, 4);
    const revised = commercePlanSchema.parse(p);
    expect(revised.slots.slice(0, 4)).toEqual(saved.slots.slice(0, 4));
    direction.arrangement[4] = 4;
    p.slots[4]!.shoot = planShot(p, p.slots[4]!, 4);
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
  });

  it('retains evidence, excludes recent scenes, and varies camera and location within the sample mood', () => {
    const p = commercePlanSchema.parse(JSON.parse(JSON.stringify(listing())));
    const shots = p.slots.map((s) => s.shoot!);
    expect(shots.every((s) => s.mood === 'night' && s.source === 'sample')).toBe(true);
    expect(new Set(shots.map((s) => s.environment))).toHaveLength(5);
    for (const [i, shot] of shots.entries()) {
      expect([7, 12]).not.toContain(shot.environment);
      for (const before of shots.slice(0, i))
        expect(differentDimensions(shot, before).length).toBeGreaterThanOrEqual(2);
      const slot = p.slots[i]!;
      const text = compileCommerceSlot(p.brief, slot, p.templateId, p.slots);
      expect(text).toContain('熄屏');
      expect(text).toContain('低调暗场');
      expect(text).not.toContain('独立纯白');
    }
    expect(p.slots.slice(0, 2).map((s) => shotCamera(p.brief, s, p.slots).expectedAxis)).toEqual([
      'vertical',
      'horizontal',
    ]);
    expect(
      shotCamera({ ...p.brief, description: '保持原图角度' }, p.slots[1]!, p.slots).expectedAxis,
    ).toBeUndefined();
    expect(listing({ creativeMain: false }).slots[0]?.shoot?.source).toBe('white');
  });
  it('rejects altered shots, foreign overrides, swapped roles and excess slots without throwing', () => {
    const p = listing();
    const forged = structuredClone(p);
    forged.slots[0]!.shoot!.environment = 12;
    expect(commercePlanSchema.safeParse(forged).success).toBe(false);
    expect(commercePlanSchema.safeParse(listing({ override: { [crypto.randomUUID()]: 2 } })).success).toBe(
      false,
    );
    const extra = { ...p.slots[0]!, id: crypto.randomUUID() };
    expect(commercePlanSchema.safeParse({ ...p, slots: [...p.slots, extra] }).success).toBe(false);
    p.editor!.direction!.inputs[0]!.role = 'style';
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
  });
  it('validates regions after rotation, history bounds, manual fallback, pieces and one-to-one style mapping', () => {
    expect(productRegionSchema.safeParse({ x: 0.7, y: 0.2, w: 0.3, h: 0.8 }).success).toBe(true);
    expect(productRegionSchema.safeParse({ x: 0.7, y: 0.2, w: 0.31, h: 0.8 }).success).toBe(false);
    expect(
      sampleReportSchema.safeParse({ profile, recent: [1, 2, 3, 4], historyAvailable: true }).success,
    ).toBe(false);
    const d = listing().editor!.direction!;
    const [a, b, c, j] = [
      d.inputs[0]!.id,
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID(),
    ] as const;
    d.inputs.push({ id: b, role: 'member' }, { id: c, role: 'style' }, { id: j, role: 'style' });
    const problem = () => evidenceProblem(d, [a, b], [c, j], 'clone');
    expect(problem()).toMatch(/件数/);
    d.pieces = 2;
    expect(problem()).toMatch(/手工/);
    d.manual = true;
    d.referencePositions = { [c]: 0, [j]: 0 };
    expect(problem()).toMatch(/编号/);
    d.referencePositions[j] = 19;
    expect(problem()).toBeUndefined();
    expect(evidenceProblem(d, [a, b], [j, c], 'clone')).toMatch(/对应/);
    d.inputs[2]!.view = 'back';
    expect(problem()).toMatch(/对应/);
  });
  it('prefers a product-specific setting, handles exhausted history and restores a deliberate repeat', () => {
    expect(candidateDirections(profile, '玻璃', '')[0]).toBe(1);
    expect(candidateDirections(profile, '运动鞋', '')[0]).toBe(3);
    expect(candidateDirections(profile, '手表', '', [2], [6])[0]).toBe(10);
    const all = Array.from({ length: 16 }, (_, i) => i);
    expect(candidateDirections(undefined, '', 'deadbeef', [1, 4, 9], all)).toEqual(
      all.reverse().filter((i) => ![1, 4, 9].includes(i)),
    );
    const planned = sequenceOf(7, all, 5);
    expect(planned[0]).toBe(7);
    expect(new Set(planned).size).toBe(5);
    expect(sequenceOf(7, all, 5)).toEqual(planned);
  });
  it('flags mutually exclusive locks but ignores negated directions', () => {
    expect(shootConflict('禁止白底', 'auto', true)).toMatch(/白底/);
    expect(shootConflict('鞋头朝右', 'toe-left')).toMatch(/冲突/);
    expect(shootConflict('低机位，正上方俯拍')).toMatch(/视角/);
    expect(shootConflict('不要低机位，正上方俯拍')).toBeUndefined();
    expect(shootConflict('局部特写，必须完整')).toMatch(/全貌/);
    expect(shootConflict('不要人物，必须有真人')).toMatch(/人物/);
  });
});

describe('post-composition copy', () => {
  it('picks only literal visible phrases, deduplicates and respects opt-out', () => {
    const source = '红色随行杯，保温12小时，红色随行杯，黑色杯盖，盖侧有黑色按钮';
    expect(automaticCaption(source, '核心卖点')).toBe('黑色杯盖');
    expect(automaticCaption(source, '产品展示')).toBe('盖侧有黑色按钮');
    expect(automaticCaption(source, '材质细节')).toBe('');
    expect(automaticCaption(source + '。不要任何文字', '品牌首屏')).toBe('');
    const slot = listing().slots[0]!;
    expect(captionFor(slot)).toBeUndefined();
    expect(captionFor({ ...slot, module: '品牌首屏', textMode: 'exact', exactText: '3.50 ml' })).toEqual({
      text: '3.50 ml',
      layout: slot.shoot!.layout,
    });
  });
  it('keeps numbers and paragraphs intact, refuses overflow, invisible controls and missing glyphs', () => {
    expect(captionLines('第一行\r\n旅行随行随行随行随行随行随行随行3.50 ml')).toEqual([
      '第一行',
      '旅行随行随行随行随行随行随行随行',
      '3.50 ml',
    ]);
    expect(captionLines('مرحبا بالعالم')).toEqual(['مرحبا بالعالم']);
    for (const text of ['\u200b', '\u202e123', '🪞', 'a'.repeat(35), 'a\nb\nc\nd\ne', '一'.repeat(90)])
      expect(() => captionLines(text)).toThrow();
  });
});

describe('image proofs', () => {
  const sketch = (id: string, mirrored = false): PictureSketch => ({
    digest: id.repeat(64),
    structure: Array.from({ length: 64 }, (_, i) =>
      ((mirrored ? 7 - (i % 8) : i % 8) * 32 + 16).toString(16),
    ).join(''),
    texture: '5'.repeat(64),
    chroma: '86'.repeat(64),
    edges: [],
  });
  it('handles old proofs, corrupt headers, bright changes, mirrored structure and unrelated colour', () => {
    const a = sketch('1'),
      b = sketch('2', true);
    const base = { version: 1 as const, source: a, final: a };
    expect(decodeInspection(JSON.stringify(base))).toEqual(base);
    expect(decodeInspection('{')).toBeUndefined();
    expect(decodeInspection(' '.repeat(1601))).toBeUndefined();
    expect(decodeInspection(JSON.stringify({ ...base, version: 2 }))).toBeUndefined();
    expect(comparePhotos(a, a)).toBe('exact');
    expect(comparePhotos(a, b)).toBe('mirror');
    expect(comparePhotos(a, { ...sketch('3'), chroma: undefined })).toBe('similar');
    expect(comparePhotos(a, { ...sketch('3'), chroma: 'f0'.repeat(64) })).toBeUndefined();
    expect(inspectPair(base, { ...base, source: b, final: sketch('4') }, false)).toEqual({
      source: 'mirror',
      final: 'similar',
    });
    expect(inspectPair(base, { ...base, source: b, final: sketch('4') }, true)).toEqual({});
    expect(inspectPair(base, base, true)).toEqual({ final: 'exact' });
  });
});

it('leaves commerce-7 prompts byte-compatible for an orientation embedded in a noun phrase', () => {
  const { brief, slots, templateId } = listing();
  const source = { ...brief, description: '只取前景、鞋头朝画面右侧的一只棕色旧鞋，保留磨损。' };
  const old = productSetPlan(source, slots[0]!, 3, [], templateId);
  const legacy = old.slots.map((slot) => {
    delete slot.shoot;
    return compileCommerceSlot(old.brief, slot, templateId, old.slots);
  });
  expect(legacy.join('')).not.toContain('鞋跟在画面左侧');
});

describe('retouched products keep the original style and geometry',()=>{
 it('preserves the first scene, authorizes one auxiliary guide and keeps macros and explicit angles independent',()=>{
  const p=listing({cameraVersion:4,perspective:1});
  p.slots[1]!.instruction='正上方垂直俯拍';
  p.slots.forEach((s,i)=>{s.shoot=planShot(p,s,i)});
  const plan=commercePlanSchema.parse(p);
  const proof=retouchPreview(plan,'first');
  const approved=applyRetouch(proof,{taskId:crypto.randomUUID(),revision:1,generationId:crypto.randomUUID(),selectionVersion:1,referenceId:crypto.randomUUID()});
  const reopen=commercePlanSchema.parse(JSON.parse(JSON.stringify(approved)));
  const prompt=(q:typeof plan,n:number)=>compileCommerceSlot(q.brief,q.slots[n]!,q.templateId,q.slots);
  expect(prompt(reopen,0)).toEqual(prompt(proof,0));
  expect(prompt(proof,0)).toContain('商品精修');
  expect(reopen.slots[1]!.referenceIds).toEqual(plan.brief.productReferenceIds);
  expect(reopen.slots.map(s=>s.shoot)).toEqual(plan.slots.map(s=>s.shoot));
  expect(reopen.slots.some(s=>s.retouch?.kind==='guide')).toBe(true);
  for(const [i,s] of plan.slots.entries()){
    if(shotCamera(plan.brief,s,plan.slots).macro)expect(prompt(reopen,i)).toEqual(prompt(plan,i));
    if(reopen.slots[i]!.retouch?.kind==='guide')expect(prompt(reopen,i)).toContain('第2张是已确认的美化图');
  }
  expect(()=>retouchRoute({...plan,brief:{...plan.brief,productReferenceIds:[]}},'first')).toThrow();
 });
});

it('stores a study separately and never turns it into a product or a purchased shot',()=>{
  const goal=commercePlanSchema.parse(listing({cameraVersion:4,perspective:1}));
  const preview=retouchPreview(goal,'reference');
  const guide=crypto.randomUUID();
  expect(preview.scene).toBe('product-main');
  expect(preview.editor?.direction).toBeUndefined();
  expect(preview.brief.styleReferenceIds).toEqual([]);
  const next=applyRetouch(preview,{taskId:crypto.randomUUID(),revision:1,generationId:crypto.randomUUID(),selectionVersion:1,referenceId:guide});
  expect(next.brief).toEqual(goal.brief);
  expect(next.slots.map(s=>s.id)).toEqual(goal.slots.map(s=>s.id));
  expect(next.slots.some(s=>s.id===preview.slots[0]?.id)).toBe(false);
  expect(next.slots.some(s=>s.referenceIds.includes(guide))).toBe(true);
  expect(commercePlanSchema.safeParse(next).success).toBe(true);
});
