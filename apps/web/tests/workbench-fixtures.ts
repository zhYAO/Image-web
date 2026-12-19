import type { CommerceTask } from '@zimage/domain';
import { initialDraft, refPhoto, type Form } from '@/features/commerce/workbench/draft';
import { buildPlan } from '@/features/commerce/workbench/plans';

export const id = () => crypto.randomUUID();
const settings = {
  provider: 'openai',
  model: 'gpt-image-2.6-flare',
  resolution: '1K' as const,
  aspectRatio: '1:1' as const,
};
export const draft = (tool: Form['tool'] = 'product-set', photos = 1) => {
  const form = initialDraft(tool, settings);
  form.description = '帆布单肩包';
  form.photos = Array.from({ length: photos }, (_, i) =>
    refPhoto(id(), tool === 'clone' ? 'style' : 'product', i),
  );
  return form;
};
export function completed(form: Form): CommerceTask {
  const plan = buildPlan(form);
  const items = plan.slots.map(({ id: slotId }) => ({
    slotId,
    generationId: id(),
    batchId: id(),
    status: 'succeeded' as const,
    compatibilityHash: slotId,
    selectionVersion: 1,
    url: 'https://test.invalid/image.webp',
  }));
  const now = new Date().toISOString();
  return {
    ...plan,
    id: id(),
    sessionId: id(),
    revision: 1,
    createdAt: now,
    updatedAt: now,
    archived: false,
    slotHashes: Object.fromEntries(items.map((i) => [i.slotId, i.compatibilityHash])),
    runs: [{ id: id(), createdAt: now, requestId: id(), revision: 1, items }],
    selections: items.map((i) => ({ ...i, version: 1 })),
  };
}
