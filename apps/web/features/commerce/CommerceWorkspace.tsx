import { ImageGallery } from '@/features/controls/PreviewImage';
import { CommerceSelect } from "./CommerceSelect";
import { useApparelTasks } from './use-apparel-tasks';
import { hasApparelDraft } from './apparel-draft-storage';
import {
  parseCommerceEdit,
  COMMERCE_SCENES,
  COMMERCE_PLATFORMS,
  type CommerceBrief,
  type CommerceGateway,
  type CommerceScene,
  type CommercePlan,
  type UploadReference,
  type CommerceTask,
  type CreativeCommerceTask,
  type TimelineItem,
} from "@zimage/domain";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";

import Link from "next/link";
import { ArrowLeft, Layers3, Plus } from "lucide-react";
import { TemplatePreview } from "./TemplatePreview";
import { CommerceExample } from './CommerceExample';
import { LegacyCreativeBatchHistory } from './LegacyCreativeBatchHistory';
import { templateName } from "./commerce-ui";
import type {
  CommerceEditRequest,
  CommerceConfirmationRequest,
} from "./CommerceTaskCard";
import { isListingSet } from '@zimage/domain';
import { scheduleDelivery } from './product-set-delivery';
import type { SetDelivery } from './product-set-draft';
const ProductSetResults = lazy(() => import('./ProductSetResults'));
import type { CommerceWizardProps } from "./CommerceWizard";
const CommerceWizard = lazy(() => import("./CommerceWizard").then(module => ({ default: module.CommerceWizard })));
import { planOf, isExplicitImageRequest, unsettledCommerceItem } from "./commerce-ui";
import { useCommerceTasks } from "./use-commerce-tasks";
import { notifyCreditsChanged } from '@/gateways/credit-events';
import { isLocalCommerceDraft, type CommerceView } from "@/features/workspace/workspace-route";
import { loadCommerceDraft, clearCommerceDraft } from "./commerce-draft-storage";
import styles from "./commerce.module.css";

const ApparelWorkspace = lazy(() => import('./ApparelWorkspace').then(module => ({ default: module.ApparelWorkspace })));
const CommerceTaskCard = lazy(() => import("./CommerceTaskCard").then(module => ({ default: module.CommerceTaskCard })));

export interface CommerceWorkspaceHandle {
  open(scene: CommerceScene, prompt?: string): void;
  edit(message: string): boolean;
}
export interface CommerceLaunch {
  initialTemplateId?: string;
  prompt?: string;
  scene: CommerceScene;
  platform?: CommerceBrief["platform"];
  sessionId: string;
}
type Draft = CommerceLaunch & {
  id: string;
  prompt?: string;
  seedPlan?: CommercePlan;
  sourceProduct?: CommerceWizardProps['sourceProduct'];
};

export function CommerceWorkspace({
  ref,
  gateway,
  sessionId,
  launch,
  ownerKey = 'local',
  ensureSession,
  onSavedSession,
  onDraftSessionsChange,
  requestedTaskId,
  requestedBatchId,
  requestedView,
  routeDriven = false,
  onViewChange,
  onExitDraft,
  items,
  timelineLoading = false,
  renderTimeline,
  onReferencesAdopt,
  onUseReference,
  onPrepareApparelModelPrompt,
  onDraftSaved,
  onModeChange,
  onTaskChanged,
  ...wizardProps
}: {
  ref: Ref<CommerceWorkspaceHandle>;
  gateway?: CommerceGateway;
  sessionId?: string;
  launch?: CommerceLaunch;
  ownerKey?: string;
  ensureSession?: (title: string, requestId: string) => Promise<string>;
  onSavedSession?: (task: CreativeCommerceTask, sourceId: string) => void;
  onDraftSessionsChange?: (ids: string[]) => void;
  requestedTaskId?: string;
  requestedBatchId?: string;
  requestedView?: CommerceView;
  routeDriven?: boolean;
  onViewChange?: (sessionId: string, taskId: string, view?: CommerceView) => void;
  onExitDraft?: () => void;
  onDraftSaved?: (name: string, saved: boolean, shooting?: string) => void;
  onUseReference?: (file: File) => void;
  onPrepareApparelModelPrompt?: (prompt: string, references: UploadReference[]) => boolean;
  onModeChange?: (sessionId: string | undefined, active: boolean, scene?: CommerceScene) => void;
  onTaskChanged?: (sessionId: string) => void | Promise<unknown>;
  onReferencesAdopt: (
    references: UploadReference[],
    sessionId: string,
    sourceIds?: string[],
  ) => boolean;
  items: TimelineItem[];
  timelineLoading?: boolean;
  renderTimeline: (
    items: TimelineItem[],
    tail: boolean,
    hasCommerce: boolean,
    loading: boolean,
  ) => ReactNode;
} & Pick<
  CommerceWizardProps,
  | "capabilities"
  | "references"
  | "referencesPreparing"
  | "settings"
  | "onReferenceAdd"
  | "onReferenceRemove"
  | "onReferenceUploaded"
>) {
  const [pendingSubmissions, setPendingSubmissions] = useState<
    Record<string, string | undefined>
  >({});
  const markSubmissionPending = useCallback(
    (taskId: string, pending: boolean, taskSessionId: string) =>
      setPendingSubmissions((current) => {
        const next = pending ? taskSessionId : undefined;
        return current[taskId] === next
          ? current
          : { ...current, [taskId]: next };
      }),
    [],
  );
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [selectedBySession, setSelectedBySession] = useState<Record<string, string>>({});
  const requestedForPolling = requestedTaskId ?? (routeDriven ? undefined : selectedBySession[sessionId ?? ""]);
  const draftForPolling = drafts.some(draft => draft.sessionId === sessionId);
  const pollTarget = requestedBatchId || (draftForPolling && (!requestedForPolling || requestedForPolling === 'draft'))
    ? false : requestedForPolling ?? 'latest';
  const { tasks, cachedTasks, accept, error, loading, refresh } =
    useCommerceTasks(
      gateway,
      isLocalCommerceDraft(sessionId) ? undefined : sessionId,
      Boolean(
        sessionId && pollTarget && Object.entries(pendingSubmissions).some(([id, pendingSession]) =>
          pendingSession === sessionId && (pollTarget === 'latest' || id === pollTarget)),
      ),
      pollTarget,
    );
  const apparelPollTarget = pollTarget === false ? false : requestedForPolling
    ? tasks.some(task => task.id === requestedForPolling) ? false : requestedForPolling
    : tasks.length ? false : 'latest';
  const apparel = useApparelTasks(gateway?.apparel, isLocalCommerceDraft(sessionId) ? undefined : sessionId, apparelPollTarget);
  const acceptAndRefresh = useCallback((task: CommerceTask) => {
    accept(task);
    void Promise.resolve(onTaskChanged?.(task.sessionId)).catch(() => undefined);
  }, [accept, onTaskChanged]);
  const reconciledItems = useRef(new Set<string>());
  useEffect(() => {
    const changedSessions = new Set<string>();
    for (const task of cachedTasks) {
      for (const run of task.runs) {
        for (const item of run.items) {
          if (unsettledCommerceItem(item)) continue;
          const key = `${ownerKey}:${task.id}:${run.id}:${item.generationId}:${item.status}`;
          if (reconciledItems.current.has(key)) continue;
          reconciledItems.current.add(key);
          changedSessions.add(task.sessionId);
        }
      }
    }
    if (!changedSessions.size) return;
    // Polling and manual reconciliation both arrive as task snapshots. Re-read
    // authoritative balances after settlement; an unknown result stays frozen.
    notifyCreditsChanged();
    for (const id of changedSessions) void Promise.resolve(onTaskChanged?.(id)).catch(() => undefined);
  }, [cachedTasks, ownerKey, onTaskChanged]);
  const [panels, setPanels] = useState<
    Record<string, "examples" | "plan" | "results">
  >({});
  const chooseTask = (id: string, targetSession = sessionId) => {
    if (targetSession) {
      setSelectedBySession(current => ({ ...current, [targetSession]: id }));
      onViewChange?.(targetSession, id);
    }
  };
  const [note, setNote] = useState<string>();
  const [noteSession, setNoteSession] = useState(sessionId);
  if (noteSession !== sessionId) {
    setNoteSession(sessionId);
    setNote(undefined);
  }
  const [autoStartTasks, setAutoStartTasks] = useState<Record<string, boolean>>(
    {},
  );
  const [confirmations, setConfirmations] = useState<
    Record<string, CommerceConfirmationRequest>
  >({});
  const [edits, setEdits] = useState<Record<string, CommerceEditRequest>>({});
  const [promotedStyles, setPromotedStyles] = useState<
    Record<string, string[]>
  >({});
  const promotionKeys = useRef(new Map<string, string>());
  const [consumedLaunch, setConsumedLaunch] = useState<string>();
  const open = (scene: CommerceScene, prompt?: string) => {
    if (!sessionId) return;
    chooseTask("draft");
    const existing = drafts.find((draft) => draft.sessionId === sessionId);
    if (existing) {
      if (existing.scene === scene && prompt) {
        setDrafts((current) =>
          current.map((draft) =>
            draft.id === existing.id ? { ...draft, prompt } : draft,
          ),
        );
        setNote(
          "已把本次要求加入当前草稿，生成时将使用最新内容。",
        );
      } else
        setNote("已保留当前未保存方案。请先完成或取消它，再开始新的商品方案。");
      return;
    }
    setDrafts((current) => [
      ...current,
      { id: crypto.randomUUID(), sessionId, scene, prompt },
    ]);
    setNote(undefined);
  };
  useImperativeHandle(ref, () => ({
    open,
    edit(message) {
      // Ordinary sessions must not be intercepted by commerce edit grammar.
      if (
        !tasks.length &&
        !drafts.some((draft) => draft.sessionId === sessionId)
      )
        return false;
      const task =
        tasks.find((item) => item.id === selectedBySession[sessionId ?? ""]) ??
        (tasks.length === 1 ? tasks[0] : undefined);
      if (
        isExplicitImageRequest(message) &&
        /这(?:一)?套|当前(?:方案|任务|套图)|剩余(?:的)?(?:图|图片)|这些图/.test(
          message,
        )
      ) {
        if (!task)
          setNote(
            drafts.some((draft) => draft.sessionId === sessionId)
              ? "请先完成当前草案并保存分图方案，再确认生成。"
              : "请先选择要生成的任务，明确本次方案和图片。",
          );
        else {
          setConfirmations((current) => ({
            ...current,
            [task.id]: {
              id: crypto.randomUUID(),
              selection: /剩余/.test(message) ? "remaining" : "all",
            },
          }));
          setNote(
            `已定位「${task.brief.name}」方案 v${task.revision}，请在任务卡核对图片和额度后确认生成。`,
          );
          document
            .getElementById(`commerce-task-${task.id}`)
            ?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
        }
        return true;
      }
      const parsed = parseCommerceEdit(message, task?.slots.length ?? 8);
      if (!parsed) return false;
      if (!task) {
        setNote(
          "请先点击要修改任务的“在对话中修改此任务”，明确本次修改属于哪一套图片。",
        );
        return true;
      }
      setEdits((current) => ({
        ...current,
        [task.id]: { id: crypto.randomUUID(), ...parsed },
      }));
      setNote(
        `正在修改「${task.brief.name}」方案 v${task.revision}；保存后需再次确认。`,
      );
      return true;
    },
  }));
  useEffect(() => {
    let cancelled = false;
    // Restore tab-local drafts after the parent has resolved session ownership.
    void Promise.resolve().then(() => {
      if (cancelled || !sessionId) return;
      const restored = loadCommerceDraft(`${ownerKey}:${sessionId}`);
      const next = launch?.sessionId === sessionId ? launch : restored ? { sessionId, scene: restored.scene } : hasApparelDraft(`${ownerKey}:${sessionId}`) ? { sessionId, scene: 'apparel-catalog' as const } : undefined;
      if (!next) return;
      setConsumedLaunch(sessionId);
      setDrafts(current => current.some(draft => draft.sessionId === sessionId) ? current : [...current, { ...next, id: crypto.randomUUID() }]);
    });
    return () => { cancelled = true; };
  }, [launch, sessionId, ownerKey]);
  useEffect(() => { onDraftSessionsChange?.(drafts.map(draft => draft.sessionId)); }, [drafts, onDraftSessionsChange]);
  const promote = async (task: CommerceTask, generationId: string) => {
    if (!gateway || !sessionId || task.sessionId !== sessionId) return;
    const currentDraft = drafts.find((draft) => draft.sessionId === sessionId);
    const taskIds = [
      ...task.brief.productReferenceIds,
      ...task.brief.styleReferenceIds,
    ];
    if (
      !currentDraft &&
      wizardProps.references.some(
        (reference) => !reference.id || !taskIds.includes(reference.id),
      )
    ) {
      throw new Error(
        "输入区还有其他素材。请先完成当前创作或明确移除这些素材，再采用此任务的样图。",
      );
    }
    const base: UploadReference[] = currentDraft
      ? wizardProps.references
      : taskIds.map(
          (id, index) =>
            wizardProps.references.find((reference) => reference.id === id) ?? {
              id,
              name: `已保存素材 ${index + 1}`,
              mimeType: "",
              size: 0,
              status: "ready",
            },
        );
    if (base.length >= 4) {
      // Expose the existing references so removal is an actionable user choice.
      if (!currentDraft && onReferencesAdopt(base, sessionId))
        setDrafts((current) => [
          ...current,
          {
            id: crypto.randomUUID(),
            scene: task.scene,
            sessionId,
            seedPlan: planOf(task),
          },
        ]);
      chooseTask("draft");
      const message =
        "商品图与风格图合计最多 4 张，请先明确移除一张，再从当前会话任务中选择原任务并采用样图；不会自动替换。";
      setNote(message);
      throw new Error(message);
    }
    const key = `${task.id}:${generationId}`;
    let requestId = promotionKeys.current.get(key);
    if (!requestId) {
      requestId = crypto.randomUUID();
      promotionKeys.current.set(key, requestId);
    }
    const reference = await gateway.promote(task.id, {
      requestId,
      generationId,
    });
    const next = base.some((item) => item.id === reference.id)
      ? base
      : [...base, { ...reference, status: "ready" as const }];
    if (!onReferencesAdopt(next, sessionId))
      throw new Error(
        "当前会话或素材已变化，请返回原会话并确保合计不超过 4 张后重试。",
      );
    chooseTask("draft");
    setPromotedStyles((current) => ({
      ...current,
      [sessionId]: [...(current[sessionId] ?? []), reference.id],
    }));
    if (!currentDraft)
      setDrafts((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          scene: task.scene,
          sessionId,
          seedPlan: planOf(task),
        },
      ]);
    setNote(
      "样图已加入当前草案并标为风格参考。请检查素材和分图方案，保存并确认后才生成；原任务已保留。",
    );
  };
  const underlying = new Set(
    tasks.flatMap((task) =>
      task.runs.flatMap((run) => run.items.map((item) => item.batchId)),
    ),
  );
  const visible = items.filter(
    (item) => item.type !== "generation" || !underlying.has(item.batch.id),
  );
  const hasCommerce = Boolean(
    tasks.length || apparel.tasks.length || requestedBatchId ||
    drafts.some((draft) => draft.sessionId === sessionId) ||
    (launch && launch.sessionId === sessionId && consumedLaunch !== launch.sessionId),
  );

  const saved = (draft: Draft, task: CommerceTask, generate = false, delivery?: SetDelivery) => {
    if (delivery) scheduleDelivery(ownerKey, task, delivery);
    if (generate)
      setAutoStartTasks((current) => ({ ...current, [task.id]: true }));
    acceptAndRefresh(task);
    setSelectedBySession(current => ({ ...current, [task.sessionId]: task.id }));
    setPanels((current) => ({
      ...current,
      [task.id]: generate || task.runs.length ? "results" : "plan",
    }));
    setDrafts((current) => current.filter((item) => item.id !== draft.id));
    setNote(generate || task.runs.length ? undefined : "方案已保存，可随时生成。");
    onSavedSession?.(task, draft.sessionId);
  };
  const coordinatedLoading = timelineLoading || loading;
  const currentDraft = drafts.find((draft) => draft.sessionId === sessionId);
  const requestedTask = requestedTaskId ?? (routeDriven ? undefined : selectedBySession[sessionId ?? ""]);
  const selectedTask =
    tasks.find((task) => task.id === requestedTask) ?? (requestedTaskId && requestedTaskId !== "draft" ? undefined : tasks.at(-1));
  const selectedApparel = apparel.tasks.find(task => task.id === requestedTask) ?? (!requestedTask && !tasks.length ? apparel.tasks.at(-1) : undefined);
  const showDraft = Boolean(
    !requestedBatchId && currentDraft &&
    (!requestedTask ||
      requestedTask === "draft" ||
      !tasks.some((task) => task.id === requestedTask) && !selectedApparel),
  );
  const activeScene = requestedBatchId ? undefined : showDraft ? currentDraft?.scene : selectedApparel ? 'apparel-catalog' : selectedTask?.scene;
  useEffect(() => { onModeChange?.(sessionId, hasCommerce, activeScene); }, [sessionId, hasCommerce, activeScene, onModeChange]);
  const panelKey = showDraft ? currentDraft!.id : (selectedTask?.id ?? "");
  const panel =
    requestedView ?? ((!routeDriven || showDraft) ? panels[panelKey] : undefined) ??
    (showDraft ? "examples" : selectedTask?.runs.length ? "results" : "plan");
  const setPanel = (value: CommerceView) => {
    setPanels(current => ({ ...current, [panelKey]: value }));
    if (sessionId && selectedTask && !showDraft) onViewChange?.(sessionId, selectedTask.id, value);
  };
  const [manageId, setManageId] = useState<string>();
  const listingResults = routeDriven && selectedTask && !showDraft && !requestedBatchId &&
    panel === 'results' && isListingSet(selectedTask) && selectedTask.runs.length > 0;
  const simplifiedResults = listingResults && selectedTask?.id !== manageId;
  const continueProduct = (scene: CommerceScene) => {
    if (!sessionId || !selectedTask || selectedTask.sessionId !== sessionId || selectedTask.archived ||
        scene === 'apparel-catalog' || !selectedTask.brief.productReferenceIds.length) return;
    if (currentDraft) {
      chooseTask('draft');
      setNote('已保留当前草稿。完成或取消草稿后可用原图继续。');
      return;
    }
    const { name, description, facts, productReferenceIds } = selectedTask.brief;
    const references = productReferenceIds.map((id, index): UploadReference =>
      wizardProps.references.find(ref => ref.id === id) ??
      { id, name: `商品原图 ${index + 1}`, size: 0, mimeType: '', status: 'ready' });
    // Never carry style references or silently replace unrelated composer files.
    if (!onReferencesAdopt(references, sessionId, [...productReferenceIds, ...selectedTask.brief.styleReferenceIds])) {
      setNote('当前会话或素材已变化，请先处理输入区的其他素材。');
      return;
    }
    setPromotedStyles(current => ({ ...current, [sessionId]: [] }));
    setDrafts(current => [...current, { id: crypto.randomUUID(), sessionId, scene,
      sourceProduct: { name, description, facts, productReferenceIds } }]);
    setNote('已沿用商品原图，无需重新上传。确认生成后才扣费。');
    chooseTask('draft');
  };
  const reuseAction = selectedTask && !selectedTask.archived && selectedTask.brief.productReferenceIds.length > 0
    ? <div className={styles.reuseAction}>
      <CommerceSelect aria-label="用原图继续" value="" disabled={wizardProps.referencesPreparing}
        onChange={id => { const target = COMMERCE_SCENES.find(s => s.id === id); if (target) continueProduct(target.id); }}>
        <option value="" disabled>用原图继续</option>
        {COMMERCE_SCENES.filter(s => s.id !== 'apparel-catalog').map(s =>
          <option key={s.id} value={s.id}>{s.name}</option>)}
      </CommerceSelect>
    </div> : null;
  const panelTabs = (
    <div
      className={styles.workbenchTabs}
      role="group"
      aria-label="电商工作台视图"
    >
      <button
        aria-pressed={panel === "examples"}
        onClick={() => setPanel("examples")}
      >
        示例
      </button>
      <button aria-pressed={panel === "plan"} onClick={() => setPanel("plan")}>
        方案
      </button>
      <button
        aria-pressed={panel === "results"}
        disabled={showDraft}
        onClick={() => setPanel("results")}
      >
        结果
      </button>
    </div>
  );
  if (activeScene === 'apparel-catalog' && sessionId) return <section className={styles.commerceRoot}>
    {(!routeDriven || !isLocalCommerceDraft(sessionId)) && <header className={styles.workbenchHeader}><Link href="/create"><ArrowLeft size={15}/>创作方式</Link><span>服装商品图片</span><button className={styles.refreshTask} type="button" onClick={() => void apparel.refresh()}>手动刷新任务</button>
      {apparel.tasks.length > 0 && <label className={styles.taskHistory}>当前会话<CommerceSelect aria-label="当前会话任务" value={showDraft?'draft':selectedApparel?.id??''} onChange={value=>chooseTask(value)}>{currentDraft&&<option value="draft">新方案 · 尚未保存</option>}{[...apparel.tasks].reverse().map(task=><option key={task.id} value={task.id}>{task.plan.brief.name} · v{task.revision}</option>)}{[...tasks].reverse().map(task=><option key={task.id} value={task.id}>{task.brief.name} · v{task.revision}</option>)}</CommerceSelect></label>}
    </header>}
    {apparel.error&&<p role="alert">{apparel.error}<button onClick={()=>void apparel.refresh()}>重试任务载入</button></p>}
    {apparel.loading ? <p role="status">正在载入服装任务…</p> : (
      <Suspense fallback={<p role="status">正在载入服装任务…</p>}>
        <ApparelWorkspace key={`${ownerKey}:${sessionId}:${showDraft ? 'new' : selectedApparel?.id ?? 'new'}`}
          ownerKey={ownerKey} sessionId={sessionId} task={showDraft ? undefined : selectedApparel}
          gateway={gateway?.apparel} references={wizardProps.references}
          referencesPreparing={wizardProps.referencesPreparing}
          onReferenceAdd={wizardProps.onReferenceAdd} onReferenceRemove={wizardProps.onReferenceRemove}
          onDraftSaved={onDraftSaved} onPrepareModelPrompt={onPrepareApparelModelPrompt} />
      </Suspense>
    )}
  </section>;
  return (
    <section className={hasCommerce ? styles.commerceRoot : undefined} data-listing={!!simplifiedResults || (routeDriven && showDraft && activeScene === "product-set")}>
      {gateway && sessionId && !isLocalCommerceDraft(sessionId) && requestedTaskId && requestedTaskId !== "draft"
        && !selectedTask && !selectedApparel && !coordinatedLoading && !apparel.loading && !error && !apparel.error
        && <p role="alert">任务不存在或不属于此会话，请选择其他任务。</p>}
      {error && (
        <p className={styles.notice} role="alert">
          电商任务加载失败：{error}
          {!hasCommerce && " 普通对话和单张生图仍可使用。"}
          <button onClick={() => void refresh().catch(() => undefined)}>
            重试任务载入
          </button>
        </p>
      )}
      {note && hasCommerce && (
        <p className={styles.notice} role="status">
          {note}
        </p>
      )}
      {listingResults && manageId === selectedTask?.id && <button type="button" className={styles.refreshTask}
        onClick={() => setManageId(undefined)}>返回套图结果</button>}
      {simplifiedResults && gateway && selectedTask && !coordinatedLoading &&
        <Suspense fallback={<p role="status">正在载入套图…</p>}>
          <ProductSetResults key={selectedTask.id + ':' + selectedTask.revision + ':' + selectedTask.runs.at(-1)?.id}
            owner={ownerKey} task={selectedTask} gateway={gateway} references={wizardProps.references} onReuse={onUseReference}
            onContinueProduct={!wizardProps.referencesPreparing && !selectedTask.archived && selectedTask.brief.productReferenceIds.length
              ? continueProduct : undefined}
            onPlan={() => setPanel('plan')} onManage={() => setManageId(selectedTask.id)} refresh={refresh} />
        </Suspense>}
      {hasCommerce && !simplifiedResults && (!showDraft || tasks.length > 0) && !requestedBatchId && !coordinatedLoading && (
        <header className={styles.workbenchHeader}>
          <Link href="/create">
            <ArrowLeft size={15} aria-hidden />
            创作方式
          </Link>
          <span>
            <Layers3 size={17} aria-hidden />
            {(showDraft ? currentDraft?.scene : selectedTask?.scene) === "xhs-poster" ? "小红书海报工作台" : "电商工作台"}
          </span>
          {(tasks.length > 0 || currentDraft) && (
            <label className={styles.taskHistory}>
              当前会话
              <CommerceSelect
                aria-label="当前会话任务"
                value={showDraft ? "draft" : (selectedTask?.id ?? "")}
                onChange={(value) => chooseTask(value)}
              >
                {currentDraft && (
                  <option value="draft">新方案 · 尚未保存</option>
                )}
                {apparel.tasks.map(task => <option key={task.id} value={task.id}>{task.plan.brief.name} · v{task.revision}</option>)}
                {[...tasks].reverse().map((task) => (
                  <option value={task.id} key={task.id}>
                    {task.brief.name} · v{task.revision}
                    {task.archived ? " · 已归档" : ""}
                  </option>
                ))}
              </CommerceSelect>
            </label>
          )}
          {selectedTask && !showDraft && <button className={styles.refreshTask} type="button" onClick={() => void refresh().catch(() => undefined)}>
            手动刷新任务
          </button>}
        </header>
      )}
      {/* Each task stays mounted across history switches so pending submissions and edits keep their identity. */}
      <div
        className={styles.savedWorkbench}
        hidden={
          simplifiedResults || !hasCommerce || showDraft || !selectedTask || coordinatedLoading || Boolean(requestedBatchId)
        }
      >
        <aside className={styles.savedBrief} aria-label={selectedTask?.brief.contentMode === "content" ? "已保存内容资料" : "已保存商品资料"}>
          {selectedTask && (
            <>
              <p className={styles.eyebrow}>{selectedTask.brief.contentMode === "content" ? "内容资料" : "商品资料"} · 已保存</p>
              <h2>{selectedTask.brief.name}</h2>
              <p className={styles.note}>
                {
                  COMMERCE_SCENES.find(
                    (scene) => scene.id === selectedTask.scene,
                  )?.name
                }{" "}
                · 方案 v{selectedTask.revision}
              </p>
              <dl>
                {selectedTask.brief.description && <div><dt>商品描述</dt><dd>{selectedTask.brief.description}</dd></div>}
                <div>
                  <dt>投放平台</dt>
                  <dd>
                    {
                      COMMERCE_PLATFORMS.find(
                        (platform) =>
                          platform.id === selectedTask.brief.platform,
                      )?.name
                    }
                  </dd>
                </div>
                <div>
                  <dt>创作用途</dt>
                  <dd>{selectedTask.brief.placement}</dd>
                </div>
                <div>
                  <dt>{selectedTask.brief.contentMode === "content" ? "内容事实" : "商品事实"}</dt>
                  <dd>{selectedTask.brief.facts || (selectedTask.brief.contentMode === "content" ? "未补充" : "以真实商品图为准")}</dd>
                </div>
                <div>
                  <dt>{selectedTask.brief.contentMode === "content" ? "内容要点" : "核心卖点"}</dt>
                  <dd>{selectedTask.brief.sellingPoints || "未补充"}</dd>
                </div>
                <div>
                  <dt>风格方向</dt>
                  <dd>{templateName(selectedTask.templateId)}</dd>
                </div>
                <div>
                  <dt>素材与数量</dt>
                  <dd>
                    {selectedTask.brief.productReferenceIds.length} 张{selectedTask.brief.contentMode === "content" ? "内容参考图" : "商品图"} ·{" "}
                    {selectedTask.brief.styleReferenceIds.length} 张风格图
                    <br />
                    {selectedTask.slots.length} 张方案图片
                  </dd>
                </div>
              </dl>
              <div className={styles.savedBriefActions}>
                <p className={styles.note}>
                  修改当前方案，或用原图制作其他商品图。
                </p>
                {!simplifiedResults && reuseAction}
                <button onClick={() => open(selectedTask.scene)}>
                  <Plus size={15} aria-hidden />
                  新建{selectedTask.brief.contentMode === "content" ? "内容" : "商品"}方案
                </button>
              </div>
            </>
          )}
        </aside>
        <section className={styles.savedOutput} aria-label="电商方案与结果">
          {panelTabs}
          <div className={styles.outputScroll}>
            <div hidden={panel !== "examples"}>
              {selectedTask && (
                <>
                  <h2>效果示例</h2>
                  <p className={styles.note}>
                    原创构图示例，仅用于展示流程；实际生成使用所选模板和你的商品资料。
                  </p>
                  {['product-set', 'detail', 'clone', 'product-main'].includes(selectedTask.scene) ? <CommerceExample scene={selectedTask.scene} /> : <ImageGallery>
                    <div className={styles.structureGrid}>
                      {selectedTask.slots.map((slot, index) => (
                        <div className={styles.structureCard} key={slot.id}>
                          <span className={styles.structureNumber}>
                            {String(index + 1).padStart(2, "0")}
                          </span>
                          <TemplatePreview templateId={selectedTask.templateId} role={slot.role} />
                          <strong>{slot.role}</strong>
                        </div>
                      ))}
                    </div>
                  </ImageGallery>}
                </>
              )}
            </div>
            {cachedTasks.map((task) => (
              <div
                key={task.id}
                hidden={
                  task.sessionId !== sessionId ||
                  task.id !== selectedTask?.id ||
                  panel === "examples" ||
                  coordinatedLoading
                }
              >
                {gateway && !(simplifiedResults && task.id === selectedTask?.id) && (
                  <ImageGallery>
                    <Suspense fallback={<p role="status">正在载入任务…</p>}><CommerceTaskCard
                      task={task}
                      active={hasCommerce && !showDraft && !requestedBatchId && task.sessionId === sessionId && task.id === selectedTask?.id && panel === 'results' && !coordinatedLoading}
                      view={panel === "plan" ? "plan" : "results"}
                      autoStart={autoStartTasks[task.id]}
                      gateway={gateway}
                      capabilities={wizardProps.capabilities}
                      onTask={acceptAndRefresh}
                      onSubmitted={() =>
                        setPanels((current) => ({
                          ...current,
                          [task.id]: "results",
                        }))
                      }
                      editRequest={edits[task.id]}
                      confirmationRequest={confirmations[task.id]}
                      onSubmissionPendingChange={markSubmissionPending}
                      onPromote={promote}
                      previewReferences={wizardProps.references}
                      originalPreviewUrl={wizardProps.references.find(reference => reference.id === task.brief.productReferenceIds[0])?.previewUrl}
                    /></Suspense>
                  </ImageGallery>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
      {requestedBatchId && sessionId && !coordinatedLoading && <LegacyCreativeBatchHistory ownerKey={ownerKey} key={requestedBatchId} gateway={gateway} batchId={requestedBatchId} sessionId={sessionId} />}
      {drafts.map((draft) => (
        <div
          className={styles.draftWorkbench}
          key={draft.id}
          hidden={
            draft.sessionId !== sessionId || !showDraft || coordinatedLoading
          }
        >
          <ImageGallery>
            <Suspense fallback={<p role="status">正在打开商品编辑器…</p>}>
            <CommerceWizard
              {...wizardProps}
              {...draft}
              listingMode={routeDriven}
              onDraftSaved={onDraftSaved}
              onReturnToWorkspace={isLocalCommerceDraft(draft.sessionId) ? onExitDraft : undefined}
              draftKey={`${ownerKey}:${draft.sessionId}`}
              ensureSession={ensureSession}
              embedded
              active={draft.sessionId === sessionId && showDraft && !coordinatedLoading}
              promotedStyleIds={promotedStyles[draft.sessionId]}
              gateway={gateway}
              rightHeader={panelTabs}
              previewPanel={panel === "examples" ? "examples" : "plan"}
              onPreview={() =>
                setPanels((current) => ({ ...current, [draft.id]: "plan" }))
              }
              onSaved={(task, generate, delivery) => saved(draft, task, generate, delivery)}
              onClose={() => {
                clearCommerceDraft(`${ownerKey}:${draft.sessionId}`);
                setDrafts((current) =>
                  current.filter((item) => item.id !== draft.id),
                );
                if (selectedTask) chooseTask(selectedTask.id);
                else if (isLocalCommerceDraft(draft.sessionId)) onExitDraft?.();
              }}
            />
            </Suspense>
          </ImageGallery>
        </div>
      ))}
      {hasCommerce && visible.length > 0 && !coordinatedLoading && (
        <details className={styles.relatedConversation}>
          <summary>查看此会话的聊天与其他图片（{visible.length}）</summary>
          {visible.map((item) => (
            <div key={item.id}>
              {renderTimeline([item], false, hasCommerce, false)}
            </div>
          ))}
        </details>
      )}
      {renderTimeline(hasCommerce || coordinatedLoading ? [] : visible, true, hasCommerce, coordinatedLoading)}
    </section>
  );
}
