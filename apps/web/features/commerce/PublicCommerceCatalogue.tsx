'use client';

import { useAuthStatus } from '@/features/auth/AuthStatusProvider';
import { catalogueRuntimeAllowed } from '@/features/workspace/catalogue-runtime';
import { CommerceCatalogue } from './CommerceCatalogue';
import { Notice, Shell } from './workbench/Shell';

export function PublicCommerceCatalogue() {
  const { status, refresh } = useAuthStatus();
  if (catalogueRuntimeAllowed(status)) return null;
  return (
    <Shell guest={status === 'checking' ? 'checking' : true} area="catalogue" title="电商工具">
      {status === 'error' && <Notice text="身份状态暂不可用" retry={refresh} />}
      <CommerceCatalogue />
    </Shell>
  );
}
