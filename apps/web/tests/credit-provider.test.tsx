import { act, fireEvent, render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TRIAL_CREDIT_CATALOG, type CreditItem } from '@zimage/domain';
const mocks = vi.hoisted(() => ({ wallet: vi.fn(), confirm: vi.fn(),catalog:vi.fn() }));
vi.mock('@/features/auth/AuthStatusProvider', () => ({ useAuthStatus: () => ({status:'authorized'}) }));
vi.mock('@/gateways', () => ({ getWorkspaceGateway: () => ({getCreditCatalog: async () => mocks.catalog()??TRIAL_CREDIT_CATALOG, getCreditWallet:mocks.wallet}) }));
import { CreditAccount, CreditBalance, CreditFee, ModelCreditPrice, CreditsProvider, useCredits } from '@/features/credits/CreditsProvider';
const items: CreditItem[] = [{operation:'chat',provider:'gpt-6.1-sol',model:'gpt-6.1-sol',resolution:'',count:1}];
function Probe() {
  const state = useCredits();
  return <><CreditFee items={items}/><button onClick={() => mocks.confirm(state.confirm(items))}>恢复原请求</button></>;
}
describe('credit confirmation UI', () => {
  beforeEach(() => { mocks.confirm.mockReset();mocks.wallet.mockReset();mocks.catalog.mockReset(); });
  it('shows only active GPT prices from the shared catalog', async () => {
    mocks.wallet.mockResolvedValue({ availableMinor: 1000, frozenMinor: 0, spentMinor: 0 });
    mocks.catalog.mockReturnValue({
      ...TRIAL_CREDIT_CATALOG,
      prices: [...TRIAL_CREDIT_CATALOG.prices, {
        operation: 'image', provider: 'seedream', model: 'doubao-seedream-5.0-pro',
        resolution: '2K', unitMinor: 30, label: 'Seedream',
      }],
    });
    render(<CreditsProvider><CreditBalance /></CreditsProvider>);
    fireEvent.click(screen.getByRole('button', { name: '积分详情 查看积分与模型价格' }));
    expect(await screen.findAllByText(/1\.00 积分\/张/)).toHaveLength(2);
    expect(screen.getByText(/0\.20 积分\/次/)).toBeVisible();
    expect(screen.getByText(/最高冻结 1\.62 积分/)).toBeVisible();
    expect(screen.queryByText(/Seedream|试行价/)).toBeNull();
  });
  it('shows the low balance warning but lets the server recover an already frozen request', async () => {
    mocks.wallet.mockResolvedValue({availableMinor:0,frozenMinor:162,spentMinor:0});
    render(<CreditsProvider><Probe/></CreditsProvider>);
    await screen.findByRole('link',{name:'查看积分'});
    fireEvent.click(screen.getByRole('button',{name:'恢复原请求'}));
    expect(mocks.confirm).toHaveBeenCalledWith({version:TRIAL_CREDIT_CATALOG.version,totalMinor:162,rateVersion:TRIAL_CREDIT_CATALOG.version});
    expect(screen.getByText(/最高冻结 1\.62 积分/)).toBeVisible();
  });
  it('does not advertise a zero fee when the wallet request fails', async () => {
    mocks.wallet.mockRejectedValue(new Error('offline'));
    render(<CreditsProvider><Probe/></CreditsProvider>);
    expect(await screen.findByText(/积分服务暂不可用/)).toBeVisible();
    expect(screen.queryByText(/0.00/)).not.toBeInTheDocument();
  });
});

it('hydrates delayed credit displays after the parent provider has already loaded the wallet', async () => {
  mocks.catalog.mockReturnValue(TRIAL_CREDIT_CATALOG);
  mocks.wallet.mockResolvedValue({ availableMinor: 1000, frozenMinor: 0, spentMinor: 0 });
  let allowHydration!: () => void;
  const hydrationGate = new Promise<void>(resolve => { allowHydration = resolve; });
  let waiting = false;
  function CreditDisplays() {
    if (waiting) throw hydrationGate;
    return <><CreditBalance /><CreditAccount /></>;
  }
  function App() {
    return <CreditsProvider><Probe /><Suspense><CreditDisplays /></Suspense></CreditsProvider>;
  }
  const container = document.createElement('div');
  container.innerHTML = renderToString(<App />);
  document.body.append(container);
  expect(container.textContent).toContain('积分详情');
  const onRecoverableError = vi.fn();
  waiting = true;
  const root = hydrateRoot(container, <App />, { onRecoverableError });
  try {
    await screen.findByText(/最高冻结 1\.62 积分/);
    await act(async () => {
      waiting = false;
      allowHydration();
    });
    expect(await screen.findByRole('button', { name: '10.00 积分 查看积分与模型价格' })).toHaveTextContent('10.00 积分');
    expect(onRecoverableError).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

it('labels token spending as a versioned cap and shows actual input/output/cache tariffs',async()=>{mocks.wallet.mockResolvedValue({availableMinor:1000,frozenMinor:0,spentMinor:0});mocks.catalog.mockReturnValue({...TRIAL_CREDIT_CATALOG,prices:[{operation:'chat',provider:'gpt-6.1-sol',model:'gpt-6.1-sol',resolution:'',unitMinor:150,label:'GPT-6.1 Sol',billingMode:'usage_capped',rateVersion:'synthetic-rate',tokenTariff:{inputPerMillionNano:'28800000000',cachedInputPerMillionNano:'1440000000',outputPerMillionNano:'144000000000',maxInputTokens:32000,maxOutputTokens:4000}}]});render(<CreditsProvider><Probe/><ModelCreditPrice operation="chat" provider="gpt-6.1-sol" model="gpt-6.1-sol"/></CreditsProvider>);await screen.findByText(/每百万 token：输入 28.8/);expect(screen.queryByText(/1.50 积分\/次/)).toBeNull();fireEvent.click(screen.getByRole('button',{name:'恢复原请求'}));expect(mocks.confirm).toHaveBeenCalledWith({version:TRIAL_CREDIT_CATALOG.version,totalMinor:150,rateVersion:'synthetic-rate'});});

it('shows cache-write tariff and the frozen Standard/30m profile before authorization',async()=>{
 mocks.wallet.mockResolvedValue({availableMinor:1000,frozenMinor:0,spentMinor:0});
 mocks.catalog.mockReturnValue({...TRIAL_CREDIT_CATALOG,prices:[{operation:'chat',provider:'gpt-6.1-sol',model:'gpt-6.1-sol',resolution:'',unitMinor:90,label:'Sol',billingMode:'usage_capped',rateVersion:'synthetic-2',tokenTariff:{inputPerMillionNano:'20000000000',cachedInputPerMillionNano:'2000000000',cacheWritePerMillionNano:'25000000000',outputPerMillionNano:'100000000000',maxInputTokens:32000,maxOutputTokens:1000,serviceTier:'default',cacheTtl:'30m'}}]});
 render(<CreditsProvider><ModelCreditPrice operation="chat" provider="gpt-6.1-sol" model="gpt-6.1-sol"/></CreditsProvider>);
 expect(await screen.findByText(/缓存写入 25/)).toHaveTextContent('标准档 · 缓存30分钟');
});
