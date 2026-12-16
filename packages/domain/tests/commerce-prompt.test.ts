import { describe, expect, it } from 'vitest';
import {
  buildCommerceSlots, commerceTextMode, compileCommerceSlot, productSetPlan, validateCommercePlan,
  type CommerceBrief, type CommerceSlot, type CommerceScene,
} from '../src';
import { commerceCropGuidance } from '../src/image-composition';
import { COMMERCE_TEMPLATES } from '../src/commerce-templates';

const product = crypto.randomUUID();
const base: CommerceBrief = {
  name: '蓝釉陶瓷杯', platform: 'taobao', placement: '商品展示', facts: '', sellingPoints: '',
  productReferenceIds: [product], styleReferenceIds: [],
};
const settings = {provider: 'openai', model: 'gpt-image-2.6-flare', aspectRatio: '1:1', resolution: '1K'} as const;
const first = (scene: CommerceScene, brief = base) => buildCommerceSlots(brief, scene, 1, settings)[0]!;

describe('commerce photography', () => {
  it.each([
    ['陶瓷杯', '弧面和边缘厚度'], ['珐琅耳环', '真实棱面'], ['淡香水', '折射'], ['洗面乳精华', '原标签'],
    ['蓝牙耳机', '机身边线'], ['linen shirt', '衣料'], ['跑鞋', '侧面拼片'], ['苏打汽水', '印刷质感'],
  ])('uses an applicable physical cue for %s', (name, cue) => {
    const prompt = compileCommerceSlot({...base, name}, first('social'), 'social-cover');
    expect(prompt).toContain(cue);
    expect(prompt).not.toContain('文字排版');
  });

  it('does not borrow styling or a category from the title of a content poster', () => {
    const brief = { ...base, name: '一双跑鞋的故事', contentMode:'content' as const, platform:'xiaohongshu' as const,
      productReferenceIds:[], facts:'雨后的城市\n第一次出发' };
    const slots = buildCommerceSlots(brief, 'xhs-poster', 3, settings);
    const inner = compileCommerceSlot(brief, slots[1]!, 'xhs-fresh', slots);
    expect(inner).toContain('雨后的城市');
    expect(inner).not.toMatch(/鞋面|石阶|第一次出发|锁定原物|商品原图/);
    expect(inner).not.toContain('小红书时尚生活刊封面');
    expect(inner).toContain('生活杂志内页');
    const retro = compileCommerceSlot(brief, slots[1]!, 'xhs-retro', slots);
    expect(retro).toContain('复古丝网印刷');
    expect(retro).not.toContain('生活杂志内页');
    const sketch = compileCommerceSlot(brief, slots[1]!, 'xhs-sketch', slots);
    expect(sketch).toContain('钢笔线描');
    expect(sketch).not.toContain('第一次出发');
  });

  it('keeps a clean white listing next to a real location even under one template', () => {
    const slots = buildCommerceSlots(base, 'product-set', 4, settings);
    const white = compileCommerceSlot(base, slots[0]!, 'daily-scene');
    expect(white).toContain('纯白');
    expect(white).not.toContain('日光生活摄影');
    const scene = compileCommerceSlot(base, slots[3]!, 'white-main');
    expect(scene).toContain('真实使用环境');
    expect(scene).not.toContain('纯白无缝');
  });

  it('uses different lenses for repeated selling shots, without making IDs, unrelated shots or randomness visible', () => {
    const slots = Array.from({length:3}, ():CommerceSlot => ({...first('product-set'), role:'核心卖点', category:'selling'}));
    const compile = (slot: CommerceSlot, plan = slots) => compileCommerceSlot(base, slot, 'soft-studio', plan);
    expect(new Set(slots.map(slot => compile(slot))).size).toBe(3);
    expect(compile(slots[1]!)).toBe(compile(slots[1]!, [first('social'), ...slots]));
    expect(compile(slots[1]!)).not.toContain(slots[1]!.id);
    expect(compile({ ...slots[1]!, instruction:'只拍正面' })).not.toContain('本张采用');
  });

  it('uses the supplied setting for a no-text social shot instead of the default action', () => {
    const brief = { ...base, name: '皮靴', description: '放在窗台上，俯拍。无文字。' };
    const prompt = compileCommerceSlot(brief, { ...first('social'), textMode:'auto' }, 'social-cover');
    expect(prompt).toContain('窗台');
    expect(prompt).not.toMatch(/迈上石阶|文字排版|图注|精简文案/);
  });

  it('uses the actual reference order and keeps the style photo in charge of art direction', () => {
    const style = crypto.randomUUID();
    const brief = { ...base, styleReferenceIds:[style] };
    const slot = { ...first('style-reference', brief), referenceIds: [style, product] };
    const prompt = compileCommerceSlot(brief, slot, 'brand-hero');
    expect(prompt).toContain('第1张参考图是风格图');
    expect(prompt).toContain('不复制参考中的商品');
    expect(prompt).not.toMatch(/炭黑|真实釉色|固定用光/);
    const single = { ...brief, cloneMode:'faithful' as const, productReferenceIds:[] };
    const clone = compileCommerceSlot(single, first('clone',single), 'brand-hero');
    expect(clone).toContain('唯一来源');
    expect(clone).not.toContain('不复制参考中的商品');
  });

  it('avoids guessing the category of an upload-only listing or conflicting categories', () => {
    for (const name of ['商品套图', '杯子和鞋子']) {
      const plan = productSetPlan({...base, name}, settings, 3, []);
      const shot = compileCommerceSlot(plan.brief, plan.slots[2]!, plan.templateId);
      expect(shot).toContain('按原图可见材质');
      expect(shot).not.toMatch(/鞋底|杯口|踏步|手指|梳妆/);
    }
  });

  it('keeps every normal fast shot inside the worker budget and compilation read-only', () => {
    const brief = {...base, name:'防滑跑鞋', description:'只取最右侧一只。鞋尖朝右、后跟朝左。保留磨损。'};
    const plan = productSetPlan(brief, settings, 5, []);
    const persisted = structuredClone(plan);
    validateCommercePlan(plan.brief, 'product-set', plan.slots, plan.templateId);
    for (const slot of plan.slots) {
      const prompt = compileCommerceSlot(plan.brief, slot, plan.templateId, plan.slots);
      expect(prompt).toMatch(/^制作一张独立电商摄影成片，1:1，1K，/);
      expect(prompt.length).toBeLessThanOrEqual(700);
      if (slot.category !== 'other') expect(prompt).toContain('鞋头在画面右侧，鞋跟在画面左侧');
    }
    expect(plan).toEqual(persisted);
  });
});

describe('copy and final composition', () => {
  it.each(['无文字。','整张图不要文字','主题，画面中不添加任何文字！','图上不加字','No text.','只要图片'])('respects %s in auto mode but never suppresses explicit copy', description => {
    const slot = {...first('social'), textMode:'auto' as const};
    expect(commerceTextMode({...base, description}, slot)).toBe('none');
    expect(commerceTextMode(base, {...slot, instruction:description})).toBe('none');
    expect(commerceTextMode({...base, description}, {...slot,textMode:'exact',exactText:'原文'})).toBe('exact');
  });

  it.each(['包装无文字。', '无文字的玻璃杯', '不要文字过多', '带有 No Text 商标'])('retains automatic copy for a product fact such as %s', description => {
    expect(commerceTextMode({...base, description}, {...first('social'), textMode:'auto'})).toBe('auto');
  });

  it('gives all six Xiaohongshu templates distinct layouts and a single literal copy block', () => {
    const brief = {...base, platform:'xiaohongshu' as const, name:'白 T 的日常', sellingPoints:'素面圆领短袖'};
    const slot = first('xhs-poster', brief);
    const variations = COMMERCE_TEMPLATES.filter(t=>t.id.startsWith('xhs-')).map(t=>{
      const prompt = compileCommerceSlot(brief, slot, t.id);
      expect(prompt.endsWith('白 T 的日常\n素面圆领短袖')).toBe(true);
      expect(prompt.match(/素面圆领短袖/g)).toHaveLength(1);
      expect(prompt).not.toMatch(/鼠尾草绿|薄荷绿小标签/);
      const noCopy = compileCommerceSlot({...brief, language:'none'},slot,t.id);
      expect(noCopy).not.toContain(t.visual.typography);
      expect(noCopy).not.toContain('文字排版');
      return prompt.split('画面任务与布局：')[1]!.split('\n')[0]!;
    });
    expect(new Set(variations).size).toBe(6);
  });

  it('keeps A+ a campaign image, honors an explicit layout and reserves the real crop for each orientation', () => {
    const slot:CommerceSlot = {...first('detail'), module:'产品展示', outputSpec:'desktop', aspectRatio:'16:9',
      targetWidth:1464, targetHeight:600, textMode:'exact', exactText:'X1 蓝',layout:'右文左图'};
    const prompt = compileCommerceSlot(base, slot, 'detail-hero');
    expect(prompt).toContain('画册主跨页');
    expect(prompt).toContain('右文左图');
    expect(prompt).not.toMatch(/商品完整放在右侧|纯白无缝|无文字/);
    expect(prompt).toContain('画布上下各25%');
    expect(commerceCropGuidance({...slot, targetWidth:600, targetHeight:450},8)).toContain('左右各13%');
    expect(commerceCropGuidance({...first('social'),aspectRatio:'3:4'},8)).toContain('上下各13%');
    expect(commerceCropGuidance(first('social'),8)).toBe('');
  });
});

it('covers actual use in a short set and keeps two different scene shots for the five-shot set', () => {
  const scene = (length:3|5, i:number, instruction='') => {
    const plan = productSetPlan({...base,name:'纯色短袖'},settings,length,[]);
    return compileCommerceSlot(plan.brief,{...plan.slots[i]!,instruction},plan.templateId,plan.slots);
  };
  expect(scene(3,2)).toContain('成年穿着者');
  expect(scene(3,2)).not.toContain('不加人物');
  expect(scene(5,2)).toContain('环境中的静物');
  expect(scene(5,4)).toContain('成年穿着者');
  expect(scene(3,1)).toContain('钴蓝');
  expect(scene(3,0)).not.toContain('钴蓝');
  expect(scene(3,2,'只拍浅绿色背景静物，不要人')).not.toMatch(/成年穿着者|钴蓝/);
});
