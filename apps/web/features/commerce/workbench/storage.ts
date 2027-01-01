import type { CommerceTask } from '@zimage/domain';
import { formSchema, recoverySchema, type Form, type Recovery } from './draft';
import type { ToolId } from './tools';
import { commerceHref, sessionHref } from '@/features/workspace/workspace-route';
import { readPending, submissionStorageKey } from '../commerce-submission';
import { MAX_DRAFT_AGE } from '../commerce-draft-storage';

export const draftRoot = 'zimage:commerce-draft:v21:';
const prefix = (owner: string) => draftRoot + encodeURIComponent(owner) + ':';
const key = (owner: string, form: Form) => prefix(owner) + form.tool + ':' + form.id;
const recoveryKey = (owner: string, id: string) =>
  'zimage:commerce-recovery:v21:' + encodeURIComponent(owner) + ':' + id;
const storeProblem = '浏览器无法可靠保存草稿或请求编号，请允许本站存储后再试。';
export function storeAvailable() {
  try {
    for (const storage of [sessionStorage, localStorage]) {
      const probe = 'zimage:storage-check:' + crypto.randomUUID();
      storage.setItem(probe, probe);
      if (storage.getItem(probe) !== probe) return false;
      storage.removeItem(probe);
    }
    return true;
  } catch {
    return false;
  }
}
export function readRecovery(owner: string, id: string): Recovery {
  try {
    const saved = sessionStorage.getItem(recoveryKey(owner, id));
    return saved ? recoverySchema.parse(JSON.parse(saved)) : {};
  } catch {
    throw Error(storeProblem);
  }
}
export function writeRecovery(owner: string, id: string, value: Recovery) {
  try {
    const raw = JSON.stringify(recoverySchema.parse(value));
    const name = recoveryKey(owner, id);
    if (raw === '{}') sessionStorage.removeItem(name);
    else {
      sessionStorage.setItem(name, raw);
      if (sessionStorage.getItem(name) !== raw) throw Error(storeProblem);
    }
  } catch {
    throw Error(storeProblem);
  }
}
export function lockedDraft(owner: string, form: Form) {
  const { creation, saved, packageRecovery } = readRecovery(owner, form.id);
  return Boolean(
    creation ||
    packageRecovery?.acceptAttempted ||
    packageRecovery?.orderId ||
    (saved && readPending(submissionStorageKey(saved.taskId))) ||
    (form.taskId && readPending(submissionStorageKey(form.taskId))),
  );
}
export type SavedDraft = { savedAt: number; draft: Form };
export function savedDrafts(owner: string): SavedDraft[] {
  const results: SavedDraft[] = [];
  try {
    for (const name of Object.keys(sessionStorage)) {
      if (!name.startsWith(prefix(owner))) continue;
      // A corrupt entry must not hide a later saved choice or pending receipt.
      const raw = sessionStorage.getItem(name);
      if (!raw) continue;
      let saved;
      try {
        saved = JSON.parse(raw);
      } catch {
        continue;
      }
      const parsed = formSchema.safeParse(saved?.draft);
      if (!parsed.success || !Number.isFinite(saved?.savedAt) || key(owner, parsed.data) !== name) continue;
      const draft = parsed.data;
      if (Date.now() - saved.savedAt >= MAX_DRAFT_AGE && !lockedDraft(owner, draft)) {
        sessionStorage.removeItem(name);
        continue;
      }
      results.push({ savedAt: saved.savedAt, draft });
    }
  } catch {
    /* The editor shows a blocking error on unavailable storage. */
  }
  return results.sort((a, b) => b.savedAt - a.savedAt);
}
export function latestDraft(owner: string, tool: ToolId, id?: string, taskId?: string) {
  return savedDrafts(owner).find(
    ({ draft: d }) => d.tool === tool && (!id || d.id === id) && d.taskId === taskId,
  )?.draft;
}
export function draftLink(draft: Form) {
  return draft.sessionId && draft.taskId
    ? sessionHref(draft.sessionId, draft.taskId, 'plan')
    : commerceHref(draft.tool, undefined, undefined, draft.set.mode, draft.id);
}
export function persistForm(owner: string, draft: Form) {
  try {
    sessionStorage.setItem(key(owner, draft), JSON.stringify({ savedAt: Date.now(), draft }));
  } catch {
    throw Error(storeProblem);
  }
}
export function forgetForm(owner: string, draft: Form) {
  if (lockedDraft(owner, draft)) throw Error('原请求或整套订单正在核对，请先恢复。');
  sessionStorage.removeItem(key(owner, draft));
  writeRecovery(owner, draft.id, {});
}
/** A server receipt retires its saved revision only, even if a newer edit exists. */
export function retireSubmittedDraft(owner: string, task: CommerceTask) {
  if (!task.runs.some((run) => run.revision === task.revision) || readPending(submissionStorageKey(task.id)))
    return;
  for (const { draft } of savedDrafts(owner)) {
    if (draft.sessionId !== task.sessionId) continue;
    try {
      const { saved, creation, packageRecovery } = readRecovery(owner, draft.id);
      if (
        creation ||
        saved?.taskId !== task.id ||
        saved.revision !== task.revision ||
        saved.sessionId !== task.sessionId
      )
        continue;
      if (packageRecovery && (!task.packageOrderId || task.packageOrderId !== packageRecovery.orderId))
        continue;
      sessionStorage.removeItem(key(owner, draft));
      writeRecovery(owner, draft.id, {});
    } catch {
      /* Leave damaged records for manual verification. */
    }
  }
}
export function replaceDraft(owner: string, form: Form, previous?: Form) {
  if (previous && lockedDraft(owner, previous)) throw Error('原请求或整套订单正在核对，请先恢复。');
  persistForm(owner, form);
  if (previous && previous.id !== form.id) forgetForm(owner, previous);
}
