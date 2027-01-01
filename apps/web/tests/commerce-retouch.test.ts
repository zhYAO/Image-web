import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyRetouch,
  commercePlanSchema,
  commerceSubmitSchema,
  retouchPreview,
  type CommerceTask,
} from '@zimage/domain';
import { retouchAccess } from '@/server/commerce/commerce-rollout';
import { guardAdoption, guardGarmentPreview, guardPurchase, retouchAssets } from '@/server/commerce/retouch';
import { readTask } from '@/server/commerce/commerce-inputs';
import { createCommerceService } from '@/server/commerce/commerce-service';
import { completed, draft, id } from './workbench-fixtures';

const future = () => new Date(Date.now() + 3600000).toISOString();
const owner = id();
function fixture(mode: 'first' | 'reference' = 'first') {
  const d = draft('apparel-catalog');
  d.apparel.productName = '翻领夹克';
  d.apparel.selected = ['hero', 'outfit'];
  d.photos[0]!.garmentView = 'front';
  const t = completed(d);
  const goal = commercePlanSchema.parse(t);
  const proof = retouchPreview(goal, mode);
  const sampleId = proof.slots[0]!.id;
  const item = { ...t.runs[0]!.items[0]!, slotId: sampleId, assetExpiresAt: future() };
  const task: CommerceTask = {
    ...t,
    ...proof,
    referenceExpiresAt: { [goal.brief.productReferenceIds[0]!]: future() },
    slotHashes: { [sampleId]: item.compatibilityHash },
    runs: [{ ...t.runs[0]!, items: [item] }],
    selections: [
      {
        slotId: sampleId,
        generationId: item.generationId,
        compatibilityHash: item.compatibilityHash,
        version: 3,
      },
    ],
  };
  const guide = id();
  const plan = applyRetouch(task, {
    taskId: t.id,
    revision: t.revision,
    generationId: item.generationId,
    selectionVersion: 3,
    referenceId: guide,
  });
  const next = {
    ...task,
    ...plan,
    revision: 2,
    referenceExpiresAt: { ...task.referenceExpiresAt, [guide]: future() },
  };
  const remaining = plan.slots.filter((s) => s.id !== sampleId).map((s) => s.id);
  const buy = commerceSubmitSchema.parse({
    revision: 2,
    slotIds: remaining,
    requestId: id(),
    retouch: { stage: 'accepted' },
  });
  return { proof, goal, item, task, guide, plan, next, remaining, buy };
}
afterEach(() => vi.unstubAllEnvs());
describe('retouch admission', () => {
  it('rejects missing evidence for a new adoption or purchase, even without a night guide', () => {
    const { task, plan, next, buy } = fixture();
    expect(() => guardAdoption({ ...task, referenceExpiresAt: undefined }, plan, 1)).toThrow(/过期/);
    expect(() => guardPurchase({ ...next, referenceExpiresAt: undefined }, buy)).toThrow(/过期/);
  });
  it('reports a proven expired sample separately from a changed selection', () => {
    const { task, item, plan } = fixture();
    item.assetExpiresAt = new Date(0).toISOString();
    expect(() => guardAdoption(task, plan, 1)).toThrow(expect.objectContaining({ status: 410 }));
    item.generationId = id();
    expect(() => guardAdoption(task, plan, 1)).toThrow(expect.objectContaining({ status: 409 }));
  });
  it('checks live input deadlines before adoption and before purchasing the dependent outputs', () => {
    const { task, plan, next, buy, guide } = fixture();
    const original = task.brief.productReferenceIds[0]!;
    const current = { ...task, referenceExpiresAt: { [original]: future() } };
    expect(() => guardAdoption(current, plan, 1)).not.toThrow();
    expect(() =>
      guardPurchase(
        { ...next, referenceExpiresAt: { ...current.referenceExpiresAt, [guide]: future() } },
        buy,
      ),
    ).not.toThrow();
    for (const dates of [{}, { [original]: 'invalid' }, { [original]: new Date(0).toISOString() }]) {
      expect(() => guardAdoption({ ...task, referenceExpiresAt: dates }, plan, 1)).toThrow(/过期/);
      expect(() =>
        guardPurchase({ ...next, referenceExpiresAt: { ...dates, [guide]: future() } }, buy),
      ).toThrow(/过期/);
    }
    expect(() => guardPurchase({ ...next, referenceExpiresAt: current.referenceExpiresAt }, buy)).toThrow(
      /过期/,
    );
    expect(() =>
      guardPurchase(
        {
          ...next,
          referenceExpiresAt: { ...current.referenceExpiresAt, [guide]: new Date(0).toISOString() },
        },
        buy,
      ),
    ).toThrow(/过期/);
  });
  it('rejects a fresh lower-edition preview even with a valid old projection and matching slot', async () => {
    vi.stubEnv('ZIMAGE_COMMERCE_RETOUCH_USERS', owner);
    const { goal } = fixture();
    const plan = retouchPreview(goal, 'first', undefined, undefined, 2);
    expect(commercePlanSchema.safeParse(plan).success).toBe(true);
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    const service = createCommerceService({ rpc });
    await expect(
      service.dispatch(owner, 'create', undefined, { sessionId: id(), requestId: id(), plan }, id()),
    ).rejects.toMatchObject({ status: 409 });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0]?.[1].p_compiled).toBeNull();
  });
  it('only carries over a historical edition for the same server-compiled sample and allowed views', () => {
    const { goal, task } = fixture();
    const preview = retouchPreview(goal, 'first', undefined, undefined, 2);
    const past = { ...task, ...preview };
    const sample = preview.slots[0]!.id;
    const hash = task.slotHashes[sample]!;
    expect(() => guardGarmentPreview(preview, past, hash)).not.toThrow();
    expect(() => guardGarmentPreview(preview, past, 'different')).toThrow(/已变化/);
    expect(() => guardGarmentPreview(preview, { ...past, retouch: undefined }, hash)).toThrow(/已变化/);
    const edit = structuredClone(goal);
    edit.slots[1]!.instruction = '袖口与袋口分开';
    const saved = retouchPreview(edit, 'first', undefined, undefined, past.retouch);
    expect(() => guardGarmentPreview(saved, past, hash)).not.toThrow();
    const injected = structuredClone(saved);
    injected.retouch!.guideSlotIds = [];
    expect(commercePlanSchema.safeParse(injected).success).toBe(true);
    expect(() => guardGarmentPreview(injected, past, hash)).toThrow(/已变化/);
    expect(() => guardGarmentPreview(retouchPreview(goal, 'first'))).not.toThrow();
  });
  it('keeps the old receipt readable but prevents a new purchase using a hidden collar', () => {
    const { proof, task, plan, next, buy } = fixture();
    for (const p of [proof, task, plan, next]) {
      p.brief.description = p.retouch!.goal.brief.description = '围巾盖住了领口';
    }
    expect(commercePlanSchema.safeParse(proof).success).toBe(true);
    expect(commercePlanSchema.safeParse(plan).success).toBe(true);
    expect(() => guardPurchase(next, buy)).toThrow(/无遮挡/);
    expect(() => guardAdoption(task, plan, task.revision)).toThrow(/无遮挡/);
    expect(() =>
      retouchAssets(
        proof,
        proof.brief.productReferenceIds.map((id) => ({ id, source_generation_id: null })),
      ),
    ).toThrow(/无遮挡/);
  });
  it('recovers the original list from a tagged test order without interpreting arbitrary style assets as a guide', () => {
    const { next, guide } = fixture();
    const stored = {
      ...next,
      scene: 'product-set',
      apparelStorageVersion: 1,
      legacyGuideVersion: 1,
      brief: { ...next.brief, styleReferenceIds: [guide] },
    };
    expect(readTask(stored).brief).toEqual(next.brief);
    expect(() => readTask({ ...stored, legacyGuideVersion: undefined })).toThrow();
    expect(() => readTask({ ...stored, brief: { ...stored.brief, styleReferenceIds: [id()] } })).toThrow();
  });
  it('hydrates an accepted legacy save receipt and its replay with the same expiry data as a read', async () => {
    vi.stubEnv('ZIMAGE_COMMERCE_LEGACY_STORAGE', 'true');
    const { next, plan, guide, item } = fixture();
    Reflect.deleteProperty(item, 'assetExpiresAt');
    Reflect.deleteProperty(next, 'referenceExpiresAt');
    Reflect.deleteProperty(plan, 'editor');
    Reflect.deleteProperty(next, 'editor');
    Reflect.deleteProperty(next.retouch!.goal, 'editor');
    const expires = future();
    const result = { data: next, error: null };
    const rpc = vi.fn().mockResolvedValue(result);
    const refs = [...next.brief.productReferenceIds, guide];
    const from = vi.fn((name: string) => ({
      select() {
        return this;
      },
      eq() {
        return this;
      },
      in() {
        return name === 'reference_uploads'
          ? {
              data: refs.map((id) => ({
                id,
                upload_expires_at: expires,
                status: 'active',
                write_state: 'ready',
              })),
            }
          : { data: [{ id: item.generationId, asset_expires_at: expires }] };
      },
    }));
    const client = { rpc, from };
    const args = { requestId: id(), expectedRevision: 1, plan };
    const service = createCommerceService(client);
    const save = () => service.dispatch(owner, 'save', next.id, args, id());
    const replay = await save();
    expect(replay).toMatchObject({
      referenceExpiresAt: { [guide]: expires },
      runs: [{ items: [{ assetExpiresAt: expires }] }],
    });
    expect(await service.dispatch(owner, 'get', next.id, {}, id())).toEqual(replay);
    expect(rpc).toHaveBeenCalledTimes(2);
    from.mockImplementation(() => {
      throw new Error('lookup unavailable');
    });
    // A committed write is still acknowledged. The incomplete receipt cannot authorize spending.
    expect(await save()).toMatchObject({ revision: 2, id: next.id });
    await expect(service.dispatch(owner, 'get', next.id, {}, id())).rejects.toThrow();
  });
  it('requires a matching account and separate permission to buy; read-only replay survives shutdown', async () => {
    vi.stubEnv('ZIMAGE_COMMERCE_RETOUCH_USERS', '');
    expect(retouchAccess(owner)).toEqual({ enabled: false, submit: false });
    vi.stubEnv('ZIMAGE_COMMERCE_RETOUCH_USERS', '*, ' + owner);
    expect(retouchAccess(id()).enabled).toBe(false);
    expect(retouchAccess(owner)).toEqual({ enabled: true, submit: false });
    vi.stubEnv('ZIMAGE_COMMERCE_RETOUCH_SUBMIT_ENABLED', 'true');
    expect(retouchAccess(owner).submit).toBe(true);
    vi.stubEnv('ZIMAGE_COMMERCE_RETOUCH_USERS', '');
    const { task, proof } = fixture();
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: task, error: null })
      .mockResolvedValue({ data: null, error: null });
    const dispatch = () =>
      createCommerceService({ rpc }).dispatch(
        owner,
        'create',
        undefined,
        { sessionId: task.sessionId, requestId: id(), plan: proof },
        id(),
      );
    expect(await dispatch()).toMatchObject({ id: task.id });
    await expect(dispatch()).rejects.toMatchObject({ status: 503 });
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it('carries a selected proof across a no-cost revision, without making it an unpaid slot', () => {
    const { task, plan, buy, item, next } = fixture();
    const updated = { ...task, revision: 2 };
    const approved = { ...plan, retouch: { ...plan.retouch!, revision: 2 } };
    expect(() => guardAdoption(updated, approved, 2)).not.toThrow();
    expect(() => guardPurchase({ ...next, ...approved, revision: 3 }, { ...buy, revision: 3 })).not.toThrow();
    const purchase = { ...buy, slotIds: [item.slotId], retouch: { stage: 'preview' as const } };
    expect(() => guardPurchase({ ...updated, selections: [] }, purchase)).toThrow();
    expect(() =>
      guardPurchase(updated, {
        ...purchase,
        recreate: true,
        retouch: { ...purchase.retouch, previousGenerationId: item.generationId },
      }),
    ).not.toThrow();
    expect(() =>
      guardAdoption({ ...updated, slotHashes: { [item.slotId]: 'changed' } }, approved, 2),
    ).toThrow();
  });
  it('binds the exact current successful selection to the source revision and the only promoted asset', () => {
    const { task, plan, guide, item, goal } = fixture();
    expect(() => guardAdoption(task, plan, 1)).not.toThrow();
    for (const change of [
      { id: id() },
      { archived: true },
      { revision: 2 },
      { packageOrderId: id() },
      { selections: [] },
      { selections: [{ ...task.selections[0]!, version: 4 }] },
      { slotHashes: {} },
      { runs: [{ ...task.runs[0]!, items: [{ ...item, needsReview: true }] }] },
      { runs: [{ ...task.runs[0]!, items: [{ ...item, assetExpiresAt: 'bad' }] }] },
      { runs: [...task.runs, { ...task.runs[0]!, items: [{ ...item, generationId: id() }] }] },
    ])
      expect(() => guardAdoption({ ...task, ...change }, plan, 1)).toThrow();
    expect(() => guardAdoption(task, plan, 2)).toThrow();
    expect(() =>
      guardAdoption(
        task,
        { ...plan, retouch: { ...plan.retouch!, goal: { ...goal, templateId: 'other' } } },
        1,
      ),
    ).toThrow();
    const inputs = [
      { id: goal.brief.productReferenceIds[0]!, source_generation_id: null },
      { id: guide, source_generation_id: item.generationId },
    ];
    expect(() => retouchAssets(plan, inputs)).not.toThrow();
    for (const bad of [
      inputs.slice(0, 1),
      [inputs[0]!, { id: guide, source_generation_id: id() }],
      [{ ...inputs[0]!, source_generation_id: id() }, inputs[1]!],
    ])
      expect(() => retouchAssets(plan, bad)).toThrow();
  });
  it('treats reference-only pre-shoots as non-deliverable', () => {
    const { task, plan, next, buy } = fixture('reference');
    expect(() => guardAdoption(task, plan, 1)).not.toThrow();
    expect(() => guardPurchase({ ...next, selections: [] }, buy)).not.toThrow();
    expect(() => guardPurchase(next, { ...buy, slotIds: [task.slots[0]!.id] })).toThrow();
  });
  it('prevents duplicate first purchases even after a failed run and requires an exact predecessor for a single explicit retake', () => {
    const { next, buy, item, remaining } = fixture();
    expect(() => guardPurchase(next, buy)).not.toThrow();
    for (const change of [
      { retouch: undefined },
      { slotIds: [item.slotId] },
      { revision: 1 },
      { recreate: true },
      { slotIds: [id()] },
      { slotIds: [remaining[0]!, remaining[0]!] },
    ])
      expect(() => guardPurchase(next, { ...buy, ...change })).toThrow();
    const last = {
      ...item,
      slotId: remaining[0]!,
      generationId: id(),
      status: 'failed' as const,
      canRetry: true,
    };
    const done = { ...next, runs: [...next.runs, { ...next.runs[0]!, revision: 2, items: [last] }] };
    expect(() => guardPurchase(done, buy)).toThrow();
    const retry = {
      ...buy,
      recreate: true,
      retouch: { stage: 'accepted' as const, previousGenerationId: last.generationId },
    };
    expect(() => guardPurchase(done, retry)).not.toThrow();
    expect(() =>
      guardPurchase(done, { ...retry, retouch: { ...retry.retouch, previousGenerationId: id() } }),
    ).toThrow();
    expect(() =>
      guardPurchase(
        { ...done, runs: [...next.runs, { ...done.runs[1]!, items: [{ ...last, needsReview: true }] }] },
        retry,
      ),
    ).toThrow();
  });
});
