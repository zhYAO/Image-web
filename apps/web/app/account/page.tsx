import '@/features/brand/identity.css';
import { WorkspaceAuthGate } from '../workspace-auth-gate';
import { AccountPanel } from '../../features/account/AccountPanel';
import { createSupabaseServerClient } from '../../lib/supabase/server';
import { readAccount } from '../../server/auth/account-service';
import { ApiRouteError } from '../../server/api-error';

export const dynamic = 'force-dynamic';

export default async function AccountPage() {
  let account: Awaited<ReturnType<typeof readAccount>>;
  try {
    account = await readAccount(await createSupabaseServerClient());
  } catch (error) {
    if (error instanceof ApiRouteError && error.status === 401) return <WorkspaceAuthGate><a href="/account">重新加载个人账户</a></WorkspaceAuthGate>;
    return <main className="glass-page"><section className="glass-card glass-form account-panel">
      <p className="glass-kicker">ZIMAGE · 账号中心</p>
      <h1>账号服务暂时不可用</h1>
      <p className="glass-muted">暂时无法读取账号信息，请稍后重新加载。</p>
      <nav><a href="/account">重新加载</a><a href="/workspace">返回工作区</a></nav>
    </section></main>;
  }
  return <AccountPanel account={account} />;
}
