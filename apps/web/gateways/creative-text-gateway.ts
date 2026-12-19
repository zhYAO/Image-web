import type { CreativeTextOptimizeRequest } from '@zimage/domain';
import { getWorkspaceGateway } from './index';

export async function requestCreativeTextOptimization(value: CreativeTextOptimizeRequest, signal?: AbortSignal, owner?: string) {
  const scope = getWorkspaceGateway().createOwnerScope(() => !signal?.aborted, owner);
  try {
    return await scope.gateway.optimizeText(value, signal);
  } finally {
    scope.dispose();
  }
}
