import { expect, it, vi } from 'vitest';
import { handleOpenAIChat } from '../_shared/openai-chat-relay';

const uid = '22222222-2222-4222-8222-222222222222';
const rid = '11111111-1111-4111-8111-111111111111';
const request = (extra = {}) =>
  new Request('http://local', {
    method: 'POST',
    body: JSON.stringify({ userId: uid, requestId: rid, model: 'gpt-6.1-sol', ...extra }),
  });
const env = (n: string) =>
  n === 'ZIMAGE_OPENAI_ENABLED' ? 'true' : n === 'OPENAI_API_KEY' ? 'test-only-secret' : undefined;
const success = () =>
  new Response(
    'data: {"choices":[{"delta":{"content":"Hello"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
  );

function setup(action = 'start') {
  const calls: string[] = [];
  const admin = {
    rpc: async (_n: string, p: Record<string, unknown>) => {
      calls.push(String(p.p_action));
      return {
        data:
          p.p_action === 'claim'
            ? { action, model: 'gpt-6.1-sol', messages: [{ role: 'user', content: 'frozen history' }], content: 'saved' }
            : { saved: true },
        error: null,
      };
    },
  };
  return { admin, calls };
}

it('refuses untrusted callers before any RPC or upstream', async () => {
  const t = setup();
  const fetcher = vi.fn();
  expect((await handleOpenAIChat(request(), { ...t, authorized: false, env, fetcher })).status).toBe(401);
  expect(t.calls).toEqual([]);
  expect(fetcher).not.toHaveBeenCalled();
});

it('rejects arbitrary prompt, owner overrides, and retired models before a durable claim', async () => {
  for (const extra of [{ messages: [] }, { model: 'gpt-6-astra' }, { model: 'doubao' }]) {
    const t = setup();
    expect((await handleOpenAIChat(request(extra), { ...t, authorized: true, env, fetcher: vi.fn() })).status).toBe(400);
    expect(t.calls).toEqual([]);
  }
});

it('uses frozen server history and saves before forwarding completion, with no key in output', async () => {
  const t = setup();
  const fetcher = vi.fn(async (_u: unknown, init: RequestInit) => {
    expect(JSON.parse(String(init.body)).messages[0].content).toBe('frozen history');
    return success();
  });
  const r = await handleOpenAIChat(request(), { ...t, authorized: true, env, fetcher });
  const text = await r.text();
  expect(t.calls).toEqual(['inspect', 'claim', 'result']);
  expect(text).toContain('[DONE]');
  expect(text).not.toContain('test-only-secret');
  expect(fetcher).toHaveBeenCalledOnce();
});

it('replays a persisted result without calling OpenAI again', async () => {
  const t = setup('replay');
  const fetcher = vi.fn();
  const r = await handleOpenAIChat(request(), { ...t, authorized: true, env, fetcher });
  expect(await r.text()).toContain('saved');
  expect(fetcher).not.toHaveBeenCalled();
});

it('does not send a successful terminal marker when result persistence fails', async () => {
  const t = setup();
  t.admin.rpc = async (_n, p) =>
    p.p_action === 'result'
      ? ({ data: null, error: { message: 'failed' } } as never)
      : ({ data: { action: 'start', model: 'gpt-6.1-sol', messages: [] }, error: null } as never);
  const r = await handleOpenAIChat(request(), { ...t, authorized: true, env, fetcher: async () => success() });
  await expect(r.text()).rejects.toThrow();
});

it('never retries or echoes an upstream error body', async () => {
  const t = setup();
  const fetcher = vi.fn(async () => new Response('private upstream body', { status: 500 }));
  const r = await handleOpenAIChat(request(), { ...t, authorized: true, env, fetcher });
  await expect(r.text()).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledOnce();
});

it('waits for post-finish usage, binds the frozen model budget and checkpoints the receipt before terminal SSE', async () => {
  const t = setup();
  let payload: unknown;
  const actions: string[] = [];
  t.admin.rpc = async (_n, p) => {
    actions.push(String(p.p_action));
    if (p.p_action === 'inspect') return { data: { action: 'legacy' }, error: null } as never;
    if (p.p_action === 'claim') {
      return {
        data: {
          action: 'start',
          model: 'gpt-6.1-sol',
          messages: [{ role: 'user', content: 'test' }],
          billingMode: 'usage_capped',
          physicalModel: 'gpt-6.1-sol',
          meteringVersion: 2,
          serviceTier: 'default',
          cacheTtl: '30m',
          maxInputTokens: 32000,
          maxOutputTokens: 4000,
        },
        error: null,
      } as never;
    }
    payload = JSON.parse(String(p.p_content));
    return { data: { saved: true }, error: null } as never;
  };
  const fetcher = vi.fn(async (_u, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body.max_completion_tokens).toBe(4000);
    expect(body.stream_options).toEqual({ include_usage: true });
    return new Response(
      'data: {"id":"completion-1","model":"gpt-6.1-sol","service_tier":"default","choices":[{"delta":{"content":"Hello"},"finish_reason":"stop"}]}\n\ndata: {"id":"completion-1","model":"gpt-6.1-sol","service_tier":"default","choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":500,"total_tokens":1500,"prompt_tokens_details":{"cached_tokens":0}}}\n\ndata: [DONE]\n\n',
    );
  });
  const r = await handleOpenAIChat(request(), { ...t, authorized: true, env, fetcher });
  expect(await r.text()).toContain('[DONE]');
  expect(actions).toEqual(['inspect', 'claim', 'usage_result']);
  expect(payload).toMatchObject({
    content: 'Hello',
    receipt: {
      providerRequestId: 'completion-1',
      resolvedModel: 'gpt-6.1-sol',
      finishReason: 'stop',
      inputTokens: 1000,
      outputTokens: 500,
      totalTokens: 1500,
      cachedInputTokens: 0,
    },
  });
});

it('preserves completed prose with a null receipt when trustworthy usage never arrives', async () => {
  const t = setup();
  let receipt: unknown;
  t.admin.rpc = async (_n, p) =>
    p.p_action === 'inspect'
      ? ({ data: { action: 'legacy' }, error: null } as never)
      : p.p_action === 'claim'
        ? ({
            data: {
              action: 'start',
              model: 'gpt-6.1-sol',
              messages: [],
              billingMode: 'usage_capped',
              physicalModel: 'gpt-6.1-sol',
              meteringVersion: 2,
              serviceTier: 'default',
              cacheTtl: '30m',
              maxInputTokens: 32000,
              maxOutputTokens: 4000,
            },
            error: null,
          } as never)
        : ((receipt = JSON.parse(String(p.p_content))), ({ data: { saved: true }, error: null } as never));
  const r = await handleOpenAIChat(request(), { ...t, authorized: true, env, fetcher: async () => success() });
  expect(await r.text()).toContain('Hello');
  expect(receipt).toEqual({ content: 'Hello', receipt: null });
});

it('rejects an insufficient byte budget before any supplier attempt and proves the full release', async () => {
  const t = setup();
  const f = vi.fn();
  const actions: string[] = [];
  t.admin.rpc = async (_n, p) => {
    actions.push(String(p.p_action));
    return {
      data:
        p.p_action === 'inspect'
          ? {
              action: 'ready',
              billingMode: 'usage_capped',
              messages: [{ role: 'user', content: 'hello' }],
              maxInputTokens: 1024,
              maxOutputTokens: 4000,
            }
          : { notStarted: true },
      error: null,
    } as never;
  };
  const response = await handleOpenAIChat(request(), { ...t, authorized: true, env, fetcher: f });
  expect(await response.json()).toEqual({ error: 'relay_not_started' });
  expect(actions).toEqual(['inspect', 'reject_not_started']);
  expect(f).not.toHaveBeenCalled();
});

it('disabled OpenAI chat does not read its supplier credential', async () => {
  const admin = { rpc: vi.fn() };
  const fetcher = vi.fn();
  const reads: string[] = [];
  const r = await handleOpenAIChat(request(), {
    authorized: true,
    admin,
    fetcher,
    env: (n) => {
      reads.push(n);
      return n === 'ZIMAGE_OPENAI_ENABLED' ? 'false' : 'synthetic';
    },
  });
  expect(r.status).toBe(503);
  expect(admin.rpc).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
  expect(reads).not.toContain('OPENAI_API_KEY');
});

it.each([true, false])('uses upstream activity to distinguish healthy long streams from stalls (%s)', async active => {
 vi.useFakeTimers();
 try {
  const t=setup();
  const fetcher=vi.fn(async (_url:unknown, init:RequestInit) => new Response(new ReadableStream<Uint8Array>({
   start(controller) {
    const encode=(s:string)=>new TextEncoder().encode(s);
    let frames=0;
    const timer=setInterval(()=>{
     if (!active) return;
     controller.enqueue(encode('data: {"choices":[{"delta":{"content":"x"}}]}\n\n'));
     if (++frames===6) {
      controller.enqueue(encode('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'));
      clearInterval(timer); controller.close();
     }
    },10000);
    init.signal?.addEventListener('abort',()=>{clearInterval(timer);controller.error(new Error('aborted'));},{once:true});
   },
  })));
  const response=await handleOpenAIChat(request(),{...t,authorized:true,env,fetcher});
  const outcome=response.text().then(text=>text.includes('[DONE]'),()=>false);
  await vi.advanceTimersByTimeAsync(active?60001:25000);
  expect(await outcome).toBe(active);
  expect(fetcher).toHaveBeenCalledTimes(1);
 } finally { vi.useRealTimers(); }
});
