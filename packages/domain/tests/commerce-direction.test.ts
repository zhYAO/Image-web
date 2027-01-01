import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  automaticCaption,
  retouchPreview,
  applyRetouch,
  retouchRoute,
  candidateDirections,
  rankedDirections,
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
  sceneFamilies,
  shotCamera,
  describeShot,
  settingLabel,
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

describe('retouched products keep the original style and geometry', () => {
  it('rejects an apparel-only proof edition on ordinary goods, including matching slot metadata', () => {
    const plan = commercePlanSchema.parse(listing({ cameraVersion: 4, perspective: 1 }));
    const proof = retouchPreview(plan, 'first');
    for (const edition of [9, 10] as const) {
      proof.retouch!.version = edition;
      proof.slots[0]!.retouch!.version = edition;
      expect(commercePlanSchema.safeParse(proof).success).toBe(false);
      expect(() => retouchPreview(plan, 'first', undefined, undefined, edition)).toThrow(/美化方案/);
    }
  });
  it('preserves the first scene, authorizes one auxiliary guide and keeps macros and explicit angles independent', () => {
    const p = listing({ cameraVersion: 4, perspective: 1 });
    p.slots[1]!.instruction = '正上方垂直俯拍';
    p.slots.forEach((s, i) => {
      s.shoot = planShot(p, s, i);
    });
    const plan = commercePlanSchema.parse(p);
    const proof = retouchPreview(plan, 'first');
    const approved = applyRetouch(proof, {
      taskId: crypto.randomUUID(),
      revision: 1,
      generationId: crypto.randomUUID(),
      selectionVersion: 1,
      referenceId: crypto.randomUUID(),
    });
    const reopen = commercePlanSchema.parse(JSON.parse(JSON.stringify(approved)));
    const prompt = (q: typeof plan, n: number) =>
      compileCommerceSlot(q.brief, q.slots[n]!, q.templateId, q.slots);
    expect(prompt(reopen, 0)).toEqual(prompt(proof, 0));
    expect(prompt(proof, 0)).toContain('商品精修');
    expect(reopen.slots[1]!.referenceIds).toEqual(plan.brief.productReferenceIds);
    expect(reopen.slots.map((s) => s.shoot)).toEqual(plan.slots.map((s) => s.shoot));
    expect(reopen.slots.some((s) => s.retouch?.kind === 'guide')).toBe(true);
    for (const [i, s] of plan.slots.entries()) {
      if (shotCamera(plan.brief, s, plan.slots).macro) expect(prompt(reopen, i)).toEqual(prompt(plan, i));
      if (reopen.slots[i]!.retouch?.kind === 'guide')
        expect(prompt(reopen, i)).toContain('第2张是已确认的美化图');
    }
    expect(() =>
      retouchRoute({ ...plan, brief: { ...plan.brief, productReferenceIds: [] } }, 'first'),
    ).toThrow();
  });
});

it('stores a study separately and never turns it into a product or a purchased shot', () => {
  const goal = commercePlanSchema.parse(listing({ cameraVersion: 4, perspective: 1 }));
  const preview = retouchPreview(goal, 'reference');
  const guide = crypto.randomUUID();
  expect(preview.scene).toBe('product-main');
  expect(preview.editor?.direction).toBeUndefined();
  expect(preview.brief.styleReferenceIds).toEqual([]);
  const next = applyRetouch(preview, {
    taskId: crypto.randomUUID(),
    revision: 1,
    generationId: crypto.randomUUID(),
    selectionVersion: 1,
    referenceId: guide,
  });
  expect(next.brief).toEqual(goal.brief);
  expect(next.slots.map((s) => s.id)).toEqual(goal.slots.map((s) => s.id));
  expect(next.slots.some((s) => s.id === preview.slots[0]?.id)).toBe(false);
  expect(next.slots.some((s) => s.referenceIds.includes(guide))).toBe(true);
  expect(commercePlanSchema.safeParse(next).success).toBe(true);
});

describe('product staging after the seller opts into a new shoot', () => {
  function stage(description: string, input: SampleProfile, patch: Partial<DirectionPlan> = {}) {
    const p = listing({ cameraVersion: 4, perspective: 1, styling: 1, ...patch });
    p.brief.description = description;
    p.brief.name = '商品套图';
    p.editor!.direction!.inputs[0]!.profile = input;
    p.slots.forEach((s, i) => {
      s.shoot = planShot(p, s, i);
    });
    return commercePlanSchema.parse(p);
  }
  const warm: SampleProfile = {
    ...profile,
    tone: 'warm',
    light: 'mid',
    ground: 'light',
    geometry: { axis: 'vertical', busy: false },
    palette: ['8c4035'],
  };
  const dark: SampleProfile = {
    ...profile,
    geometry: { axis: 'balanced', busy: false },
    edgeColors: ['blue', 'magenta'],
  };
  const bright: SampleProfile = {
    ...warm,
    tone: 'cool',
    light: 'bright',
    ground: 'mixed',
    contrast: 'soft',
    palette: ['c6dcef'],
  };
  const prompt = (p: ReturnType<typeof stage>, i: number) =>
    compileCommerceSlot(p.brief, p.slots[i]!, p.templateId, p.slots);
  it('retains the previously paid scene, camera and instructions for styling 1–8', () => {
    const archived = ([1, 2, 3, 4, 5, 6, 7, 8] as const).map((styling) => {
      const order = stage('红色保温杯', warm, { styling });
      return order.slots.map((s, i) => [s.shoot, prompt(order, i)]);
    });
    expect(createHash('sha256').update(JSON.stringify(archived)).digest('hex')).toBe(
      '1cb4961d7b32f3a144ec680b57da8f4d5cef9094c32df2c887b27598bea6f42c',
    );
  });
  it('freezes the rendered instructions and cameras of earlier daytime and night sets', () => {
    const prior = ([10, 11, 12, 13] as const).flatMap((styling) =>
      [warm, dark, bright].flatMap((input) => {
        const order = stage(styling === 13 ? '白色运动鞋，保持鞋头向右' : '', input, {
          styling,
          perspective: 2,
          variant: 13,
        });
        return order.slots.map((slot, i) => [slot.shoot, prompt(order, i)]);
      }),
    );
    expect(createHash('sha256').update(JSON.stringify(prior)).digest('hex')).toBe(
      '9c9dc9809c8c3a149cec154186ff333218cc36e36b98569d1dac38533aaf813b',
    );
  });
  it('keeps both paid projection choices with the original ninth studio', () => {
    const previous = ([1, 2] as const).map((perspective) => {
      const order = stage('', warm, { styling: 9, perspective, variant: 5 });
      return order.slots.map((s, i) => [s.shoot, prompt(order, i)]);
    });
    expect(createHash('sha256').update(JSON.stringify(previous)).digest('hex')).toBe(
      'c21c1bb562ca941284e37539bda799138b8b5d906c54c8a74f0ead0207c5faeb',
    );
  });
  it('makes the physical set visible on the first frame while keeping the camera on the sample', () => {
    const backdrops = new Set<string>();
    const layouts = new Set<string>();
    for (let variant = 0; variant < 16; variant++) {
      const config = { variant, avoidScenes: [], perspective: 2 as const };
      const old = stage('', warm, { ...config, styling: 9 });
      const p = stage('', warm, { ...config, styling: 10 });
      const cover = p.slots[0]!;
      expect(cover.shoot?.styling?.version).toBe(10);
      const hero = shotCamera(p.brief, cover, p.slots).art;
      const cool = stage('', bright, { ...config, styling: 10 });
      const alt = shotCamera(cool.brief, cool.slots[0]!, cool.slots).art;
      expect(hero.name).toBe(alt.name);
      expect(hero.scene).not.toBe(alt.scene);
      const proof = prompt(retouchPreview(p, 'first'), 0);
      expect(proof).toContain('实景结构');
      expect(proof).not.toContain('undefined');
      expect(proof).toContain('十分之一');
      expect(proof).not.toContain('仅在已有外观证据允许时调整视角');
      expect(proof).not.toContain('以无道具的商品展陈空间');
      if (variant === 5) expect(proof).toContain('木格');
      if (variant === 15) expect(proof).toContain('金属');
      backdrops.add(hero.scene.split('。')[0]!);
      layouts.add(hero.frame);
      for (const i of [1, 2, 3, 4]) expect(prompt(p, i)).toBe(prompt(old, i));
      expect(retouchRoute(p, 'first').guided).not.toContain(p.slots[2]!.id);
    }
    expect(backdrops.size).toBe(16);
    expect(layouts.size).toBeGreaterThanOrEqual(3);
    for (const text of ['纯白背景', '只换背景', '保持原角度', '平铺', '只要纯色', '俯拍', '沿用原图']) {
      const p = stage(text, warm, { styling: 10, perspective: 2 });
      expect(prompt(p, 0), text).not.toContain('实景结构');
    }
  });
  it('adds a verified camera reference only to compatible whole views after accepting the cover', () => {
    const p = stage('', warm, { styling: 10, perspective: 3 });
    const wide = [p.slots[2]!.id, p.slots[4]!.id];
    const preview = retouchPreview(p, 'first');
    expect(preview.retouch?.guideSlotIds).toEqual(wide);
    expect(preview.slots).toHaveLength(1);
    expect(prompt(preview, 0)).toContain('十分之一');
    const receipt = {
      taskId: crypto.randomUUID(),
      revision: 1,
      generationId: crypto.randomUUID(),
      selectionVersion: 1,
    };
    expect(() => applyRetouch(preview, receipt)).toThrow();
    const guide = crypto.randomUUID();
    const next = commercePlanSchema.parse(applyRetouch(preview, { ...receipt, referenceId: guide }));
    expect(next.brief.productReferenceIds).toEqual(p.brief.productReferenceIds);
    for (const [i, s] of next.slots.entries()) {
      if (wide.includes(s.id)) {
        expect(s.referenceIds).toEqual([...p.brief.productReferenceIds, guide]);
        expect(prompt(next, i)).toContain('第2张只用于核对机位与比例');
        expect(prompt(next, i)).toContain('重新布景');
        expect(prompt(next, i)).not.toContain('仅比较商品表面');
        expect(prompt(next, i)).toContain('十分之一');
      } else {
        expect(s.referenceIds).not.toContain(guide);
        expect(prompt(next, i)).not.toContain('核对机位与比例');
      }
    }
    expect(() =>
      applyRetouch(preview, { ...receipt, referenceId: p.brief.productReferenceIds[0]! }),
    ).toThrow();
    const tampered = structuredClone(next);
    tampered.retouch!.guideSlotIds.unshift(p.slots[1]!.id);
    expect(commercePlanSchema.safeParse(tampered).success).toBe(false);
  });
  it('varies plausible sets for equal low bits and respects material, exclusions and recent usage', () => {
    const swatches = Array.from({ length: 16 }, (_, i) => ({
      ...warm,
      palette: ['8c403' + i.toString(16)],
    }));
    const shapes = swatches.map((_, i) => ({
      ...warm,
      structure: i.toString(16) + warm.structure.slice(1),
    }));
    for (const samples of [swatches, shapes]) {
      const legacy = samples.map((sample) => candidateDirections(sample, '', 'abc')[0]);
      expect(new Set(legacy).size).toBe(1);
      const picks = samples.map((sample) => candidateDirections(sample, '', 'abc', [], [], true)[0]);
      expect(new Set(picks).size).toBe(4);
      for (const sample of samples)
        for (const [clue, choices] of [
          ['透明玻璃', [6, 5, 12]],
          ['运动鞋', [8, 3, 9]],
          ['腕表', [2, 6, 11]],
        ] as const) {
          const sequence = candidateDirections(sample, clue, 'abc', [], [], true);
          expect(choices).toContain(sequence[0]);
          expect(candidateDirections(sample, clue, 'def', [], [], true)).toEqual(sequence);
          const fresh = candidateDirections(sample, clue, 'abc', [sequence[0]!], [sequence[1]!], true);
          expect(fresh).not.toContain(sequence[0]);
          expect(fresh[0]).toBe(sequence[2]);
        }
    }
  });
  it('keeps specialized locations out of general auto sets unless indicated or the only cover left', () => {
    const all = Array.from({ length: 16 }, (_, i) => i);
    for (const text of [
      '',
      '玻璃花瓶',
      '腕表，不要运动场',
      '杯身有运动鞋图案',
      '运动鞋是道具，主体是耳机',
      'glass, no stadium',
      'watch, ignore the sneakers',
    ]) {
      const fresh = rankedDirections(warm, text, 'abc', [], all, true);
      expect(fresh.fit?.avoidTrack, text).toBe(true);
      expect(fresh.choices, text).not.toContain(8);
      expect(new Set(fresh.choices).size).toBe(15);
      expect(candidateDirections(warm, text, 'abc')).toContain(8);
    }
    for (const text of ['运动鞋', '运动手表', '跑步水壶', 'running shoes', 'sports watch', '拍在运动场']) {
      expect(candidateDirections(warm, text, 'abc', [], [], true), text).toContain(8);
    }
    const last = rankedDirections(
      warm,
      '',
      'abc',
      all.filter((i) => i !== 8),
      [],
      true,
    );
    expect(last.choices).toEqual([8]);
    expect(last.fit?.avoidTrack).toBe(false);
    expect(candidateDirections(warm, '', 'abc', all, [], true)).toEqual([]);
    expect(rankedDirections(undefined, '', 'abc', [], [], true).fit).toBeUndefined();
  });
  it('does not infer materials from excluded props, camera directions or decorations', () => {
    const choose = (description: string) => candidateDirections(warm, description, 'abc', [], [], true);
    for (const text of [
      '运动鞋，不要玻璃道具',
      '运动鞋，镜头拉近',
      '运动鞋，背景用玻璃',
      '运动鞋，表带图案',
      '运动鞋，avoid glass',
    ]) {
      expect(choose(text), text).toEqual(choose('运动鞋'));
    }
    expect(choose('sunglasses')).toEqual(choose(''));
  });
  it('stages a diagonal sample without using elevated-rim camera correction or changing a locked view', () => {
    const diagonal: SampleProfile = { ...warm, upperArc: true, geometry: { axis: 'diagonal', busy: false } };
    const settings = { styling: 12, perspective: 3, variant: 3, avoidScenes: [] } as const;
    const free = stage('', diagonal, { ...settings, avoidScenes: [] });
    expect(free.slots[0]!.shoot!.styling?.version).toBe(12);
    expect(free.slots.every((s) => !s.shoot?.perspective)).toBe(true);
    expect(retouchRoute(free, 'first').guided).toEqual([]);
    for (const i of [0, 2, 4]) {
      expect(prompt(free, i)).toContain('保持物体本身的姿态与透视');
      expect(shotCamera(free.brief, free.slots[i]!, free.slots).expectedAxis).toBeUndefined();
      expect(prompt(free, i)).not.toMatch(/十分之一|杯盖上表面|相机正上方/);
    }
    for (const [words, photo] of [
      ['保持原角度', diagonal],
      ['', { ...diagonal, geometry: { axis: 'diagonal' as const, busy: true } }],
    ] as const) {
      const old = stage(words, photo, { ...settings, styling: 11, avoidScenes: [] });
      const next = stage(words, photo, { ...settings, avoidScenes: [] });
      expect(prompt(next, 0)).toEqual(prompt(old, 0));
    }
  });
  it('assigns different physical structures to covers, wide scenes and negative space on v12', () => {
    const names = new Set<string>();
    const wide = new Set<string>();
    const balance = new Set<string>();
    const surfaces = new Set<string>();
    for (let variant = 0; variant < 16; variant++) {
      const p = stage('', warm, { styling: 12, perspective: 2, variant, avoidScenes: [] });
      const old = stage('', warm, { styling: 11, perspective: 2, variant, avoidScenes: [] });
      expect(p.slots.map((slot) => slot.shoot?.styling?.version)).toEqual([12, 3, 12, 8, 12]);
      expect(p.slots.map((slot) => slot.shoot?.environment)).toEqual(
        old.slots.map((slot) => slot.shoot?.environment),
      );
      for (const i of [1, 3]) expect(prompt(p, i)).toBe(prompt(old, i));
      const [cover, , context, , space] = p.slots.map((s) => shotCamera(p.brief, s, p.slots).art);
      names.add(cover!.name);
      surfaces.add(cover!.surface);
      wide.add(context!.scene.split('。')[0]!);
      balance.add(space!.scene.split('。')[0]!);
      expect(space!.scene).toContain('净空');
      expect(context!.scene).toContain('中景');
      expect(context!.scene).not.toContain('百叶');
      for (const i of [0, 2, 4]) expect(prompt(p, i)).not.toContain('undefined');
      if (p.slots[2]!.shoot?.environment === 2) {
        expect(context!.scene).toMatch(/拉丝.*折/);
        expect(context!.scene).toContain('接缝');
        expect(prompt(old, 2)).toContain('百叶');
      }
      if (variant === 13) expect(cover!.scene).toContain('釉砖');
      if (variant === 15) expect(cover!.scene).toContain('砖');
      expect(retouchRoute(p, 'first').guided).toEqual([]);
    }
    for (const seen of [names, wide, balance, surfaces]) expect(seen.size).toBe(16);
  });
  it('preserves only the verified high-to-level projection on new full views', () => {
    const p = stage(
      '',
      { ...warm, upperArc: true },
      { styling: 12, perspective: 3, variant: 0, avoidScenes: [] },
    );
    const preview = retouchPreview(p, 'first');
    expect(preview.retouch!.guideSlotIds).toEqual([p.slots[2]!.id, p.slots[4]!.id]);
    const result = applyRetouch(preview, {
      taskId: crypto.randomUUID(),
      revision: 1,
      generationId: crypto.randomUUID(),
      selectionVersion: 1,
      referenceId: crypto.randomUUID(),
    });
    for (const i of [2, 4]) {
      const s = result.slots[i]!;
      const request = prompt(result, i);
      expect(request).toContain('第2张只用于核对机位与比例');
      expect(request).toContain('实物轮廓等比缩小');
      expect(request).toContain(shotCamera(result.brief, s, result.slots).art.name);
      expect(request).toContain('十分之一');
    }
    for (const i of [1, 3]) expect(prompt(result, i)).not.toContain('第2张只用于核对机位与比例');
    for (const text of [
      '纯白背景',
      '只换背景',
      '保持原角度',
      '平铺',
      '不要布景',
      '原图角度',
      '指定背景为黑色',
    ]) {
      const fixed = stage(text, warm, { styling: 12, perspective: 3 });
      expect(prompt(fixed, 0), text).not.toContain('实景结构');
      expect(retouchRoute(fixed, 'first').guided).not.toContain(fixed.slots[2]!.id);
    }
  });
  it('separates a level scene from a high projection and keeps the cover on its own surface', () => {
    const options = { styling: 11, perspective: 3, variant: 9, avoidScenes: [] } as const;
    const plan = (photo: SampleProfile) => stage('', photo, { ...options, avoidScenes: [] });
    const level = plan(warm);
    expect(retouchRoute(level, 'first').guided).toEqual([]);
    const angled = plan({ ...warm, upperArc: true });
    const preview = retouchPreview(angled, 'first');
    const accepted = applyRetouch(preview, {
      taskId: crypto.randomUUID(),
      revision: 1,
      generationId: crypto.randomUUID(),
      selectionVersion: 1,
      referenceId: crypto.randomUUID(),
    });
    expect(prompt(preview, 0)).toContain('浅色木板');
    expect(prompt(preview, 0)).not.toContain('磨平的石板');
    const wide = prompt(accepted, 2);
    expect(wide).toContain('实物轮廓等比缩小');
    expect(wide).toContain(shotCamera(accepted.brief, accepted.slots[2]!, accepted.slots).art.name);
    expect(prompt(accepted, 3)).not.toContain('实物轮廓等比缩小');
    expect(prompt(accepted, 2)).not.toBe(prompt(level, 2));
    const surfaces = new Set<string>();
    for (let variant = 0; variant < 16; variant++) {
      const trial = stage('', warm, { styling: 11, perspective: 2, variant, avoidScenes: [] });
      surfaces.add(shotCamera(trial.brief, trial.slots[0]!, trial.slots).art.surface);
      expect(retouchRoute(trial, 'first').guided).toEqual([]);
      expect(prompt(trial, 0)).toContain('实景结构');
      expect(prompt(trial, 0)).not.toContain('undefined');
    }
    expect(surfaces.size).toBe(16);
  });
  it('avoids camera transfer on locked, incomplete, non-upright, different or legacy shots', () => {
    const modern = { styling: 10, perspective: 3 } as const;
    for (const order of [
      stage('', warm, { styling: 10, perspective: 2 }),
      stage('', warm, { styling: 9, perspective: 3 }),
      stage('保持原角度', warm, modern),
      stage('平放展示', warm, modern),
      stage('', { ...warm, geometry: { axis: 'horizontal', busy: false } }, modern),
      stage('', { ...warm, geometry: { axis: 'vertical', busy: true } }, modern),
      stage('', warm, { ...modern, pieces: 2 }),
    ])
      expect(retouchRoute(order, 'first').guided).not.toContain(order.slots[2]!.id);
    const white = stage('', warm, { ...modern, creativeMain: false });
    const proof = retouchPreview(white, 'first');
    const done = applyRetouch(proof, {
      taskId: crypto.randomUUID(),
      revision: 1,
      generationId: crypto.randomUUID(),
      selectionVersion: 1,
      referenceId: proof.retouch?.guideSlotIds.length ? crypto.randomUUID() : undefined,
    });
    expect(prompt(done, 2)).not.toContain('核对机位与比例');
    const changed = stage('', warm, modern);
    changed.slots[2]!.referenceIds = [crypto.randomUUID()];
    changed.slots[4]!.instruction = '按原片的俯角';
    expect(retouchRoute(changed, 'first').guided).toEqual([]);
  });
  it('holds a level camera across three whole views, leaving the macro and overhead study independent', () => {
    const current = stage('', warm, { styling: 9 });
    expect(current.slots.map((slot) => slot.shoot?.styling?.version)).toEqual([9, 3, 9, 8, 9]);
    for (const n of [0, 2, 4]) {
      expect(current.slots[n]!.shoot?.perspective).toBe(1);
      expect(prompt(current, n)).toContain('同一可见面');
      expect(prompt(current, n)).toContain('中长焦');
      expect(prompt(current, n)).not.toMatch(/轻微侧俯|近大远小|低视点贴近|上方斜向下拍/);
    }
    expect(prompt(current, 2)).toContain('约五成');
    expect(prompt(current, 2)).not.toContain('三分之一');
    for (const n of [1, 3]) expect(current.slots[n]!.shoot?.perspective).toBeUndefined();
    const route = retouchRoute(current, 'first');
    for (const n of [2, 3, 4]) expect(route.guided).not.toContain(current.slots[n]!.id);
    // Compare focus/lighting for the same reserved environment. New
    // automatic rotations can intentionally pick a different background.
    const arrangement = current.slots.map((s) => s.shoot!.environment);
    const old = stage('', warm, { styling: 8, arrangement });
    expect(retouchRoute(old, 'first').guided).toContain(old.slots[4]!.id);
    expect(prompt(current, 3)).toBe(prompt(old, 3));
  });
  it('projects a level elevation for the new whole views without turning the macro into a second cover', () => {
    for (const description of ['', '红色随行杯', '蓝色花瓶']) {
      const order = stage(description, warm, { styling: 9, perspective: 2 });
      for (const i of [0, 2, 4]) {
        expect(order.slots[i]!.shoot?.perspective, description).toBe(2);
        const text = prompt(order, i);
        expect(text).toContain('舍弃原片的俯拍透视');
        expect(text).toContain('十分之一');
        expect(text).toContain('同一可见面');
        expect(text).toContain('仅当实物为直立容器');
        expect(text).not.toContain('仅在已有外观证据允许时调整视角');
      }
      for (const i of [1, 3]) {
        expect(order.slots[i]!.shoot?.perspective).toBeUndefined();
        expect(prompt(order, i)).not.toContain('十分之一');
      }
      const preview = retouchPreview(order, 'first');
      expect(prompt(preview, 0)).toContain('舍弃原片的俯拍透视');
      expect(prompt(preview, 0)).not.toContain('保留轮廓、部件');
    }
    const original = stage('', warm, { styling: 9, perspective: 1 });
    expect(prompt(original, 0)).toContain('改变画幅占比只移远相机');
    expect(prompt(original, 0)).not.toContain('十分之一');
    for (const text of [
      '只换背景',
      '保持原机位',
      '特写杯盖',
      '倒置的杯子',
      '杯型耳环',
      '手表',
      '背面展示',
      '横放的水杯',
      '俯拍',
    ]) {
      const order = stage(text, warm, { styling: 9, perspective: 2 });
      expect(order.slots.map((_, i) => prompt(order, i)).join(''), text).not.toContain('十分之一');
    }
  });
  it('gives every role all 16 environments while protecting distinct families and prior choices', () => {
    const turns = Array.from({ length: 16 }, (_, start) => sequenceOf(start, [], 5, true));
    for (let i = 0; i < 5; i++) expect(new Set(turns.map((t) => t[i])).size).toBe(16);
    for (const [i, turn] of turns.entries()) {
      expect(turn[0]).toBe(i);
      expect(new Set(turn.map((n) => sceneFamilies[n])).size).toBe(5);
      const next = sequenceOf(i, turn, 5, true);
      expect(next.slice(1).some((n) => turn.includes(n))).toBe(false);
    }
  });
  it('binds physical room families to history, varying surface, light and scale without rewriting the sample', () => {
    const looks = new Set<string>(),
      surfaces = new Set<string>(),
      lights = new Set<string>(),
      fill = new Set<string>();
    for (let variant = 0; variant < 16; variant++) {
      const p = stage('', warm, { styling: 9, variant, avoidScenes: [] });
      const frames = [0, 2, 4].map((i) => shotCamera(p.brief, p.slots[i]!, p.slots).art);
      expect(new Set(frames.map((frame) => frame.name)).size).toBe(3);
      expect(new Set(frames.map((frame) => frame.scene)).size).toBe(3);
      looks.add(frames[0]!.name);
      surfaces.add(frames[1]!.surface);
      lights.add(frames[1]!.lighting);
      fill.add(frames[2]!.lighting);
      expect(frames[0]!.scene).not.toEqual(frames[2]!.scene);
      const next = stage('', bright, { styling: 9, variant, avoidScenes: [] });
      expect(shotCamera(next.brief, next.slots[0]!, next.slots).art.scene).not.toBe(frames[0]!.scene);
    }
    expect(looks.size).toBe(16);
    expect(surfaces.size).toBeGreaterThanOrEqual(10);
    expect(lights.size).toBeGreaterThanOrEqual(6);
    expect(fill.size).toBeGreaterThanOrEqual(4);
  });
  it.each(['不漏水的保温杯', '桌面杯，防漏锁扣', '红色保温杯，不烫手'])(
    'keeps product features out of location exclusions (%s)',
    (description) => {
      const p = stage(description, warm, { styling: 9 });
      expect(p.slots[2]!.shoot?.styling?.version).toBe(9);
      expect(p.slots[2]!.shoot?.perspective).toBe(1);
    },
  );
  it('retains a handle on its declared side without treating a toe or a label as a handle', () => {
    for (const orientation of ['handle-left', 'handle-right'] as const) {
      const p = stage('马克杯', warm, { styling: 9, orientation });
      for (const n of [0, 2]) {
        expect(p.slots[n]!.shoot?.perspective).toBe(1);
        expect(prompt(p, n)).toContain(orientation === 'handle-left' ? '杯柄在画面左侧' : '杯柄在画面右侧');
      }
    }
    for (const description of [
      '保持原角度',
      '平放的水杯',
      '不要俯拍，保持原机位',
      '鞋子',
      '包装盒',
      '背面展示',
      '俯拍',
      '只换背景',
      '不在桌上',
      '手表',
      '杯型耳环',
      '不锈钢杯垫',
    ]) {
      const p = stage(description, warm, { styling: 9 });
      expect(p.slots[2]!.shoot?.perspective, description).toBeUndefined();
    }
    for (const input of [
      dark,
      profile,
      { ...warm, geometry: { axis: 'vertical' as const, busy: true } },
      { ...warm, clarity: 'limited' as const },
    ]) {
      const p = stage('', input, { styling: 9 });
      expect(p.slots[2]!.shoot?.perspective).toBeUndefined();
    }
    const square = stage(
      '保温杯',
      { ...bright, geometry: { axis: 'balanced', busy: false } },
      { styling: 9 },
    );
    expect(square.slots[2]!.shoot?.perspective).toBe(1);
  });
  it('keeps uncertain samples in purpose-neutral settings and separates the look by the actual light, not a fixed scene', () => {
    const items = [warm, bright, dark, profile].map((x) => stage('', x, { variant: 12 }));
    const styles = items.map((p) => shotCamera(p.brief, p.slots[0]!, p.slots).art);
    expect(new Set(styles.map((x) => x.lighting + ' ' + x.scene)).size).toBe(items.length);
    for (const p of items) {
      expect(p.slots[0]!.shoot?.styling?.subject).toBe('unknown');
      for (let i = 0; i < p.slots.length; i++)
        expect(prompt(p, i)).not.toMatch(/体育场|跑道|球场|海滩|赛车场|地铁|厨房|化妆台/);
    }
    expect(prompt(items[2]!, 0)).toContain('洋红');
    expect(prompt(items[2]!, 0)).toContain('若实物是直立容器');
    expect(prompt(items[0]!, 0)).toContain('俯拍透视');
    expect(prompt(items[1]!, 0)).toContain('透射');
    expect(prompt(items[1]!, 0)).not.toContain('玻璃花瓶');
  });
  it('selects purpose from positive facts, respects visible orientation and leaves study and graphic views independent', () => {
    const mug = stage('随行杯，杯盖保持关闭', warm);
    const shoes = stage('只拍一只鞋，鞋头朝右，保留磨损。不要加水杯。', warm);
    expect(mug.slots[0]!.shoot?.styling?.subject).toBe('vessel');
    expect(shoes.slots[0]!.shoot?.styling?.subject).toBe('footwear');
    expect(stage('一只旧徒步鞋，保留磨损、鞋带和侧面细节', warm).slots[0]!.shoot?.styling?.subject).toBe(
      'footwear',
    );
    for (const words of [
      '单独杯盖',
      '随行杯套',
      '手表带',
      '水瓶形挂件',
      '马克杯图案的袜子',
      '鞋带单卖',
      '不是手表',
    ]) {
      expect(stage(words, warm).slots[0]!.shoot?.styling?.subject, words).toBe('unknown');
    }
    for (const text of ['装饰花瓶平放，保持横放', '随行杯放倒', '照原图俯拍', '横放']) {
      expect(prompt(stage(text, dark), 0)).not.toContain('若实物是直立容器');
      expect(prompt(stage(text, warm), 0)).not.toContain('舍弃原片的俯拍透视');
    }
    expect(prompt(shoes, 0)).not.toContain('直立容器');
    expect(prompt(shoes, 0)).toContain('鞋头');
    expect(prompt(mug, 0)).toContain('底缘');
    const r = retouchPreview(mug, 'first').retouch!;
    expect(r.guideSlotIds).toContain(mug.slots[2]!.id);
    expect(r.guideSlotIds).not.toContain(mug.slots[1]!.id);
    expect(r.guideSlotIds).not.toContain(mug.slots[3]!.id);
    expect(stage('不是手表，不要放入水杯', bright).slots[0]!.shoot?.styling?.subject).toBe('unknown');
    expect(stage('水杯和腕表各一个', bright, { pieces: 2 }).slots[0]!.shoot?.styling?.subject).toBe(
      'unknown',
    );
  });
  it('puts the new viewpoint first and keeps visible regular marks separate from claims about the product', () => {
    const next = stage('', warm, { styling: 2 });
    const proof = retouchPreview(next, 'first');
    expect(prompt(proof, 0)).toMatch(/^单幅.*镜头.*上缘/);
    expect(prompt(proof, 0)).toContain('一条窄边');
    expect(prompt(stage('', warm), 0)).not.toContain('一条窄边');
    const sample = { ...warm, marks: 8 };
    const measured = stage('', sample, { styling: 2 });
    expect(prompt(measured, 0)).toContain('8 个等距暗点');
    expect(prompt(measured, 0)).not.toMatch(/8 个孔|手表|腕带/);
    for (const p of [
      stage('', sample),
      stage('', sample, { styling: 2, pieces: 2 }),
      stage('', { ...sample, clarity: 'limited' }, { styling: 2 }),
    ]) {
      expect(prompt(p, 0)).not.toContain('等距暗点');
    }
    expect(prompt(stage('只拍横躺的棕色徒步鞋，鞋头朝右', warm, { styling: 2 }), 0)).toContain('侧躺');
    expect(prompt(stage('随行杯平放，保持原角度', dark, { styling: 2 }), 0)).not.toContain('一条窄边');
    expect(prompt(stage('不是水杯，取侧面', dark, { styling: 2 }), 0)).not.toContain('一条窄边');
    expect(prompt(stage('保持原图角度', warm, { styling: 2 }), 0)).not.toContain('一条窄边');
    expect(prompt(stage('', bright, { styling: 2 }), 2)).toContain('色块');
  });
  it('projects the actual camera on a single plane and keeps v2 receipts unchanged', () => {
    const diagonal = { ...profile, marks: 7 };
    const old = stage('', diagonal, { styling: 2 });
    const fresh = stage('', diagonal, { styling: 3 });
    expect(prompt(old, 0)).not.toContain('承托面铺满画面');
    for (const i of [0, 1]) {
      const p = prompt(fresh, i);
      expect(p).toContain('承托面铺满画面');
      expect(p).toContain('7 个等距暗点');
      expect(p).toContain('色块');
      expect(p).not.toMatch(/地平线|远处的大色块|三层真实|直立容器/);
    }
    expect(prompt(fresh, 3)).not.toContain('7 个等距暗点');
    expect(prompt(fresh, 0)).not.toEqual(prompt(fresh, 1));
  });
  it('keeps the visible side finish and moves the horizon for a distant shot only if supported', () => {
    for (const input of [bright, dark]) {
      const p = stage('', input, { styling: 3 });
      expect(prompt(p, 2)).toContain('光轴水平');
      expect(prompt(p, 2)).toContain('实物最长边占画幅约五成');
      for (const i of [0, 1, 2, 3, 4]) expect(prompt(p, i)).toContain('侧缘和明暗分界');
      for (const i of [1, 3]) expect(prompt(p, i)).not.toContain('光轴水平');
      expect(prompt(stage('', input, { styling: 2 }), 2)).not.toMatch(/光轴水平|侧缘和明暗分界/);
    }
    for (const p of [
      stage('横躺的随行杯', bright, { styling: 3 }),
      stage('保持原图角度', dark, { styling: 3 }),
      stage('只拍鞋头朝右的横躺徒步鞋', warm, { styling: 3 }),
      stage('', bright, { styling: 3, pieces: 2 }),
      stage('腕表', bright, { styling: 3 }),
    ])
      expect(prompt(p, 2)).not.toMatch(/光轴水平|盖体上表面/);
  });
  it('gives a fresh cover one background, including the wide shot, without overwriting an older order', () => {
    const spaces = new Set<string>();
    const detail = new Set<string>();
    const contradicted = /背景化为一整片|远处只剩|背景收成垂直线条|远处完全化成散景|背后留出大块没有纹理/;
    let legacyConflicts = 0;
    for (let e = 0; e < 16; e++) {
      const arrangement = Array.from({ length: 5 }, (_, i) => (e + i) % 16);
      const old = stage('', warm, { styling: 4, variant: e, arrangement });
      const next = stage('', warm, { styling: 5, variant: e, arrangement });
      if (contradicted.test(prompt(old, 0))) legacyConflicts++;
      const sample = prompt(retouchPreview(next, 'first'), 0);
      expect(sample).not.toMatch(contradicted);
      expect(sample).toContain('空间分界清晰可见');
      expect(sample).toContain('上缘只呈一条窄边');
      expect(prompt(next, 2)).toContain('空间分界清晰可见');
      expect(prompt(next, 2)).toContain('实物最长边占画幅约五成');
      expect(prompt(next, 2)).not.toMatch(/横带|远处完全化成散景/);
      expect(prompt(next, 3)).toContain('本张是局部特写');
      expect(prompt(next, 3)).not.toMatch(/自然接触|空间分界清晰可见|水平拍摄立面/);
      expect(prompt(next, 3)).toContain('不为取景补画');
      spaces.add(shotCamera(next.brief, next.slots[2]!, next.slots).art.scene);
      detail.add(shotCamera(next.brief, next.slots[3]!, next.slots).art.scene);
      expect(prompt(next, 1)).toBe(prompt(old, 1));
      expect(prompt(next, 4)).toBe(prompt(old, 4));
      expect(prompt(retouchPreview(next, 'reference'), 0)).toBe(prompt(retouchPreview(old, 'reference'), 0));
    }
    expect(legacyConflicts).toBeGreaterThan(0);
    expect(spaces.size).toBe(16);
    expect(detail.size).toBeGreaterThanOrEqual(4);
  });
  it('separates all sixteen actual detail lighting plans, retaining paid shots and the other cameras', () => {
    const lights = new Set<string>();
    const backdrops = new Set<string>();
    const oldLights = new Set<string>();
    const focuses: string[] = [];
    for (let e = 0; e < 16; e++) {
      const arrangement = [1, 2, 3, 0, 4].map((offset) => (e + offset) % 16);
      const order = { variant: arrangement[0]!, arrangement };
      const prev = stage('', warm, { ...order, styling: 5 });
      const fresh = stage('', warm, { ...order, styling: 6 });
      const detail = fresh.slots[3]!;
      expect(detail.shoot?.environment).toBe(e);
      expect(detail.shoot?.styling?.version).toBe(6);
      const camera = shotCamera(fresh.brief, detail, fresh.slots);
      expect(camera.macro).toBe(true);
      const text = prompt(fresh, 3);
      expect(text).toContain(camera.art.lighting);
      expect(text).toContain(camera.art.scene);
      expect(text).toContain('不为取景补画');
      expect(text).not.toMatch(/自然接触|空间分界清晰可见|水平拍摄立面/);
      oldLights.add(shotCamera(prev.brief, prev.slots[3]!, prev.slots).art.lighting);
      lights.add(camera.art.lighting);
      backdrops.add(camera.art.scene.split('。')[0]!);
      focuses.push(camera.art.detail!);
      for (const i of [0, 1, 2, 4]) {
        expect(fresh.slots[i]!.shoot).toEqual(prev.slots[i]!.shoot);
        expect(prompt(fresh, i)).toBe(prompt(prev, i));
      }
      const preview = retouchPreview(fresh, 'first');
      expect(prompt(preview, 0)).toEqual(prompt(retouchPreview(prev, 'first'), 0));
      expect(preview.retouch!.guideSlotIds).not.toContain(detail.id);
      const accepted = applyRetouch(preview, {
        taskId: crypto.randomUUID(),
        revision: 1,
        generationId: crypto.randomUUID(),
        selectionVersion: 1,
        referenceId: crypto.randomUUID(),
      });
      expect(accepted.slots[3]).toEqual(detail);
      expect(prompt(accepted, 3)).toEqual(text);
      expect(commercePlanSchema.safeParse(accepted).success).toBe(true);
      expect(() => retouchPreview(fresh, 'reference')).toThrow();
      const altered = structuredClone(fresh);
      altered.slots[3]!.shoot = prev.slots[3]!.shoot;
      expect(commercePlanSchema.safeParse(altered).success).toBe(false);
    }
    expect(oldLights.size).toBe(4);
    expect(lights.size).toBe(16);
    expect(backdrops.size).toBe(16);
    expect(focuses[0]).not.toEqual(focuses[12]);
    expect(focuses[2]).not.toEqual(focuses[14]);
  });
  it('keeps the seller’s lighting and does not exclude a close crop for a location outside that crop', () => {
    for (const words of [
      '保持光向',
      '自然光',
      '指定光型',
      '保留光位',
      '光比不变',
      '保持自然光',
      '不要逆光',
      '指定光线',
      '灯光不变',
      '保持原光照',
      'keep original light',
      'fixed lighting',
    ]) {
      const p = stage(words, warm, { styling: 6 });
      const shot = shotCamera(p.brief, p.slots[3]!, p.slots);
      expect(prompt(p, 3)).toContain(words);
      expect(shot.art.lighting).toBe('');
      expect(shot.art.scene).not.toMatch(/投影|亮缝|色块|掠光|斜光/);
    }
    const p = stage('不要展台', warm, { styling: 6, variant: 11, arrangement: [11, 12, 13, 14, 15] });
    expect(prompt(p, 3)).toContain('不为取景补画');
    expect(prompt(p, 3)).not.toContain('避开指定禁用的实景');
  });
  it('does not silently upgrade a seller-selected crop or an ineligible study when recognizing light requests', () => {
    for (const words of [
      '指定光线，商品靠左',
      '保持原光照，按原图角度',
      '实物占画面四成，光线不变',
      '不要动构图',
      '请对准现有图案局部特写',
    ]) {
      const old = stage(words, warm, { styling: 5 });
      const next = stage(words, warm, { styling: 6 });
      expect(
        next.slots.map((s) => s.shoot),
        words,
      ).toEqual(old.slots.map((s) => s.shoot));
      expect(prompt(next, 3)).toBe(prompt(old, 3));
    }
  });
  it('projects light in the existing background only, keeping the fifth-edition close-up and its main light', () => {
    const scenes = new Set<string>();
    const names = new Set<string>();
    const colors: string[] = [];
    for (let e = 0; e < 16; e++) {
      const arrangement = Array.from({ length: 5 }, (_, i) => (e + i + 13) % 16);
      const order = { variant: arrangement[0], arrangement };
      const old = stage('', warm, { ...order, styling: 5 });
      const rooms = stage('', warm, { ...order, styling: 7 });
      const current = stage('', warm, { ...order, styling: 8 });
      const detail = current.slots[3]!;
      expect(current.slots.map((s) => s.shoot?.styling?.version)).toEqual([7, 3, 7, 8, 7]);
      expect(detail.shoot!.environment).toBe(e);
      const v5 = shotCamera(old.brief, old.slots[3]!, old.slots);
      const v8 = shotCamera(current.brief, detail, current.slots);
      expect(v8.macro).toBe(true);
      expect(v8.art.detail).toBe(v5.art.detail);
      expect(v8.art.frame).toBe(v5.art.frame);
      expect(v8.art.lighting).toBe(v5.art.lighting);
      expect(v8.art.scene).toContain('已有的背景');
      expect(v8.art.name).toMatch(/^局部/);
      expect(settingLabel(e, detail.shoot)).toBe(v8.art.name);
      expect(describeShot(detail.shoot!).scene).toBe(v8.art.scene);
      const strip = (s: string) => s.replace(/^风格方向：.*$/mu, '');
      expect(strip(prompt(current, 3))).toEqual(strip(prompt(old, 3)));
      expect(prompt(current, 3)).not.toBe(prompt(rooms, 3));
      for (const j of [0, 1, 2, 4]) expect(prompt(current, j)).toBe(prompt(rooms, j));
      const preview = retouchPreview(current, 'first');
      expect(preview.retouch?.guideSlotIds).toEqual([current.slots[4]!.id]);
      expect(commercePlanSchema.safeParse(preview).success).toBe(true);
      expect(() => retouchPreview(current, 'reference')).toThrow(/首张/);
      scenes.add(v8.art.scene);
      names.add(v8.art.name);
      colors.push(v8.art.scene.match(/背景明暗层次参考([^，]+)/u)![1]!);
    }
    expect(scenes.size).toBe(16);
    expect(names.size).toBe(16);
    expect(colors[0]).not.toBe(colors[12]);
    expect(colors[2]).not.toBe(colors[14]);
  });
  it('leaves locked, manually directed, grouped and uncertain close-ups untouched', () => {
    const recipe = (mutate: (p: ReturnType<typeof listing>, d: DirectionPlan) => void) => {
      const p = stage('', warm, { styling: 7 });
      const d = p.editor!.direction!;
      mutate(p, d);
      const s = p.slots[3]!;
      const before = planShot(p, s, 3);
      d.styling = 8;
      expect(planShot(p, s, 3)).toEqual(before);
    };
    recipe((p) => {
      p.brief.facts = '禁止窗影';
    });
    recipe((p) => {
      p.brief.description = '指定原有光线';
    });
    recipe((p) => {
      p.brief.visualStrategy = '近摄保留原构图';
    });
    recipe((p) => {
      p.slots[3]!.instruction = '特写盖沿';
    });
    recipe((p, d) => {
      d.override = { [p.slots[3]!.id]: 13 };
    });
    recipe((p, d) => {
      d.edited = [p.slots[3]!.id];
    });
    recipe((p, d) => {
      d.inputs.push({ ...d.inputs[0]!, id: crypto.randomUUID(), role: 'supplement' });
    });
    recipe((_, d) => {
      d.inputs[0]!.view = 'back';
    });
    recipe((_, d) => {
      d.inputs[0]!.region = { x: 0, y: 0, w: 0.5, h: 0.5 };
    });
    recipe((_, d) => {
      d.inputs[0]!.profile = { ...warm, geometry: undefined };
    });
    recipe((_, d) => {
      d.inputs[0]!.profile = { ...warm, geometry: { ...warm.geometry!, busy: true } };
    });
    recipe((_, d) => {
      d.inputs[0]!.profile = dark;
    });
    recipe((_, d) => {
      d.inputs[0]!.profile = { ...warm, clarity: 'limited' };
    });
    recipe((_, d) => {
      d.pieces = 2;
    });
    recipe((_, d) => {
      d.keepMood = false;
    });
    recipe((_, d) => {
      d.creativeMain = false;
    });
    recipe((_, d) => {
      d.manual = true;
    });
    recipe((_, d) => {
      d.orientation = 'handle-left';
    });
    const p = stage('', warm, { styling: 8 });
    p.slots[0]!.shoot!.styling!.version = 8;
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
  });
  it('separates an automatic long shot from the approved first frame while keeping original detail evidence', () => {
    const rooms = new Set<string>();
    const covers = new Set<string>();
    const lights = new Set<string>();
    for (let i = 0; i < 16; i++) {
      const arrangement = Array.from({ length: 5 }, (_, j) => (i + j) % 16);
      const prev = stage('', warm, { styling: 5, variant: i, arrangement });
      const next = stage('', warm, { styling: 7, variant: i, arrangement });
      const preview = retouchPreview(next, 'first');
      expect(commercePlanSchema.safeParse(preview).success).toBe(true);
      expect(next.slots.map((s) => s.shoot?.styling?.version)).toEqual([7, 3, 7, 5, 7]);
      const [cover, , wide, , balance] = next.slots.map((s) => shotCamera(next.brief, s, next.slots));
      expect(prompt(preview, 0)).toContain('上缘只呈一条窄边');
      expect(prompt(preview, 0)).toContain('完整实物占可用画幅');
      expect(prompt(next, 2)).toContain('实物最长边占画幅约三分之一');
      expect(prompt(next, 2)).toContain('光轴水平');
      expect(prompt(next, 2)).toContain('接触阴影');
      expect(wide!.art.lighting).not.toBe(cover!.art.lighting);
      expect(balance!.art.scene).not.toBe(wide!.art.scene);
      expect(wide!.art.scene).not.toBe(cover!.art.scene);
      expect(preview.retouch?.guideSlotIds).toEqual([next.slots[4]!.id]);
      expect(retouchPreview(prev, 'first').retouch?.guideSlotIds).toContain(prev.slots[2]!.id);
      expect(prompt(next, 1)).toBe(prompt(prev, 1));
      expect(prompt(next, 3)).toBe(prompt(prev, 3));
      expect(() => retouchPreview(next, 'reference')).toThrow(/首张/);
      covers.add(cover!.art.scene);
      rooms.add(wide!.art.scene);
      lights.add(wide!.art.lighting);
    }
    expect(covers.size).toBe(16);
    expect(rooms.size).toBe(16);
    expect(lights.size).toBeGreaterThanOrEqual(4);
  });
  it('does not merge distinct history reservations when a different sample calls for different lighting', () => {
    const names = new Map<number, string>();
    for (let i = 0; i < 16; i++) {
      const arrangement = Array.from({ length: 5 }, (_, j) => (i + j) % 16);
      const p = stage('', i % 2 ? warm : bright, { styling: 7, variant: i, arrangement });
      for (const index of [0, 2, 4]) {
        const s = p.slots[index]!;
        const name = shotCamera(p.brief, s, p.slots).art.name;
        const key = s.shoot!.environment;
        if (names.has(key)) expect(name).toBe(names.get(key));
        names.set(key, name);
      }
    }
    expect(new Set(names.values()).size).toBe(16);
  });
  it('uses photograph-specific geometry and lighting without guessing a use or accepting a forged location', () => {
    const shots = [warm, bright, { ...warm, geometry: { axis: 'horizontal' as const, busy: false } }].map(
      (photo) => {
        const p = stage('', photo, { styling: 7 });
        const s = p.slots[2]!;
        expect(s.shoot?.styling?.subject).toBe('unknown');
        const art = shotCamera(p.brief, s, p.slots).art;
        s.shoot!.styling!.version = 5;
        expect(commercePlanSchema.safeParse(p).success).toBe(false);
        return art;
      },
    );
    expect(new Set(shots.map((x) => x.scene)).size).toBe(3);
    expect(new Set(shots.map((x) => x.lighting)).size).toBeGreaterThan(1);
    expect(prompt(stage('随行杯', warm, { styling: 7 }), 2)).toContain('口沿和底缘');
  });
  it.each(['不锈钢随行杯', '一只棕色徒步鞋', '红色台灯', '不粘锅', '一只不锈钢保温杯'])(
    'recognizes an ordinary product name without treating it as a constraint (%s)',
    (name) => {
      const p = stage(name, warm, { styling: 7 });
      expect(p.slots[0]!.shoot!.styling?.version).toBe(7);
      expect(p.slots[2]!.shoot!.styling?.version).toBe(7);
    },
  );
  it('keeps studio seven off a prescribed location, light, orientation, scale or framing', () => {
    for (const words of [
      '请保留原姿态',
      '商品横放',
      '微俯视',
      '不改光线',
      '在森林中',
      '不要弧墙',
      '保留原有台面',
      '只取鞋头向右的棕色旧徒步鞋，保留磨损',
      'on the beach',
      'natural light only',
      'no windows',
      'subject centered',
      '一只鞋只用窗光',
      '不锈钢杯不要出现水面',
      '沙滩日落，橙色太阳',
      '摆在咖啡店',
      '厨房水槽边',
      '纯黑底',
      '复古海报',
      '红色台灯下摆拍',
      'beach at sunset',
      'marble countertop',
      'vintage sepia',
    ]) {
      const next = stage(words, warm, { styling: 7 });
      const prev = stage(words, warm, { styling: 5 });
      expect(next.slots.map((s) => s.shoot?.styling)).toEqual(prev.slots.map((s) => s.shoot?.styling));
      for (let i = 0; i < 5; i++) expect(prompt(next, i)).toBe(prompt(prev, i));
    }
  });
  it('leaves seller constraints, limited, angled and night scenes intact in the new set', () => {
    for (const [words, photo, opts] of [
      ['', dark, {}],
      ['', { ...warm, clarity: 'limited' }, {}],
      ['', { ...warm, geometry: { axis: 'diagonal', busy: false } }, {}],
      ['', warm, { manual: true }],
      ['', warm, { keepMood: false }],
      ['', warm, { pieces: 2 }],
      ['保持原构图，按原图俯拍，背景白色', warm, {}],
      ['指定灯光与固定场景', warm, {}],
      ['商品横放，镜头垂直俯拍', warm, {}],
    ] as const) {
      const previous = stage(words, photo, { styling: 4, ...opts });
      const next = stage(words, photo, { styling: 5, ...opts });
      const fresh = stage(words, photo, { styling: 6, ...opts });
      const latest = stage(words, photo, { styling: 7, ...opts });
      for (let n = 0; n < 5; n++) {
        expect(prompt(next, n)).toBe(prompt(previous, n));
        expect(prompt(fresh, n)).toBe(prompt(next, n));
        expect(prompt(latest, n)).toBe(prompt(next, n));
      }
    }
  });
  it('keeps an automatic separate proof neutral while protecting the edge and the actual support', () => {
    const goal = stage('', warm, { styling: 4 });
    const clean = retouchPreview(goal, 'reference');
    expect(prompt(clean, 0)).toContain('侧缘连续的明暗分界');
    expect(prompt(clean, 0)).toContain('同一视点');
    expect(prompt(clean, 0)).not.toMatch(/外景布置|只改变布景|盖面|拱门|椭圆杯口/);
    expect(clean.slots[0]?.referenceIds).toEqual(goal.brief.productReferenceIds);
    expect(prompt(retouchPreview(goal, 'first'), 0)).not.toContain('侧缘连续的明暗分界');
    expect(prompt(retouchPreview(goal, 'reference', undefined, undefined, 2), 0)).not.toContain(
      '侧缘连续的明暗分界',
    );
    const old = retouchPreview(stage('', warm, { styling: 3 }), 'reference');
    expect(prompt(old, 0)).not.toContain('侧缘连续的明暗分界');
    const chosen = retouchPreview(stage('按原图拍摄', warm, { styling: 4 }), 'reference');
    expect(prompt(chosen, 0)).not.toContain('侧缘连续的明暗分界');
  });
  it('gives automatic whole product covers a visible setting using the actual sample and reserved space', () => {
    const scenes = new Set<string>();
    for (let e = 0; e < 16; e++) {
      const assignment = [e, (e + 1) % 16, (e + 2) % 16, (e + 3) % 16, (e + 4) % 16];
      const cover = (sample: SampleProfile) => {
        const p = stage('', sample, {
          styling: 4,
          variant: e,
          arrangement: assignment,
        });
        const shot = p.slots[0]!;
        const art = shotCamera(p.brief, shot, p.slots).art;
        expect(shot.shoot!.environment).toBe(e);
        expect(prompt(p, 0)).toContain(art.scene);
        expect(prompt(p, 0)).toContain('只改变布景');
        expect(prompt(p, 0)).not.toMatch(/运动场|厨房|登山|喝水|道具瓶/);
        return art;
      };
      const a = cover(warm),
        b = cover(bright);
      expect(a.scene).not.toBe(b.scene);
      scenes.add(a.scene);
    }
    expect(scenes.size).toBe(16);
  });
  it('preserves paid v3 scene wording and the existing locked, graphic, night and limited views', () => {
    for (const [words, sample, opts] of [
      ['', dark, {}],
      ['', { ...bright, clarity: 'limited' }, {}],
      ['', profile, {}],
      ['', bright, { creativeMain: false }],
      ['', warm, { pieces: 2 }],
      ['', bright, { manual: true }],
      ['', warm, { keepMood: false }],
      ['背景固定为白色', bright, {}],
      ['放在窗边拍摄，商品横放，镜头垂直俯拍', warm, {}],
      ['不要换背景，保持原构图', bright, {}],
      ['手表平铺，俯拍', warm, {}],
      ['照原图拍摄，光影不变', warm, {}],
    ] as const) {
      const make = (styling: 3 | 4) => stage(words, sample, { ...opts, styling });
      expect(prompt(make(4), 0), words).toBe(prompt(make(3), 0));
    }
    const diagonal = {
      ...bright,
      geometry: { axis: 'diagonal' as const, busy: false },
    };
    expect(stage('', diagonal, { styling: 4 }).slots[0]?.shoot).toEqual(
      stage('', diagonal, { styling: 3 }).slots[0]?.shoot,
    );
    const earlier = stage('', warm, { styling: 3 });
    const current = stage('', warm, { styling: 4 });
    expect(prompt(earlier, 0)).not.toContain('只改变布景');
    expect(prompt(current, 0)).not.toBe(prompt(earlier, 0));
    expect(prompt(current, 0)).toContain('上缘只呈一条窄边');
    for (let i = 1; i < 5; i++) expect(prompt(current, i)).toBe(prompt(earlier, i));
  });
  it('separates the supporting edge from a second sole on a side-lying shoe', () => {
    const request = '只取鞋头朝右横躺的一只旧徒步鞋，保留磨损和鞋带';
    const laid = stage(request, warm, { styling: 4 });
    expect(prompt(laid, 0)).toContain('同一个侧滚角');
    expect(prompt(laid, 0)).not.toContain('盖体上表面');
    expect(prompt(stage('一只鞋子', warm, { styling: 4 }), 0)).not.toContain('同一个侧滚角');
    expect(prompt(stage('运动鞋不要横躺', warm, { styling: 4 }), 0)).not.toContain('同一个侧滚角');
    expect(prompt(stage(request, warm, { styling: 3 }), 0)).not.toContain('同一个侧滚角');
  });
  it('does not attach an invented location to fixed settings or force the camera on a flat lay', () => {
    const p = stage('放在窗边拍摄，商品横放，镜头垂直俯拍', warm);
    expect(p.slots[0]!.shoot?.styling).toBeUndefined();
    expect(prompt(p, 0)).not.toContain('直立容器');
    const w = stage('器皿', warm, { creativeMain: false });
    expect(w.slots[0]!.shoot?.styling).toBeUndefined();
    expect(w.slots[0]!.shoot?.source).toBe('white');
    const old = listing({ cameraVersion: 4, perspective: 1 });
    expect(old.slots.every((s) => !s.shoot?.styling)).toBe(true);
    const edited = structuredClone(w);
    edited.slots[1]!.shoot!.styling!.subject = 'wrist';
    expect(commercePlanSchema.safeParse(edited).success).toBe(false);
  });
});
