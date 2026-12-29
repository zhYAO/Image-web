'use client';
import { useState } from 'react';
import Link from 'next/link';
import type { CommerceTask, ProviderCapability } from '@zimage/domain';
import { Editor, type EditorProps } from './Editor';
import { Shell, Notice } from './Shell';
import { taskActions, useTask } from './useTask';
import { toolFor } from './tools';
import { latestDraft, lockedDraft } from './storage';
import { fromTask } from './draft';
import { restoreForm } from './NewDraft';
import { Results } from './Results';
import s from './workbench.module.css';

type Props = Omit<EditorProps, 'initial'> & {
  sessionId: string;
  taskId: string;
  adjust: boolean;
  capabilities: ProviderCapability[];
  onReference?: (file: File) => void;
  onSettled?: (id: string) => void;
};
function Adjustment({ task, ...props }: Props & { task: CommerceTask }) {
  const [initial] = useState(() => {
    const existing = latestDraft(props.owner, toolFor(task.scene)!.id, undefined, task.id);
    if (existing) {
      let locked = true;
      try {
        locked = lockedDraft(props.owner, existing);
      } catch {
        /* The editor blocks paid actions if the receipt cannot be read. */
      }
      if (locked || existing.revision === task.revision)
        return restoreForm(existing, props.capabilities, locked);
    }
    return restoreForm(fromTask(task, 'adjust'), props.capabilities, false);
  });
  return <Editor {...props} initial={initial} />;
}
export function TaskPage(props: Props) {
  // Never keep a prior viewer, checkmark or late async callback across owners.
  return <CurrentTask key={[props.owner, props.sessionId, props.taskId].join(':')} {...props} />;
}
function CurrentTask(props: Props) {
  const state = useTask(props.gateway, props.sessionId, props.taskId, props.owner, props.onSettled);
  const { task, error, refresh } = state;
  if (!task || !toolFor(task.scene))
    return (
      <Shell title="生成结果" area="tasks" onNew={props.onNew}>
        <div className={s.page}>
          {error || task ? (
            <>
              <Notice
                level="danger"
                text={task ? '原工具已下线，请返回工具目录。' : error}
                retry={task ? undefined : () => void refresh()}
              />
              <div className={s.row}>
                <Link href="/create" className={s.secondary}>
                  返回工具目录
                </Link>
                <Link href="/workspace?view=tasks" className={s.link}>
                  查看任务记录
                </Link>
              </div>
            </>
          ) : (
            <p role="status">正在核对任务状态…</p>
          )}
        </div>
      </Shell>
    );
  if (props.adjust && taskActions(task).canAdjust) return <Adjustment task={task} {...props} />;
  return <Results {...props} {...state} task={task} />;
}
