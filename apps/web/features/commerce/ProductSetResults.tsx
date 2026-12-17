'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronDown, CircleHelp, Download, Ellipsis, FileArchive, History, ImageOff, Images, LoaderCircle, Maximize2, Pencil, RefreshCw, SlidersHorizontal, Timer } from 'lucide-react';
import { COMMERCE_SCENES, PRODUCT_SET_SHOTS, type CommerceGateway, type CommerceScene, type CommerceTask, type UploadReference } from '@zimage/domain';
import { ContentDialog } from '@/features/controls/NativeControls';
import { ImageGallery } from '@/features/controls/PreviewImage';
import { SetImage } from './SetImage';
import { CommercePictureDialog } from './CommercePictureDialog';
import { ReferenceThumbnail } from './ReferenceThumbnail';
import { claimDelivery, deliveryFor, listingProgress } from './product-set-delivery';
import { downloadCommerceFile } from './commerce-ui';
import styles from './product-set.module.css';

export default function ProductSetResults({ owner, task, gateway, onPlan, onManage, refresh, references, onContinueProduct, onReuse }: {
  owner: string; task: CommerceTask; gateway: CommerceGateway; onPlan: () => void; onManage: () => void;
  refresh: () => Promise<void>; references: UploadReference[];
  onContinueProduct?: (scene: CommerceScene) => void;
  onReuse?: (file: File) => void;
}) {
  const [format, setFormat] = useState(() => deliveryFor(owner, task)?.format ?? 'jpg');
  const [reusePreviews] = useState(() => deliveryFor(owner, task)?.automatic === true);
  const [preview, setPreview] = useState<string>();
  // The tiles own their temporary URLs. Share them with the viewer only
  // while mounted, without signing or downloading each image again.
  const [sources, setSources] = useState<Record<string, string | undefined>>({});
  const rememberSource = useCallback((id: string, url?: string) => {
    setSources(previous => previous[id] === url ? previous : { ...previous, [id]: url });
  }, []);
  const [dialog, setDialog] = useState<'reference' | 'help' | 'actions'>();
  const closeDialog = () => setDialog(undefined);
  const [status, setStatus] = useState<'idle' | 'zip' | 'single' | 'downloaded' | 'failed'>('idle');
  const [problem, setProblem] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const lock = useRef(false);
  const { rows, available, pending, review, finished, label } = listingProgress(task);
  const first = task.slots[0]!;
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
    : pending ? (auto ? `${total} 张全部生成后将自动下载 ZIP，请保持此页打开。` : '完成后可整套下载，已完成的图片可单独下载。')
    : finished ? '整套已就绪，点击任意图片可放大查看。' : '可下载已完成的图片，或进入任务管理查看原因。');
  const original = <button type="button" className={styles.link} onClick={() => setDialog('reference')}>
    <Maximize2 size={16} />查看原图
  </button>;
  return <section className={`${styles.set} ${styles.results}`} aria-label="套图结果">
    <div className={styles.planHead}>
      <div>
        <div className={styles.title} role="status"><h2>{headline}</h2>
          <span className={styles.tag} data-finished={finished}>
            {finished ? <CheckCircle2 size={14} /> : pending && <LoaderCircle size={14} className={styles.spinner} />}
            {available.length} / {total} 张已完成
          </span></div>
        <p>{task.brief.name} · 方案 v{task.revision} · {first.aspectRatio} · {first.resolution}</p>
      </div>
      <div className={styles.commands}>
        <button type="button" className={styles.iconBtn} aria-label="更多套图操作" title="更多套图操作"
          aria-haspopup="dialog" onClick={() => setDialog('actions')}><Ellipsis size={19} /></button>
        {pending || review
          ? <Link className={styles.secondary} href="/workspace?view=tasks"><History size={16} />查看任务记录</Link>
          : <>{original}<button type="button" className={styles.secondary} onClick={onPlan}><Pencil size={15} />调整方案</button></>}
      </div>
    </div>
    <div className={styles.output} data-count={total}>
      {rows.map(({ slot, image, latest, review: checking }, index) =>
        <figure key={slot.id} className={styles.resultCard}>
          <div className={styles.resultMedia}>
            {image ? <SetImage onPreview={() => setPreview(image.generationId)} key={image.generationId} gateway={gateway} generationId={image.generationId}
              delivery={reusePreviews ? { taskId: task.id, revision: task.revision, slotId: slot.id } : undefined}
              src={image.url} onSource={rememberSource} alt={`${task.brief.name} · ${slot.role}`} /> :
              <div className={styles.placeholder}>
                {checking ? <Timer size={24} /> : !latest?.expired && (latest?.status === 'processing' || latest?.status === 'pending')
                  ? <LoaderCircle size={22} className={styles.spinner} /> : <ImageOff size={24} />}
                {total === 3 && !checking && !latest?.expired && latest?.status === 'processing'
                  ? <><strong>正在生成第 0{index + 1} 张</strong>{slot.role}</>
                  : <><strong>0{index + 1}　{slot.role}</strong>
                    {checking ? '等待核对' : latest?.expired ? '已过期' : latest?.status === 'failed' ? '生成未完成'
                      : latest?.status === 'processing' ? '图片生成中…' : latest?.status === 'pending' ? '排队中' : '暂无选图'}</>}
              </div>}
            {image && <span className={styles.chip}>0{index + 1} {slot.role}</span>}
            {image && <button type="button" className={styles.iconBtn} aria-label={`下载第 ${index + 1} 张 · ${slot.role}`}
              disabled={busy} onClick={() => void download([slot.id], 'single', format)}><Download size={17} /></button>}
          </div>
          {total === 3 && <figcaption>
            <h3>{slot.role}</h3>
            <p title={slot.instruction}>{slot.instruction.trim() || PRODUCT_SET_SHOTS[index]?.caption}</p>
            {image && <button type="button" className={styles.link} aria-label={`查看第 ${index + 1} 张大图`}
              onClick={() => setPreview(image.generationId)}><Maximize2 size={15} />查看大图</button>}
          </figcaption>}
        </figure>)}
    </div>
    {preview && <CommercePictureDialog
      pictures={rows.flatMap(({ image, slot }) => image ? [{
        task, slot, image: { ...image, url: sources[image.generationId] ?? image.url },
      }] : [])}
      gateway={gateway} currentId={preview} onSelect={setPreview} onClose={() => setPreview(undefined)}
      references={finished ? references : undefined} format={format} onReuse={onReuse} />}
    <div className={styles.delivery} data-complete={finished} data-failed={!!problem}>
      <div className={styles.deliveryNote} role={problem ? 'alert' : 'status'}>
        {finished && !problem && !busy ? <CheckCircle2 size={21} /> : <FileArchive size={21} />}
        <div><strong>{message}</strong>
          {pending ? <progress value={available.length} max={total} aria-label="生成进度" /> :
            <p>{available.length} 张可下载 · {format.toUpperCase()} · ZIP</p>}</div>
      </div>
      {available.length > 0 && <div className={styles.commands}>
        <button type="button" className={styles.link} onClick={() => setDialog('help')}><CircleHelp size={16} />下载帮助</button>
        <label className={styles.selectWrap}>{format.toUpperCase()}<ChevronDown size={15} />
          <select disabled={busy || (pending && auto)} aria-label="下载图片格式" value={format} onChange={event => {
            setFormat(event.target.value === 'png' ? 'png' : 'jpg'); setStatus('idle'); setProblem('');
          }}><option value="jpg">JPG</option><option value="png">PNG</option></select></label>
        <button type="button" className={styles.primary} disabled={busy} onClick={() => void download(available, 'zip', format)}>
          <Download size={17} />{status === 'zip' ? '打包中…' : !finished ? `下载已完成 ${available.length} 张` : status === 'downloaded' ? '重新下载 ZIP' : '整套下载 ZIP'}
        </button>
      </div>}
    </div>
    <ContentDialog open={dialog === 'actions'} title="套图操作" width={420} onClose={closeDialog} footer={null}>
      <div className={`${styles.set} ${styles.resultActions}`}>
        {!busy && !pending && onContinueProduct && <fieldset>
          <legend>用原图继续</legend>
          {COMMERCE_SCENES.filter(scene => scene.id !== 'apparel-catalog').map(scene =>
            <button key={scene.id} type="button" onClick={() => { closeDialog(); onContinueProduct(scene.id); }}>
              {scene.name}
            </button>)}
        </fieldset>}
        {(pending || review) && <>{original}<button disabled={refreshing} type="button" className={styles.link} onClick={() => {
          setRefreshing(true); void refresh().catch(() => undefined).finally(() => setRefreshing(false));
        }}><RefreshCw size={15} />刷新进度</button></>}
        <button className={styles.link} type="button" onClick={() => { closeDialog(); onManage(); }}><SlidersHorizontal size={16} />管理任务与单张重做</button>
        <Link className={styles.link} href="/workspace?view=tasks" onClick={closeDialog}><History size={16} />任务记录</Link>
        <Link className={styles.link} href="/assets" onClick={closeDialog}><Images size={16} />查看资产库</Link>
      </div>
    </ContentDialog>
    <ContentDialog open={dialog === 'help'} title="下载帮助" onClose={closeDialog}
      hideCancel onConfirm={closeDialog} confirmLabel="知道了">
      <p>打开浏览器的下载记录，查找 ZIP 文件。如果下载没有开始，请允许本站下载后重试。</p>
      <p>可从任务记录或资产库重新下载仍在有效期内的图片。重新下载不会再次生成或扣费。</p>
    </ContentDialog>
    <ContentDialog open={dialog === 'reference'} title="商品原图" onClose={closeDialog} footer={null}>
      <ImageGallery><div className={styles.originals}>{task.brief.productReferenceIds.map(id =>
        <ReferenceThumbnail key={id} gateway={gateway} className={styles.thumb}
          reference={references.find(item => item.id === id) ?? { id, status: 'ready', name: task.brief.name, size: 0, mimeType: 'image/webp' }} />)}</div></ImageGallery>
    </ContentDialog>
  </section>;
}
