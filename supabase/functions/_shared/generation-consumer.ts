export type ClaimOutcome = 'processed' | 'idle' | 'failed';

// Leave a full per-claim execution budget and room for the last claim RPC.
export async function consumeGenerationQueue(runOne: () => Promise<ClaimOutcome>) {
  const latestStart = performance.now() + 12_000;
  async function consumeLane() {
    let processed = 0;
    do {
      const result = await runOne();
      if (result === 'failed') return { processed, failed: true };
      if (result === 'idle') break;
      processed++;
    } while (processed < 4 && performance.now() < latestStart);
    return { processed, failed: false };
  }
  const lanes = await Promise.all([consumeLane(), consumeLane()]);
  return {
    processed: lanes.reduce((sum, lane) => sum + lane.processed, 0),
    failed: lanes.some(lane => lane.failed),
  };
}
