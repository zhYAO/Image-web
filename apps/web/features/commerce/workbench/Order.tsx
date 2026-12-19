'use client';
import type { PackageOrderView, PackageQuoteView } from '@zimage/domain';
import { CommercePackagePanel } from '../CommercePackagePanel';
import { type Form, refPhoto } from './draft';
import type { useDraft } from './useDraft';
import { formProblem, selectedModules } from './plans';
import s from './workbench.module.css';

function packageInput(form: Form) {
  return {
    sessionId: form.sessionId,
    imageModel: form.settings.model,
    selection: {
      advanced: form.detail.advanced,
      modules: selectedModules(form).map((m) => m.name),
      referenceCount: form.photos.length,
    },
    references: form.photos.map((p) => ({ role: p.role, id: p.id })),
  };
}
export const fingerprint = (form: Form) => JSON.stringify(packageInput(form));

export function orderForm(form: Form, value: PackageOrderView): Form {
  const { selection, imageModel } = value.quote;
  return {
    ...form,
    settings: {
      ...form.settings,
      provider: 'openai',
      resolution: value.quote.imageResolution === '2K' ? '2K' : '1K',
      model: imageModel,
    },
    description: form.description || value.review?.facts.slice(0, 1000) || '',
    photos: value.references.map((ref, index) => refPhoto(ref.id, ref.role, index)),
    sessionId: value.sessionId,
    detail: {
      ...form.detail,
      package: true,
      advanced: selection.advanced,
      modules: selection.modules.map((name) => ({ name, enabled: true, text: '', mode: 'auto' })),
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
          return packageInput(current.current);
        }}
        onOrder={onOrder}
        onRecovery={(value) => record({ packageRecovery: value })}
        onResume={restore}
        onConfirmed={(facts, _style, _name, value) => {
          if (!current.current.description.trim())
            change((d) => ({ ...d, description: facts.slice(0, 1000) }));
          onOrder(value);
        }}
      />
      {order?.planning && (
        <details className={s.disclosure} open>
          <summary>请核对整套策划</summary>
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
