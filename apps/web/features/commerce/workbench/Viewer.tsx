'use client';
import { ChevronLeft, ChevronRight, Download, ImagePlus, SplitSquareHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CommerceGateway, CommerceTask } from '@zimage/domain';
import { Modal } from './Shell';
import { Reference } from './Fields';
import { deadlinePassed } from './useTask';
import { numberOf } from './tools';
import { type Output, usable } from './delivery';
import s from './workbench.module.css';

export function PhotoView({
  gateway,
  item,
  className,
  priority,
}: {
  gateway: CommerceGateway;
  item: Pick<Output, 'label' | 'size'> & { image?: { generationId: string; url?: string } };
  className?: string;
  priority?: boolean;
}) {
  const image = item.image;
  const [url, set] = useState(image?.url);
  const [failed, fail] = useState(false);
  const [decoded, loaded] = useState<string>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    let local: string | undefined;
    const load = async () => {
      if (!live) return;
      fail(false);
      if (item.size) {
        local = URL.createObjectURL(item.size);
        set(local);
        return;
      }
      if (!image) {
        set(undefined);
        return;
      }
      if (image.url && !attempt) {
        set(image.url);
        return;
      }
      set(undefined);
      const value = await gateway.assetUrl?.(image.generationId, attempt > 0);
      if (live) {
        set(value?.url);
        fail(!value?.url);
      }
    };
    void Promise.resolve()
      .then(load)
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
      if (local) URL.revokeObjectURL(local);
    };
  }, [image?.url, image?.generationId, item.size, gateway, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  if (failed) return <span className={s.muted}>预览暂不可用，请刷新</span>;
  if (!url) return <span className={s.muted}>正在载入…</span>;
  return (
    <>
      {priority !== undefined && decoded !== url && <span className={s.photoLoading}>正在载入…</span>}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        fetchPriority={priority ? 'high' : undefined}
        onLoad={priority === undefined ? undefined : () => loaded(url)}
        className={className}
        alt={item.label}
        onError={() => {
          if (!attempt && image) {
            set(undefined);
            retry(1);
          } else fail(true);
        }}
      />
    </>
  );
}

export function Originals({
  gateway,
  task,
  close,
}: {
  gateway: CommerceGateway;
  task: CommerceTask;
  close: () => void;
}) {
  const sources = [
    ...task.brief.productReferenceIds.map((id) => ({ id, role: task.apparel ? '服装照片' : '商品原图' })),
    ...task.brief.styleReferenceIds.map((id) => ({
      id,
      role: task.apparel
        ? 'Logo'
        : task.scene === 'clone'
          ? '复刻参考图'
          : task.scene === 'product-main'
            ? '背景参考图'
            : '风格参考图',
    })),
  ];
  const [at, select] = useState(0);
  const source = sources[at]!;
  const next = (delta: number) => select((i) => (i + sources.length + delta) % sources.length);
  return (
    <Modal title={source.role + ' · ' + (at + 1) + ' / ' + sources.length} onClose={close} onArrow={next}>
      {deadlinePassed(task.referenceExpiresAt?.[source.id]) ? (
        <p>原图已过期，请调整方案并重新上传。</p>
      ) : (
        <Reference
          key={source.id}
          gateway={gateway}
          id={source.id}
          name={source.role}
          className={s.preview}
        />
      )}
      {sources.length > 1 && (
        <div className={s.between}>
          <button type="button" className={s.secondary} onClick={() => next(-1)}>
            <ChevronLeft size={16} />
            上一张
          </button>
          <button type="button" className={s.secondary} onClick={() => next(1)}>
            下一张
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </Modal>
  );
}
const comparisons = (task: CommerceTask, item: Output) => {
  if (!item.image) return [];
  const product = task.brief.productReferenceIds.find((id) => !deadlinePassed(task.referenceExpiresAt?.[id]));
  const style = task.scene === 'clone' ? task.brief.styleReferenceIds[item.index] : undefined;
  return [
    ...(product ? [{ id: product, label: '商品原图' }] : []),
    ...(style && !deadlinePassed(task.referenceExpiresAt?.[style])
      ? [{ id: style, label: '复刻参考图' }]
      : []),
  ];
};
export function Viewer({
  gateway,
  task,
  items,
  initial,
  close,
  download,
  reuse,
  busy,
  compare = false,
  notice,
}: {
  gateway: CommerceGateway;
  task: CommerceTask;
  items: Output[];
  initial: string;
  close: () => void;
  download: (item: Output) => void;
  reuse?: (item: Output) => void;
  busy: boolean;
  compare?: boolean;
  notice?: string;
}) {
  const images = items.filter(usable);
  const [id, set] = useState(initial);
  const [side, show] = useState(compare ? '商品原图' : '');
  const [expired, mark] = useState<string[]>([]);
  const index = Math.max(
    0,
    images.findIndex((i) => i.id === id),
  );
  const selected = images[index];
  if (!selected)
    return (
      <Modal title="预览" onClose={close}>
        <p>图片已过期，请返回查看其他作品。</p>
      </Modal>
    );
  const step = (delta: number) => set(images[(index + delta + images.length) % images.length]!.id);
  const options = comparisons(task, selected).filter((o) => !expired.includes(o.id));
  const source = side && (options.find((o) => o.label === side) ?? options[0]);
  return (
    <Modal title={numberOf(selected.index) + ' ' + selected.label} onClose={close} onArrow={step} wide>
      {!!options.length && (
        <div className={s.row}>
          <button type="button" className={!source ? s.softButton : s.link} onClick={() => show('')}>
            单张预览
          </button>
          {options.map((o) => (
            <button
              key={o.id}
              className={source && source.id === o.id ? s.softButton : s.link}
              type="button"
              onClick={() => show(o.label)}
            >
              <SplitSquareHorizontal size={16} />
              {o.label}对比
            </button>
          ))}
        </div>
      )}
      <div className={s.viewer}>
        <button
          type="button"
          className={s.icon}
          aria-label="上一张图片"
          disabled={images.length < 2}
          onClick={() => step(-1)}
        >
          <ChevronLeft size={19} />
        </button>
        {source && (
          <figure>
            <figcaption>{source.label}</figcaption>
            <Reference
              key={source.id}
              gateway={gateway}
              id={source.id}
              name={source.label}
              className={s.preview}
              onExpired={() => mark((ids) => [...ids, source.id])}
            />
          </figure>
        )}
        <figure>
          <figcaption>{selected.size ? '免费尺码信息图' : '成图'}</figcaption>
          <PhotoView key={selected.id} gateway={gateway} item={selected} className={s.preview} />
        </figure>
        <button
          type="button"
          className={s.icon}
          aria-label="下一张图片"
          disabled={images.length < 2}
          onClick={() => step(1)}
        >
          <ChevronRight size={19} />
        </button>
      </div>
      <div className={s.film}>
        {images.map((item) => (
          <button
            className={s.chooseRef}
            key={item.id}
            type="button"
            aria-pressed={item === selected}
            aria-label={'选择' + item.label}
            onClick={() => set(item.id)}
          >
            <PhotoView item={item} gateway={gateway} className={s.thumb} />
          </button>
        ))}
      </div>
      <div className={s.footer}>
        <small>
          {index + 1} / {images.length}　方向键切换 · Esc 退出
        </small>
        <div className={s.inline}>
          {reuse && selected.image && (
            <button type="button" className={s.secondary} disabled={busy} onClick={() => reuse(selected)}>
              <ImagePlus size={16} />
              用这张作参考
            </button>
          )}
          <button type="button" className={s.primary} disabled={busy} onClick={() => download(selected)}>
            <Download size={16} />
            下载这张
          </button>
        </div>
      </div>
      {notice && <p role="status">{notice}</p>}
    </Modal>
  );
}
