'use client';
import { useEffect, useState } from 'react';
import type { CommerceGateway, RetouchAccess } from '@zimage/domain';

export function useRetouch(owner: string, gateway: CommerceGateway) {
  const [state, set] = useState<{ owner: string; gateway: CommerceGateway; access: RetouchAccess }>();
  useEffect(() => {
    if (!gateway.retouchAccess) return;
    let live = true;
    void gateway
      .retouchAccess()
      .then((access) => {
        if (live) set({ owner, gateway, access });
      })
      .catch(() => {
        if (live) set({ owner, gateway, access: { enabled: false, submit: false } });
      });
    return () => {
      live = false;
    };
  }, [owner, gateway]);
  return state?.owner === owner && state.gateway === gateway ? state.access : undefined;
}
