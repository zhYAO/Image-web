import { describe, it, expect } from 'vitest';
import { commerceTaskSchema, isListingSet, type CommerceTask } from '@zimage/domain';
import {
  initialDraft,
  fromTask,
  refPhoto,
  transferDetail,
  moved,
  detailPreset,
} from '@/features/commerce/workbench/draft';
import { formProblem, buildPlan, outputCount } from '@/features/commerce/workbench/plans';
import { uploadLimit } from '@/features/commerce/workbench/uploads';
const settings = {
  provider: 'openai',
  model: 'gpt-image-2.6-flare',
  resolution: '1K',
  aspectRatio: '1:1',
} as const;
const photo = (role: 'product' | 'style' | 'background' | 'logo' = 'product') =>
  refPhoto(crypto.randomUUID(), role);
const taskOf = (plan: ReturnType<typeof buildPlan>) =>
  commerceTaskSchema.parse({
    ...plan,
    id: crypto.randomUUID(),
    revision: 3,
    sessionId: crypto.randomUUID(),
    status: 'draft',
    selections: [],
    runs: [],
    slotHashes: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }) as CommerceTask;
describe('V2.1 form snapshots', () => {
  it('T09 keeps independent edits and only attaches a background in custom mode', () => {
    const draft = initialDraft('product-set', settings);
    draft.photos = [photo(), photo('background')];
    draft.set.source = 'background';
    draft.set.edits = { listing: ['A'], compact: ['B'], custom: ['C'] };
    for (const [index, mode] of (['listing', 'compact', 'custom', 'listing'] as const).entries()) {
      draft.set.mode = mode;
      const plan = buildPlan(draft);
      expect(plan.slots).toHaveLength([5, 3, 2, 5][index]!);
      expect(isListingSet(plan)).toBe(mode !== 'custom');
      expect(plan.slots[0]?.instruction).toBe(draft.set.edits[mode][0]);
      expect(plan.slots[0]?.referenceIds.length).toBe(mode === 'custom' ? 2 : 1);
      const adjusted = fromTask(taskOf(plan), 'adjust');
      expect(adjusted.revision).toBe(3);
      expect(adjusted.set.mode).toBe(mode);
      expect(adjusted.set.edits[mode][0]).toBe(draft.set.edits[mode][0]);
    }
  });
  it('T06 numbers selected modules, binds real AI slots, disallows paying for a render alone', () => {
    const draft = initialDraft('apparel-catalog', settings);
    draft.photos = [photo(), photo('logo')];
    draft.apparel.fabric = '棉麻';
    draft.apparel.selected = ['angles', 'fabric', 'size'];
    draft.apparel.order = moved(draft.apparel.order, 4, 1);
    const plan = buildPlan(draft);
    expect(plan.slots).toHaveLength(2);
    expect(plan.apparel?.modules.map((m) => m.id)).toEqual(['size', 'angles', 'fabric']);
    draft.apparel.selected = ['size'];
    expect(formProblem(draft)).toBeUndefined();
    expect(outputCount(draft)).toBe(0);
    expect(() => buildPlan(draft)).toThrow('免费');
    draft.apparel.selected = [];
    expect(formProblem(draft)).toContain('至少');
  });
  it('T10 T11 allowlists each transfer separately', () => {
    const draft = initialDraft('apparel-catalog', settings);
    draft.photos = [photo(), photo(), photo('logo')];
    Object.assign(draft.apparel, {
      productName: '衬衫',
      sku: 'A-001',
      fabric: '丝绸',
      color: '杏色',
      sizeRows: [{ c0: 'M' }],
    });
    draft.description = '从左侧柔光拍摄，保留衬衫领口。';
    const task = taskOf(buildPlan(draft));
    const reused = fromTask(task, 'reuse');
    expect(reused.photos).toEqual([]);
    expect(reused.apparel.sizeRows).toEqual([]);
    expect(reused.apparel.sizeColumns).toEqual(draft.apparel.sizeColumns);
    expect([
      reused.description,
      reused.apparel.productName,
      reused.apparel.sku,
      reused.apparel.fabric,
      reused.apparel.color,
    ]).toEqual(['', '', '', '', '']);
    expect(fromTask(task, 'reuse', true).photos).toHaveLength(1);
    expect(() => transferDetail(task, [draft.photos[2]!.id!], 0)).toThrow();
    const next = transferDetail(task, [draft.photos[1]!.id!], 1);
    expect(next.photos).toHaveLength(1);
    expect(next.photos[0]?.sourceScene).toBe('apparel-catalog');
    expect(next.notice).toContain('已跳过 1 张过期图片');
    expect(next.description).toBe('杏色衬衫');
    expect(next.description).not.toContain('柔光');
    expect(transferDetail(task, [], 2).description).toBe('杏色衬衫');
    expect(next.taskId).toBeUndefined();
    expect(transferDetail(task, [], 2).notice).toContain('重新上传');
  });
  it('clone binds a single style to each slot even after reordering and removing an override', () => {
    const draft = initialDraft('clone', settings);
    const first = photo('style');
    draft.photos = [first, ...Array.from({ length: 19 }, () => photo('style')), photo()];
    draft.clone.common = '共用';
    draft.clone.overrides[first.id!] = '单张';
    draft.photos = moved(draft.photos, 0, 19);
    const plan = buildPlan(draft);
    expect(plan.slots).toHaveLength(20);
    expect(plan.slots.at(-1)?.instruction).toBe('单张');
    expect(plan.slots.every((s) => s.referenceIds.length === 2)).toBe(true);
    delete draft.clone.overrides[first.id!];
    expect(buildPlan(draft).slots.at(-1)?.instruction).toBe('共用');
  });
  it('supports 1 + 9 detail inputs and 16 pairs, preserving exact copy', () => {
    const draft = initialDraft('detail', settings);
    draft.photos = [photo()];
    expect(uploadLimit(draft, 'style')).toBe(9);
    draft.photos.push(...Array.from({ length: 9 }, () => photo('style')));
    expect(uploadLimit(draft, 'product')).toBe(1);
    draft.description = '黑色耳机';
    draft.detail.advanced = true;
    draft.detail.modules = detailPreset(16);
    draft.detail.modules[0]!.mode = 'exact';
    expect(formProblem(draft)).toContain('指定');
    draft.detail.modules[0]!.text = '耳机';
    const plan = buildPlan(draft);
    expect(plan.slots).toHaveLength(32);
    expect(plan.slots.slice(0, 16).every((s) => s.outputSpec === 'desktop')).toBe(true);
    expect(plan.slots.slice(16).every((s) => s.outputSpec === 'mobile')).toBe(true);
    expect([plan.slots[0]!, plan.slots[16]!].map((s) => s.outputSpec)).toEqual(['desktop', 'mobile']);
    expect([plan.slots[0]!, plan.slots[16]!].every((s) => s.exactText === '耳机')).toBe(true);
  });
});
