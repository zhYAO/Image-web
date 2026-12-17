import worker from '../../functions/generation-worker/index.ts';

// run.sh supplies the same synthetic value to the SDK and this offline client.
const key = Deno.env.get('ZIMAGE_TEST_WORKER_KEY')!;
const secret = 'synthetic_worker_only';
const project = 'https://aaaaaaaaaaaaaaaaaaaa.supabase.co';
const url = project + '/functions/v1/generation-worker';
const launch = (value: string, apiKey = key) => worker.fetch(new Request(url, {
  method: 'POST', headers: { apikey: apiKey, 'x-worker-secret': value }, body: '{}',
}));
function assert(value: unknown, label: string): asserts value { if (!value) throw Error(label); }

Deno.test('worker checks both credentials and processes five paid claims once via one bounded helper', async () => {
  const oldUrl = Deno.env.get('SUPABASE_URL')!;
  const original = globalThis.fetch;
  const runtime = globalThis as { EdgeRuntime?: { waitUntil: (job: Promise<unknown>) => void } };
  const waits: Promise<unknown>[] = [];
  const userId = crypto.randomUUID(), sessionId = crypto.randomUUID(), upload = crypto.randomUUID();
  const queue = Array.from({ length: 5 }, (_, i) => ({
    action: 'process', messageId: i + 1, sessionId, userId, claimToken: crypto.randomUUID(), readCount: 1,
    prompt: '制作一张独立电商摄影成片，1:1，1K，白底主图。', provider: 'openai', model: 'gpt-image-2.6-flare',
    generationId: crypto.randomUUID(), batchId: crypto.randomUUID(),
    references: [{ id: upload, path: 'synthetic.jpg', mimeType: 'image/jpeg', bucket: 'uploads' }],
    params: { aspectRatio: '1:1', resolution: '1K', referenceIds: [upload] },
  }));
  const completed = new Set<string>();
  // A synchronous provider stub can drain the queue before the SDK even
  // starts the second worker. Hold the first wave until all four arrive.
  const wave = Promise.withResolvers<void>();
  const stop = setTimeout(() => wave.resolve(), 2000);
  let calls = 0, helpers = 0, edits = 0, downloads = 0, active = 0, peak = 0;
  Deno.env.set('ZIMAGE_WORKER_CRON_SECRET', secret);
  Deno.env.set('SUPABASE_URL', project);
  runtime.EdgeRuntime = { waitUntil(job) { waits.push(job); } };
  globalThis.fetch = async (input, init) => {
    calls++;
    const req = new Request(input, init);
    const path = new URL(req.url).pathname;
    if (req.url === url + '?assist=1') {
      assert(++helpers === 1 && req.headers.get('x-zimage-assist') === '1', 'recursive helper');
      return worker.fetch(req);
    }
    if (path === '/rest/v1/generations') {
      const params = new URL(req.url).searchParams;
      assert(params.get('status') === 'eq.pending' && params.get('generation_batches.session_id') === 'eq.' + sessionId, 'unscoped lookup');
      return Response.json(queue.slice(0, 1).map(g => ({ id: g.generationId })));
    }
    if (path.endsWith('/rpc/claim_image_generation')) {
      const claim = queue.shift();
      if (claim) peak = Math.max(peak, ++active);
      return Response.json(claim ?? null);
    }
    if (path.endsWith('/rpc/assert_chat_provider_available')) return Response.json(true);
    if (path.endsWith('/rpc/generation_worker_step')) {
      const body = await req.json();
      if (body.p_operation === 'complete') { active--; completed.add(body.p_generation_id); }
      return Response.json({ accepted: true });
    }
    if (path.includes('/uploads/synthetic.jpg')) {
      downloads++;
      return new Response(new Blob(['unmodified-source'], { type: 'image/jpeg' }));
    }
    if (req.url === 'https://api.openai.com/v1/images/edits') {
      const body = await req.formData();
      assert(body.get('quality') === 'medium' && body.get('complexity') === 'low', 'wrong quality');
      assert(await (body.get('image[]') as Blob).text() === 'unmodified-source', 'changed input');
      edits++;
      if (edits === 4) wave.resolve();
      await wave.promise;
      return Response.json({ model: 'gpt-image-2.6-flare', data: [{ b64_json: 'iVBORw0KGgo=' }], usage: { total_tokens: 10 } },
        { headers: { 'x-request-id': 'synthetic' } });
    }
    if (path.includes('/object/generated/')) return Response.json({ Key: 'synthetic' });
    throw Error('unexpected network target');
  };
  try {
    for (const denied of [await launch('wrong'), await launch(secret, 'sb_publishable_synthetic_not_real')]) {
      assert(denied.status === 401, 'untrusted request');
      await denied.body?.cancel();
    }
    assert(!calls, 'unauthorized RPC');
    const main = await launch(secret);
    const body = await main.json();
    const done = await Promise.all(waits);
    assert(main.ok && body.status === 'processed', 'worker failed');
    assert(helpers === 1 && done.length === 1 && done[0], 'helper did not finish');
    assert(peak === 4 && active === 0, 'unexpected parallelism');
    assert(edits === 5 && completed.size === 5 && downloads === 2, 'receipt or image count mismatch');
    const idle = await launch(secret);
    assert((await idle.json()).status === 'idle' && waits.length === 1, 'idle wake');
  } finally {
    clearTimeout(stop);
    delete runtime.EdgeRuntime;
    globalThis.fetch = original;
    Deno.env.set('SUPABASE_URL', oldUrl);
    Deno.env.delete('ZIMAGE_WORKER_CRON_SECRET');
  }
});
