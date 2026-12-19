import { lazy, Suspense, useState } from 'react';
import { useNavigation } from './platform/navigation';
import { useRuntime } from './platform/runtime-provider';
import { prefetchWorkspace } from './platform/load-workspace';
import { publicDocument, resolveRoute } from './route-policy';
import { Routes } from './routes';
import { RuntimeBoundary } from './platform/runtime-boundary';

const Runtime = lazy(() => import('./runtime-application').then(module => ({ default: module.RuntimeApplication })));
export { prefetchWorkspace };
/** Once entered, keep providers and one owner-bound workspace through home visits. */
export function Application() {
  const navigation = useNavigation();
  const runtime = useRuntime();
  const route = resolveRoute(navigation.href);
  const needsRuntime = route.kind === 'page' && route.page !== 'home';
  const [entered, setEntered] = useState(false);
  if (needsRuntime && runtime.status === 'ready' && !entered) setEntered(true);
  if (!entered) return <Routes />;
  // Keep public links usable while the authenticated workspace bundle arrives.
  const fallback = publicDocument(route) ? <Routes /> : <p role="status">正在打开创作空间…</p>;
  return <RuntimeBoundary><Suspense fallback={fallback}><Runtime /></Suspense></RuntimeBoundary>;
}
