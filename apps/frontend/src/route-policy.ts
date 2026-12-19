import { workspaceRedirect, workspaceRoute } from '../../web/features/workspace/workspace-route';

export type PageId = 'home' | 'workspace' | 'catalogue' | 'assets' | 'account' | 'auth' | 'verify' | 'reset' | 'terms' | 'privacy';
export type PageRoute = { kind: 'page'; page: PageId; private: boolean; href: string };
export type FrontendRoute = PageRoute | { kind: 'redirect'; href: string } | { kind: 'not-found' } | { kind: 'outside' };

const publicDocuments: Partial<Record<PageId, { title: string; robots: string }>> = {
  home: { title: 'ZImage · 一句话开始创作', robots: 'index,follow' },
  catalogue: { title: '电商生图 · ZImage', robots: 'index,follow' },
  terms: { title: '服务条款（未批准草案）· ZImage', robots: 'noindex,nofollow' },
  privacy: { title: '隐私政策（未批准草案）· ZImage', robots: 'noindex,nofollow' },
};

/** A legacy scene query can turn the same pathname into a redirect. */
export function publicDocument(route: FrontendRoute) {
  return route.kind === 'page' && !route.private ? publicDocuments[route.page] : undefined;
}

/** Browser routing cannot set HTTP status. The ingress must enforce the same exclusions. */
export function resolveRoute(input: string): FrontendRoute {
  if (!input.startsWith('/') || input.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(input)) return { kind: 'not-found' };
  const url = new URL(input, 'https://frontend.invalid');
  const path = url.pathname;
  if (path === '/api' || path.startsWith('/api/') || path.startsWith('/frontend-assets/') || /\.[a-z0-9]+$/i.test(path)) return { kind: 'outside' };
  if (path.includes('//') || /%(?:2f|5c|00)/i.test(path)) return { kind: 'not-found' };
  const canonical = path.length > 1 ? path.replace(/\/$/, '') : path;
  const page = (name: PageId, restricted = false): PageRoute => ({ kind: 'page', page: name, private: restricted, href: `${path}${url.search}${url.hash}` });
  const redirect = workspaceRedirect(canonical,url.search,url.hash);
  if (redirect) return { kind:'redirect', href: redirect };
  if (canonical === '/' && url.searchParams.has('scene')) return { kind: 'not-found' };
  if (canonical === '/' || canonical === '/home') return page('home');
  if (canonical === '/chat' || canonical === '/image') return { kind: 'redirect', href: '/workspace' };
  if (canonical === '/skills' || /^\/skills\/[^/]+$/.test(canonical)) return { kind: 'redirect', href: '/create' };
  const workspace = workspaceRoute(canonical, url.search);
  if (workspace.kind === 'home' || workspace.kind === 'session' || workspace.kind === 'commerce') return page('workspace', true);
  if (workspace.kind === 'invalid') return { kind: 'not-found' };
  if (workspace.kind === 'catalogue') return page('catalogue');
  if (workspace.kind === 'assets') return page('assets',true);
  if (canonical === '/account') return page('account', true);
  if (canonical === '/login' || canonical === '/auth') return page('auth');
  if (canonical === '/auth/verify') return page('verify');
  if (canonical === '/auth/reset') return page('reset');
  if (canonical === '/terms') return page('terms');
  if (canonical === '/privacy') return page('privacy');
  return { kind: 'not-found' };
}
