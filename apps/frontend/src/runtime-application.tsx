import { WorkspaceSidebarProvider } from '../../web/features/workspace/WorkspaceSidebarBridge';
import { lazy, Suspense, useEffect } from 'react';
import { AuthStatusProvider, useAuthStatus } from './platform/auth-status';
import { WorkspaceHost } from './platform/workspace-host';
import { useNavigation } from './platform/navigation';
import { clearWorkspaceAssetCaches } from '@/gateways';
import { resetAuthRequiredNotification } from '../../web/gateways/http-workspace-gateway';
import { loadWorkspace } from './platform/load-workspace';
import { useWorkspaceStore } from '../../web/store/workspace-store';
import { clearCommerceDraft } from '../../web/features/commerce/commerce-draft-storage';
import { CreditsProvider, CreditBalance } from '../../web/features/credits/CreditsProvider';
import { WorkspaceLoading } from '../../web/features/workspace/WorkspaceLoading';
import { VerifyPanel } from '../../web/features/auth/VerifyPanel';
import { ResetPasswordPanel } from '../../web/features/auth/ResetPasswordPanel';
import { CataloguePage } from './pages/catalogue';
import { AuthPage } from './pages/auth';
import { AccountPage } from './pages/account';
import { Routes } from './routes';
import { resolveRoute } from './route-policy';
import { loginHref } from '../../web/features/auth/return-to';

const Workspace = lazy(() => loadWorkspace().then(module => ({ default: module.WorkspaceApplication })));
const resetIdentity = () => { clearWorkspaceAssetCaches(); useWorkspaceStore.getState().reset(); clearCommerceDraft(); };
function WorkspaceGate() {
  const { status, refresh } = useAuthStatus();
  const navigation = useNavigation();
  useEffect(() => {
    if (status !== 'guest') return;
    navigation.replace(loginHref(navigation.href));
  }, [status, navigation]);
  if (status === 'error') return <main className="glass-page"><p role="alert">暂时无法检查登录状态，请重试。</p><button type="button" onClick={refresh}>重新检查</button></main>;
  return <WorkspaceLoading />;
}
const pages = { auth: AuthPage, verify: VerifyPanel, reset: ResetPasswordPanel, account: AccountPage, workspace: WorkspaceGate, catalogue: CataloguePage, assets: WorkspaceGate };
function IdentityWorkspace() {
  const identity = useAuthStatus();
  const navigation = useNavigation();
  const route = resolveRoute(navigation.href);
  useEffect(() => { if (identity.status === 'authorized') resetAuthRequiredNotification(); }, [identity.status]);
  const active = route.kind === 'page' && ['workspace', 'catalogue', 'assets'].includes(route.page);
  return <WorkspaceSidebarProvider ownerKey={identity.status === 'authorized' ? identity.ownerId : undefined}><WorkspaceHost active={active} warm={route.kind === 'page' && route.page === 'account'} ownerId={identity.ownerId ?? null} status={identity.status}
    renderWorkspace={() => <Suspense fallback={<WorkspaceLoading />}><Workspace /></Suspense>}>
    <Routes pages={pages} legalCreditBalance={<CreditBalance />} />
  </WorkspaceHost></WorkspaceSidebarProvider>;
}
export function RuntimeApplication() {
  return <AuthStatusProvider onIdentityReset={resetIdentity}><CreditsProvider><IdentityWorkspace /></CreditsProvider></AuthStatusProvider>;
}
