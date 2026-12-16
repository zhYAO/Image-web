import type { CommerceTask } from '@zimage/domain';
import { commerceItemNeedsReview, unsettledCommerceItem } from './commerce-ui';
import type { SetDelivery } from './product-set-draft';

export function listingProgress(task: CommerceTask) {
  const all = task.runs.flatMap(run => run.items);
  const rows = task.slots.map(slot => {
    const compatible = (hash: string) => hash === task.slotHashes[slot.id];
    const latest = all.filter(item => item.slotId === slot.id && compatible(item.compatibilityHash)).at(-1);
    const selection = task.selections.find(item => item.slotId === slot.id && compatible(item.compatibilityHash));
    const image = selection && all.find(item => item.slotId === slot.id && item.generationId === selection.generationId &&
      compatible(item.compatibilityHash) && item.status === 'succeeded' && !item.expired);
    return { slot, latest, image, review: commerceItemNeedsReview(latest) };
  });
  const available = rows.filter(row => row.image).map(row => row.slot.id);
  const pending = rows.some(row => !row.review && unsettledCommerceItem(row.latest));
  const review = rows.some(row => row.review);
  const finished = !task.archived && !pending && !review && available.length === rows.length && rows.length > 0;
  const label = task.archived ? '已归档' : !task.runs.length ? '待确认' : pending ? '生成中' : review ? '结果待核对'
    : finished ? '已完成' : rows.some(row => row.latest?.expired) ? '图片已过期' : available.length ? '部分完成' : '未完成';
  return { rows, available, pending, review, finished, label };
}

type Intent = SetDelivery & { revision: number; run: string; created: number };
function key(owner: string, task: CommerceTask) {
  return `zimage:set-download:${owner}:${task.id}`;
}

// Only a successful explicit submit can schedule an automatic ZIP. A regular
// history visit, manual generation or a different run cannot opt in.
export function scheduleDelivery(owner: string, task: CommerceTask, delivery: SetDelivery) {
  const run = task.runs.at(-1);
  if (!run || run.revision !== task.revision || task.archived) return;
  const intent: Intent = { ...delivery, revision: task.revision, run: run.id, created: Date.now() };
  try { sessionStorage.setItem(key(owner, task), JSON.stringify(intent)); }
  catch { /* Storage unavailable: the manual download remains available. */ }
}

export function deliveryFor(owner: string, task: CommerceTask): Intent | undefined {
  try {
    const intent = JSON.parse(sessionStorage.getItem(key(owner, task)) ?? 'null');
    const run = task.runs.at(-1);
    if (intent && run && !task.archived && intent.run === run.id && intent.revision === task.revision &&
        run.revision === task.revision && ['jpg', 'png'].includes(intent.format) &&
        Number.isFinite(intent.created) && Date.now() - intent.created < 86400000) return intent;
  } catch { /* No auto-download on unexpected storage data. */ }
}

export function claimDelivery(owner: string, task: CommerceTask): SetDelivery | undefined {
  const intent = deliveryFor(owner, task);
  const run = task.runs.at(-1);
  if (intent?.automatic !== true || !run) return;
  const { finished, rows } = listingProgress(task);
  if (!finished || run.items.length !== rows.length ||
      !rows.every(({ slot, image }) => image && run.items.some(item =>
        item.slotId === slot.id && item.generationId === image.generationId && item.status === 'succeeded' &&
        !item.expired && item.compatibilityHash === task.slotHashes[slot.id]))) return;
  // Claim synchronously, before network I/O or an effect replay (StrictMode).
  try { sessionStorage.setItem(key(owner, task), JSON.stringify({ ...intent, automatic: false })); }
  catch { return; }
  return intent;
}
