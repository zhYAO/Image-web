import { afterEach, expect, it, vi } from 'vitest';
import { clearWorkspaceAssetCaches, getWorkspaceGateway } from '@/gateways';

afterEach(() => {
  clearWorkspaceAssetCaches();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each(['mock', 'http', undefined])('always reads the current wallet from the API with the legacy flag set to %s', async mode => {
  vi.stubEnv('NEXT_PUBLIC_DATA_MODE', mode);
  const wallet = { availableMinor: 321, frozenMinor: 56, spentMinor: 78 };
  const fetcher = vi.fn().mockResolvedValue(Response.json(wallet));
  vi.stubGlobal('fetch', fetcher);

  const gateway = getWorkspaceGateway();
  expect(getWorkspaceGateway()).toBe(gateway);
  expect(await gateway.getCreditWallet()).toEqual(wallet);
  expect(fetcher.mock.calls[0]?.[0]).toBe('/api/credits');
});
