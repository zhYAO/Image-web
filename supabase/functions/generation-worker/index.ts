import { consumeGenerationQueue, createGenerationAssist, dispatchGenerationAssist, type ClaimOutcome } from '../_shared/generation-consumer.ts';
import { withSupabase } from '@supabase/server';
import { captureWorkerException } from '../_shared/sentry.ts';
import { generationQueueRpc, invocationReferenceReader, parseClaim, processClaim, type AdminClient, type GenerationTimings } from '../_shared/generation-runner.ts';

function env(name: string) {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`missing_env:${name}`);
  return value;
}

export default {
  fetch: withSupabase({ auth: ['secret'] }, async (request, context) => {
    const secret = env('ZIMAGE_WORKER_CRON_SECRET');
    if (request.headers.get('x-worker-secret') !== secret) {
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    }

    const admin = context.supabaseAdmin as unknown as AdminClient;
    const read = invocationReferenceReader(admin);
    const runtime = (globalThis as { EdgeRuntime?: { waitUntil(promise: Promise<unknown>): void } }).EdgeRuntime;
    const helper = request.headers.has('x-zimage-assist') || new URL(request.url).searchParams.has('assist');
    const assist = createGenerationAssist(session => {
      if (helper || !runtime?.waitUntil) return;
      runtime.waitUntil(dispatchGenerationAssist({
        url: Deno.env.get('SUPABASE_URL'), apiKey: request.headers.get('apikey'), secret, helper,
        pending: async () => {
          const { data, error } = await context.supabaseAdmin.from('generations')
            .select('id, generation_batches!inner(session_id)')
            .eq('generation_batches.session_id', session).eq('status', 'pending')
            .limit(1).abortSignal(AbortSignal.timeout(2000));
          return !error && !!data?.length;
        },
      }));
    });
    const { processed, failed } = await consumeGenerationQueue(() => runOne(admin, read, assist, helper));
    if (failed) return Response.json({ error: 'generation_worker_failed' }, { status: 500 });
    return Response.json({status: processed ? 'processed' : 'idle', processed});
  }),
};

async function runOne(
  admin: AdminClient, read: ReturnType<typeof invocationReferenceReader>,
  assist: ReturnType<typeof createGenerationAssist>, helper: boolean,
): Promise<ClaimOutcome> {
  let correlationId: string | undefined;
  let generationId: string | undefined;
  try {
    const claim = parseClaim(await generationQueueRpc<unknown>(admin, 'claim_image_generation'));
    if (!claim) return 'idle';

    if (claim.action === 'archive') {
      await generationQueueRpc(admin, 'archive_image_message', { p_message_id: claim.messageId });
      return 'processed';
    }
    if (claim.action !== 'process' && claim.action !== 'recover' && claim.action !== 'recover_rejection') throw new Error('invalid_queue_action');

    correlationId = claim.correlationId;
    generationId = claim.generationId;
    const timings: GenerationTimings = {};
    if (claim.action === 'process' && claim.readCount === 1) assist.claimed(claim.sessionId);
    const result = await processClaim(admin, claim, undefined, read, timings);
    if (result.action === 'completed') assist.completed(claim.sessionId);
    console.log(JSON.stringify({
      action: result.action,
      helper, timings,
      batchId: claim.batchId,
      code: 'code' in result ? result.code : undefined,
      correlationId,
      generationId,
      provider: claim.provider,
      preparation: 'preparation' in result ? result.preparation : undefined,
    }));
    return 'processed';
  } catch (error: unknown) {
    await captureWorkerException(error, {
      correlationId,
      jobId: generationId,
      operation: 'generation_worker',
    });
    return 'failed';
  }
}
