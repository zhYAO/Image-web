import { z } from 'zod';

const imageSchema = z.object({ id: z.uuid(), expired: z.boolean(), expiresAt: z.string().optional() });
const libraryBatchSchema = z.object({
  sessionId: z.uuid(),
  id: z.uuid(),
  createdAt: z.string(),
  images: z.array(imageSchema),
});
export type LibraryBatch = z.infer<typeof libraryBatchSchema>;
export const libraryQuerySchema = z.object({
  kind: z.enum(['tasks', 'images']),
  after: z.uuid().optional(),
});
export const libraryPageSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('tasks'),
    tasks: z.array(z.object({ id: z.uuid(), sessionId: z.uuid(), updatedAt: z.string() })),
    next: z.uuid().optional(),
  }),
  z.object({ kind: z.literal('images'), batches: z.array(libraryBatchSchema), next: z.uuid().optional() }),
]);
export type LibraryQuery = z.infer<typeof libraryQuerySchema>;
export type LibraryPage = z.infer<typeof libraryPageSchema>;
export function freeImages(
  batches: LibraryBatch[],
  paid: { batchId: string; generationId: string }[],
): LibraryBatch[] {
  const batchIds = new Set(paid.map((p) => p.batchId));
  const imageIds = new Set(paid.map((p) => p.generationId));
  return batches
    .filter((b) => !batchIds.has(b.id))
    .map((b) => ({ ...b, images: b.images.filter((i) => !imageIds.has(i.id)) }))
    .filter((b) => b.images.length);
}
export type ImageGroup = Omit<LibraryBatch, 'id'> & { turns: number };
export function groupBySession(batches: LibraryBatch[]) {
  const groups = new Map<string, ImageGroup>();
  const seen = new Set<string>();
  for (const batch of batches.slice().sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))) {
    const images = batch.images.filter((i) => !seen.has(i.id));
    if (!images.length) continue;
    for (const image of images) seen.add(image.id);
    const { sessionId, createdAt } = batch;
    const group = groups.get(sessionId) ?? { sessionId, createdAt, images: [], turns: 0 };
    group.images.push(...images);
    group.turns++;
    groups.set(sessionId, group);
  }
  return [...groups.values()];
}
