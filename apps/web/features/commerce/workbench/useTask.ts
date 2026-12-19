'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CommerceGateway, CommerceTask } from '@zimage/domain';
import { notifyCreditsChanged } from '@/gateways/credit-events';
import { listingProgress } from '../product-set-delivery';
import { readPending, reconcileSubmission, submissionStorageKey } from '../commerce-submission';
import { retireSubmittedDraft } from './storage';
import { messageOf } from './uploads';

export const deadlinePassed = (date?: string) => !!date && Date.parse(date) <= Date.now();
export function nearestExpiry(values: (string | undefined)[]) {
  const times = values.flatMap((v) => (v && Date.parse(v) > Date.now() ? [Date.parse(v)] : []));
  return times.length ? Math.min(...times) : undefined;
}
export function currentAssets(task: CommerceTask) {
  return task.runs.flatMap((run) => run.items.filter((item) => item.status === 'succeeded' && !item.expired));
}
export function taskActions(task: CommerceTask) {
  const progress = listingProgress(task);
  const receipt = readPending(submissionStorageKey(task.id));
  const locked = !!receipt || progress.review || !!task.packageOrderId || task.archived;
  const cancelling =
    !locked &&
    progress.pending &&
    task.runs
      .slice()
      .reverse()
      .find((r) => r.revision === task.revision && r.items.some((i) => i.status === 'pending'));
  return {
    ...progress,
    receipt,
    canAdjust: !locked && !progress.pending,
    canArchive: !locked && !progress.pending,
    cancelling,
    canReuse: !receipt && !progress.review && !progress.pending,
  };
}

export function useTask(
  gateway: CommerceGateway,
  sessionId: string,
  taskId: string,
  owner: string,
  onSettled?: (id: string) => void,
) {
  const [task, set] = useState<CommerceTask>();
  const [error, fail] = useState('');
  const [refreshing, mark] = useState(false);
  const live = useRef(false),
    version = useRef(0),
    active = useRef(false);
  const started = useRef<number>(0);
  const accept = useCallback(
    (next: CommerceTask) => {
      if (!live.current) return;
      if (next.id !== taskId || next.sessionId !== sessionId)
        throw Error('任务与当前会话不匹配，请从任务记录重新打开。');
      reconcileSubmission(next);
      retireSubmittedDraft(owner, next);
      version.current++;
      set(next);
      fail('');
    },
    [sessionId, taskId, owner],
  );
  const refresh = useCallback(async () => {
    if (active.current || !live.current) return;
    active.current = true;
    mark(true);
    const current = ++version.current;
    try {
      const receipt = readPending(submissionStorageKey(taskId));
      const value = await gateway.get(taskId, receipt?.requestId);
      if (live.current && current === version.current) accept(value);
    } catch (e) {
      if (live.current && current === version.current)
        fail(messageOf(e, '任务状态暂时无法读取，请刷新原任务。'));
    } finally {
      active.current = false;
      if (live.current) mark(false);
    }
  }, [taskId, gateway, accept]);
  useEffect(() => {
    live.current = true;
    started.current = Date.now();
    const invalidate = () => {
      version.current += 1;
    };
    const timer = setTimeout(() => void refresh(), 0);
    const visible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('online', visible);
    return () => {
      live.current = false;
      invalidate();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('online', visible);
    };
  }, [refresh]);
  const prior = useRef(false);
  useEffect(() => {
    if (!task || refreshing) return;
    const { receipt, pending, review } = taskActions(task);
    const watching = pending || review || !!receipt;
    if (prior.current && !watching) {
      notifyCreditsChanged();
      onSettled?.(sessionId);
    }
    prior.current = watching;
    let delay = watching && Date.now() - started.current < 3600000 ? (pending ? 4000 : 15000) : Infinity;
    const expiration = nearestExpiry([
      ...currentAssets(task).map((a) => a.assetExpiresAt),
      ...Object.values(task.referenceExpiresAt ?? {}),
    ]);
    if (expiration) delay = Math.min(delay, Math.max(100, expiration - Date.now() + 60));
    if (!Number.isFinite(delay)) return;
    const timer = setTimeout(
      () => {
        if (document.visibilityState === 'visible') void refresh();
      },
      Math.min(delay, 2147483647),
    );
    return () => clearTimeout(timer);
  }, [task, refresh, refreshing, onSettled, sessionId]);
  return { task, accept, refresh, error, refreshing };
}
