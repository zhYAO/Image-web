import { afterEach, expect, it } from 'vitest';
import { type CommerceTask, compileCommerceSlot, planShot } from '@zimage/domain';
import { chargeableSlots } from '@/features/commerce/workbench/billing';
import { refPhoto, formSchema, fromTask } from '@/features/commerce/workbench/draft';
import { buildPlan } from '@/features/commerce/workbench/plans';
import { canReplan, replanFromOriginals } from '@/features/commerce/workbench/replan';
import { persistPending, submissionStorageKey } from '@/features/commerce/commerce-submission';
import { completed, draft, id } from './workbench-fixtures';

afterEach(() => sessionStorage.clear());

it.each(['product-set', 'detail', 'clone'] as const)(
  'starts a fully quoted %s shoot with the same ordered evidence, even when history cannot be loaded',
  (tool) => {
    const f = draft(tool, tool === 'clone' ? 2 : 1);
    const original = completed(f);
    const ref = structuredClone(original);
    expect(canReplan(original)).toBe(true);
    const next = formSchema.parse(replanFromOriginals(original));
    expect(next.id).not.toBe(f.id);
    expect(next.uploadGroupId).not.toBe(f.uploadGroupId);
    for (const key of [
      'taskId',
      'revision',
      'retained',
      'forceSlots',
      'variant',
      'alternatives',
      'previousPlan',
      'previous',
      'family',
      'manual',
    ] as const)
      expect(next[key]).toBeUndefined();
    expect(next.photos.every((p) => !p.report)).toBe(true);
    const p = buildPlan(next);
    expect(p.editor!.direction!.variant).not.toBe(original.editor!.direction!.variant);
    expect(p.slots.map((s) => s.referenceIds)).toEqual(original.slots.map((s) => s.referenceIds));
    expect(chargeableSlots(next, p)).toEqual(p.slots.map((s) => s.id));
    for (const [i, s] of p.slots.entries()) {
      const old = original.slots[i]!;
      expect(compileCommerceSlot(p.brief, s, p.templateId, p.slots)).not.toBe(
        compileCommerceSlot(original.brief, old, original.templateId, original.slots),
      );
      if (tool === 'product-set') expect(s.shoot!.environment).not.toEqual(old.shoot!.environment);
    }
    expect(original).toEqual(ref);
    expect(buildPlan(fromTask(original, 'adjust')).slots).toEqual(original.slots);
  },
);

it('observes the same crop and all members again, keeps personal requirements and never imports a prior forced purchase', () => {
  const f = draft('product-set', 2);
  const p = f.photos[0]!;
  p.pieces = 2;
  p.region = { x: 0.1, y: 0.1, w: 0.65, h: 0.8 };
  Object.assign(f.photos[1]!, { purpose: 'member', bindTo: p.key, view: 'side' });
  Object.assign(f.set, { mode: 'custom', count: 4, source: 'background' });
  f.set.edits.custom = ['全景居左'];
  f.photos.push(refPhoto(id(), 'background', 2));
  f.orientation = 'handle-left';
  const task = completed(f);
  const next = replanFromOriginals(task);
  expect(next.set.edits.custom[0]).toBe('全景居左');
  expect(next.photos[0]!.region).toEqual(p.region);
  expect(next.photos[1]!).toMatchObject({ purpose: 'member', view: 'side', bindTo: next.photos[0]!.key });
  expect(next.orientation).toBe('handle-left');
  const shot = buildPlan(next);
  expect(shot.slots.every((s) => s.shoot?.source === 'background' && s.shoot?.pieces === 2)).toBe(true);
  expect(shot.slots.map((s) => s.referenceIds)).toEqual(task.slots.map((s) => s.referenceIds));
});
it('leaves apparel, prescribed shots, faithful copies, unconfirmed legacy roles, and unsettled or locked orders alone', () => {
  const faithful = draft('clone');
  faithful.clone.mode = 'faithful';
  const locked = draft();
  Object.assign(locked.set, { mode: 'custom', source: 'custom', count: 4, prompt: '保持原图构图和机位。' });
  const base = completed(draft());
  const waiting = structuredClone(base);
  waiting.runs[0]!.items[0]!.status = 'pending';
  const uncertain = structuredClone(base);
  Object.assign(uncertain.runs[0]!.items[0]!, {
    needsReview: true,
    error: 'provider_reconciliation_required',
    status: 'processing',
  });
  const expired = structuredClone(base);
  expired.referenceExpiresAt = { [base.brief.productReferenceIds[0]!]: '2021-04-01T00:00:00Z' };
  const legacy = structuredClone(base);
  delete legacy.editor!.direction;
  for (const task of [
    completed(draft('apparel-catalog')),
    completed(faithful),
    completed(locked),
    legacy,
    waiting,
    uncertain,
    expired,
    { ...base, archived: true },
    { ...base, packageOrderId: id() },
  ]) {
    expect(canReplan(task)).toBe(false);
    expect(() => replanFromOriginals(task)).toThrow();
  }
  const item = base.slots[0]!;
  persistPending(submissionStorageKey(base.id), {
    requestId: id(),
    key: JSON.stringify({ revision: 1, slotIds: [item.id], source: 'direct' }),
  });
  expect(canReplan(base)).toBe(false);
});
it('migrates only a newly confirmed draft from the old camera version, retaining exact detail copy and dual canvas settings', () => {
  const d = draft('detail');
  d.detail.advanced = true;
  Object.assign(d.detail.modules[1]!, { mode: 'exact', text: '醒目的色泽' });
  const task: CommerceTask = completed(d);
  task.editor!.direction!.cameraVersion = 3;
  task.slots.forEach((s, i) => (s.shoot = planShot(task, s, i)));
  const fresh = buildPlan(replanFromOriginals(task));
  expect(fresh.editor!.direction!.cameraVersion).toBe(4);
  expect(fresh.slots.map((s) => [s.module, s.outputSpec, s.textMode, s.exactText])).toEqual(
    task.slots.map((s) => [s.module, s.outputSpec, s.textMode, s.exactText]),
  );
  expect(buildPlan(fromTask(task, 'adjust')).slots).toEqual(task.slots);
});
