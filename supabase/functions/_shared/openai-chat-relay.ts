interface Admin {
  rpc(name: string, input: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
}

interface Dependencies {
  authorized: boolean;
  admin: Admin;
  env: (name: string) => string | undefined;
  fetcher: typeof fetch;
}

const frame = (content: string, finish = false) =>
  'data: ' + JSON.stringify({ choices: [{ delta: finish ? {} : { content }, finish_reason: finish ? 'stop' : null }] }) + '\n\n';

/** Only the secret-authenticated entry may set authorized. No caller prompt is accepted. */
export async function handleOpenAIChat(request: Request, d: Dependencies): Promise<Response> {
  if (!d.authorized) return Response.json({ error: 'unauthorized' }, { status: 401 });
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  if (d.env('ZIMAGE_OPENAI_ENABLED') !== 'true') return Response.json({ error: 'unavailable' }, { status: 503 });
  const key = d.env('OPENAI_API_KEY')?.trim();
  const configured = d.env('ZIMAGE_OPENAI_ENABLED') === 'true' && key && !/^replace_/i.test(key);
  if (!configured) return Response.json({ error: 'unavailable' }, { status: 503 });

  let body: Record<string, unknown>;
  try {
    if (!request.body) throw Error();
    const reader = request.body.getReader();
    let bytes = 0;
    let text = '';
    const dec = new TextDecoder();
    try {
      for (;;) {
        const p = await reader.read();
        if (p.done) break;
        bytes += p.value.byteLength;
        if (bytes > 1024) throw Error();
        text += dec.decode(p.value, { stream: true });
      }
      text += dec.decode();
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    body = JSON.parse(text);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (
      !body
      || Object.keys(body).some((k) => !['userId', 'requestId', 'model'].includes(k))
      || !uuid.test(String(body.userId))
      || !uuid.test(String(body.requestId))
      || body.model !== 'gpt-6.1-sol'
    ) {
      throw Error();
    }
  } catch {
    return Response.json({ error: 'invalid_request' }, { status: 400 });
  }

  const call = async (action: string, content?: string) => {
    const r = await d.admin.rpc('openai_chat_relay', {
      p_user_id: body.userId,
      p_request_id: body.requestId,
      p_model: body.model,
      p_action: action,
      ...(content === undefined ? {} : { p_content: content }),
    });
    if (r.error || !r.data) throw Error('relay_pending');
    return r.data as {
      action: string;
      model: string;
      messages: Array<{ role: string; content: string }>;
      content?: string;
      notStarted?: boolean;
      billingMode?: string;
      physicalModel?: string;
      maxInputTokens?: number;
      maxOutputTokens?: number;
      meteringVersion?: number;
      serviceTier?: string;
      cacheTtl?: string;
    };
  };

  let claim: Awaited<ReturnType<typeof call>>;
  try {
    const preflight = await call('inspect');
    if (
      preflight.action === 'ready'
      && preflight.billingMode === 'usage_capped'
      && (
        !Number.isInteger(preflight.maxInputTokens)
        || !Array.isArray(preflight.messages)
        || new TextEncoder().encode(JSON.stringify(preflight.messages)).length + 1024 > preflight.maxInputTokens!
        || preflight.meteringVersion !== 2
        || preflight.serviceTier !== 'default'
        || preflight.cacheTtl !== '30m'
        || preflight.physicalModel !== body.model
      )
    ) {
      const proof = await call('reject_not_started');
      return Response.json({ error: proof.notStarted === true ? 'relay_not_started' : 'relay_pending' }, { status: 503 });
    }
    claim = await call('claim');
  } catch {
    return Response.json({ error: 'relay_pending' }, { status: 503 });
  }

  const encoder = new TextEncoder();
  const headers = { 'content-type': 'text/event-stream', 'cache-control': 'no-store' };
  if (claim.action === 'replay' && typeof claim.content === 'string') {
    return new Response(frame(claim.content) + frame('', true) + 'data: [DONE]\n\n', { headers });
  }
  if (claim.action !== 'start' || claim.model !== body.model || !Array.isArray(claim.messages)) {
    return Response.json({ error: 'relay_pending' }, { status: 503 });
  }

  return new Response(
    new ReadableStream({
      async start(controller) {
        const emit = (s: string) => controller.enqueue(encoder.encode(s));
        let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
        let content = '';
        let finish: string | undefined;
        let usage: Record<string, unknown> | undefined;
        let resolvedModel: string | undefined;
        let providerRequestId: string | undefined;
        let serviceTier: string | undefined;
        let evidenceInvalid = false;
        let checkpointAttempted = false;
        const tokenBilling = claim.billingMode === 'usage_capped';

        const receipt = () => {
          const n = (v: unknown) =>
            typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 272000 ? v : undefined;
          const inputTokens = n(usage?.prompt_tokens);
          const outputTokens = n(usage?.completion_tokens);
          const totalTokens = n(usage?.total_tokens);
          const details = usage?.prompt_tokens_details as Record<string, unknown> | undefined;
          const cachedInputTokens = n(details?.cached_tokens);
          if (
            evidenceInvalid
            || !['stop', 'length'].includes(finish ?? '')
            || !providerRequestId
            || !resolvedModel
            || inputTokens === undefined
            || outputTokens === undefined
            || totalTokens === undefined
            || cachedInputTokens === undefined
            || inputTokens + outputTokens !== totalTokens
            || cachedInputTokens > inputTokens
          ) {
            return null;
          }
          return {
            providerRequestId,
            resolvedModel,
            finishReason: finish,
            inputTokens,
            outputTokens,
            totalTokens,
            cachedInputTokens,
            ...(claim.meteringVersion === 2
              ? {
                  meteringVersion: 2,
                  serviceTier: serviceTier ?? null,
                  cacheTtl: claim.cacheTtl,
                  cacheWriteTokens: n(details?.cache_write_tokens) ?? null,
                }
              : {}),
          };
        };

        const save = async () => {
          checkpointAttempted = true;
          await call(
            tokenBilling ? 'usage_result' : 'result',
            tokenBilling ? JSON.stringify({ content, receipt: receipt() }) : content,
          );
        };

        try {
          const model = tokenBilling ? claim.physicalModel : claim.model;
          if (!model || /^replace_/i.test(model)) throw Error('configuration_missing');
          if (
            tokenBilling
            && (claim.meteringVersion !== 2 || claim.serviceTier !== 'default' || claim.cacheTtl !== '30m' || model !== body.model)
          ) {
            throw Error('frozen_metering_profile_invalid');
          }
          if (
            tokenBilling
            && (!Number.isInteger(claim.maxInputTokens) || !Number.isInteger(claim.maxOutputTokens) || claim.maxOutputTokens! < 1 || claim.maxOutputTokens! > 16000)
          ) {
            throw Error('frozen_token_budget_invalid');
          }

          const upstream = new AbortController();
          const resetIdle = () => setTimeout(() => upstream.abort(), 20_000);
          let idle = resetIdle();
          try {
            const response = await d.fetcher('https://api.openai.com/v1/chat/completions', {
              method: 'POST',
              headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
              body: JSON.stringify({
                model,
                messages: claim.messages,
                stream: true,
                service_tier: 'default',
                stream_options: { include_usage: true },
                max_completion_tokens: tokenBilling ? claim.maxOutputTokens : 16000,
                prompt_cache_options: { mode: 'implicit', ttl: '30m' },
                store: false,
              }),
              signal: AbortSignal.any([request.signal, upstream.signal, AbortSignal.timeout(115_000)]),
            });
            if (!response.ok || !response.body) throw Error('upstream_unknown');
            reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let done = false;
            while (!done) {
              const part = await reader.read();
              clearTimeout(idle);
              idle = resetIdle();
              if (part.done) throw Error('upstream_incomplete');
              buffer = (buffer + decoder.decode(part.value, { stream: true })).replaceAll('\r\n', '\n');
              if (buffer.length > 131072) throw Error('upstream_invalid');
              const frames = buffer.split('\n\n');
              buffer = frames.pop() ?? '';
              for (const f of frames) {
                const payload = f
                  .split('\n')
                  .filter((l) => l.startsWith('data:'))
                  .map((l) => l.slice(5).trimStart())
                  .join('\n');
                if (!payload) continue;
                if (payload === '[DONE]') {
                  if (!tokenBilling || !finish || !content) throw Error('upstream_incomplete');
                  await save();
                  emit(frame('', true) + 'data: [DONE]\n\n');
                  done = true;
                  break;
                }
                const value = JSON.parse(payload);
                if (value.error) throw Error('upstream_unknown');
                if (value.model !== undefined) {
                  if (typeof value.model !== 'string' || value.model.length > 100 || (resolvedModel !== undefined && resolvedModel !== value.model)) {
                    evidenceInvalid = true;
                  } else {
                    resolvedModel = value.model;
                  }
                }
                if (value.id !== undefined) {
                  if (typeof value.id !== 'string' || value.id.length > 200 || (providerRequestId !== undefined && providerRequestId !== value.id)) {
                    evidenceInvalid = true;
                  } else {
                    providerRequestId = value.id;
                  }
                }
                if (value.service_tier !== undefined) {
                  if (typeof value.service_tier !== 'string' || value.service_tier.length > 100 || (serviceTier !== undefined && serviceTier !== value.service_tier)) {
                    evidenceInvalid = true;
                  } else {
                    serviceTier = value.service_tier;
                  }
                }
                if (value.usage !== undefined && value.usage !== null) {
                  if (typeof value.usage !== 'object' || Array.isArray(value.usage) || (usage !== undefined && JSON.stringify(usage) !== JSON.stringify(value.usage))) {
                    evidenceInvalid = true;
                  } else {
                    usage = value.usage;
                  }
                }
                const choice = value.choices?.[0];
                if (!choice) continue;
                const delta = choice.delta?.content;
                if (typeof delta === 'string') {
                  content += delta;
                  if (content.length > 64000) throw Error('upstream_too_large');
                  emit(frame(delta));
                }
                if (choice.finish_reason === 'stop' || (tokenBilling && choice.finish_reason === 'length')) {
                  if (!content) throw Error('upstream_empty');
                  finish = choice.finish_reason;
                  if (!tokenBilling) {
                    await save();
                    emit(frame('', true) + 'data: [DONE]\n\n');
                    done = true;
                    break;
                  }
                } else if (choice.finish_reason) {
                  throw Error('upstream_incomplete');
                }
              }
            }
            controller.close();
          } finally {
            clearTimeout(idle);
          }
        } catch (error) {
          if (!(request.signal.aborted && error instanceof DOMException && error.name === 'AbortError')) {
            evidenceInvalid = true;
          }
          if (tokenBilling && content && !checkpointAttempted) {
            try {
              await save();
            } catch {
              /* A lost receipt remains recoverable; no supplier retry. */
            }
          }
          controller.error(Error('relay_outcome_unknown'));
        } finally {
          if (reader) {
            await reader.cancel().catch(() => undefined);
            reader.releaseLock();
          }
        }
      },
    }),
    { headers },
  );
}
