'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Download, FileArchive, ImageOff, Images, LoaderCircle, Pencil, RefreshCw, Timer } from 'lucide-react';
import { IMAGE_PROVIDER_CAPABILITIES, type CommerceGateway, type CommerceTask, type UploadReference } from '@zimage/domain';
import { ContentDialog } from '@/features/controls/NativeControls';
import { ImageGallery, PreviewImage } from '@/features/controls/PreviewImage';
import { ReferenceThumbnail } from './ReferenceThumbnail';
import { claimDelivery, deliveryFor, listingProgress } from './product-set-delivery';
import { downloadCommerceFile } from './commerce-ui';
import styles from './product-set.module.css';

export function SetImage({ gateway, generationId, src, alt, order, delivery }: {
  gateway: CommerceGateway; generationId: string; src?: string; alt: string; order?: number;
  delivery?: { taskId: string; revision: number; slotId: string };
}) {
  const { taskId, revision, slotId } = delivery ?? {};
  const useDelivery = !!(taskId && revision && slotId && gateway.previewForDelivery);
  const [signed, setSigned] = useState(useDelivery ? undefined : src);
  const [retry, setRetry] = useState(0);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!useDelivery && src && !retry) return;
    let active = true;
    let temporary: string | undefined;
    async function load() {
      if (!active) return;
      if (!retry && taskId && revision && slotId && gateway.previewForDelivery) {
        try {
          const blob = await gateway.previewForDelivery(taskId, revision, slotId, generationId);
          if (!active) return;
          temporary = URL.createObjectURL(blob);
          setSigned(temporary);
          return;
        } catch {
          // A previous server version may not support preview downloads.
          if (!active) return;
        }
      }
      if (src && !retry) { setSigned(src); return; }
      const result = await gateway.assetUrl?.(generationId, retry > 0);
      if (!active) return;
      setSigned(result?.url);
      setExpired(!result?.url);
    }
    void Promise.resolve().then(load).catch(() => { if (active) setExpired(true); });
    return () => {
      active = false;
      if (temporary) URL.revokeObjectURL(temporary);
    };
  }, [gateway, generationId, retry, src, useDelivery, taskId, revision, slotId]);
  if (expired) return <span className={styles.placeholder}><ImageOff size={26} />预览暂不可用</span>;
  if (!signed) return <span className={styles.placeholder}>正在载入图片…</span>;
  return <PreviewImage previewOrder={order} className={styles.photo} rootClassName={styles.resultImage} alt={alt} src={signed}
    onError={() => { if (retry || !gateway.assetUrl) setExpired(true); else setRetry(1); }} />;
}

export default function ProductSetResults({ owner, task, gateway, onPlan, onManage, refresh, references, reuseAction }: {
  owner: string; task: CommerceTask; gateway: CommerceGateway; onPlan: () => void; onManage: () => void;
  refresh: () => Promise<void>; references: UploadReference[];
  reuseAction?: ReactNode;
}) {
  const [format, setFormat] = useState(() => deliveryFor(owner, task)?.format ?? 'jpg');
  const [reusePreviews] = useState(() => deliveryFor(owner, task)?.automatic === true);
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [status, setStatus] = useState<'idle' | 'zip' | 'single' | 'downloaded' | 'failed'>('idle');
  const [problem, setProblem] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const lock = useRef(false);
  const { rows, available, pending, review, finished, label } = listingProgress(task);
  const first = task.slots[0]!;
  const model = IMAGE_PROVIDER_CAPABILITIES.flatMap(group => group.models).find(item => item.id === first.model);
  const auto = deliveryFor(owner, task)?.automatic;
  const total = task.slots.length;
  const busy = status === 'single' || status === 'zip';
  const download = useCallback(async (ids: string[], mode: 'zip' | 'single', type: 'jpg' | 'png') => {
    if (lock.current || !ids.length) return;
    lock.current = true;
    setProblem('');
    setStatus(mode);
    try {
      await downloadCommerceFile(gateway, task, ids, mode, type);
      setStatus(mode === 'zip' ? 'downloaded' : 'idle');
    } catch (error) {
      setProblem(error instanceof Error ? error.message : '下载失败，请重新下载。');
      setStatus('failed');
    } finally { lock.current = false; }
  }, [gateway, task]);

  useEffect(() => {
    if (!finished || busy) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const intent = claimDelivery(owner, task);
      if (intent) void download(task.slots.map(slot => slot.id), 'zip', intent.format);
    });
    return () => { cancelled = true; };
  }, [owner, task, finished, busy, download]);

  const headline = finished ? '套图已完成' : pending ? '正在生成套图' : review ? '生成结果待核对' : label;
  const message = status === 'zip' ? '正在打包 ZIP…'
    : status === 'downloaded' ? '已发起 ZIP 下载，请在浏览器下载列表中查看。'
    : problem || (review ? '部分结果仍在核对中，请勿重复生成。'
    : pending ? (auto ? '全部完成后会自动下载 ZIP，请保持此页打开。' : '完成后可整套下载，已完成的图片可单独下载。')
    : finished ? '整套已就绪，点击任意图片可放大查看。' : '可下载已完成的图片，或进入任务管理查看原因。');
  return <section className={`${styles.set} ${styles.results}`} aria-label="套图结果">
    <div className={styles.planHead}>
      <div>
        <div className={styles.title} role="status"><h2>{headline}</h2>
          <span className={styles.tag}>{available.length} / {total} 张已完成</span></div>
        <p>{task.brief.name} · 方案 v{task.revision} · {model?.label ?? first.model} · {first.aspectRatio} · {first.resolution}</p>
      </div>
      <div className={styles.commands}>
        <button className={styles.link} onClick={() => setReferenceOpen(true)}><Images size={16} />查看原图</button>
        {pending || review ? <button disabled={refreshing} className={styles.secondary} onClick={() => {
          setRefreshing(true); void refresh().catch(() => undefined).finally(() => setRefreshing(false));
        }}><RefreshCw size={15} />刷新进度</button> :
          <button className={styles.secondary} onClick={onPlan}><Pencil size={15} />调整方案</button>}
        <Link className={styles.link} href="/workspace?view=tasks">任务记录</Link>
      </div>
    </div>
    <ImageGallery>
      <div className={styles.output} data-count={total}>
        {rows.map(({ slot, image, latest, review: checking }, index) =>
          <figure key={slot.id} className={styles.resultCard}>
            {image ? <SetImage order={index} key={image.generationId} gateway={gateway} generationId={image.generationId}
              delivery={reusePreviews ? { taskId: task.id, revision: task.revision, slotId: slot.id } : undefined}
              src={image.url} alt={`${task.brief.name} · ${slot.role}`} /> :
              <div className={styles.placeholder}>{checking ? <Timer size={24} /> :
                latest?.status === 'failed' || latest?.expired ? <ImageOff size={26} /> :
                  <LoaderCircle size={26} className={styles.spinner} />}
                {checking ? '等待核对' : latest?.expired ? '已过期' : latest?.status === 'failed' ? '生成未完成'
                  : latest?.status === 'processing' ? '生成中…' : latest?.status === 'pending' ? '排队中' : '暂无选图'}
              </div>}
            <figcaption className={styles.chip}>0{index + 1} {slot.role}</figcaption>
            {image && <button type="button" className={styles.iconBtn} aria-label={`下载第 ${index + 1} 张 · ${slot.role}`}
              disabled={busy} onClick={() => void download([slot.id], 'single', format)}><Download size={17} /></button>}
          </figure>)}
      </div>
    </ImageGallery>
    <div className={styles.delivery} data-complete={finished} data-failed={!!problem}>
      <div className={styles.deliveryNote} role={problem ? 'alert' : 'status'}>
        {finished && !problem ? <Check size={21} /> : <FileArchive size={21} />}
        <div><strong>{message}</strong>
          {pending ? <progress value={available.length} max={total} aria-label="生成进度" /> :
            <p>{available.length} 张可下载 · {format.toUpperCase()} · ZIP</p>}</div>
      </div>
      {available.length > 0 && <div className={styles.commands}>
        <label className={styles.selectWrap}>{format.toUpperCase()}<ChevronDown size={15} />
          <select disabled={busy || (pending && auto)} aria-label="下载图片格式" value={format} onChange={event => {
            setFormat(event.target.value === 'png' ? 'png' : 'jpg'); setStatus('idle'); setProblem('');
          }}><option value="jpg">JPG</option><option value="png">PNG</option></select></label>
        <button type="button" className={styles.primary} disabled={busy} onClick={() => void download(available, 'zip', format)}>
          <Download size={17} />{status === 'zip' ? '打包中…' : !finished ? `下载已完成 ${available.length} 张` : status === 'downloaded' ? '重新下载 ZIP' : '整套下载 ZIP'}
        </button>
      </div>}
    </div>
    <div className={styles.commands}>{!busy && !pending && reuseAction}<button className={styles.link} type="button" onClick={onManage}>管理任务与单张重做</button>
      <Link className={styles.link} href="/assets">查看资产库</Link></div>
    <ContentDialog open={referenceOpen} title="商品原图" onClose={() => setReferenceOpen(false)} footer={null}>
      <ImageGallery><div className={styles.originals}>{task.brief.productReferenceIds.map(id =>
        <ReferenceThumbnail key={id} gateway={gateway} className={styles.thumb}
          reference={references.find(item => item.id === id) ?? { id, status: 'ready', name: task.brief.name, size: 0, mimeType: 'image/webp' }} />)}</div></ImageGallery>
    </ContentDialog>
  </section>;
}
