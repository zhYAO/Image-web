'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert, Coins, Download, Sparkles } from 'lucide-react';
import {
  WorkspaceError,
  formatCredits,
  imageCreditItem,
  selectedSetImage,
  packageNeedsReview,
  packageOrderViewSchema,
  type PackageQuoteView,
  type CommerceGateway,
  type CommercePlan,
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
import { type Form, type Recovery, idsFor, sizePhotoId, usesPhoto } from './draft';
import { toolFor, draftNotice } from './tools';
import { outputCount, buildPlan, formProblem, includesSizing } from './plans';
import { type EnsureSession, messageOf, useUploads } from './uploads';
import { draftLink, persistForm, forgetForm } from './storage';
import { ProductGroups, groupQuote, Siblings } from './ProductGroups';
import { needsSplit, splitProducts, groupProblem, supportsFirstProof } from './groups';
import { useSampleReports } from './useSampleReports';
import { RetouchOptions } from './RetouchOptions';
import { hasUnconfirmedView, needsGarmentComparison } from './retouch-order';
import { useRetouch } from './useRetouch';
import { DirectionReview } from './DirectionReview';
import { useDraft } from './useDraft';
import { chargeableSlots, chargeError, formItems, quote, shortage } from './billing';
import { originalBlob, renderSize, saveFile } from './sizing';
import s from './workbench.module.css';

export type Navigate = (href: string, replace?: boolean) => void;
export type EditorProps = {
  routeMode?: SetMode;
  linkedDraftId?: string;
  newUpload?: boolean;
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
  newUpload = false,
}: EditorProps) {
  const state = useDraft(owner, initial);
  const { form, current, change, alive, recovery, receipt, record, complete, storageError, check } = state;
  const { saved, creation, packageRecovery } = recovery;
  const credits = useCredits();
  const access = useRetouch(owner, gateway);
  const mayBuyProof = !!(access?.enabled && access.submit);
  const uploads = useUploads(
    gateway,
    current,
    change,
    ensureSession,
    newUpload && !linkedDraftId && mayBuyProof && !storageError && !Object.keys(recovery).length,
  );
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
  const split = needsSplit(form);
  const grouped = split ? groupQuote(form, credits.catalog) : undefined;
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
  const reports = useSampleReports(
    form,
    change,
    gateway,
    !!creation || !!saved || orderLocked || !!busy,
    owner,
    current,
  );
  const incompatible = (count > 0 || split) && form.retouchMode === 'first' && !supportsFirstProof(form);
  const preview = useMemo(() => {
    const problem = formProblem(form);
    if (problem || !outputCount(form)) return { problem };
    if (incompatible) return { problem: '请恢复全貌首图或选择直接用原片。' };
    try {
      return { plan: buildPlan(form, packages ? order : undefined) };
    } catch (cause) {
      // A failed proof must not turn into a purchasable base order.
      // Keep the latter only to explain what the other radio choices support.
      let base: CommercePlan | undefined;
      if (form.retouchMode && !packages) {
        try {
          base = buildPlan({ ...form, retouchMode: undefined });
        } catch {
          /* incomplete base as well */
        }
      }
      return { base, problem: messageOf(cause, '请核对分镜要求与原图。') };
    }
  }, [form, order, packages, incompatible]);
  const goal = preview.plan?.retouch?.goal ?? preview.plan;
  const changed = preview.plan && !packages ? chargeableSlots(form, preview.plan) : undefined;
  const savingOnly = !!changed && changed.length === 0;
  // This is a local visual check, never an authorization to submit or adopt.
  // A new draft, edit or reload needs a fresh look at the actual photograph.
  const [checkedSource, setCheckedSource] = useState<CommercePlan>();
  const checkSource =
    (hasUnconfirmedView(preview.plan) || (preview.plan && needsGarmentComparison(preview.plan))) &&
    !preview.plan?.retouch?.approvedOriginalIds &&
    !split &&
    !savingOnly &&
    !creation &&
    !saved;
  const verified = checkedSource === preview.plan;
  const problem =
    (!free && form.retouchMode && gateway.retouchAccess && !access ? '正在核对美化权限…' : undefined) ??
    (!free && form.retouchMode && !mayBuyProof
      ? '先美化尚未开放或已暂停，可切换为直接用原片。'
      : undefined) ??
    preview.problem ??
    (reports.pending && !saved && !orderLocked ? '请先核对样品观察。' : undefined) ??
    (checkSource && !verified ? '请在商品展示方式中核对可见面与遮挡。' : undefined);
  const items =
    changed && preview.plan
      ? preview.plan.slots
          .filter((s) => changed.includes(s.id))
          .map((s) => imageCreditItem({ ...s, count: 1 }))
      : form.retouchMode && !preview.plan
        ? []
        : formItems(form);
  const paidCount = items.length;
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
        (!free && !savingOnly && !packages && (!currentQuote || !credits.wallet || insufficient)) ||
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
        const blob = await renderSize(form.apparel, await originalBlob(gateway, sizePhotoId(form)!));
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
      const billing = packages || savingOnly ? undefined : credits.confirm(items);
      if (
        !packages &&
        !savingOnly &&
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
        const plan = preview.plan ?? buildPlan(form, packages ? order : undefined);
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
      if (
        changed &&
        (task.slots.length !== preview.plan?.slots.length ||
          task.slots.some(
            (s, i) =>
              s.id !== preview.plan?.slots[i]?.id ||
              (!changed.includes(s.id) && !selectedSetImage(task, s.id)),
          ))
      ) {
        throw Error('可沿用的选图已经变化。本次未下单，请调整方案并重新核对。');
      }
      if (savingOnly) {
        finish(task);
        return;
      }
      const result = await submitCommerceOnce(gateway, task, billing, form.taskId ? changed : undefined);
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
            : savingOnly
              ? '免费保存并查看'
              : form.retouchMode
                ? '确认美化 1 张'
                : '确认生成 ' + paidCount + (form.tool === 'apparel-catalog' ? ' 张 AI 图' : ' 张'));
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
          change((d) => ({ ...d, retouchMode: undefined, detail: { ...d.detail, package: !packages } }));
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
  const proofCost = !count
    ? undefined
    : form.retouchMode === 'reference'
      ? '本次仅美化 1 张，整套另行确认'
      : form.retouchMode === 'first'
        ? count > 1
          ? '本次仅美化 1 张，余图另行确认'
          : '本次仅美化 1 张，计入成品'
        : undefined;
  const showShortage =
    !split &&
    insufficient &&
    !problem &&
    !pending &&
    !creation &&
    !saved &&
    !storageError &&
    !conflict &&
    !busy;
  function separate() {
    if (
      lock.current ||
      reports.pending ||
      orderLocked ||
      pending ||
      creation ||
      saved ||
      storageError ||
      form.taskId
    )
      return;
    const created: Form[] = [];
    try {
      if (incompatible) return;
      const children = splitProducts(current.current);
      for (const child of children) {
        persistForm(owner, child);
        created.push(child);
      }
      complete();
      navigate(draftLink(children[0]!), true);
    } catch (cause) {
      for (const child of created) {
        try {
          forgetForm(owner, child);
        } catch {
          /* unsent drafts are safe to keep */
        }
      }
      setError(messageOf(cause));
    }
  }
  const footer =
    grouped && !creation && !saved && !pending && !orderLocked ? (
      <>
        <div className={s.total}>
          <strong>
            {grouped.groups.length} 件商品 · 共 {grouped.count} 张 ·{' '}
            {grouped.total === undefined ? '等待报价' : '预计 ' + formatCredits(grouped.total) + ' 积分'}
          </strong>
          <small>
            {form.taskId
              ? '调整已有任务请保留一个商品，其他款请新建。'
              : '按张估价，各商品分别确认。拆分免费，整套优惠需单独报价。'}
          </small>
          {error && (
            <small className={s.reason} role="alert">
              {error}
            </small>
          )}
        </div>
        <button
          type="button"
          className={s.primary}
          onClick={separate}
          disabled={
            !!busy ||
            reports.pending ||
            !!storageError ||
            incompatible ||
            !!groupProblem(form) ||
            !!form.taskId ||
            form.photos.some((p) => usesPhoto(form, p) && (!p.id || !!p.error))
          }
        >
          拆分为 {grouped.groups.length} 份草稿
        </button>
      </>
    ) : showShortage && currentQuote && credits.wallet ? (
      <>
        <div className={s.shortage} role="alert">
          <Coins size={20} />
          <strong>积分不足</strong>
          <span>
            {proofCost && proofCost + '。'}
            {shortage(currentQuote.totalMinor, credits.wallet.availableMinor)}
          </span>
          <small>{!proofCost && summary + ' · '}已保留填写内容，调整方案后可重新确认。</small>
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
          ) : savingOnly ? (
            <strong className={s.free}>沿用已选原画 · 0 积分</strong>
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
                {total
                  ? '预计 ' + total + ' 积分'
                  : count && form.retouchMode && !preview.plan
                    ? '方案确认后核价'
                    : count
                      ? '正在获取报价…'
                      : '待选择图片'}
              </strong>
              {count > 0 && (
                <small>
                  {proofCost ??
                    (changed && paidCount < count
                      ? '本次 ' + paidCount + ' 张，沿用 ' + (count - paidCount) + ' 张'
                      : summary)}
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
        <Siblings owner={owner} family={form.family} except={form.id} />
        {form.notice && <Notice level={form.noticeLevel ?? 'success'} text={form.notice} />}
        {storageError && <Notice text={storageError} retry={check} level="danger" />}
        {!savingOnly && !packages && !free && credits.error && (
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
          <legend className={s.srOnly}>商品资料与出图要求</legend>
          <FormFields
            form={form}
            change={change}
            uploads={uploads}
            plan={reports.pending || split ? undefined : goal}
            total={packages ? undefined : total}
            unit={unit}
            onMode={changeMode}
            packageOption={packageOption}
          />
        </fieldset>
        {!packages &&
          (access?.enabled || form.retouchMode || form.backgroundOnly) &&
          idsFor(form, 'product').length > 0 && (
            <fieldset
              className={s.paper}
              disabled={!!busy || !!saved || !!creation || !!pending || orderLocked || conflict}
            >
              <legend className={s.srOnly}>美化与款色确认</legend>
              <RetouchOptions
                gateway={gateway}
                form={form}
                change={change}
                plan={preview.plan}
                catalog={credits.catalog}
                basePlan={preview.base}
                available={mayBuyProof}
                split={split}
                sourceCheck={
                  checkSource
                    ? {
                        verified,
                        update: (v) => setCheckedSource(v ? preview.plan : undefined),
                      }
                    : undefined
                }
              />
            </fieldset>
          )}
        {form.tool !== 'apparel-catalog' && form.photos.length > 0 && (
          <fieldset
            className={s.paper}
            disabled={!!busy || !!saved || !!creation || !!pending || orderLocked || conflict}
          >
            <legend className={s.srOnly}>商品归属与分镜</legend>
            <ProductGroups form={form} change={change} catalog={credits.catalog} gateway={gateway} />
            <DirectionReview
              form={form}
              change={change}
              plan={split ? undefined : goal}
              reports={reports}
              grouped={split}
            />
            {preview.problem && form.orientation && form.orientation !== 'auto' && (
              <button
                type="button"
                className={s.link}
                onClick={() => change((d) => ({ ...d, orientation: 'auto' }))}
              >
                恢复按原图和描述判断朝向
              </button>
            )}
          </fieldset>
        )}
        {packages && (!split || orderLocked) && (
          <fieldset
            id="package-panel"
            disabled={
              !!busy ||
              !!storageError ||
              !!pending ||
              (reports.pending && !orderLocked && !packageRecovery?.orderId)
            }
            className={s.paper}
          >
            <legend className={s.srOnly}>整套订单与费用</legend>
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
