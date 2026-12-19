import { loginHref } from '../../../web/features/auth/return-to';
import { useEffect } from 'react';
import { AccountPanelContent } from '@/features/account/AccountPanelContent';
import { useAuthStatus } from '../platform/auth-status';
import Link from '../platform/link';
import { useNavigation } from '../platform/navigation';
import { AccountData, useAccountData } from './account-data';

function AccountContent() {
  const data = useAccountData();
  if (data.status === 'ready') {
    return <AccountPanelContent
      key={data.account.id}
      account={data.account}
      refreshAccount={data.refresh}
      homeLink={<Link href="/home">返回首页</Link>}
    />;
  }
  return <main className="glass-page"><section className="glass-card glass-form">
    {data.status === 'error' ? <><p role="alert">账号服务暂时不可用，请稍后重试。</p><button type="button" onClick={data.refresh}>重新读取账号</button></> : <p role="status">正在读取账号…</p>}
  </section></main>;
}
export function AccountPage() {
  const { status, ownerId, refresh } = useAuthStatus();
  const navigation = useNavigation();
  useEffect(() => { if (status === 'guest') navigation.replace(loginHref(navigation.href)); }, [status, navigation]);
  if (status !== 'authorized' || !ownerId) return <main className="glass-page"><p role="status">{status === 'error' ? '暂时无法检查登录状态，请重试。' : '正在确认账号…'}</p>{status === 'error' && <button type="button" onClick={refresh}>重新检查</button>}</main>;
  return <AccountData ownerId={ownerId}><AccountContent /></AccountData>;
}
