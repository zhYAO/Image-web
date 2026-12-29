import {
  commerceSubmitSchema,
  WorkspaceError,
  type CommerceGateway,
  type CommerceTask,
  type CreditConfirmation,
} from '@zimage/domain';
import { retouchRemainder } from './workbench/retouch-order';
import { notifyCreditsChanged } from '@/gateways/credit-events';

export interface PendingSubmission {
  key: string;
  requestId: string;
  rejected?: boolean;
}
export const submissionStorageKey = (taskId: string) => `zimage-commerce-submit:${taskId}`;
const pointer = (key: string) => `${key}:receipt`;
const storageError = () =>
  new WorkspaceError({
    code: 'NETWORK',
    retryable: false,
    message: '无法可靠保存请求编号，请允许浏览器存储并核对任务记录后再生成。',
  });

function readStored(key: string): PendingSubmission | undefined {
  const raw = sessionStorage.getItem(key);
  if (raw) {
    const record = JSON.parse(raw) as PendingSubmission;
    commerceSubmitSchema.parse({ ...JSON.parse(record.key), requestId: record.requestId });
    if (!record.rejected) return record;
  }
  // After closing the tab only a receipt remains. Never reconstruct a POST.
  const requestId = localStorage.getItem(pointer(key));
  if (requestId) return { key: '', requestId };
}

export function readPending(key: string) {
  try {
    return readStored(key);
  } catch {
    return;
  }
}
export function persistPending(key: string, request?: PendingSubmission, expected?: string) {
  try {
    if (request) {
      const shared = localStorage.getItem(pointer(key));
      if (shared && shared !== request.requestId) throw pendingError(shared);
      sessionStorage.setItem(key, JSON.stringify(request));
      localStorage.setItem(pointer(key), request.requestId);
      if (
        readStored(key)?.requestId !== request.requestId ||
        localStorage.getItem(pointer(key)) !== request.requestId
      )
        throw storageError();
    } else {
      const stored = sessionStorage.getItem(key);
      if (!expected || !stored || JSON.parse(stored).requestId === expected) sessionStorage.removeItem(key);
      if (!expected || localStorage.getItem(pointer(key)) === expected) localStorage.removeItem(pointer(key));
    }
  } catch (e) {
    if (e instanceof WorkspaceError) throw e;
    throw storageError();
  }
}

const refusals = new Set([
  'bad_request',
  'price_changed',
  'quota_exceeded',
  'insufficient_credits',
  'asset_expired',
  'unauthorized',
  'not_found',
  'moderation',
  'session_deleting',
  'conflict',
  'service_not_ready',
]);
const inFlight = new WeakMap<CommerceGateway, Map<string, Promise<CommerceTask>>>();
const pendingError = (requestId: string) =>
  new WorkspaceError({
    code: 'CONFLICT',
    apiCode: 'billing_pending',
    requestId,
    retryable: false,
    message: `结果仍在核对，请勿重复生成。请求编号 ${requestId}，可在积分明细中核对。`,
  });

function admitted(task: CommerceTask, requestId: string) {
  return (
    task.runs.some((run) => run.requestId === requestId) ||
    (task.admission?.requestId === requestId && task.admission.state === 'accepted')
  );
}
export function reconcileSubmission(task: CommerceTask) {
  const key = submissionStorageKey(task.id);
  const pending = readPending(key);
  if (!pending) return;
  if (!admitted(task, pending.requestId)) return pending;
  persistPending(key, undefined, pending.requestId);
}

/** One confirmation owns one immutable body. Recovery is read-only even if no run is visible yet. */
export function submitCommerceOnce(
  gateway: CommerceGateway,
  task: CommerceTask,
  billing?: CreditConfirmation,
  slotIds?: string[],
  previousGenerationId?: string,
) {
  let requests = inFlight.get(gateway);
  if (!requests) {
    requests = new Map();
    inFlight.set(gateway, requests);
  }
  const existing = requests.get(task.id);
  if (existing) return existing;
  const key = submissionStorageKey(task.id);
  const send = async () => {
    let pending;
    try {
      pending = readStored(key);
    } catch {
      throw storageError();
    }
    if (pending) {
      const current = admitted(task, pending.requestId)
        ? task
        : await gateway.get(task.id, pending.requestId);
      if (!admitted(current, pending.requestId)) throw pendingError(pending.requestId);
      persistPending(key, undefined, pending.requestId);
      return current;
    }
    if (task.packageOrderId) throw new Error('整套订单不可另行按张扣费，请恢复原订单。');
    if (!slotIds && task.runs.some((run) => run.revision === task.revision)) return task;
    const rest = task.retouch ? retouchRemainder(task) : task.slots.map((s) => s.id);
    const requested = slotIds ?? rest;
    if (task.retouch) {
      const predecessor = task.runs
        .filter((r) => r.revision === task.revision)
        .flatMap((r) => r.items)
        .filter((item) => item.slotId === requested[0])
        .at(-1);
      const retry =
        previousGenerationId &&
        requested.length === 1 &&
        predecessor &&
        predecessor.generationId === previousGenerationId &&
        !predecessor.needsReview &&
        (predecessor.status === 'succeeded' || (predecessor.status === 'failed' && predecessor.canRetry));
      if (
        !requested.length ||
        new Set(requested).size !== requested.length ||
        task.archived ||
        (task.retouch.stage === 'accepted' && requested.includes(task.retouch.sampleId)) ||
        task.runs.some((r) =>
          r.items.some((i) => i.needsReview || i.status === 'pending' || i.status === 'processing'),
        ) ||
        (previousGenerationId ? !retry : requested.some((slot) => !rest.includes(slot)))
      )
        throw Error('图位已购买、未决或选图已变化，请刷新后核对。');
    }
    const payload = commerceSubmitSchema.parse({
      revision: task.revision,
      slotIds: requested,
      recreate: task.retouch ? !!previousGenerationId : task.runs.length > 0,
      ...(task.retouch && {
        retouch: { stage: task.retouch.stage, ...(previousGenerationId && { previousGenerationId }) },
      }),
      source: 'direct',
      billing,
      requestId: crypto.randomUUID(),
    });
    const { requestId, ...content } = payload;
    persistPending(key, { key: JSON.stringify(content), requestId });
    try {
      const result = await gateway.submit(task.id, payload);
      if (!result.runs.some((run) => run.requestId === requestId)) throw pendingError(requestId);
      persistPending(key, undefined, requestId);
      return result;
    } catch (cause) {
      if (cause instanceof WorkspaceError) {
        if (refusals.has(cause.safe.apiCode ?? '')) persistPending(key, undefined, requestId);
        throw new WorkspaceError({ ...cause.safe, requestId });
      }
      throw cause;
    } finally {
      notifyCreditsChanged();
    }
  };
  // Web Locks cover the gap between reading and persisting a receipt in
  // another tab. Task-level admission in the database remains authoritative.
  const exclusive = task.retouch && typeof navigator !== 'undefined' && navigator.locks;
  const action = exclusive
    ? exclusive.request(key, { ifAvailable: true }, (lock) => {
        if (!lock) throw Error('另一个页面正在提交此任务，请刷新后核对。');
        return send();
      })
    : send();
  const promise = action.finally(() => requests.delete(task.id));
  requests.set(task.id, promise);
  return promise;
}
