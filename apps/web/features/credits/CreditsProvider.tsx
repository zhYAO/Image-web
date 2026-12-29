"use client";

import { CommercePackageRecoveryList } from '@/features/commerce/CommercePackageRecoveryList';
import r from "@/features/workspace/records.module.css";
import s from "@/features/account/account.module.css";
import { ContentDialog } from '@/features/controls/NativeControls';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import Link from "next/link";

import { ChevronRight, Coins, Info } from "lucide-react";
import {
  IMAGE_PROVIDER_CAPABILITIES,
  isActiveChatModel,
  formatCredits,
  quoteCredits,
  type CreditCatalog,
  type CreditConfirmation,
  type CreditItem,
  type CreditLedger,
  type CreditWallet,
} from "@zimage/domain";
import { getWorkspaceGateway } from "@/gateways";
import { useAuthStatus } from "@/features/auth/AuthStatusProvider";

type CreditState = {
  present: boolean;
  catalog?: CreditCatalog;
  wallet?: CreditWallet;
  error?: string;
  refresh: () => void;
  confirm: (items: CreditItem[]) => CreditConfirmation | undefined;
  remember: (taskId: string, quote?: CreditConfirmation) => void;
  recalled: (taskId: string) => CreditConfirmation | undefined;
};
const Context = createContext<CreditState>({
  present: false,
  refresh: () => {},
  confirm: () => undefined,
  remember: () => {},
  recalled: () => undefined,
});
export const useCredits = () => useContext(Context);
export function CreditsProvider({ children }: { children: ReactNode }) {
  const { ownerId } = useAuthStatus();
  return <OwnerCreditsProvider key={ownerId}>{children}</OwnerCreditsProvider>;
}
function OwnerCreditsProvider({ children }: { children: ReactNode }) {
  const { status } = useAuthStatus();
  const [catalog, setCatalog] = useState<CreditCatalog>();
  const [wallet, setWallet] = useState<CreditWallet>();
  const [error, setError] = useState<string>();
  const saved = useRef(new Map<string, CreditConfirmation>());
  const epoch = useRef(0);
  const inFlight = useRef(false);
  const invalidated = useRef(false);
  const lastChecked = useRef(0);
  const refreshRef = useRef<() => void>(() => {});
  const refresh = useCallback(() => {
    if (inFlight.current || document.visibilityState === 'hidden') {
      invalidated.current = true;
      return;
    }
    invalidated.current = false;
    const current = ++epoch.current;
    if (status !== "authorized") {
      setWallet(undefined);
      setCatalog(undefined);
      return;
    }
    const gateway = getWorkspaceGateway();
    if (!gateway.getCreditCatalog || !gateway.getCreditWallet) return;
    inFlight.current = true;
    void Promise.allSettled([
      gateway.getCreditCatalog(),
      gateway.getCreditWallet(),
    ]).then(([prices, balance]) => {
      if (epoch.current !== current) return;
      setCatalog(prices.status === "fulfilled" ? prices.value : undefined);
      setWallet(balance.status === "fulfilled" ? balance.value : undefined);
      setError(
        prices.status === "rejected" || balance.status === "rejected"
          ? "积分服务暂不可用，请稍后刷新。"
          : undefined,
      );
    }).finally(() => {
      if (epoch.current !== current) return;
      inFlight.current = false;
      lastChecked.current = Date.now();
      if (invalidated.current) refreshRef.current();
    });
  }, [status]);
  useEffect(() => { refreshRef.current = refresh; }, [refresh]);
  useEffect(() => {
    let active = true;
    const requestEpoch = epoch;
    void Promise.resolve().then(() => {
      if (active) refresh();
    });
    const changed = () => refresh();
    const visible = () => {
      if (document.visibilityState === 'visible' && (invalidated.current || Date.now() - lastChecked.current > 1000)) refresh();
    };
    window.addEventListener("zimage:credits-changed", changed);
    window.addEventListener("focus", visible);
    document.addEventListener('visibilitychange', visible);
    const timer = window.setInterval(visible, 300_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      requestEpoch.current++;
      inFlight.current = false;
      window.removeEventListener("zimage:credits-changed", changed);
      window.removeEventListener("focus", visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [refresh]);
  const confirm = useCallback(
    (items: CreditItem[]) => {
      if (catalog?.enabled === false) return undefined;
      if (error || !catalog || !wallet)
        throw new Error(error ?? "正在获取积分报价，请稍后再试。");
      const quote = quoteCredits(catalog, items);
      // The server checks new spending atomically. A retry may already own a
      // reservation, so low available balance must not prevent its recovery.
      return { version: quote.version, totalMinor: quote.totalMinor, ...(quote.rateVersion?{rateVersion:quote.rateVersion}:{}) };
    },
    [catalog, wallet, error],
  );
  return (
    <Context.Provider
      value={{
        present: true,
        catalog: status === "authorized" ? catalog : undefined,
        wallet: status === "authorized" ? wallet : undefined,
        error,
        refresh,
        confirm,
        remember: (id, quote) => {
          if (quote) saved.current.set(id, quote);
        },
        recalled: (id) => saved.current.get(id),
      }}
    >
      {children}
    </Context.Provider>
  );
}
export function CreditFee({ items, compact = false, quoteOnly = false }: {
  items: CreditItem[];
  compact?: boolean;
  /** For inline choices inside another button. Never render links or controls here. */
  quoteOnly?: boolean;
}) {
  const state = useCredits();
  if (!state.present) return null;
  if (state.catalog?.enabled === false)
    return <small className="credit-fee">积分计费尚未启用</small>;
  if (state.error || !state.catalog || !state.wallet)
    return (
      <small className="credit-fee">
        {state.error ?? "正在获取积分报价…"}{" "}
        {!quoteOnly && <button type="button" onClick={state.refresh}>
          刷新
        </button>}
      </small>
    );
  let quote;
  try {
    quote = quoteCredits(state.catalog, items);
  } catch {}
  if (!quote) return <small className="credit-fee">当前规格报价暂不可用</small>;
  if (quoteOnly) return <small className="credit-fee">{formatCredits(quote.totalMinor)} 积分</small>;
  return (
    <small className="credit-fee" title={compact ? "按实际输入和输出用量结算，多余积分退回。停止后仍会结算可核实的用量，未知用量待核对。" : undefined}>
      {items[0]?.operation==='chat'&&quote.rateVersion?'最高冻结':'本次'} {formatCredits(quote.totalMinor)} 积分
      {!compact&&items[0]?.operation==='chat'&&quote.rateVersion&&<span> · 按实际输入/输出 token 结算，多余退回；停止后可核实用量照常结算，未知用量待核对。</span>}
      {quote.totalMinor > state.wallet.availableMinor && (
        <>
          {" "}
          · 积分不足，<Link href="/account">查看积分</Link>
        </>
      )}
    </small>
  );
}
function priceLabel(p:CreditCatalog['prices'][number]){
  if(p.billingMode==='usage_capped'){
    const amount=(v:string)=>new Intl.NumberFormat('zh-CN',{maximumFractionDigits:6}).format(Number(v)/1000000000),t=p.tokenTariff;
    return `最高冻结 ${formatCredits(p.unitMinor)} 积分${t?` · 每百万 token：输入 ${amount(t.inputPerMillionNano)} / 缓存输入 ${amount(t.cachedInputPerMillionNano)}${t.cacheWritePerMillionNano?` / 缓存写入 ${amount(t.cacheWritePerMillionNano)}`:''} / 输出 ${amount(t.outputPerMillionNano)} 积分${t.serviceTier==='default'?` · 标准档${t.cacheTtl==='30m'?' · 缓存30分钟':''}`:''}`:''}`;
  }
  return `${p.resolution?`${p.resolution} · `:''}${formatCredits(p.unitMinor)} 积分/${p.operation==='image'?'张':'次'}`;
}
export function ModelCreditPrice({
  operation,
  provider,
  model,
  resolution,
}: {
  operation: CreditItem["operation"];
  provider: string;
  model: string;
  resolution?: string;
}) {
  const { catalog } = useCredits();
  if (!catalog?.enabled) return null;
  const prices = catalog.prices.filter(
    (p) =>
      p.operation === operation &&
      p.provider === provider &&
      p.model === model &&
      (!resolution || p.resolution === resolution),
  );
  return (
    <small className="credit-fee">
      {prices.length
        ? prices
            .map(
              (p) =>
                priceLabel(p),
            )
            .join(" / ")
        : "暂无报价"}
    </small>
  );
}
// A streamed credit display can hydrate after its parent has already fetched.
// Read the same empty snapshot the server rendered until this display hydrates.
const subscribeToHydration = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

function useCreditDisplay(): Pick<CreditState, 'present' | 'catalog' | 'wallet' | 'error'> {
  const state = useCredits();
  const hydrated = useSyncExternalStore(subscribeToHydration, clientSnapshot, serverSnapshot);
  return hydrated ? state : { present: state.present };
}

function Prices({ catalog }: { catalog?: CreditCatalog }) {
  return (
    <>
      <p>预览与保存方案免费。文字优化成功后计费，撤销修改不会退回积分。</p>
      <table className="credit-table">
        <thead>
          <tr>
            <th>模型 / 用途</th>
            <th>积分</th>
          </tr>
        </thead>
        <tbody>
          {catalog?.prices.filter(p => p.operation === 'image'
            ? IMAGE_PROVIDER_CAPABILITIES.some(c => c.provider === p.provider && c.models.some(m => m.id === p.model))
            : isActiveChatModel(p.model)).map((p) => (
            <tr key={`${p.operation}:${p.model}:${p.resolution}`}>
              <td>
                {p.label} ·{" "}
                {p.resolution || (p.operation === "chat" ? "聊天" : "文字优化")}
              </td>
              <td>
                {priceLabel(p)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        提交时冻结，成功后结算，明确失败退回。结果未知时保持冻结，等待核对。每日图片张数额度另行计算。
      </p>
    </>
  );
}
export function CreditBalance() {
  const state = useCreditDisplay();
  const [open, setOpen] = useState(false);
  if (!state.present) return null;
  const balanceLabel = state.wallet
    ? `${formatCredits(state.wallet.availableMinor)} 积分`
    : "积分详情";
  return (
    <>
      <button
        type="button"
        className="credit-balance"
        onClick={() => setOpen(true)}
        aria-label={balanceLabel + " 查看积分与模型价格"}
      >
        <Coins size={16} aria-hidden />
        {balanceLabel}
        <ChevronRight size={14} aria-hidden />
      </button>
      <ContentDialog
        open={open}
        title="我的积分与模型价格"
        footer={null}
        onClose={() => setOpen(false)}
      >
        <p>
          可用 {state.wallet ? formatCredits(state.wallet.availableMinor) : "—"}{" "}
          · 冻结 {state.wallet ? formatCredits(state.wallet.frozenMinor) : "—"}{" "}
          积分
        </p>
        {state.error && <p role="alert">{state.error}</p>}
        <Prices catalog={state.catalog} />
        <Link href="/account">查看积分流水</Link>
      </ContentDialog>
    </>
  );
}
export function CreditAccount() {
  const state = useCreditDisplay();
  const [ledger, setLedger] = useState<CreditLedger>();
  const [limit, setLimit] = useState(5);
  const [detail, setDetail] = useState<CreditLedger["items"][number]>();
  const [showPrices, setShowPrices] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (cursor?: string) => {
    setBusy(true);
    try {
      const data = await getWorkspaceGateway().getCreditLedger?.(cursor);
      if (data)
        setLedger((old) => {
          if (cursor) return { ...data, items: [...(old?.items ?? []), ...data.items] };
          // A balance refresh must not collapse pages the user is reading.
          if (old && old.items.length > data.items.length) {
            const freshIds = new Set(data.items.map(item => item.id));
            return { ...data, items: [...data.items, ...old.items.filter(item => !freshIds.has(item.id))], nextCursor: old.nextCursor };
          }
          return data;
        });
      setError("");
    } catch {
      setError("积分流水加载失败，请重试。");
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (state.wallet) void Promise.resolve().then(() => load());
  }, [state.wallet, load]);
  if (!state.present) return null;
  const labels: Record<string, string> = {
    grant: "赠送",
    reserve: "冻结",
    capture: "消费",
    release: "退回",
    review: "待核对",
  };
  const operations: Record<string, string> = { image: "图片生成", chat: "对话", optimize: "提示词优化" };
  const rows = ledger?.items.slice(0, limit);
  const remaining = ledger && ledger.items.length > limit;
  return (
    <section aria-label="积分账户">
      <div className={s.balances}>
        <section className={s.balance}>
          <h2><Coins size={20} />可用积分</h2>
          <strong>{state.wallet ? formatCredits(state.wallet.availableMinor) : "—"}<small>积分</small></strong>
          <div className={r.actions}>
            <p>可用余额已扣除冻结部分</p>
            <button type="button" onClick={() => setShowPrices(true)}>计费说明 <Info size={15} /></button>
          </div>
        </section>
        <section className={s.balance}>
          <h2>冻结中</h2>
          <strong>{state.wallet ? formatCredits(state.wallet.frozenMinor) : "—"}<small>积分</small></strong>
          <div className={r.actions}>
            <p>累计消费 {state.wallet ? formatCredits(state.wallet.spentMinor) : "—"} 积分</p>
            <Link href="/workspace?view=tasks">查看任务<ChevronRight size={15} /></Link>
          </div>
        </section>
      </div>
      {state.error && <p role="alert">{state.error}</p>}
      <ContentDialog open={showPrices} title="计费说明" footer={null} onClose={() => setShowPrices(false)}>
        <Prices catalog={state.catalog} />
        <p>验证账号一次性获赠 10.00 积分，非每日重置。</p>
      </ContentDialog>
      <div className={r.subhead}>
        <h2>积分流水</h2>{rows && <span>最近 {rows.length} 笔</span>}
        <Link href="/workspace?view=tasks">任务记录<ChevronRight size={16} /></Link>
      </div>
      {error && <p role="alert">{error} <button type="button" onClick={() => void load()}>重试</button></p>}
      <div className={r.tableWrap}>
        <table className={`${r.table} ${s.ledger}`} aria-label="积分流水">
          <thead><tr>{["用途", "类型", "时间", "积分", "查看"].map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
          <tbody>
            {rows?.map(row => (
              <tr key={row.id}>
                <td><div className={r.product}><div className={r.thumb}><Coins size={18} /></div>
                  {operations[row.operation ?? ""] ?? row.model ?? row.reason ?? "账号操作"}</div></td>
                <td>{labels[row.kind] ?? row.kind}{row.status === "needs_review" ? " · 待核对" : ""}</td>
                <td><time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString("zh-CN", {
                  month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
                })}</time></td>
                <td className={row.kind === "grant" || row.kind === "release" ? s.returned : undefined}>
                  {row.kind === "grant" || row.kind === "release" ? "+" : ""}{formatCredits(row.amountMinor)}
                </td>
                <td><button type="button" onClick={() => setDetail(row)}>明细<ChevronRight size={14} /></button></td>
              </tr>
            ))}
            {!rows?.length && <tr><td colSpan={5}>{busy ? "正在加载积分流水…" : error ? "积分流水暂不可用。" : "暂无积分流水。"}</td></tr>}
          </tbody>
        </table>
      </div>
      {ledger && (remaining || ledger.nextCursor) && <button type="button" className={`${r.button} ${r.more}`}
        disabled={busy} onClick={() => {
          if (!remaining && ledger.nextCursor) void load(ledger.nextCursor);
          setLimit(value => value + 5);
        }}>加载更多</button>}
      <ContentDialog open={Boolean(detail)} title="积分明细" onClose={() => setDetail(undefined)} footer={null}>
        {detail && <div className={s.detail}>
          <p>{labels[detail.kind] ?? detail.kind} · {formatCredits(detail.amountMinor)} 积分</p>
          <p>{new Date(detail.createdAt).toLocaleString("zh-CN")}</p>
          {detail.model && <p>{detail.model}</p>}
          {detail.reason && <p>{detail.reason}</p>}
          {detail.status === "needs_review" && <p>该笔记录待核对。</p>}
        </div>}
      </ContentDialog>
      <div className={`${r.panel} ${s.recovery}`}><CommercePackageRecoveryList /></div>
    </section>
  );
}
