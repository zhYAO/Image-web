// Keep output in input order, refill slots immediately, and drain active work on
// the first failure before a caller can release its lock or retry the operation.
export async function mapInOrder<T, R>(items: readonly T[], limit: 2 | 3, processItem: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let cursor = 0;
  let failure: { cause: unknown } | undefined;
  async function worker() {
    while (!failure && cursor < items.length) {
      const index = cursor++;
      try { results[index] = await processItem(items[index]!, index); }
      catch (cause) { failure ??= { cause }; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  if (failure) throw failure.cause;
  return results;
}
