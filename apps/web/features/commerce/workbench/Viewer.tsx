'use client';
import { ChevronLeft, ChevronRight, Download, ImagePlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  garmentSlotFrame,
  garmentDefaultFrame,
  garmentFocusLabel,
  garmentExtractKey,
  garmentViews,
  type CommerceFrame,
  type CommerceGateway,
  type CommerceTask,
} from '@zimage/domain';
import { GarmentDetailPreview } from './GarmentDetailPreview';
import { Modal } from './Shell';
import { Choices, Reference } from './Fields';
import { deadlinePassed } from './useTask';
import { numberOf } from './tools';
import { type Output, usable } from './delivery';
import s from './workbench.module.css';

export function PhotoView({
  gateway,
  item,
  className,
  priority,
  raw,
}: {
  gateway: CommerceGateway;
  raw?: boolean;
  item: Pick<Output, 'label' | 'size' | 'proof'> & { image?: { generationId: string; url?: string } };
  className?: string;
  priority?: boolean;
}) {
  const proof = raw ? undefined : item.proof;
  const image = proof ? undefined : item.image;
  const blob = proof?.blob ?? item.size;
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
      if (blob) {
        local = URL.createObjectURL(blob);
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
  }, [image?.url, image?.generationId, blob, gateway, attempt]); // eslint-disable-line react-hooks/exhaustive-deps
  const message =
    proof?.error ?? (failed ? '预览暂不可用，请刷新' : !url ? (proof ? '成品载入中…' : '正在载入…') : '');
  if (message || !url)
    return (
      <span className={[s.muted, className && s.placeholder, className].filter(Boolean).join(' ')}>
        <span className={s.srOnly}>{item.label}，</span>
        {message}
      </span>
    );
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
export const comparisons = (task: CommerceTask, item: Output) => {
  if (!item.image) return [];
  const ids = item.slot?.referenceIds ?? [];
  const { productReferenceIds: products, styleReferenceIds: styles } = task.brief;
  const inputs = task.apparel?.presentation?.inputs;
  const anchor = garmentSlotFrame(task.apparel, item.slot, task.brief.description)?.index;
  const first = anchor === undefined ? undefined : inputs?.[anchor]?.id;
  const ordered = first && ids.includes(first) ? [first, ...ids.filter((id) => id !== first)] : ids;
  return ordered.flatMap((id) => {
    if (deadlinePassed(task.referenceExpiresAt?.[id])) return [];
    const product = products.indexOf(id),
      style = styles.indexOf(id);
    const photo = inputs?.[product];
    if (photo) return [{ id, label: `图 ${product + 1} · ${garmentViews[photo.view]}` }];
    if (product >= 0) return [{ id, label: product === 0 ? '商品原图' : '补充原图 ' + (product + 1) }];
    if (
      style < 0 ||
      (inputs && !ordered.some((k) => products.includes(k) && !deadlinePassed(task.referenceExpiresAt?.[k])))
    )
      return [];
    const label = task.apparel
      ? 'Logo'
      : task.scene === 'clone'
        ? '复刻参考图'
        : task.scene === 'product-main'
          ? '背景参考图'
          : '风格参考图' + (styles.length > 1 ? ' ' + (style + 1) : '');
    return [{ id, label }];
  });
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
  onFrame,
  retryProof,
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
  onFrame?: (item: Output, frame: CommerceFrame) => void;
  retryProof?: (item: Output) => void;
  notice?: string;
}) {
  const images = items.filter(usable);
  const [id, set] = useState(initial);
  const [raw, toggleRaw] = useState(false);
  const [side, show] = useState(compare ? '商品原图' : '');
  const [expired, mark] = useState<string[]>([]);
  const [referenceSize, scale] = useState<{ id: string; width: number; height: number }>();
  const index = Math.max(
    0,
    images.findIndex((i) => i.id === id),
  );
  const selected = images[index];
  const activeThumb = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const thumb = activeThumb.current;
    const strip = thumb?.parentElement;
    if (!strip || !thumb) return;
    const left = thumb.offsetLeft;
    const right = left + thumb.offsetWidth;
    if (left < strip.scrollLeft) strip.scrollLeft = left;
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth;
  }, [selected?.id, index]);
  if (!selected)
    return (
      <Modal title="预览" onClose={close}>
        <p>图片已过期，请返回查看其他作品。</p>
      </Modal>
    );
  const step = (delta: number) => set(images[(index + delta + images.length) % images.length]!.id);
  const options = comparisons(task, selected).filter((o) => !expired.includes(o.id));
  const source =
    side &&
    (options.find((o) => o.label === side) ??
      options.find((o) => !task.apparel?.presentation || task.brief.productReferenceIds.includes(o.id)));
  const frame = garmentSlotFrame(task.apparel, selected.slot, task.brief.description);
  const canFitDetail =
    garmentDefaultFrame(task.apparel, selected.slot, task.brief.description).fit === 'detail';
  const area =
    frame?.focus && source && source.id === task.apparel?.presentation?.fabricFocus?.id
      ? frame.focus
      : undefined;
  return (
    <Modal
      title={task.brief.name || selected.label}
      onClose={close}
      onArrow={step}
      wide
      toolbar={
        options.length > 0 && (
          <Choices
            name="预览模式"
            value={source ? source.label : ''}
            onSelect={show}
            options={[['', '单张预览'], ...options.map((o) => [o.label, o.label + '对比'] as const)]}
          />
        )
      }
    >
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
            <GarmentDetailPreview
              gateway={gateway}
              id={source.id}
              box={area}
              key={area ? garmentExtractKey({ id: source.id, box: area }) : source.id}
            >
              <figcaption>{source.label}</figcaption>
              <Reference
                key={source.id}
                gateway={gateway}
                id={source.id}
                name={source.label}
                className={s.preview}
                onDimensions={frame ? (width, height) => scale({ id: source.id, width, height }) : undefined}
                onExpired={() => mark((ids) => [...ids, source.id])}
              />
              {area && referenceSize?.id === source.id && (
                <svg
                  className={s.garmentMarker}
                  role="img"
                  aria-label={'微距选区 · ' + garmentFocusLabel(area)}
                  viewBox={'0 0 ' + referenceSize.width + ' ' + referenceSize.height}
                  preserveAspectRatio="xMidYMid meet"
                >
                  <rect
                    x={area.x * referenceSize.width}
                    y={area.y * referenceSize.height}
                    width={area.w * referenceSize.width}
                    height={area.h * referenceSize.height}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              )}
            </GarmentDetailPreview>
          </figure>
        )}
        <figure>
          <figcaption>
            {numberOf(selected.index)} · {selected.size ? '免费尺码信息图' : selected.label}
          </figcaption>
          <PhotoView
            key={selected.id + String(raw) + JSON.stringify(selected.frame)}
            raw={raw}
            gateway={gateway}
            item={selected}
            className={s.preview}
          />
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
      {selected.frame && onFrame && (
        <div className={s.group}>
          <div className={s.inline}>
            <Choices
              name="成品画幅"
              value={raw ? 'raw' : selected.frame.fit}
              options={[
                ...(canFitDetail ? [['detail', '微距适配'] as const] : []),
                ['contain', '完整适配'],
                ['cover', '手动裁切'],
                ['raw', '原始画布'],
              ]}
              onSelect={(value) => {
                toggleRaw(value === 'raw');
                if (value !== 'raw')
                  onFrame(
                    selected,
                    value === 'contain' || value === 'detail'
                      ? { fit: value }
                      : selected.frame?.fit === 'cover'
                        ? selected.frame
                        : { fit: 'cover', x: 0.5, y: 0.5 },
                  );
              }}
            />
            <small>
              {raw
                ? '仅对照，下载仍用成品'
                : selected.slot?.targetWidth
                  ? selected.slot.targetWidth + ' × ' + selected.slot.targetHeight + ' px'
                  : selected.slot?.aspectRatio}{' '}
              · 调整画幅免费
            </small>
            {selected.proof?.error && retryProof && (
              <button type="button" className={s.link} onClick={() => retryProof(selected)}>
                重新载入成品
              </button>
            )}
          </div>
          {!raw && selected.frame.fit === 'detail' && (
            <small className={s.detailFit}>
              两端各裁至多 6%，请核对边缘。比例差较大或有透明像素时保留全图。
            </small>
          )}
          {!raw && selected.frame.fit === 'cover' && (
            <div className={s.inline}>
              {(['x', 'y'] as const).map((axis) => {
                const frame = selected.frame;
                if (frame?.fit !== 'cover') return null;
                return (
                  <label key={axis}>
                    {axis === 'x' ? '水平焦点' : '垂直焦点'}
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(frame[axis] * 100)}
                      onChange={(event) =>
                        onFrame(selected, { ...frame, [axis]: Number(event.target.value) / 100 })
                      }
                    />
                  </label>
                );
              })}
              <small>裁切可能移除边缘内容，请核对主体和文字。设置仅用于这张选图。</small>
            </div>
          )}
        </div>
      )}
      <div className={s.viewerFoot}>
        <div aria-live="polite" className={s.viewerInfo}>
          <strong>
            {selected.label}　{index + 1} / {images.length}
          </strong>
          <small>方向键切换 · Esc 退出</small>
        </div>
        <div className={s.film}>
          {images.map((item) => (
            <button
              className={s.chooseRef}
              key={item.id}
              ref={item === selected ? activeThumb : undefined}
              type="button"
              aria-pressed={item === selected}
              onClick={() => set(item.id)}
            >
              <span className={s.srOnly}>选择</span>{' '}
              <PhotoView item={item} gateway={gateway} className={s.thumb} />
            </button>
          ))}
        </div>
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
