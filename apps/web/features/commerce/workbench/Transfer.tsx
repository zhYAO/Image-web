'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import type { CommerceGateway, CommerceTask } from '@zimage/domain';
import { fromTask, transferDetail, type Form } from './draft';
import { draftLink, latestDraft, lockedDraft, replaceDraft } from './storage';
import { deadlinePassed, taskActions } from './useTask';
import { canReplan, originalIds, replanFromOriginals } from './replan';
import { toolFor } from './tools';
import { Reference } from './Fields';
import { messageOf } from './uploads';
import { Modal, Notice } from './Shell';
import type { Navigate } from './Editor';
import s from './workbench.module.css';

export type TransferMode = 'detail' | 'reuse' | 'replan';

async function validatedOriginals(gateway: CommerceGateway, task: CommerceTask, mode: TransferMode) {
  if (mode !== 'replan')
    return filterReferences(
      gateway,
      task,
      mode === 'detail'
        ? task.brief.productReferenceIds
        : task.apparel?.logoReferenceId
          ? [task.apparel.logoReferenceId]
          : [],
    );
  const current = await gateway.get(task.id);
  if (
    current.id !== task.id ||
    current.sessionId !== task.sessionId ||
    current.revision !== task.revision ||
    !canReplan(current)
  )
    throw Error('原任务已变化，请刷新后再重新策划。');
  const ids = originalIds(current);
  const before = originalIds(task);
  if (ids.length !== before.length || ids.some((id, i) => id !== before[i]))
    throw Error('原任务已变化，请刷新后再重新策划。');
  const available = await filterReferences(gateway, current, ids);
  if (available.length !== ids.length) throw Error('商品图或参考图已失效，请重新上传。本次未新建草稿。');
  return available;
}
export const canTransfer = (task: CommerceTask) =>
  task.scene !== 'detail' &&
  task.brief.productReferenceIds.length > 0 &&
  taskActions(task).finished &&
  !taskActions(task).receipt;
export async function filterReferences(gateway: CommerceGateway, task: CommerceTask, ids: string[]) {
  const result: string[] = [];
  for (const id of ids) {
    if (deadlinePassed(task.referenceExpiresAt?.[id])) continue;
    const ref = await gateway.referenceUrl?.(id, true);
    if (ref?.expired) continue;
    if (!ref?.url) throw Error('暂时无法核对原图，请稍后重试。');
    result.push(id);
  }
  return result;
}
export function Transfer({
  task,
  mode,
  owner,
  gateway,
  navigate,
  close,
}: {
  task: CommerceTask;
  mode: TransferMode;
  owner: string;
  gateway: CommerceGateway;
  navigate: Navigate;
  close: () => void;
}) {
  const detail = mode === 'detail';
  const replan = mode === 'replan';
  const tool = detail ? 'detail' : toolFor(task.scene)!.id;
  const [existing] = useState(() => latestDraft(owner, tool));
  const [available, set] = useState<string[]>();
  const [selection, choose] = useState<string[]>([]);
  const [includeLogo, include] = useState(false);
  const [error, fail] = useState('');
  const [attempt, retry] = useState(0);
  const [replace, confirm] = useState(false);
  const logo = task.apparel?.logoReferenceId;
  const over = Boolean(detail && available && available.length > 6);
  let locked = false;
  try {
    locked = !!existing && lockedDraft(owner, existing);
  } catch {
    locked = true;
  }
  const canContinue = !existing || (!locked && replace);
  useEffect(() => {
    if (!canContinue) return;
    let live = true;
    void validatedOriginals(gateway, task, mode)
      .then((ids) => {
        if (!live) return;
        set(ids);
        if (ids.length <= 6) choose(ids);
      })
      .catch((e) => {
        if (live) fail(messageOf(e, '无法验证原图，请稍后重试。'));
      });
    return () => {
      live = false;
    };
  }, [gateway, task, mode, attempt, canContinue]);
  function proceed() {
    if (!available || !canContinue || (over && !selection.length)) return;
    try {
      if (detail ? !canTransfer(task) : !taskActions(task).canReuse)
        throw Error('任务状态已变化，请先刷新。');
      const previous = latestDraft(owner, tool);
      if (previous?.id !== existing?.id) throw Error('当前草稿已变化，请重新打开后核对。');
      const form: Form = replan
        ? replanFromOriginals(task)
        : detail
          ? transferDetail(task, selection, task.brief.productReferenceIds.length - available.length)
          : fromTask(task, 'reuse', !!logo && includeLogo && available.includes(logo));
      replaceDraft(owner, form, existing);
      close();
      navigate(draftLink(form));
    } catch (e) {
      fail(messageOf(e));
    }
  }
  return (
    <Modal
      title={replan ? '用原图重新策划' : detail ? '用原图做 A+ 详情页' : '复用配置做新款'}
      onClose={close}
    >
      {!canContinue && existing ? (
        <>
          <Notice
            text={
              locked
                ? '原草稿有关联的待核对请求或订单，请先恢复，不可覆盖。'
                : '已有该工具的草稿，替换会清除旧草稿中的资料。'
            }
          />
          <div className={s.between}>
            <Link className={s.primary} href={draftLink(existing)}>
              继续原草稿
            </Link>
            {!locked && (
              <button type="button" className={s.secondary} onClick={() => confirm(true)}>
                {detail ? '替换为本次原图' : '确认替换草稿'}
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          {replan ? (
            <p>
              重新观察本次原图，保留商品、参考图和手写要求，尽量错开已用取景。打开草稿免费，确认生成后按整组重新计费。原订单和选图保持不变。
            </p>
          ) : detail ? (
            <p>只带入有效商品原图和已确认的商品描述。打开草稿不扣费。</p>
          ) : (
            <p>沿用原来的模板、比例和模块顺序。请为新款上传商品图，重新填写商品和尺码资料。</p>
          )}
          {available ? (
            <>
              {detail && (
                <p className={s.muted}>
                  {available.length
                    ? over
                      ? '请选择 1–6 张商品原图，按原顺序带入。'
                      : '可带入 ' + available.length + ' 张商品原图。'
                    : '原图已过期，保留描述后请重新上传商品图。'}
                  {!!available.length &&
                    available.length < task.brief.productReferenceIds.length &&
                    '已跳过 ' + (task.brief.productReferenceIds.length - available.length) + ' 张过期图片。'}
                </p>
              )}
              {detail && !!available.length && (
                <div className={s.row}>
                  {available.map((id, i) => {
                    const checked = selection.includes(id);
                    return (
                      <button
                        key={id}
                        className={s.chooseRef}
                        type="button"
                        aria-pressed={checked}
                        disabled={!over || (!checked && selection.length >= 6)}
                        onClick={() =>
                          choose(checked ? selection.filter((v) => v !== id) : [...selection, id])
                        }
                      >
                        <Reference passive gateway={gateway} id={id} name={'商品原图 ' + (i + 1)} />
                        {checked && <Check size={16} />}
                      </button>
                    );
                  })}
                </div>
              )}
              {!detail && logo && available.includes(logo) && (
                <label className={s.row}>
                  <input
                    className={s.check}
                    type="checkbox"
                    checked={includeLogo}
                    onChange={(e) => include(e.target.checked)}
                  />
                  带入原 Logo，占用 1 个上传名额
                </label>
              )}
              <button
                type="button"
                onClick={proceed}
                disabled={over && !selection.length}
                className={s.primary}
              >
                {replan
                  ? '重新策划 ' + task.slots.length + ' 张'
                  : detail && selection.length
                    ? '带入 ' + selection.length + ' 张原图'
                    : '打开新草稿'}
              </button>
            </>
          ) : (
            !error && <p role="status">正在核对原图…</p>
          )}
        </>
      )}
      {error && (
        <Notice
          level="danger"
          text={error}
          retry={() => {
            fail('');
            retry(attempt + 1);
          }}
        />
      )}
    </Modal>
  );
}
