import { CreativeTextField } from './CreativeTextField';
import { useEffect, useRef, useState } from 'react';
import {
  WorkspaceError,
  formatCredits,
  packageNeedsReview,
  packageOrderViewSchema,
  packageQuoteResponseSchema,
  packageRequestSchema,
  type PackageOrderView,
  type PackageQuoteView,
} from '@zimage/domain';
import {
  defaultPackageClient,
  packageRecoverySchema,
  type PackageRecovery,
  type PackageClient,
} from '@/gateways/commerce-package-gateway';
import { notifyCreditsChanged } from '@/gateways/credit-events';
import { CommerceAnalysisPanel } from './CommerceAnalysisPanel';
interface Props {
  fingerprint: string;
  reviewMatches?: boolean;
  recovery?: unknown;
  order?: unknown;
  initialName?: string;
  client?: PackageClient;
  context?: { platform?: string; region?: string; language?: string };
  prepare: () => Promise<unknown>;
  onRecovery: (recovery: PackageRecovery) => void;
  onOrder: (order: PackageOrderView | undefined) => void;
  onConfirmed: (facts: string, style: string, name: string, order: PackageOrderView) => void;
  onResume: (order: PackageOrderView) => void;
  onQuote?: (quote?: PackageQuoteView) => void;
  availableMinor?: number;
  awaitingReceipt?: boolean;
}
export function CommercePackagePanel(props: Props) {
  const client = props.client ?? defaultPackageClient,
    callbacks = useRef(props);
  useEffect(() => {
    callbacks.current = props;
  }, [props]);
  const parsed = packageRecoverySchema.safeParse(props.recovery),
    recovery = parsed.success ? parsed.data : undefined;
  const value = packageOrderViewSchema.safeParse(props.order),
    order = value.success ? value.data : undefined;
  const [quote, setQuote] = useState<PackageQuoteView>(),
    [available, setAvailable] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [name, setName] = useState(props.initialName ?? '');
  const accepting = useRef(false);
  const [expiredTotal, setExpiredTotal] = useState<number>();
  const invalidRecovery = props.recovery != null && !parsed.success;
  const matches =
    props.reviewMatches !== false &&
    Boolean(recovery && (recovery.resumeFingerprint ?? recovery.fingerprint) === props.fingerprint);
  const write = (r: PackageRecovery) => callbacks.current.onRecovery(r);
  const commit = (o: PackageOrderView, r: PackageRecovery) => {
    write({ ...r, orderId: o.id });
    callbacks.current.onOrder(o);
    notifyCreditsChanged();
    if (o.review) setName(o.review.name);
  };
  useEffect(() => {
    let live = true;
    void client.available().then((enabled) => {
      if (live) setAvailable(enabled);
    });
    const r = recovery;
    if (!accepting.current && (r?.orderId || (r?.quoteId && r.acceptAttempted)))
      void client
        .read(r.orderId ? { orderId: r.orderId } : { quoteId: r.quoteId })
        .then((raw) => {
          if (!live) return;
          const o = packageOrderViewSchema.parse(raw);
          write({ ...r, orderId: o.id });
          callbacks.current.onOrder(o);
          if (o.review) setName(o.review.name);
          notifyCreditsChanged();
        })
        .catch(() => {
          /* A lost accept response is recovered by the explicit read button. */
        });
    return () => {
      live = false;
    };
    // Request identities are persisted before these dependencies change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, recovery?.orderId, recovery?.quoteId, recovery?.acceptAttempted]);
  const act = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : '订单操作失败，原记录已保留。');
    } finally {
      setBusy(false);
    }
  };
  const analyzed = async (o: PackageOrderView, r: PackageRecovery) => {
    if ((r.resumeFingerprint ?? r.fingerprint) !== callbacks.current.fingerprint)
      throw Error('图片或设置已变化，请恢复原订单或取消后重新报价。');
    const result = packageOrderViewSchema.parse(
      await client.post({ action: 'analyze', orderId: o.id, references: o.references }),
    );
    commit(result, r);
    if (!result.analysis) throw Error('分析尚未完成，请恢复原订单，不要重复购买。');
    return result.analysis;
  };
  const budget = order?.quote ?? quote;
  const reviewing = Boolean(order && !order.settled && (packageNeedsReview(order) || props.awaitingReceipt));
  const short =
    !!quote && !order && props.availableMinor !== undefined && props.availableMinor < quote.totalMinor;
  const canEdit = !!order && !order.settled && !reviewing && !order.taskId;
  return (
    <section aria-label="整套A+订单">
      <h3>
        整套 A+ ·{' '}
        {order?.review ? '资料已确认' : order?.analysis ? '请核实商品资料' : order ? '图片分析' : '确认预算'}
      </h3>
      {!order && <p>报价包含图片分析和整套策划。先确认预算，再核实商品资料，最后确认出图。</p>}
      {!available && <p>整套服务暂未开放。已有订单仍可恢复或取消。</p>}
      {invalidRecovery && <p role="alert">订单缓存无法读取，请先核对账户记录，暂不创建新订单。</p>}
      {(!order || order.settled) && (
        <button
          data-primary={!quote || !matches}
          type="button"
          disabled={
            busy ||
            !available ||
            invalidRecovery ||
            Boolean(!order && (recovery?.acceptAttempted || recovery?.orderId))
          }
          onClick={() =>
            void act(async () => {
              const prepared = (await callbacks.current.prepare()) as Record<string, unknown>;
              const r: PackageRecovery = {
                fingerprint: callbacks.current.fingerprint,
                quoteRequestId: crypto.randomUUID(),
                acceptRequestId: crypto.randomUUID(),
                references: prepared.references as PackageRecovery['references'],
              };
              write(r);
              callbacks.current.onOrder(undefined);
              setQuote(undefined);
              callbacks.current.onQuote?.(undefined);
              const request = packageRequestSchema.parse({
                ...prepared,
                action: 'quote',
                requestId: r.quoteRequestId,
              });
              const q = packageQuoteResponseSchema.parse(await client.post(request));
              write({ ...r, quoteId: q.id });
              setQuote(q);
              callbacks.current.onQuote?.(q);
            })
          }
        >
          查看整套最高费用
        </button>
      )}
      {expiredTotal !== undefined && !order && (
        <p role="status">
          原报价 {formatCredits(expiredTotal)} 积分已失效。
          {quote ? '请核对以下最新报价。' : '请重新查看整套最高费用。'}
        </p>
      )}
      {budget && (
        <p data-budget>
          共 {budget.outputCount} 张 · 最高冻结 {formatCredits(budget.totalMinor)} 积分 · 有成功图片最低{' '}
          {formatCredits(budget.minimumMinor)} 积分
        </p>
      )}
      {budget && (
        <details>
          <summary>计费说明与明细</summary>
          <p>{budget.rule}</p>
          {budget?.settlementMode === 'fixed_images' && (
            <ul aria-label="本单固定图片单价">
              {budget.imagePrices.map((p) => (
                <li key={p.key}>
                  {budget.imageModel} · {budget.imageResolution} · {p.module} · {p.spec}：
                  {formatCredits(p.amountMinor)} 积分/张
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
      {order?.costReviewReason && (
        <p role="status">后台供应商用量或成本估值待核对，本单售价仍按已确认图片单价处理。</p>
      )}
      {short && quote && (
        <p role="alert">
          需要 {formatCredits(quote.totalMinor)}，可用 {formatCredits(props.availableMinor!)}，还差{' '}
          {formatCredits(quote.totalMinor - props.availableMinor!)} 积分。<a href="/account">积分明细</a>
        </p>
      )}
      {quote && !order && !matches && <p role="status">图片或设置有变化，请重新查看整套最高费用。</p>}
      {quote && !order && !recovery?.acceptAttempted && (
        <button
          type="button"
          data-primary
          disabled={busy || short || !available || !matches || !recovery}
          onClick={() =>
            void act(async () => {
              if (!recovery?.acceptRequestId || recovery.orderId || recovery.quoteId !== quote.id)
                throw Error('请先查看预算。');
              if (Date.parse(quote.expiresAt) <= Date.now())
                throw Error('整套报价已过期，请重新查看最高费用。');
              const r = { ...recovery, acceptAttempted: true };
              write(r);
              let o: PackageOrderView;
              accepting.current = true;
              try {
                o = packageOrderViewSchema.parse(
                  await client.post({
                    action: 'accept',
                    quoteId: quote.id,
                    requestId: recovery.acceptRequestId,
                    totalMinor: quote.totalMinor,
                  }),
                );
              } catch (cause) {
                // Only an explicit refusal before reservation may invalidate this pair.
                // A missing response or a failed later stage must retain its receipt.
                if (
                  cause instanceof WorkspaceError &&
                  ['price_changed', 'quota_exceeded', 'insufficient_credits', 'service_not_ready'].includes(
                    cause.safe.apiCode ?? '',
                  )
                ) {
                  write({ ...recovery, quoteId: undefined, acceptAttempted: false });
                  if (cause.safe.apiCode === 'price_changed') setExpiredTotal(quote.totalMinor);
                  setQuote(undefined);
                  callbacks.current.onQuote?.(undefined);
                  notifyCreditsChanged();
                }
                throw cause;
              } finally {
                accepting.current = false;
              }
              commit(o, r);
              if (
                !o.analysis &&
                !packageNeedsReview(o) &&
                o.stages.find((s) => s.key === 'analysis')?.status === 'pending'
              )
                await analyzed(o, { ...r, orderId: o.id });
            })
          }
        >
          确认预算并分析
        </button>
      )}
      {order && !matches && !order.settled && (
        <>
          <p role="alert">当前图片或设置与原订单不同，新的付费操作已阻止。</p>
          <button type="button" disabled={busy} onClick={() => props.onResume(order)}>
            恢复原订单的图片与设置
          </button>
        </>
      )}
      {recovery && (recovery.orderId || (recovery.quoteId && recovery.acceptAttempted)) && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void act(async () => {
              const o = packageOrderViewSchema.parse(
                await client.read(
                  recovery.orderId ? { orderId: recovery.orderId } : { quoteId: recovery.quoteId },
                ),
              );
              commit(o, recovery);
            })
          }
        >
          恢复订单状态
        </button>
      )}
      {reviewing && <p role="status">原订单正在核对，请只刷新订单状态，不要重新购买。</p>}
      {order && canEdit && !order.stages.some((s) => s.kind === 'image' && s.generationId) && (
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void act(async () => {
              if (!recovery) return;
              commit(
                packageOrderViewSchema.parse(await client.post({ action: 'cancel', orderId: order.id })),
                recovery,
              );
            })
          }
        >
          取消未出图订单并退回预算
        </button>
      )}
      {order?.billingReviewReason && <p role="alert">供应商用量待核对，暂不继续付费操作。</p>}
      {order && (
        <p>
          已扣 {formatCredits(order.settled ? order.settlement.captureMinor : 0)} · 已退{' '}
          {formatCredits(order.settled ? order.settlement.releaseMinor : 0)} · 待核对或仍冻结{' '}
          {formatCredits(order.settled ? order.settlement.pendingMinor : order.quote.totalMinor)} 积分
        </p>
      )}
      {!order && recovery?.acceptAttempted && (
        <p role="status">
          订单结果仍在核对，请恢复订单状态，勿重复购买。{recovery.quoteId && '报价编号 ' + recovery.quoteId}
        </p>
      )}
      {canEdit && order?.review && (
        <details>
          <summary>已确认的商品资料</summary>
          <b>{order.review.name}</b>
          <p>{order.review.facts}</p>
          <p>{order.review.styleSummary}</p>
        </details>
      )}
      {canEdit && !order?.review && (
        <>
          <CreativeTextField
            field="name"
            workbench
            allowOptimization={false}
            label="确认商品名称"
            context="商品名称"
            value={order?.review?.name ?? name}
            maxLength={160}
            disabled={busy || Boolean(order?.review)}
            onChange={setName}
          />
          <CommerceAnalysisPanel
            once
            key={(order?.id ?? 'new') + (order?.analysis ? ':analyzed' : ':pending')}
            signature={props.fingerprint}
            initialSignature={recovery?.resumeFingerprint ?? recovery?.fingerprint}
            initialResult={order?.analysis}
            initialFacts={order?.review?.facts}
            initialStyle={order?.review?.styleSummary}
            confirmed={Boolean(order?.review)}
            disabled={busy || !available || !order || !matches || Boolean(order?.billingReviewReason)}
            notice="核实观察结果，删除无法确认的信息，再继续策划。"
            onAnalyze={async () => {
              if (!order || !recovery) throw Error('请先确认整套最高预算。');
              return analyzed(order, recovery);
            }}
            onConfirm={async (facts, style) => {
              if (!order || !recovery || !matches) throw Error('请先恢复原订单。');
              if (!name.trim()) throw Error('请填写确认商品名称。');
              const o = packageOrderViewSchema.parse(
                await client.post({
                  action: 'confirm',
                  orderId: order.id,
                  references: order.references,
                  name: name.trim(),
                  facts,
                  styleSummary: style,
                  ...props.context,
                }),
              );
              commit(o, recovery);
              props.onConfirmed(facts, style, name.trim(), o);
            }}
          />{' '}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
