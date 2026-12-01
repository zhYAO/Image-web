import type { CreativeTextOptimizeRequest } from '@zimage/domain';
import { getWorkspaceGateway } from './index';

export async function requestCreativeTextOptimization(value: CreativeTextOptimizeRequest, signal?: AbortSignal) {
  const scope = getWorkspaceGateway().createOwnerScope(() => !signal?.aborted);
  try {
    return await scope.gateway.optimizeText(value, signal);
  } finally {
    scope.dispose();
  }
}
