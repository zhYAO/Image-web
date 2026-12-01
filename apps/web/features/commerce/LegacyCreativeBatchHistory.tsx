'use client';

import { useEffect, useRef, useState } from 'react';
import { creativeBatchSchema, type CommerceGateway, type CreativeBatch } from '@zimage/domain';
import { z } from 'zod';
import { HttpCommerceGateway } from '@/gateways/http-commerce-gateway';
import { sessionHref } from '@/features/workspace/workspace-route';
import { nextPollingDelay } from '@/features/workspace/bounded-polling';
import styles from './commerce.module.css';

const progressSchema = z.object({
  id: z.uuid(), createdAt: z.string(), updatedAt: z.string(), terminal: z.boolean(),
  items: z.array(z.object({ id: z.uuid(), taskId: z.uuid().nullable().optional(),
    status: z.enum(['pending', 'created', 'submitted', 'failed', 'needs_review']),
    error: z.string().nullable().optional(), total: z.number(), succeeded: z.number(),
    failed: z.number(), processing: z.number(), review: z.number() })),
});
type Progress = z.infer<typeof progressSchema>;
type HistoryItem = Progress['items'][number] & { plan: CreativeBatch['items'][number]['plan'] };
type History = { scope: string; items?: HistoryItem[]; error?: string };

export function LegacyCreativeBatchHistory({ ownerKey, sessionId, batchId, gateway }: {
  ownerKey: string; sessionId: string; batchId: string; gateway?: CommerceGateway;
}) {
  const scope = JSON.stringify([ownerKey, sessionId, batchId]);
  const [history, setHistory] = useState<History>({ scope });
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);
  const aliveRef = useRef<() => boolean>(() => false);
  const current = history.scope === scope ? history : undefined;

  useEffect(() => {
    let stopped = false, reading = false;
    let timer: number | undefined;
    let cached: CreativeBatch | undefined;
    let terminal = false;
    const alive = () => {
      if (stopped) return false;
      try { if (gateway instanceof HttpCommerceGateway) gateway.assertOwnerCurrent(); } catch { return false; }
      return true;
    };
    aliveRef.current = alive;
    setHistory({ scope });
    const refresh = async () => {
      if (!alive() || reading) return;
      reading = true;
      try {
        let batch = cached;
        if (!batch) {
          const response = await fetch(`/api/creative-batches/${encodeURIComponent(batchId)}`, { cache: 'no-store' });
          if (!response.ok) throw new Error('批量任务不存在或无权访问。');
          batch = creativeBatchSchema.parse(await response.json());
          if (!alive()) return;
          if (batch.id !== batchId || batch.sessionId !== sessionId) throw new Error('批量任务不存在或无权访问。');
          cached = batch;
        }
        const response = await fetch(`/api/creative-batches/${encodeURIComponent(batchId)}/progress`, { cache: 'no-store' });
        if (!response.ok) throw new Error('批量进度暂时无法读取。');
        const progress = progressSchema.parse(await response.json());
        if (progress.id !== batchId || progress.items.length !== batch.items.length) throw new Error('批量进度暂时无法读取。');
        const byId = new Map(progress.items.map(item => [item.id, item]));
        const items = batch.items.map(item => {
          const state = byId.get(item.id);
          if (!state) throw new Error('批量进度暂时无法读取。');
          return { ...state, plan: item.plan, taskId: state.taskId ?? item.taskId };
        });
        // The server projection matches existing runs even when the saved checkpoint lags.
        terminal = !progress.items.some(item => item.processing > 0 || item.status === 'submitted' && item.succeeded + item.failed + item.review < item.total);
        if (alive()) setHistory({ scope, items });
      } catch (cause) {
        if (alive()) setHistory(previous => ({ ...(previous.scope === scope ? previous : { scope }), error: cause instanceof Error ? cause.message : '无法读取历史批量任务。' }));
      } finally { reading = false; }
    };
    refreshRef.current = refresh;
    const schedule = () => {
      const delay = cached ? nextPollingDelay(cached.createdAt, 'commerce') : 5000;
      if (!alive() || terminal || delay === null) return;
      timer = window.setTimeout(async () => {
        if (document.visibilityState !== 'hidden') await refresh();
        schedule();
      }, delay);
    };
    void refresh().then(schedule);
    return () => { stopped = true; if (timer !== undefined) window.clearTimeout(timer); };
  }, [batchId, sessionId, scope, gateway]);

  const download = async () => {
    if (!current?.items) return;
    const alive = aliveRef.current;
    if (!alive()) return;
    const saveBlob = (blob: Blob, filename: string) => {
      if (!alive()) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };
    try {
      const response = await fetch(`/api/creative-batches/${encodeURIComponent(batchId)}/download`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: 'jpg' }) });
      if (!response.ok) throw new Error('历史批量下载失败。');
      const blob = await response.blob();
      saveBlob(blob, `commerce-batch-${batchId}.zip`);
    } catch {
      if (alive()) setHistory(previous => ({ ...previous, error: '历史批量下载失败，请稍后重试。' }));
    }
  };
  const items = current?.items;
  return <section className={styles.batchWorkbench} aria-label="历史批量任务"><h2>历史批量任务</h2>
    <p>批量发起已停用。未确认提交的项目已暂停；已提交生成仍由原有队列处理，图片与积分记录保留。</p>
    {current?.error && <p role="alert">{current.error}</p>}
    {!items ? !current?.error && <p role="status">正在读取历史批量任务…</p> : <>
      <p role="status">已提交 {items.filter(item => item.status === 'submitted').length}/{items.length} 个商品任务；失败 {items.filter(item => item.status === 'failed').length} 个；待核对 {items.reduce((total, item) => total + (item.status === 'needs_review' ? 1 : 0) + item.review, 0)} 个。</p>
      <ol>{items.map((item, index) => <li key={item.id}><strong>{index + 1}. {item.plan.brief.name}</strong> · {item.status === 'submitted' ? `图片 ${item.succeeded}/${item.total} 完成${item.failed ? `，失败 ${item.failed} 张` : ''}${item.processing ? `，处理中 ${item.processing} 张` : ''}${item.review ? `，${item.review} 待核对` : ''}` : item.status === 'needs_review' ? '提交状态待核对，请查看历史任务。' : item.status === 'failed' ? '提交失败' : item.status === 'created' ? '提交尚未确认，批量发起已停用，项目已暂停；以历史任务记录为准。' : '尚未提交，批量发起已停用，项目已暂停。'}
        {item.error && <span role="alert"> · {item.error}</span>}
        {item.taskId && <a href={sessionHref(sessionId, item.taskId, 'results')}>查看历史任务</a>}
      </li>)}</ol>
      <button disabled={!items.some(item => item.succeeded > 0)} onClick={() => void download()}>下载已完成商品 ZIP</button>
    </>}
    <button type="button" onClick={() => void refreshRef.current()}>手动刷新进度</button>
  </section>;
}
