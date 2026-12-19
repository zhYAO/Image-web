'use client';

import { ActionButton, ContentDialog, ControlCluster, InlineNotice, SideDrawer } from '@/features/controls/NativeControls';
import { ImageGallery } from '@/features/controls/PreviewImage';

import {
  COMMERCE_SCENES,
  imageCreditItem,
  formatCredits,
  type CreditConfirmation,
  creditConfirmationSchema,
  templatesForScene,
  hasTextOnlyImageIntent,
  isReferenceMime,
  MAX_APPAREL_REFERENCES,
  MAX_COMMERCE_REFERENCES,
  MAX_DIRECT_REFERENCES,
  MAX_PRODUCT_REFERENCES,
  MAX_UPLOAD_BYTES,
  sanitizeError,
  type ChatRequest,
  type CommerceScene,
  type MessageTimelineItem,
  type GenerationBatch,
  type ImageRequest,
  type ProviderCapability,
  type ProviderHealth,
  type Quota,
  type RecreateScope,
  type SafeError,
  type Session,
  type TimelineItem,
  type UploadReference,
  type WorkspaceGateway,
} from '@zimage/domain';


import { Archive, ArrowDown, ChevronRight, CircleHelp, History, Menu } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { CommerceWorkspace, type CommerceWorkspaceHandle, type CommerceLaunch } from '@/features/commerce/CommerceWorkspace';
import { editApparelPhotoNotes } from '@/features/commerce/apparel-model-prompt';
import { isCommerceDiscussion, resolveCommerceLaunch } from '@/features/commerce/commerce-ui';

import { useCredits, CreditBalance } from '@/features/credits/CreditsProvider';
import { getWorkspaceGateway } from '@/gateways';
import { HttpWorkspaceGateway } from '@/gateways/http-workspace-gateway';
import { notifyCreditsChanged } from '@/gateways/credit-events';
import { normalizeReferenceUploadFile } from '@/gateways/reference-upload-file';
import { zhCN } from '@/i18n';
import { NavGlassFilter } from './NavGlassFilter';
import { releaseWorkspacePreviews, restoreComposerPreviews, useWorkspaceStore, snapshotComposer, type ApparelSource, type ComposerState } from '@/store/workspace-store';
import { commerceHref, sessionHref, isLocalCommerceDraft, type WorkspaceRoute } from './workspace-route';
import { mergeSessionActivity } from './session-category';
import { lastComposerSession } from '@/store/composer-storage';

import { findModelCapability, normalizeGenerationSelection } from './GenerationConfig';
import { SessionSidebar } from './SessionSidebar';
import { useWorkspaceSidebarBridge } from './WorkspaceSidebarBridge';
import { downloadImages } from './download-images';
import { chatRecoveryActions, reconcileChatTimeline, type FailedChatAttempt } from './chat-recovery';
import { UnifiedComposer } from './UnifiedComposer';
import { useSmartAutoScroll } from './use-smart-auto-scroll';
import { WorkspaceTimeline, type OptimisticImageTurnView } from './WorkspaceTimeline';
import { nextPollingDelay } from './bounded-polling';
import styles from './workspace.module.css';
import { Shell, ToolCards, Notice } from '@/features/commerce/workbench/Shell';
import { toolFor } from '@/features/commerce/workbench/tools';
import { TaskPage } from '@/features/commerce/workbench/TaskPage';
import { Library } from '@/features/commerce/workbench/Library';
import { NewDraft } from '@/features/commerce/workbench/NewDraft';
import work from '@/features/commerce/workbench/workbench.module.css';
import { CommerceCatalogue } from '@/features/commerce/CommerceCatalogue';
import { WorkspaceFrame } from './WorkspaceFrame';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { commerceGenerationPreset } from '@/features/commerce/commerce-presets';
import { ProductSetStart } from '@/features/commerce/ProductSetStart';
import { loadCommerceDraft } from '@/features/commerce/commerce-draft-storage';
import { referenceTitle, StudioIntro, StudioToolbar, StudioTools } from './StudioHome';
import studio from './studio.module.css';
import type { ApparelSubmission } from './ApparelGeneration';
const ApparelGeneration = dynamic(() => import('./ApparelGeneration'));
const RecentDrafts = dynamic(() => import('./RecentDrafts'));
const CreationLibrary = dynamic(() => import('./CreationLibrary').then(module => module.default), { loading: () => <p role="status">正在打开创作记录…</p> });
const SessionAssets = dynamic(() => import('@/features/assets/SessionAssets').then(module => module.SessionAssets), { loading: () => <p role="status">正在打开资产库…</p> });

interface UnifiedWorkspaceProps {
  gateway?: WorkspaceGateway;
  route?: WorkspaceRoute;
  ownerKey?: string;
  onNavigate?: (url: string, replace?: boolean) => void;
}

interface ReferencePreparationScope {
  ownerKey: string;
  source?: string;
  route?: WorkspaceRoute;
}

interface OptimisticImageTurn extends OptimisticImageTurnView {
  apparel?: ApparelSubmission;
  previewUrls: string[];
  request: ImageRequest;
}

interface SessionRuntime {
  apparelResult?: ApparelSubmission & { batchId: string };
  awaitingFirstDelta: boolean;
  chatBusy: boolean;
  isChatStreaming: boolean;
  loadError?: SafeError;
  loadStatus: 'error' | 'idle' | 'loading' | 'ready';
  optimisticImages: OptimisticImageTurn[];
  streamingText: string;
  streamingMessageId?: string;
  assistantKeys?: Record<string, string>;
  timeline: TimelineItem[];
  retainedItems: TimelineItem[];
  chatFailures: FailedChatAttempt[];
}

const CHAT_STREAM_TIMEOUT_MS = 75_000;

const refreshSettledImageCredits = (batch: GenerationBatch) => {
  if (batch.status !== 'pending' && batch.status !== 'processing') notifyCreditsChanged();
};

const createRuntime = (loadStatus: SessionRuntime['loadStatus'] = 'idle'): SessionRuntime => ({
  awaitingFirstDelta: false,
  chatBusy: false,
  isChatStreaming: false,
  loadStatus,
  optimisticImages: [],
  streamingText: '',
  timeline: [],
  retainedItems: [],
  chatFailures: [],
});

const nextSequence = (items: TimelineItem[]) => (
  items.reduce((maximum, item) => Math.max(maximum, item.sequence), 0) + 1
);

export function UnifiedWorkspace({ gateway: providedGateway, route, onNavigate, ownerKey = "local" }: UnifiedWorkspaceProps) {
  const credits = useCredits();
  const routeRef = useRef(route);
  useLayoutEffect(() => { routeRef.current = route; }, [route]);
  const [routeError, setRouteError] = useState<string>();
  const [commerceDraftIds, setCommerceDraftIds] = useState<ReadonlySet<string>>(new Set());
  const onDraftSessionsChange = useCallback((ids: string[]) => setCommerceDraftIds(new Set(ids)), []);
  const baseGateway = useMemo(() => providedGateway ?? getWorkspaceGateway(), [providedGateway]);
  // A response belongs to the owner and mount that started it, even if the
  // global store has since been reset and another account has mounted.
  const [scopeId, setScopeId] = useState(0);
  const ownerScope = useRef({ active: false, epoch: 0, baseGateway, ownerKey, scopeId });
  const isOwnerActive = useCallback(() => ownerScope.current.active
    && ownerScope.current.baseGateway === baseGateway && ownerScope.current.ownerKey === ownerKey
    && ownerScope.current.scopeId === scopeId, [baseGateway, ownerKey, scopeId]);
  const scopedGateway = useMemo(() => baseGateway instanceof HttpWorkspaceGateway
    // The factory only stores this callback; it reads the ref at request time.
    // eslint-disable-next-line react-hooks/refs
    ? baseGateway.createOwnerScope(isOwnerActive, ownerKey) : undefined, [baseGateway, isOwnerActive, ownerKey]);
  const isOwnerCurrent = useCallback(() => isOwnerActive() && (scopedGateway?.isCurrent() ?? true), [isOwnerActive, scopedGateway]);
  const captureOwner = useCallback(() => {
    const epoch = ownerScope.current.epoch;
    return () => isOwnerCurrent() && ownerScope.current.epoch === epoch;
  }, [isOwnerCurrent]);
  const gateway = scopedGateway?.gateway ?? baseGateway;
  useLayoutEffect(() => {
    ownerScope.current = { active: true, epoch: ownerScope.current.epoch + 1, baseGateway, ownerKey, scopeId };
    // A cached route can reconnect its effects with the same memoized gateway
    // after cleanup has aborted it. Give the visible page a new request scope
    // while leaving all callbacks and requests from the old scope invalid.
    if (scopedGateway && !scopedGateway.isCurrent()) {
      const epoch = ownerScope.current.epoch;
      queueMicrotask(() => {
        if (isOwnerActive() && ownerScope.current.epoch === epoch) setScopeId(scopeId + 1);
      });
    }
    return () => {
      ownerScope.current.active = false;
      ownerScope.current.epoch++;
      // StrictMode replays setup synchronously. Results are already blocked by
      // active/epoch; abort after that replay so the live mount keeps its scope.
      queueMicrotask(() => { if (!isOwnerActive()) scopedGateway?.dispose(); });
    };
  }, [baseGateway, ownerKey, scopeId, isOwnerActive, scopedGateway]);
  const {
    activateComposer,
    forgetComposer,
    aspectRatio, setAspectRatio,
    resolution, setResolution,
    count, setCount,
    selectedProvider, setSelectedProvider,
    selectedModelId, setSelectedModelId,
    selectedChatModel,
    apparelSource, setApparelSource,
    composers, references, setReferences, restoringAttachments,
    activePopover,
    configDrawerOpen,
    draft,
    explicitImageToolEnabled,
    sidebarCollapsed,
    sessionDrawerOpen,
    setActivePopover,
    setConfigDrawerOpen,
    setDraft,
    setExplicitImageToolEnabled,
    setSessionDrawerOpen,
    setSidebarCollapsed,
  } = useWorkspaceStore();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [initializing, setInitializing] = useState(true);
  const [initializationError, setInitializationError] = useState<string>();
  const [legacyCommerceEntry] = useState(() => !route && typeof window !== 'undefined' && Boolean(resolveCommerceLaunch(window.location.search).scene));
  const legacyCommercePending = legacyCommerceEntry && (initializing || Boolean(initializationError));
  const [initializationAttempt, setInitializationAttempt] = useState(0);
  const [quotaError, setQuotaError] = useState<string>();
  const [modelsError, setModelsError] = useState<string>();
  const [modelsLoading, setModelsLoading] = useState(true);
  const [quotaAttempt, setQuotaAttempt] = useState(0);
  const [modelsAttempt, setModelsAttempt] = useState(0);
  const [deletingSessionId, setDeletingSessionId] = useState<string>();
  const deletionLock = useRef(false);
  const firstSubmissionLock = useRef(false);
  const selectionVersion = useRef(0);
  type RecreateAction = { batch: GenerationBatch; scope: RecreateScope; generationId?: string; quantity: number; billing?: CreditConfirmation; version: number; pending: boolean };
  const recreateActionRef = useRef<RecreateAction | undefined>(undefined);
  const [recreateAction, setRecreateAction] = useState<RecreateAction>();
  const clearRecreate = () => { recreateActionRef.current = undefined; setRecreateAction(undefined); };

  useLayoutEffect(() => { selectionVersion.current++; }, [ownerKey]);
  const [referencePreparation, setReferencePreparation] = useState<{
    version: number; scope: ReferencePreparationScope; count: number;
  }>();
  const [pendingFirstMessage, setPendingFirstMessage] = useState<MessageTimelineItem>();
  const sessionsRef = useRef<Session[]>([]);
  const [activeSessionId, setActiveSessionState] = useState<string>();
  useLayoutEffect(() => {
    if (recreateActionRef.current && recreateActionRef.current.version !== selectionVersion.current) clearRecreate();
  });
  const referenceScope = useMemo(() => ({ ownerKey, source: activeSessionId, route }), [ownerKey, activeSessionId, route]);
  const [pickerScope, setPickerScope] = useState<ReferencePreparationScope>();
  const preparingReferences = referencePreparation?.scope === referenceScope ? referencePreparation.count : 0;
  const composerDefaults = useRef<Partial<ComposerState>>({});
  const setActiveSessionId = useCallback((id?: string, inheritCurrent = false) => {
    selectionVersion.current++;
    setReferencePreparation(undefined);
    // A first submission already transferred its photos to a session. Only
    // unsent input belongs to the independent home draft.
    activateComposer(id, composerDefaults.current, inheritCurrent, !firstSubmissionLock.current);
    setActiveSessionState(id);
  }, [activateComposer]);
  const [runtimes, setRuntimes] = useState<Record<string, SessionRuntime>>({});
  const runtimesRef = useRef<Record<string, SessionRuntime>>({});
  const timelineRequestVersions = useRef(new Map<string, number>());
  const chatControllers = useRef(new Map<string, AbortController>());
  const [quota, setQuota] = useState<Quota>();
  const quotaRequestVersion = useRef(0);
  const refreshQuota = useCallback(async () => {
    const current = captureOwner();
    if (!current()) return;
    const version = ++quotaRequestVersion.current;
    const next = await gateway.getQuota().catch(error => { if (current()) throw error; return undefined; });
    if (current() && version === quotaRequestVersion.current) setQuota(next);
  }, [captureOwner, gateway]);
  const [capabilities, setCapabilities] = useState<ProviderCapability[]>([]);
  const [health, setHealth] = useState<ProviderHealth[]>([]);
  const commerceCapabilities = useMemo(() => {
    const available = capabilities.filter(capability => health.find(item => item.provider === capability.provider)?.status !== 'unavailable');
    return available.length ? available : capabilities;
  }, [capabilities, health]);
  const [feedback, setFeedback] = useState<{ error?: SafeError; message: string; retrySessionId?: string }>();
  const localPreviewUrls = useRef(new Set<string>());
  const downloadingBatches = useRef(new Set<string>());
  const commerceRef = useRef<CommerceWorkspaceHandle>(null);
  const [commerceLaunch, setCommerceLaunch] = useState<CommerceLaunch>();
  const [commerceMode, setCommerceMode] = useState<{ sessionId?: string; active: boolean; scene?: CommerceScene }>();
  const commerceActive = commerceMode?.sessionId === activeSessionId && Boolean(commerceMode?.active);
  const commerceShell = commerceActive || route?.kind === 'commerce';
  const [help, setHelp] = useState(false);
  const [draftsScope, setDraftsScope] = useState<ReferencePreparationScope>();
  const homeDrafts=useRef({image:'',chat:''});
  const studioHome = !!onNavigate && route?.kind === 'home';
  const tasksActive = studioHome && route.view === 'tasks';
  const assetsActive = route?.kind === 'assets';
  const catalogueActive = route?.kind === 'catalogue';
  const referenceLimit = apparelSource ? MAX_APPAREL_REFERENCES : MAX_DIRECT_REFERENCES;
  const maxActiveReferences = commerceActive || route?.kind === 'commerce' ? MAX_COMMERCE_REFERENCES : referenceLimit;
  const onCommerceModeChange = useCallback((sessionId: string | undefined, active: boolean, scene?: CommerceScene) => {
    setCommerceMode((current) => current?.sessionId === sessionId && current?.active === active && current?.scene === scene ? current : { sessionId, active, scene });
  }, []);

  const sessionListVersion = useRef(0);
  const updateSessions = useCallback((next: Session[]) => {
    sessionListVersion.current += 1;
    const merged = mergeSessionActivity(next, sessionsRef.current);
    sessionsRef.current = merged;
    setSessions(merged);
  }, []);

  const updateRuntime = useCallback((sessionId: string, updater: (runtime: SessionRuntime) => SessionRuntime) => {
    setRuntimes((current) => {
      const next = { ...current, [sessionId]: updater(current[sessionId] ?? createRuntime()) };
      runtimesRef.current = next;
      return next;
    });
  }, []);

  const removeRuntime = useCallback((sessionId: string) => {
    setRuntimes((current) => {
      const next = { ...current };
      delete next[sessionId];
      runtimesRef.current = next;
      return next;
    });
  }, []);

  const refreshSessions = useCallback(async () => {
    const current = captureOwner();
    if (!current()) return sessionsRef.current;
    const version = ++sessionListVersion.current;
    const next = await gateway.listSessions().catch(error => { if (current()) throw error; return sessionsRef.current; });
    if (!current() || version !== sessionListVersion.current) return sessionsRef.current;
    updateSessions(next);
    return next;
  }, [captureOwner, gateway, updateSessions]);

  const refreshTimeline = useCallback(async (sessionId: string, showLoading = false) => {
    const current = captureOwner();
    if (!current()) return;
    const version = (timelineRequestVersions.current.get(sessionId) ?? 0) + 1;
    timelineRequestVersions.current.set(sessionId, version);
    if (showLoading) {
      updateRuntime(sessionId, (runtime) => ({ ...runtime, loadError: undefined, loadStatus: 'loading' }));
    }
    try {
      const timeline = await gateway.getTimeline(sessionId);
      if (!current() || timelineRequestVersions.current.get(sessionId) !== version) return;
      updateRuntime(sessionId, (runtime) => ({ ...runtime, loadError: undefined, loadStatus: 'ready', ...reconcileChatTimeline(timeline, runtime.retainedItems, runtime.chatFailures) }));
    } catch (error: unknown) {
      if (!current() || timelineRequestVersions.current.get(sessionId) !== version) return;
      const safe = sanitizeError(error);
      if (safe.code === 'SESSION_NOT_FOUND') {
        updateRuntime(sessionId, (runtime) => ({ ...runtime, loadStatus: 'ready', timeline: [] }));
        return;
      }
      updateRuntime(sessionId, (runtime) => ({ ...runtime, loadError: safe, loadStatus: 'error' }));
    }
  }, [captureOwner, gateway, updateRuntime]);

  const onCommerceTaskChanged = useCallback(async (sessionId: string) => {
    // Commerce owns its polling while active. Its terminal snapshot must also
    // reconcile the timeline used by the sidebar's processing indicator.
    await Promise.allSettled([refreshSessions(), refreshTimeline(sessionId), refreshQuota()]);
  }, [refreshSessions, refreshTimeline, refreshQuota]);

  useEffect(() => {
    let cancelled = false;
    const current = captureOwner();
    const initialize = async () => {
      const version = ++sessionListVersion.current;
      const nextSessions = await gateway.listSessions();
      if (!current() || cancelled || version !== sessionListVersion.current) return;
      updateSessions(nextSessions);
      const launchUrl = new URL(window.location.href);
      const launchCommerce = resolveCommerceLaunch(launchUrl.search);
      const launchScene = launchCommerce.scene;
      let initialId = lastComposerSession(nextSessions.map(session => session.id)) ?? nextSessions[0]?.id;
      if (launchScene && !routeRef.current) {
        const session = await gateway.createSession();
        if (!current() || cancelled) return;
        updateSessions([session, ...nextSessions]);
        initialId = session.id;
      }
      if (routeRef.current) initialId = undefined;
      if (!routeRef.current) setActiveSessionId(initialId);
      if (!routeRef.current && launchScene && initialId) {
        setCommerceLaunch({ scene: launchScene, platform: launchCommerce.platform, initialTemplateId: templatesForScene(launchScene).find(template => template.id === launchUrl.searchParams.get('template'))?.id, sessionId: initialId });
      }
      // Legacy Skill links must never implicitly open a commerce workflow.
      if (!routeRef.current && launchUrl.searchParams.has('skill')) {
        launchUrl.searchParams.delete('skill');
        launchUrl.searchParams.delete('new');
        window.history.replaceState(window.history.state, '', `${launchUrl.pathname}${launchUrl.search}${launchUrl.hash}`);
      }
      if (launchScene && !routeRef.current) {
        launchUrl.searchParams.delete('scene');
        launchUrl.searchParams.delete('platform');
        launchUrl.searchParams.delete('template');
        window.history.replaceState(window.history.state, '', `${launchUrl.pathname}${launchUrl.search}${launchUrl.hash}`);
      }
      if (initialId) await refreshTimeline(initialId, true);
    };
    void initialize().catch((error: unknown) => {
      if (current() && !cancelled) {
        const safe = sanitizeError(error);
        if (safe.code === 'UNAUTHORIZED') return;
        setInitializationError(safe.message);
        setFeedback({ error: safe, message: safe.message });
      }
    }).finally(() => {
      if (current() && !cancelled) setInitializing(false);
    });
    return () => {
      cancelled = true;
    };
  }, [captureOwner, gateway, initializationAttempt, refreshTimeline, updateSessions, setActiveSessionId, setAspectRatio, setCount, setResolution, setSelectedProvider, setSelectedModelId]);

  useEffect(() => {
    let cancelled = false;
    const current = captureOwner();
    const version = ++quotaRequestVersion.current;
    void gateway.getQuota().then(next => {
      if (current() && !cancelled && version === quotaRequestVersion.current) { setQuota(next); setQuotaError(undefined); }
    }).catch(error => { if (current() && !cancelled) setQuotaError(sanitizeError(error).message); });
    return () => { cancelled = true; };
  }, [captureOwner, gateway, quotaAttempt]);

  useEffect(() => {
    let cancelled = false;
    const currentOwner = captureOwner();
    void Promise.all([gateway.getProviderCapabilities(), gateway.getProviderHealth()]).then(([nextCapabilities, nextHealth]) => {
      if (!currentOwner() || cancelled) return;
      setCapabilities(nextCapabilities);
      setHealth(nextHealth);
      setModelsError(undefined);
      const available = nextCapabilities.filter(capability => nextHealth.find(item => item.provider === capability.provider)?.status !== 'unavailable');
      const defaults = normalizeGenerationSelection(available.length ? available : nextCapabilities, { aspectRatio: '1:1', count: 1, resolution: '1K' });
      composerDefaults.current = { aspectRatio: defaults.aspectRatio, count: defaults.count, resolution: defaults.resolution,
        selectedProvider: defaults.provider, selectedModelId: defaults.model };
      // Fill missing defaults or normalize drafts whose model/params are no longer in current capabilities.
      const current = useWorkspaceStore.getState();
      const currentCapability = findModelCapability(nextCapabilities, current.selectedProvider, current.selectedModelId);
      if (!current.selectedProvider || !current.selectedModelId || !currentCapability
        || !currentCapability.model.aspectRatios.includes(current.aspectRatio)
        || !currentCapability.model.resolutions.includes(current.resolution)) {
        const initial = normalizeGenerationSelection(available.length ? available : nextCapabilities, {
          aspectRatio: current.aspectRatio, count: 1, resolution: current.resolution,
          ...(currentCapability ? { provider: currentCapability.provider, model: currentCapability.model.id } : {}),
        });
        setSelectedProvider(initial.provider);
        setSelectedModelId(initial.model);
        setAspectRatio(initial.aspectRatio);
        setCount(initial.count);
        setResolution(initial.resolution);
      }
    }).catch(error => { if (currentOwner() && !cancelled) setModelsError(sanitizeError(error).message); })
      .finally(() => { if (currentOwner() && !cancelled) setModelsLoading(false); });
    return () => { cancelled = true; };
  }, [captureOwner, gateway, modelsAttempt, setSelectedProvider, setSelectedModelId, setAspectRatio, setCount, setResolution]);

  const appliedRoute = useRef<string | undefined>(undefined);
  const routeScope = route?.kind === 'session' ? `session:${route.sessionId}:${route.taskId??''}:${route.batchId??''}` : route?.kind === 'commerce' ? `commerce:${ownerKey}:${route.scene}` : route?.kind === 'home' ? 'home:' + (route.view ?? '') : route?.kind;
  useEffect(() => {
    if (route?.kind === 'outside') { appliedRoute.current = undefined; return; }
    if (!route || (initializing && route.kind === 'session') || appliedRoute.current === routeScope) return;
    let cancelled = false;
    void Promise.resolve().then(() => {
    if (cancelled) return;
    appliedRoute.current = routeScope;
    setRouteError(undefined);
    if (route.kind === 'catalogue' || route.kind === 'assets') {
      setActivePopover(undefined);
      setConfigDrawerOpen(false);
      return;
    }
    if (route.kind === 'invalid') {
      setRouteError('页面不存在，请选择创作方式或历史会话。');
      return;
    }
    if (route.kind === 'session') {
      if(route.taskId&&!route.batchId){
        setCommerceLaunch(undefined);
        setActiveSessionId(undefined);
        return;
      }
      if (!sessionsRef.current.some(session => session.id === route.sessionId)) {
        setRouteError('会话不存在、已删除或无权访问。');
        setActiveSessionId(undefined);
        return;
      }
      setActiveSessionId(route.sessionId);
      setCommerceLaunch(undefined);
      void refreshTimeline(route.sessionId, true);
    } else if (route.kind === 'commerce') {
      const id = `commerce-draft:${ownerKey}:${route.scene}`;
      setActiveSessionId(id);
      updateRuntime(id, () => createRuntime('ready'));
      setCommerceLaunch({ sessionId: id, scene: route.scene, platform: route.platform,
        initialTemplateId: templatesForScene(route.scene).find(item => item.id === route.template)?.id });
    } else {
      setActiveSessionId(undefined);
      if (studioHome && route.kind === 'home' && route.view !== 'tasks' && (route.view || !useWorkspaceStore.getState().draft)) setExplicitImageToolEnabled(route.view !== 'chat');
      setCommerceLaunch(undefined);
    }
    });
    return () => { cancelled = true; };
  }, [route, routeScope, studioHome, setExplicitImageToolEnabled, initializing, ownerKey, setActiveSessionId, setActivePopover, setConfigDrawerOpen, refreshTimeline, updateRuntime]);

  const ensureCommerceSession = async (title: string, requestId: string) => {
    const current = captureOwner();
    if (!current()) throw new DOMException("Workspace owner changed", "AbortError");
    const session = await gateway.createSession(title.slice(0, 100), requestId);
    if (!current()) throw new DOMException("Workspace owner changed", "AbortError");
    updateSessions([{ ...session, activityTypes: ['commerce'] }, ...sessionsRef.current.filter(item => item.id !== session.id)]);
    return session.id;
  };
  const commerceSaved = (task: import('@zimage/domain').CreativeCommerceTask, sourceId: string) => {
    if (!isOwnerCurrent()) return;
    const current = useWorkspaceStore.getState();
    const stillHere = current.activeComposerSessionId === sourceId && routeRef.current?.kind !== 'outside' && routeRef.current?.kind !== 'catalogue';
    if (isLocalCommerceDraft(sourceId)) current.transferComposer(sourceId, task.sessionId);
    updateSessions([{ ...sessionsRef.current.find(item => item.id === task.sessionId)!, id: task.sessionId,
      title: sessionsRef.current.find(item => item.id === task.sessionId)?.title ?? ('plan' in task ? task.plan.brief.name : task.brief.name),
      status: 'active', createdAt: task.createdAt, updatedAt: task.updatedAt, activityTypes: ['commerce'] },
      ...sessionsRef.current.filter(item => item.id !== task.sessionId)]);
    if (stillHere) {
      setActiveSessionId(task.sessionId);
      onNavigate?.(sessionHref(task.sessionId, task.id, task.runs.length ? 'results' : 'plan'), true);
    }
  };

  useEffect(() => {
    for (const reference of restoreComposerPreviews()) {
      if (reference.previewUrl?.startsWith('blob:')) localPreviewUrls.current.add(reference.previewUrl);
    }
  }, [references]);

  useEffect(
    () => () => {
      selectionVersion.current++;
      releaseWorkspacePreviews(localPreviewUrls.current);
      for (const controller of chatControllers.current.values()) controller.abort();
      chatControllers.current.clear();
    },
    [],
  );

  const pendingBatchEntries = useMemo(() => Object.entries(runtimes).flatMap(([sessionId, runtime]) => (
    commerceActive || sessionId !== activeSessionId ? [] :
    runtime.timeline.flatMap((item) => (
      item.type === 'generation' && (item.batch.status === 'pending' || item.batch.status === 'processing')
        && item.batch.assets.some((asset) =>
          (asset.status === 'pending' || asset.status === 'processing') && asset.error?.code !== 'CONFLICT'
        )
        ? [{ batchId: item.batch.id, sessionId, createdAt: item.batch.createdAt }]
        : []
    ))
  )), [runtimes, activeSessionId, commerceActive]);
  const pendingBatchKey = pendingBatchEntries.map((entry) => `${entry.sessionId}:${entry.batchId}:${entry.createdAt}`).join('|');
  const batchPollInFlight = useRef(new Set<string>());
  const batchLastPolled = useRef(new Map<string, number>());

  useEffect(() => {
    if (!pendingBatchKey) return;
    let stopped = false;
    let timer: number | undefined;
    const current = captureOwner();
    const poll = async () => {
      if (!current() || stopped || document.visibilityState === 'hidden') return;
      await Promise.all(pendingBatchEntries.map(async ({ batchId, sessionId, createdAt }) => {
        const delay = nextPollingDelay(createdAt, 'generation');
        if (delay === null || batchPollInFlight.current.has(batchId) || Date.now() - (batchLastPolled.current.get(batchId) ?? 0) < delay) return;
        batchPollInFlight.current.add(batchId);
        batchLastPolled.current.set(batchId, Date.now());
        await gateway.getGenerationBatch(batchId).then((batch) => {
          if (!current() || stopped) return;
          refreshSettledImageCredits(batch);
          if (batch.status !== 'pending' && batch.status !== 'processing') {
            void refreshQuota().catch(() => undefined);
          }
          if (stopped) return;
          updateRuntime(sessionId, (runtime) => ({
            ...runtime,
            timeline: runtime.timeline.map((item) => (
              item.type === 'generation' && item.batch.id === batchId ? { ...item, batch } : item
            )),
          }));
        }).catch(() => undefined).finally(() => batchPollInFlight.current.delete(batchId));
      }));
    };
    const schedule = () => {
      const delays = pendingBatchEntries.map(entry => nextPollingDelay(entry.createdAt, 'generation'))
        .filter((value): value is number => value !== null);
      if (!delays.length || stopped) return;
      timer = window.setTimeout(async () => { await poll(); schedule(); }, Math.min(...delays));
    };
    schedule();
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', poll);
    return () => { stopped = true; if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('focus', poll); document.removeEventListener('visibilitychange', poll); };
  }, [captureOwner, gateway, pendingBatchKey, pendingBatchEntries, refreshQuota, updateRuntime]);

  const imageCreationEnabled = explicitImageToolEnabled;
  const imageHealth = health.find(entry => entry.provider === selectedProvider);
  // The health service also marks an idle sampling window as degraded.
  const warnImageHealth = imageCreationEnabled && imageHealth?.status === 'degraded' &&
    imageHealth.message !== '尚无近期运行样本，请在提交前确认。';
  const selectedModel = findModelCapability(capabilities, selectedProvider, selectedModelId)?.model;
  const activeRuntime = activeSessionId ? runtimes[activeSessionId] : undefined;
  const pendingOnHome = Boolean(pendingFirstMessage && !activeSessionId);
  const setSession = 'commerce-draft:' + ownerKey + ':product-set';
  const savedListing = studioHome ? loadCommerceDraft(ownerKey + ':' + setSession) : undefined;
  const listingDraft = !!(savedListing?.creation || savedListing?.listing?.hasSource ||
    composers[setSession]?.references.length || (savedListing?.customSet && commerceDraftIds.has(setSession)));
  const idleHome = studioHome && !tasksActive && !activeSessionId && !pendingOnHome && !initializing && !initializationError;
  const startHome = idleHome && (route.view === 'start' || (!route.view && !sessions.length && !listingDraft && !draft && !references.length));
  const composerHome = idleHome && !startHome;
  const apparelEditor = route?.kind === 'commerce' && route.scene === 'apparel-catalog';
  const [draftInfo, setDraftInfo] = useState<{ name: string; saved: boolean; scope?: string; shooting?: string }>();
  const reportDraft = useCallback((name: string, saved: boolean, shooting?: string) => {
    setDraftInfo(previous => previous?.name === name && previous.saved === saved && previous.scope === routeScope && previous.shooting === shooting
      ? previous : { name, saved, scope: routeScope, shooting });
  }, [routeScope]);
  const editorDraft = route?.kind === 'commerce' && draftInfo?.scope === routeScope &&
    (apparelEditor || references.length > 0 || draftInfo?.name) ? draftInfo : undefined;
  const fromApparel = composerHome && apparelSource && (draft || references.length) ? apparelSource : undefined;
  const fromReference = composerHome && !fromApparel && references.length > 0;
  const homeTheme = composerHome && !fromApparel ? 'light' : undefined;
  const sessionComposer = route?.kind === 'session' && !commerceShell;
  const imageCount = (composerHome || sessionComposer) ? Math.max(1,Math.min(count,4,selectedModel?.maxImages??1)) : 1;
  const activeBusy = Boolean(pendingOnHome || activeRuntime?.chatBusy || activeRuntime?.optimisticImages.some((turn) => turn.submitting));
  const composerDisabled = (initializing && (!route || route.kind === 'session')) || Boolean(activeSessionId && restoringAttachments[activeSessionId])
    || preparingReferences > 0 || activeRuntime?.loadStatus === 'loading' || activeRuntime?.loadStatus === 'error';
  const busySessionIds = useMemo(() => new Set(Object.entries(runtimes).flatMap(([sessionId, runtime]) => (
    runtime.chatBusy
      || runtime.optimisticImages.some((turn) => turn.submitting)
      || runtime.timeline.some((item) => item.type === 'generation' && ['pending', 'processing'].includes(item.batch.status))
      ? [sessionId]
      : []
  ))), [runtimes]);
  const timelineContentVersion = useMemo(() => {
    const timeline = activeRuntime?.timeline ?? [];
    return [
      timeline.map((item) => {
        if (item.type === 'message') return `${item.id}:${item.content.length}`;
        if (item.type === 'generation') {
          const assets = item.batch.assets.map((asset) => `${asset.id}:${asset.status}:${asset.expired ? 1 : 0}:${asset.url ?? ''}`).join(',');
          return `${item.id}:${item.batch.status}:${assets}`;
        }
        return `${item.id}:${item.error.code}`;
      }).join('|'),
      activeRuntime?.optimisticImages.map((turn) => `${turn.id}:${turn.batch.status}`).join('|') ?? '',
      activeRuntime?.streamingText.length ?? 0,
      activeRuntime?.awaitingFirstDelta ? 1 : 0,
    ].join('::');
  }, [activeRuntime]);
  const {
    containerRef: timelineScrollRef,
    handleScroll: handleTimelineScroll,
    handleUserScrollIntent,
    requestFollow,
    scrollToBottom,
    showScrollToBottom,
  } = useSmartAutoScroll({ contentVersion: timelineContentVersion, sessionId: activeSessionId, enabled: !commerceActive && !catalogueActive && !assetsActive && route?.kind !== 'outside' && Boolean(activeSessionId), documentScroll: !commerceShell, resetOnEmpty: !activeSessionId && !commerceShell && !catalogueActive && !assetsActive && route?.kind !== 'outside' });

  const createSession = async () => {
    const currentOwner = captureOwner();
    if (!currentOwner()) return;
    if (onNavigate) {
      setActiveSessionId(undefined);
      cleanupPreviewUrls(useWorkspaceStore.getState().references.flatMap(r=>r.previewUrl?[r.previewUrl]:[]));
      homeDrafts.current={image:'',chat:''};setApparelSource(undefined);
      setDraft('');setReferences([]);setCount(1);setExplicitImageToolEnabled(true);
      setFeedback(undefined);setSessionDrawerOpen(false);onNavigate('/workspace');return;
    }
    try {
      const session = await gateway.createSession();
      if (!currentOwner()) return;
      updateRuntime(session.id, () => createRuntime('ready'));
      setActiveSessionId(session.id);
      await refreshSessions();
      if (!currentOwner()) return;
      setSessionDrawerOpen(false);
    } catch (error: unknown) {
      if (!currentOwner()) return;
      const safe = sanitizeError(error);
      if (safe.code !== 'UNAUTHORIZED') setFeedback({ error: safe, message: safe.message });
    }
  };

  const ensureSession = async (prompt: string, sourceVersion: number, sourceComposer: ComposerState) => {
    const currentOwner = captureOwner();
    if (!currentOwner()) throw new DOMException("Workspace owner changed", "AbortError");
    if (activeSessionId) return activeSessionId;
    const session = await gateway.createSession(prompt.slice(0, 100));
    if (!currentOwner()) throw new DOMException("Workspace owner changed", "AbortError");
    updateSessions([session, ...sessionsRef.current.filter(item => item.id !== session.id)]);
    updateRuntime(session.id, () => createRuntime('ready'));
    useWorkspaceStore.setState(state => ({ composers: { ...state.composers, [session.id]: { ...sourceComposer, draft: '' } } }));
    if (selectionVersion.current === sourceVersion) {
      setActiveSessionId(session.id);
      onNavigate?.(sessionHref(session.id), true);
    }
    void refreshSessions().catch(() => undefined);
    return session.id;
  };

  const renameIfDefaultTitle = useCallback(async (sessionId: string, prompt: string) => {
    const currentOwner = captureOwner();
    if (!currentOwner()) return;
    const current = sessionsRef.current.find((item) => item.id === sessionId);
    if (!current || current.title !== zhCN.workspace.defaultSessionTitle) return;
    try {
      const renamed = await gateway.renameSession(sessionId, prompt);
      if (!currentOwner()) return;
      updateSessions(sessionsRef.current.map((item) => (item.id === renamed.id ? renamed : item)));
    } catch {
      // Non-critical: the user can still rename manually from the sidebar.
    }
  }, [captureOwner, gateway, updateSessions]);

  const cleanupPreviewUrls = useCallback((urls: string[]) => {
    for (const previewUrl of urls) {
      if (localPreviewUrls.current.delete(previewUrl)) URL.revokeObjectURL(previewUrl);
    }
  }, []);

  const admitImageTurn = useCallback(async (sessionId: string, turnId: string, initialTurn?: OptimisticImageTurn) => {
    const currentOwner = captureOwner();
    if (!currentOwner()) return;
    const turn = initialTurn ?? runtimesRef.current[sessionId]?.optimisticImages.find((item) => item.id === turnId);
    if (!turn) return;
    updateRuntime(sessionId, (runtime) => ({
      ...runtime,
      optimisticImages: runtime.optimisticImages.map((item) => item.id === turnId ? {
        ...item,
        batch: {
          ...item.batch,
          assets: item.batch.assets.map((asset) => ({ id: asset.id, status: 'pending' })),
          status: 'pending',
        },
        submitting: true,
      } : item),
    }));
    try {
      const batch = await gateway.submitImage(turn.request);
      if (!currentOwner()) return;
      refreshSettledImageCredits(batch);
      updateRuntime(sessionId, (runtime) => ({
        ...runtime,
        apparelResult: turn.apparel && turn.request.count === 1 ? { ...turn.apparel, batchId: batch.id } : undefined,
        optimisticImages: runtime.optimisticImages.filter((item) => item.id !== turnId),
        timeline: runtime.timeline.some((item) => item.type === 'generation' && item.batch.id === batch.id)
          ? runtime.timeline
          : [...runtime.timeline, {
              batch,
              createdAt: batch.createdAt,
              id: `local-generation-${batch.id}`,
              sequence: nextSequence(runtime.timeline),
              sessionId,
              type: 'generation' as const,
            }],
      }));
      cleanupPreviewUrls(turn.previewUrls);
      void refreshSessions();
      void refreshQuota().catch(() => undefined);
    } catch (error: unknown) {
      if (!currentOwner()) return;
      const safe = sanitizeError(error);
      const composer = useWorkspaceStore.getState();
      if (['QUOTA_EXCEEDED','CONFLICT'].includes(safe.code) && composer.activeComposerSessionId === sessionId && !composer.draft.trim()) {
        composer.setDraft(turn.request.prompt);
        if (!composer.references.length) {
          if (turn.request.references?.length) composer.setReferences(turn.request.references.map((reference,index) => ({...reference,previewUrl:turn.previewUrls[index]})));
          composer.setApparelSource(turn.apparel?.source);
        }
      }
      updateRuntime(sessionId, (runtime) => ({
        ...runtime,
        optimisticImages: runtime.optimisticImages.map((item) => item.id === turnId ? {
          ...item,
          batch: {
            ...item.batch,
            assets: item.batch.assets.map((asset) => ({ ...asset, error: safe, status: 'failed' })),
            status: 'failed',
          },
          submitting: false,
        } : item),
      }));
    }
  }, [captureOwner, cleanupPreviewUrls, gateway, refreshQuota, refreshSessions, updateRuntime]);

  const beginImageTurn = useCallback((sessionId: string, prompt: string, billing?: CreditConfirmation, apparel?: ApparelSource) => {
    if (!isOwnerCurrent()) return;
    const createdAt = new Date().toISOString();
    const turnId = `optimistic-image-${crypto.randomUUID()}`;
    const previewUrls = references.flatMap((reference) => reference.previewUrl ? [reference.previewUrl] : []);
    const request: ImageRequest = {
      billing,
      requestId: crypto.randomUUID(),
      aspectRatio,
      count: imageCount,
      model: selectedModelId,
      scene: apparel ? 'apparel-catalog' : undefined,
      prompt,
      provider: selectedProvider,
      references: references.map((reference) => ({
        id: reference.id,
        file: reference.file,
        mimeType: reference.mimeType,
        name: reference.name,
        size: reference.size,
        status: reference.status,
      })),
      resolution,
      sessionId,
    };
    const turn: OptimisticImageTurn = {
      apparel: apparel ? { source: apparel, files: references.flatMap(ref => ref.file ? [ref.file] : []) } : undefined,
      batch: {
        assets: Array.from({ length: imageCount }, (_, index) => ({ id: `${turnId}-${index}`, status: 'pending' })),
        config: { aspectRatio, count: imageCount, resolution },
        createdAt,
        id: turnId,
        model: selectedModelId ?? 'unknown',
        prompt,
        provider: selectedProvider ?? 'unknown',
        sessionId,
        source: 'direct',
        status: 'pending',
      },
      id: turnId,
      previewUrls,
      request,
      submitting: true,
    };
    updateRuntime(sessionId, (runtime) => ({
      ...runtime,
      loadStatus: runtime.loadStatus === 'idle' ? 'ready' : runtime.loadStatus,
      optimisticImages: [...runtime.optimisticImages, turn],
    }));
    if (useWorkspaceStore.getState().activeComposerSessionId === sessionId) setReferences([]);
    else useWorkspaceStore.setState(state => ({ composers: { ...state.composers,
      ...(state.composers[sessionId] ? { [sessionId]: { ...state.composers[sessionId], references: [], apparelSource: undefined } } : {}) } }));
    void renameIfDefaultTitle(sessionId, prompt);
    void admitImageTurn(sessionId, turnId, turn);
  }, [isOwnerCurrent, admitImageTurn, aspectRatio, imageCount, references, renameIfDefaultTitle, resolution, selectedModelId, selectedProvider, updateRuntime, setReferences]);

  const runChat = useCallback(async (sessionId: string, request: ChatRequest, user: MessageTimelineItem, knownItemIds: string[]) => {
    const currentOwner = captureOwner();
    if (!currentOwner()) return;
    const controller = new AbortController();
    chatControllers.current.set(sessionId, controller);
    const timeout = window.setTimeout(() => controller.abort('chat_stream_timeout'), CHAT_STREAM_TIMEOUT_MS);
    let finalText = '';
    let assistantMessageId: string | undefined;
    let completed = false;
    let streamFailure: SafeError | undefined;
    try {
      for await (const event of gateway.streamChat(request, controller.signal)) {
        if (!currentOwner()) return;
        if (event.type === 'message.delta') {
          assistantMessageId = event.messageId;
          finalText += event.delta;
          updateRuntime(sessionId, (runtime) => ({ ...runtime, awaitingFirstDelta: false, streamingMessageId: event.messageId, streamingText: finalText }));
        } else if (event.type === 'message.completed') {
          assistantMessageId = event.messageId;
          completed = true;
          finalText = event.content;
          break;
        } else if (event.type === 'stream.failed') {
          streamFailure = event.error;
          break;
        }
      }
    } catch (error: unknown) {
      if (!completed && !streamFailure) streamFailure = sanitizeError(error);
    } finally {
      window.clearTimeout(timeout);
      if (chatControllers.current.get(sessionId) === controller) chatControllers.current.delete(sessionId);
    }
    if (!currentOwner()) return;
    if (!completed && !streamFailure) streamFailure = {
      code: 'STREAM_INTERRUPTED', message: '回复未完成，已保留收到的内容。请重试。', retryable: true,
    };
    if (streamFailure && ['QUOTA_EXCEEDED','CONFLICT'].includes(streamFailure.code)) {
      const composer = useWorkspaceStore.getState();
      if (composer.activeComposerSessionId === sessionId && !composer.draft.trim()) composer.setDraft(request.message);
    }
    updateRuntime(sessionId, (runtime) => {
      const additions: TimelineItem[] = [];
      if (finalText.trim()) additions.push({
        content: finalText, createdAt: new Date().toISOString(),
        id: assistantMessageId ?? `local-assistant-${crypto.randomUUID()}`, role: 'assistant',
        sequence: nextSequence(runtime.timeline), sessionId, type: 'message',
      });
      const failure: FailedChatAttempt | undefined = streamFailure ? {
        request, user, knownItemIds, assistantId: additions[0]?.id,
        error: {
          createdAt: new Date().toISOString(), error: streamFailure,
          id: `chat-error-${crypto.randomUUID()}`, sequence: nextSequence(runtime.timeline) + additions.length,
          sessionId, type: 'error',
        },
      } : undefined;
      if (failure) additions.push(failure.error);
      return {
        ...runtime, awaitingFirstDelta: false, chatBusy: false, isChatStreaming: false, streamingText: '',
        // The database assigns a different ID when the streamed reply is saved.
        assistantKeys: runtime.streamingMessageId && additions[0]?.type === 'message'
          ? { ...runtime.assistantKeys, [additions[0].id]: runtime.streamingMessageId }
          : runtime.assistantKeys,
        timeline: [...runtime.timeline, ...additions],
        retainedItems: failure ? [...runtime.retainedItems, user, ...additions] : runtime.retainedItems,
        chatFailures: failure ? [...runtime.chatFailures, failure] : runtime.chatFailures,
      };
    });
    void refreshTimeline(sessionId);
    void refreshSessions();
    void refreshQuota().catch(() => undefined);
  }, [captureOwner, gateway, refreshQuota, refreshSessions, refreshTimeline, updateRuntime]);

  const beginChatTurn = useCallback((sessionId: string, prompt: string, originalRequest?: ChatRequest, billing?: CreditConfirmation) => {
    if (!isOwnerCurrent() || chatControllers.current.has(sessionId)) return;
    const knownItemIds = (runtimesRef.current[sessionId]?.timeline ?? []).map((item) => item.id);
    const user: MessageTimelineItem = {
      content: prompt, createdAt: new Date().toISOString(),
      id: `optimistic-user-${crypto.randomUUID()}`, role: 'user',
      sequence: nextSequence(runtimesRef.current[sessionId]?.timeline ?? []), sessionId, type: 'message',
    };
    const request: ChatRequest = originalRequest ?? { requestId: crypto.randomUUID(), billing, chatModel: selectedChatModel, imageProvider: selectedProvider, imageToolEnabled: false, message: prompt, sessionId };
    updateRuntime(sessionId, (runtime) => ({
      ...runtime, awaitingFirstDelta: true, chatBusy: true, isChatStreaming: true,
      loadStatus: runtime.loadStatus === 'idle' ? 'ready' : runtime.loadStatus,
      streamingMessageId: undefined, streamingText: '', timeline: [...runtime.timeline, user],
    }));
    void renameIfDefaultTitle(sessionId, prompt);
    void runChat(sessionId, request, user, knownItemIds);
  }, [isOwnerCurrent, renameIfDefaultTitle, runChat, selectedChatModel, selectedProvider, updateRuntime]);

  const recoveryActions = chatRecoveryActions(activeRuntime?.timeline ?? [], activeRuntime?.chatFailures ?? []);
  const recoverChat = (errorId: string) => {
    if (!activeSessionId || activeBusy || composerDisabled || chatControllers.current.has(activeSessionId)) return;
    const action = recoveryActions[errorId];
    if (!action) return;
    if (!action.attempt) {
      if (draft.trim() && draft !== action.prompt) {
        setFeedback({ message: '输入区已有未发送内容，请先处理后再重新编辑。' });
        return;
      }
      setDraft(action.prompt);
      setExplicitImageToolEnabled(false);
      document.getElementById('creation-prompt')?.focus();
      return;
    }
    updateRuntime(activeSessionId, (runtime) => ({
      ...runtime, chatFailures: runtime.chatFailures.map((failure) => failure.error.id === action.attempt?.error.id ? { ...failure, retried: true } : failure),
    }));
    beginChatTurn(activeSessionId, action.prompt, action.attempt.request);
  };

  const refreshModels = () => {
    setFeedback(undefined);
    setModelsLoading(true);
    setModelsAttempt(value => value + 1);
    credits.refresh();
  };

  const submit = () => {
    const currentOwner = captureOwner();
    if (!currentOwner()) return;
    const prompt = draft.trim();
    if (!prompt || activeBusy || composerDisabled || (!activeSessionId && firstSubmissionLock.current)) return;
    if (commerceRef.current?.edit(prompt)) { setDraft(''); return; }
    // The image switch is explicit generation intent; descriptions need no command prefix.
    const generate = imageCreationEnabled && (studioHome || sessionComposer || (!isCommerceDiscussion(prompt) && !hasTextOnlyImageIntent(prompt)));
    if (generate && !findModelCapability(capabilities, selectedProvider, selectedModelId)) {
      setFeedback({ message: '生图配置暂不可用，请刷新后重试。' });
      return;
    }
    const activeProvider = generate ? selectedProvider : selectedChatModel;
    if (health.find((item) => item.provider === activeProvider)?.status === 'unavailable') {
      const error: SafeError = { code: 'PROVIDER_UNAVAILABLE', message: generate ? '生图服务暂未启用，已保留你的输入。' : '聊天服务暂未启用，已保留你的输入。', retryable: true };
      setFeedback({ error, message: error.message });
      return;
    }
    let billing: CreditConfirmation | undefined;
    try {
      billing = credits.confirm(generate ? [imageCreditItem({provider:selectedProvider,model:selectedModelId,resolution,count:imageCount})] : [{operation:'chat',provider:selectedChatModel,model:selectedChatModel,resolution:'',count:1}]);
    } catch(error) {
      setFeedback({message:error instanceof Error?error.message:'积分报价暂不可用。'});
      return;
    }
    setFeedback(undefined);
    if (studioHome)homeDrafts.current[generate?'image':'chat']='';
    if (generate && imageCount > 1) setCount(1);
    setDraft('');
    requestFollow('smooth');
    const start = (sessionId: string) => {
      if (!currentOwner()) return;
      if (generate) beginImageTurn(sessionId, prompt, billing, apparelSource);
      else beginChatTurn(sessionId, prompt, undefined, billing);
    };
    if (activeSessionId) start(activeSessionId);
    else {
      firstSubmissionLock.current = true;
      const sourceVersion = selectionVersion.current;
      const sourceComposer = { ...snapshotComposer(useWorkspaceStore.getState()), draft: prompt };
      setPendingFirstMessage({ id: `pending-user-${crypto.randomUUID()}`, type: 'message', role: 'user',
        content: prompt, createdAt: new Date().toISOString(), sessionId: '', sequence: 1 });
      void ensureSession(prompt, sourceVersion, sourceComposer).then(start).catch((error: unknown) => {
        if (!currentOwner()) return;
        const safe = sanitizeError(error);
        if (safe.code === 'UNAUTHORIZED') return;
        setFeedback({ error: safe, message: safe.message });
        const current = useWorkspaceStore.getState();
        if (selectionVersion.current === sourceVersion || (!current.activeComposerSessionId && !current.draft)) {
          setDraft(prompt);
          if (fromApparel && selectionVersion.current === sourceVersion) setApparelSource(fromApparel);
        } else useWorkspaceStore.setState(state => ({ composers: { ...state.composers, '': sourceComposer } }));
      }).finally(() => {
        if (!currentOwner()) return;
        firstSubmissionLock.current = false;
        setPendingFirstMessage(undefined);
      });
    }
  };

  const deleteSession = async (sessionId: string) => {
    const currentOwner = captureOwner();
    if (!currentOwner()) return;
    if (deletionLock.current) return;
    deletionLock.current = true;
    setDeletingSessionId(sessionId);
    try {
      await gateway.deleteSession(sessionId);
      if (!currentOwner()) return;
      // A completed deletion stays completed even if refreshing the list fails.
      const next = await gateway.listSessions().catch(() => sessionsRef.current.filter((session) => session.id !== sessionId));
      if (!currentOwner()) return;
      updateSessions(next);
      setFeedback({ message: zhCN.workspace.deleteCompleted });
      chatControllers.current.get(sessionId)?.abort();
      chatControllers.current.delete(sessionId);
      removeRuntime(sessionId);
      const wasActive = useWorkspaceStore.getState().activeComposerSessionId === sessionId;
      forgetComposer(sessionId);
      if (wasActive) {
        const nextId = next[0]?.id;
        setActiveSessionId(nextId);
        onNavigate?.(nextId ? sessionHref(nextId) : "/workspace", true);
        if (nextId) await refreshTimeline(nextId, true);
      }
    } catch (error: unknown) {
      if (!currentOwner()) return;
      const safe = sanitizeError(error);
      if (safe.code === 'UNAUTHORIZED') return;
      setFeedback({ error: safe, message: safe.message, retrySessionId: safe.retryable ? sessionId : undefined });
    } finally {
      deletionLock.current = false;
      if (currentOwner()) setDeletingSessionId(undefined);
    }
  };

  const renameSession = async (sessionId: string, title: string) => {
    const currentOwner = captureOwner();
    if (!currentOwner()) return;
    try {
      await gateway.renameSession(sessionId, title);
      if (!currentOwner()) return;
      await refreshSessions();
    } catch (error: unknown) {
      if (!currentOwner()) return;
      const safe = sanitizeError(error);
      if (safe.code !== 'UNAUTHORIZED') setFeedback({ error: safe, message: safe.message });
    }
  };

  const selectSession = (sessionId: string) => {
    if (onNavigate) { onNavigate(sessionHref(sessionId)); setSessionDrawerOpen(false); return; }
    setActiveSessionId(sessionId);
    void refreshTimeline(sessionId, true);
    setSessionDrawerOpen(false);
  };

  const admitRecreate = async (action: RecreateAction) => {
    if (recreateActionRef.current !== action || action.pending || action.version !== selectionVersion.current) return;
    action.pending = true;
    setRecreateAction({ ...action });
    const currentOwner = captureOwner();
    const current = () => currentOwner() && recreateActionRef.current === action && action.version === selectionVersion.current;
    try {
      const { batch, scope, generationId, billing } = action;
      const nextBatch = await gateway.recreateGeneration({ batchId: batch.id, generationId, scope, requestId: crypto.randomUUID(), billing });
      if (!current()) return;
      refreshSettledImageCredits(nextBatch);
      updateRuntime(batch.sessionId, (runtime) => ({
        ...runtime,
        timeline: [...runtime.timeline, {
          batch: nextBatch,
          createdAt: nextBatch.createdAt,
          id: `local-generation-${nextBatch.id}`,
          sequence: nextSequence(runtime.timeline),
          sessionId: batch.sessionId,
          type: 'generation',
        }],
      }));
      void refreshQuota().catch(() => {
        if (current() && action.version === selectionVersion.current) setFeedback({ message: '图片任务已提交，额度暂未刷新；请稍后查看。' });
      });
    } catch (error: unknown) {
      if (!current()) return;
      const safe = sanitizeError(error);
      if (safe.code !== 'UNAUTHORIZED') setFeedback({ error: safe, message: safe.message });
    } finally {
      if (current()) clearRecreate();
    }
  };

  const recreate = (batch: GenerationBatch, scope: RecreateScope, generationId?: string) => {
    if (recreateActionRef.current) return;
    try {
      const quantity = scope === 'single' ? 1 : batch.assets.filter(asset => scope === 'all' || (asset.status === 'failed' && asset.error?.code !== 'CONFLICT')).length;
      const billing = credits.confirm([imageCreditItem({ provider: batch.provider, model: batch.model, resolution: batch.config.resolution, count: quantity })]);
      if (billing && !creditConfirmationSchema.safeParse(billing).success) {
        setFeedback({ message: '积分报价暂不可用，请稍后重试。' });
        return;
      }
      const action: RecreateAction = { batch, scope, generationId, quantity, billing: billing && { ...billing }, version: selectionVersion.current, pending: false };
      recreateActionRef.current = action;
      if (billing) setRecreateAction({ ...action });
      else void admitRecreate(action);
    } catch (error: unknown) {
      const safe = sanitizeError(error);
      if (safe.code !== 'UNAUTHORIZED') setFeedback({ message: '积分报价暂不可用，请稍后重试。' });
    }
  };

  const confirmRecreate = () => {
    const action = recreateActionRef.current;
    if (!action || action.pending) return;
    if (action.version !== selectionVersion.current) { clearRecreate(); return; }
    try {
      const { batch, quantity } = action;
      const latest = credits.confirm([imageCreditItem({ provider: batch.provider, model: batch.model, resolution: batch.config.resolution, count: quantity })]);
      if (!latest || !creditConfirmationSchema.safeParse(latest).success || latest.version !== action.billing?.version || latest.totalMinor !== action.billing?.totalMinor) {
        clearRecreate();
        setFeedback({ message: '积分报价已变更，请重新确认。' });
        return;
      }
      void admitRecreate(action);
    } catch (error: unknown) {
      clearRecreate();
      const safe = sanitizeError(error);
      if (safe.code !== 'UNAUTHORIZED') setFeedback({ message: '积分报价暂不可用，请稍后重试。' });
    }
  };

  const downloadBatch = async (batch: GenerationBatch) => {
    const currentOwner = captureOwner();
    if (!currentOwner()) return;
    if (downloadingBatches.current.has(batch.id)) return;
    downloadingBatches.current.add(batch.id);
    setFeedback({ message: '正在准备图片下载…' });
    try {
      const assets = await Promise.all(batch.assets.map(async asset => {
        if (asset.status !== 'succeeded' || asset.expired || asset.url || !gateway.getGenerationAssetUrl) return asset;
        try { return { ...asset, url: await gateway.getGenerationAssetUrl(asset.id) }; }
        catch { return asset; }
      }));
      if (!currentOwner()) return;
      const result = await downloadImages({ ...batch, assets }, currentOwner);
      if (!currentOwner()) return;
      setFeedback({ message: result.failed > 0
        ? `有 ${result.failed} 张图片下载失败，请刷新页面后重试。`
        : result.downloaded > 0 ? `已发起 ${result.downloaded} 张图片下载。` : '当前没有可下载的图片。' });
    } finally {
      downloadingBatches.current.delete(batch.id);
    }
  };
  const resolveAssetUrl = useMemo(() => gateway.getGenerationAssetUrl?.bind(gateway), [gateway]);
  const refreshGenerationBatch = async (target: GenerationBatch) => {
    const currentOwner = captureOwner();
    if (!currentOwner()) return;
    try {
      const batch = await gateway.getGenerationBatch(target.id);
      if (!currentOwner()) return;
      refreshSettledImageCredits(batch);
      updateRuntime(target.sessionId, runtime => ({ ...runtime, timeline: runtime.timeline.map(item =>
        item.type === 'generation' && item.batch.id === target.id ? { ...item, batch } : item) }));
      if (batch.status !== 'pending' && batch.status !== 'processing') void refreshQuota().catch(() => undefined);
    } catch { if (currentOwner()) setFeedback({ message: '进度暂时无法刷新，请稍后重试。' }); }
  };

  const editApparelNotes = (change: { remove: number } | { append: number }) => {
    const current = useWorkspaceStore.getState();
    const source = current.apparelSource;
    if (!source) return;
    const updated = editApparelPhotoNotes(current.draft, current.references.length, change);
    if (updated === current.draft) return;
    if (source.prompt === current.draft) setApparelSource({ ...source, prompt: updated });
    setDraft(updated);
  };

  const addReferences = async (files: FileList | File[], replaceIndex?: number, startListing = false) => {
    const currentOwner = captureOwner();
    if (!currentOwner()) return;
    const incoming = Array.from(files);
    const version = selectionVersion.current;
    const source = useWorkspaceStore.getState().activeComposerSessionId;
    const sourceRoute = routeRef.current;
    const listing = startListing || (route?.kind === 'commerce' && route.scene === 'product-set');
    if (listing && incoming.length > MAX_PRODUCT_REFERENCES) { setFeedback({ message: '同款商品最多上传 6 张原图。' }); return; }
    const needsPreparation = listing || incoming.some(file => !isReferenceMime(file.type) && file.size <= MAX_UPLOAD_BYTES);
    if (needsPreparation) setReferencePreparation(current => ({
      version, scope: referenceScope,
      count: current?.version === version && current.scope === referenceScope ? current.count + 1 : 1,
    }));
    const validFiles: Array<{ file: File; mimeType: string }> = [];
    let validationError: SafeError | undefined;
    try {
      for (const file of incoming) {
        if (file.size === 0) {
          validationError ??= { code: 'VALIDATION_UPLOAD_SIZE', message: `${file.name} 是空文件。`, retryable: false };
        } else if (file.size > MAX_UPLOAD_BYTES) {
          validationError ??= { code: 'VALIDATION_UPLOAD_SIZE', message: `${file.name} 超过 10 MB。`, retryable: false };
        } else if (!listing && isReferenceMime(file.type)) validFiles.push({ file, mimeType: file.type });
        else {
          try {
            const prepared = await normalizeReferenceUploadFile(file);
            validFiles.push({ file, mimeType: prepared.type });
          } catch {
            validationError ??= { code: 'VALIDATION_UPLOAD_TYPE', message: `${file.name} 无法读取，仅支持 JPG、PNG 或 WebP。`, retryable: false };
          }
        }
      }
      // Decoding can finish after navigation or logout. Never attach its result to
      // a different composer or account, and enforce the limit against fresh state.
      const current = useWorkspaceStore.getState();
      if (!currentOwner() || selectionVersion.current !== version || current.activeComposerSessionId !== source || routeRef.current !== sourceRoute) return;
      if (listing && validationError) {
        setFeedback({ error: validationError, message: validationError.message });
        return;
      }
      if (startListing) {
        const restored = loadCommerceDraft(ownerKey + ':' + setSession);
        if (restored?.creation || restored?.listing?.hasSource || current.composers[setSession]?.references.length) {
          setFeedback({ message: '已保留上次套图草稿，可在原图区域更换或添加图片。' });
          onNavigate?.(commerceHref('product-set'));
          return;
        }
        setActiveSessionId(setSession);
      }
      const existing = useWorkspaceStore.getState().references;
      // Editing a result restores the source and its files in the same event.
      const limit = listing ? MAX_PRODUCT_REFERENCES : current.apparelSource ? MAX_APPAREL_REFERENCES : maxActiveReferences;
      const remaining = Math.max(0, limit - existing.length + (replaceIndex === undefined ? 0 : 1));
      const acceptedFiles = validFiles.slice(0, remaining);
      if (validFiles.length > remaining) validationError = { code: 'VALIDATION_IMAGE_COUNT', message: `当前最多可添加 ${limit} 张参考图。`, retryable: false };
      const additions = acceptedFiles.map(({ file, mimeType }): UploadReference => {
        const previewUrl = URL.createObjectURL(file);
        localPreviewUrls.current.add(previewUrl);
        return { file, mimeType, name: file.name, previewUrl, size: file.size, status: 'ready' };
      });
      if (validationError) setFeedback({ error: validationError, message: validationError.message });
      else setFeedback(undefined);
      if (replaceIndex !== undefined && additions[0] && existing[replaceIndex]) {
        const previous = existing[replaceIndex]?.previewUrl;
        setReferences(existing.map((item, index) => index === replaceIndex ? additions[0]! : item));
        if (previous) cleanupPreviewUrls([previous]);
      } else if (additions.length) {
        editApparelNotes({ append: additions.length });
        setReferences((current) => [...current, ...additions]);
      }
      if (startListing && additions.length) onNavigate?.(commerceHref('product-set'));
    } finally {
      if (currentOwner() && needsPreparation) setReferencePreparation(current => current?.version === version && current.scope === referenceScope
        ? { ...current, count: current.count - 1 } : current);
    }
  };

  const removeReference = (index: number) => {
    editApparelNotes({ remove: index });
    setReferences((current) => {
      const reference = current[index];
      if (reference?.previewUrl) cleanupPreviewUrls([reference.previewUrl]);
      return current.filter((_, itemIndex) => itemIndex !== index);
    });
  };

  const reusePicture = onNavigate ? (file: File) => {
    if (!isOwnerCurrent() || routeRef.current !== route) return;
    const current = useWorkspaceStore.getState();
    const home = current.activeComposerSessionId ? current.composers[''] : current;
    if (preparingReferences || firstSubmissionLock.current) throw new Error('请等待当前操作完成后再试。');
    if((home?.references.length||home?.draft.trim())&&!window.confirm('用选中的一张图片替换工作台当前的参考图与输入？'))return;
    setActiveSessionId(undefined);
    setCommerceLaunch(undefined);
    setCommerceMode(undefined);
    setExplicitImageToolEnabled(true);
    setApparelSource(undefined);
    cleanupPreviewUrls(home?.references.flatMap(ref=>ref.previewUrl?[ref.previewUrl]:[])??[]);
    const url=URL.createObjectURL(file);
    localPreviewUrls.current.add(url);
    setReferences([{file,mimeType:file.type,name:file.name,previewUrl:url,size:file.size,status:'ready'}]);
    setDraft('');
    onNavigate('/workspace?view=image');
  } : undefined;

  const pickerOpen = pickerScope === referenceScope && imageCreationEnabled && references.length < referenceLimit;
  const picker = pickerOpen
    ? {
        limit: referenceLimit,
        remaining: referenceLimit - references.length,
        onClose: () => setPickerScope(undefined),
        onFiles: (files: FileList | File[]) => {
          if (!isOwnerCurrent() || routeRef.current !== route || useWorkspaceStore.getState().activeComposerSessionId !== activeSessionId) return;
          setPickerScope(undefined);
          void addReferences(files);
        },
      }
    : undefined;
  const startListing = (files: FileList | File[]) => void addReferences(files, undefined, true);
  // Match by the acknowledged batch, never by a product name or the text of
  // a prompt. Pending, partial, expired and older turns keep the full timeline.
  const latest = activeRuntime?.timeline.at(-1);
  const submitted = activeRuntime?.apparelResult;
  const apparelResult = sessionComposer && activeSessionId === route.sessionId && !route.taskId && !route.batchId && !route.view
    && !activeBusy && !composerDisabled && !draft && !references.length && !activeRuntime?.optimisticImages.length
    && submitted && latest?.type === 'generation' && latest.batch.id === submitted.batchId
    && latest.batch.sessionId === activeSessionId && latest.batch.status === 'succeeded'
    && latest.batch.assets.length === 1 && latest.batch.assets[0]?.status === 'succeeded' && !latest.batch.assets[0].expired
    ? { batch: latest.batch, submission: submitted } : undefined;
  const apparelNavigation = Boolean(fromApparel || apparelResult);
  const sidebar = (collapsed = false) => (
    <SessionSidebar
      route={apparelNavigation ? { kind: 'commerce', scene: 'apparel-catalog' } : route}
      onNavigate={onNavigate ? href => { setSessionDrawerOpen(false); onNavigate(href); } : undefined}
      collapsed={collapsed}
      activeSessionId={activeSessionId}
      busySessionIds={busySessionIds}
      deleting={Boolean(deletingSessionId)}
      onCollapse={() => collapsed ? setSidebarCollapsed(false) : setSidebarCollapsed(true)}
      commerceDraftIds={commerceDraftIds}
      onCreate={() => void createSession()}
      onDelete={deleteSession}
      onRename={(sessionId, title) => void renameSession(sessionId, title)}
      onSelect={selectSession}
      sessions={sessions}
      loading={initializing}
      error={initializationError}
      onRetry={() => { setInitializationError(undefined); setInitializing(true); setInitializationAttempt(value => value + 1); }}
    />
  );
  const sidebarBridge = useWorkspaceSidebarBridge();
  const sidebarRender = useRef(sidebar);
  useLayoutEffect(() => { sidebarRender.current = sidebar; });
  const sidebarMessage = feedback?.message;
  function leaveApparelResult(edit: boolean) {
    if (!activeSessionId || !apparelResult || !isOwnerCurrent()) return;
    const { batch, submission } = apparelResult;
    updateRuntime(activeSessionId, runtime => ({
      ...runtime, apparelResult: undefined,
    }));
    if (edit) {
      setDraft(batch.prompt);
      setApparelSource(submission.source);
      setExplicitImageToolEnabled(true);
      if (submission.files.length) void addReferences(submission.files);
      requestAnimationFrame(() => {
        if (isOwnerCurrent() && useWorkspaceStore.getState().activeComposerSessionId === activeSessionId)
          document.getElementById('creation-prompt')?.focus();
      });
    }
  }
  const sidebarVersion = JSON.stringify([ownerKey, route, apparelNavigation, activeSessionId, sessions, [...busySessionIds].sort(), [...commerceDraftIds].sort(), deletingSessionId, initializing, initializationError, feedback?.message]);
  const sidebarSnapshot = useMemo(() => ({ ownerKey, version: sidebarVersion, feedback: sidebarMessage ? { message: sidebarMessage } : undefined, render: (collapsed: boolean) => sidebarRender.current(collapsed) }), [ownerKey, sidebarVersion, sidebarMessage]);
  const publishSidebar = sidebarBridge?.publish;
  useLayoutEffect(() => publishSidebar?.(sidebarSnapshot), [publishSidebar, sidebarSnapshot]);
  const activeSession = sessions.find((session) => session.id === activeSessionId);
  const onNew = () => void createSession();
  if (onNavigate && route?.kind === 'home' && !tasksActive && !pendingOnHome && !activeSessionId) {
    const switchInput = (enabled: boolean) => {
      if (enabled === imageCreationEnabled) return;
      homeDrafts.current[imageCreationEnabled ? 'image' : 'chat'] = draft;
      setDraft(homeDrafts.current[enabled ? 'image' : 'chat']);
      setExplicitImageToolEnabled(enabled);
      setFeedback(undefined);
      document.getElementById('creation-prompt')?.focus();
    };
    return (
      <Shell title="创作工作台" area="workspace" onNew={onNew}>
        <div className={work.home}>
          <h2>今天，想创作什么？</h2>
          <ImageGallery>
            <UnifiedComposer
              workbench
              inline
              referenceLimit={referenceLimit}
              count={imageCount}
              onCountChange={setCount}
              chatModel={selectedChatModel}
              aspectRatio={aspectRatio}
              busy={activeBusy}
              disabled={composerDisabled || pendingOnHome || !!activeSessionId}
              submitDisabled={
                initializing ||
                !!initializationError ||
                (imageCreationEnabled && (!quota || modelsLoading || !!modelsError || !selectedModel)) ||
                (credits.present &&
                  credits.catalog?.enabled !== false &&
                  (!credits.catalog || !credits.wallet || !!credits.error))
              }
              draft={draft}
              imageCreationEnabled={imageCreationEnabled}
              onAspectRatioChange={setAspectRatio}
              onDraftChange={setDraft}
              onImageCreationChange={switchInput}
              onOpenConfig={() => setConfigDrawerOpen(true)}
              onPopoverChange={setActivePopover}
              onReferenceAdd={addReferences}
              onReferenceRemove={removeReference}
              onResolutionChange={setResolution}
              onSubmit={submit}
              references={references}
              resolution={resolution}
              selectedModel={selectedModel}
              selectedProvider={selectedProvider}
            />
          </ImageGallery>
          {initializationError && (
            <Notice
              level="danger"
              text={initializationError}
              retry={() => {
                setInitializationError(undefined);
                setInitializing(true);
                setInitializationAttempt((v) => v + 1);
              }}
            />
          )}
          {credits.error && <Notice level="danger" text={credits.error} retry={credits.refresh} />}
          {warnImageHealth && <Notice text="生图服务近期不稳定，请在提交前确认。" />}
          {feedback && <Notice text={feedback.message} level={feedback.error ? 'danger' : 'warning'} />}
          <ToolCards />
        </div>
      </Shell>
    );
  }
  if (onNavigate && route?.kind === 'catalogue')
    return (
      <Shell title="电商工具" area="catalogue" onNew={onNew}>
        <CommerceCatalogue />
      </Shell>
    );
  if (onNavigate && route?.kind === 'commerce') {
    const tool = toolFor(route.scene);
    if (!tool)
      return (
        <Shell title="电商工具" area="catalogue" onNew={onNew}>
          <CommerceCatalogue />
        </Shell>
      );
    if (!gateway.commerce || (modelsLoading && !capabilities.length))
      return (
        <Shell title={tool.title} area={tool.id} onNew={onNew}>
          <div className={work.page}>
            <Notice text={gateway.commerce ? '正在读取可用模型…' : '暂时无法连接生图服务。'} />
          </div>
        </Shell>
      );
    return (
      <NewDraft
        key={[ownerKey, tool.id, route.draftId, route.orderId].join(':')}
        owner={ownerKey}
        tool={tool.id}
        mode={route.mode}
        orderId={route.orderId}
        draftId={route.draftId}
        capabilities={capabilities}
        gateway={gateway.commerce}
        ensureSession={ensureCommerceSession}
        onNew={onNew}
        navigate={onNavigate}
      />
    );
  }
  if (onNavigate && route?.kind === 'session' && route.taskId && !route.batchId && gateway.commerce) {
    return (
      <TaskPage
        key={[ownerKey, route.sessionId, route.taskId, route.view].join(':')}
        owner={ownerKey}
        sessionId={route.sessionId}
        taskId={route.taskId}
        adjust={route.view === 'plan'}
        capabilities={capabilities}
        gateway={gateway.commerce}
        ensureSession={ensureCommerceSession}
        onNew={onNew}
        navigate={onNavigate}
        onReference={reusePicture}
        onSettled={onCommerceTaskChanged}
      />
    );
  }
  if (onNavigate && (tasksActive || assetsActive)) {
    const assetTask = route.kind === 'assets' ? route.taskId : undefined;
    return (
      <Library
        key={ownerKey + ':' + route.kind + ':' + (assetTask ?? '')}
        area={tasksActive ? 'tasks' : 'assets'}
        owner={ownerKey}
        taskId={assetTask}
        gateway={gateway}
        sessions={sessions}
        navigate={onNavigate}
        onReference={(file) => reusePicture?.(file)}
        onNew={onNew}
      />
    );
  }
  const mobileConfig = (
    <div className={styles.mobileConfig}>
          <div><span className={styles.popoverLabel}>比例</span><div className={styles.mobileOptionGrid}>{selectedModel?.aspectRatios.map((ratio) => <ActionButton key={ratio} onClick={() => setAspectRatio(ratio)} variant={ratio === aspectRatio ? 'primary' : 'default'}>{ratio}</ActionButton>)}</div></div>
          <div><span className={styles.popoverLabel}>分辨率</span><div className={styles.mobileOptionGrid}>{selectedModel?.resolutions.map((item) => <ActionButton key={item} onClick={() => setResolution(item)} variant={item === resolution ? 'primary' : 'default'}>{item}</ActionButton>)}</div></div>
    </div>
  );

  return (
    <>
    <WorkspaceFrame studio={!!route} homeTheme={homeTheme} panelLayout={commerceShell || Boolean(apparelResult)} collapsed={sidebarCollapsed} sidebar={sidebar(sidebarCollapsed)} header={
          <header className={styles.header}>
          <NavGlassFilter />
          <ControlCluster className={styles.headerStart}><ActionButton aria-label="打开会话" className={styles.mobileControl} icon={<Menu size={18} />} onClick={() => setSessionDrawerOpen(true)} variant="text" /><span className={styles.headerTitle}>{apparelResult ? apparelResult.submission.source.name : tasksActive ? '任务记录' : fromApparel ? fromApparel.name : fromReference ? referenceTitle(references) : studioHome ? '创作工作台' : apparelEditor ? '服装商品图' : assetsActive ? '资产库' : catalogueActive ? '电商生图' : commerceShell ? COMMERCE_SCENES.find(item => item.id === (route?.kind === 'commerce' ? route.scene : commerceMode?.scene))?.name ?? '电商生图' : activeSession?.title ?? zhCN.workspace.creationTitle}</span>
            {(apparelResult || editorDraft?.name.trim() || fromApparel || fromReference) && <span className={studio.crumb}>
              <ChevronRight size={15} />{apparelResult ? '生成结果' : fromApparel ? '服装商品图' : fromReference ? 'AI 商品图' : editorDraft?.name}
            </span>}
          </ControlCluster>
          <ControlCluster className={styles.headerNav}>
            {(composerHome || sessionComposer) && <button type="button" className={studio.history}
              aria-label="最近草稿" onClick={() => setDraftsScope(referenceScope)}><History size={17} /><span>最近草稿</span></button>}
             {route && (startHome || (route.kind === 'commerce' && route.scene === 'product-set' && !editorDraft)) && <button type="button" className={studio.help} onClick={() => setHelp(true)}><CircleHelp size={16} />套图说明</button>}
            <CreditBalance />{!route && <><Link className={styles.commerceHeaderLink} href="/create">{commerceShell && !catalogueActive ? '返回工具目录' : '电商生图'}</Link><Link href="/account">账号</Link>
            <Link aria-label={zhCN.workspace.assetLibrary} className={styles.assetLibraryButton} href="/assets"><Archive aria-hidden size={15} /><span>{zhCN.workspace.assetLibrary}</span></Link></>}
          </ControlCluster>
        </header>
      }>
        {catalogueActive && <CommerceCatalogue />}
        {tasksActive && !initializing && <CreationLibrary key={'tasks:' + ownerKey} owner={ownerKey} section="tasks" gateway={gateway.commerce} sessions={sessions} hasDraft={listingDraft} />}
        {assetsActive && !initializing && <CreationLibrary key={'assets:' + ownerKey} owner={ownerKey} section="assets" gateway={gateway.commerce} sessions={sessions}
          onReuse={reusePicture} />}
        {assetsActive && <SessionAssets key={ownerKey} gateway={gateway} sessions={sessions} ownerKey={ownerKey} loading={initializing} error={initializationError} onRetry={() => { setInitializationError(undefined); setInitializing(true); setInitializationAttempt(value => value + 1); }} />}
        {feedback && <div className={styles.statusFeedback}><InlineNotice action={feedback.error?.code === 'PROVIDER_UNAVAILABLE'
          ? <ActionButton onClick={refreshModels} size="small">刷新模型状态</ActionButton>
          : feedback.retrySessionId ? <ActionButton onClick={() => void deleteSession(feedback.retrySessionId!)} size="small">重试清理</ActionButton> : undefined} dismissible onDismiss={() => setFeedback(undefined)} role="alert"  title={feedback.message} tone={feedback.error ? 'error' : 'info'} /></div>}
        {(quotaError || modelsError || !quota || modelsLoading) && <div className={styles.bootstrapStatus} role="status">
          {quotaError ? <span>额度暂不可用 <button type="button" onClick={() => setQuotaAttempt(value => value + 1)}>重试额度</button></span> : !quota ? <span>正在加载额度…</span> : null}
          {modelsError ? <span>模型状态暂不可用 <button type="button" onClick={refreshModels}>重试模型</button></span> : modelsLoading ? <span>正在加载模型配置…</span> : null}
        </div>}
        {routeError && <div className={styles.statusFeedback} role="alert">{routeError} <Link href="/create">返回创作目录</Link></div>}
        <div className={styles.workspaceBody} hidden={Boolean(routeError) || catalogueActive || assetsActive || tasksActive}>
        {startHome && <ProductSetStart settings={commerceGenerationPreset(capabilities)} onFiles={startListing}
          busy={preparingReferences > 0} onOther={mode => onNavigate('/workspace?view=' + mode)} />}
        {/* Release the preview overlay even when the CSS transition-end event is lost. */}
        {apparelResult ? <ApparelGeneration key={apparelResult.batch.id} {...apparelResult}
          onTimeline={() => leaveApparelResult(false)} onEdit={() => leaveApparelResult(true)}
          onDownload={downloadBatch} resolveAssetUrl={resolveAssetUrl} /> : <ImageGallery>
          <div hidden={idleHome} aria-label="对话时间线" className={`${styles.timelineScroll} ${commerceActive ? styles.commerceScroll : ""}`} onPointerDown={handleUserScrollIntent} onScroll={handleTimelineScroll} onTouchMove={handleUserScrollIntent} onWheel={handleUserScrollIntent} ref={timelineScrollRef} role="log">
            {legacyCommercePending ? <div className={styles.statusFeedback} role={initializationError ? 'alert' : 'status'}>
              {initializationError ? <><strong>暂时无法打开创作空间</strong><p>{initializationError}</p><button type="button" onClick={() => { setInitializationError(undefined); setInitializing(true); setInitializationAttempt(value => value + 1); }}>重新打开</button></> : '正在打开电商工作台…'}
            </div> : <CommerceWorkspace
              ensureSession={ensureCommerceSession}
              onSavedSession={commerceSaved}
              onExitDraft={() => onNavigate?.(route?.kind === 'commerce' && route.scene === 'product-set' ? '/workspace' : '/create')}
              ownerKey={ownerKey}
              onDraftSessionsChange={onDraftSessionsChange}
              requestedTaskId={route?.kind === 'session' ? route.taskId : undefined}
              requestedBatchId={route?.kind === 'session' ? route.batchId : undefined}
              requestedView={route?.kind === 'session' ? route.view : undefined}
              routeDriven={Boolean(route)}
              onViewChange={(id, task, view) => { if (onNavigate && !isLocalCommerceDraft(id)) onNavigate(sessionHref(id, task, view)); }}
              ref={commerceRef} gateway={gateway.commerce} sessionId={activeSessionId} launch={commerceLaunch} onModeChange={onCommerceModeChange} onTaskChanged={onCommerceTaskChanged}
              items={activeRuntime?.timeline ?? []} references={references} capabilities={commerceCapabilities}
              timelineLoading={(initializing && (!route || route.kind === 'session')) || activeRuntime?.loadStatus === 'loading'
                || (route?.kind === 'session' && activeSessionId !== route.sessionId)}
              settings={{ provider: selectedProvider ?? 'openai', model: selectedModelId ?? 'gpt-image-2.6-flare', aspectRatio, resolution }}
              onDraftSaved={reportDraft}
              onUseReference={reusePicture}
              onPrepareApparelModelPrompt={(prompt, apparelReferences) => {
                if (!isOwnerCurrent() || preparingReferences || apparelReferences.length > MAX_APPAREL_REFERENCES) return false;
                const current = useWorkspaceStore.getState();
                const home = current.activeComposerSessionId ? current.composers[''] : current;
                if (home?.draft.trim() || home?.references.length) return false;
                setActiveSessionId(undefined);
                setCommerceLaunch(undefined);
                setCommerceMode(undefined);
                setDraft(prompt);
                setApparelSource({
                  name: editorDraft?.name.trim() || '服装商品图', shooting: editorDraft?.shooting, prompt,
                  href: route?.kind === 'session' ? sessionHref(route.sessionId, route.taskId) : commerceHref('apparel-catalog'),
                });
                // The editor still owns its previews when the composer removes or sends a photo.
                setReferences(apparelReferences.map(reference => {
                  const previewUrl = reference.file ? URL.createObjectURL(reference.file) : undefined;
                  if (previewUrl) localPreviewUrls.current.add(previewUrl);
                  return { ...reference, id: undefined, previewUrl };
                }));
                setExplicitImageToolEnabled(true);
                onNavigate?.('/workspace');
                return true;
              }}
              onReferenceAdd={addReferences} onReferenceRemove={removeReference} referencesPreparing={preparingReferences > 0 || Boolean(activeSessionId && restoringAttachments[activeSessionId])}
              onReferencesAdopt={(next, sessionId, sourceIds) => {
                if (!isOwnerCurrent()) return false;
                const current = useWorkspaceStore.getState();
                if (current.activeComposerSessionId !== sessionId) return false;
                if (sourceIds) {
                  if (current.references.some(ref => !ref.id || !sourceIds.includes(ref.id)) ||
                      next.length > MAX_PRODUCT_REFERENCES || next.some(ref => !ref.id || !sourceIds.includes(ref.id))) return false;
                  setReferences(next);
                  return true;
                }
                const merged = [...current.references, ...next.filter((reference) => !current.references.some((item) => reference.id ? item.id === reference.id : item === reference))];
                if (merged.length > maxActiveReferences) return false;
                setReferences(merged);
                return true;
              }}
              onReferenceUploaded={(reference, id, sessionId) => {
                if (isOwnerCurrent() && useWorkspaceStore.getState().activeComposerSessionId === sessionId) setReferences((current) => current.map((item) => item === reference ? { ...item, id } : item));
              }}
              renderTimeline={(items, tail, hasCommerce, loading) => {
                if (idleHome || (studioHome && initializing)) return null;
                if (tail && hasCommerce && !loading && !activeRuntime?.loadError && !activeRuntime?.streamingText && !activeRuntime?.awaitingFirstDelta && !activeRuntime?.optimisticImages.length) return null;
                return (
                  <WorkspaceTimeline
                    key={`${ownerKey}:${activeSessionId ?? 'home'}`}
                    resolveAssetUrl={resolveAssetUrl}
                    onRefreshBatch={(batch) => void refreshGenerationBatch(batch)}
                    awaitingFirstDelta={pendingOnHome || (tail && activeRuntime?.awaitingFirstDelta)}
                    isChatStreaming={tail && activeRuntime?.isChatStreaming}
                    items={pendingOnHome && pendingFirstMessage ? [pendingFirstMessage] : items}
                    loadError={tail ? activeRuntime?.loadError?.message : undefined}
                    loading={loading}
                    onDownloadBatch={downloadBatch}
                    onRecreate={(batch, scope, generationId) => void recreate(batch, scope, generationId)}
                    chatRecoveryActions={recoveryActions}
                    chatRecoveryDisabled={activeBusy || composerDisabled}
                    onRecoverChat={recoverChat}
                    onRetryImage={(turnId) => activeSessionId && void admitImageTurn(activeSessionId, turnId)}
                    onRetryLoad={() => activeSessionId && void refreshTimeline(activeSessionId, true)}
                    onInspiration={sessionComposer && !activeBusy && !composerDisabled ? prompt => {
                      const next = draft.trim() && draft.trim() !== prompt.trim() ? draft.trim() + '\n' + prompt : prompt;
                      if (next.length > 8000) {
                        setFeedback({ message: '加入建议后会超过 8000 字符，请先精简已填写的内容。' });
                        return;
                      }
                      setDraft(next);
                      setExplicitImageToolEnabled(true);
                      document.getElementById('creation-prompt')?.focus();
                    } : undefined}
                    optimisticImages={tail ? activeRuntime?.optimisticImages ?? [] : []}
                    assistantKeys={activeRuntime?.assistantKeys}
                    streamingMessageId={tail ? activeRuntime?.streamingMessageId : undefined}
                    streamingText={tail ? activeRuntime?.streamingText ?? '' : ''}
                  />
                );
              }}
            />}
          </div>
          {!(studioHome && initializing) && !startHome && !legacyCommercePending && !commerceActive && !(commerceLaunch?.sessionId === activeSessionId && commerceMode?.sessionId !== activeSessionId) && <div className={composerHome ? studio.studioHome : styles.composerDock} data-apparel-handoff={!!fromApparel}>
            {composerHome && <StudioIntro apparel={fromApparel} references={references} draft={draft}
              disabled={composerDisabled} image={imageCreationEnabled} onFiles={startListing}
              onMode={enabled => {
                setActivePopover(undefined);
                setExplicitImageToolEnabled(enabled);
                document.getElementById('creation-prompt')?.focus();
              }} />}
            {showScrollToBottom && <ActionButton aria-label="回到底部" className={styles.scrollToBottom} icon={<ArrowDown size={17} />} onClick={() => scrollToBottom('smooth')} shape="circle" />}
            {warnImageHealth && <p className={studio.serviceNotice} role="status">生图服务近期不稳定，请在提交前确认。</p>}
            <UnifiedComposer
              inline={composerHome}
              referenceLimit={referenceLimit}
              count={imageCount}
              onCountChange={setCount}
              chatModel={selectedChatModel}
              toolbar={(composerHome || sessionComposer) && <StudioToolbar image={imageCreationEnabled} disabled={composerDisabled} references={references}
                onMode={enabled => { setActivePopover(undefined); setExplicitImageToolEnabled(enabled); }}
                onFiles={startListing} onExample={text => { setDraft(text); setExplicitImageToolEnabled(true); }}
                session={sessionComposer}
                onClear={fromApparel || fromReference || (sessionComposer && (draft.trim() || references.length)) ? () => {
                  cleanupPreviewUrls(references.flatMap(ref => ref.previewUrl ? [ref.previewUrl] : []));
                  setReferences([]);
                  setDraft('');
                } : undefined} />}
              activePopover={activePopover}
              aspectRatio={aspectRatio}
              busy={activeBusy}
              disabled={composerDisabled || pendingOnHome}
              submitDisabled={(imageCreationEnabled && (!quota || modelsLoading || Boolean(modelsError) || !selectedModel)) || (credits.present && credits.catalog?.enabled !== false && (!credits.catalog || !credits.wallet || Boolean(credits.error)))}
              draft={draft}
              imageCreationEnabled={imageCreationEnabled}
              onAspectRatioChange={setAspectRatio}
              onDraftChange={setDraft}
              onImageCreationChange={(enabled) => { setActivePopover(undefined); setExplicitImageToolEnabled(enabled); }}
              onOpenConfig={() => setConfigDrawerOpen(true)}
              onPopoverChange={setActivePopover}
              onOpenReferences={composerHome || sessionComposer ? () => setPickerScope(referenceScope) : undefined}
              onReferenceAdd={addReferences}
              onReferenceRemove={removeReference}
              onResolutionChange={setResolution}
              onSubmit={submit}
              quota={credits.present && credits.catalog?.enabled ? undefined : quota}
              references={references}
              resolution={resolution}
              selectedModel={selectedModel}
              selectedProvider={selectedProvider}
            />
            {composerHome && !fromApparel && !fromReference && <><StudioTools />
              <CreationLibrary key={'recent:' + ownerKey} owner={ownerKey} section="recent" picker={picker} gateway={gateway.commerce} sessions={sessions} hasDraft={listingDraft} /></>}
            {pickerOpen && (sessionComposer || fromApparel || fromReference) && <CreationLibrary key={'reference:' + ownerKey} owner={ownerKey}
              section="references" picker={picker} gateway={gateway.commerce} sessions={sessions} />}
          </div>}
        </ImageGallery>}
        </div>
      {draftsScope === referenceScope && (composerHome || sessionComposer) && <RecentDrafts owner={ownerKey}
        composers={composers} sessions={sessions} onClose={() => setDraftsScope(undefined)} />}
      <ContentDialog title="套图说明" open={help} onClose={() => setHelp(false)} hideCancel onConfirm={() => setHelp(false)}>
        <ol className={studio.guide}>
          <li>上传 1 至 6 张同款商品图。第一张确定外观，其余图片补充细节。</li>
          <li>选择 3 张或 5 张，可补充商品描述。点击构图示例可单独修改每张的拍摄要求。</li>
          <li>核对积分和格式。选择“确认生成并下载”后请保持结果页打开，全部完成后会下载一个 ZIP。</li>
          <li>在 Edge 中按 Ctrl + J 查看下载记录。也可以从任务记录或资产库重新下载，不重复扣费。</li>
        </ol>
      </ContentDialog>
      <ContentDialog open={Boolean(recreateAction?.billing)} title="重新生成图片"
        onClose={() => { if (!recreateActionRef.current?.pending) clearRecreate(); }}
        footer={<>
          <ActionButton disabled={recreateAction?.pending} onClick={clearRecreate}>取消</ActionButton>
          <ActionButton variant="primary" disabled={recreateAction?.pending} onClick={confirmRecreate}>确认生成</ActionButton>
        </>}>
        {recreateAction?.billing && <p>重建 {recreateAction.quantity} 张图片，消耗 {formatCredits(recreateAction.billing.totalMinor)} 积分。确认生成？</p>}
        {recreateAction?.pending && <p role="status">正在提交生成请求…</p>}
      </ContentDialog>
      <SideDrawer className="workspaceDrawer" onClose={() => setSessionDrawerOpen(false)} open={sessionDrawerOpen} placement="left" width={320} title={zhCN.workspace.sessions}>{sidebar()}</SideDrawer>
      <SideDrawer className="workspaceDrawer" onClose={() => setConfigDrawerOpen(false)} open={configDrawerOpen && imageCreationEnabled} placement="right" width={420} title={zhCN.workspace.generationConfig}>{mobileConfig}</SideDrawer>
    </WorkspaceFrame>
    </>
  );
}
