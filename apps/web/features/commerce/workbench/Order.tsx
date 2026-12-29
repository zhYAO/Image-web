'use client';
import type { PackageOrderView, PackageQuoteView } from '@zimage/domain';
import { CommercePackagePanel } from '../CommercePackagePanel';
import { type Form, refPhoto } from './draft';
import type { useDraft } from './useDraft';
import { groupProblem, needsSplit, splitProducts } from './groups';
import { formProblem, selectedModules } from './plans';
import s from './workbench.module.css';

function packageInput(form: Form) {
  // Invalid drafts can still render. prepare() blocks creating a quote for them.
  const canonical = !needsSplit(form) && !groupProblem(form) ? splitProducts(form)[0]! : form;
  const photos = canonical.photos;
  return {
    sessionId: form.sessionId,
    imageModel: form.settings.model,
    selection: {
      advanced: form.detail.advanced,
      modules: selectedModules(form).map((m) => m.name),
      referenceCount: photos.length,
    },
    references: photos.map((p) => ({ role: p.role, id: p.id })),
  };
}
// The server validates its own quote and prices. This separate local
// signature invalidates an unaccepted confirmation on creative changes.
// Keep ephemeral upload status, history refreshes and display names out.
export function fingerprint(form: Form) {
  const input = packageInput(form);
  const canonical = !needsSplit(form) && !groupProblem(form) ? splitProducts(form)[0]! : form;
  return JSON.stringify({
    ...input,
    direction: {
      description: canonical.description.trim(),
      template: form.template,
      model: form.settings.model,
      provider: form.settings.provider,
      strategy: form.detail.strategy.trim(),
      orientation: form.orientation ?? 'auto',
      keepMood: form.keepMood !== false,
      variant: form.variant,
      alternatives: form.alternatives,
      modules: selectedModules(form).map((m) => [m.mode, m.mode === 'exact' ? m.text.trim() : '']),
      photos: canonical.photos.map((p) => [
        p.purpose,
        p.bindTo,
        p.pieces,
        p.view,
        p.region,
        p.report?.profile,
      ]),
    },
  });
}

export function orderForm(form: Form, value: PackageOrderView): Form {
  const { selection, imageModel } = value.quote;
  const same = form.sessionId === value.sessionId;
  const photos = value.references.map(
    (ref, index) =>
      (same && form.photos.find((p) => p.id === ref.id && p.role === ref.role)) ||
      refPhoto(ref.id, ref.role, index),
  );
  const products = photos.filter((p) => p.role === 'product');
  const root = products[0];
  const legacy = products.length > 1 && products.slice(1).some((p) => !p.bindTo);
  return {
    ...form,
    settings: {
      ...form.settings,
      provider: 'openai',
      resolution: value.quote.imageResolution === '2K' ? '2K' : '1K',
      model: imageModel,
    },
    description: form.description || value.review?.facts.slice(0, 1000) || '',
    photos: photos.map((p) =>
      legacy && p.role === 'product' && p !== root ? { ...p, purpose: 'supplement', bindTo: root?.key } : p,
    ),
    reviewedLegacy: legacy ? false : form.reviewedLegacy,
    sessionId: value.sessionId,
    detail: {
      ...form.detail,
      package: true,
      advanced: selection.advanced,
      modules: selection.modules.map((name) => ({
        ...((same && form.detail.modules.find((m) => m.name === name)) || {
          name,
          text: '',
          mode: 'auto' as const,
        }),
        enabled: true,
      })),
    },
  };
}

export function Order({
  state,
  order,
  onOrder,
  onQuote,
  availableMinor,
  waiting,
}: {
  state: ReturnType<typeof useDraft>;
  order?: PackageOrderView;
  onOrder: (order?: PackageOrderView) => void;
  onQuote: (quote?: PackageQuoteView) => void;
  availableMinor?: number;
  waiting: boolean;
}) {
  const { form, recovery, change, record, current } = state;
  const receipt = recovery.packageRecovery;
  function restore(value: PackageOrderView) {
    if (!receipt) return;
    const next = orderForm(form, value);
    change(next);
    record({ packageRecovery: { ...receipt, resumeFingerprint: fingerprint(next) } });
  }
  return (
    <div className={s.order}>
      <CommercePackagePanel
        onQuote={onQuote}
        availableMinor={availableMinor}
        awaitingReceipt={waiting}
        fingerprint={fingerprint(form)}
        order={order}
        recovery={receipt}
        initialName={form.description.split(/[，。\n]/)[0]?.slice(0, 160)}
        context={{ platform: 'amazon', language: 'zh-CN' }}
        prepare={async () => {
          const error = formProblem(current.current);
          if (error) throw Error(error);
          if (
            !current.current.manual &&
            current.current.photos.some((p) => p.purpose !== 'excluded' && p.observationFailed)
          )
            throw Error('请先重新观察原图或选择手工策划。');
          return packageInput(current.current);
        }}
        onOrder={onOrder}
        onRecovery={(value) => record({ packageRecovery: value })}
        onResume={restore}
        onConfirmed={(facts, _style, _name, value) => {
          if (
            !current.current.description.trim() &&
            receipt &&
            (receipt.resumeFingerprint ?? receipt.fingerprint) === fingerprint(current.current)
          ) {
            const next = { ...current.current, description: facts.slice(0, 1000) };
            change(next);
            record({
              packageRecovery: { ...receipt, orderId: value.id, resumeFingerprint: fingerprint(next) },
            });
          }
          onOrder(value);
        }}
      />
      {order?.planning && (
        <details className={s.disclosure} open>
          <summary>请核对整套策划</summary>
          <p>下列文案仅为建议。实际输出以各模块确认的文字为准。</p>
          <p>{order.planning.strategy}</p>
          {order.planning.modules.map((m) => (
            <p key={m.name}>
              <b>{m.name}</b>　{m.copy || '无文案'}
            </p>
          ))}
        </details>
      )}
    </div>
  );
}
