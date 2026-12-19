import { renderToString } from 'react-dom/server';
import { NavigationProvider } from './platform/navigation';
import { HomePage } from './pages/home';
import { LegalPage } from './pages/legal';
import { CataloguePage } from './pages/catalogue';
import { Suspense } from 'react';
import { publicDocument, resolveRoute } from './route-policy';

export const publicPrerenderPaths = ['/', '/home', '/terms', '/privacy', '/create'] as const;

/** Build-only entry. Never imported by main.tsx or the browser route graph. */
export function renderPublicPage(path: string) {
  const metadata = publicDocument(resolveRoute(path));
  if (!metadata || !(publicPrerenderPaths as readonly string[]).includes(path)) throw new Error('Not an approved public prerender route');
  const home = path === '/' || path === '/home';
  const catalogue = path === '/create';
  return {
    status: 200,
    ...metadata,
    description: '聊天与 AI 生图一体化创作工作区',
    html: renderToString(<NavigationProvider initialHref={path}>{home ? <HomePage /> : catalogue ? <Suspense fallback={<p role="status">正在打开电商创作…</p>}><CataloguePage /></Suspense> : <LegalPage kind={path === '/terms' ? 'terms' : 'privacy'} />}</NavigationProvider>),
  };
}
