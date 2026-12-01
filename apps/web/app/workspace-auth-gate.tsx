'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { resetAuthRequiredNotification } from '@/gateways/http-workspace-gateway';
import { useAuthStatus } from '@/features/auth/AuthStatusProvider';
import { WorkspaceLoading } from '@/features/workspace/WorkspaceLoading';

function GateMessage({ children }: { children: ReactNode }) {
  return (
    <main aria-label="ZImage 身份验证" className="glass-page" style={{ display: 'grid', placeItems: 'center', textAlign: 'center' }}>
      <div>{children}</div>
    </main>
  );
}

export function WorkspaceAuthGate({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { status, refresh } = useAuthStatus();
  const [redirecting, setRedirecting] = useState(false);
  const redirectingRef = useRef(false);
  const redirectToHome = useCallback(() => {
    const pathname = window.location.pathname;
    if (pathname === '/' || pathname === '/home' || pathname === '/login' || pathname.startsWith('/auth')) return;
    if (redirectingRef.current) return;
    redirectingRef.current = true;
    setRedirecting(true);
    router.replace('/home');
  }, [router]);
  useEffect(() => {
    if (status === 'guest') redirectToHome();
    if (status === 'authorized') resetAuthRequiredNotification();
  }, [status, redirectToHome]);
  if (status === 'checking') return <WorkspaceLoading />;
  if (redirecting || status === 'guest') return <GateMessage>尚未登录，正在返回首页…</GateMessage>;
  if (status === 'error') return <GateMessage><p>暂时无法检查登录状态，请重试。</p><button onClick={refresh} type="button">重新检查</button></GateMessage>;
  return <>{children}</>;
}
