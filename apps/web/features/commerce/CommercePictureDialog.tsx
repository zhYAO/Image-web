'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ChevronLeft, ChevronRight, CircleX, Columns2, Download, ImageIcon, ImagePlus, Sparkles } from 'lucide-react';
import type { CommerceGateway, CommerceSlot, CommerceTask, UploadReference } from '@zimage/domain';
import { useDialogLifecycle } from '@/features/controls/NativeControls';
import { ReferenceThumbnail } from './ReferenceThumbnail';
import { SetImage } from './SetImage';
import { downloadCommerceFile } from './commerce-ui';
import { readReferenceFile } from './product-set-delivery';
import s from './commerce-picture.module.css';

type Picture = {
  task: CommerceTask;
  slot: CommerceSlot;
  image: { generationId: string; url?: string };
};
type Props = {
  gateway: CommerceGateway;
  pictures: Picture[];
  currentId: string;
  references?: UploadReference[];
  format?: 'jpg' | 'png';
  onSelect: (generationId: string) => void;
  onClose: () => void;
  onReuse?: (file: File) => void;
};

/** Use the ordered, compatible selections from the current task, including late results. */
export function CommercePictureDialog(props: Props) {
  const index = props.pictures.findIndex(row => row.image.generationId === props.currentId);
  const row = props.pictures[index];
  if (!row) return null;
  return createPortal(<Viewer {...props} index={index} current={row} />, document.body);
}

function Viewer({ gateway, pictures, current, index, references, format, onSelect, onClose, onReuse }: Props & {
  index: number;
  current: Picture;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const scope = useRef<object | null>(null);
  const [compare, setCompare] = useState(false);
  const [source, setSource] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState<'download' | 'reuse'>();
  const { task, slot, image } = current;
  const name = task.brief.name;
  const title = task.slots.length === 1 ? name : slot.role;
  const full = references !== undefined;
  const sourceIds = task.brief.productReferenceIds;
  const originalId = sourceIds[source] ?? sourceIds[0];
  const original = originalId && (references?.find(ref => ref.id === originalId) ?? {
    id: originalId, name: name + ' · 商品原图', status: 'ready' as const, size: 0, mimeType: 'image/webp',
  });
  const comparing = full && compare && !!original;
  const spec = slot.aspectRatio + ' · ' + slot.resolution;
  useDialogLifecycle(dialog);
  useLayoutEffect(() => {
    scope.current = {};
    return () => { scope.current = null; };
  }, [gateway, task.id, task.revision, image.generationId]);

  function select(position: number) {
    const next = pictures[position];
    if (busy || !next) return;
    setMessage('');
    onSelect(next.image.generationId);
  }
  async function run(action: 'download' | 'reuse') {
    const active = scope.current;
    if (!active || busy) return;
    setMessage('');
    setBusy(action);
    try {
      if (action === 'download') {
        await downloadCommerceFile(gateway, task, [slot.id], 'single', full ? format ?? 'jpg' : 'png');
        if (active === scope.current) setMessage('已发起下载');
      } else {
        const file = await readReferenceFile(gateway, task, slot, image.generationId);
        if (active !== scope.current || !onReuse) return;
        onReuse(file);
        onClose();
      }
    } catch (error) {
      if (active === scope.current) setMessage(error instanceof Error ? error.message : '操作失败，请稍后重试。');
    } finally {
      if (active === scope.current) setBusy(undefined);
    }
  }
  const controls = <div className={s.controls}>
    {onReuse && gateway.previewForDelivery && <button type="button" onClick={() => void run('reuse')} disabled={!!busy}>
      <ImagePlus size={17} />{busy === 'reuse' ? '读取中…' : '用作参考'}
    </button>}
    <button type="button" className={s.primary} onClick={() => void run('download')} disabled={!!busy}>
      <Download size={17} />{busy === 'download' ? '下载中…' : full ? '下载这张' : '下载原图'}
    </button>
  </div>;
  const picture = <SetImage key={image.generationId} gateway={gateway} src={image.url}
    generationId={image.generationId} alt={title} previewEnabled={false} />;

  return <dialog ref={dialog} className={full ? s.full : s.single} aria-label={full ? name + ' · ' + slot.role : title}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      select(index + (event.key === 'ArrowLeft' ? -1 : 1));
    }}>
    {full ? <header>
      <div className={s.back}><button type="button" onClick={onClose}><ArrowLeft size={17} />返回套图</button>
        <span title={name}>{name}</span></div>
      <div className={s.tabs}>
        <button type="button" aria-pressed={!comparing} onClick={() => setCompare(false)}><ImageIcon size={16} />单张预览</button>
        <button type="button" disabled={!original} aria-pressed={comparing} onClick={() => setCompare(true)}><Columns2 size={16} />原图对比</button>
      </div>
      {controls}
    </header> : <header><h2>{title}</h2><button type="button" aria-label="关闭图片" onClick={onClose}><CircleX size={19} /></button></header>}
    <div className={s.stage} data-compare={comparing}>
      {pictures.length > 1 && <>
        <button type="button" aria-label="上一张图片" disabled={!!busy || index === 0}
          className={s.prev} onClick={() => select(index - 1)}><ChevronLeft /></button>
        <button type="button" aria-label="下一张图片" disabled={!!busy || index === pictures.length - 1}
          className={s.next} onClick={() => select(index + 1)}><ChevronRight /></button>
      </>}
      {comparing && original && <div className={s.picture}>
        <button type="button" aria-label="退出原图对比" onClick={() => setCompare(false)}>
          <ReferenceThumbnail key={original.id} gateway={gateway} previewEnabled={false} reference={original} />
        </button>
        {sourceIds.length > 1 ? <button type="button" className={s.badge} aria-label="切换商品原图"
          onClick={() => setSource((source + 1) % sourceIds.length)}>
          <ImageIcon size={15} />商品原图 {source + 1} / {sourceIds.length}<ChevronRight size={15} />
        </button> : <span className={s.badge}><ImageIcon size={15} />商品原图</span>}
      </div>}
      <div className={s.picture}>
        {comparing ? <><button type="button" aria-label="返回单张预览" onClick={() => setCompare(false)}>{picture}</button>
          <span className={s.badge}><Sparkles size={15} />成图 / {title}</span></> : picture}
      </div>
    </div>
    <footer>
      {full ? <>
        <div className={s.caption} aria-live="polite">
          <span>{index + 1} / {pictures.length}</span><strong>{title}</strong>
          {slot.instruction && <span title={slot.instruction}>{slot.instruction}</span>}
          <span>{spec}</span>
        </div>
        <div className={s.strip}>
          {pictures.map((item, i) => <button type="button" key={item.image.generationId} aria-label={'查看第 ' + (i + 1) + ' 张 · ' + item.slot.role}
            aria-pressed={index === i} disabled={!!busy} onClick={() => select(i)}>
            <SetImage gateway={gateway} src={item.image.url} generationId={item.image.generationId} alt={item.slot.role} previewEnabled={false} />
          </button>)}
        </div>
        <small>← → 方向键切图　{comparing && '·　点击图片返回单张　'}·　Esc 返回套图</small>
      </> : <><span>{spec}</span>{controls}</>}
    </footer>
    {message && <p className={s.feedback} role="status">{message}</p>}
  </dialog>;
}
