import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { CreativeTextOptimizeRequest } from '@zimage/domain';

const loadImages = vi.hoisted(() => vi.fn());
vi.mock('@/server/commerce-analysis/owned-references', () => ({loadOwnedAnalysisReferences:loadImages}));
const sent = vi.hoisted(() => vi.fn());
const provider = vi.hoisted(() => ({ output: '', calls: 0, fail: false,loseOnce:false,receipt:undefined as string|undefined }));
vi.mock('@/server/chat/chat-providers', () => ({
  resolveChatProvider: () => ({}),
  ChatProviderFailure: class extends Error {},
  streamOpenAiCompatibleChat: async function* () {
    provider.calls++;
    if (provider.fail) throw new Error('unknown upstream result');
    yield JSON.stringify({ text: provider.output });
  },
}));
vi.mock('@/server/commerce-package/package-providers',()=>({
 openaiEdgeConfiguration:()=>({}),
 requestOpenAiStage:async(input:{recoverOnly?:boolean})=>{sent(input);if(input.recoverOnly){if(!provider.receipt)throw Error('receipt_pending');return{text:provider.receipt};}provider.calls++;if(provider.fail)throw Error('unknown upstream result');provider.receipt=JSON.stringify({text:provider.output});if(provider.loseOnce){provider.loseOnce=false;throw Error('lost response after durable save');}return{text:provider.receipt};},
}));
vi.mock('@/server/preview/preview-usage-guard', () => ({
  createPreviewUsageGuard: () => ({}),
  withPreviewUsageReservation: async (_guard: unknown, _input: unknown, work: () => Promise<unknown>) => work(),
}));
import { billedOptimize } from '@/server/credits/billed-text';

function fixture() {
  let operation: Record<string, unknown> | undefined;
  const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
    if (name === 'assert_chat_provider_available' || name === 'record_chat_provider_result') return { data: true, error: null };
    const input = args.p_input as Record<string, unknown>;
    if (args.p_action === 'text_start') operation ??= { id: crypto.randomUUID(), status: 'reserved', result: null, started: null, session_id: null };
    if (args.p_action === 'text_claim') { operation!.status = 'processing'; return { data: { claimed: true }, error: null }; }
    if (args.p_action === 'text_result') Object.assign(operation!, { status: 'result', result: input.result });
    if (args.p_action === 'text_complete') operation!.status = 'succeeded';
    if (args.p_action === 'text_refund' || args.p_action === 'text_cancel') operation!.status = 'refunded';
    if (args.p_action === 'text_unknown') operation!.status = 'needs_review';
    return { data: structuredClone(operation), error: null };
  });
  const input: CreativeTextOptimizeRequest = {
    requestId: crypto.randomUUID(), field: 'strategy', text: '模块：品牌首屏、核心卖点',
    expectedModules: ['品牌首屏', '核心卖点'], productContext: { facts: 'A100 陶瓷杯，容量 500毫升' },
    billing: { version: '2026-12-10.1', totalMinor: 11 },
  };
  const admin = { rpc } as unknown as SupabaseClient;
  const user = crypto.randomUUID();
  return { rpc, input, operation: () => operation, run: () => billedOptimize(admin, user, input, new Request('http://localhost/api/creative-text/optimize')) };
}

beforeEach(() => { sent.mockClear(); loadImages.mockReset(); provider.calls = 0; provider.fail = false;provider.loseOnce=false;provider.receipt=undefined; });
describe('commerce copy settles only usable model output', () => {
  it.each([
    { strategy: '简洁留白' },
    { strategy: '简洁留白', modules: [{ name: '品牌首屏', copy: 'A100 陶瓷杯' }] },
    { strategy: '简洁留白', modules: [{ name: '品牌首屏', copy: 'A100 陶瓷杯' }, { name: '核心卖点', copy: '500千克' }] },
  ])('refunds completed invalid output without storing or capturing it %#', async result => {
    provider.output = JSON.stringify(result);
    const f = fixture();
    await expect(f.run()).rejects.toMatchObject({ code: 'provider_error' });
    expect(f.operation()?.status).toBe('refunded');
    expect(f.rpc.mock.calls.some(([, args]) => ['text_result', 'text_complete'].includes(String(args.p_action)))).toBe(false);
    expect(provider.calls).toBe(1);
  });

  it('captures and replays one valid legacy response without a second model request', async () => {
    provider.output = JSON.stringify({ strategy: '简洁留白', modules: [{ name: '品牌首屏', copy: 'A100 陶瓷杯' }, { name: '核心卖点', copy: '500毫升' }] });
    const f = fixture();
    delete f.input.expectedModules;
    expect((await f.run()).text).toBe(provider.output);
    expect((await f.run()).text).toBe(provider.output);
    expect(f.operation()?.status).toBe('succeeded');
    expect(provider.calls).toBe(1);
  });

  it('keeps an interrupted provider call pending instead of treating it as invalid output', async () => {
    provider.fail = true;
    const f = fixture();
    await expect(f.run()).rejects.toMatchObject({ code: 'billing_pending' });
    expect(f.operation()?.status).toBe('needs_review');
    await expect(f.run()).rejects.toMatchObject({ code: 'billing_pending' });
    expect(provider.calls).toBe(1);
  });
});

it('recovers a lost durable optimization receipt without buying another completion',async()=>{
 provider.output=JSON.stringify({strategy:'留白',modules:[{name:'品牌首屏',copy:'A100 陶瓷杯'},{name:'核心卖点',copy:'500毫升'}]});
 provider.loseOnce=true;const f=fixture();await expect(f.run()).rejects.toMatchObject({code:'billing_pending'});
 expect((await f.run()).text).toBe(provider.output);expect(f.operation()?.status).toBe('succeeded');expect(provider.calls).toBe(1);
});

it('loads only private uploads for copy, without persisting their bytes or sending twice', async () => {
  const f = fixture();
  const id = crypto.randomUUID();
  delete f.input.expectedModules;
  const imageContext = {sessionId:crypto.randomUUID(), references:[{id,role:'product' as const}]};
  Object.assign(f.input, {field:'description',text:'',imageContext});
  const images = [{id,role:'product',dataUrl:'data:image/png;base64,AA=='}];
  loadImages.mockResolvedValue(images);
  provider.output = '白色杯身，圆润手柄。';
  await f.run();
  await f.run();
  expect(loadImages).toHaveBeenCalledExactlyOnceWith(expect.anything(),expect.any(String),imageContext,896);
  expect(sent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({images}));
  expect(JSON.stringify(f.rpc.mock.calls)).not.toContain('base64');
});

it('cancels the reserve before calling the model if image access fails', async () => {
  const f = fixture();
  f.input.imageContext = {sessionId:crypto.randomUUID(), references:[{id:crypto.randomUUID(),role:'product'}]};
  loadImages.mockRejectedValue(new Error('reference_forbidden'));
  await expect(f.run()).rejects.toMatchObject({code:'asset_expired'});
  expect(f.operation()?.status).toBe('refunded');
  expect(sent).not.toHaveBeenCalled();
});
