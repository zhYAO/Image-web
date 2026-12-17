import { isActiveChatModel, MAX_COMMERCE_REFERENCES } from '@zimage/domain';
import type { AspectRatio, ImageResolution, UploadReference } from '@zimage/domain';
import { create } from 'zustand';
import { clearComposer, loadComposer, saveComposer } from './composer-storage';
import { clearAttachments, loadAttachments, saveAttachments } from './composer-attachments';

let attachmentEpoch = 0;
const forgottenAttachments = new Set<string>();

interface WorkspaceSlice {
  activePopover?: 'image-settings' | 'skill';
  sidebarCollapsed: boolean;
  sessionDrawerOpen: boolean;
  configDrawerOpen: boolean;
  setActivePopover: (popover?: WorkspaceSlice['activePopover']) => void;
  setConfigDrawerOpen: (open: boolean) => void;
  setSessionDrawerOpen: (open: boolean) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
}

export type ApparelSource = { name: string; href: string; shooting?: string; prompt: string };

export interface ComposerState {
  apparelSource?: ApparelSource;
  aspectRatio: AspectRatio;
  resolution: ImageResolution;
  count: number;
  selectedProvider?: string;
  selectedModelId?: string;
  selectedChatModel: string;
  skillPromptOverride?: string;
  references: UploadReference[];
  draft: string;
  explicitImageToolEnabled: boolean;
  selectedSkillId?: string;
  skillValues: Record<string, string>;
}

interface ComposerSlice extends ComposerState {
  restoringAttachments: Record<string, boolean>;
  activeComposerSessionId?: string;
  composers: Record<string, ComposerState>;
  activateComposer: (sessionId?: string, defaults?: Partial<ComposerState>, inheritCurrent?: boolean, preserveHome?: boolean) => void;
  forgetComposer: (sessionId: string) => void;
  transferComposer: (from: string, to: string) => void;
  setApparelSource: (source?: ApparelSource) => void;
  setAspectRatio: (value: AspectRatio) => void;
  setResolution: (value: ImageResolution) => void;
  setCount: (value: number) => void;
  setSelectedProvider: (value?: string) => void;
  setSelectedModelId: (value?: string) => void;
  setSelectedChatModel: (value: string) => void;
  setSkillPromptOverride: (value?: string) => void;
  setReferences: (value: UploadReference[] | ((current: UploadReference[]) => UploadReference[])) => void;
  setDraft: (value: string) => void;
  setExplicitImageToolEnabled: (enabled: boolean) => void;
  selectSkill: (skillId?: string) => void;
  setSkillValue: (key: string, value: string) => void;
}

type WorkspaceUiState = WorkspaceSlice & ComposerSlice & {
  reset: () => void;
};

const emptyComposer = (): ComposerState => ({
  apparelSource: undefined,
  draft: '', explicitImageToolEnabled: false, selectedSkillId: undefined, skillValues: {},
  aspectRatio: '1:1', resolution: '1K', count: 1, selectedChatModel: 'gpt-6.1-sol',
  selectedProvider: undefined, selectedModelId: undefined, skillPromptOverride: undefined, references: [],
});
export const snapshotComposer = (state: ComposerState): ComposerState => Object.fromEntries(
  Object.keys(emptyComposer()).map((key) => [key, state[key as keyof ComposerState]]),
) as unknown as ComposerState;

const initialState = {
  activePopover: undefined,
  configDrawerOpen: false,
  draft: '',
  explicitImageToolEnabled: false,
  selectedSkillId: undefined,
  sessionDrawerOpen: false,
  sidebarCollapsed: false,
  skillValues: {},
};

export const useWorkspaceStore = create<WorkspaceUiState>((set) => ({
  ...initialState,
  ...emptyComposer(),
  composers: {},
  restoringAttachments: {},
  reset: () => { attachmentEpoch++; clearComposer(); void clearAttachments(); set({ ...initialState, ...emptyComposer(), composers: {}, restoringAttachments: {}, activeComposerSessionId: undefined }); },
  activateComposer: (sessionId, defaults, inheritCurrent = false, preserveHome = true) => set((state) => {
    if (sessionId === state.activeComposerSessionId) return {};
    const composers = { ...state.composers };
    if (state.activeComposerSessionId) composers[state.activeComposerSessionId] = snapshotComposer(state);
    else if (inheritCurrent && sessionId) composers[sessionId] = snapshotComposer(state);
    else if (preserveHome && (state.draft.trim() || state.references.length)) composers[''] = snapshotComposer(state);
    const saved = composers[sessionId ?? ''];
    if (!sessionId) delete composers[''];
    return { ...emptyComposer(), ...defaults, ...(sessionId ? loadComposer(sessionId) : undefined), ...saved, composers,
      count: 1, activeComposerSessionId: sessionId, activePopover: undefined, configDrawerOpen: false };
  }),
  forgetComposer: (sessionId) => set((state) => {
    forgottenAttachments.add(sessionId);
    void clearAttachments(sessionId);
    clearComposer(sessionId);
    const composers = { ...state.composers };
    delete composers[sessionId];
    return { composers, ...(state.activeComposerSessionId === sessionId
      ? { ...emptyComposer(), activeComposerSessionId: undefined } : {}) };
  }),
  transferComposer: (from, to) => set(state => {
    const source = state.activeComposerSessionId === from ? snapshotComposer(state) : state.composers[from];
    if (!source) return {};
    const composers = { ...state.composers, [to]: source };
    delete composers[from];
    saveComposer(to, source);
    void saveAttachments(to, source.references, MAX_COMMERCE_REFERENCES);
    clearComposer(from);
    forgottenAttachments.add(from);
    void clearAttachments(from);
    return { composers, ...(state.activeComposerSessionId === from ? { activeComposerSessionId: to } : {}) };
  }),
  setAspectRatio: (aspectRatio) => set({ aspectRatio }),
  setResolution: (resolution) => set({ resolution }),
  setCount: (count) => set({ count }),
  setSelectedProvider: (selectedProvider) => set({ selectedProvider }),
  setSelectedModelId: (selectedModelId) => set({ selectedModelId }),
  setSelectedChatModel: (value) => set({ selectedChatModel: isActiveChatModel(value) ? value : 'gpt-6.1-sol' }),
  setSkillPromptOverride: (skillPromptOverride) => set({ skillPromptOverride }),
  setApparelSource: (apparelSource) => set({ apparelSource }),
  setReferences: (value) => set((state) => {
    const references = typeof value === 'function' ? value(state.references) : value;
    return { references, apparelSource: references.length || state.draft ? state.apparelSource : undefined };
  }),
  selectSkill: (selectedSkillId) =>
    set((state) => ({
      activePopover: selectedSkillId ? 'skill' : state.activePopover,
      selectedSkillId,
      skillValues: selectedSkillId === state.selectedSkillId ? state.skillValues : {},
    })),
  setConfigDrawerOpen: (configDrawerOpen) => set({ configDrawerOpen }),
  setActivePopover: (activePopover) => set({ activePopover }),
  setDraft: (draft) => set(state => ({ draft, apparelSource: draft || state.references.length ? state.apparelSource : undefined })),
  setExplicitImageToolEnabled: (explicitImageToolEnabled) => set({ explicitImageToolEnabled }),
  setSessionDrawerOpen: (sessionDrawerOpen) => set({ sessionDrawerOpen }),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  setSkillValue: (key, value) =>
    set((state) => ({ skillValues: { ...state.skillValues, [key]: value } })),
}));

// Composer state can survive the workspace view. A revoked URL is unusable on
// remount, but the local file is still available, including in inactive drafts.
const expiredPreviews = new WeakSet<UploadReference>();

export function releaseWorkspacePreviews(urls: Set<string>) {
  if (!urls.size) return;
  const state = useWorkspaceStore.getState();
  for (const composer of [state, ...Object.values(state.composers)]) {
    for (const reference of composer.references) {
      if (reference.file && reference.previewUrl && urls.has(reference.previewUrl)) expiredPreviews.add(reference);
    }
  }
  for (const url of urls) URL.revokeObjectURL(url);
  urls.clear();
}

export function restoreComposerPreviews() {
  const { references, setReferences } = useWorkspaceStore.getState();
  if (!references.some(ref => expiredPreviews.has(ref))) return references;
  const restored = references.map(ref => expiredPreviews.has(ref) && ref.file
    ? { ...ref, previewUrl: URL.createObjectURL(ref.file) }
    : ref);
  setReferences(restored);
  return restored;
}

useWorkspaceStore.subscribe((state, previous) => {
  if (state.activeComposerSessionId) saveComposer(state.activeComposerSessionId, snapshotComposer(state));
  const sessionId = state.activeComposerSessionId;
  if (!sessionId) return;
  if (sessionId === previous.activeComposerSessionId) {
    if (state.references !== previous.references) void saveAttachments(sessionId, state.references, MAX_COMMERCE_REFERENCES);
    return;
  }
  if (state.references.length) { void saveAttachments(sessionId, state.references, MAX_COMMERCE_REFERENCES); return; }
  if (state.composers[sessionId] || forgottenAttachments.has(sessionId)) return;
  const initialReferences = state.references;
  const epoch = attachmentEpoch;
  useWorkspaceStore.setState({ restoringAttachments: { ...state.restoringAttachments, [sessionId]: true } });
  void loadAttachments(sessionId, MAX_COMMERCE_REFERENCES).then((references) => {
    if (!references?.length) return;
    const current = useWorkspaceStore.getState();
    const active = current.activeComposerSessionId === sessionId;
    const composer = active ? current : current.composers[sessionId];
    // A delayed read must never restore attachments after removal, submission,
    // deletion, logout, or a newer edit. Session switches may finish in cache.
    if (epoch !== attachmentEpoch || forgottenAttachments.has(sessionId)
      || composer?.references !== initialReferences) {
      for (const ref of references) if (ref.previewUrl) URL.revokeObjectURL(ref.previewUrl);
      return;
    }
    useWorkspaceStore.setState(active ? { references } : {
      composers: { ...current.composers, [sessionId]: { ...composer, references } },
    });
  }).finally(() => {
    if (epoch !== attachmentEpoch) return;
    useWorkspaceStore.setState((current) => ({ restoringAttachments: { ...current.restoringAttachments, [sessionId]: false } }));
  });
});
