import { MAX_UPLOAD_BYTES, selectedSetImage, type CommerceGateway, type CommerceSlot, type CommerceTask } from '@zimage/domain';
import { commerceItemNeedsReview, unsettledCommerceItem } from './commerce-ui';

export function listingProgress(task: CommerceTask) {
  const all = task.runs.flatMap(run => run.items);
  const rows = task.slots.map(slot => {
    const compatible = (hash: string) => hash === task.slotHashes[slot.id];
    const latest = all.filter(item => item.slotId === slot.id && compatible(item.compatibilityHash)).at(-1);
    const image = selectedSetImage(task, slot.id);
    return { slot, latest, image, review: commerceItemNeedsReview(latest) };
  });
  const available = rows.filter(row => row.image).map(row => row.slot.id);
  const pending = rows.some(row => !row.review && unsettledCommerceItem(row.latest));
  const review = rows.some(row => row.review);
  const finished = !task.archived && !pending && !review && !rows.some(row => row.latest?.status === 'failed') && available.length === rows.length && rows.length > 0;
  const label = task.archived ? '已归档' : !task.runs.length ? '待确认' : pending ? '生成中' : review ? '结果待核对'
    : finished ? '已完成' : rows.some(row => row.latest?.expired) ? '图片已过期' : available.length ? '部分完成' : '未完成';
  return { rows, available, pending, review, finished, label };
}

export async function readReferenceFile(gateway: CommerceGateway, task: CommerceTask, slot: CommerceSlot, generationId: string) {
  const blob = await gateway.previewForDelivery?.(task.id, task.revision, slot.id, generationId)
    .catch(() => undefined);
  if (!blob) throw new Error('暂时无法读取图片，请从原会话查看。');
  if (!blob.size || blob.type !== 'image/png' || blob.size > MAX_UPLOAD_BYTES) {
    throw new Error('图片无法直接用作参考，请下载后调整大小再上传。');
  }
  return new File([blob], `${task.brief.name} · ${slot.role}.png`, { type: blob.type });
}

function key(owner: string, task: CommerceTask) {
  return `zimage:set-download:${owner}:${task.id}`;
}

// Old tabs may retain a format preference. It cannot authorize a download.
export function deliveryFor(owner: string, task: CommerceTask): {format:'jpg'|'png'} | undefined {
  try {
    const intent = JSON.parse(sessionStorage.getItem(key(owner, task)) ?? 'null');
    const run = task.runs.at(-1);
    if (intent && run && !task.archived && intent.run === run.id && intent.revision === task.revision &&
        run.revision === task.revision && ['jpg', 'png'].includes(intent.format) &&
        Number.isFinite(intent.created) && Date.now() - intent.created < 86400000) return {format:intent.format};
  } catch { /* No auto-download on unexpected storage data. */ }
}
