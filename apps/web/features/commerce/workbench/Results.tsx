'use client';
import Link from 'next/link';
import { Review, reviewChecks, rememberProofs, useSampleCheck } from './Review';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Download,
  Ellipsis,
  FileArchive,
  Image as ImageIcon,
  Images,
  LoaderCircle,
  Maximize2,
  RefreshCw,
  SlidersHorizontal,
  SplitSquareHorizontal,
  X,
} from 'lucide-react';
import {
  formatCredits,
  garmentCoverId,
  imageCreditItem,
  WorkspaceError,
  type CommerceGateway,
  type CommerceTask,
} from '@zimage/domain';
import { normalizeReferenceUploadFile } from '@/gateways/reference-upload-file';
import { useCredits } from '@/features/credits/CreditsProvider';
import { sessionHref } from '@/features/workspace/workspace-route';
import { CommercePackageStatus } from '../CommercePackageStatus';
import { submitCommerceOnce } from '../commerce-submission';
import { type Navigate } from './Editor';
import { Choices } from './Fields';
import { canReplan } from './replan';
import { Transfer, canTransfer } from './Transfer';
import { Modal, Shell, Notice } from './Shell';
import { numberOf, toolFor } from './tools';
import { chargeError, quote, shortage } from './billing';
import { comparisons, Originals, PhotoView, Viewer } from './Viewer';
import { originalBlob, renderSize } from './sizing';
import { type Format, type Output, deliverySourceOf, outputsOf, download, usable, resultReference } from './delivery';
import { messageOf } from './uploads';
import { RetouchDecision } from './RetouchDecision';
import { useRetouch } from './useRetouch';
import { Siblings } from './ProductGroups';
import { useProofs } from './useProofs';
import { taskActions, type useTask } from './useTask';
import s from './workbench.module.css';

type Props = ReturnType<typeof useTask> & {
  task: CommerceTask;
  owner: string;
  gateway: CommerceGateway;
  navigate: Navigate;
  onNew: () => void;
  onReference?: (file: File) => void;
};
function useSizePhoto(task: CommerceTask, gateway: CommerceGateway) {
  const [file, set] = useState<Blob>();
  const [error, fail] = useState('');
  const [attempt, retry] = useState(0);
  const [replacement, replace] = useState<File>();
  const render = task.apparel?.modules.some((m) => m.kind === 'rendered');
  const id =
    garmentCoverId(task.apparel?.presentation?.inputs ?? [], task.apparel?.presentation?.version) ??
    task.brief.productReferenceIds[0];
  const data = useRef(task.apparel);
  useEffect(() => {
    data.current = task.apparel;
  }, [task.apparel]);
  useEffect(() => {
    if (!render || !id) return;
    let alive = true;
    async function load() {
      const blob = replacement
        ? await normalizeReferenceUploadFile(replacement)
        : await originalBlob(gateway, id!);
      const image = await renderSize(data.current!, blob);
      if (alive) {
        set(image);
        fail('');
      }
    }
    void load().catch((e) => {
      if (alive) fail(messageOf(e, '尺码图排版失败，请重试。'));
    });
    return () => {
      alive = false;
    };
  }, [gateway, id, attempt, replacement, render, task.revision]);
  return {
    render,
    file,
    error,
    retry: () => {
      fail('');
      retry((v) => v + 1);
    },
    replace,
  };
}

export function Results({
  task,
  owner,
  gateway,
  refresh,
  accept,
  refreshing,
  error,
  navigate,
  onNew,
  onReference,
}: Props) {
  const size = useSizePhoto(task, gateway);
  const credit = useCredits();
  const access = useRetouch(owner, gateway);
  const sample = useSampleCheck(owner, task);
  const actions = taskActions(task);
  const { pending, receipt, review, cancelling, canAdjust, canArchive, available, rows } = actions;
  const [format, choose] = useState<Format>('jpg');
  const [view, show] = useState<{ id: string; compare?: boolean }>();
  const [dialog, open] = useState<
    'sources' | 'long' | 'more' | 'detail' | 'reuse' | 'replan' | 'deliverables'
  >();
  const [busy, mark] = useState('');
  const [notice, report] = useState('');
  const [problem, fail] = useState('');
  const [dismissed, dismiss] = useState(false);
  const [retryExport, retry] = useState<() => void>();
  const [receiptUpdate, recheck] = useState(0);
  const lock = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const outputs = useMemo(() => outputsOf(task, size.file), [task, size.file]);
  const { items, setFrame, retryProof } = useProofs(owner, gateway, task, outputs, format);
  const checks = useMemo(() => reviewChecks(owner, task, items), [owner, task, items]);
  useEffect(() => {
    rememberProofs(owner, task, items);
  }, [owner, task, items]);
  const ready = items.filter(usable);
  const hasSources = !!(task.brief.productReferenceIds.length + task.brief.styleReferenceIds.length);
  const comparable = ready.find((item) => comparisons(task, item).length > 0);
  const detail = task.scene === 'detail';
  const advanced = detail && task.slots.some((s) => s.outputSpec === 'desktop');
  const original = ready.some((item) => item.frame?.fit === 'original');
  const long = detail || (!!task.apparel && !original);
  const complete = actions.finished && (!size.render || !!size.file);
  const failed = rows.filter((r) => r.latest?.status === 'failed' && !r.review).length;
  const waitingForReceipt = (row: (typeof rows)[number]) =>
    row.review && row.latest?.status === 'processing' && !row.latest.error;
  const receiving = rows.filter(waitingForReceipt).length;
  const reviewing = rows.filter((r) => r.review).length - receiving;
  const title = toolFor(task.scene)!;
  const close = () => open(undefined);
  const process = useCallback(
    async (label: string, action: () => Promise<void>, onError?: (err: unknown) => string) => {
      if (lock.current) return;
      lock.current = true;
      mark(label);
      fail('');
      report('');
      retry(undefined);
      try {
        await action();
      } catch (e) {
        if (live.current) fail(onError ? onError(e) : messageOf(e));
      } finally {
        lock.current = false;
        if (live.current) mark('');
      }
    },
    [],
  );
  function deliver(mode: 'single' | 'zip' | 'long', selection: Output[]) {
    close();
    void process(
      mode === 'zip' ? '正在打包…' : mode === 'long' ? '正在拼接…' : '正在下载…',
      async () => {
        await download(gateway, task, selection, mode, format);
        report('已发起下载，请在浏览器下载记录中查看。');
      },
      (e) => {
        retry(() => () => deliver(mode, selection));
        return messageOf(e, '导出失败，请重试下载。') + ' 已完成的图片仍可用。';
      },
    );
  }
  function usePhoto(item: Output) {
    void process('正在准备参考图…', async () => {
      const file = await resultReference(gateway, task, item);
      if (live.current) {
        show(undefined);
        onReference?.(file);
      }
    });
  }
  function lifecycle() {
    close();
    void process(cancelling ? '正在取消…' : '正在归档…', async () => {
      const input = { revision: task.revision, requestId: crypto.randomUUID() };
      const value = cancelling
        ? await gateway.cancel(task.id, { ...input, runId: cancelling.id })
        : await gateway.archive(task.id, input);
      accept(value);
      report(cancelling ? '已取消尚未开始的图片。' : '任务已归档。');
    });
  }
  function retryButton(item: Output) {
    if (
      !item.slot ||
      item.review ||
      (task.retouch &&
        (!access?.submit ||
          pending ||
          review ||
          (task.retouch.stage === 'accepted' && item.id === task.retouch.sampleId))) ||
      !(
        item.latest &&
        ((item.latest.status === 'failed' && item.latest.canRetry) ||
          (task.retouch && item.latest.status === 'succeeded' && !item.latest.expired))
      ) ||
      task.packageOrderId ||
      receipt ||
      task.archived
    )
      return;
    const predecessor = task.retouch ? item.latest.generationId : undefined;
    const prices = [imageCreditItem({ ...item.slot, count: 1 })];
    const price = quote(credit.catalog, prices);
    if (!price) return <small>暂时无法获取补生报价</small>;
    const regenerate = () =>
      void process(
        '正在提交补生…',
        async () => {
          if (!credit.wallet) return;
          if (credit.wallet.availableMinor < price.totalMinor)
            throw Error(shortage(price.totalMinor, credit.wallet.availableMinor));
          const billing = credit.confirm(prices);
          if (!billing || billing.version !== price.version || billing.totalMinor !== price.totalMinor) {
            credit.refresh();
            throw Error('积分报价已变更，请刷新核对后再确认。');
          }
          try {
            accept(await submitCommerceOnce(gateway, task, billing, [item.id], predecessor));
          } catch (cause) {
            if (live.current && cause instanceof WorkspaceError && cause.safe.apiCode === 'price_changed')
              credit.refresh();
            throw cause;
          } finally {
            if (live.current) recheck(receiptUpdate + 1);
          }
        },
        (e) => chargeError(e, price.totalMinor, credit.wallet),
      );
    return (
      <button className={s.secondary} type="button" disabled={!!busy || !credit.wallet} onClick={regenerate}>
        {item.latest.status === 'succeeded' ? '重拍这张' : '补生这张'}（{formatCredits(price.totalMinor)}{' '}
        积分）
      </button>
    );
  }
  const toolbar = (
    <>
      {task.runs.some((run) => run.items.some((item) => item.status === 'succeeded')) && (
        <Link href={'/assets?task=' + task.id} className={s.link}>
          <Images size={16} />
          在资产库查看
        </Link>
      )}
      {hasSources && (
        <button type="button" className={s.secondary} onClick={() => open('sources')}>
          <ImageIcon size={15} />
          查看原图
        </button>
      )}
      {canAdjust && (
        <Link className={s.secondary} href={sessionHref(task.sessionId, task.id, 'plan')}>
          <SlidersHorizontal size={15} />
          {task.runs.length ? '调整方案' : '继续方案'}
        </Link>
      )}
      {(canArchive || cancelling || actions.canReuse) && (
        <button
          type="button"
          className={s.icon}
          disabled={!!busy}
          aria-label="更多操作"
          onClick={() => open('more')}
        >
          <Ellipsis size={16} />
        </button>
      )}
    </>
  );
  const readyText = `${ready.length} ${task.apparel ? '个模块' : '张图片'}可下载`;
  const partial = ready.length > 0 && ready.length < items.length;
  const footer = (
    <>
      <div className={s.deliverySummary}>
        {complete ? (
          <CircleCheck color="var(--green)" size={19} />
        ) : (
          <CircleAlert color="var(--warn)" size={18} />
        )}
        <span>
          {pending ? '离开后任务会继续，可从任务记录返回。' : readyText}
          {!pending && size.file ? '，含 1 张免费尺码图' : ''}
        </span>
        {partial && (
          <button type="button" className={s.link} onClick={() => open('deliverables')}>
            {ready.length <= 5
              ? '可导出 ' + ready.map((item) => numberOf(item.index)).join('、')
              : '查看可导出项'}
          </button>
        )}
      </div>
      <div className={s.inline}>
        {!!ready.length && (
          <>
            <Choices
              name="图片格式"
              value={format}
              options={[
                ['jpg', 'JPG'],
                ['png', 'PNG'],
              ]}
              onSelect={choose}
            />
            <button
              type="button"
              className={long ? s.secondary : s.primary}
              disabled={!!busy}
              onClick={() => deliver('zip', ready)}
            >
              <FileArchive size={17} />
              {complete ? '打包下载 ZIP' : '打包已完成 ' + ready.length + ' 张'}
            </button>
            {original && <small>包含原画幅，支持单张或 ZIP。拼长图前请在预览中改回成品画幅。</small>}
            {long && (
              <button
                type="button"
                className={s.primary}
                disabled={!!busy}
                onClick={() => (advanced ? open('long') : deliver('long', ready))}
              >
                <Download size={16} />
                {advanced
                  ? '导出长图'
                  : detail
                    ? '导出普通 A+ 长图'
                    : complete
                      ? '导出合并详情长图'
                      : '导出已完成 ' + ready.length + ' 项长图'}
                {advanced && <ChevronDown size={14} />}
              </button>
            )}
          </>
        )}
        {!ready.length && (
          <Link className={s.secondary} href="/workspace?view=tasks">
            查看任务记录
          </Link>
        )}
      </div>
      {busy && (
        <small className={s.reason} role="status">
          {busy}
        </small>
      )}
      {notice && (
        <small className={s.reason} role="status">
          {notice}
        </small>
      )}
      {problem && !view && (
        <div className={s.reason} role="alert">
          {problem}{' '}
          {retryExport && (
            <button type="button" className={s.link} onClick={retryExport}>
              重试导出
            </button>
          )}
        </div>
      )}
    </>
  );
  return (
    <Shell
      title={
        <>
          生成结果<span className={s.tag}>{title.title}</span>
        </>
      }
      area={title.id}
      toolbar={toolbar}
      onNew={onNew}
      footer={footer}
    >
      <div className={s.page}>
        <Siblings owner={owner} family={task.editor?.direction?.family} />
        <div className={s.resultHeading}>
          <div className={s.grow}>
            <div className={s.row}>
              <h2>{task.brief.name}</h2>
              <span
                className={s.tag}
                data-level={complete ? 'success' : review || receipt || failed ? 'warning' : undefined}
              >
                {receipt
                  ? '待核对'
                  : task.retouch?.stage === 'preview' && complete
                    ? '待核对美化图'
                    : complete
                      ? '全部完成'
                      : receiving && !reviewing
                        ? '生成中'
                        : review
                          ? '结果仍在核对'
                          : actions.label}
              </span>
              {review && !receipt && (
                <Link href="/account" className={s.link}>
                  积分明细
                </Link>
              )}
            </div>
            <p className={s.muted} aria-live="polite">
              {task.scene === 'product-main' && '自定义 · '}
              {task.apparel ? 'AI 成图 ' : '已完成 '}
              {available.length} / {task.slots.length} 张{!!failed && ' · ' + failed + ' 张明确失败'}
              {!!receiving && ' · ' + receiving + ' 张等待回执'}
              {!!reviewing && ' · ' + reviewing + ' 张待核对'}
              {size.render && ' · 尺码信息图' + (size.error ? '排版失败' : size.file ? '已就绪' : '排版中')}
              {task.apparel
                ? ' · 共 ' + ready.length + ' 个可交付模块'
                : detail
                  ? advanced
                    ? ' · 桌面与移动两版'
                    : ' · 970×600'
                  : ' · ' + task.slots[0]?.aspectRatio}
              {' · 版本 ' + task.revision}
            </p>
          </div>
          {comparable && (
            <button
              type="button"
              className={s.link}
              onClick={() => show({ id: comparable.id, compare: true })}
            >
              <SplitSquareHorizontal size={16} />
              原图对比
            </button>
          )}
          {!complete && (
            <button type="button" className={s.link} disabled={refreshing} onClick={() => void refresh()}>
              <RefreshCw size={15} />
              刷新进度
            </button>
          )}
        </div>
        {error && <Notice level="danger" text={error} retry={() => void refresh()} />}
        {task.retouch && (
          <RetouchDecision
            key={[
              owner,
              task.id,
              task.revision,
              sample?.held,
              task.selections.find((s) => s.slotId === task.retouch?.sampleId)?.generationId,
              task.selections.find((s) => s.slotId === task.retouch?.sampleId)?.version,
            ].join(':')}
            owner={owner}
            gateway={gateway}
            task={task}
            items={items}
            access={access}
            held={!!sample?.held}
            navigate={navigate}
            busy={!!busy || refreshing}
            accept={accept}
            perform={process}
            refresh={refresh}
            recheck={() => {
              if (live.current) recheck((v) => v + 1);
            }}
          />
        )}
        {receipt && (
          <div className={s.notice} role="status">
            结果仍在核对，请勿重复生成。请求编号 {receipt.requestId}
            <Link href="/account" className={s.link}>
              积分明细
            </Link>
          </div>
        )}
        {pending && (
          <progress
            className={s.progress}
            aria-label="生成进度"
            value={available.length}
            max={task.slots.length}
          />
        )}
        {task.packageOrderId && (
          <div className={s.order}>
            <CommercePackageStatus orderId={task.packageOrderId} />
          </div>
        )}
        {size.error && (
          <div className={s.notice} role="alert">
            {size.error}
            <button type="button" className={s.link} onClick={size.retry}>
              重试排版
            </button>
            <label>
              补传照片重新排版
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => size.replace(e.target.files?.[0])}
              />
            </label>
          </div>
        )}
        <div className={s.results} data-count={items.length}>
          {items.map((item) => {
            const valid = usable(item);
            const failed = item.latest?.status === 'failed' && !item.review;
            const label =
              item.review && item.latest?.status === 'processing' && !item.latest.error
                ? '正在等待生成回执'
                : item.review
                  ? '结果待核对'
                  : failed
                    ? '生成失败'
                    : item.latest?.expired
                      ? '图片已过期'
                      : item.id === 'size'
                        ? size.error
                          ? '排版失败'
                          : '正在排版'
                        : receipt
                          ? '正在核对'
                          : item.latest?.status === 'processing'
                            ? '正在生成'
                            : item.latest?.status === 'pending'
                              ? '等待生成'
                              : '尚未生成';
            return (
              <article className={s.result} key={item.id}>
                {valid ? (
                  <button type="button" className={s.frame} onClick={() => show({ id: item.id })}>
                    <span className={s.srOnly}>预览</span>{' '}
                    <PhotoView gateway={gateway} item={item} key={item.image?.generationId ?? item.id} />
                    <span className={s.icon}>
                      <Maximize2 size={14} />
                    </span>
                    {item.size && (
                      <span className={s.tag} data-level="success">
                        免费
                      </span>
                    )}
                  </button>
                ) : (
                  <div
                    className={s.frame}
                    data-level={item.review ? 'warning' : failed ? 'danger' : undefined}
                  >
                    {item.review || failed ? (
                      <CircleAlert size={27} />
                    ) : (
                      pending && <LoaderCircle size={26} className={s.spin} />
                    )}
                    <strong>{label}</strong>
                    {item.review && (
                      <>
                        <small>相关积分暂时保留，请勿重复生成。</small>
                        <button
                          className={s.secondary}
                          type="button"
                          disabled={refreshing}
                          onClick={() => void refresh()}
                        >
                          <RefreshCw size={15} />
                          刷新这张
                        </button>
                      </>
                    )}
                    {failed &&
                      item.latest?.canRetry &&
                      !task.packageOrderId &&
                      !receipt &&
                      !task.archived && <small>这张图未能生成，可单独补生。</small>}
                    {!failed && !item.review && !receipt && pending && item.id !== 'size' && (
                      <small>完成后即可查看和下载</small>
                    )}
                    {retryButton(item)}
                  </div>
                )}
                <div className={s.resultFoot}>
                  <span className={s.ordinal}>{numberOf(item.index)}</span>
                  <strong>{item.label}</strong>
                  {valid && (
                    <button
                      className={s.link}
                      type="button"
                      disabled={!!busy}
                      onClick={() => deliver('single', [item])}
                    >
                      <Download size={15} />
                      下载这张
                      <span className={s.srOnly}>，第 {item.index + 1} 张</span>
                    </button>
                  )}
                </div>
                {valid && (
                  <small className={s.muted} data-delivery-source>
                    {deliverySourceOf(task, item)}
                  </small>
                )}
                {valid && item.proof?.error && (
                  <button
                    type="button"
                    className={s.link + ' ' + s.reloadProof}
                    onClick={() => retryProof(item)}
                  >
                    重新载入第 {item.index + 1} 张成品
                  </button>
                )}
                {valid && (item.proof || (item.slot && task.apparel?.presentation)) && (
                  <Review
                    sample={sample?.id === item.id ? sample : undefined}
                    owner={owner}
                    task={task}
                    item={item}
                    format={format}
                    notes={checks[item.id] ?? []}
                  />
                )}
                {valid && item.latest && item.latest.generationId !== item.image?.generationId && (
                  <div className={s.notice}>
                    {failed
                      ? '上次补生失败，仍保留上一版'
                      : item.review && !(item.latest.status === 'processing' && !item.latest.error)
                        ? '补生结果待核对，仍保留上一版'
                        : '补生中，仍保留上一版'}
                    {retryButton(item)}
                  </div>
                )}
              </article>
            );
          })}
        </div>
        {complete && !dismissed && canTransfer(task) && (
          <div className={s.recommend}>
            <Images size={16} />
            商品图已完成，原图可直接带入。
            <button type="button" className={s.link} onClick={() => open('detail')}>
              用原图做 A+ 详情页
              <ArrowRight size={15} />
            </button>
            <button type="button" aria-label="关闭推荐" className={s.icon} onClick={() => dismiss(true)}>
              <X size={15} />
            </button>
          </div>
        )}
      </div>
      {dialog === 'sources' && <Originals task={task} gateway={gateway} close={close} />}
      {dialog === 'deliverables' && (
        <Modal title="可导出项" onClose={close}>
          <p>按当前顺序导出，仅包含已完成的内容。</p>
          <ul className={s.lines}>
            {ready.map((item) => (
              <li key={item.id}>
                {numberOf(item.index)}　{item.label}
                {item.size && (
                  <span className={s.tag} data-level="success">
                    免费
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {dialog === 'long' && (
        <Modal title="选择长图规格" onClose={close}>
          {(['desktop', 'mobile'] as const).map((spec) => {
            const items = ready.filter((item) => item.slot?.outputSpec === spec);
            return (
              <button
                type="button"
                key={spec}
                className={s.secondary}
                disabled={!items.length}
                onClick={() => deliver('long', items)}
              >
                {spec === 'desktop' ? '桌面 1464×600' : '移动 600×450'} · 已完成 {items.length} 张
              </button>
            );
          })}
        </Modal>
      )}
      {dialog === 'more' && (
        <Modal title="更多操作" onClose={close}>
          {canReplan(task) && (
            <button type="button" className={s.secondary} onClick={() => open('replan')}>
              用原图重新策划
            </button>
          )}
          {actions.canReuse && (
            <button type="button" className={s.secondary} onClick={() => open('reuse')}>
              复用配置做新款
            </button>
          )}
          {(cancelling || canArchive) && (
            <button type="button" className={s.secondary} onClick={lifecycle}>
              {cancelling ? '取消尚未开始的图片' : '归档任务'}
            </button>
          )}
        </Modal>
      )}
      {(dialog === 'detail' || dialog === 'reuse' || dialog === 'replan') && (
        <Transfer
          key={[owner, task.id, task.revision, dialog].join('/')}
          mode={dialog}
          close={close}
          task={task}
          owner={owner}
          gateway={gateway}
          navigate={navigate}
        />
      )}
      {view && (
        <Viewer
          task={task}
          items={items}
          gateway={gateway}
          initial={view.id}
          compare={view.compare}
          onFrame={setFrame}
          retryProof={retryProof}
          close={() => show(undefined)}
          busy={!!busy}
          notice={busy || problem || notice}
          download={(item) => deliver('single', [item])}
          reuse={onReference ? usePhoto : undefined}
        />
      )}
    </Shell>
  );
}
