import {
  commerceImageInputs,
  compileCommerceSlot,
  type CommercePlan,
  type CommerceSlot,
  formatCredits,
  imageCreditItem,
  quoteCredits,
  WorkspaceError,
  type CreditCatalog,
  type CreditItem,
  type CreditWallet,
} from '@zimage/domain';
import type { Form } from './draft';
import { messageOf } from './uploads';
import { outputCount } from './plans';

export function quote(catalog: CreditCatalog | undefined, items: CreditItem[]) {
  if (!catalog?.enabled || !items.length) return;
  try {
    return quoteCredits(catalog, items);
  } catch {
    return;
  }
}
function imageKey(plan: CommercePlan, s: CommerceSlot) {
  return JSON.stringify([
    plan.templateId,
    // The server includes the garment compiler version in the paid slot hash,
    // including when a background-only prompt is otherwise byte-identical.
    plan.apparel?.presentation?.version,
    commerceImageInputs(s),
    compileCommerceSlot({ ...plan.brief, name: '' }, s, plan.templateId, plan.slots, plan.apparel),
  ]);
}
export function chargeableSlots(form: Form, plan: CommercePlan) {
  const old = form.previousPlan;
  const replayable =
    (old?.retouch?.stage === 'preview' && plan.retouch?.stage === 'preview') ||
    (old?.editor?.direction && plan.editor?.direction) ||
    (old?.apparel?.presentation && plan.apparel?.presentation);
  if (!old || !replayable || !form.taskId || form.detail.package) return plan.slots.map((s) => s.id);
  return plan.slots
    .filter((s) => {
      if (!form.retained?.includes(s.id) || form.forceSlots?.includes(s.id)) return true;
      const prior = old.slots.find((o) => o.id === s.id);
      return !prior || imageKey(old, prior) !== imageKey(plan, s);
    })
    .map((s) => s.id);
}
export const formItems = (form: Form) =>
  Array.from({ length: outputCount(form) }, () => imageCreditItem({ ...form.settings, count: 1 }));
export function shortage(total: number, available: number) {
  return `需要 ${formatCredits(total)}，可用 ${formatCredits(available)}，还差 ${formatCredits(Math.max(0, total - available))} 积分。`;
}
export function chargeError(error: unknown, price?: number, wallet?: CreditWallet) {
  if (error instanceof WorkspaceError) {
    const { apiCode, requestId } = error.safe;
    if (apiCode === 'price_changed')
      return (
        '报价已更新，原报价 ' +
        (price === undefined ? '已失效' : formatCredits(price) + ' 积分') +
        '。请核对最新报价后再次确认。'
      );
    if (apiCode === 'quota_exceeded') return '已达使用额度上限，额度恢复后可继续。' + error.safe.message;
    if (apiCode === 'insufficient_credits')
      return price !== undefined && wallet && price > wallet.availableMinor
        ? shortage(price, wallet.availableMinor)
        : '可用积分不足，请刷新余额或调整方案。';
    if (apiCode === 'billing_pending')
      return '结果仍在核对，请勿重复生成。' + (requestId ? '请求编号 ' + requestId : '请恢复原订单状态。');
    if (apiCode === 'conflict') return '任务状态或版本已变化，请重新读取原任务。';
  }
  return messageOf(error);
}
