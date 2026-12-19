import {
  freeImages,
  groupBySession,
  type CommerceTask,
  type LibraryBatch,
  type Session,
  type WorkspaceGateway,
} from '@zimage/domain';
import { mapInOrder } from '../map-in-order';
import { readPending, reconcileSubmission, submissionStorageKey } from '../commerce-submission';
import { sessionHref } from '@/features/workspace/workspace-route';
import { draftLink, readRecovery, retireSubmittedDraft, savedDrafts } from './storage';
import { hasDraftContent, titleFor } from './draft';
import { taskActions, deadlinePassed } from './useTask';
import { toolFor, type ToolId } from './tools';

export type Kind = 'tasks' | 'images';
type IndexItem = { id: string; sessionId: string; updatedAt: string };
const recent = (a: IndexItem, b: IndexItem) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
const stale = () => Error('记录已变化，请刷新后重试。');

export async function loadLibrary(
  gateway: WorkspaceGateway,
  kind: Kind,
  sessions: Session[],
  current: () => boolean,
  owner: string,
  prior: CommerceTask[] = [],
) {
  const active = sessions.filter((s) => s.status === 'active');
  const batches: LibraryBatch[] = [];
  const tasks: CommerceTask[] = [];
  let missed = 0;
  if (gateway.getLibrary) {
    const seen = new Set<string>();
    const index = new Map<string, IndexItem>();
    let after: string | undefined;
    do {
      const page = await gateway.getLibrary({ kind, after });
      if (!current() || page.kind !== kind || (page.next && seen.has(page.next))) throw stale();
      if (page.kind === 'tasks') for (const row of page.tasks) index.set(row.id, row);
      else batches.push(...page.batches);
      after = page.next;
      if (after) seen.add(after);
    } while (after);
    if (kind === 'tasks') {
      if (!gateway.commerce) throw stale();
      const previous = new Map(prior.map((t) => [t.id, t]));
      const rows = await mapInOrder([...index.values()].sort(recent), 3, async (row) => {
        if (!current()) throw stale();
        const entry = previous.get(row.id);
        const receipt = readPending(submissionStorageKey(row.id));
        if (
          entry &&
          !receipt &&
          entry.updatedAt === row.updatedAt &&
          entry.sessionId === row.sessionId &&
          taskActions(entry).finished &&
          !Object.values(entry.referenceExpiresAt ?? {}).some(deadlinePassed) &&
          !entry.runs.some((run) => run.items.some((i) => deadlinePassed(i.assetExpiresAt)))
        )
          return entry;
        try {
          const task = await gateway.commerce!.get(row.id, receipt?.requestId);
          if (task.id !== row.id || task.sessionId !== row.sessionId) throw stale();
          if (current()) {
            reconcileSubmission(task);
            retireSubmittedDraft(owner, task);
          }
          return task;
        } catch {
          missed++;
          return;
        }
      });
      for (const row of rows) if (row) tasks.push(row);
    }
  } else {
    // Local/in-memory gateways implement only the session API. Never remove a
    // whole mixed session when just one batch belongs to commerce.
    await mapInOrder(active, 3, async (s) => {
      if (!current()) throw stale();
      try {
        const commerce = (await gateway.commerce?.list(s.id)) ?? [];
        tasks.push(...commerce.filter((t) => t.sessionId === s.id));
        if (kind === 'images') {
          const timeline = await gateway.getTimeline(s.id);
          const groups = timeline.flatMap((item) =>
            item.type === 'generation' && item.batch.sessionId === s.id
              ? [
                  {
                    sessionId: s.id,
                    id: item.batch.id,
                    createdAt: item.batch.createdAt,
                    images: item.batch.assets
                      .filter((i) => i.status === 'succeeded')
                      .map((i) => ({
                        id: i.id,
                        expiresAt: i.expiresAt,
                        expired: !!i.expired || deadlinePassed(i.expiresAt),
                      })),
                  },
                ]
              : [],
          );
          batches.push(
            ...freeImages(
              groups,
              commerce.flatMap((t) => t.runs.flatMap((r) => r.items)),
            ),
          );
        }
      } catch {
        missed++;
      }
    });
  }
  const valid = tasks.filter(
    (t) => !t.archived && toolFor(t.scene) && !(t.scene === 'apparel-catalog' && !t.apparel),
  );
  return { tasks: valid.sort(recent), groups: groupBySession(batches), missed };
}

export type TaskState = 'draft' | 'pending' | 'review' | 'failed' | 'completed' | 'expired';
export type RecordRow = {
  key: string;
  title: string;
  tool: ToolId;
  updatedAt: string;
  label: string;
  state: TaskState;
  info: string;
  progress: string;
  action: string;
  href: string;
  task?: CommerceTask;
  photo?: string;
};
export function recordRows(owner: string, tasks: CommerceTask[]) {
  const rows = new Map<string, RecordRow>();
  for (const task of tasks) {
    const status = taskActions(task);
    const { receipt, review, pending, rows: slots, available } = status;
    const failed = slots.filter((s) => !s.review && s.latest?.status === 'failed').length;
    const checking = slots.filter((s) => s.review).length;
    const size = !!task.apparel?.modules.some((m) => m.kind === 'rendered');
    const unavailable = !available.length && slots.some((s) => s.latest?.expired);
    const state: TaskState =
      receipt || review
        ? 'review'
        : failed
          ? 'failed'
          : pending
            ? 'pending'
            : !task.runs.length
              ? 'draft'
              : unavailable
                ? 'expired'
                : 'completed';
    const label = receipt
      ? '待核对'
      : failed && available.length === slots.length
        ? '补生失败'
        : failed && available.length === 0
          ? '生成失败'
          : status.label;
    const issue = [failed && failed + ' 张失败', checking && checking + ' 张待核对']
      .filter(Boolean)
      .join('，');
    const info = receipt
      ? '请核对原请求'
      : issue ||
        (size
          ? '另有 1 张免费尺码图'
          : task.scene === 'product-main'
            ? '自定义'
            : task.slots[0]?.aspectRatio);
    const href = sessionHref(
      task.sessionId,
      task.id,
      state === 'draft' && status.canAdjust ? 'plan' : 'results',
    );
    const action =
      state === 'draft'
        ? '继续编辑'
        : state === 'review' || state === 'failed'
          ? '查看异常'
          : state === 'pending'
            ? '查看进度'
            : '查看结果';
    rows.set(task.id, {
      key: task.id,
      title: task.brief.name,
      tool: toolFor(task.scene)!.id,
      updatedAt: task.updatedAt,
      info: [info, '版本 ' + task.revision].filter(Boolean).join(' · '),
      label,
      state,
      href,
      action,
      task,
      progress: available.length + ' / ' + slots.length + (size ? ' 张 AI 图' : ' 张'),
    });
  }
  for (const { draft, savedAt } of savedDrafts(owner)) {
    let recovery;
    try {
      recovery = readRecovery(owner, draft.id);
    } catch {
      continue;
    }
    const taskId = draft.taskId ?? recovery.saved?.taskId ?? recovery.creation?.taskId;
    const original = taskId && rows.get(taskId);
    if (original && original.state !== 'draft') continue;
    const pending = !!(
      recovery.creation ||
      recovery.packageRecovery?.acceptAttempted ||
      recovery.packageRecovery?.orderId
    );
    if (!pending && !taskId && !hasDraftContent(draft)) continue;
    const count = draft.photos.filter((p) => p.id).length;
    const key = taskId ?? draft.id;
    rows.set(key, {
      key,
      title: titleFor(draft),
      tool: draft.tool,
      updatedAt: new Date(savedAt).toISOString(),
      info: pending
        ? '已保留原请求编号'
        : count +
          ' 张素材' +
          (draft.tool === 'apparel-catalog'
            ? ' · 已填 ' +
              draft.apparel.sizeRows.filter((r) => Object.values(r).some((v) => v.trim())).length +
              ' 行尺码'
            : ''),
      state: pending ? 'review' : 'draft',
      progress: '—',
      label: pending ? '待恢复' : '未提交草稿',
      href: draftLink(draft),
      action: pending ? '继续核对' : '继续编辑',
      photo: draft.photos.find((p) => p.id)?.id,
    });
  }
  return [...rows.values()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}
