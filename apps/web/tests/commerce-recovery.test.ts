import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type CommerceTask, productSetPlan } from '@zimage/domain';
import { HttpWorkspaceGateway } from '@/gateways/http-workspace-gateway';
import { initialDraft } from '@/features/commerce/workbench/draft';
import {
  persistForm,
  writeRecovery,
  retireSubmittedDraft,
  savedDrafts,
} from '@/features/commerce/workbench/storage';
import {
  readPending,
  submissionStorageKey,
  submitCommerceOnce,
} from '@/features/commerce/commerce-submission';
import { listingProgress } from '@/features/commerce/product-set-delivery';
import { commerceItemNeedsReview } from '@/features/commerce/commerce-ui';

const id = () => crypto.randomUUID();
const billing = { version: 'first', totalMinor: 300 };
const makeTask = (): CommerceTask => ({
  ...productSetPlan(
    {
      name: '商品套图',
      facts: '',
      sellingPoints: '',
      platform: 'taobao',
      placement: '',
      productReferenceIds: [id()],
      styleReferenceIds: [],
    },
    { provider: 'openai', model: 'gpt-image-2.6-flare', resolution: '1K', aspectRatio: '1:1' },
    3,
    [],
  ),
  id: id(),
  revision: 1,
  createdAt: '',
  updatedAt: '',
  sessionId: id(),
  runs: [],
  slotHashes: {},
  selections: [],
  archived: false,
});
const reject = (code: string) =>
  Response.json({ code, message: '请核对', correlationId: id(), retryable: false }, { status: 409 });

beforeEach(() => sessionStorage.clear());
describe('T01–04 T15–17 payment intent and item status', () => {
  it('preserves the original billing_pending request, only reads on reload and never writes a second receipt', async () => {
    const task = makeTask();
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reject('billing_pending'))
      .mockResolvedValueOnce(Response.json(task));
    const submit = () => submitCommerceOnce(new HttpWorkspaceGateway({ fetcher }).commerce, task, billing);
    await expect(submit()).rejects.toMatchObject({ safe: { apiCode: 'billing_pending' } });
    const request = JSON.parse(String(fetcher.mock.calls[0]![1]?.body));
    const pending = readPending(submissionStorageKey(task.id));
    expect(pending?.requestId).toBe(request.requestId);
    expect(pending?.rejected).not.toBe(true);
    expect(sessionStorage.length).toBe(1);
    await expect(submit()).rejects.toMatchObject({
      safe: { apiCode: 'billing_pending', requestId: request.requestId },
    });
    expect(fetcher.mock.calls.map(([, init]) => init?.method)).toEqual(['POST', 'GET']);
  });
  it.each(['price_changed', 'insufficient_credits', 'quota_exceeded', 'service_not_ready'])(
    'discards only a definite refusal %s',
    async (code) => {
      const task = makeTask();
      const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(reject(code))
        .mockResolvedValueOnce(reject('quota_exceeded'));
      const gateway = new HttpWorkspaceGateway({ fetcher }).commerce;
      await expect(submitCommerceOnce(gateway, task, billing)).rejects.toMatchObject({
        safe: { apiCode: code },
      });
      expect(readPending(submissionStorageKey(task.id))).toBeUndefined();
      const newQuote = { version: 'second', totalMinor: 303 };
      await expect(submitCommerceOnce(gateway, task, newQuote)).rejects.toThrow();
      const [first, second] = fetcher.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
      expect(second.billing).toEqual(newQuote);
      expect(second.requestId).not.toBe(first.requestId);
    },
  );
  it('T16 retires only the authorized saved draft for a recovered submission', () => {
    const task = makeTask();
    const owner = id(),
      otherOwner = id();
    const draft = initialDraft('product-set', {
      provider: 'openai',
      model: 'gpt-image-2.6-flare',
      resolution: '1K',
      aspectRatio: '1:1',
    });
    draft.sessionId = task.sessionId;
    const saved = { taskId: task.id, sessionId: task.sessionId, revision: 1 };
    for (const key of [owner, otherOwner]) {
      persistForm(key, draft);
      writeRecovery(key, draft.id, { saved });
    }
    const next = { ...draft, id: id(), description: '待修改的第二版' };
    persistForm(owner, next);
    writeRecovery(owner, next.id, { saved: { ...saved, revision: 2 } });
    retireSubmittedDraft(owner, task);
    expect(savedDrafts(owner)).toHaveLength(2);
    task.runs = [{ id: id(), requestId: id(), revision: 1, createdAt: '', items: [] }];
    retireSubmittedDraft(owner, task);
    expect(savedDrafts(owner).map((v) => v.draft.id)).toEqual([next.id]);
    expect(savedDrafts(otherOwner).map((v) => v.draft.id)).toEqual([draft.id]);
  });
  it('keeps a successful selection but does not label a later failure complete', () => {
    const task = makeTask();
    const items = task.slots.map(({ id: slotId }) => ({
      slotId,
      generationId: id(),
      batchId: id(),
      status: 'succeeded' as const,
      compatibilityHash: slotId,
      selectionVersion: 1,
    }));
    task.slotHashes = Object.fromEntries(items.map((item) => [item.slotId, item.slotId]));
    task.selections = items.map((item) => ({ ...item, version: 1 }));
    const run = { id: id(), revision: 1, requestId: id(), createdAt: '', items };
    task.runs = [
      run,
      {
        ...run,
        id: id(),
        requestId: id(),
        items: [{ ...items[0]!, generationId: id(), status: 'failed', error: 'provider_rejected' }],
      },
    ];
    const progress = listingProgress(task);
    expect(progress.available).toHaveLength(3);
    expect(progress.finished).toBe(false);
    expect(progress.label).not.toBe('已完成');
    for (const error of [
      'unknown',
      'review',
      'storage_error',
      'result_pending_storage',
      'provider_result_unknown',
    ]) {
      expect(commerceItemNeedsReview({ ...items[0]!, status: 'failed', error })).toBe(true);
    }
  });
});
