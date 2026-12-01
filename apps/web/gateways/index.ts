import { HttpWorkspaceGateway } from './http-workspace-gateway';

let gateway: HttpWorkspaceGateway | undefined;

export function clearWorkspaceAssetCaches() {
  gateway?.clearAssetCaches();
  gateway = undefined;
}

export function getWorkspaceGateway(): HttpWorkspaceGateway {
  return gateway ??= new HttpWorkspaceGateway();
}
