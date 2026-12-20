'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { CircleAlert, Coins, Download, Sparkles } from 'lucide-react';
import {
  WorkspaceError,
  formatCredits,
  packageNeedsReview,
  packageOrderViewSchema,
  type PackageQuoteView,
  type CommerceGateway,
  type CommerceTask,
  type PackageOrderView,
} from '@zimage/domain';
import { useCredits } from '@/features/credits/CreditsProvider';
import { commerceHref, sessionHref, type SetMode } from '@/features/workspace/workspace-route';
import { defaultPackageClient } from '@/gateways/commerce-package-gateway';
import { notifyCreditsChanged } from '@/gateways/credit-events';
import { readPending, submissionStorageKey, submitCommerceOnce } from '../commerce-submission';
import { Notice, Shell } from './Shell';
import { SetEditor } from './SetEditor';
import { CloneEditor } from './CloneEditor';
import { DetailEditor } from './DetailEditor';
import { ApparelEditor } from './ApparelEditor';
import { Order, fingerprint } from './Order';
import { type Form, type Recovery, idsFor } from './draft';
import { toolFor, draftNotice } from './tools';
import { outputCount, buildPlan, formProblem, includesSizing } from './plans';
import { type EnsureSession, useUploads } from './uploads';
import { useDraft } from './useDraft';
import { chargeError, formItems, quote, shortage } from './billing';
import { originalBlob, renderSize, saveFile } from './sizing';
import s from './workbench.module.css';

export type Navigate = (href: string, replace?: boolean) => void;
export type EditorProps = {
  routeMode?: SetMode;
  linkedDraftId?: string;
  owner: string;
  gateway: CommerceGateway;
  initial: Form;
  navigate: Navigate;
  ensureSession: EnsureSession;
  onNew: () => void;
};
const editors = {
  'product-set': SetEditor,
  clone: CloneEditor,
  detail: DetailEditor,
  'apparel-catalog': ApparelEditor,
};
const declineCodes = [
  'bad_request',
  'conflict',
  'quota_exceeded',
  'asset_expired',
  'not_found',
  'unauthorized',
  'session_deleting',
  'service_not_ready',
];
export function Editor({
  owner,
  gateway,
  initial,
  navigate,
  ensureSession,
  onNew,
  routeMode,
  linkedDraftId,
}: EditorProps) {
  const state = useDraft(owner, initial);
  const { form, current, change, alive, recovery, receipt, record, complete, storageError, check } = state;
  const { saved, creation, packageRecovery } = recovery;
  const uploads = useUploads(gateway, current, change, ensureSession);
  const credits = useCredits();
  const [busy, setBusy] = useState('');
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [order, setOrder] = useState<PackageOrderView>();
  const [offer, setOffer] = useState<PackageQuoteView>();
  const modeRef = useRef(routeMode);
  const [canPackage, enablePackage] = useState(false);
  const [oldPrice, setOldPrice] = useState<number>();
  const FormFields = editors[form.tool];
  const count = outputCount(form);
  const withSize = includesSizing(form);
  const free = !count && withSize;
  const packages = form.tool === 'detail' && (form.detail.package || !!packageRecovery);
  const canSwitch =
    form.tool === 'detail' &&
    !form.taskId &&
    !creation &&
    !saved &&
    (canPackage || packages) &&
    (!(packageRecovery?.acceptAttempted || packageRecovery?.orderId) || order?.settled);
  const orderLocked = Boolean(
    (packageRecovery?.acceptAttempted || packageRecovery?.orderId) && !order?.settled,
  );
  const match =
    packageRecovery &&
    (packageRecovery.resumeFingerprint ?? packageRecovery.fingerprint) === fingerprint(form);
  const activeBudget = order?.quote ?? (match ? offer : undefined);
  const problem = formProblem(form);
  const items = formItems(form);
  const currentQuote = quote(credits.catalog, items);
  const total = currentQuote && formatCredits(currentQuote.totalMinor);
  const unit = currentQuote && formatCredits(currentQuote.items[0]!.unitMinor);
  const insufficient = Boolean(
    !packages &&
    !free &&
    credits.wallet &&
    currentQuote &&
    currentQuote.totalMinor > credits.wallet.availableMinor,
  );
  const taskId = saved?.taskId ?? form.taskId;
  const pending = taskId && readPending(submissionStorageKey(taskId));
  const waiting = Boolean(
    recovery.packagePending && !order?.settled && !(recovery.packagePending === 'plan' && order?.planning),
  );
  const actionBlocked =
    !!busy ||
    conflict ||
    !!pending ||
    (!free && !!storageError) ||
    (!creation &&
      (!!problem ||
        (!free && !packages && (!currentQuote || !credits.wallet || insufficient)) ||
        (packages &&
          (!order?.review ||
            !canPackage ||
            packageNeedsReview(order) ||
            !match ||
            order.settled ||
            !!order.taskId ||
            waiting))));
  useEffect(() => {
    if (form.tool !== 'detail') return;
    let live = true;
    void defaultPackageClient.available().then((value) => {
      if (live) enablePackage(value);
    });
    return () => {
      live = false;
    };
  }, [form.tool]);
  useEffect(() => {
    if (modeRef.current === routeMode || !routeMode || form.tool !== 'product-set') return;
    modeRef.current = routeMode;
    if (creation || saved || pending || form.taskId || current.current.set.mode === routeMode) return;
    // External route changes can switch mode without unmounting the upload queue.
    void Promise.resolve().then(() => change((d) => ({ ...d, set: { ...d.set, mode: routeMode } })));
  }, [routeMode, form.tool, form.taskId, current, creation, saved, pending, change]);
  function changeMode(mode: SetMode) {
    if (form.taskId || routeMode === undefined || mode === routeMode) return;
    navigate(commerceHref('product-set', undefined, undefined, mode, linkedDraftId), true);
  }
  function receive(next?: PackageOrderView) {
    if (!alive.current) return;
    if (
      next &&
      receipt.current.packageRecovery?.orderId &&
      receipt.current.packageRecovery.orderId !== next.id
    )
      throw Error('返回的订单与原订单不匹配。');
    if (next?.taskId && !lock.current && next.sessionId === current.current.sessionId && !creation) {
      complete();
      openResult(next.sessionId, next.taskId);
      return;
    }
    setOrder((last) => (last && next && last.id === next.id && last.revision > next.revision ? last : next));
  }
  function openResult(sessionId: string, id: string) {
    navigate(sessionHref(sessionId, id, 'results'), true);
  }
  function finish(task: CommerceTask) {
    if (!alive.current) return;
    complete();
    openResult(task.sessionId, task.id);
  }
  async function save(input: NonNullable<Recovery['creation']>) {
    let task: CommerceTask;
    try {
      task = input.taskId
        ? await gateway.save(input.taskId, {
            expectedRevision: input.expectedRevision!,
            requestId: input.requestId,
            plan: input.plan,
          })
        : await gateway.create({ sessionId: input.sessionId, requestId: input.requestId, plan: input.plan });
    } catch (error) {
      if (error instanceof WorkspaceError && declineCodes.includes(error.safe.apiCode ?? '')) {
        record({ creation: undefined });
        if (error.safe.apiCode === 'conflict') setConflict(true);
      }
      throw error;
    }
    if (task.sessionId !== input.sessionId || (input.taskId && task.id !== input.taskId))
      throw Error('任务与原会话不匹配，请返回任务记录核对。');
    record({
      creation: undefined,
      saved: { taskId: task.id, sessionId: task.sessionId, revision: task.revision },
    });
    return task;
  }
  async function submit() {
    if (lock.current || actionBlocked) return;
    lock.current = true;
    setError('');
    setBusy('正在核对…');
    try {
      if (creation) {
        const task = await save(creation);
        if (task.runs.some((run) => run.revision === task.revision)) finish(task);
        return;
      }
      if (withSize) {
        setBusy('正在排版…');
        const blob = await renderSize(form.apparel, await originalBlob(gateway, idsFor(form, 'product')[0]!));
        if (!alive.current) return;
        if (free) {
          saveFile(blob, '尺码与面料信息.png');
          return;
        }
      }
      if (packages) {
        if (!order?.review || packageNeedsReview(order) || !match || waiting || order.taskId || order.settled)
          throw Error('请先核对原订单。');
        if (!order.planning) {
          record({ packagePending: 'plan' });
          setBusy('正在策划…');
          const next = packageOrderViewSchema.parse(
            await defaultPackageClient.post({
              action: 'plan',
              orderId: order.id,
              references: order.references,
            }),
          );
          receive(next);
          if (next.planning) record({ packagePending: undefined });
          notifyCreditsChanged();
          return;
        }
      }
      const billing = packages ? undefined : credits.confirm(items);
      if (
        !packages &&
        (!billing ||
          billing.totalMinor !== currentQuote?.totalMinor ||
          billing.version !== currentQuote.version)
      )
        throw Error('积分报价已变更，请刷新核对后再确认。');
      let task: CommerceTask;
      if (saved) {
        task = await gateway.get(saved.taskId);
        if (task.revision !== saved.revision || task.sessionId !== saved.sessionId) {
          setConflict(true);
          throw Error('原任务版本已变化，请重新读取。');
        }
        if (task.runs.some((run) => run.revision === task.revision)) {
          finish(task);
          return;
        }
      } else {
        const plan = buildPlan(form, packages ? order : undefined);
        const sessionId = await uploads.sessionId();
        if (!alive.current) return;
        const input = {
          requestId: crypto.randomUUID(),
          sessionId,
          taskId: form.taskId,
          expectedRevision: form.revision,
          plan,
        };
        record({ creation: input });
        setBusy('正在保存方案…');
        task = await save(input);
      }
      if (!alive.current) return;
      setBusy('正在提交…');
      if (packages && order) {
        record({ packagePending: 'submit' });
        const result = packageOrderViewSchema.parse(
          await defaultPackageClient.post({
            action: 'submit',
            orderId: order.id,
            references: order.references,
            taskId: task.id,
            revision: task.revision,
          }),
        );
        receive(result);
        notifyCreditsChanged();
        if (result.taskId === task.id) finish(task);
        return;
      }
      const result = await submitCommerceOnce(gateway, task, billing);
      finish(result);
    } catch (cause) {
      if (!alive.current) return;
      const previous = receipt.current.saved;
      if (previous && readPending(submissionStorageKey(previous.taskId))) {
        openResult(previous.sessionId, previous.taskId);
        return;
      }
      if (
        cause instanceof WorkspaceError &&
        cause.safe.apiCode === 'service_not_ready' &&
        receipt.current.packagePending
      ) {
        // Explicit pause before dispatch. The accepted order and quote remain unchanged.
        record({ packagePending: undefined });
      }
      if (cause instanceof WorkspaceError && cause.safe.apiCode === 'price_changed') {
        setOldPrice(currentQuote?.totalMinor);
        credits.refresh();
      }
      setError(chargeError(cause, currentQuote?.totalMinor, credits.wallet));
    } finally {
      lock.current = false;
      if (alive.current) setBusy('');
    }
  }
  const summary =
    form.tool === 'apparel-catalog'
      ? count + ' 张 AI 图' + (withSize ? ' + 1 张免费尺码图' : '')
      : form.tool === 'detail' && form.detail.advanced
        ? count / 2 + ' 个模块 × 桌面与移动两版 · ' + count + ' 张'
        : count + ' 张';
  const emptyPlan = !count && !free && !packages && !creation;
  const button =
    busy ||
    (creation
      ? '恢复已保存的方案'
      : free
        ? '免费导出尺码信息图'
        : packages
          ? !order?.planning
            ? '生成整套策划'
            : '确认整套出图'
          : emptyPlan
            ? '确认生成'
            : '确认生成 ' + count + (form.tool === 'apparel-catalog' ? ' 张 AI 图' : ' 张'));
  const packageOption = canSwitch && (
    <label className={s.inline}>
      <input
        type="checkbox"
        checked={packages}
        disabled={!!busy || !!storageError}
        onChange={() => {
          record({ packageRecovery: undefined, packagePending: undefined });
          setOffer(undefined);
          receive(undefined);
          change((d) => ({ ...d, detail: { ...d.detail, package: !packages } }));
        }}
      />
      使用整套报价（含分析和策划）
    </label>
  );
  const needsDescription =
    form.tool === 'detail' &&
    !packages &&
    !creation &&
    !busy &&
    !saved &&
    !pending &&
    !storageError &&
    !conflict &&
    !form.description.trim() &&
    idsFor(form, 'product').length > 0;
  const showShortage =
    insufficient && !problem && !pending && !creation && !saved && !storageError && !conflict && !busy;
  const footer =
    showShortage && currentQuote && credits.wallet ? (
      <>
        <div className={s.shortage} role="alert">
          <Coins size={20} />
          <strong>积分不足</strong>
          <span>{shortage(currentQuote.totalMinor, credits.wallet.availableMinor)}</span>
          <small>{summary} · 已保留填写内容，调整方案后可重新确认。</small>
        </div>
        <div className={s.inline}>
          <Link className={s.secondary} href="/account">
            积分明细
          </Link>
          <button
            type="button"
            className={s.primary}
            onClick={() => {
              const option = document.querySelector<HTMLElement>(
                '#editor-top [data-adjust-price="true"]:enabled',
              );
              option?.focus({ preventScroll: true });
              option?.scrollIntoView?.({ block: 'center', inline: 'nearest' });
            }}
          >
            调整方案
          </button>
        </div>
      </>
    ) : (
      <>
        <div className={s.total}>
          {emptyPlan && problem ? (
            <strong className={s.planWarning} role="status">
              <CircleAlert size={18} />
              {problem}
            </strong>
          ) : free ? (
            <strong className={s.free}>免费 · 0 积分</strong>
          ) : packages ? (
            <strong>
              {activeBudget
                ? '整套最高冻结 ' + formatCredits(activeBudget.totalMinor) + ' 积分'
                : '请先查看整套报价'}
            </strong>
          ) : (
            <>
              <Coins size={20} />
              <strong aria-live="polite">
                {total ? '预计 ' + total + ' 积分' : count ? '正在获取报价…' : '待选择图片'}
              </strong>
              {count > 0 && (
                <small>
                  {summary}
                  {unit && !withSize && form.tool !== 'detail' && ' × ' + unit + ' 积分/张'}
                </small>
              )}
            </>
          )}
          {problem && !creation && !emptyPlan && (
            <small className={s.reason} role="status">
              {problem}
            </small>
          )}
        </div>
        <div className={s.inline}>
          {order?.taskId ? (
            <Link className={s.primary} href={sessionHref(order.sessionId, order.taskId, 'results')}>
              查看整套图片
            </Link>
          ) : packages &&
            !creation &&
            (!order?.review || waiting || packageNeedsReview(order) || order.settled) ? (
            <button
              type="button"
              className={s.secondary}
              onClick={() => document.getElementById('package-panel')?.scrollIntoView({ block: 'start' })}
            >
              {orderLocked ? '查看原订单' : '前往整套报价'}
            </button>
          ) : pending && form.sessionId ? (
            <Link className={s.primary} href={sessionHref(form.sessionId, taskId, 'results')}>
              核对原请求
            </Link>
          ) : needsDescription ? (
            <button
              type="button"
              className={s.primary}
              onClick={() => document.getElementById('product-description')?.focus()}
            >
              补充商品描述
            </button>
          ) : (
            <button
              type="button"
              className={s.primary}
              aria-busy={!!busy}
              disabled={actionBlocked}
              onClick={() => void submit()}
              title={problem}
            >
              {free ? <Download size={17} /> : <Sparkles size={17} />}
              {button}
            </button>
          )}
        </div>
        {error && (
          <div className={s.reason} role="alert">
            {error} {oldPrice !== undefined && total && '最新报价 ' + total + ' 积分。'}
            {conflict && taskId && form.sessionId && (
              <Link className={s.link} href={sessionHref(form.sessionId, taskId, 'results')}>
                重新读取任务
              </Link>
            )}
          </div>
        )}
      </>
    );
  return (
    <Shell title={toolFor(form.tool)!.title} area={form.tool} onNew={onNew} editor footer={footer}>
      <div className={s.editorPage} id="editor-top">
        <small className={s.mobileNote}>{draftNotice}</small>
        {form.notice && <Notice level={form.noticeLevel ?? 'success'} text={form.notice} />}
        {storageError && <Notice text={storageError} retry={check} level="danger" />}
        {!packages && !free && credits.error && (
          <Notice text={credits.error} retry={credits.refresh} level="danger" />
        )}
        {uploads.notice && <Notice text={uploads.notice} />}
        {creation && (
          <Notice text={'正在核对原方案，恢复仅保存方案，不会重新扣费。请求编号 ' + creation.requestId} />
        )}
        {pending && <Notice text={'结果仍在核对，请勿重复生成。请求编号 ' + pending.requestId} />}
        {saved && !pending && !packages && (
          <div className={s.notice}>
            已保留版本 {saved.revision}，核对报价后再确认。
            <button
              type="button"
              className={s.link}
              disabled={!!busy || conflict}
              onClick={() => {
                change((d) => ({
                  ...d,
                  taskId: saved.taskId,
                  revision: saved.revision,
                  sessionId: saved.sessionId,
                }));
                record({ saved: undefined });
                setError('');
                setOldPrice(undefined);
              }}
            >
              调整方案
            </button>
          </div>
        )}
        <fieldset
          disabled={!!busy || !!saved || !!creation || !!pending || orderLocked || conflict}
          className={s.editorGrid}
          data-tool={form.tool}
          data-mode={form.tool === 'product-set' ? form.set.mode : undefined}
        >
          <FormFields
            form={form}
            change={change}
            uploads={uploads}
            total={packages ? undefined : total}
            unit={unit}
            onMode={changeMode}
            packageOption={packageOption}
          />
        </fieldset>
        {packages && (
          <fieldset id="package-panel" disabled={!!busy || !!storageError || !!pending} className={s.paper}>
            {waiting && <Notice text="结果仍在核对。请恢复订单状态，不要重复提交。" />}
            <Order
              state={state}
              order={order}
              onOrder={receive}
              onQuote={setOffer}
              availableMinor={credits.wallet?.availableMinor}
              waiting={waiting}
            />
          </fieldset>
        )}
      </div>
    </Shell>
  );
}
