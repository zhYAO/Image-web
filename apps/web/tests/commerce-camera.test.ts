import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  commercePlanSchema,
  commerceSubmitSchema,
  usesNightCoverProjection,
  compileCommerceSlot,
  planShot,
  shotCamera,
  sceneFamilies,
  studyArea,
  settingLabel,
  studioRoom,
  applyRetouch,
  retouchPreview,
  shotDesignSchema,
  studyShift,
  type StudyArea,
  type CommercePlan,
  type SampleProfile,
} from '@zimage/domain';
import { guardAdoption, guardPurchase } from '@/server/commerce/retouch';
import { draft, id, completed } from './workbench-fixtures';
import { replanFromOriginals } from '@/features/commerce/workbench/replan';
import { buildPlan, shootText, imageKey } from '@/features/commerce/workbench/plans';
import { allocateScenes, splitProducts } from '@/features/commerce/workbench/groups';
import { detailPreset, fromTask, refPhoto } from '@/features/commerce/workbench/draft';
import { chargeableSlots } from '@/features/commerce/workbench/billing';

function savedStudio(
  d: ReturnType<typeof sample>,
  version: 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22,
) {
  const goal = buildPlan(d).retouch!.goal;
  goal.editor!.direction!.styling = version;
  delete goal.editor!.direction!.footwearPose;
  delete goal.editor!.direction!.sceneLight;
  goal.slots.forEach((slot, i) => (slot.shoot = planShot(goal, slot, i)));
  const parsed = commercePlanSchema.parse(goal);
  return retouchPreview(parsed, 'first');
}

// Include the cover-specific refinement, complete paid shot keys and copy.
// The fixture generates fresh reference, group and slot UUIDs on each run.
function studioDigest(proof: CommercePlan) {
  const goal = proof.retouch!.goal;
  const keys = [proof, goal].flatMap((plan) => plan.slots.map((s) => imageKey(plan, s)));
  const stable = JSON.stringify(keys).replace(/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/gi, 'uuid');
  return createHash('sha256').update(stable).digest('hex');
}

const observed: SampleProfile = {
  version: 1,
  fingerprint: 'a'.repeat(32),
  structure: '722020202024027f',
  geometry: { axis: 'vertical', busy: false },
  contrast: 'high',
  tone: 'cool',
  ground: 'mixed',
  clarity: 'usable',
  light: 'mid',
  angle: 'even',
  palette: ['32327c'],
};
function sample() {
  const form = draft();
  form.description = '';
  form.photos[0]!.report = { profile: structuredClone(observed), recent: [], historyAvailable: true };
  return form;
}
function fixed(source: 'custom' | 'background') {
  const form = sample();
  Object.assign(form.set, {
    mode: 'custom',
    source,
    count: 4,
    prompt: source === 'background' ? '' : '夜晚霓虹，深蓝街景与洋红色边缘光，禁止白底，不要展台，不出现人。',
  });
  if (source === 'background') form.photos.push(refPhoto(id(), 'background', 1));
  return form;
}
const rendered = (p: CommercePlan) =>
  p.slots.map((s) => compileCommerceSlot(p.brief, s, p.templateId, p.slots));
function camera(p: CommercePlan, i: number) {
  return shotCamera(p.brief, p.slots[i]!, p.slots);
}

describe('requested pictures differ beyond color, environment numbers and generic boilerplate', () => {
  it.each(['background', 'custom'] as const)(
    'separates %s by four physical compositions and stages them before the product lock',
    (source) => {
      const form = fixed(source);
      for (let v = 0; v < 16; v++) {
        form.variant = v;
        const p = buildPlan(form);
        const prompts = rendered(p);
        expect(p.editor!.direction!.cameraVersion).toBe(4);
        expect(prompts[0]).toMatch(/七成|四分之三|八成/);
        expect(prompts[1]).toMatch(/仅占.{0,10}(三成|四分之一)/);
        expect(prompts[2]).toMatch(/局部特写.+出框/);
        expect(prompts[3]).toMatch(/俯视.+(地平线|立面)/);
        expect(prompts.every((s) => !s.includes('锁定可见侧'))).toBe(true);
        for (const [i, text] of prompts.entries()) {
          const { art } = camera(p, i);
          expect(shootText(p, i)).toContain(art.frame);
          expect(text.slice(0, 230)).toContain(art.frame);
          expect(text).not.toMatch(/纯白无缝|摄影棚|商品放在/);
          if (source === 'custom') {
            expect(text).toContain(form.set.prompt);
            expect(text).toContain('严格无人');
          } else expect(text).toContain('禁止替换空间');
        }
      }
    },
  );
  it('changes the actual composition and subject evidence on repeat work even with a locked background', () => {
    const f = fixed('background');
    const hist: number[] = [];
    const rows = Array.from({ length: 4 }, () => {
      Object.assign(f.photos[0]!.report!, { framing: { background: [...hist] } });
      const p = buildPlan(f);
      hist.unshift(p.editor!.direction!.variant);
      return p.slots.map((_, i) => camera(p, i).art.frame);
    });
    for (let i = 0; i < 4; i++) expect(new Set(rows.map((r) => r[i])).size).toBe(4);
    f.variant = hist[3];
    expect(buildPlan(f).editor!.direction!.variant).toBe(hist[3]);
  });
  it.each(['background', 'custom'] as const)(
    'changes viewpoint and shooting distance instead of sliding the subject across the same %s set',
    (source) => {
      const f = fixed(source);
      const report = f.photos[0]!.report!;
      // Ignore composition labels, lateral placement, colors and lighting.
      // A new setting number alone must not count as another camera.
      const heights = (p: CommercePlan) =>
        [0, 1, 3].map((i) => {
          const frame = camera(p, i).art.frame;
          if (i === 3) return frame.match(/约[^，]+?度/u)?.[0];
          return frame.split('，')[0]!.replace(/由实物(?:中段|前侧)平视/u, '平视');
        });
      const scale = (p: CommercePlan) =>
        [0, 1, 3].map((i) => camera(p, i).art.frame.match(/占(?:可用)?画幅约([^，]+)/u)?.[1]);
      for (let previous = 0; previous < 16; previous++) {
        const a = buildPlan({ ...f, variant: previous });
        report.framing = { [source]: [previous] };
        const b = buildPlan(f);
        expect(heights(b).every((v, i) => v && v !== heights(a)[i])).toBe(true);
        expect(scale(b).filter((v, i) => v && v !== scale(a)[i]).length).toBeGreaterThanOrEqual(2);
        expect(camera(b, 2).view?.focus).not.toBe(camera(a, 2).view?.focus);
        // The same rule must hold when the full view is the only purchased slot.
        f.set.count = 1;
        expect(camera(buildPlan(f), 0).art.frame).toEqual(camera(b, 0).art.frame);
        f.set.count = 4;
      }
    },
  );
  it('leaves different physical arrangements even with six identical samples and the same backdrop', () => {
    const f = fixed('background');
    f.photos.unshift(
      ...Array.from({ length: 5 }, (_, i) => ({
        ...refPhoto(id(), 'product', i + 1),
        report: f.photos[0]!.report,
      })),
    );
    const children = splitProducts(f).map((g) => buildPlan(g));
    for (let i = 0; i < 4; i++) {
      const frames = children.map((p) => camera(p, i).art.frame);
      expect(new Set(frames).size).toBe(6);
    }
    expect(
      splitProducts({ ...f, photos: [...f.photos].reverse() })
        .reverse()
        .map((g) => rendered(buildPlan(g))),
    ).toEqual(children.map(rendered));
  });
  it('does not reduce a locked angle or a multi-piece set to the same full-length shot', () => {
    for (const constraint of [
      '完整展示，禁止近景，只拍平视',
      '不要俯拍，不要微距',
      '保持原图角度，不旋转',
      'full product in frame, no close-ups, eye-level only',
    ]) {
      const f = fixed('background');
      f.description = constraint;
      f.photos[0]!.pieces = 2;
      const p = buildPlan(f);
      expect(rendered(p).join('')).not.toMatch(/大角度俯视|局部特写|主动让|仰拍|俯视平铺/);
      expect(new Set(p.slots.map((s, i) => camera(p, i).art.frame))).toHaveLength(4);
    }
  });
  it('honours locked composition, spacing and negative instructions without adding a competing shot', () => {
    const f = fixed('custom');
    f.set.prompt = '原图位置和固定构图，居中，保持原比例，占画面六成，禁止特写。';
    const prompts = rendered(buildPlan(f));
    expect(prompts.join('')).not.toMatch(/三分|三成|四成|七成|八成|俯视|局部特写/);
    f.set.prompt = '只拍低机位，主体居右，完整展示。';
    expect(rendered(buildPlan(f)).join('')).not.toMatch(/平视|大角度俯视|左侧约|取景居中|局部特写/);
  });
  it('keeps a fixed camera at the requested background and does not discard a locked reference angle', () => {
    for (const constraint of ['机位固定', '保持原图机位', '不要移动相机', 'keep the camera still']) {
      const f = fixed('background');
      f.description = constraint;
      const plan = buildPlan(f);
      expect(plan.slots[3]!.role).toBe('光影与留白');
      const text = rendered(plan);
      for (const prompt of text) {
        expect(prompt).toContain(constraint);
        expect(prompt).not.toMatch(/空间内移动相机|调整视角|大角度俯视|从实物底缘附近微仰|斜上方约/);
      }
    }
    const clone = draft('clone');
    clone.clone.mode = 'style';
    clone.description = '相机位置不变，锁定原图角度';
    expect(rendered(buildPlan(clone)).join('')).not.toMatch(/舍弃参考的主体位置|调整视角/);
  });
  it('does not turn an explicit request to vary a composition into a camera lock', () => {
    for (const instruction of [
      '不要固定机位，不要沿用原图构图。每张都要有区别。',
      '不必保持原图角度或原图构图，保留商品原色。',
      'Do not keep the same composition. Avoid a fixed camera.',
    ]) {
      const f = fixed('background');
      f.description = instruction;
      const plan = buildPlan(f);
      expect(plan.slots[3]!.role).toBe('俯视与光影');
      expect(camera(plan, 2).macro).toBe(true);
      expect(rendered(plan)[3]).toMatch(/大角度俯视/);
      expect(rendered(plan).join('')).not.toContain('锁定指定空间、原有光向和构图');
    }
    const fixedFrame = fixed('background');
    fixedFrame.description = '不要改变原图机位，保持原图构图。';
    expect(rendered(buildPlan(fixedFrame)).join('')).toContain('锁定指定空间、原有光向和构图');
  });
  it('handles common high and low camera instructions without treating light or a stand as a viewpoint', () => {
    for (const constraint of ['不要高角度拍摄', '不允许低角度取景', '禁止从上往下拍', '不要低视点']) {
      const f = fixed('custom');
      f.description = constraint;
      expect(rendered(buildPlan(f)).join('')).not.toMatch(
        /大角度俯视|空间内移动相机|镜头放低|附近微仰|斜上方约|贴地望向/,
      );
    }
    const f = fixed('custom');
    f.description = '低角度支架，保留高角度光源。';
    expect(buildPlan(f).slots[3]!.shoot?.camera?.angle).toBeUndefined();
    f.description = '从下往上拍。';
    expect(buildPlan(f).slots[0]!.shoot?.camera?.angle).toBe('low');
    f.description = '禁止高角度拍摄，但必须鸟瞰。';
    expect(() => rendered(buildPlan(f))).toThrow(/冲突|俯拍/);
  });
  it('reinforces the two failed angles with visible anchors and obeys a single-shot override', () => {
    const f = sample();
    f.photos[0]!.report!.profile.geometry = { axis: 'diagonal', busy: false };
    const p = buildPlan(f);
    const [vertical, horizontal] = rendered(p);
    expect(vertical).toMatch(/两端.+上下|上端.+下端/);
    expect(horizontal).toMatch(/两端.+同一水平线/);
    expect(camera(p, 1).expectedAxis).toBe('horizontal');
    f.description = '保持原图摆放，禁止旋转。';
    expect(rendered(buildPlan(f)).join('')).not.toMatch(/两端.+同一水平线|长边与画面下沿平行/);
    const h = fixed('custom');
    h.set.edits.custom = ['低机位，杯子完整居右', '左侧俯拍，保留杯盖', '极近景聚焦按钮和红色面层交界'];
    const instructions = rendered(buildPlan(h));
    expect(instructions[0]).toMatch(/上缘.+(窄|线)/);
    expect(instructions[1]).not.toMatch(/环境占画面/);
    expect(instructions[2]).toContain('按钮和红色面层交界');
  });
  it('treats style as a new set design and faithful as a fixed reference, including duplicate styles and no subject', () => {
    const d = draft('clone', 2);
    d.photos.unshift(refPhoto(id(), 'product'));
    d.clone.mode = 'style';
    const p = buildPlan(d);
    const [context, balance] = rendered(p);
    expect(context).toMatch(/仅占.{0,10}(三成|四分之一)/);
    expect(balance).toMatch(/视觉平衡/);
    expect([context, balance].every((s) => s?.includes('重新布景'))).toBe(true);
    d.clone.mode = 'faithful';
    expect(rendered(buildPlan(d)).every((s) => s.includes('高度复刻') && !s.includes('重新布景'))).toBe(true);
    d.photos.shift();
    d.clone.mode = 'style';
    expect(rendered(buildPlan(d)).every((s) => s.includes('唯一') && !s.includes('清空原有商品'))).toBe(true);
  });
  it('keeps one series across a pair of A+ canvases, gives each module evidence and obeys copy-only billing', () => {
    const d = draft('detail');
    d.description = '红色随行杯，深色杯盖，盖侧有黑色按钮。';
    d.detail.advanced = true;
    d.detail.modules = detailPreset(16);
    const task = completed(d);
    const p = buildPlan(fromTask(task, 'adjust'));
    const rows = rendered(p);
    expect(rows[1]).toMatch(/局部焦点是「深色杯盖」/);
    expect(rows[2]).toContain('盖侧有黑色按钮');
    expect(new Set(p.slots.slice(0, 16).map((_, i) => camera(p, i).art.frame))).toHaveLength(16);
    expect(new Set(p.slots.map((_, i) => camera(p, i).art.lighting))).toHaveLength(1);
    for (let i = 0; i < 16; i++) expect(camera(p, i).art).toEqual(camera(p, i + 16).art);
    const adjusted = fromTask(task, 'adjust');
    Object.assign(adjusted.detail.modules[1]!, { mode: 'exact', text: '杯盖' });
    expect(chargeableSlots(adjusted, buildPlan(adjusted))).toEqual([]);
  });
  it('keeps old frozen plans stable and limits a change to its own image', () => {
    const d = fixed('background');
    const task = completed(d);
    const adjustment = fromTask(task, 'adjust');
    const pos = task.slots[2]!.id;
    adjustment.alternatives = { [pos]: (task.editor!.direction!.variant + 1) % 16 };
    const changed = buildPlan(adjustment);
    expect(chargeableSlots(adjustment, changed)).toEqual([pos]);
    const legacy = structuredClone(task);
    legacy.editor!.direction!.cameraVersion = 3;
    legacy.slots.forEach((s, i) => {
      s.shoot = planShot(legacy, s, i);
    });
    const restored = buildPlan(fromTask(legacy, 'adjust'));
    expect(restored.slots).toEqual(legacy.slots);
    expect(rendered(restored)).toEqual(rendered(legacy));
    expect(rendered(legacy)).not.toEqual(rendered(task));
    task.slots[0]!.shoot!.staging!.revision = 3;
    expect(commercePlanSchema.safeParse(task).success).toBe(false);
  });
});

describe('independent axes under hard camera and brand constraints', () => {
  it('uses the subject shape and contrast even when multiple sellers choose exactly the same environment', () => {
    const subjects: Partial<SampleProfile>[] = [
      { tone: 'warm', contrast: 'high', ground: 'light' },
      { tone: 'cool', contrast: 'soft', ground: 'mixed' },
      { tone: 'neutral', geometry: { axis: 'diagonal', busy: false } },
      { tone: 'warm', geometry: { axis: 'horizontal', busy: true } },
      { tone: 'neutral', geometry: { axis: 'balanced', busy: false } },
    ];
    for (const variant of [0, 4, 9, 14]) {
      const plans = subjects.map((p) => {
        const d = sample();
        d.variant = variant;
        Object.assign(d.photos[0]!.report!.profile, p);
        return buildPlan(d);
      });
      for (let i = 0; i < 5; i++) {
        expect(new Set(plans.map((p) => camera(p, i).art.frame)).size).toBeGreaterThanOrEqual(4);
        expect(new Set(plans.map((p) => camera(p, i).art.lighting)).size).toBeGreaterThanOrEqual(3);
      }
    }
  });
  it('keeps a mandatory landmark visible rather than cutting off the specified end of the product', () => {
    const d = sample();
    d.set.mode = 'compact';
    d.description = '只取鞋头向右、鞋跟向左的一只旧鞋';
    d.orientation = 'toe-right';
    const p = buildPlan(d);
    expect(rendered(p).every((s) => s.includes('鞋头在画面右侧') && !s.includes('局部特写'))).toBe(true);
    expect(camera(p, 1).art.frame).not.toBe(camera(p, 0).art.frame);
  });
  it('does not override a written background, an explicitly retained camera, or a shot written solely as a negative', () => {
    const d = sample();
    d.description = '整组纯黑背景，原图机位不变，保持居中，保持光向。';
    expect(rendered(buildPlan(d)).join('')).not.toMatch(/风格方向|上方约六十度|重心略靠|三分交点|局部特写/);
    d.description = '保持原图角度和原图位置，全部完整入镜。';
    expect(rendered(buildPlan(d)).join('')).not.toMatch(/三分交点|三成|四成|上方约六十度|局部特写/);
    d.description = '不要俯拍，不要道具，画面中不要人。';
    const prompts = rendered(buildPlan(d));
    expect(prompts.join('')).not.toMatch(/大角度俯视|主动添加|拍摄道具|正上方垂直/);
    expect(prompts.every((s) => s.includes('严格无人'))).toBe(true);
  });
  it('resolves global restrictions in both Chinese and English without suppressing a compatible shot', () => {
    const d = sample();
    d.description = '不要任何近景或特写，不得改变摆放。';
    expect(rendered(buildPlan(d)).join('')).not.toMatch(/局部特写|上方约六十度/);
    d.description = 'No close-ups. Keep the original angle. No people or props.';
    expect(rendered(buildPlan(d)).join('')).not.toMatch(/局部特写|上方约六十度|镜头放低|俯视画面/);
    d.description = '夜景，禁止使用白底，保持原物朝向。';
    expect(rendered(buildPlan(d)).every((s) => s.includes('低调暗场'))).toBe(true);
    d.description = '所有图居中且不能裁切。';
    d.set.edits.listing = ['杯子完整居右'];
    expect(() => buildPlan(d)).toThrow(/位置|居中/);
  });
  it('ignores inactive negatives and accepts a change to a single explicitly controlled shot without leaking defaults', () => {
    const d = sample();
    d.set.edits.listing[1] = '只使用窗边自然光，禁止俯拍和特写。';
    expect(rendered(buildPlan(d))[1]).not.toMatch(/上方约六十度|局部特写|风格方向/);
    d.set.edits.listing[1] = '不要居左，改为居右。';
    expect(rendered(buildPlan(d))[1]).toContain('右侧约三分之二');
    d.set.edits.listing[1] = '保持原图摆放，不要低角度。';
    expect(rendered(buildPlan(d))[1]).not.toMatch(/上方约六十度|背景水平线贴近/);
  });
  it('catches identical manual shots hidden in whitespace and punctuation before the price is accepted', () => {
    const d = fixed('background');
    d.set.edits.custom = ['正面平视，构图居中。', ' 正面平视,  构图居中 '];
    expect(() => buildPlan(d)).toThrow(/相同|重复/);
    d.set.edits.custom = ['深色反光', '浅色反光'];
    expect(buildPlan(d).slots).toHaveLength(4);
  });
  it('does not invent unseen faces or request a macro against a limited photo or confirmed bundle', () => {
    const d = sample();
    d.photos[0]!.report!.profile.clarity = 'limited';
    d.set.edits.listing[0] = '只拍局部微距';
    expect(() => buildPlan(d)).toThrow(/清晰|清楚|补充/);
    d.photos[0]!.report!.profile.clarity = 'usable';
    d.photos[0]!.pieces = 3;
    expect(() => buildPlan(d)).toThrow(/多件|套装/);
    d.set.edits.listing[0] = '完整合照';
    expect(rendered(buildPlan(d)).every((s) => s.includes('实物共3件') && !s.includes('局部特写'))).toBe(
      true,
    );
  });
});

it('does not loop back to the first hero after three other sets, including mixed counts and unrelated history', () => {
  for (const initial of ['listing', 'compact'] as const) {
    const d = sample();
    const report = d.photos[0]!.report!;
    const rows: number[][] = [];
    const texts = new Set<string>();
    for (let i = 0; i < 8; i++) {
      d.set.mode = i === 0 ? initial : 'compact';
      report.recent = rows.slice(0, 3).map((row) => row[0]!);
      report.usedScenes = [...new Set([...rows.slice(0, 3).flat(), (i + 2) % 16, (i + 4) % 16])];
      report.positionScenes = Array.from({ length: 5 }, (_, k) =>
        rows.slice(0, 3).flatMap((row) => (row[k] === undefined ? [] : [row[k]!])),
      );
      Object.assign(report, {
        earlierPositions: Array.from({ length: 5 }, (_, k) =>
          rows.slice(3).flatMap((row) => (row[k] === undefined ? [] : [row[k]!])),
        ),
        framing: { set: rows.map((row) => row[0]) },
      });
      const p = buildPlan(d);
      const now = p.slots.map((s) => s.shoot!.environment);
      expect(rows.map((r) => r[0])).not.toContain(now[0]);
      for (const text of rendered(p)) {
        expect(texts.has(text)).toBe(false);
        texts.add(text);
      }
      rows.unshift(now);
    }
  }
});

it('rejects the old camera cycle even when the current order would use fewer seen settings', () => {
  const d = sample();
  d.set.mode = 'compact';
  const report = d.photos[0]!.report!;
  report.positionScenes = [[1, 2, 5], [3, 6, 9], [1, 4, 7], [], []];
  report.usedScenes = [1, 2, 5, 3, 6, 9, 4, 7];
  const prior = buildPlan(d).slots.map((s) => s.shoot!.environment);
  Object.assign(report, { earlierPositions: prior.map((n) => [n]) });
  const changed = buildPlan(d);
  expect(changed.slots.map((s, i) => s.shoot!.environment === prior[i])).toEqual([false, false, false]);
  d.variant = prior[0];
  expect(buildPlan(d).slots[0]!.shoot!.environment).toBe(prior[0]);
});

it('has a physical alternative in both halves of the direction chooser, including a sloping flatlay and a fixed location', () => {
  const slant = sample();
  slant.photos[0]!.report!.profile.geometry = { axis: 'diagonal', busy: false };
  for (const d of [slant, fixed('background'), fixed('custom')]) {
    const sets = Array.from({ length: 16 }, (_, v) => buildPlan({ ...d, variant: v }));
    for (let i = 0; i < sets[0]!.slots.length; i++) {
      const frames = sets.map((p) => camera(p, i).art.frame);
      expect(new Set(frames)).toHaveLength(16);
      for (let j = 0; j < 8; j++) {
        const stripPosition = (s: string) => s.replace(/[左右上下]/gu, '');
        expect(stripPosition(frames[j]!)).not.toBe(stripPosition(frames[j + 8]!));
      }
    }
  }
});

it('prioritizes the same product if older unrelated orders used nearly every environment', () => {
  const d = sample();
  d.set.mode = 'compact';
  const r = d.photos[0]!.report!;
  r.positionScenes = [[], [], [], [], []];
  r.usedScenes = Array.from({ length: 16 }, (_, i) => i);
  const old = buildPlan(d).slots.map((s) => s.shoot!.environment);
  Object.assign(r, {
    earlierPositions: old.map((n) => [n]),
    otherPositions: old.map((n) => r.usedScenes!.filter((v) => v !== n)),
  });
  const next = buildPlan(d);
  expect(next.slots.every((s, i) => s.shoot!.environment !== old[i])).toBe(true);
  Object.assign(r, { earlierPositions: [[], [], []], otherPositions: old.map((n) => [n]) });
  expect(buildPlan(d).slots.every((s, i) => s.shoot!.environment !== old[i])).toBe(true);
});

it('can free a scarce scene for the only slot that needs it and preserve that assignment across billing and refresh', () => {
  const d = sample();
  const all = Array.from({ length: 16 }, (_, i) => i);
  const permitted = [[2, 4], [4], [5], [1], [3]];
  const report = d.photos[0]!.report!;
  report.positionScenes = [[], [], [], [], []];
  Object.assign(report, {
    earlierPositions: permitted.map((allow) => all.filter((n) => !allow.includes(n))),
  });
  const first = completed(d);
  const chosen = [2, 4, 5, 1, 3];
  expect(first.slots.map((s) => s.shoot!.environment)).toEqual(chosen);
  const reload = fromTask(JSON.parse(JSON.stringify(first)), 'adjust');
  expect(chargeableSlots(reload, buildPlan(reload))).toEqual([]);
  const third = first.slots[2]!.id;
  reload.alternatives = { [third]: 12 };
  const changed = buildPlan(reload);
  expect(chargeableSlots(reload, changed)).toEqual([third]);
  expect(changed.slots.filter((s) => s.id !== third).map((s) => s.shoot!.environment)).toEqual([2, 4, 1, 3]);
  const fresh = buildPlan({ ...d, variant: 7 });
  expect(fresh.slots[0]!.shoot!.environment).toBe(7);
  const invalid = structuredClone(first);
  Object.assign(invalid.editor!.direction!, { arrangement: [2, 2, 5, 1, 3] });
  expect(commercePlanSchema.safeParse(invalid).success).toBe(false);
});

describe('camera constraints on independently priced scenes', () => {
  it('keeps the set and the light when replacing one detail module', () => {
    const form = draft('detail');
    form.description = '暖红色杯体，深色杯盖。';
    form.detail.modules = detailPreset(5);
    const task = completed(form);
    const adjusted = fromTask(task, 'adjust');
    const id = task.slots[1]!.id;
    adjusted.alternatives = { [id]: (task.editor!.direction!.variant + 1) % 16 };
    const changed = buildPlan(adjusted);
    expect(chargeableSlots(adjusted, changed)).toEqual([id]);
    for (const s of changed.slots) {
      const first = task.slots[0]!.shoot!;
      expect(s.shoot).toMatchObject({
        environment: first.environment,
        light: first.light,
        surface: first.surface,
      });
    }
    expect(camera(changed, 1).art.frame).not.toEqual(camera(task, 1).art.frame);
  });
  it.each([
    '禁用白底，禁用俯拍。',
    '非白底，勿俯拍。',
    '无白底，不要顶拍。',
    'Avoid a white background and avoid overhead shots.',
  ])('does not lock a forbidden backdrop or use a prohibited angle for %s', (description) => {
    const d = sample();
    d.description = description;
    const rows = rendered(buildPlan(d));
    expect(rows.every((row) => row.includes('风格方向'))).toBe(true);
    expect(rows.join('')).not.toMatch(/大角度俯视|斜上方向下|视轴垂直向下/);
  });
  it.each(['no crop, no people or props', '不得裁剪，也不要道具和人物'])(
    'respects whole-product and linked exclusions for %s',
    (description) => {
      const d = sample();
      d.description = description;
      const rows = rendered(buildPlan(d));
      expect(rows.join('')).not.toMatch(/主动让其余部分出框|自然接触/);
      expect(rows.every((row) => row.includes('严格无人'))).toBe(true);
    },
  );
  it('never places a distant skyline into the high-angle flat surface, even under night lighting', () => {
    const d = sample();
    d.description = '夜色，深蓝色光影';
    const settings = new Set<string>();
    for (let variant = 0; variant < 16; variant++) {
      d.variant = variant;
      const p = buildPlan(d);
      const graphic = camera(p, 1);
      settings.add(graphic.art.scene);
      expect(graphic.art.scene).not.toMatch(/地平线|立面|长廊|远|天际线|透视|拱门/);
      expect(graphic.art.scene).toMatch(/表面|平面|承托面/);
      expect(graphic.art.lighting).not.toMatch(/远景|散景|光斑/);
    }
    expect(settings.size).toBeGreaterThanOrEqual(8);
  });
});

it('prefers the least recently seen scene if every position has been used, without unbounded allocation', () => {
  const all = Array.from({ length: 16 }, (_, i) => i);
  const recent = all.filter((n) => n < 8);
  const earlier = all.filter((n) => n >= 8);
  const last = [12, 14, 15];
  const seen = last.map((n) => [...earlier.filter((i) => i !== n), n]);
  expect(allocateScenes(all, 3, all, [recent, recent, recent], [], [], seen).sequence).toEqual(last);
  expect(() => allocateScenes(all, 30, [], [], [], [], seen)).toThrow(/张数/);
  expect(() => allocateScenes([], 1, [], [], [], [], seen)).toThrow(/拍摄方向/);
});

it('changes the actual photographic treatment for two similar warm studio silhouettes without recoloring or printing their swatches', () => {
  const red = sample(),
    honey = sample();
  for (const d of [red, honey]) {
    d.variant = 3;
    Object.assign(d.photos[0]!.report!.profile, {
      tone: 'warm',
      ground: 'light',
      angle: 'left',
      contrast: 'high',
    });
  }
  red.photos[0]!.report!.profile.palette = ['903030', 'b03030'];
  honey.photos[0]!.report!.profile.palette = ['d09030', 'f0b050'];
  const a = buildPlan(red),
    b = buildPlan(honey);
  for (const [i, s] of a.slots.entries()) {
    expect(s.shoot!.environment).toBe(b.slots[i]!.shoot!.environment);
    expect(camera(a, i).art.lighting).not.toBe(camera(b, i).art.lighting);
    expect(camera(a, i).art.frame).not.toBe(camera(b, i).art.frame);
    expect(rendered(a)[i]).not.toMatch(/903030|b03030/);
    expect(rendered(b)[i]).not.toMatch(/d09030|f0b050/);
  }
  const free = buildPlan({ ...red, keepMood: false });
  expect(rendered(free)).toEqual(rendered(buildPlan({ ...honey, keepMood: false })));
});
it('respects a specified location without injecting a competing studio, and keeps negative location requests open', () => {
  const d = sample();
  for (const place of [
    '整组在森林小径拍摄，保持原有光线',
    '放在厨房台面上，使用柔和光',
    '在海边取景，日落时分',
    'photographed in a garden, soft light',
    '背景为绿色',
  ]) {
    d.description = place;
    const rows = rendered(buildPlan(d));
    expect(rows.every((t) => t.includes(place) && !t.includes('风格方向'))).toBe(true);
  }
  for (const facts of [
    '不要在海边拍摄',
    '适合在户外使用的水杯',
    '用于厨房收纳',
    '杯柄在左侧',
    '杯子放在背包里的轻便收纳功能',
  ]) {
    d.description = facts;
    expect(rendered(buildPlan(d)).every((t) => t.includes('风格方向'))).toBe(true);
  }
});

it('keeps named excluded settings out of actual prompts and their previews, including low light', () => {
  const d = sample();
  d.description = '不在海边拍摄，禁止运动场，不要海面和海岸，不要城市街道，也不要展台。';
  for (const light of ['mid', 'low'] as const)
    for (let i = 0; i < 16; i++) {
      d.variant = i;
      Object.assign(d.photos[0]!.report!.profile, { light, ground: light === 'low' ? 'dark' : 'mixed' });
      const p = buildPlan(d);
      for (const [index, t] of rendered(p).entries()) {
        expect(t.replaceAll(d.description, '')).not.toMatch(/天际海岸|海面|海岸|运动场|城市|街道|街角/);
        expect(shootText(p, index)).not.toMatch(/海面|海岸|运动场|城市|街道|街角/);
      }
    }
});

describe('reuse a setting without projecting its old subject onto the new product', () => {
  function withReference(tone: 'warm' | 'cool', variant: number) {
    const d = draft('clone', 2);
    d.clone.mode = 'style';
    d.description = '';
    d.variant = variant;
    for (const ref of d.photos) {
      ref.report = {
        profile: { ...observed, tone: 'green', contrast: 'soft' },
        recent: [],
        historyAvailable: true,
      };
    }
    d.photos.unshift({
      ...refPhoto(id(), 'product'),
      report: { profile: { ...observed, tone }, recent: [], historyAvailable: true },
    });
    return d;
  }
  it('uses the actual subject even when both lighting references and assigned cameras coincide', () => {
    for (const variant of [0, 4, 7, 12, 15]) {
      const warm = buildPlan(withReference('warm', variant));
      const cool = buildPlan(withReference('cool', variant));
      for (const i of [0, 1]) {
        expect(camera(warm, i).art.frame).not.toEqual(camera(cool, i).art.frame);
        expect(warm.slots[i]!.shoot!.photo).toEqual(cool.slots[i]!.shoot!.photo);
        expect(rendered(warm)[i]).not.toMatch(/改为暖色|染成暖色|重新着色/);
      }
    }
  });
  it('does not use a fixed two-shot pattern for separate style shoots or repeated subjects', () => {
    for (const tone of ['cool', 'warm'] as const) {
      const p = [0, 1, 2, 3].map((v) => buildPlan(withReference(tone, v)));
      for (const i of [0, 1]) expect(new Set(p.map((x) => x.slots[i]!.shoot!.staging!.kind))).toHaveLength(4);
      for (const x of p) expect(x.slots[0]!.shoot!.staging!.kind).not.toBe(x.slots[1]!.shoot!.staging!.kind);
    }
    const left = buildPlan(withReference('warm', 13)),
      right = buildPlan(withReference('cool', 0));
    for (const i of [0, 1]) {
      expect(left.slots[i]!.shoot!.staging!.kind).not.toBe(right.slots[i]!.shoot!.staging!.kind);
      expect(camera(left, i).art.frame).not.toBe(camera(right, i).art.frame);
    }
  });
  it('moves the subject to a different depth or part of the frame on successive wide shots', () => {
    for (const source of ['background', 'custom'] as const) {
      for (let n = 0; n < 16; n++) {
        const f = fixed(source);
        if (f.photos[1])
          f.photos[1].report = {
            profile: { ...observed, tone: 'green', contrast: 'soft' },
            recent: [],
            historyAvailable: true,
          };
        f.photos[0]!.report!.usedScenes = [1, 5, 13, 9, 6];
        f.variant = n;
        const previous = buildPlan(f);
        f.variant = undefined;
        f.photos[0]!.report!.framing = { [source]: [n, 13] };
        const next = buildPlan(f);
        const position = (p: CommercePlan) => camera(p, 1).art.frame.match(/[左右][上下]方/)?.[0];
        expect(position(previous)).toBeDefined();
        expect(position(next)).not.toBe(position(previous));
      }
    }
  });
  it('can take a vertical flat lay without asking for furniture or a horizon behind the object', () => {
    const f = sample();
    f.photos[0]!.report!.profile.geometry = { axis: 'diagonal', busy: false };
    for (let n = 0; n < 16; n++) {
      f.variant = n;
      const plan = buildPlan(f);
      const top = camera(plan, 0);
      expect(top.expectedAxis).toBe('vertical');
      expect(top.view?.graphic).toBe(true);
      expect(top.art.scene + top.art.frame).not.toMatch(/远处|远景|天际线|远端|水平线|背后|墙面/);
      expect(rendered(plan)[0]).toMatch(/正上方|俯视/);
    }
  });
  it('stays clear of a known camera on another product without overwriting handpicked poses', () => {
    const f = fixed('background');
    const initial = buildPlan(f).editor!.direction!.variant;
    Object.assign(f.photos[0]!.report!, { adjacentFraming: { background: [initial] } });
    expect(buildPlan(f).editor!.direction!.variant).not.toBe(initial);
    f.variant = initial;
    expect(buildPlan(f).editor!.direction!.variant).toBe(initial);
  });
});

it('respects a forced overhead view and clean backgrounds across all five roles', () => {
  for (const instruction of [
    '全组正上方垂直俯拍，完整入镜。',
    'Flat lay, photographed from directly overhead.',
    '纯白底，不能有道具，整组居中。',
    'Solid white background. No props.',
  ]) {
    for (const v of [0, 1, 5, 8, 11, 15]) {
      const f = sample();
      f.variant = v;
      f.description = instruction;
      const plan = buildPlan(f);
      for (const [i, text] of rendered(plan).entries()) {
        expect(text).not.toMatch(
          /远处|远景|远端(?!出框)|地平线|框景|背后留出|背景收成|城市长廊|家具|纵深|空间层次|远眺|雾光带/,
        );
        expect(shootText(plan, i)).not.toMatch(/远处|远景|远眺|虚焦框景|纵深/);
      }
    }
  }
});

it('never treats a product percentage as the requested photographic scale', () => {
  const d = sample();
  d.description = '95% 棉质收纳盒，有 50% 再生成分。';
  const p = buildPlan(d);
  expect(camera(p, 0).art.frame).toMatch(/(八成|四分之三|七成)/);
  expect(camera(p, 3).macro).toBe(true);
  for (const instruction of [
    '主体占画面 60%，居中。',
    '物品占比六成，不能裁切。',
    'The product fills 60% of the frame.',
    '画面中占八成',
  ]) {
    d.description = instruction;
    const plan = buildPlan(d);
    for (let i = 0; i < 5; i++)
      expect(camera(plan, i).art.frame).not.toMatch(/占画幅|画幅约|[三七八]成|四分之一/);
  }
});

it('keeps the A+ lighting coherent on overhead and eye-level modules for every available direction', () => {
  for (const v of Array.from({ length: 16 }, (_, i) => i)) {
    const d = draft('detail');
    d.detail.advanced = true;
    d.detail.modules = detailPreset(16);
    d.variant = v;
    const plan = buildPlan(d);
    const lights = plan.slots.map((_, i) => camera(plan, i).art.lighting);
    expect(new Set(lights).size).toBe(1);
    expect(lights[0]).not.toMatch(/远景/);
  }
});

describe('upright product camera', () => {
  it('re-photographs upright containers with one optical perspective even without a product description', () => {
    const f = sample();
    const plan = buildPlan(f);
    const shots = rendered(plan);
    expect(shots[0]).toContain('重新投影');
    expect(shots[0]).toContain('立面');
    expect(shots[0]).toContain('窄边');
    expect(shootText(plan, 0)).toContain('透视');
    const close = plan.slots.findIndex((_, i) => camera(plan, i).macro);
    expect(close).toBeGreaterThan(0);
    expect(shots[close]).not.toContain('重新投影');
    f.creativeMain = false;
    expect(rendered(buildPlan(f))[0]).toContain('重新投影');
  });
  it('does not override a high camera, fixed view, flat lay, poor evidence or a separate structure reference', () => {
    const f = fixed('custom');
    f.set.prompt = '红色随行杯，保留侧边按钮与弧形腰身。';
    f.set.edits.custom = ['运动风，低机位，杯子完整居右。', '垂直俯拍', '按钮微距', '保持原图机位。'];
    const photos = rendered(buildPlan(f));
    expect(photos[0]).toContain('重新投影');
    expect(photos[0]).toContain('窄边');
    expect(photos.slice(1).join('')).not.toContain('重新投影');
    for (const text of [
      '只换背景',
      '原图角度不变',
      '平铺，顶拍',
      '固定相机位置',
      'do not change the camera angle',
    ]) {
      const d = sample();
      d.description = text;
      expect(rendered(buildPlan(d)).join('')).not.toContain('重新投影');
    }
    const uncertain = sample();
    uncertain.photos[0]!.report!.profile.clarity = 'limited';
    expect(rendered(buildPlan(uncertain)).join('')).not.toContain('重新投影');
    const flat = sample();
    flat.photos[0]!.report!.profile.geometry!.axis = 'diagonal';
    expect(rendered(buildPlan(flat))[0]).not.toContain('重新投影');
    const legacy = completed(sample());
    delete legacy.editor!.direction!.perspective;
    legacy.slots.forEach((s, i) => {
      s.shoot = planShot(legacy, s, i);
    });
    const adjusted = buildPlan(fromTask(legacy, 'adjust'));
    expect(rendered(adjusted)).toEqual(rendered(legacy));
    expect(rendered(adjusted).join('')).not.toContain('重新投影');
  });
});

describe('automatic studio detail areas', () => {
  it('replays a v16 detail with counted markings and all original keys', () => {
    const d = shoot();
    d.photos[0]!.report!.profile.marks = 7;
    expect(studioDigest(savedStudio(d, 16))).toBe(
      '47ecb926b29bbd4afc439b780bd541b20fe2324bf7de2238a1b76b66d87eef14',
    );
  });
  const areas: StudyArea[] = ['upper', 'middle', 'lower', 'edge'];
  function shoot(mode: 'listing' | 'compact' = 'compact') {
    const d = sample();
    d.retouchMode = 'first';
    d.set.mode = mode;
    d.photos[0]!.report!.profile.emphasis = 'even';
    return d;
  }
  it('preserves the purchased v18 crop and changes only the middle or edge on new studies', () => {
    const d = shoot();
    d.photos[0]!.report!.profile.marks = 7;
    const previous = savedStudio(d, 18);
    expect(studioDigest(previous)).toBe('92ef5ac7bb0488b416cd2421494feae2dbac0468f07245491e3ca1be3f82d73c');
    const old = previous.retouch!.goal,
      now = buildPlan(d).retouch!.goal;
    for (let i = 0; i < 16; i++) {
      const s = now.slots[1]!.shoot!;
      s.composition = i;
      old.slots[1]!.shoot!.composition = i;
      const area = studyArea(s)!;
      const text = rendered(now)[1]!;
      expect(studyArea(old.slots[1]!.shoot!)).toBe(area);
      if (area === 'edge') {
        expect(text).toMatch(/^超近景，只取一侧/);
        expect(text).toContain('三条画框边');
        expect(camera(now, 1).art.scene).toContain('单色');
        expect(text).not.toMatch(/拼色|孔眼|配件|屏幕|一半|色块/);
        expect(rendered(old)[1]).toContain('背景占约一半');
      } else if (area === 'middle') {
        expect(text).toMatch(/^超近景，只取中段/);
        expect(text).toContain('两端都在画外');
      } else {
        expect(text).toEqual(rendered(old)[1]);
        expect(camera(now, 1).art).toEqual(camera(old, 1).art);
      }
    }
  });
  it('keeps purchased v12 sets and v8 studies intact when a new order uses the tighter crop', () => {
    const d = shoot();
    const before = savedStudio(d, 12);
    expect(studioDigest(before)).toBe('785101dff4e31d3b21743f036c0145851dd0986dfe39d2e8b6cdfc546096d8b5');
    const old = before.retouch!.goal;
    const order = buildPlan(d),
      now = order.retouch!.goal;
    expect(old.slots[1]!.shoot!.styling!.version).toBe(8);
    expect(now.editor!.direction!.styling).toBe(20);
    expect(now.slots.map((s) => s.shoot!.styling?.version)).toEqual([12, 20, 12]);
    expect(order.retouch!.version).toEqual(before.retouch!.version);
    expect(order.retouch!.guideSlotIds).not.toContain(now.slots[1]!.id);
    expect(studyArea(now.slots[1]!.shoot!)).toEqual(studyArea(old.slots[1]!.shoot!));
    const previousCrop = savedStudio(d, 20);
    expect(rendered(previousCrop)).toEqual(rendered(before));
    for (const i of [0, 2]) {
      expect(rendered(previousCrop.retouch!.goal)[i]).toBe(rendered(old)[i]);
      expect(now.slots[i]!.shoot!.environment).toBe(old.slots[i]!.shoot!.environment);
      expect(camera(previousCrop.retouch!.goal, i).art.frame).toBe(camera(old, i).art.frame);
      if (i === 0) expect(camera(now, i).art.frame).toBe(camera(old, i).art.frame);
      else expect(camera(now, i).art.frame).toContain('约四成');
    }
    expect(rendered(now)[1]).toBe(rendered(previousCrop.retouch!.goal)[1]);
    d.photos[0]!.report!.recentStudies = [studyArea(old.slots[1]!.shoot!)!];
    const moved = completed(d),
      g = moved.retouch!.goal;
    expect(studyArea(g.slots[1]!.shoot!)).not.toBe(studyArea(old.slots[1]!.shoot!));
    const edit = fromTask(moved, 'adjust');
    edit.set.edits.compact[2] = '本张改成浅色背景';
    const adjusted = buildPlan(edit);
    const next = adjusted.retouch!.goal;
    expect(next.editor!.direction!.studyShift).toBe(g.editor!.direction!.studyShift);
    expect(imageKey(next, next.slots[1]!)).toBe(imageKey(g, g.slots[1]!));
    expect(chargeableSlots(edit, adjusted)).toEqual([]);
    // Freeform API facts are not permission to apply a new automatic crop.
    g.brief.sellingPoints = '细节参考说明';
    expect(planShot(g, g.slots[1]!, 1).styling?.version).not.toBe(20);
    expect(commercePlanSchema.safeParse(g).success).toBe(false);
  });

  it.each(['vertical', 'horizontal', 'diagonal', 'balanced'] as const)(
    'ties the four distinct boundaries, scale and backdrop to the observed %s axis',
    (axis) => {
      const d = shoot();
      d.photos[0]!.report!.profile.geometry!.axis = axis;
      const current = buildPlan(d).retouch!.goal;
      const shot = current.slots[1]!.shoot!;
      const styles = new Map<StudyArea, string>();
      for (let i = 0; i < 16; i++) {
        shot.composition = i;
        const area = studyArea(shot)!;
        const text = rendered(current)[1]!;
        const { art } = camera(current, 1);
        const summary = shootText(current, 1);
        expect(summary).toContain(art.name);
        expect(art.name).toBe(settingLabel(shot.environment, shot));
        expect(summary).toContain(art.detail);
        expect(text).toContain('替换原背景和台面');
        expect(text).toContain('浅压印');
        expect(text).toContain('掠光');
        expect(text).toContain('保留实拍朝向');
        expect(text).not.toMatch(/没有空隙时|调整视角|纹理细节铺满|中灰底|疑似有一列/);
        expect(text).toContain(
          {
            upper: axis === 'horizontal' ? '画面左端' : axis === 'diagonal' ? '斜向较高的一端' : '最上端',
            lower: axis === 'horizontal' ? '画面右端' : axis === 'diagonal' ? '斜向较低的一端' : '最下端',
            middle: '从两处画框边缘穿出',
            edge: '背景占约三成',
          }[area],
        );
        styles.set(area, art.scene);
      }
      expect(styles.size).toBe(4);
      expect(new Set(styles.values()).size).toBe(4);
    },
  );

  it('varies the lighting and backdrop across all sixteen environments without changing the selected part', () => {
    const d = shoot(),
      goal = buildPlan(d).retouch!.goal;
    const shot = goal.slots[1]!.shoot!;
    const area = studyArea(shot);
    const options = Array.from({ length: 16 }, (_, n) => {
      shot.environment = n;
      expect(studyArea(shot)).toBe(area);
      return camera(goal, 1).art;
    });
    expect(new Set(options.map((x) => x.name)).size).toBe(16);
    expect(new Set(options.map((x) => x.scene)).size).toBe(4);
    expect(new Set(options.map((x) => x.lighting)).size).toBe(4);
    d.photos[0]!.report!.profile.tone = 'warm';
    const warm = buildPlan(d).retouch!.goal;
    for (let n = 0; n < 16; n++) {
      warm.slots[1]!.shoot!.environment = n;
      expect(camera(warm, 1).art.scene).not.toBe(options[n]!.scene);
    }
  });

  it('keeps whole-frame counts out of cropped shots without changing old paid instructions', () => {
    const d = shoot();
    d.photos[0]!.report!.profile.marks = 7;
    const goal = buildPlan(d).retouch!.goal;
    const [hero, detail] = rendered(goal);
    expect(hero).toContain('实拍上疑似可见一列 7');
    const legacy = rendered(savedStudio(d, 16).retouch!.goal)[1]!;
    expect(legacy).toContain('疑似有一列 7');
    expect(legacy).toContain('整排清晰入镜');
    for (let i = 0; i < 16; i++) {
      goal.slots[1]!.shoot!.composition = i;
      const crop = rendered(goal)[1]!;
      expect(crop).toContain('只核对本裁切内');
      expect(crop).toContain('商品原图');
      expect(crop).toContain('可见段');
      expect(crop).not.toMatch(/一列 7|商品主图|主体占约八成|数量、配件位置/);
    }
    expect(detail).toContain('截断处不补全');
    expect(detail).toContain('不写数字');
    expect(rendered(savedStudio(d, 12).retouch!.goal)[1]).not.toContain('一列 7');
  });

  it('treats a rim and its adjoining shoulder as one area, including across a phase boundary', () => {
    const d = shoot();
    const first = buildPlan({ ...d, variant: 0 }).retouch!.goal.slots[1]!.shoot!;
    const second = buildPlan({ ...d, variant: 1 }).retouch!.goal.slots[1]!.shoot!;
    expect(first.styling?.version).toBe(20);
    expect(studyArea(first)).toBe('upper');
    expect(studyArea(second)).toBe('upper');
    expect(studyShift(second, ['upper'])).toBeDefined();
    expect(studyArea({ ...second, limited: true })).toBeUndefined();
    expect(studyArea({ ...second, pieces: 2 })).toBeUndefined();
    expect(studyArea({ ...second, styling: undefined })).toBeUndefined();
  });
  it('finds a different physical area for every measured band and any pair of prior areas', () => {
    const photo = buildPlan(shoot()).retouch!.goal.slots[1]!.shoot!;
    for (const emphasis of ['upper', 'middle', 'lower', 'even'] as const) {
      for (let composition = 0; composition < 16; composition++) {
        const shot = { ...photo, composition, staging: { ...photo.staging!, emphasis } };
        for (const first of areas)
          for (const next of areas) {
            const history = [first, next];
            const shift = studyShift(shot, history);
            expect(Boolean(shift)).toBe(history.includes(studyArea(shot)!));
            const after = studyArea({ ...shot, composition: (composition + (shift ?? 0)) % 16 });
            expect(after).toBeDefined();
            expect(history).not.toContain(after);
          }
      }
    }
  });
  it.each(['listing', 'compact'] as const)(
    'changes only the eligible study in %s and freezes a purchased preview',
    (mode) => {
      const form = shoot(mode),
        i = mode === 'compact' ? 1 : 3;
      const prev = buildPlan(form).retouch!.goal;
      const prior = studyArea(prev.slots[i]!.shoot!)!;
      expect(prior).toBeDefined();
      form.photos[0]!.report!.recentStudies = [prior];
      const task = completed(form);
      const next = task.retouch!.goal;
      expect(next.editor?.direction?.studyShift).toBeGreaterThan(0);
      expect(studyArea(next.slots[i]!.shoot!)).not.toBe(prior);
      expect(next.slots.map((s) => s.shoot!.environment)).toEqual(
        prev.slots.map((s) => s.shoot!.environment),
      );
      const keep = (p: CommercePlan) => rendered(p).filter((_, index) => index !== i);
      expect(keep(next)).toEqual(keep(prev));
      const adjusted = fromTask(task, 'adjust');
      adjusted.photos[0]!.report = {
        ...form.photos[0]!.report!,
        recentStudies: [studyArea(next.slots[i]!.shoot!)!],
      };
      expect(rendered(buildPlan(adjusted).retouch!.goal)).toEqual(rendered(next));
      adjusted.set.mode = mode === 'compact' ? 'listing' : 'compact';
      expect(buildPlan(adjusted).retouch!.goal.editor!.direction!.studyShift).toBeUndefined();
      const corrupted = structuredClone(next);
      delete corrupted.editor!.direction!.studyShift;
      expect(commercePlanSchema.safeParse(corrupted).success).toBe(false);
      corrupted.editor!.direction!.studyShift = 4 as never;
      expect(commercePlanSchema.safeParse(corrupted).success).toBe(false);
    },
  );
  it('carries a selected compatible area into a new shoot, blocking mismatched or failed orders', () => {
    const task = completed(shoot());
    Object.assign(task, task.retouch!.goal, { retouch: undefined });
    const detail = task.slots[1]!;
    const run = task.runs[0]!;
    for (const slot of task.slots.slice(1)) {
      const item = { ...run.items[0]!, slotId: slot.id, generationId: id(), compatibilityHash: slot.id };
      task.slotHashes[slot.id] = slot.id;
      run.items.push(item);
      task.selections.push({ ...item, version: 1 });
    }
    const remembered = () => replanFromOriginals(task).photos[0]!.priorShoot!.study;
    expect(remembered()).toBe(studyArea(detail.shoot));
    const reshoot = replanFromOriginals(task);
    const previous = [task.slots[0]!.shoot!.environment, task.slots[2]!.shoot!.environment];
    expect(reshoot.photos[0]!.priorShoot!.rooms).toEqual(previous);
    reshoot.photos[0]!.report = { profile: observed, historyAvailable: false, recent: [] };
    reshoot.retouchMode = 'first';
    const next = buildPlan(reshoot).retouch!.goal;
    expect(next.slots.filter((_, i) => i !== 1).every((s) => !previous.includes(s.shoot!.environment))).toBe(
      true,
    );
    task.slotHashes[detail.id] = 'other';
    expect(remembered).toThrow(/原任务已变化/);
    task.slotHashes[detail.id] = detail.id;
    run.items[1]!.status = 'failed';
    expect(remembered).toThrow(/原任务已变化/);
  });
  it('rotates the detail in an automatically assigned batch but never after the user picks a direction', () => {
    const d = shoot();
    d.photos.push({ ...structuredClone(d.photos[0]!), id: id(), key: id() });
    const split = splitProducts(d);
    expect(split).toHaveLength(2);
    for (const child of split) {
      const target = () => buildPlan(child).retouch!.goal;
      expect(child.arrangement?.[0]).toBe(child.variant);
      const shot = target().slots[1]!.shoot!;
      child.photos[0]!.report!.recentStudies = [studyArea(shot)!];
      expect(target().editor!.direction!.studyShift).toBeGreaterThan(0);
      child.variant = (child.variant! + 1) % 16;
      delete child.photos[0]!.report!.recentStudies;
      const fresh = target();
      child.photos[0]!.report!.recentStudies = [studyArea(fresh.slots[1]!.shoot!)!];
      expect(target().editor!.direction!.studyShift).toBeUndefined();
      expect(rendered(target())).toEqual(rendered(fresh));
      child.arrangement = undefined;
      expect(target().editor!.direction!.studyShift).toBeUndefined();
    }
  });
  it('cannot unlock a limited image by passing old detail observations', () => {
    const d = shoot();
    d.photos[0]!.report!.profile.clarity = 'limited';
    d.photos[0]!.report!.recentStudies = ['upper'];
    expect(() => buildPlan(d)).toThrow(/直接使用原片/);
  });
  it('does not redirect hand-picked, explicit or multi-item shots', () => {
    for (const change of [
      (d: ReturnType<typeof shoot>) => {
        d.variant = 1;
      },
      (d: ReturnType<typeof shoot>) => {
        d.set.edits.compact[1] = '特写只看上沿';
      },
      (d: ReturnType<typeof shoot>) => {
        d.creativeMain = false;
      },
      (d: ReturnType<typeof shoot>) => {
        d.photos[0]!.pieces = 2;
      },
      (d: ReturnType<typeof shoot>) => {
        d.photos[0]!.report!.profile.geometry!.busy = true;
      },
      (d: ReturnType<typeof shoot>) => {
        d.retouchMode = undefined;
      },
      (d: ReturnType<typeof shoot>) => {
        d.retouchMode = 'reference';
      },
    ]) {
      const d = shoot();
      change(d);
      const p = buildPlan(d);
      const original = p.retouch?.goal ?? p;
      for (const area of areas) {
        d.photos[0]!.report!.recentStudies = [area];
        const revised = buildPlan(d);
        expect(rendered(revised.retouch?.goal ?? revised)).toEqual(rendered(original));
      }
    }
  });
});

describe('the last physical studio set', () => {
  function studio(mode: 'listing' | 'compact' = 'compact') {
    const d = sample();
    d.retouchMode = 'first';
    d.set.mode = mode;
    return d;
  }
  const all = Array.from({ length: 16 }, (_, i) => i);
  const rooms = (d: ReturnType<typeof studio>) =>
    buildPlan(d).retouch!.goal.slots.map((s) => s.shoot!.environment);

  it('reserves real sets across positions even before one product has a delivery history', () => {
    const assigned: number[][] = [];
    const physical = new Set<number>();
    for (let n = 0; n < 5; n++) {
      const row = allocateScenes(all, 5, [], [], assigned, [], [], true).sequence;
      expect(new Set(row).size).toBe(5);
      for (const [i, room] of row.entries()) {
        expect(assigned.some((prior) => prior[i] === room)).toBe(false);
        if (i % 2 === 0) {
          expect(physical.has(room)).toBe(false);
          physical.add(room);
        }
      }
      assigned.push(row);
    }
    expect(physical.size).toBe(15);
    // The sixth product cannot have 18 distinct physical sets among 16 rooms.
    const last = allocateScenes(all, 5, [], [], assigned, [], [], true).sequence;
    expect(new Set(last).size).toBe(5);
    expect(physical.has(last[0]!)).toBe(false);
  });
  it('looks across camera positions of the most recent neighboring product only on a fresh automatic set', () => {
    for (const mode of ['compact', 'listing'] as const) {
      const d = studio(mode);
      const prior = rooms(d);
      const shown = prior.filter((_, i) => i % 2 === 0);
      d.photos[0]!.report!.adjacentRooms = shown;
      expect(
        rooms(d)
          .filter((_, i) => i % 2 === 0)
          .some((n) => shown.includes(n)),
      ).toBe(false);
      const task = completed(d);
      const edit = fromTask(task, 'adjust');
      edit.photos[0]!.report = {
        ...d.photos[0]!.report!,
        adjacentRooms: rooms(d).filter((_, i) => i % 2 === 0),
      };
      const same = buildPlan(edit);
      expect(rendered(same)).toEqual(rendered(task));
      expect(chargeableSlots(edit, same)).toEqual([]);
      const manual = studio(mode);
      manual.variant = prior[0]!;
      const selected = rooms(manual);
      manual.photos[0]!.report!.adjacentRooms = shown;
      expect(rooms(manual)).toEqual(selected);
    }
  });
  it('freezes the original compact lights, the old expansion and saved unlit listings', () => {
    for (const mode of ['compact', 'listing'] as const) {
      const base = completed(studio(mode));
      const goal = base.retouch!.goal;
      if (mode === 'compact') goal.editor!.direction!.sceneLight = 1;
      else delete goal.editor!.direction!.sceneLight;
      goal.slots.forEach((s, i) => (s.shoot = planShot(goal, s, i)));
      const proof = commercePlanSchema.parse(retouchPreview(commercePlanSchema.parse(goal), 'first'));
      expect(studioDigest(proof)).toBe(
        mode === 'compact'
          ? 'd2485f356255e50e39d93970a91dd197d85a46f39fde608b3b23c5f6abdc4eb0'
          : '60b456197cb3dd2b2f54e50e22f6556586de726a6ec8992315cb7dabbe6ba317',
      );
      const reopened = fromTask({ ...base, ...proof }, 'adjust');
      expect(studioDigest(buildPlan(reopened))).toBe(studioDigest(proof));
      reopened.set.mode = mode === 'compact' ? 'listing' : 'compact';
      const expanded = commercePlanSchema.parse(buildPlan(reopened));
      expect(studioDigest(expanded)).toBe(
        mode === 'compact'
          ? '46741bd18c79c2759f6df86719349fb81589ff076207c4dc2dab9f118fff40f2'
          : '608d0933f1b3bfe5c40815022d6d1a3ab4395dc5861ff155a50d534c065ae82a',
      );
    }
  });

  it.each(['listing', 'compact'] as const)(
    'separates the foreground only in supported physical views of a new %s',
    (mode) => {
      const surfaces = new Set<string>();
      for (const variant of all) {
        const d = studio(mode);
        d.family = id();
        d.variant = variant;
        d.arrangement = [0, 1, 8, 3, 4].slice(0, mode === 'listing' ? 5 : 3).map((n) => (variant + n) % 16);
        const plan = commercePlanSchema.parse(buildPlan(d));
        const g = plan.retouch!.goal;
        expect(g.editor!.direction!.sceneLight).toBe(2);
        expect(g.slots.map((s) => s.shoot?.styling?.sceneLight)).toEqual(
          g.slots.map((_, i) => (i === 0 || i === 2 ? 2 : undefined)),
        );
        const list = rendered(g);
        for (const i of [0, 2]) {
          expect(list[i]).toContain('原背景和承托面');
          expect(list[i]).toContain('实际大小');
          expect(list[i]).not.toMatch(/商品放在干燥的岸边|原图桌面不变|实物在清晰中景|原片的台面不变/);
          const room = g.slots[i]!.shoot!.environment;
          if ([3, 4, 5, 7, 8, 9, 10, 11, 14, 15].includes(room)) {
            expect(list[i]).toContain('前景');
            expect(list[i]).toContain('后缘');
          }
        }
        surfaces.add(camera(g, 0).art.surface);
        expect(list[2]).not.toMatch(/接近一半|上方的三分交点/);
        expect(list[2]).toContain('四成');
        const forged = structuredClone(g);
        forged.slots[2]!.shoot!.styling!.sceneLight = 1;
        expect(commercePlanSchema.safeParse(forged).success).toBe(false);
        if (mode === 'listing') for (const index of [1, 3, 4]) expect(list[index]).not.toContain('实际大小');
      }
      expect(surfaces.size).toBeGreaterThanOrEqual(14);
    },
  );
  it('lets deactivated and adjusted shots keep their own instructions when reopening five shots', () => {
    const d = studio('listing');
    const t = completed(d);
    const edit = fromTask(t, 'adjust');
    edit.set.edits.listing[0] = '白底均匀光';
    const changed = commercePlanSchema.parse(buildPlan(edit)).retouch!.goal;
    expect(changed.slots[0]!.shoot?.styling?.sceneLight).toBeUndefined();
    expect(changed.slots[2]!.shoot?.styling?.sceneLight).toBe(2);
    edit.set.edits.listing[2] = '实拍指定木桌';
    const plain = commercePlanSchema.parse(buildPlan(edit)).retouch!.goal;
    expect(plain.editor?.direction?.sceneLight).toBeUndefined();
    const old = structuredClone(changed);
    old.editor!.direction!.sceneLight = 1;
    expect(commercePlanSchema.safeParse(old).success).toBe(false);
    const reduce = fromTask(t, 'adjust');
    reduce.set.mode = 'compact';
    const compact = commercePlanSchema.parse(buildPlan(reduce));
    expect(rendered(compact)[0]).toBe(rendered(t)[0]);
    expect(chargeableSlots(reduce, compact)).toEqual([]);
  });
  it.each([
    '超大双门冰箱',
    '实木床架',
    '落地书柜',
    '三件套',
    '衬衣',
    '礼品包装盒',
    'leather armchair',
    'pair of headphones',
    'floor lamp',
    'large refrigerator',
  ])('does not miniaturize %s', (description) => {
    const d = studio('listing');
    d.description = description;
    const p = commercePlanSchema.parse(buildPlan(d));
    expect(p.retouch!.goal.editor?.direction?.sceneLight).toBeUndefined();
    expect(rendered(p).join('')).not.toContain('实际大小');
  });
  it('lights each physical set from its own sources without consulting another shot', () => {
    const heroLights = new Set<string>(),
      wideLights = new Set<string>();
    for (const variant of all) {
      const d = studio();
      d.family = id();
      d.variant = variant;
      d.arrangement = [variant, (variant + 1) % 16, (variant + 8) % 16];
      const order = commercePlanSchema.parse(buildPlan(d));
      const g = order.retouch!.goal;
      expect(g.editor!.direction!.sceneLight).toBe(2);
      expect(g.slots.map((s) => s.shoot?.styling?.sceneLight)).toEqual([2, undefined, 2]);
      expect(g.slots.map((s) => s.shoot?.environment)).toEqual(d.arrangement);
      const [hero, study, wide] = rendered(g);
      expect(rendered(order)[0]).toContain(hero);
      for (const t of [hero!, wide!]) {
        expect(t).toContain('原背景和承托面');
        expect(t).not.toContain('原始样片的摄影线索');
        expect(t).not.toMatch(/undefined|\[object Object\]/);
      }
      expect(study).not.toContain('原背景和承托面');
      const front = camera(g, 0).art,
        far = camera(g, 2).art;
      expect(front.lighting).not.toEqual(far.lighting);
      expect(front.scene).toContain('布景用');
      expect(far.scene).toContain('只在远处');
      if (variant === 2) {
        expect(front.lighting).toContain('斜向');
        expect(hero).not.toContain('竖向窄亮带');
      }
      heroLights.add(front.lighting);
      wideLights.add(far.lighting);
      const forged = structuredClone(g);
      forged.slots[1]!.shoot!.styling!.sceneLight = 1;
      expect(commercePlanSchema.safeParse(forged).success).toBe(false);
      delete forged.slots[1]!.shoot!.styling!.sceneLight;
      delete forged.editor!.direction!.sceneLight;
      expect(commercePlanSchema.safeParse(forged).success).toBe(false);
    }
    expect(heroLights.size).toBe(16);
    expect(wideLights.size).toBe(16);
    for (const t of wideLights) expect(heroLights.has(t)).toBe(false);
  });
  it('replans an adopted cover from verified originals as a fresh proof without the old guide', () => {
    const d = studio();
    const t = completed(d);
    const approval = applyRetouch(t, {
      taskId: t.id,
      revision: t.revision,
      generationId: t.selections[0]!.generationId,
      selectionVersion: 1,
      ...(t.retouch!.guideSlotIds.length && { referenceId: id() }),
    });
    const task = { ...t, ...approval, revision: 2 };
    const run = task.runs[0]!;
    for (const slot of task.slots.slice(1)) {
      const item = { ...run.items[0]!, slotId: slot.id, generationId: id(), compatibilityHash: slot.id };
      task.slotHashes[slot.id] = slot.id;
      run.items.push(item);
      task.selections.push({ ...item, version: 1 });
    }
    const [original] = task.brief.productReferenceIds;
    for (const dates of [undefined, {}, { [original!]: 'bad' }, { [original!]: new Date(0).toISOString() }])
      expect(() => replanFromOriginals({ ...task, referenceExpiresAt: dates })).toThrow();
    task.referenceExpiresAt = { [original!]: new Date(Date.now() + 600000).toISOString() };
    const form = replanFromOriginals(task);
    expect(form.retouchMode).toBe('first');
    expect(form.photos).toHaveLength(1);
    expect(form.taskId).toBeUndefined();
    expect(form.photos[0]!.report).toBeUndefined();
    form.photos[0]!.report = d.photos[0]!.report;
    const fresh = buildPlan(form);
    expect(fresh.retouch?.stage).toBe('preview');
    expect(fresh.slots[0]!.referenceIds).toEqual([original]);
    expect(chargeableSlots(form, fresh)).toEqual([fresh.slots[0]!.id]);
  });
  it('retains the same paid cover when expanding a daylight set without lighting the new slots', () => {
    const d = studio();
    d.photos[0]!.report!.profile.upperArc = true;
    const task = completed(d);
    expect(task.slots[0]!.shoot?.styling?.sceneLight).toBe(2);
    const more = fromTask(task, 'adjust');
    more.set.mode = 'listing';
    const expanded = commercePlanSchema.parse(buildPlan(more));
    expect(expanded.slots[0]!.id).toBe(task.slots[0]!.id);
    expect(expanded.retouch!.goal.slots.map((s) => s.shoot?.styling?.sceneLight)).toEqual([
      2,
      undefined,
      2,
      undefined,
      undefined,
    ]);
    expect(rendered(expanded)[0]).toBe(rendered(task)[0]);
    expect(chargeableSlots(more, expanded)).toEqual([]);
  });
  it('keeps a paid cover through an edit to a different room and decouples the accepted lighting', () => {
    const d = studio();
    d.photos[0]!.report!.profile.upperArc = true;
    const task = completed(d);
    const g = task.retouch!.goal;
    const accepted = applyRetouch(task, {
      taskId: task.id,
      revision: 1,
      generationId: task.selections[0]!.generationId,
      selectionVersion: 1,
      referenceId: id(),
    });
    expect(rendered(accepted)[2]).toContain('第2张的器身受光');
    expect(rendered(accepted)[0]).toBe(rendered(task)[0]);
    const edit = fromTask(task, 'adjust');
    expect(chargeableSlots(edit, buildPlan(edit))).toEqual([]);
    edit.set.edits.compact[2] = '在书房里用右侧窗光';
    const changed = commercePlanSchema.parse(buildPlan(edit));
    expect(rendered(changed)[0]).toBe(rendered(task)[0]);
    expect(changed.retouch!.goal.slots[2]!.shoot!.styling?.sceneLight).toBeUndefined();
    expect(changed.retouch!.goal.slots[0]!.shoot).toEqual(g.slots[0]!.shoot);
    expect(chargeableSlots(edit, changed)).toEqual([]);
    const plain = buildPlan({ ...edit, retouchMode: undefined });
    expect(plain.editor?.direction?.sceneLight).toBeUndefined();
  });
  it('distinguishes a requested light or set from the intrinsic color of the product', () => {
    const d = studio();
    const custom = [
      '蜂窝质感底板',
      '棚内无缝白纸',
      '米黄色底',
      '暖调，雨天',
      '斜阳穿过',
      '软箱照射',
      '柔焦',
      '冷色温',
      '暖调低饱和',
      '按这张照片重做',
      '保留原图对比度',
      'warm softbox',
      'sunrise',
      'underexposed',
      'same contrast',
      'bright red gradient',
      '清晨书房的深色茶几',
      '放在吧台',
      '大理石上',
      '晚霞映着花园',
      '室内草坪',
      'in a garden at twilight',
      'golden hour',
      'sunlit wooden shelf',
      '泳池边',
      '工业风橱窗',
      '奶油风咖啡馆',
    ];
    for (const description of custom) {
      const order = buildPlan({ ...d, description });
      expect(
        order.retouch!.goal.slots.some((s) => s.shoot?.styling?.sceneLight),
        description,
      ).toBe(false);
      expect(order.retouch!.goal.editor!.direction!.sceneLight, description).toBeUndefined();
      const before = savedStudio({ ...d, description }, 12);
      expect(rendered(order)).toEqual(rendered(before));
    }
    for (const description of [
      '黑色不锈钢迷你保温杯',
      '红色陶瓷马克杯',
      '蓝釉小花瓶',
      'black watch',
      '防漏锁扣桌面杯',
      '安全锁扣不烫手的保温杯',
    ]) {
      const g = buildPlan({ ...d, description }).retouch!.goal;
      expect(g.slots[0]!.shoot?.styling?.sceneLight, description).toBe(2);
    }
  });
  it('leaves past, manually staged, direct and unmeasured products on their own lighting', () => {
    const d = studio();
    for (const order of [
      savedStudio(d, 20),
      savedStudio(studio('listing'), 20),
      buildPlan({ ...d, variant: 0 }),
      buildPlan({ ...d, retouchMode: undefined }),
      buildPlan({ ...d, keepMood: false }),
      buildPlan({ ...d, retouchMode: 'reference' }),
    ]) {
      const g = order.retouch?.goal ?? order;
      expect(g.editor!.direction!.sceneLight).toBeUndefined();
      expect(g.slots.some((s) => s.shoot?.styling?.sceneLight)).toBe(false);
    }
    for (const text of [
      '白底',
      '请保留原图光线',
      '左边一束硬光',
      '日落海边',
      'keep the background',
      'soft light',
    ]) {
      const g = buildPlan({ ...d, description: text }).retouch!.goal;
      expect(
        g.slots.some((s) => s.shoot?.styling?.sceneLight),
        text,
      ).toBe(false);
    }
    d.photos[0]!.report!.profile.geometry!.busy = true;
    const plain = buildPlan(d).retouch!.goal;
    expect(plain.slots.some((s) => s.shoot?.styling?.sceneLight)).toBe(false);
    expect(plain.editor?.direction?.sceneLight).toBeUndefined();
    plain.editor!.direction!.sceneLight = 1;
    expect(commercePlanSchema.safeParse(plain).success).toBe(false);
    const old = fromTask(completed({ ...studio(), description: '仅白底' }), 'adjust');
    old.description = '';
    expect(buildPlan(old).retouch!.goal.editor?.direction?.sceneLight).toBeUndefined();
  });

  it.each(['compact', 'listing'] as const)(
    'protects all real positions in %s even without a prior cover',
    (mode) => {
      const d = studio(mode);
      const last = rooms(d);
      const r = d.photos[0]!.report!;
      const previous = last.filter((_, i) => i % 2 === 0);
      r.positionScenes = [[], [], [], [], []];
      r.recentRooms = previous;
      expect(
        rooms(d)
          .filter((_, i) => i % 2 === 0)
          .every((n) => !previous.includes(n)),
      ).toBe(true);
      expect(JSON.stringify(buildPlan(d))).not.toContain('recentRooms');
      const physical = rooms(d)
        .filter((_, i) => i % 2 === 0)
        .map((n) => sceneFamilies[n]);
      expect(new Set(physical).size).toBe(physical.length);
      expect(physical[0]).not.toBe(sceneFamilies[previous[0]!]);
      const task = completed(d);
      const old = fromTask(task, 'adjust');
      const first = rooms(old);
      old.photos[0]!.report = { ...r, recentRooms: [first[0]!] };
      expect(rooms(old)).toEqual(first);
    },
  );
  it('prefers the last physical backgrounds to older collisions when it can, without wasting the study', () => {
    const r = allocateScenes(
      all,
      3,
      all,
      [[1], [6], [14]],
      [],
      [all.filter((n) => n !== 14), all.filter((n) => n !== 14), all.filter((n) => n !== 1)],
      [],
      true,
      undefined,
      [1, 14],
    );
    expect(r.sequence[1]).toBe(14);
    expect([r.sequence[0], r.sequence[2]].some((n) => n === 14 || n === 1)).toBe(false);
    const scarce = allocateScenes([0, 1], 3, [], [[0]], [[5, 6, 7]], [], [], true, undefined, [1]);
    expect(scarce.variant).toBe(1);
    expect(Number.isSafeInteger(scarce.conflicts)).toBe(true);
    expect(scarce.sequence.some((n, i) => n === [5, 6, 7][i])).toBe(false);
  });
  it('keeps manual choices, white and direct orders independent of this optional observation', () => {
    for (const lock of ['user', 'white', 'manual', 'direct', 'slot'] as const) {
      const d = studio();
      if (lock === 'white') d.creativeMain = false;
      if (lock === 'user') d.variant = 2;
      if (lock === 'manual') d.manual = true;
      if (lock === 'direct') d.retouchMode = undefined;
      if (lock === 'slot') d.set.edits.compact[2] = '在窗台拍摄';
      const shots = () => {
        const plan = buildPlan(d);
        return rendered(plan.retouch?.goal ?? plan);
      };
      const original = shots();
      const plan = buildPlan(d);
      d.photos[0]!.report!.recentRooms = [(plan.retouch?.goal ?? plan).slots[2]!.shoot!.environment];
      expect(shots(), lock).toEqual(original);
    }
  });
  it('keeps split choices through a mode change but releases the reservation for a manual variant', () => {
    const d = studio();
    const old = rooms(d);
    d.photos[0]!.report!.recentRooms = [old[0]!, old[2]!];
    d.photos.push({ ...structuredClone(d.photos[0]!), id: id(), key: id() });
    const children = splitProducts(d);
    const seen: number[] = [];
    for (const c of children) {
      expect(c.set.mode).toBe('compact');
      const initial = rooms(c);
      const past = c.photos[0]!.report!.recentRooms!;
      expect(initial[0]).toBe(c.variant);
      expect(seen).not.toContain(initial[0]);
      seen.push(initial[0]!);
      c.set.mode = 'listing';
      const next = rooms(c);
      expect(next.slice(0, 3)).toEqual(initial);
      for (const i of [0, 2, 4]) expect(past).not.toContain(next[i]);
      expect(new Set(next).size).toBe(5);
      expect(buildPlan(c).retouch!.goal.editor!.direction!.arrangement).toEqual(next);
      delete c.arrangement;
      expect(buildPlan(c).retouch!.goal.editor!.direction!.arrangement).toBeUndefined();
    }
  });
});
describe('a single product in colored low light', () => {
  const automatic = () => {
    const d = sample();
    d.retouchMode = 'first';
    d.set.mode = 'compact';
    Object.assign(d.photos[0]!.report!.profile, {
      geometry: { axis: 'balanced', busy: false },
      light: 'low',
      ground: 'dark',
      contrast: 'soft',
      edgeColors: ['blue', 'magenta'],
    });
    return d;
  };
  const versions = (p: CommercePlan) => p.slots.map((s) => s.shoot?.styling?.version);

  function retainedNight(version: 14 | 15 | 17 | 19 | 21 | 22 | 23, mode: 'compact' | 'listing') {
    const d = automatic();
    d.photos[0]!.report!.profile.rimAboveColumn = true;
    d.set.mode = mode;
    const task = completed(d);
    const goal = task.retouch!.goal;
    goal.editor!.direction!.styling = version;
    goal.slots.forEach((slot, i) => (slot.shoot = planShot(goal, slot, i)));
    const proof = commercePlanSchema.parse(retouchPreview(commercePlanSchema.parse(goal), 'first'));
    return { ...task, ...proof };
  }
  it.each([14,15,17,19,21,22,23] as const)('preserves a paid v%s night cover when widening and narrowing its set', (version) => {
    const t = retainedNight(version,'compact');
    const f = fromTask(t,'adjust');
    expect(chargeableSlots(f,buildPlan(f))).toEqual([]);
    f.set.mode = 'listing';
    const wide = commercePlanSchema.parse(buildPlan(f));
    const goal = wide.retouch!.goal;
    expect(rendered(wide)).toEqual(rendered(t));
    expect(wide.slots[0]?.id).toBe(t.slots[0]?.id);
    expect(chargeableSlots(f,wide)).toEqual([]);
    expect(versions(goal)).toEqual([version,3,version,3,3]);
    const guide=version>=21;
    expect(wide.retouch!.guideSlotIds).toEqual(guide?[goal.slots[2]!.id]:[]);
    const accepted=commercePlanSchema.parse(applyRetouch(wide,{
      taskId:t.id,revision:t.revision,generationId:t.selections[0]!.generationId,selectionVersion:1,
      ...(guide&&{referenceId:id()})
    }));
    expect(rendered(accepted)[0]).toEqual(rendered(t)[0]);
    for(const [i,s] of accepted.slots.entries()) expect(s.referenceIds.length).toBe(guide && i===2 ? 2 : 1);
    const re = fromTask({...t,...wide},'adjust');
    expect(chargeableSlots(re,buildPlan(re))).toEqual([]);
    expect(rendered(buildPlan(re))).toEqual(rendered(t));
    re.set.mode='compact';
    expect(rendered(buildPlan(re))).toEqual(rendered(t));
    expect(chargeableSlots(re,buildPlan(re))).toEqual([]);
    re.set.mode='listing';
    re.set.edits.listing[2]='从上方斜拍，使用原图';
    const edited=commercePlanSchema.parse(buildPlan(re));
    expect(chargeableSlots(re,edited)).toEqual([]);
    expect(edited.retouch!.guideSlotIds).toEqual([]);
    re.set.edits.listing[0]='换成用户选定的红色墙面';
    expect(chargeableSlots(re,buildPlan(re))).toEqual([t.slots[0]!.id]);
  });
  it.each([14,15,17,19,21,22] as const)('keeps an archived five-shot v%s set on its original camera', (version) => {
    const t = retainedNight(version,'listing');
    expect(versions(t.retouch!.goal)).toEqual([3,3,3,3,3]);
    const f=fromTask(t,'adjust');
    expect(rendered(buildPlan(f))).toEqual(rendered(t));
    f.set.mode='compact';
    const changed=commercePlanSchema.parse(buildPlan(f));
    expect(rendered(changed)).toEqual(rendered(t));
    expect(chargeableSlots(f,changed)).toEqual([]);
    const restored=fromTask({...t,...changed},'adjust');
    restored.set.mode='listing';
    expect(rendered(buildPlan(restored))).toEqual(rendered(t));
  });
  it('keeps paid night views and manually selected variations unchanged', () => {
    const d = automatic();
    d.photos[0]!.report!.profile.rimAboveColumn = true;
    const original = sample();
    original.retouchMode = 'first';
    original.set.mode = 'compact';
    expect(studioDigest(savedStudio(original, 20))).toBe(
      '627b713ef983ef7ddf984f427a00207778a734b101f91e1ed077d827b342f7b5',
    );
    const v22 = savedStudio(d, 22);
    expect(studioDigest(v22)).toBe('e0a5741c17cb1cc008cd769a172d5323cfdf9dffcb9b012e9350806a98de5d0b');
    expect(rendered(v22)[0]).toContain('沿用原承托面与原角度');
    const older = savedStudio(d, 21);
    expect(studioDigest(older)).toBe('32d50623a7e8c344b04c86eaeb91547c6e6f438b95683b99f5831a74c89e0a44');
    const oldSet = older.retouch!.goal;
    expect(versions(oldSet)).toEqual([21, 3, 21]);
    expect(rendered(oldSet)[0]).toContain('水平重拍直立主体');
    expect(rendered(oldSet)[2]).toContain('可见高度不超过宽的十分之一');
    const oldFull = applyRetouch(older, {
      referenceId: id(),
      taskId: id(),
      revision: 1,
      generationId: id(),
      selectionVersion: 1,
    });
    expect(rendered(oldFull)[2]).toContain('第2张只用于核对机位与比例');
    expect(studioDigest(savedStudio(d, 19))).toBe(
      'e55ec95e8d8527f0e318f07bab6d60822c0b70c70710e8cbbd8b1b5d590f930a',
    );
    const saved = savedStudio(d, 17);
    expect(studioDigest(saved)).toBe('ec578bf300fa8604af3ba4ab9b25d38670904003fa619ca142d0a27d55710c9c');
    expect(rendered(saved.retouch!.goal)[2]).toContain('下方三分交点');
    for (const variant of [0, 3]) {
      const manual = buildPlan({ ...d, variant }).retouch!.goal;
      expect(versions(manual)).toEqual([17, 3, 17]);
    }
    const split = buildPlan({ ...d, family: id(), variant: 0, arrangement: [0, 1, 2] }).retouch!.goal;
    expect(versions(split)).toEqual([23, 3, 23]);
    expect(rendered(split)[2]).toContain('水平后移');
  });
  it.each(['vertical', 'balanced'] as const)(
    'rebuilds both %s whole views from a tall measured rim without reusing its set',
    (axis) => {
      const d = automatic();
      const input = d.photos[0]!.report!.profile;
      input.geometry!.axis = axis;
      input.rimAboveColumn = true;
      const task = completed(d),
        p = task.retouch!.goal;
      expect(versions(p)).toEqual([23, 3, 23]);
      expect(task.retouch!.guideSlotIds).toEqual([p.slots[2]!.id]);
      const old = savedStudio(d, 21).retouch!.goal.slots;
      expect(usesNightCoverProjection(p.slots[2]!.shoot, old[0]!.shoot)).toBe(false);
      expect(usesNightCoverProjection(old[2]!.shoot, p.slots[0]!.shoot)).toBe(false);
      const [hero, study, wide] = rendered(p);
      for (const t of [rendered(task)[0]!, hero!, wide!]) {
        expect(t.startsWith('水平重拍')).toBe(true);
        expect(t).not.toMatch(/原图投影|原角度|沿用原承托面|原片俯拍透视/);
        expect(t.split('顶面只留')).toHaveLength(2);
        expect(t).toContain('圆顶');
        expect(t).toContain('平放');
        expect(t).toContain('本机位可见的原标识');
        expect(t).toContain('水平长焦');
        expect(t).toContain('正对实物中段');
        expect(t).toContain('同一水平线');
        expect(t).not.toMatch(/杯子|杯口|杯盖|盖面标记|瓶口/);
        expect(t).toContain('洋红');
        expect(t).not.toMatch(/口沿高度|为商品主图|俯拍观察/);
      }
      expect(wide).toContain('四成');
      expect(wide).toContain('水平后移');
      expect(wide).toContain('画面中线');
      expect(wide).not.toMatch(/下方三分交点|俯看/);
      expect(hero).not.toContain('水平后移');
      expect(hero).toContain('实物最长边');
      expect(study).not.toContain('水平重拍');
      const edit = fromTask(task, 'adjust');
      expect(chargeableSlots(edit, buildPlan(edit))).toEqual([]);
      edit.set.edits.compact[2] = '按原片俯拍';
      const adjusted = buildPlan(edit).retouch!.goal;
      expect(rendered(adjusted)[0]).toBe(hero);
      expect(rendered(adjusted)[2]).not.toMatch(/水平重拍|水平后移/);
      expect(() =>
        applyRetouch(task, {
          taskId: task.id,
          revision: 1,
          generationId: task.selections[0]!.generationId,
          selectionVersion: 1,
        }),
      ).toThrow();
      const referenceId = id();
      const full = applyRetouch(task, {
        referenceId,
        taskId: task.id,
        revision: 1,
        generationId: task.selections[0]!.generationId,
        selectionVersion: 1,
      });
      expect(versions(commercePlanSchema.parse(full))).toEqual([23, 3, 23]);
      expect(rendered(full)[0]).toBe(rendered(task)[0]);
      expect(rendered(full)[1]).toBe(study);
      expect(full.slots[1]!.referenceIds).toEqual(p.brief.productReferenceIds);
      expect(full.slots[2]!.referenceIds).toEqual([...p.brief.productReferenceIds, referenceId]);
      expect(rendered(full)[2]).toContain(wide);
      expect(rendered(full)[2]).toMatch(/第1张.*第2张只用于核对机位与比例/);
      expect(rendered(full)[2]).toContain('器身受光');
      expect(rendered(full)[2]).not.toContain('仅比较商品表面受光');
      for (const ids of [[referenceId, ...p.brief.productReferenceIds], [referenceId], [id(), referenceId]]) {
        const invalid = structuredClone(full);
        invalid.slots[2]!.referenceIds = ids;
        expect(commercePlanSchema.safeParse(invalid).success).toBe(false);
      }
    },
  );
  it('blocks adoption and purchasing when original or guide expiry metadata is absent', () => {
    const d = automatic();
    d.photos[0]!.report!.profile.rimAboveColumn = true;
    const task = completed(d);
    const item = task.runs[0]!.items[0]!;
    const live = new Date(Date.now() + 60_000).toISOString();
    item.assetExpiresAt = live;
    const referenceId = id();
    const original = task.brief.productReferenceIds[0]!;
    const full = applyRetouch(task, {
      taskId: task.id,
      revision: task.revision,
      generationId: item.generationId,
      selectionVersion: task.selections[0]!.version,
      referenceId,
    });
    const buy = commerceSubmitSchema.parse({
      requestId: id(),
      revision: 2,
      slotIds: [full.slots[2]!.id],
      retouch: { stage: 'accepted' },
    });
    const next = { ...task, ...full, revision: 2 };
    expect(() => guardAdoption(task, full, task.revision)).toThrow(/过期/);
    expect(() => guardPurchase(next, buy)).toThrow(/过期/);
    const valid = { [original]: live };
    expect(() => guardAdoption({ ...task, referenceExpiresAt: valid }, full, task.revision)).not.toThrow();
    expect(() => guardPurchase({ ...next, referenceExpiresAt: valid }, buy)).toThrow(/过期/);
    expect(() =>
      guardPurchase({ ...next, referenceExpiresAt: { ...valid, [referenceId]: live } }, buy),
    ).not.toThrow();
  });
  it('does not attach the approved night set on user edits and never silently charges an unchanged cover', () => {
    const d = automatic();
    d.photos[0]!.report!.profile.rimAboveColumn = true;
    const task = completed(d);
    expect(task.retouch!.guideSlotIds).toEqual([task.retouch!.goal.slots[2]!.id]);
    const reopened = fromTask(task, 'adjust');
    expect(buildPlan(reopened).retouch!.guideSlotIds).toEqual(task.retouch!.guideSlotIds);
    for (const i of [1, 2]) {
      const edit = fromTask(task, 'adjust');
      edit.set.edits.compact[i] = '让画面左边留白';
      const changed = buildPlan(edit);
      expect(changed.retouch!.guideSlotIds).toEqual([]);
      expect(chargeableSlots(edit, changed)).toEqual([]);
      const forced = fromTask(task, 'adjust');
      forced.alternatives = {
        [task.retouch!.goal.slots[i]!.id]: (task.retouch!.goal.editor!.direction!.variant + 6) % 16,
      };
      const alt = buildPlan(forced);
      expect(alt.retouch!.guideSlotIds).toEqual([]);
      expect(chargeableSlots(forced, alt)).toEqual([]);
    }
    reopened.variant = (task.retouch!.goal.editor!.direction!.variant + 1) % 16;
    expect(buildPlan(reopened).retouch!.guideSlotIds).toEqual([]);
    expect(buildPlan(reopened).retouch!.goal.editor!.direction!.styling).toBe(17);
    const old = savedStudio(d, 19);
    expect(old.retouch!.guideSlotIds).toEqual([]);
    const task19 = commercePlanSchema.parse(
      applyRetouch(old, { taskId: id(), revision: 1, generationId: id(), selectionVersion: 1 }),
    );
    expect(rendered(task19)[2]).toBe(rendered(old.retouch!.goal)[2]);
    expect(() =>
      applyRetouch(old, {
        taskId: id(),
        revision: 1,
        generationId: id(),
        selectionVersion: 1,
        referenceId: id(),
      }),
    ).toThrow();
  });

  it('does not allow a direction number or a colored background alone to force a new angle', () => {
    for (const patch of [
      {},
      { rimAboveColumn: true, contrast: 'flat' },
      { rimAboveColumn: true, geometry: { axis: 'horizontal', busy: false } },
      { rimAboveColumn: true, geometry: { axis: 'vertical', busy: true } },
    ]) {
      const d = automatic();
      Object.assign(d.photos[0]!.report!.profile, patch);
      const g = buildPlan(d).retouch!.goal;
      expect(versions(g)).not.toContain(17);
      expect(versions(g)).not.toContain(19);
      expect(versions(g)).not.toContain(22);
      g.editor!.direction!.styling = 22;
      expect(planShot(g, g.slots[0]!, 0).styling?.version).not.toBe(22);
      expect(versions(g)).not.toContain(21);
      g.editor!.direction!.styling = 21;
      expect(planShot(g, g.slots[0]!, 0).styling?.version).not.toBe(21);
      g.editor!.direction!.styling = 19;
      expect(planShot(g, g.slots[0]!, 0).styling?.version).not.toBe(19);
      g.editor!.direction!.styling = 17;
      expect(planShot(g, g.slots[0]!, 0).styling?.version).not.toBe(17);
    }
  });

  it('replays the v15 colored set with its original vocabulary and keys', () => {
    expect(studioDigest(savedStudio(automatic(), 15))).toBe(
      '37f743ba4fb010787cee124fb46509f841a43965f7f2780202d50593f3a5e296',
    );
  });

  it('retains the v14 paid cameras, sample proof and lens instructions byte for byte', () => {
    const proof = savedStudio(automatic(), 14);
    expect(versions(proof.retouch!.goal)).toEqual([14, 3, 14]);
    expect(studioDigest(proof)).toBe('de5c21662445b69a9086bd36135b61766ec59afcd9da0f2c33e6f188fa74e83c');
  });

  it.each(['balanced', 'vertical'] as const)(
    'keeps the camera correction conditional on tall upright vessels for %s photos',
    (axis) => {
      const d = automatic();
      d.photos[0]!.report!.profile.geometry!.axis = axis;
      const order = completed(d);
      const g = order.retouch!.goal;
      expect(g.editor!.direction!.perspective).toBe(2);
      expect(g.slots.map((slot) => slot.shoot!.perspective)).toEqual([
        axis === 'vertical' ? 1 : undefined,
        undefined,
        undefined,
      ]);
      const [hero, study, context] = rendered(g);
      const cover = rendered(order)[0]!;
      expect(cover).toContain('不为盖面标记抬高相机');
      expect(cover).not.toContain('保留轮廓、部件、原色、标签');
      for (const text of [hero!, context!, cover]) {
        expect(text.split('口沿高度')).toHaveLength(2);
        expect(text).toContain('高大于宽');
        expect(text).toContain('侧壁清楚');
        expect(text).toContain('十分之一');
        expect(text).toContain('其他商品保持实拍姿态');
        expect(text).toContain('没有锁定取景距离');
        expect(text).not.toMatch(/舍弃样片|仅在已有外观证据允许时调整视角|磨损和原标识逐项/);
      }
      expect(study).not.toContain('口沿高度');
      const adopted = applyRetouch(order, {
        taskId: order.id,
        revision: 1,
        generationId: order.selections[0]!.generationId,
        selectionVersion: 1,
      });
      expect(rendered(adopted)[0]).toBe(cover);
      expect(rendered(adopted)[2]).toBe(context);
      expect(adopted.slots[2]!.referenceIds).toEqual(g.slots[2]!.referenceIds);
    },
  );

  it('rotates the physical sets and lights early without moving the study or borrowing a new view', () => {
    const d = automatic();
    const order = buildPlan(d);
    const p = order.retouch!.goal;
    expect(p.editor!.direction!.styling).toBe(15);
    expect(versions(p)).toEqual([15, 3, 15]);
    expect(order.retouch!.guideSlotIds).not.toContain(p.slots[2]!.id);
    expect(studioRoom(p.slots[1]!.shoot)).toBeUndefined();
    const old = structuredClone(p);
    old.editor!.direction!.styling = 12;
    old.slots.forEach((s, i) => (s.shoot = shotDesignSchema.parse(planShot(old, s, i))));
    expect(rendered(p)[1]).toBe(rendered(old)[1]);
    expect(p.slots.map((s) => s.shoot?.perspective)).toEqual(old.slots.map((s) => s.shoot?.perspective));
    const forged = structuredClone(p);
    forged.slots[1]!.shoot!.styling!.version = 15;
    expect(studioRoom(forged.slots[1]!.shoot)).toBeUndefined();
    expect(commercePlanSchema.safeParse(forged).success).toBe(false);
    for (const i of [0, 2]) {
      const views = Array.from({ length: 16 }, (_, environment) => {
        const current = structuredClone(p);
        const s = current.slots[i]!;
        s.shoot!.environment = environment;
        expect(studioRoom(s.shoot)).toBe(environment);
        const a = camera(current, i).art;
        const text = rendered(current)[i]!;
        expect(text.indexOf(a.scene)).toBeGreaterThanOrEqual(0);
        expect(text.indexOf(a.scene)).toBeLessThan(200);
        expect(text).toContain(a.lighting);
        expect(text).toContain('洋红');
        expect(text.slice(0, 180)).toContain('口沿高度');
        expect(text).not.toMatch(/深蓝暗部|轻微俯|大面积染色/);
        return a;
      });
      for (const key of ['name', 'scene', 'lighting'] as const)
        expect(new Set(views.map((a) => a[key])).size).toBe(16);
      expect(new Set(views.map((a) => a.frame)).size).toBeGreaterThan(1);
    }
  });

  it('keeps the visible outline hues, even with a high rim, without projecting an accepted cover', () => {
    const d = automatic();
    Object.assign(d.photos[0]!.report!.profile, {
      geometry: { axis: 'vertical', busy: false },
      upperArc: true,
      edgeColors: ['green', 'amber'],
    });
    const order = completed(d);
    const p = order.retouch!.goal;
    expect(versions(p)).toEqual([15, 3, 15]);
    expect(order.retouch!.guideSlotIds).not.toContain(p.slots[2]!.id);
    for (const i of [0, 2]) {
      expect(rendered(p)[i]).toContain('绿');
      expect(rendered(p)[i]).not.toMatch(/深蓝|洋红|俯向|俯拍观察/);
    }
  });

  it('freezes paid cameras and leaves the purchased cover alone on single-slot changes', () => {
    const d = automatic();
    const task = completed(d);
    const p = task.retouch!.goal;
    const edit = fromTask(task, 'adjust');
    expect(versions(p)).toEqual([15, 3, 15]);
    expect(buildPlan(edit).retouch!.goal.slots).toEqual(p.slots);
    expect(chargeableSlots(edit, buildPlan(edit))).toEqual([]);
    edit.set.edits.compact[2] = '改用白色背景和柔光';
    const next = buildPlan(edit);
    expect(versions(next.retouch!.goal)).toEqual([15, 3, undefined]);
    expect(next.retouch!.goal.slots[2]!.shoot!.source).toBe('custom');
    expect(rendered(next.retouch!.goal)[2]).toContain('白色背景和柔光');
    expect(chargeableSlots(edit, next)).toEqual([]);
    expect(rendered(next.retouch!.goal).slice(0, 2)).toEqual(rendered(p).slice(0, 2));
    const adopted = applyRetouch(task, {
      taskId: task.id,
      revision: 1,
      generationId: task.selections[0]!.generationId,
      selectionVersion: 1,
    });
    expect(adopted.slots[2]!.referenceIds).toEqual(p.slots[2]!.referenceIds);
    expect(rendered(adopted)[2]).toBe(rendered(p)[2]);
    const legacy = structuredClone(p);
    legacy.editor!.direction!.styling = 12;
    legacy.slots.forEach((s, i) => (s.shoot = shotDesignSchema.parse(planShot(legacy, s, i))));
    expect(versions(legacy)).toEqual([3, 3, 3]);
    expect(commercePlanSchema.safeParse(legacy).success).toBe(true);
  });

  it('does not reinterpret a directed frame, uncertain view or an unlit product', () => {
    const d = automatic();
    const p = buildPlan(d).retouch!.goal;
    expect(versions(p)).toEqual([15, 3, 15]);
    for (const patch of [
      { edgeColors: [] },
      { edgeColors: undefined },
      { light: 'mid' },
      { ground: 'light' },
      { geometry: undefined },
      { geometry: { axis: 'diagonal', busy: false } },
      { geometry: { axis: 'balanced', busy: true } },
      { clarity: 'limited' },
    ]) {
      const form = automatic();
      Object.assign(form.photos[0]!.report!.profile, patch);
      if (patch.clarity === 'limited') expect(() => buildPlan(form)).toThrow(/单独美化/);
      else expect(buildPlan(form).retouch!.goal.editor!.direction!.styling).not.toBe(15);
    }
    for (const key of [
      'manual',
      'orientation',
      'description',
      'facts',
      'sellingPoints',
      'visualStrategy',
      'view',
      'region',
      'pieces',
      'alternate',
      'extra',
      'keepMood',
      'creativeMain',
      'mode',
    ]) {
      const g = structuredClone(p);
      const direction = g.editor!.direction!;
      const ref = direction.inputs[0]!;
      switch (key) {
        case 'manual':
          direction.manual = true;
          break;
        case 'orientation':
          direction.orientation = 'handle-left';
          break;
        case 'view':
          ref.view = 'back';
          break;
        case 'region':
          ref.region = { x: 0.1, y: 0.1, w: 0.7, h: 0.7 };
          break;
        case 'pieces':
          direction.pieces = 2;
          break;
        case 'alternate':
          direction.override = { [g.slots[0]!.id]: 2 };
          break;
        case 'extra':
          direction.inputs.push({ ...ref, role: 'supplement', id: id() });
          break;
        case 'keepMood':
          direction.keepMood = false;
          break;
        case 'creativeMain':
          direction.creativeMain = false;
          break;
        case 'mode':
          g.editor!.mode = 'listing';
          break;
        default:
          Object.assign(g.brief, { [key]: '遵循样图' });
      }
      expect(planShot(g, g.slots[0]!, 0).styling?.version, key).not.toBe(15);
    }
  });
  it('gives both visible sets a different family from the last purchase, ahead of older history', () => {
    const d = automatic();
    const r = d.photos[0]!.report!;
    r.recentRooms = [13, 11];
    const last = r.recentRooms.map((n) => sceneFamilies[n]);
    const old = sceneFamilies.flatMap((f, i) => (!last.includes(f) ? [i] : []));
    r.earlierPositions = [old, [], old];
    const goal = buildPlan(d).retouch!.goal;
    const physical = goal.slots.flatMap((s) => {
      const n = studioRoom(s.shoot);
      return n === undefined ? [] : [sceneFamilies[n]];
    });
    expect(new Set([...last, ...physical]).size).toBe(4);
    expect(JSON.stringify(goal)).not.toContain('recentRooms');
    expect(JSON.stringify(goal)).not.toContain('earlierPositions');
  });

  it('keeps exact destinations and distinct families ahead of older color-light families in a crowded batch', () => {
    const d = automatic();
    d.photos[0]!.report!.recentRooms = [0, 4];
    for (let i = 1; i < 4; i++) d.photos.push({ ...structuredClone(d.photos[0]!), key: id(), id: id() });
    const seen = new Set<number>();
    for (const child of splitProducts(d)) {
      const g = buildPlan(child).retouch!.goal;
      expect(versions(g)).toEqual([15, 3, 15]);
      const ns = [g.slots[0]!.shoot!.environment, g.slots[2]!.shoot!.environment];
      expect(sceneFamilies[ns[0]!]).not.toBe(sceneFamilies[ns[1]!]);
      for (const n of ns) {
        expect([0, 4, 8]).not.toContain(n);
        expect(seen.has(n)).toBe(false);
        seen.add(n);
      }
    }
    expect(seen.size).toBe(8);
  });
});
describe('direction-sensitive full studies', () => {
  const subject = '只取前排中央横躺、鞋头朝画面右侧的一只棕色旧徒步鞋，保留磨损、鞋带和侧面细节。';
  function anchored(mode: 'listing' | 'compact' = 'compact') {
    const d = sample();
    d.retouchMode = 'first';
    d.set.mode = mode;
    d.description = subject;
    d.photos[0]!.report!.profile.geometry = { busy: true, axis: 'horizontal' };
    return d;
  }
  it('keeps a side-resting original in position without hard-coding the same lighting for later orders', () => {
    const lights = [new Set<string>(), new Set<string>(), new Set<string>()];
    for (let variant = 0; variant < 16; ++variant) {
      const d = anchored();
      d.family = id();
      d.variant = variant;
      d.arrangement = [variant, (variant + 1) % 16, (variant + 2) % 16];
      const goal = commercePlanSchema.parse(buildPlan(d)).retouch!.goal;
      goal.slots.forEach((slot, i) => {
        expect(slot.shoot?.sideRest).toBe(true);
        lights[i]!.add(camera(goal, i).art.lighting);
      });
      expect(rendered(goal)[1]).not.toMatch(/长投影|远处投影|整体投影|斜向明暗分界|反光台面|大斜线/);
      expect(shootText(goal, 1)).toContain('短接触影');
    }
    expect(lights.map((a) => a.size)).toEqual([16, 4, 16]);
  });

  it.each(['侧躺', '侧放', '侧卧', '鞋侧着地', '躺在侧面'])(
    'lights both whole views of a confirmed %s shoe, even on the diagonal',
    (placement) => {
      for (const axis of ['diagonal', 'horizontal'] as const) {
        const d = anchored();
        d.photos[0]!.report!.profile.geometry = { busy: true, axis };
        d.description = '一只棕色徒步鞋' + placement + '，鞋头朝右';
        const g = buildPlan(d).retouch!.goal;
        for (const i of [0, 2]) {
          expect(g.slots[i]!.shoot!.sideRest).toBe(true);
          expect(g.slots[i]!.shoot!.styling?.sceneLight).toBe(1);
        }
        expect(rendered(g).join('')).not.toMatch(/近暗远亮|织物边缘透亮|面料纹理|显出磨损/);
      }
    },
  );
  it('does not add the new physical lights when the user specifies a handle direction', () => {
    for (const side of ['left', 'right'] as const) {
      const d = anchored();
      d.photos[0]!.report!.profile.geometry = { busy: false, axis: 'vertical' };
      d.description = '釉面马克杯';
      d.orientation = `handle-${side}`;
      const handle = buildPlan(d).retouch!.goal;
      expect(handle.editor!.direction!.sceneLight).toBeUndefined();
      d.orientation = 'auto';
      d.description += side === 'left' ? '，杯柄在画面左侧' : '，杯柄在画面右侧';
      expect(buildPlan(d).retouch!.goal.editor!.direction!.sceneLight).toBeUndefined();
    }
  });
  it('keeps the prior selected shoe camera and adopted guide unchanged', () => {
    expect(studioDigest(savedStudio(anchored(), 13))).toBe(
      'c4946e85af2bc9caf47f73b5f27e2a91c0ac5f3edc2e3610bb893d1dd3cabdb8',
    );
  });
  it.each(['listing', 'compact'] as const)(
    'uses only the original on every new side-resting shoe in %s',
    (mode) => {
      const order = buildPlan(anchored(mode)),
        g = order.retouch!.goal;
      expect(g.editor!.direction!.footwearPose).toBe(1);
      expect(g.slots.map((s) => s.shoot?.styling?.version)).toEqual(
        mode === 'listing' ? [5, 3, 3, 13, 3] : [5, 13, 3],
      );
      expect(g.slots.every((s) => s.shoot?.sideRest === true)).toBe(true);
      expect(order.retouch!.guideSlotIds).toEqual([]);
      expect(rendered(order)[0]).not.toContain('重新布置实物');
      const a = applyRetouch(order, { taskId: id(), revision: 1, generationId: id(), selectionVersion: 1 });
      expect(commercePlanSchema.safeParse(a).success).toBe(true);
      for (const text of rendered(a)) {
        expect(text).toMatch(/^鞋侧承重/);
        expect(text).toContain('鞋头在画面右侧');
        expect(text).not.toMatch(/原图和参考图|侧滚角|重新布置实物/);
      }
      const pos = mode === 'listing' ? 3 : 1;
      if (mode === 'listing') {
        expect(rendered(a)[pos]).toMatch(/不到一半.*长投影/s);
        expect(rendered(a)[pos]).toContain('斜向明暗分界');
      } else {
        expect(g.slots.map((s) => s.shoot?.styling?.sceneLight)).toEqual([1, 1, 1]);
        expect(rendered(a)[pos]).toMatch(/不到一半.*短接触影/s);
        expect(rendered(a)[pos]).not.toMatch(/长投影|斜向明暗分界|斜线|原始样片的摄影线索/);
        expect(shootText(g, pos)).not.toContain('长投影');
        expect(new Set(g.slots.map((_, i) => camera(g, i).art.lighting)).size).toBe(3);
      }
      expect(rendered(a)[pos]).not.toMatch(/弧形亮区|波浪浮雕墙/);
      expect(shootText(g, pos)).toContain('不到一半');
      const stale = structuredClone(order);
      stale.retouch!.goal.slots[pos]!.shoot!.sideRest = false;
      expect(commercePlanSchema.safeParse(stale).success).toBe(false);
    },
  );
  it('keeps the paid cover while changing the study or moving the background', () => {
    const bought = completed(anchored()),
      p = bought.retouch!.goal;
    const d = fromTask(bought, 'adjust');
    const kept = buildPlan(d);
    expect(kept.retouch?.goal.slots).toEqual(p.slots);
    expect(chargeableSlots(d, kept)).toEqual([]);
    d.set.edits.compact[1] = '在窗台旁自然站立';
    const changed = buildPlan(d);
    expect(rendered(changed)[0]).toEqual(rendered(kept)[0]);
    expect(changed.retouch?.goal.slots[1]?.shoot?.sideRest).not.toBe(true);
    expect(rendered(changed.retouch!.goal)[1]).not.toMatch(/鞋侧承重|侧滚角/);
    expect(chargeableSlots(d, changed)).toEqual([]);
    const s = p.slots[1]!;
    p.editor!.direction!.override = { [s.id]: 3 };
    expect(planShot(p, s, 1).sideRest).toBe(true);
  });
  it('distinguishes selected orientation from a camera angle and keeps each side of the frame', () => {
    for (const way of ['toe-left', 'toe-right'] as const) {
      const d = anchored();
      d.orientation = way;
      d.description = '一只棕色徒步鞋侧躺。';
      for (const axis of ['horizontal', 'diagonal'] as const) {
        d.photos[0]!.report!.profile.geometry = { busy: false, axis };
        const p = buildPlan(d);
        expect(p.slots[0]!.shoot!.sideRest).toBe(true);
        expect(rendered(p)[0]).toContain(way === 'toe-left' ? '画面左侧' : '画面右侧');
      }
    }
  });
  it('does not force the side of a neighbor, an upright pose or an unverified angle', () => {
    const cues = [
      '不要横躺',
      '不是侧躺',
      '别侧放',
      '非横躺款',
      '侧躺不合适',
      '没必要横躺',
      '把横躺的鞋扶正',
      '取消横躺',
      '横躺改成鞋底着地',
      '拒绝横躺',
      '切忌侧躺',
      '横躺在旁的是样鞋',
      '原图横躺，改为立放',
      '一双鞋侧躺',
      '横躺是错误示例',
      '左边横躺的是鞋盒',
      '横躺，后视图',
      '展示侧躺鞋的底纹',
      '背景中横躺的杯子',
      '旁边横躺的旧鞋，只取前排中间这只',
      '前排鞋横躺，只拍后排的鞋',
      'never lying on its side',
      "don't show a shoe lying on its side",
    ];
    for (const cue of cues) {
      const d = anchored();
      d.description = '棕色徒步鞋，鞋头向右。' + cue;
      const p = buildPlan(d);
      expect(
        p.retouch!.goal.slots.some((s) => s.shoot?.sideRest),
        cue,
      ).toBe(false);
      expect([...rendered(p), ...rendered(p.retouch!.goal)].join(''), cue).not.toMatch(
        /鞋侧承重|侧躺静物|侧滚角/,
      );
    }
  });
  it('suppresses the former side instruction on other new studio paths without touching older orders', () => {
    for (const mode of ['auto', 'white', 'reference', 'single']) {
      const d = anchored();
      d.description = '徒步鞋，不是侧躺，放稳。';
      if (mode === 'white') d.creativeMain = false;
      if (mode === 'reference' || mode === 'single') d.retouchMode = 'reference';
      if (mode === 'single') {
        d.set.mode = 'custom';
        d.set.source = 'recommended';
        d.set.sceneIndex = -1;
      }
      const p = buildPlan(d);
      expect(rendered(p.retouch!.goal).join(''), mode).not.toMatch(/侧滚角|侧躺静物|鞋侧承重/);
    }
  });
  it.each(['listing', 'compact'] as const)(
    'keeps the selected item and reserves the low horizon study for the correct position in %s',
    (mode) => {
      const d = anchored(mode),
        pos = mode === 'listing' ? 3 : 1;
      const order = savedStudio(d, 13);
      const g = order.retouch!.goal;
      const study = g.slots[pos]!.shoot!;
      expect(g.editor!.direction!.styling).toBe(13);
      expect(study.styling?.version).toBe(13);
      expect(g.slots.filter((s) => s.shoot!.styling?.version === 13)).toHaveLength(1);
      expect(study.staging?.kind).toBe('study');
      expect(studyArea(study)).toBeUndefined();
      expect(studioRoom(study)).toBeUndefined();
      expect(camera(g, pos).macro).toBe(false);
      expect(order.retouch?.guideSlotIds).toContain(g.slots[pos]!.id);
      const text = rendered(g)[pos]!;
      expect(text).toMatch(/完整入镜.*不到一半/);
      expect(text).toContain('鞋头在画面右侧');
      expect(text).toContain('侧滚角');
      expect(text).toContain('长投影');
      expect(text).not.toMatch(/六成|短接触阴影|台面|浅景深|一条清晰细节带|厚板|岩纹承托面|两端出框/);
      expect(shootText(g, pos)).toContain('不到一半');
      const accepted = applyRetouch(order, {
        taskId: id(),
        revision: 1,
        generationId: id(),
        selectionVersion: 1,
        referenceId: id(),
      });
      expect(rendered(accepted)[pos]).toContain('舍弃参考图中的背景');
      const old = structuredClone(g);
      old.editor!.direction!.styling = 12;
      // A saved plan is parsed by the API. Its key order differs from the
      // transient object returned during construction.
      old.slots.forEach((s, i) => (s.shoot = shotDesignSchema.parse(planShot(old, s, i))));
      expect(rendered(old)[pos]).toContain('完整轮廓占画幅约六成');
      expect(rendered(old).filter((_, i) => i !== pos)).toEqual(rendered(g).filter((_, i) => i !== pos));
      expect(imageKey(g, g.slots[0]!)).toBe(imageKey(old, old.slots[0]!));
      const stale = structuredClone(order);
      stale.retouch!.goal.slots[pos]!.shoot = old.slots[pos]!.shoot;
      expect(commercePlanSchema.safeParse(stale).success).toBe(false);
    },
  );
  it('changes a confirmed handle study without transferring footwear cues, and freezes it on reopen', () => {
    const d = anchored();
    d.description = '釉面马克杯';
    d.orientation = 'handle-left';
    d.photos[0]!.report!.profile.geometry = { busy: false, axis: 'vertical' };
    const order = completed(d),
      g = order.retouch!.goal;
    const text = rendered(g)[1]!;
    expect(text).toContain('不到一半');
    expect(text).toContain('杯柄在画面左侧');
    expect(text).not.toMatch(/鞋|翻转商品|短接触阴影/);
    const reopen = fromTask(order, 'adjust');
    const same = buildPlan(reopen);
    expect(same.retouch!.goal.slots).toEqual(g.slots);
    expect(chargeableSlots(reopen, same)).toEqual([]);
    reopen.set.mode = 'listing';
    const expanded = buildPlan(reopen).retouch!.goal;
    expect(expanded.slots.map((s) => s.shoot!.styling?.version === 13)).toEqual([
      false,
      false,
      false,
      true,
      false,
    ]);
  });
  it('respects placement, lighting, location, frame size, angle, crop and hand-selected scenes', () => {
    for (const cue of [
      '商品在左边',
      '只用自然光',
      '保持柔光',
      '不要阴影',
      '正面拍摄',
      '侧拍',
      '靠窗拍',
      '灰色背景',
      '占画面七成',
      '主体居中',
      '暗调复古',
      '海边',
      '木纹台面',
      '锁定原构图',
      '只换背景',
      '全景',
      '无道具',
      '不要展台',
      '局部近拍',
      'use soft light',
      'on a wooden desk',
      'right side of frame',
      'keep the original angle',
    ]) {
      const d = anchored();
      d.description += '。' + cue;
      let g;
      try {
        g = buildPlan(d).retouch!.goal;
      } catch (error) {
        expect(String(error), cue).toMatch(/预拍|拍摄要求|机位|近摄|画面|美化|特写|首张/);
        continue;
      }
      expect(g.slots[1]?.shoot?.styling?.version, cue).not.toBe(13);
      expect(rendered(g)[1], cue).not.toContain('不到一半');
    }
    for (const lock of [
      'region',
      'piece',
      'manual',
      'limited',
      'white',
      'instruction',
      'low',
      'view',
      'direct',
      'reference',
    ]) {
      const d = anchored();
      const photo = d.photos[0]!;
      const p = photo.report!.profile;
      if (lock === 'region') photo.region = { x: 0.25, y: 0.22, w: 0.4, h: 0.33 };
      if (lock === 'piece') {
        photo.pieces = 2;
        d.description = '鞋头朝右，户外鞋';
      }
      if (lock === 'manual') d.manual = true;
      if (lock === 'limited') {
        p.clarity = 'limited';
        expect(() => buildPlan(d)).toThrow(/原片|方案|参考|清晰/);
        continue;
      }
      if (lock === 'white') d.creativeMain = false;
      if (lock === 'instruction') d.set.edits.compact[1] = '放在窗台';
      if (lock === 'low') {
        p.light = 'low';
        p.ground = 'dark';
      }
      if (lock === 'view') photo.view = 'side';
      if (lock === 'direct') d.retouchMode = undefined;
      if (lock === 'reference') d.retouchMode = 'reference';
      const result = buildPlan(d),
        g = result.retouch?.goal ?? result;
      expect(
        g.slots.some((s) => s.shoot?.styling?.version === 13),
        lock,
      ).toBe(false);
    }
  });
});
