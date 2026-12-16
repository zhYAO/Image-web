import { describe, expect, it } from 'vitest';
import {
  buildCommerceSlots, compileCommerceSlot, isListingSet, productOrientation, productSetPlan, validateCommercePlan,
  type CommerceBrief, type SetGenerationSettings,
} from '../src';

const settings: SetGenerationSettings = { provider: 'openai', model: 'gpt-image-2.6-flare', aspectRatio: '1:1', resolution: '1K' };
const brief: CommerceBrief = {
  name: '赤陶橙耳机', description: '赤陶橙耳机', facts: '', sellingPoints: '', platform: 'taobao', placement: '商品展示',
  productReferenceIds: [crypto.randomUUID(), crypto.randomUUID()], styleReferenceIds: [],
};

describe('listing set', () => {
  it('keeps an explicit landmark on the requested side without guessing one from ambiguous or negative text', () => {
    const source = { ...brief, description: '只取前景单只鞋。鞋头朝右，后跟朝左。' };
    const plan = productSetPlan(source, settings, 5, []);
    const prompts = plan.slots.map(slot => compileCommerceSlot(plan.brief, slot, plan.templateId));
    expect(prompts.slice(0, 3).every(prompt => prompt.includes('鞋头在画面右侧，鞋跟在画面左侧'))).toBe(true);
    expect(prompts[3]).not.toContain('鞋跟在画面左侧');
    expect(productOrientation('杯柄位于画面左侧')).toBe('杯柄在画面左侧。');
    expect(productOrientation('鞋头朝左，鞋尖向右。')).toBe('');
    expect(productOrientation('不要鞋头朝左，不要画把手在右边。')).toBe('');
    expect(productOrientation('鞋头朝右还是朝左不确定')).toBe('');
  });

  it('respects a plain photo request only for automatic captions, preserving explicit copy', () => {
    const source = { ...brief, description: '赤陶橙耳机，放在桌上。无文字。' };
    const slot = buildCommerceSlots(source, 'social', 1, settings)[0]!;
    const automatic = compileCommerceSlot(source, { ...slot, textMode: 'auto' }, 'soft-studio');
    expect(automatic).toContain('文字：不添加营销文字');
    expect(automatic).not.toContain('文字排版');
    expect(automatic.match(/赤陶橙耳机/g)).toHaveLength(1);
    expect(compileCommerceSlot(source, { ...slot, textMode: 'exact', exactText: '确认标题' }, 'soft-studio')).toContain('仅绘制以下确认文案：确认标题');
    expect(compileCommerceSlot({ ...source, description: '包装无文字。' }, { ...slot, textMode: 'auto' }, 'soft-studio')).toContain('提炼适合本张角色');
  });
  it('isolates the specified item from a cluttered white-background input without mirroring or repainting it', () => {
    const source = { ...brief, name: '棕色徒步鞋', description: '左下前景棕色徒步鞋，橙色鞋带环', productReferenceIds: [crypto.randomUUID()] };
    const slot = { ...buildCommerceSlots(source, 'product-main', 1, settings)[0]!, textMode: 'none' as const };
    const prompt = compileCommerceSlot(source, slot, 'white-main');
    expect(prompt).toMatch(/^制作一张独立电商摄影成片，1:1，1K，白底主图。/);
    expect(prompt).toContain('左下前景');
    expect(prompt).toContain('不镜像');
    expect(prompt).toContain('磨损');
    expect(prompt).toContain('左右各至少画布宽度的12%');
    expect(prompt).not.toContain('文字排版');
    expect(compileCommerceSlot(source, { ...slot, textMode: 'exact', exactText: '徒步' }, 'white-main')).toContain('文字排版');
  });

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
