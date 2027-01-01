import { shotCamera, studioRoom, studyArea, type CommerceTask } from '@zimage/domain';
import { fromTask, initialDraft, type Form } from './draft';
import { taskActions } from './useTask';

export function originalIds(task: CommerceTask) {
  return [...task.brief.productReferenceIds, ...task.brief.styleReferenceIds];
}

export function replanPriceNotice(task: CommerceTask) {
  return task.retouch?.mode === 'first'
    ? '打开草稿免费。先确认一张新首图的费用，采纳后再确认余图费用。原订单和选图保持不变。'
    : '打开草稿免费，确认生成后按整组重新计费。原订单和选图保持不变。';
}

// A fresh shoot is distinct from replacing a failed result, editing a
// purchased revision or transferring a template to an unrelated SKU.
export function canReplan(task: CommerceTask) {
  if (task.retouch?.stage === 'preview') return false;
  const d = task.editor?.direction;
  if (!d || task.apparel || task.packageOrderId || task.brief.cloneMode === 'faithful') return false;
  const actions = taskActions(task);
  if (
    !actions.finished ||
    !actions.canAdjust ||
    task.runs.some((r) =>
      r.items.some((i) => i.needsReview || i.status === 'pending' || i.status === 'processing'),
    )
  )
    return false;
  const refs = originalIds(task);
  // A pre-retouch receipt can lack a map. Transfer rechecks each URL.
  // New proof orders and partial maps must verify every original up front.
  const now = Date.now();
  if (
    !refs.length ||
    ((task.retouch || task.referenceExpiresAt) &&
      refs.some((id) => !(Date.parse(task.referenceExpiresAt?.[id] ?? '') > now)))
  )
    return false;
  return task.slots.some((s) => {
    const source = s.shoot?.source;
    if (!source || source === 'white' || source === 'faithful' || source === 'recommended') return false;
    if (source === 'sample' || source === 'suggested') return true;
    return !s.instruction.trim() && !shotCamera(task.brief, s, task.slots).view?.fixed;
  });
}

export function replanFromOriginals(task: CommerceTask): Form {
  if (!canReplan(task)) throw Error('原任务已变化或素材失效，请刷新后核对。');
  const restored = fromTask(task, 'adjust');
  const d = task.editor!.direction!;
  // canReplan already requires a successful compatible selection for
  // every slot, including the detail. A reused slot id alone is insufficient.
  const area = task.slots.map((s) => studyArea(s.shoot)).find((value) => !!value);
  const rooms = new Set(
    task.slots.flatMap((s) => {
      const room = !s.module && !s.instruction.trim() ? studioRoom(s.shoot) : undefined;
      return room === undefined ? [] : [room];
    }),
  );
  const priorShoot = {
    ...(area && { study: area }),
    ...(rooms.size && rooms.size <= 3 && { rooms: [...rooms] }),
    variants: [...new Set([d.variant, ...Object.values(d.override ?? {})])],
    scenes:
      task.scene === 'product-set' || d.sampleScene
        ? task.slots.map((s) =>
            s.shoot?.source === 'sample' || s.shoot?.source === 'suggested' ? s.shoot.environment : null,
          )
        : [],
  };
  // Start from a blank purchase. Retain the original session for storage
  // authorization and copy only explicit inputs. Observe every photo anew.
  return {
    ...initialDraft(restored.tool, restored.settings, restored.set.mode),
    sessionId: task.sessionId,
    retouchMode: task.retouch?.mode === 'first' ? 'first' : undefined,
    template: restored.template,
    description: restored.description,
    keepMood: restored.keepMood,
    creativeMain: restored.creativeMain,
    orientation: restored.orientation,
    photos: restored.photos.map((p, i) => ({
      ...p,
      report: undefined,
      priorShoot: i === 0 ? priorShoot : undefined,
    })),
    set: restored.set,
    clone: restored.clone,
    detail: restored.detail,
    notice: '已带入本次原图和拍摄要求，请核对新的分镜。' + replanPriceNotice(task),
  };
}
