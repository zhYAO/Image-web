import { describe, expect, it } from 'vitest';
import {
  commercePlanSchema,
  compileCommerceSlot,
  packageReferencesSchema,
  validateCommercePlan,
  type CommerceBrief,
  type CommerceSlot,
} from '../src';
const id = () => crypto.randomUUID();
const refs = (n: number) => Array.from({ length: n }, id);
const brief = (n: number, s = 0): CommerceBrief => ({
  name: '仅用于任务列表',
  description: '',
  facts: '',
  placement: '电商展示',
  sellingPoints: '',
  platform: 'taobao',
  productReferenceIds: refs(n),
  styleReferenceIds: refs(s),
});
const slot = (b: CommerceBrief): CommerceSlot => ({
  id: id(),
  role: '整套首屏',
  instruction: '',
  exactText: '',
  textMode: 'none',
  aspectRatio: '3:4',
  resolution: '1K',
  provider: 'openai',
  model: 'gpt-image-2.6-flare',
  referenceIds: [...b.productReferenceIds, ...b.styleReferenceIds],
});
function apparel(n: number, logo = false) {
  const b = brief(n, Number(logo)),
    s = slot(b);
  return {
    scene: 'apparel-catalog',
    templateId: 'soft-studio',
    brief: b,
    slots: [s],
    apparel: {
      renderVersion: 1,
      logoReferenceId: b.styleReferenceIds[0],
      sizeColumns: [{ key: 'size', label: '尺码' }],
      sizeRows: [{ size: 'M' }],
      modules: [
        { id: 'size', kind: 'rendered' },
        { id: 'hero', kind: 'ai', slotId: s.id },
      ],
    },
  };
}
describe('V2.1 typed commerce plans', () => {
  it('T05 accepts ten images in apparel only and disallows duplicated and detached logos', () => {
    for (const plan of [apparel(10), apparel(9, true)])
      expect(commercePlanSchema.parse(plan)).toMatchObject(plan);
    for (const plan of [
      apparel(10, true),
      apparel(0, true),
      { ...apparel(9), scene: 'product-main' },
      { ...apparel(9), engine: 'apparel-catalog' },
    ])
      expect(commercePlanSchema.safeParse(plan).success).toBe(false);
    const invalid = apparel(2, true);
    invalid.apparel.logoReferenceId = invalid.brief.productReferenceIds[0];
    expect(commercePlanSchema.safeParse(invalid).success).toBe(false);
  });
  it('T06 a rendered row cannot masquerade as a paid slot or float outside the order', () => {
    const plan = apparel(1);
    for (const modules of [
      [{ id: 'size', kind: 'rendered' }],
      [...plan.apparel.modules, plan.apparel.modules[0]],
      [{ id: 'hero', kind: 'ai', slotId: id() }],
      [{ id: 'size', kind: 'rendered', slotId: plan.slots[0]!.id }],
      [...plan.apparel.modules, { id: 'fabric', kind: 'ai', slotId: plan.slots[0]!.id }],
    ])
      expect(commercePlanSchema.safeParse({ ...plan, apparel: { ...plan.apparel, modules } }).success).toBe(
        false,
      );
    expect(
      commercePlanSchema.safeParse({ ...plan, apparel: { ...plan.apparel, sizeRows: [] } }).success,
    ).toBe(false);
    expect(
      commercePlanSchema.safeParse({ ...plan, apparel: { ...plan.apparel, sizeRows: [], fabric: '棉' } })
        .success,
    ).toBe(true);
  });
  it('T08 never injects a list label into a prompt with a deliberately empty description', () => {
    const b = brief(1);
    expect(compileCommerceSlot(b, { ...slot(b), role: '柔光棚拍' }, 'soft-studio')).not.toContain(b.name);
  });
  it.each([
    [1, 9, true],
    [2, 8, true],
    [6, 4, true],
    [6, 5, false],
  ] as const)('T19 detail and package share the limit for %i + %i', (n, s, ok) => {
    const b = { ...brief(n, s), description: '耳机' };
    const references = [
      ...b.productReferenceIds.map((id) => ({ id, role: 'product' })),
      ...b.styleReferenceIds.map((id) => ({ id, role: 'style' })),
    ];
    expect(packageReferencesSchema.safeParse(references).success).toBe(ok);
    expect(
      commercePlanSchema.safeParse({ scene: 'detail', brief: b, slots: [slot(b)], templateId: 'detail-hero' })
        .success,
    ).toBe(ok);
    if (ok) expect(() => validateCommercePlan(b, 'detail', [slot(b)])).not.toThrow();
    else expect(() => validateCommercePlan(b, 'detail', [slot(b)])).toThrow();
  });
});
