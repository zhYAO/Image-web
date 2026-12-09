import { withSupabase } from '@supabase/server';
import { captureWorkerException } from '../_shared/sentry.ts';
import { parseClaim, processCleanup, type AdminClient } from '../_shared/cleanup-runner.ts';

function requiredEnvironment(name: string) {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`missing_env:${name}`);
  return value;
}

export default {
  fetch: withSupabase({ auth: ['secret'] }, async (request, context) => {
    if (request.headers.get('x-worker-secret') !== requiredEnvironment('ZIMAGE_WORKER_CRON_SECRET')) {
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    }
    const admin = context.supabaseAdmin as unknown as AdminClient;
    try {
      const pruned = await admin.rpc('prune_preview_usage');
      if (pruned.error) throw new Error('preview_prune_failed');
      const deadline = Date.now() + 60_000;
      let processed = 0;
      while (processed < 25 && Date.now() < deadline) {
        const { data, error } = await admin.rpc('claim_cleanup_work');
        if (error) throw new Error('cleanup_claim_failed');
        const claim = parseClaim(data);
        if (!claim) break;
        const result = await processCleanup(admin, claim, Math.max(1, deadline + 50_000 - Date.now()));
        console.log(JSON.stringify({ ...result, jobId: claim.jobId, jobType: claim.jobType }));
        if (result.action === 'retry' || result.action === 'dead') return Response.json(result, { status: 503 });
        processed++;
      }
      return Response.json({ status: processed ? 'processed' : 'idle', processed });
    } catch (error) {
      await captureWorkerException(error, { operation: 'cleanup_worker' });
      return Response.json({ error: 'cleanup_worker_failed' }, { status: 503 });
    }
  }),
};
