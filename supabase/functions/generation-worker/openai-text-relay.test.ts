import { describe, expect, it, vi } from 'vitest';
import { handleOpenAiText } from '../_shared/openai-text-relay';

const userId = '11111111-1111-4111-8111-111111111111';
const requestId = '22222222-2222-4222-8222-222222222222';
const claimId = '33333333-3333-4333-8333-333333333333';
const image = { id: claimId, role: 'product', dataUrl: 'data:image/png;base64,AA==' };

const request = (body: Record<string, unknown>) =>
  new Request('http://local', {
    method: 'POST',
    body: JSON.stringify({
      userId,
      requestId,
      claimId,
      operation: 'analysis',
      prompt: 'synthetic',
      images: [image],
      ...body,
    }),
  });

const envValues: Record<string, string> = {
  ZIMAGE_OPENAI_ENABLED: 'true',
  OPENAI_API_KEY: 'synthetic-openai-key',
  ZIMAGE_OPENAI_VISION_MODEL: 'gpt-6.1-sol',
  ZIMAGE_OPENAI_PLANNER_MODEL: 'gpt-6.1-sol',
  ZIMAGE_OPENAI_OPTIMIZE_MODEL: 'gpt-6.1-sol',
};
const env = (name: string) => envValues[name];

const openAiOk = () =>
  Response.json({
    id: 'chatcmpl-1',
    model: 'gpt-6.1-sol',
    service_tier: 'default',
    usage: {
      prompt_tokens: 120,
      completion_tokens: 40,
      total_tokens: 160,
      prompt_tokens_details: { cached_tokens: 20, cache_write_tokens: 30 },
    },
    choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
  });

describe('openai text stage relay', () => {
  it('refuses untrusted callers before any RPC or upstream', async () => {
    const rpc = vi.fn();
    const fetcher = vi.fn();
    const r = await handleOpenAiText(request({}), { authorized: false, admin: { rpc }, env, fetcher });
    expect(r.status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects malformed or over-limit payloads before touching RPC or OpenAI', async () => {
    const rpc = vi.fn();
    const fetcher = vi.fn();
    const elevenImages = Array.from({ length: 11 }, () => image);
    for (const body of [
      { operation: 'unknown' },
      { operation: 'planning', images: [image] },
      { operation: 'analysis', images: elevenImages },
      { operation: 'analysis', images: [{ ...image, dataUrl: 'https://public.invalid/a.png' }] },
      { recoverOnly: true, prompt: 'forbidden' },
      { operation: 'optimize', claimId: undefined, input: undefined, images: undefined },
    ]) {
      const r = await handleOpenAiText(request(body), { authorized: true, admin: { rpc }, env, fetcher });
      expect(r.status).toBe(400);
    }
    expect(rpc).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['analysis', 'optimize'])('sends verified %s images and saves a receipt', async operation => {
    const actions: string[] = [];
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
      expect(name).toBe('openai_text_relay');
      actions.push(String(args.p_action));
      if (args.p_action === 'result') return { data: { saved: true }, error: null };
      return {
        data: {
          action: args.p_action === 'inspect' ? 'ready' : 'start',
          model: 'gpt-6.1-sol',
          maxOutputTokens: 4000,
          references: [{ id: claimId, role: 'product' }],
        },
        error: null,
      };
    });
    const fetcher = vi.fn(async (url: unknown, init?: RequestInit) => {
      expect(url).toBe('https://api.openai.com/v1/chat/completions');
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        model: 'gpt-6.1-sol',
        stream: false,
        service_tier: 'default',
        max_completion_tokens: 4000,
        prompt_cache_options: { mode: 'implicit', ttl: '30m' },
        store: false,
      });
      expect(body.messages).toEqual([
        { role: 'system', content: 'synthetic' },
        {
          role: 'user',
          content: [
            { type: 'text', text: `sourceId=${claimId}; role=product` },
            { type: 'image_url', image_url: { url: image.dataUrl } },
          ],
        },
      ]);
      return openAiOk();
    });
    const r = await handleOpenAiText(request(operation === 'optimize'
      ? { operation, input: { imageContext: { sessionId: claimId, references: [{ id: claimId, role: 'product' }] } } }
      : {}), { authorized: true, admin: { rpc }, env, fetcher });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({
      text: '{"ok":true}',
      model: 'gpt-6.1-sol',
      serviceTier: 'default',
      providerRequestId: 'chatcmpl-1',
      resolvedModel: 'gpt-6.1-sol',
      usage: {
        inputTokens: 120,
        outputTokens: 40,
        totalTokens: 160,
        cachedInputTokens: 20,
        cacheWriteTokens: 30,
      },
    });
    expect(actions).toEqual(['inspect', 'claim', 'result']);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('supports planning and optimize stages using independent model secrets', async () => {
    for (const [operation, extra] of [
      ['planning', { images: [] }],
      ['optimize', { claimId: undefined, images: undefined, input: { prompt: 'bag' } }],
    ] as const) {
      const rpc = vi.fn(async (_n: string, args: Record<string, unknown>) => ({
        data:
          args.p_action === 'result'
            ? { saved: true }
            : { action: args.p_action === 'inspect' ? 'ready' : 'start', model: 'gpt-6.1-sol', maxOutputTokens: 1200 },
        error: null,
      }));
      const fetcher = vi.fn(async () => openAiOk());
      const r = await handleOpenAiText(
        request({ operation, ...extra }),
        { authorized: true, admin: { rpc }, env, fetcher },
      );
      expect(r.status).toBe(200);
      expect(fetcher).toHaveBeenCalledOnce();
    }
  });

  it('replays a persisted receipt in recoverOnly mode even when ZIMAGE_OPENAI_ENABLED is false', async () => {
    const reads: string[] = [];
    const rpc = vi.fn(async (_n: string, args: Record<string, unknown>) => {
      expect(args.p_action).toBe('read');
      return {
        data: { action: 'replay', receipt: { text: 'recovered', providerRequestId: 'chatcmpl-saved' } },
        error: null,
      };
    });
    const fetcher = vi.fn();
    const r = await handleOpenAiText(
      new Request('http://local', {
        method: 'POST',
        body: JSON.stringify({ userId, requestId, operation: 'optimize', recoverOnly: true }),
      }),
      {
        authorized: true,
        admin: { rpc },
        fetcher,
        env: (name) => {
          reads.push(name);
          return name === 'ZIMAGE_OPENAI_ENABLED' ? 'false' : 'synthetic';
        },
      },
    );
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ text: 'recovered', providerRequestId: 'chatcmpl-saved' });
    expect(reads).not.toContain('OPENAI_API_KEY');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['false', undefined])(
    'disabled OpenAI text relay rejects before RPC, refund, or key reads (flag=%s)',
    async (flag) => {
      const reads: string[] = [];
      const rpc = vi.fn();
      const fetcher = vi.fn();
      const r = await handleOpenAiText(request({}), {
        authorized: true,
        admin: { rpc },
        fetcher,
        env: (name) => {
          reads.push(name);
          return name === 'ZIMAGE_OPENAI_ENABLED' ? flag : envValues[name];
        },
      });
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ error: 'unavailable' });
      expect(rpc).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
      expect(reads).not.toContain('OPENAI_API_KEY');
    },
  );

  it('proves optimize not-started when OPENAI_API_KEY is missing or model secret drifts from gpt-6.1-sol', async () => {
    for (const override of [
      { OPENAI_API_KEY: undefined },
      { ZIMAGE_OPENAI_OPTIMIZE_MODEL: 'gpt-6-astra' },
    ]) {
      const actions: string[] = [];
      const rpc = vi.fn(async (_n: string, args: Record<string, unknown>) => {
        actions.push(String(args.p_action));
        if (args.p_action === 'reject_not_started') return { data: { notStarted: true }, error: null };
        return { data: { action: 'ready', model: 'gpt-6.1-sol', maxOutputTokens: 1200 }, error: null };
      });
      const fetcher = vi.fn();
      const r = await handleOpenAiText(
        request({ operation: 'optimize', claimId: undefined, images: undefined, input: { prompt: 'x' } }),
        {
          authorized: true,
          admin: { rpc },
          fetcher,
          env: (name) => ({ ...envValues, ...override } as Record<string, string | undefined>)[name],
        },
      );
      expect(r.status).toBe(503);
      expect(await r.json()).toEqual({ error: 'relay_not_started' });
      expect(actions).toContain('reject_not_started');
      expect(fetcher).not.toHaveBeenCalled();
    }
  });
});

it('does not send an optimization image when the inspected reference has a different role', async () => {
  const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => ({
    data: args.p_action === 'inspect'
      ? { action:'ready', model: 'gpt-6.1-sol', references:[{id:claimId,role:'style'}] }
      : { notStarted: true },
    error: null,
  }));
  const fetcher = vi.fn();
  const r = await handleOpenAiText(request({ operation:'optimize', input:{ text:'文案' } }),
    { authorized:true, admin:{rpc}, env, fetcher });
  expect(r.status).toBe(503);
  expect(fetcher).not.toHaveBeenCalled();
  expect(rpc.mock.calls.map(([,args]) => args.p_action)).toEqual(['inspect','reject_not_started']);
});
