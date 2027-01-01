import { describe, expect, it, vi } from 'vitest';
import {
  applyRetouch,
  commercePlanSchema,
  type CommerceGateway,
  type CommerceSubmit,
  type CommerceTask,
} from '@zimage/domain';
import { fromTask, formSchema, refPhoto } from '@/features/commerce/workbench/draft';
import { buildPlan } from '@/features/commerce/workbench/plans';
import { chargeableSlots } from '@/features/commerce/workbench/billing';
import { splitProducts, needsSplit, groupProblem } from '@/features/commerce/workbench/groups';
import { outputsOf } from '@/features/commerce/workbench/delivery';
import { retouchRemainder, proofSelection, adoptionInput } from '@/features/commerce/workbench/retouch-order';
import { submitCommerceOnce } from '@/features/commerce/commerce-submission';
import { completed, draft, id } from './workbench-fixtures';

const garment = () => {
  const d = draft('apparel-catalog');
  d.description = '棕色立领夹克，保留袖袋';
  d.apparel.selected = ['hero', 'angles', 'outfit'];
  d.photos[0]!.garmentView = 'front';
  d.retouchMode = 'first';
  return d;
};
const fixture = (mode: 'first' | 'reference' = 'first') => {
  const d = garment();
  d.retouchMode = mode;
  const t = completed(d);
  const item = t.runs[0]!.items[0]!;
  item.assetExpiresAt = new Date(Date.now() + 600_000).toISOString();
  const proof = t.slots[0]!.id;
  const guide = id();
  const plan = applyRetouch(t, {
    taskId: t.id,
    revision: 1,
    generationId: item.generationId,
    selectionVersion: 1,
    referenceId: guide,
  });
  const accepted: CommerceTask = {
    ...t,
    ...plan,
    revision: 2,
    slotHashes: Object.fromEntries(plan.slots.map((s) => [s.id, s.id])),
    selections: mode === 'first' ? t.selections : [],
  };
  return { t, accepted, guide, proof, item };
};
describe('retouch quote and recovery', () => {
  it('quotes one shot first, restores all intended slots from the initial task and keeps the exact source', () => {
    const d = garment();
    const t = completed(d);
    expect(t.slots).toHaveLength(1);
    expect(t.retouch?.goal.slots).toHaveLength(3);
    const restored = fromTask(t, 'adjust');
    expect(restored.apparel.selected).toEqual(d.apparel.selected);
    expect(restored.retouchMode).toBe('first');
    const rebuilt = buildPlan(formSchema.parse(restored));
    expect(rebuilt.slots).toEqual(t.slots);
    expect(chargeableSlots(restored, rebuilt)).toEqual([]);
    restored.photos[0]!.id = id();
    expect(chargeableSlots(restored, buildPlan(restored))).toEqual([t.slots[0]!.id]);
  });
  it.each(['first', 'reference'] as const)(
    'restores a %s product proof with its complete styling and original quote',
    (mode) => {
      const d = draft();
      d.manual = true;
      d.retouchMode = mode;
      d.variant = 3;
      d.arrangement = [3, 6, 9, 11, 13];
      const t = completed(d);
      const restored = fromTask(t, 'adjust');
      const next = buildPlan(formSchema.parse(restored));
      expect(next.retouch?.goal.editor?.direction?.styling).toBe(3);
      expect(JSON.parse(JSON.stringify(next.retouch?.goal))).toEqual(
        JSON.parse(JSON.stringify(t.retouch?.goal)),
      );
      expect(next.slots[0]!.id).toBe(t.slots[0]!.id);
      expect(chargeableSlots(restored, next)).toEqual([]);
      restored.description = '新款鞋子';
      expect(chargeableSlots(restored, buildPlan(restored))).toEqual([t.slots[0]!.id]);
    },
  );
  it('restores the actual proof edition before repricing an unchanged earlier shoot', () => {
    const t = completed(garment());
    t.retouch!.version = 2;
    t.slots[0]!.retouch!.version = 2;
    const restored = fromTask(t, 'adjust');
    const next = buildPlan(formSchema.parse(restored));
    expect(next.retouch?.version).toBe(2);
    expect(chargeableSlots(restored, next)).toEqual([]);
  });
  it('keeps an unchanged old proof but recalculates the support when the garment changes', () => {
    const d = garment();
    d.photos[0]!.garmentView = 'worn';
    d.apparel.productName = '立领夹克';
    d.apparel.selected = ['hero', 'angles'];
    const t = completed(d);
    const restored = fromTask(t, 'adjust');
    const before = buildPlan(formSchema.parse(restored));
    expect(before.retouch?.version).toBe(t.retouch?.version);
    restored.description = '理顺裙摆';
    restored.apparel.productName = '系带长连衣裙';
    restored.apparel.garment = 'dress';
    const after = buildPlan(formSchema.parse(restored));
    expect(after.retouch?.version).toBe(9);
    expect(after.retouch?.guideSlotIds).toEqual([]);
  });
  it('does not reprice an old first shot for a change to an unrelated view', () => {
    const d = garment();
    d.apparel.productName = '印花卫衣';
    d.photos[0]!.garmentView = 'worn';
    d.description = '款式核实';
    const t = completed(d);
    t.retouch!.version = 8;
    t.slots[0]!.retouch!.version = 8;
    const restored = fromTask(t, 'adjust');
    restored.apparel.edits.angles = '右袖靠近镜头';
    const current = buildPlan(formSchema.parse(restored));
    expect(current.retouch!.goal.slots[1]?.instruction).toBe('右袖靠近镜头');
    expect(chargeableSlots(restored, current)).toEqual([]);
    expect(current.retouch?.version).toBe(8);
  });
  it('keeps a paid flat proof when adding a hanger and removes the incompatible guide without buying again', () => {
    const d = garment();
    d.apparel.productName = '吊带长裙';
    d.apparel.garment = 'dress';
    d.description = '整理裙片';
    d.apparel.selected = ['hero'];
    d.photos[0]!.garmentView = 'worn';
    const t = completed(d);
    t.retouch!.version = 8;
    t.slots[0]!.retouch!.version = 8;
    const next = fromTask(t, 'adjust');
    next.apparel.selected = ['hero', 'angles'];
    const edited = buildPlan(formSchema.parse(next));
    expect(edited.retouch?.guideSlotIds).toEqual([]);
    expect(chargeableSlots(next, edited)).toEqual([]);
    expect(edited.retouch?.version).toBe(8);
    const reopened = fromTask({ ...t, ...edited, revision: t.revision + 1 }, 'adjust');
    const again = buildPlan(formSchema.parse(reopened));
    expect(again.retouch?.guideSlotIds).toEqual([]);
    expect(chargeableSlots(reopened, again)).toEqual([]);
  });
  it('updates a separate proof after a model setting changes while preserving an existing receipt', () => {
    const d = garment();
    d.apparel.productName = '菱纹短外套';
    d.photos[0]!.garmentView = 'worn';
    d.retouchMode = 'reference';
    d.description = '核对扣子';
    const t = completed(d);
    t.retouch!.version = 8;
    t.slots[0]!.retouch!.version = 8;
    const next = fromTask(t, 'adjust');
    expect(chargeableSlots(next, buildPlan(formSchema.parse(next)))).toEqual([]);
    next.settings.aspectRatio = t.slots[0]!.aspectRatio === '1:1' ? '3:4' : '1:1';
    const changed = buildPlan(formSchema.parse(next));
    expect(chargeableSlots(next, changed)).toEqual([t.slots[0]!.id]);
    expect(changed.retouch?.version).toBe(10);
  });
  it('uses a stable distinct reference-only id and keeps the separate proof out of downloads', () => {
    const d = draft();
    d.manual = true;
    d.retouchMode = 'reference';
    const plan = buildPlan(d);
    expect(plan.slots[0]!.id).toEqual(buildPlan(structuredClone(d)).slots[0]!.id);
    expect(plan.retouch?.goal.slots.map((s) => s.id)).not.toContain(plan.slots[0]!.id);
    const { accepted, guide, proof } = fixture('reference');
    expect(outputsOf(accepted).some((o) => o.id === proof)).toBe(false);
    expect(retouchRemainder(accepted)).toHaveLength(3);
    const edit = fromTask(accepted, 'adjust');
    expect(edit.photos.map((p) => p.id)).not.toContain(guide);
    expect(edit.retouchMode).toBeUndefined();
    expect(edit.notice).toContain('原片');
    expect(fromTask(accepted, 'reuse').photos).toEqual([]);
  });
  it('stops for unconfirmed mixed originals; refuses a swapped image or an unsigned plan', () => {
    const d = garment();
    const other = refPhoto(id(), 'product');
    d.photos.push(other);
    expect(() => buildPlan(d)).toThrow(/同款同色/);
    d.approvedOriginalIds = d.photos.map((p) => p.id!);
    const p = buildPlan(d);
    expect(
      commercePlanSchema.safeParse({ ...p, retouch: { ...p.retouch, approvedOriginalIds: undefined } })
        .success,
    ).toBe(false);
    d.photos.reverse();
    expect(() => buildPlan(d)).toThrow(/同款同色/);
  });
  it('keeps a bound crop, views, title, logo, price and confirmation scoped to their garment', () => {
    const d = garment(),
      source = d.photos[0]!,
      second = refPhoto(id(), 'product'),
      side = refPhoto(id(), 'product');
    const extract = { id: second.id!, box: { x: 0.1, y: 0.1, w: 0.4, h: 0.4 } };
    const crop = { ...refPhoto(id(), 'product'), extract, garmentView: 'detail' as const };
    second.garmentGroup = second.key;
    side.garmentGroup = second.key;
    const logo = refPhoto(id(), 'logo');
    d.photos.push(second, crop, side, logo);
    d.apparel.fabricFocus = extract;
    expect(needsSplit(d)).toBe(true);
    const [a, b] = splitProducts(d);
    expect(a!.photos.map((p) => p.id)).toEqual([source.id, logo.id]);
    expect(b!.photos.map((p) => p.id)).toEqual([second.id, crop.id, side.id]);
    expect(a!.apparel.fabricFocus).toBeUndefined();
    expect(b!.apparel.fabricFocus).toEqual(extract);
    expect(b!.description).toBe('');
    expect(b!.approvedOriginalIds).toBeUndefined();
    expect(a!.id).not.toBe(b!.id);
    expect(b!.sessionId).toBe(d.sessionId);
    d.photos.splice(1, 1);
    expect(groupProblem(d)).toMatch(/主图|分组/);
  });
  it('will not split packages, rendered-only or macro-only jobs into an extra purchase', () => {
    const d = garment();
    d.apparel.selected = ['fabric'];
    expect(() => buildPlan(d)).toThrow(/微距/);
    const a = draft('detail');
    a.manual = true;
    a.retouchMode = 'reference';
    a.detail.package = true;
    expect(() => buildPlan(a)).toThrow(/整套|套餐/);
  });
  it('adopts only a still selected, paid proof; recovers the same generation after a lost response', async () => {
    const { t, item, guide } = fixture();
    const promote = vi.fn().mockResolvedValue({ id: guide });
    const gateway = { promote } as unknown as CommerceGateway;
    const check = proofSelection(t)!;
    expect(check.generationId).toEqual(item.generationId);
    const revision = { ...t, revision: t.revision + 1 };
    expect(proofSelection(revision)).toEqual(check);
    expect(retouchRemainder({ ...revision, selections: [] })).toEqual([]);
    expect(proofSelection({ ...revision, slotHashes: { [check.slotId]: 'changed' } })).toBeUndefined();
    const original = t.retouch!.goal.brief.productReferenceIds[0]!;
    for (const dates of [undefined, {}, { [original]: new Date(0).toISOString() }, { [original]: 'bad' }]) {
      await expect(adoptionInput(gateway, { ...t, referenceExpiresAt: dates }, check)).rejects.toThrow(
        /原片/,
      );
    }
    expect(promote).not.toHaveBeenCalled();
    t.referenceExpiresAt = { [original]: item.assetExpiresAt! };
    const a = await adoptionInput(gateway, t, check);
    const b = await adoptionInput(gateway, t, check);
    expect(b).toEqual(a);
    expect(promote.mock.calls[0]![1].requestId).toBe(promote.mock.calls[1]![1].requestId);
    expect(a.plan.retouch?.stage).toBe('accepted');
    expect(a.plan.brief).toEqual(t.brief);
    for (const patch of [
      { generationId: id() },
      { expired: true },
      { needsReview: true },
      { status: 'failed' as const },
      { assetExpiresAt: '2001-01-01T00:00:00Z' },
    ]) {
      const stale = structuredClone(t);
      Object.assign(stale.runs[0]!.items[0]!, patch);
      expect(proofSelection(stale)).toBeUndefined();
      await expect(adoptionInput(gateway, stale, check)).rejects.toThrow();
    }
    expect(promote).toHaveBeenCalledTimes(2);
  });
  it('never retries a purchased proof or a failed remainder in an initial purchase, and binds a retake', async () => {
    const { accepted, proof } = fixture();
    const rest = retouchRemainder(accepted);
    expect(rest).toHaveLength(2);
    let task = accepted;
    const submit = vi.fn(async (_id: string, b: CommerceSubmit) => {
      const r = {
        ...accepted.runs[0]!,
        revision: 2,
        requestId: b.requestId,
        items: b.slotIds.map((slotId) => ({
          ...accepted.runs[0]!.items[0]!,
          slotId,
          generationId: id(),
          status: 'failed' as const,
          canRetry: true,
        })),
      };
      return { ...task, runs: [...task.runs, r] };
    });
    const gateway = { submit } as unknown as CommerceGateway;
    await expect(submitCommerceOnce(gateway, accepted, undefined, [proof])).rejects.toThrow();
    task = await submitCommerceOnce(gateway, accepted, undefined, rest);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit.mock.calls[0]![1]).toMatchObject({
      recreate: false,
      retouch: { stage: 'accepted' },
      slotIds: rest,
    });
    expect(retouchRemainder(task)).toEqual([]);
    await expect(submitCommerceOnce(gateway, task, undefined, rest)).rejects.toThrow();
    await expect(submitCommerceOnce(gateway, task, undefined, [rest[0]!])).rejects.toThrow();
    const prev = task.runs[1]!.items[0]!.generationId;
    await submitCommerceOnce(gateway, task, undefined, [rest[0]!], prev);
    expect(submit.mock.calls[1]![1]).toMatchObject({
      recreate: true,
      retouch: { stage: 'accepted', previousGenerationId: prev },
    });
  });
});
