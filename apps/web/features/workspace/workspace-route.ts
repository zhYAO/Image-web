import {
  commerceSceneSchema,
  COMMERCE_PLATFORMS,
  type CommerceBrief,
  type CommerceScene,
} from '@zimage/domain';

export type SetMode = 'listing' | 'compact' | 'custom';
export const retiredScenes = new Set<CommerceScene>(['xhs-poster', 'social', 'style-reference', 'model']);
export type CommerceView = 'examples' | 'plan' | 'results';
export type WorkspaceRoute =
  | { kind: 'home'; view?: 'tasks' | 'start' | 'image' | 'chat' }
  | { kind: 'catalogue' }
  | { kind: 'assets'; taskId?: string }
  | {
      kind: 'commerce';
      scene: CommerceScene;
      mode?: SetMode;
      draftId?: string;
      orderId?: string;
      platform?: CommerceBrief['platform'];
      template?: string;
    }
  | { kind: 'session'; sessionId: string; taskId?: string; batchId?: string; view?: CommerceView }
  | { kind: 'invalid' }
  | { kind: 'outside' };

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
export function workspaceRoute(pathname: string, search = ''): WorkspaceRoute {
  const query = new URLSearchParams(search);
  if (pathname === '/workspace/') pathname = '/workspace';
  if (pathname === '/assets' || pathname === '/assets/') {
    const taskId = query.get('task');
    return taskId && uuid.test(taskId)
      ? { kind: 'assets', taskId: taskId.toLowerCase() }
      : { kind: 'assets' };
  }
  if (pathname === '/create' || pathname === '/create/') {
    if (query.has('scene')) pathname = '/workspace';
    else return { kind: 'catalogue' };
  }
  if (pathname === '/workspace' && !query.has('scene')) {
    const view = query.get('view');
    return view === 'tasks' || view === 'start' || view === 'image' || view === 'chat'
      ? { kind: 'home', view }
      : { kind: 'home' };
  }
  if (
    (pathname === '/' && query.has('scene')) ||
    pathname === '/workspace' ||
    pathname.startsWith('/create/')
  ) {
    if (pathname !== '/' && pathname !== '/workspace' && !/^\/create\/[^/]+\/?$/.test(pathname))
      return { kind: 'invalid' };
    const scene = commerceSceneSchema.safeParse(
      pathname === '/' || pathname === '/workspace' ? query.get('scene') : pathname.split('/')[2],
    );
    if (!scene.success) return { kind: 'invalid' };
    if (retiredScenes.has(scene.data)) return { kind: 'catalogue' };
    const platform = query.get('platform');
    const mode = query.get('mode');
    const normalized = scene.data === 'product-main' ? 'product-set' : scene.data;
    const draftId = query.get('draft');
    const orderId = normalized === 'detail' ? query.get('order') : null;
    if (orderId !== null && (!uuid.test(orderId) || draftId)) return { kind: 'invalid' };
    return {
      kind: 'commerce',
      scene: normalized,
      ...(orderId ? { orderId } : {}),
      mode:
        scene.data === 'product-main'
          ? 'custom'
          : normalized === 'product-set' && (mode === 'compact' || mode === 'custom' || mode === 'listing')
            ? mode
            : undefined,
      draftId: draftId && /^[a-zA-Z0-9-]{1,80}$/.test(draftId) ? draftId : undefined,
      platform: COMMERCE_PLATFORMS.some((item) => item.id === platform)
        ? (platform as CommerceBrief['platform'])
        : undefined,
      template: query.get('template') ?? undefined,
    };
  }
  if (pathname.startsWith('/sessions/')) {
    if (!/^\/sessions\/[^/]+\/?$/.test(pathname)) return { kind: 'invalid' };
    const sessionId = pathname.split('/')[2];
    if (!sessionId || !/^[a-zA-Z0-9-]+$/.test(sessionId)) return { kind: 'invalid' };
    const view = query.get('view');
    return {
      kind: 'session',
      sessionId,
      taskId: query.get('task') ?? undefined,
      batchId: query.get('batch') ?? undefined,
      view: view === 'examples' || view === 'plan' || view === 'results' ? view : undefined,
    };
  }
  return { kind: 'outside' };
}

export function commerceHref(
  scene: CommerceScene,
  platform?: string,
  template?: string,
  mode?: SetMode,
  draftId?: string,
) {
  if (retiredScenes.has(scene)) return '/create';
  if (scene === 'product-main') {
    scene = 'product-set';
    mode = 'custom';
  }
  const query = new URLSearchParams();
  if (scene === 'product-set' && mode && mode !== 'listing') query.set('mode', mode);
  if (draftId) query.set('draft', draftId);
  if (platform && platform !== 'all') query.set('platform', platform);
  if (template) query.set('template', template);
  return `/create/${scene}${query.size ? `?${query}` : ''}`;
}
export function workspaceRedirect(pathname: string, search: string, hash = '') {
  const path = pathname.replace(/\/$/, '') || '/';
  const legacy = ['/', '/workspace', '/create'].includes(path) && new URLSearchParams(search).has('scene');
  if (!legacy && !/^\/create\/(?:product-main|social|style-reference|model|xhs-poster)$/.test(path)) return;
  const route = workspaceRoute(path, search);
  if (route.kind === 'catalogue') return '/create';
  if (route.kind === 'commerce' && route.orderId) return '/create/detail?order=' + route.orderId + hash;
  if (route.kind === 'commerce')
    return commerceHref(route.scene, route.platform, route.template, route.mode, route.draftId) + hash;
}

export function sessionHref(id: string, taskId?: string, view?: CommerceView) {
  const query = new URLSearchParams();
  if (taskId) query.set('task', taskId);
  if (view) query.set('view', view);
  return `/sessions/${encodeURIComponent(id)}${query.size ? `?${query}` : ''}`;
}
export const isLocalCommerceDraft = (id: string | undefined) => Boolean(id?.startsWith('commerce-draft:'));
