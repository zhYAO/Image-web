'use client';

import dynamic from 'next/dynamic';
import { loadWorkspace } from '@/features/workspace/load-workspace';

import { WorkspaceAuthGate } from './workspace-auth-gate';
import { WorkspaceLoading } from '@/features/workspace/WorkspaceLoading';

const WorkspaceApplication = dynamic(
  () => loadWorkspace().then((module) => module.WorkspaceApplication),
  {
    loading: () => <WorkspaceLoading />,
    ssr: false,
  },
);

export function ClientWorkspace() {
  return (
    <WorkspaceAuthGate>
      <WorkspaceApplication />
    </WorkspaceAuthGate>
  );
}
