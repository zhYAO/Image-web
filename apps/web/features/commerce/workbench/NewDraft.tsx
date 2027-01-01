'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { defaultPackageClient } from '@/gateways/commerce-package-gateway';
import { sessionHref } from '@/features/workspace/workspace-route';
import { Shell, Notice } from './Shell';
import { orderForm, fingerprint } from './Order';
import { messageOf } from './uploads';
import s from './workbench.module.css';
import type { ProviderCapability } from '@zimage/domain';
import type { SetMode } from '@/features/workspace/workspace-route';
import { commerceGenerationPreset, currentCommerceSettings } from '../commerce-presets';
import { initialDraft, type Form } from './draft';
import { latestDraft, lockedDraft, persistForm, readRecovery, savedDrafts, writeRecovery } from './storage';
import { Editor, type EditorProps } from './Editor';
import type { ToolId } from './tools';

export function restoreForm(form: Form, capabilities: ProviderCapability[], locked: boolean) {
  return {
    ...form,
    settings: locked ? form.settings : currentCommerceSettings(capabilities, form.settings),
    photos: form.photos.map((p) => (!p.id && !p.error ? { ...p, error: '上传未完成，请重新选择图片。' } : p)),
  };
}
type NewProps = Omit<EditorProps, 'initial'> & {
  tool: ToolId;
  mode?: SetMode;
  draftId?: string;
  orderId?: string;
  capabilities: ProviderCapability[];
};
export function NewDraft(props: NewProps) {
  if (props.tool === 'detail' && props.orderId) return <ResumeOrder {...props} orderId={props.orderId} />;
  return <OrdinaryDraft {...props} />;
}
function OrdinaryDraft({ tool, mode, draftId, capabilities, ...props }: NewProps) {
  const [{ initial, fresh }] = useState(() => {
    const existing = latestDraft(props.owner, tool, draftId);
    if (existing) {
      let locked = true;
      try {
        locked = lockedDraft(props.owner, existing);
      } catch {
        /* useDraft blocks spending on invalid storage */
      }
      const form = restoreForm(existing, capabilities, locked);
      if (tool === 'product-set' && !locked && !draftId) form.set = { ...form.set, mode: mode ?? 'listing' };
      if (!form.notice && !form.photos.some((p) => p.sourceScene)) form.notice = '已恢复本标签页的草稿。';
      return { initial: form, fresh: false };
    }
    const draft = initialDraft(tool, commerceGenerationPreset(capabilities), mode);
    if (draftId) {
      draft.notice = '原草稿已到期或不在当前标签页，请重新选择图片。';
      draft.noticeLevel = 'warning';
    }
    return { initial: draft, fresh: !draftId && !props.orderId };
  });
  return (
    <Editor
      {...props}
      initial={initial}
      newUpload={fresh}
      routeMode={mode ?? (draftId ? initial.set.mode : 'listing')}
      linkedDraftId={draftId}
    />
  );
}

// Read-only entry point from account history, including after loss of tab storage.
function ResumeOrder({
  orderId,
  capabilities,
  owner,
  navigate,
  onNew,
  ...props
}: NewProps & { orderId: string }) {
  const [form, setForm] = useState<Form>();
  const [error, fail] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    void defaultPackageClient
      .read({ orderId })
      .then((order) => {
        if (!live) return;
        if (order.id !== orderId) throw Error('订单不匹配，请从积分明细重新打开。');
        if (order.taskId) {
          navigate(sessionHref(order.sessionId, order.taskId, 'results'), true);
          return;
        }
        if (order.settled) throw Error('该订单已结束，请从积分明细核对结算。');
        const saved = savedDrafts(owner).find(
          ({ draft }) =>
            draft.tool === 'detail' &&
            draft.sessionId === order.sessionId &&
            readRecovery(owner, draft.id).packageRecovery?.orderId === orderId,
        );
        if (saved) {
          setForm(saved.draft);
          return;
        }
        const next = orderForm(initialDraft('detail', commerceGenerationPreset(capabilities)), order);
        next.notice = '已恢复原整套订单，请继续核对。';
        const receipt = {
          orderId,
          acceptAttempted: true,
          fingerprint: fingerprint(next),
          references: order.references,
        };
        // Write its lock first. Never leave an editable unpaid copy if storage fails.
        writeRecovery(owner, next.id, { packageRecovery: receipt });
        persistForm(owner, next);
        setForm(next);
      })
      .catch((e) => {
        if (live) fail(messageOf(e, '暂时无法找回订单，请刷新原订单。'));
      });
    return () => {
      live = false;
    };
  }, [owner, orderId, capabilities, navigate, attempt]);
  if (!form)
    return (
      <Shell area="detail" title="找回整套订单" onNew={onNew}>
        <div className={s.page}>
          {error ? (
            <Notice
              level="danger"
              text={error}
              retry={() => {
                fail('');
                retry((n) => n + 1);
              }}
            />
          ) : (
            <p role="status">正在核对原订单…</p>
          )}
          <Link className={s.link} href="/account">
            返回积分明细
          </Link>
        </div>
      </Shell>
    );
  return <Editor {...props} initial={form} owner={owner} navigate={navigate} onNew={onNew} />;
}
