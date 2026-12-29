import { describe, it, expect } from 'vitest';
import {
  commercePlanSchema,
  compileCommerceSlot,
  type SampleProfile,
  type CommercePlan,
  differentDimensions,
} from '@zimage/domain';
import { buildPlan, formProblem } from '@/features/commerce/workbench/plans';
import { refPhoto, detailPreset, fromTask } from '@/features/commerce/workbench/draft';
import { draft, completed, id } from './workbench-fixtures';

const profile = (patch: Partial<SampleProfile>): SampleProfile => ({
  version: 1,
  fingerprint: '0'.repeat(32),
  structure: 'c38181c1c1c3c3ff',
  tone: 'warm',
  ground: 'light',
  light: 'mid',
  clarity: 'usable',
  angle: 'even',
  contrast: 'high',
  palette: ['703030'],
  ...patch,
});
const prompts = (p: CommercePlan) =>
  p.slots.map((s) => compileCommerceSlot(p.brief, s, p.templateId, p.slots));
function withSample(p: Partial<SampleProfile> = {}) {
  const d = draft();
  d.description = '';
  d.photos[0]!.report = { profile: profile(p), recent: [], historyAvailable: true };
  return d;
}

describe('sample-driven creative planning', () => {
  it('A/B/J change more than color and distinguish every creative shot, even when descriptions are empty', () => {
    const plans = [
      {},
      { tone: 'cool', light: 'bright' },
      { tone: 'neutral', ground: 'mixed', structure: 'fffc3f0f40000000' },
    ].map((p) => buildPlan(withSample(p as Partial<SampleProfile>)));
    for (const p of plans) {
      for (const [i, a] of p.slots.entries()) {
        expect(a.shoot?.version).toBe(2);
        for (const b of p.slots.slice(0, i))
          expect(differentDimensions(a.shoot!, b.shoot!).length).toBeGreaterThanOrEqual(2);
      }
      expect(prompts(p).join('')).not.toMatch(
        /两级错位|窗边的光|左侧中段|成年人自然示范|暖色柔光|一键开盖|保温/,
      );
    }
    for (let i = 0; i < 5; i++) {
      for (const [index, p] of plans.entries())
        for (const q of plans.slice(index + 1))
          expect(differentDimensions(p.slots[i]!.shoot!, q.slots[i]!.shoot!).length).toBeGreaterThanOrEqual(
            2,
          );
    }
  });
  it('D/W/V avoids three recent variants, preserves intentional dark lighting and locks replay', () => {
    const d = withSample({
      tone: 'cool',
      ground: 'dark',
      light: 'low',
      palette: ['101050', '101030', '103070'],
    });
    const history = d.photos[0]!.report!.recent;
    for (let i = 0; i < 4; i++) {
      const p = buildPlan(d),
        variant = p.editor!.direction!.variant;
      expect(history).not.toContain(variant);
      expect(prompts(p).every((t) => t.includes('低调') && t.includes('边缘光'))).toBe(true);
      const again = buildPlan(fromTask(completed(d), 'adjust'));
      expect(again.slots).toEqual(p.slots);
      history.push(variant);
    }
  });
  it('does not inject a conflicting theme or a hidden capability into a low-evidence sample', () => {
    const d = withSample({ clarity: 'limited' });
    d.description = '鞋头朝画面右侧的一只棕色旧徒步鞋，无人，禁止白底。';
    const p = buildPlan(d);
    for (const t of prompts(p)) {
      expect(t).toContain('鞋头在画面右侧');
      expect(t).toContain('无人');
      expect(t).not.toMatch(/上脚|实际使用|成年人|微距|纯白/);
    }
    d.creativeMain = false;
    expect(formProblem(d)).toMatch(/白底/);
    d.creativeMain = true;
    d.orientation = 'toe-left';
    expect(() => buildPlan(d)).toThrow(/朝向/);
  });
  it('H/K automatic A+ has no generated claims, uses separate layouts and shares module intent on both canvases', () => {
    const d = draft('detail');
    d.description = '红色随行杯，深色杯盖，盖侧有黑色按钮。';
    d.detail.advanced = true;
    d.detail.modules = detailPreset(4);
    const p = buildPlan(d);
    expect(new Set(p.slots.slice(0, 4).map((s) => s.shoot?.layout)).size).toBeGreaterThan(2);
    for (let i = 0; i < 4; i++) expect(p.slots[i]?.shoot).toEqual(p.slots[i + 4]?.shoot);
    expect(
      prompts(p).every((t) => t.includes('不添加') && !/一句具体短标题|一键|保温|左侧中段|臆造功能/.test(t)),
    ).toBe(true);
    p.slots[4]!.exactText = '错误';
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
  });
  it('G/I retains only the assigned source with no invented product, and differentiates faithful from style', () => {
    const d = draft('clone', 2);
    const p = buildPlan(d);
    expect(prompts(p).every((t) => t.includes('唯一') && t.includes('构图'))).toBe(true);
    d.photos.unshift(refPhoto(id(), 'product'));
    d.clone.mode = 'faithful';
    expect(prompts(buildPlan(d)).every((t) => t.includes('高度复刻') && t.includes('第2张'))).toBe(true);
  });
  it('does not accept forged scene choices or footage, and preserves user choices on recommendation changes', () => {
    const d = withSample();
    const p = buildPlan(d);
    p.slots[0]!.shoot!.light = (p.slots[0]!.shoot!.light + 1) % 16;
    expect(commercePlanSchema.safeParse(p).success).toBe(false);
    d.set.mode = 'custom';
    d.set.source = 'custom';
    d.set.prompt = '夜晚霓虹，禁止白底，不要展台，不出现人。';
    d.set.edits.custom = ['低机位，杯子居右'];
    const prompt = prompts(buildPlan(d))[0]!;
    expect(prompt).toMatch(/右侧|右三分/);
    expect(prompt).not.toMatch(/45°|纯白|浅色石台/);
  });
});

describe('约束优先和可核对的成片计划', () => {
  it('uses the measured photo mood in the compiled direction even for a manually tied variant', () => {
    const a = withSample({ tone: 'warm', light: 'bright', palette: ['b03030'] });
    const b = withSample({ tone: 'cool', light: 'bright', palette: ['104090'] });
    a.variant = b.variant = 2;
    expect(prompts(buildPlan(a))[0]).not.toEqual(prompts(buildPlan(b))[0]);
    expect(prompts(buildPlan(b))[0]).not.toContain('104090');
    a.keepMood = b.keepMood = false;
    expect(prompts(buildPlan(a))[0]).toEqual(prompts(buildPlan(b))[0]);
  });
  it('never rotates an unrequested white set or stand into a recommended plan', () => {
    for (const sceneIndex of [1, 2, 3]) {
      const d = withSample();
      Object.assign(d.set, { mode: 'custom', count: 4, sceneIndex, source: 'recommended' });
      d.description = '不要展台，禁止白底。';
      const p = buildPlan(d);
      expect(p.slots.every((s) => !s.role.includes('白底'))).toBe(true);
      expect(prompts(p).join('')).not.toMatch(/浅色石台|纯白背景|白底主图/);
    }
    const d = withSample();
    Object.assign(d.set, { mode: 'custom', count: 4, sceneIndex: 0, source: 'recommended' });
    d.description = '禁止白底';
    expect(() => buildPlan(d)).toThrow(/白底/);
    d.description = '';
    expect(prompts(buildPlan(d)).filter((t) => /纯白/.test(t))).toHaveLength(1);
  });
  it('respects user camera instructions, explicit single-item close-ups, and does not amplify negations', () => {
    const d = withSample();
    Object.assign(d.set, { mode: 'custom', count: 3, source: 'custom', prompt: '只拍原物，不要额外道具' });
    d.photos[0]!.pieces = 1;
    d.set.edits.custom = ['杯子置于木长凳的左侧，侧拍', '工业特写，放大可见按钮', '低机位，杯子完整居右'];
    const [left, detail, low] = prompts(buildPlan(d));
    expect(left).toContain('左侧约三分之一');
    expect(detail).toContain('本张是局部特写');
    expect(low).toContain('右侧约三分之二');
    expect(low).not.toContain('取景：');
    d.set.edits.custom = ['不要微距，产品全貌', '正上方俯拍、低机位'];
    expect(() => buildPlan(d)).toThrow(/机位|视角/);
    d.set.edits.custom = ['不要微距，产品全貌'];
    expect(prompts(buildPlan(d))[0]).not.toContain('本张是局部特写');
  });
  it('distinguishes a duplicate explicit request from a generated alternative', () => {
    const d = withSample();
    Object.assign(d.set, { mode: 'custom', source: 'custom', count: 2, prompt: '蓝色夜晚' });
    d.set.edits.custom = ['完全相同的全景', '完全相同的全景'];
    expect(() => buildPlan(d)).toThrow(/重复|相同/);
  });
});
it('separates night locations and light across all variants, never requests an overall silhouette as a close-up', () => {
  for (let v = 0; v < 16; v++) {
    const d = withSample({ light: 'low', ground: 'dark' });
    d.variant = v;
    const all = prompts(buildPlan(d));
    expect(new Set(all.map((p) => p.match(/风格方向：([^。]+)/)?.[1])).size).toBe(5);
    expect(all[3]).not.toMatch(/视觉重点是整体|视觉重点是完整/);
    expect(all.every((p) => p.includes('低调暗场'))).toBe(true);
  }
});
it('anchors A+ photography in confirmed structure rather than typesetting suggested marketing text', () => {
  const d = draft('detail');
  d.description = '红色随行杯，深色杯盖，盖侧有黑色按钮。';
  d.detail.modules = detailPreset(4);
  const p = prompts(buildPlan(d));
  expect(p[1]).toContain('局部焦点是「深色杯盖」');
  expect(p[2]).toContain('对应可见结构「盖侧有黑色按钮」');
  expect(p[0]).toContain('同系列');
});

describe('各张可见构图与近期实拍去重', () => {
  it('skips an earlier accessory scene as a new hero and diversifies the whole plan', () => {
    const d = withSample({ geometry: { axis: 'vertical', busy: false } });
    const report = d.photos[0]!.report!;
    report.recent = [4];
    report.usedScenes = [4, 9, 14, 3, 8];
    const plan = buildPlan(d),
      shots = plan.slots.map((s) => s.shoot!);
    expect(shots.every((s) => !report.usedScenes!.includes(s.environment))).toBe(true);
    expect(new Set(shots.map((s) => s.environment))).toHaveLength(5);
    expect(new Set(shots.map((s) => s.staging?.kind))).toHaveLength(5);
    const all = prompts(plan);
    expect(all[1]).toContain('俯视');
    expect(all[2]).toContain('环境占画面');
    expect(all[3]).toContain('本张是局部特写');
    expect(all[4]).toContain('视觉平衡');
    expect(buildPlan(fromTask(completed(d), 'adjust')).slots).toEqual(plan.slots);
    d.alternatives = { [plan.slots[2]!.id]: 7 };
    const moved = buildPlan(d);
    expect(moved.slots.filter((_, i) => i !== 2)).toEqual(plan.slots.filter((_, i) => i !== 2));
  });
  it('steers a sloping source away from repeated diagonal poses unless direction is locked', () => {
    const d = withSample({ geometry: { axis: 'diagonal', busy: false } });
    expect(prompts(buildPlan(d))[1]).toContain('长边与画面下沿平行');
    d.description = '保持原图角度，禁止旋转。';
    expect(prompts(buildPlan(d)).join('')).not.toContain('长边与画面下沿平行');
    d.description = '鞋头朝右，鞋跟朝左。';
    expect(prompts(buildPlan(d)).join('')).not.toContain('旋转主体');
    d.description = '';
    d.set.edits.listing[1] = '正面平视近景，构图居中';
    expect(prompts(buildPlan(d))[1]).not.toContain('俯视');
  });
  it('does not run out of plans or choose the same setting in one plan when history is full', () => {
    for (let variant = 0; variant < 16; variant++) {
      const d = withSample();
      d.variant = variant;
      d.photos[0]!.report!.usedScenes = Array.from({ length: 16 }, (_, i) => i);
      const plan = buildPlan(d);
      expect(new Set(plan.slots.map((s) => s.shoot!.environment))).toHaveLength(5);
    }
  });
});

it('prefers visible details and scale changes in compact studio sets, respects night palettes and locked scenes', () => {
  const d = withSample({
    light: 'low',
    ground: 'dark',
    tone: 'cool',
    palette: ['101050', '101030', '103070'],
  });
  d.set.mode = 'compact';
  const p = buildPlan(d);
  const text = prompts(p);
  expect(text[1]).toContain('本张是局部特写');
  expect(text[2]).toContain('环境占画面');
  expect(text.every((t) => t.includes('深蓝'))).toBe(true);
  d.description = '必须完整全身入镜';
  expect(prompts(buildPlan(d)).join('')).not.toContain('本张是局部特写');
  d.description = '不要夜景，必须白天';
  expect(prompts(buildPlan(d)).join('')).not.toContain('深蓝暗场');
});
it('uses an unseen environment per group and per shot when a same-color batch fits', async () => {
  const d = withSample();
  d.set.mode = 'compact';
  d.photos.push({ ...refPhoto(id(), 'product', 1), report: d.photos[0]!.report });
  const { splitProducts } = await import('@/features/commerce/workbench/groups');
  for (let variant = 0; variant < 8; variant++) {
    for (const ph of d.photos) ph.report!.usedScenes = [variant, (variant + 1) % 16];
    const environments = splitProducts(d).flatMap((child) =>
      buildPlan(child).slots.map((s) => s.shoot!.environment),
    );
    expect(new Set(environments)).toHaveLength(6);
  }
});

it('keeps earlier compact camera plans readable after introducing an optional detail study', () => {
  const d = withSample();
  d.set.mode = 'compact';
  const t = completed(d);
  const previous = structuredClone(t);
  delete previous.editor!.direction!.cameraVersion;
  previous.slots.forEach((s) => {
    if (s.shoot?.staging) delete s.shoot.staging.revision;
  });
  previous.slots[1]!.shoot!.staging!.kind = 'graphic';
  expect(commercePlanSchema.safeParse(previous).success).toBe(true);
  const restored = buildPlan(fromTask(previous, 'adjust'));
  expect(restored.slots).toEqual(previous.slots);
  expect(prompts(restored)[1]).not.toContain('本张是局部特写');
  expect(prompts(restored)[1]).toContain('允许平放');
  expect(prompts(restored)[1]).not.toContain('只以光影和纹理暗示');
  const originalStudy = structuredClone(t);
  originalStudy.editor!.direction!.cameraVersion = 2;
  originalStudy.slots.forEach((s) => {
    if (s.shoot?.staging) delete s.shoot.staging.revision;
  });
  const restoredStudy = buildPlan(fromTask(originalStudy, 'adjust'));
  expect(restoredStudy.slots).toEqual(originalStudy.slots);
  expect(prompts(restoredStudy)[1]).toContain('最有辨识度的一个部件');
  expect(prompts(t)[1]).toContain('本张是局部特写');
});

it('R uses the reference lighting with a new spatial composition, leaving Q and explicitly locked framing alone', () => {
  const d = draft('clone', 2);
  d.photos.unshift(refPhoto(id(), 'product', 0));
  d.clone.mode = 'style';
  const styled = buildPlan(d);
  expect(styled.slots.map((s) => s.shoot!.staging?.kind)).toEqual(['context', 'balance']);
  expect(prompts(styled)[0]).toContain('环境占画面');
  expect(prompts(styled)[1]).toContain('视觉平衡');
  d.clone.common = '保持原图构图，完整居中';
  expect(prompts(buildPlan(d)).join()).not.toMatch(/环境占画面|视觉平衡|重新构图/);
  d.clone.common = '';
  d.clone.mode = 'faithful';
  expect(buildPlan(d).slots.every((s) => !s.shoot!.staging)).toBe(true);
});
it('F makes different fixed-background camera intentions visible in the actual plan', () => {
  const d = withSample();
  d.set.mode = 'custom';
  d.set.count = 4;
  d.set.source = 'background';
  d.photos.push(refPhoto(id(), 'background'));
  const p = buildPlan(d);
  expect(p.slots.map((s) => s.role)).toEqual(['场景全貌', '环境远景', '可见细节', '俯视与光影']);
  expect(prompts(p)[3]).toContain('大角度俯视');
  expect(prompts(p).every((t) => t.includes('禁止替换空间'))).toBe(true);
  expect(buildPlan(fromTask(completed(d), 'adjust')).slots).toEqual(p.slots);
});
it('reserves every scene of a newly split set, and prevents same-role conflicts even after 16 locations', async () => {
  const { splitProducts } = await import('@/features/commerce/workbench/groups');
  const d = withSample();
  d.photos = Array.from({ length: 6 }, (_, i) => ({
    ...refPhoto(id(), 'product', i),
    report: d.photos[0]!.report,
  }));
  const children = splitProducts(d);
  const ordered = children.slice().sort((a, b) => a.photos[0]!.key.localeCompare(b.photos[0]!.key));
  const sequences = ordered.map((c) => buildPlan(c).slots.map((s) => s.shoot!.environment));
  expect(new Set(sequences.slice(0, 3).flat())).toHaveLength(15);
  for (let i = 0; i < 5; i++) expect(new Set(sequences.map((row) => row[i]))).toHaveLength(6);
  const reverse = splitProducts({ ...d, photos: [...d.photos].reverse() }).reverse();
  expect(reverse.map((c) => buildPlan(c).slots.map((s) => s.shoot))).toEqual(
    children.map((c) => buildPlan(c).slots.map((s) => s.shoot)),
  );
});
it('K keeps the same background family over A+ modules without repeating the framing', () => {
  const d = draft('detail');
  d.detail.modules = detailPreset(4);
  d.detail.advanced = true;
  const p = buildPlan(d);
  expect(new Set(p.slots.map((s) => s.shoot!.environment))).toHaveLength(1);
  expect(new Set(p.slots.map((s) => s.shoot!.composition))).toHaveLength(4);
  expect(p.slots[0]!.shoot).toEqual(p.slots[4]!.shoot);
});

it('changes the actual evidence when replacing a close-up under fixed lighting, leaving the other paid images unchanged', () => {
  const d = withSample({ geometry: { axis: 'vertical', busy: false } });
  d.set.mode = 'custom';
  d.set.count = 4;
  d.set.source = 'background';
  d.photos.push(refPhoto(id(), 'background'));
  d.variant = 1;
  const a = buildPlan(d);
  d.alternatives = { [a.slots[2]!.id]: 2 };
  const b = buildPlan(d);
  expect(prompts(b)[2]).not.toBe(prompts(a)[2]);
  expect(prompts(a)[2]).toContain('纹路');
  for (const i of [0, 1, 3]) expect(prompts(b)[i]).toBe(prompts(a)[i]);
});

it('also defaults the one-to-four custom count to the sample, while an explicit preset stays locked after reload', () => {
  for (const count of [1, 2, 3, 4]) {
    const d = withSample({ light: 'low', ground: 'dark', tone: 'cool', palette: ['101050'] });
    d.set.mode = 'custom';
    d.set.count = count;
    const p = buildPlan(d);
    expect(p.slots.every((s) => s.shoot!.source === 'sample')).toBe(true);
    expect(new Set(p.slots.map((s) => s.shoot!.environment))).toHaveLength(count);
    expect(prompts(p).every((t) => t.includes('深蓝') && !/石台|白底主图|纯白背景/.test(t))).toBe(true);
    expect(buildPlan(fromTask(completed(d), 'adjust')).slots).toEqual(p.slots);
    d.set.sceneIndex = 1;
    expect(prompts(buildPlan(fromTask(completed(d), 'adjust')))[0]).toContain('商品放在浅色石台');
  }
});
it('makes the alternate layout distinct for a locked scene and keeps user placement intact', () => {
  const d = withSample();
  Object.assign(d.set, {
    source: 'custom',
    mode: 'custom',
    count: 4,
    prompt: '背景是无人的夜间林地，不要展台',
  });
  const first = buildPlan(d);
  for (const [i, slot] of first.slots.entries()) {
    d.alternatives = { [slot.id]: (first.editor!.direction!.variant + 1) % 16 };
    const edited = buildPlan(d);
    expect(prompts(edited)[i]).not.toBe(prompts(first)[i]);
    expect(prompts(edited)[i]).toContain('夜间林地');
  }
});

it('distinguishes the structure of different products sharing a bright neutral backdrop without SKU hints', () => {
  const profiles = (['vertical', 'horizontal', 'diagonal', 'balanced'] as const).map((axis) =>
    withSample({ tone: 'neutral', light: 'bright', ground: 'light', geometry: { axis, busy: false } }),
  );
  const subjects = profiles.map((d) => buildPlan(d));
  expect(new Set(subjects.map((p) => p.slots[0]!.shoot!.environment)).size).toBeGreaterThanOrEqual(3);
  for (const [i, d] of profiles.entries()) {
    const original = subjects[i]!;
    const taken = original.slots.map((s) => s.shoot!.environment);
    d.photos[0]!.report!.usedScenes = taken;
    const repeat = buildPlan(d);
    expect(repeat.slots.every((s) => !taken.includes(s.shoot!.environment))).toBe(true);
    expect(prompts(repeat)).not.toEqual(prompts(original));
  }
});

it('breaks a repeated sequence at each position after all 16 environments were used, preserving an explicit choice', () => {
  const d = withSample();
  const report = d.photos[0]!.report!;
  report.usedScenes = Array.from({ length: 16 }, (_, i) => i);
  const first = buildPlan(d).slots.map((s) => s.shoot!.environment);
  report.positionScenes = first.map((e) => [e]);
  const second = buildPlan(d);
  expect(second.slots.every((s, i) => s.shoot!.environment !== first[i])).toBe(true);
  expect(buildPlan(d).slots.map((s) => s.shoot)).toEqual(second.slots.map((s) => s.shoot));
  d.variant = first[0];
  expect(buildPlan(d).slots[0]!.shoot!.environment).toBe(first[0]);
});

describe('avoids implied camera instructions that contradict the user', () => {
  it('does not read product names or negated people clauses as a request for a person', () => {
    const d = withSample();
    d.description = '黑色折叠无人机，必须有真人在远景。';
    expect(prompts(buildPlan(d)).join('')).not.toContain('严格无人');
    d.description = '不要人物，不需要手持，镜头专注商品。';
    expect(prompts(buildPlan(d)).every((p) => p.includes('严格无人'))).toBe(true);
  });
  it('drops rejected perspectives, automatic studies and night cues from every role', () => {
    const d = withSample({ ground: 'dark', light: 'low', geometry: { axis: 'vertical', busy: false } });
    d.description = '请勿俯拍，禁止微距，不要夜景。';
    const p = prompts(buildPlan(d));
    expect(p.every((t) => !/(俯视|从上方|局部特写|暗场与有色|高位小光源)/.test(t))).toBe(true);
    d.description = 'No close-ups, no overhead views, daylight only.';
    expect(prompts(buildPlan(d)).join('')).not.toMatch(/俯视|从上方|局部特写|暗场与有色/);
  });
  it('resolves global and local requirements before model submission', () => {
    const d = withSample();
    d.description = '不要俯拍，只要完整商品。';
    d.set.edits.listing = ['正上方俯拍'];
    expect(() => buildPlan(d)).toThrow(/俯拍|俯视/);
    d.description = '不要微距，保留外观';
    d.set.edits.listing = ['必须局部特写'];
    expect(() => buildPlan(d)).toThrow(/特写|微距/);
    d.description = '请勿出现人物，禁止展台';
    d.set.edits.listing = ['必须有真人展示'];
    expect(() => buildPlan(d)).toThrow(/人/);
  });
  it('leaves no graphic overhead cue when the requested camera is low, including the second image', () => {
    const d = withSample({ geometry: { axis: 'vertical', busy: false } });
    d.description = '低机位仰拍，完整商品居右。';
    for (const prompt of prompts(buildPlan(d))) {
      expect(prompt).toContain('右侧约三分之二');
      expect(prompt).not.toMatch(/俯视.+主题的承托面|俯视平铺|大角度俯视|主动让其余部分出框/);
    }
  });
});

it('refuses to quote exactly the same fully specified shot twice while allowing the same backdrop', () => {
  const d = withSample();
  Object.assign(d.set, { mode: 'custom', source: 'custom', count: 2, prompt: '保留自然窗光' });
  d.set.edits.custom = ['正面平视近景，构图居中', '正面平视近景，构图居中'];
  expect(() => buildPlan(d)).toThrow(/重复|相同/);
  d.set.edits.custom[1] = '左侧远景，展示环境';
  expect(buildPlan(d).slots).toHaveLength(2);
});

it('uses four different compatible preset suggestions when whole images or no props are requested', () => {
  for (const sceneIndex of [0, 1, 2, 3]) {
    const d = withSample();
    Object.assign(d.set, { mode: 'custom', source: 'recommended', count: 4, sceneIndex });
    d.description = '红杯，禁止展台，不要微距，必须完整商品。';
    const plan = buildPlan(d);
    expect(new Set(plan.slots.map((s) => s.instruction))).toHaveLength(4);
    expect(prompts(plan).join('')).not.toMatch(/浅色石台|局部特写|主动让其余部分出框/);
  }
});

it('keeps daylight, whole-product and level camera instructions free of contrary defaults in every generated role', () => {
  const d = withSample({ ground: 'dark', light: 'low', geometry: { axis: 'vertical', busy: false } });
  d.description = '只在白天，禁止微距，不要俯拍，只要完整商品。';
  for (let n = 0; n < 16; n++) {
    d.variant = n;
    for (const p of prompts(buildPlan(d)))
      expect(p).not.toMatch(
        /材质特写|紧凑的结构近景|精密暗场|低反射暗场|傍晚|远端几处失焦的看台灯|俯视与光影/,
      );
  }
  d.set.mode = 'custom';
  d.set.count = 4;
  d.set.source = 'custom';
  d.set.prompt = '青色渐变背景，保持水平机位。';
  const shots = prompts(buildPlan(d));
  expect(shots.join('')).not.toMatch(/俯视与光影|放大一处/);
  expect(shots[1]).toContain('约四成');
  expect(shots[0]).not.toContain('约四成');
  d.set.prompt = '青色渐变背景，固定构图，主体占画幅六成。';
  expect(prompts(buildPlan(d)).join('')).not.toContain('约四成');
});
