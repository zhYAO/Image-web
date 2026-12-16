import { describe, expect, it } from 'vitest';
import {
  buildCommerceSlots, compileCommerceSlot, isListingSet, productSetPlan, validateCommercePlan,
  type CommerceBrief, type SetGenerationSettings,
} from '../src';

const settings: SetGenerationSettings = { provider: 'openai', model: 'gpt-image-2.6-flare', aspectRatio: '1:1', resolution: '1K' };
const brief: CommerceBrief = {
  name: '赤陶橙耳机', description: '赤陶橙耳机', facts: '', sellingPoints: '', platform: 'taobao', placement: '商品展示',
  productReferenceIds: [crypto.randomUUID(), crypto.randomUUID()], styleReferenceIds: [],
};

describe('listing set', () => {
  it.each([3, 5] as const)('creates %i distinct, reference-grounded shots without paid planning', count => {
    const plan = productSetPlan(brief, settings, count, ['', '右侧光']);
    validateCommercePlan(plan.brief, plan.scene, plan.slots, plan.templateId);
    expect(isListingSet(plan)).toBe(true);
    expect(plan.slots).toHaveLength(count);
    const prompts = plan.slots.map(slot => compileCommerceSlot(plan.brief, slot, plan.templateId));
    const baseline = buildCommerceSlots(brief, 'product-set', count, settings).map(slot => compileCommerceSlot(brief, slot, plan.templateId));
    expect(prompts.join('').length).toBeLessThan(baseline.join('').length * 0.65);
    for (const [i, slot] of plan.slots.entries()) {
      expect(slot.referenceIds).toEqual(brief.productReferenceIds);
      expect(prompts[i]).toContain('锁定颜色');
      expect(prompts[i]).toContain('不加文案');
      expect(prompts[i]).not.toContain('文字排版');
      expect(prompts[i]?.includes('右侧光')).toBe(i === 1);
      expect(prompts[i]?.match(/赤陶橙耳机/g)).toHaveLength(1);
    }
    expect(prompts[0]).toContain('纯白');
    expect(prompts[1]).toContain('轮廓光');
    expect(prompts[1]).toContain('俯拍');
    expect(prompts[1]).toContain('对角线');
    expect(prompts[2]).toContain('中远景');
    if (count === 5) {
      expect(prompts[3]).toContain('微距');
      expect(prompts[4]).toContain('实际使用');
    }
  });

  it('uses only visual evidence when a camera filename gives no useful description', () => {
    const plan = productSetPlan({ ...brief, name: '商品套图', description: '' }, settings, 3, []);
    validateCommercePlan(plan.brief, plan.scene, plan.slots, plan.templateId);
    const prompt = compileCommerceSlot(plan.brief, plan.slots[0]!, plan.templateId);
    expect(prompt).toContain('根据原图中可见的商品');
    expect(prompt).not.toContain('商品套图');
    expect(prompt).not.toContain('[]');
  });

  it('keeps explicit copy, style references and custom templates in the full compiler', () => {
    const plan = productSetPlan(brief, settings, 3, []);
    const slot = plan.slots[0]!;
    expect(compileCommerceSlot({ ...plan.brief, language: 'zh-CN' }, { ...slot, exactText: '新品', textMode: 'exact' }, plan.templateId)).toContain('新品');
    expect(compileCommerceSlot({ ...plan.brief, styleReferenceIds: [crypto.randomUUID()] }, slot, plan.templateId)).toContain('所选模板');
    expect(compileCommerceSlot(plan.brief, slot, 'white-main')).toContain('所选模板');
    expect(isListingSet({ ...plan, scene: 'detail' })).toBe(false);
  });
});
