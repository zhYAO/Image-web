"use client";

import { useCallback } from 'react';
import { useRouter } from 'next/navigation';
import type { Account } from '../../../../packages/domain/src/auth-contracts';
import { AccountPanelContent } from './AccountPanelContent';

export function AccountPanel({ account }: { account: Account }) {
  const router = useRouter();
  const refreshAccount = useCallback(() => router.refresh(), [router]);
  return <AccountPanelContent
    account={account}
    formalAuth={process.env.NEXT_PUBLIC_PHASE2_AUTH === 'true'}
    refreshAccount={refreshAccount}
    homeLink={<a href="/home">返回首页</a>}
  />;
}
