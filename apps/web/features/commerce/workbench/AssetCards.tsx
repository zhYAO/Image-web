'use client';
import Link from 'next/link';
import {
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  Ellipsis,
  FolderDown,
  ImagePlus,
  Images,
  MessagesSquare,
} from 'lucide-react';
import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { garmentCoverId, type CommerceGateway, type CommerceTask, type ImageGroup } from '@zimage/domain';
import { sessionHref } from '@/features/workspace/workspace-route';
import { outputsOf, usable, resultReference, download, type Output } from './delivery';
import { useProofs } from './useProofs';
import { messageOf } from './uploads';
import { Modal, Notice } from './Shell';
import { PhotoView, Viewer } from './Viewer';
import { originalBlob, renderSize, saveFile } from './sizing';
import { nearestExpiry, deadlinePassed, taskActions } from './useTask';
import { toolFor } from './tools';
import s from './workbench.module.css';
import a from './library.module.css';

export const shortTime = (date: string) =>
  new Date(date).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
function Expiry({
  values,
  label = '成图',
  detail = false,
}: {
  values: (string | undefined)[];
  label?: string;
  detail?: boolean;
}) {
  const [now] = useState(() => Date.now());
  const next = nearestExpiry(values);
  if (!next) return null;
  const days = Math.ceil((next - now) / 86_400_000);
  if (days > 7)
    return detail ? (
      <small>
        {label}有效至 {shortTime(new Date(next).toISOString())}
      </small>
    ) : null;
  return (
    <span className={a.expires} title={label + '有效至 ' + shortTime(new Date(next).toISOString())}>
      <Clock3 size={14} />
      {label}
      {days > 1 ? ' ' + days + ' 天后过期' : '将在一天内过期'}
    </span>
  );
}
function Expired() {
  return (
    <span className={a.gone}>
      <Clock3 />
      <strong>素材已过期</strong>
      <small>已过期的图片无法预览或下载</small>
    </span>
  );
}
function useAction() {
  const live = useRef(false);
  const [busy, mark] = useState(false);
  const [problem, fail] = useState('');
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    mark(true);
    fail('');
    try {
      await fn();
    } catch (e) {
      if (live.current) fail(messageOf(e, '图片暂时无法读取，请重试。'));
    } finally {
      if (live.current) mark(false);
    }
  }
  return { act, live, problem, busy, fail };
}

// A private link is short-lived. Wait until the card is near the viewport
// before asking for a signature, then keep it mounted as the user scrolls.
export function Thumbnail({ priority = false, ...props }: ComponentProps<typeof PhotoView>) {
  const holder = useRef<HTMLSpanElement>(null);
  const [visible, reveal] = useState(false);
  useEffect(() => {
    const element = holder.current;
    if (!element || visible || priority) return;
    if (typeof IntersectionObserver === 'undefined') {
      const timer = setTimeout(() => reveal(true), 0);
      return () => clearTimeout(timer);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) reveal(true);
      },
      { rootMargin: '96px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible, priority]);
  return (
    <span ref={holder} className={a.thumbnail}>
      {(visible || priority) && <PhotoView {...props} priority={priority} />}
    </span>
  );
}
export function AssetCard({
  owner,
  task,
  priority,
  gateway,
  onReference,
  reuse,
}: {
  owner: string;
  task: CommerceTask;
  priority: boolean;
  gateway: CommerceGateway;
  onReference: (file: File) => void;
  reuse: () => void;
}) {
  const [dialog, open] = useState<'view' | 'actions'>();
  const { act, busy, problem, live, fail } = useAction();
  const actions = taskActions(task);
  const rows = outputsOf(task).filter(usable);
  const { items, setFrame, retryProof } = useProofs(
    owner,
    gateway,
    task,
    task.apparel ? rows : [],
    'jpg',
    !!task.apparel && dialog === 'view',
  );
  const ready = task.apparel ? items : rows;
  const original = ready.some((item) => item.frame?.fit === 'original');
  const first = ready[0];
  const sized = !!task.apparel?.modules.some((m) => m.kind === 'rendered');
  const sizeSource =
    garmentCoverId(task.apparel?.presentation?.inputs ?? [], task.apparel?.presentation?.version) ??
    task.brief.productReferenceIds[0];
  const sizeAvailable = sized && sizeSource && !deadlinePassed(task.referenceExpiresAt?.[sizeSource]);
  const expired = actions.rows.filter((r) => !r.image && r.latest?.expired).length;
  const to = sessionHref(task.sessionId, task.id, 'results');
  const single = ready.length === 1 && !sizeAvailable;
  const exportFile = (item?: Output) =>
    act(async () => {
      if (item || single) return download(gateway, task, [item ?? first!], 'single', 'jpg');
      if (sizeAvailable && task.apparel) {
        const size = await renderSize(task.apparel, await originalBlob(gateway, sizeSource));
        const withSize = outputsOf(task, size).map(
          (output) => ready.find((item) => item.id === output.id) ?? output,
        );
        if (live.current) await download(gateway, task, withSize, original ? 'zip' : 'long', 'jpg');
      } else await download(gateway, task, ready, 'zip', 'jpg');
    });
  const useImage = (item: Output) =>
    act(async () => {
      const file = await resultReference(gateway, task, item);
      if (live.current) onReference(file);
    });
  const count = ready.length + (sizeAvailable ? 1 : 0);
  return (
    <article className={a.asset} tabIndex={-1} id={'work-' + task.id} aria-label={task.brief.name}>
      <div className={a.cover}>
        {first ? (
          <button
            type="button"
            className={a.photo}
            onClick={() => open('view')}
            aria-label={'预览 ' + task.brief.name}
          >
            <Thumbnail priority={priority} gateway={gateway} key={first.image!.generationId} item={first} />
          </button>
        ) : (
          <Expired />
        )}
        <span className={a.count}>
          <Images size={14} />
          {first ? count + (sizeAvailable ? ' 个模块' : ' 张') : '已过期'}
        </span>
        <button
          type="button"
          className={a.more}
          aria-label={'更多操作 ' + task.brief.name}
          onClick={() => open('actions')}
        >
          <Ellipsis size={20} />
        </button>
        <Expiry values={ready.map((row) => row.image?.assetExpiresAt)} />
      </div>
      <div className={a.info}>
        <div className={s.between}>
          <Link className={a.title} href={to}>
            {task.brief.name}
          </Link>
          <span className={s.tag}>
            {task.scene === 'product-main' ? '套图 · 自定义' : toolFor(task.scene)?.title}
          </span>
        </div>
        {!!expired && !!first && (
          <small>
            {expired} 张成图已过期，仍可下载 {ready.length} 张
          </small>
        )}
        {sized && !sizeAvailable && <small>原图已过期，尺码图需在结果页补传照片后排版。</small>}
        <div className={a.actions}>
          {first ? (
            <button type="button" className={s.softButton} disabled={busy} onClick={() => open('view')}>
              <ImagePlus size={16} />
              用作参考
            </button>
          ) : actions.canReuse ? (
            <button type="button" className={s.softButton} onClick={reuse}>
              复用配置做新款
            </button>
          ) : (
            <Link href={to} className={s.softButton}>
              查看任务
            </Link>
          )}
          <button
            type="button"
            className={s.secondary}
            disabled={busy || (!first && !sizeAvailable)}
            onClick={() => exportFile()}
          >
            {single ? <Download size={16} /> : <FolderDown size={16} />}
            {busy
              ? '正在准备…'
              : sizeAvailable
                ? original
                  ? '打包下载'
                  : '导出详情长图'
                : single
                  ? '下载这张'
                  : expired
                    ? '打包 ' + ready.length + ' 张'
                    : '打包下载'}
          </button>
        </div>
        {problem && !dialog && <Notice level="danger" text={problem} />}
      </div>
      {dialog === 'actions' && (
        <Modal title={task.brief.name} onClose={() => open(undefined)}>
          <p>原图用于继续创作，成图可预览和下载。两类图片的有效期分别计算。</p>
          <div className={s.row}>
            <Expiry detail label="原图" values={Object.values(task.referenceExpiresAt ?? {})} />
            <Expiry detail values={ready.map((row) => row.image?.assetExpiresAt)} />
          </div>
          <Link className={s.secondary} href={to}>
            查看结果
          </Link>
          {actions.canAdjust && (
            <Link className={s.secondary} href={sessionHref(task.sessionId, task.id, 'plan')}>
              调整方案
            </Link>
          )}
          {actions.canReuse && (
            <button
              type="button"
              className={s.primary}
              onClick={() => {
                open(undefined);
                reuse();
              }}
            >
              复用配置做新款
            </button>
          )}
        </Modal>
      )}
      {dialog === 'view' && (
        <Viewer
          task={task}
          gateway={gateway}
          items={ready}
          onFrame={task.apparel ? setFrame : undefined}
          retryProof={retryProof}
          initial={first?.id ?? ''}
          close={() => {
            fail('');
            open(undefined);
          }}
          download={exportFile}
          reuse={useImage}
          busy={busy}
          notice={problem || (busy ? '正在读取图片…' : '')}
        />
      )}
    </article>
  );
}

export function FreeCard({
  group,
  title,
  gateway,
}: {
  group: ImageGroup;
  title: string;
  gateway: CommerceGateway;
}) {
  const available = group.images.filter((i) => !i.expired && !deadlinePassed(i.expiresAt));
  const [index, select] = useState<number>();
  const { act, live, problem, busy, fail } = useAction();
  const image = index === undefined ? undefined : available[index];
  const next = (delta: number) => select((i) => ((i ?? 0) + available.length + delta) % available.length);
  function save() {
    if (!image) return;
    void act(async () => {
      for (const refresh of [false, true]) {
        const asset = await gateway.assetUrl?.(image!.id, refresh);
        if (asset?.expired) throw Error('成图已过期。');
        if (!asset?.url) continue;
        const response = await fetch(asset.url, { credentials: 'omit', signal: AbortSignal.timeout(30_000) });
        if (!response.ok) continue;
        const blob = await response.blob();
        if (live.current)
          saveFile(
            blob,
            '自由生图-' +
              ((index ?? 0) + 1) +
              '.' +
              (blob.type === 'image/jpeg' ? 'jpg' : blob.type === 'image/webp' ? 'webp' : 'png'),
          );
        return;
      }
      throw Error('图片下载失败，请刷新后再试。');
    });
  }
  const photo = (id: string) => (
    <PhotoView key={id} gateway={gateway} item={{ label: title, image: { generationId: id } }} />
  );
  return (
    <article className={a.asset}>
      <div className={a.cover}>
        {available.length ? (
          <div className={a.strip}>
            {available.slice(0, 3).map((item, i) => (
              <button
                type="button"
                key={item.id}
                aria-label={'查看' + title + '第 ' + (i + 1) + ' 张'}
                onClick={() => select(i)}
              >
                <Thumbnail gateway={gateway} item={{ label: title, image: { generationId: item.id } }} />
              </button>
            ))}
          </div>
        ) : (
          <Expired />
        )}
        <Expiry values={available.map((i) => i.expiresAt)} />
      </div>
      <div className={a.info}>
        <div className={s.row}>
          <MessagesSquare size={17} />
          <strong className={a.title}>{title}</strong>
          <small>{shortTime(group.createdAt)}</small>
        </div>
        <div className={s.between}>
          <small>
            {group.turns} 轮 · {group.images.length} 张图片
            {available.length < group.images.length &&
              ' · ' + (group.images.length - available.length) + ' 张已过期'}
          </small>
          <div className={s.inline}>
            <button
              type="button"
              className={s.secondary}
              disabled={!available.length}
              onClick={() => select(0)}
            >
              查看图片
            </button>
            <Link href={sessionHref(group.sessionId)} className={s.softButton}>
              <MessagesSquare size={15} />
              继续会话
            </Link>
          </div>
        </div>
      </div>
      {image && (
        <Modal
          title={title + ' · ' + ((index ?? 0) + 1) + ' / ' + available.length}
          onClose={() => {
            select(undefined);
            fail('');
          }}
          onArrow={next}
          wide
        >
          <div className={a.large}>{photo(image.id)}</div>
          {problem && <Notice text={problem} level="danger" />}
          <div className={s.between}>
            <button
              type="button"
              aria-label="上一张"
              className={s.secondary}
              disabled={available.length < 2}
              onClick={() => next(-1)}
            >
              <ChevronLeft size={16} />
              上一张
            </button>
            <button type="button" className={s.primary} disabled={busy} onClick={save}>
              <Download size={16} />
              下载这张
            </button>
            <button
              type="button"
              aria-label="下一张"
              className={s.secondary}
              disabled={available.length < 2}
              onClick={() => next(1)}
            >
              下一张
              <ChevronRight size={16} />
            </button>
          </div>
        </Modal>
      )}
    </article>
  );
}
