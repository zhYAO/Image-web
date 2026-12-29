import { describe, it, expect } from 'vitest';
import { draft, completed } from './workbench-fixtures';
import { fromTask } from '@/features/commerce/workbench/draft';
import { buildPlan } from '@/features/commerce/workbench/plans';
import { chargeableSlots } from '@/features/commerce/workbench/billing';
describe('incremental revisions', () => {
  it('only bills an edited shot, can deliberately recreate, and never reuses a changed input', () => {
    const original = completed(draft()),
      form = fromTask(original, 'adjust');
    expect(chargeableSlots(form, buildPlan(form))).toEqual([]);
    form.set.edits.listing[2] = '夜景，商品居左';
    expect(chargeableSlots(form, buildPlan(form))).toEqual([original.slots[2]!.id]);
    form.forceSlots = [original.slots[4]!.id];
    expect(chargeableSlots(form, buildPlan(form))).toEqual([original.slots[2]!.id, original.slots[4]!.id]);
    form.photos[0]!.id = crypto.randomUUID();
    expect(chargeableSlots(form, buildPlan(form))).toHaveLength(5);
  });
  it('does not purchase a clean background twice for edited copy or reordered modules', () => {
    const original = completed(draft('detail')),
      form = fromTask(original, 'adjust');
    form.detail.modules[0]!.mode = 'exact';
    form.detail.modules[0]!.text = '帆布单肩包';
    form.detail.modules.reverse();
    expect(chargeableSlots(form, buildPlan(form))).toEqual([]);
  });
  it('never treats old compiler revisions or expired generations as free', () => {
    const original = completed(draft());
    original.runs[0]!.items[1]!.expired = true;
    const form = fromTask(original, 'adjust');
    expect(chargeableSlots(form, buildPlan(form))).toEqual([original.slots[1]!.id]);
    delete original.editor!.direction;
    original.slots.forEach((s) => delete s.shoot);
    const old = fromTask(original, 'adjust');
    expect(chargeableSlots(old, buildPlan(old))).toHaveLength(5);
    expect(old.notice).toContain('全部画面报价');
  });
});

it('keeps the same paid camera and quote for every retained clone after a reorder, replacement or removal', async () => {
  const { refPhoto } = await import('@/features/commerce/workbench/draft');
  for (const cloneMode of ['style', 'faithful'] as const) {
    const f = draft('clone', 4);
    f.clone.mode = cloneMode;
    const original = completed(f);
    const form = fromTask(original, 'adjust');
    form.photos.reverse();
    expect(chargeableSlots(form, buildPlan(form))).toEqual([]);
    form.photos.splice(1, 1);
    expect(chargeableSlots(form, buildPlan(form))).toEqual([]);
    const fresh = refPhoto(crypto.randomUUID(), 'style');
    form.photos[0] = fresh;
    const changed = buildPlan(form);
    expect(changed.slots[0]!.referenceIds).toEqual([fresh.id]);
    expect(chargeableSlots(form, changed)).toEqual([changed.slots[0]!.id]);
    form.clone.overrides[form.photos[1]!.id!] = '这张只改为俯视';
    expect(chargeableSlots(form, buildPlan(form))).toEqual(changed.slots.slice(0, 2).map((s) => s.id));
  }
});
it('re-evaluates a replacement primary or region without losing user copy, and keeps a pending upload stable', async () => {
  const { withSubjectUpdate } = await import('@/features/commerce/workbench/draft');
  const d = draft();
  d.variant = 7;
  d.reservedScenes = [5, 6];
  d.alternatives = { [crypto.randomUUID()]: 4 };
  const p = d.photos[0]!;
  expect(
    withSubjectUpdate(d, { ...d, photos: [{ ...p, region: { x: 0, y: 0, w: 0.5, h: 1 } }] }),
  ).toMatchObject({
    variant: undefined,
    reservedScenes: undefined,
    alternatives: undefined,
    description: d.description,
  });
  expect(
    withSubjectUpdate(d, { ...d, photos: [{ ...p, key: crypto.randomUUID() }] }).variant,
  ).toBeUndefined();
  expect(withSubjectUpdate(d, { ...d, photos: [{ ...p, view: 'detail' }] }).variant).toBe(7);
  const waiting = { ...d, photos: [{ ...p, id: undefined }] };
  expect(withSubjectUpdate(waiting, d).variant).toBe(7);
});
