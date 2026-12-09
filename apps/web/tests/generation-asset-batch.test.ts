import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/generations/asset-urls/route';
import { HttpWorkspaceGateway } from '@/gateways/http-workspace-gateway';

const mocks = vi.hoisted(() => ({client: vi.fn(), sign: vi.fn()}));
vi.mock('@/lib/supabase/server', () => ({createSupabaseServerClient: mocks.client}));
vi.mock('@/lib/supabase/admin', () => ({createSupabaseAdminClient: () => ({storage:{from:()=>({createSignedUrls:mocks.sign})}})}));
const owner = crypto.randomUUID(), valid = crypto.randomUUID(), expired = crypto.randomUUID(), absent = crypto.randomUUID();
const url = 'https://storage.invalid/signed';
beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

it('signs only available assets in active owned sessions and distinguishes expiry', async () => {
  const row = {status:'succeeded', asset_status:'active', storage_bucket:'generated', asset_expires_at:null};
  const query = {select:vi.fn().mockReturnThis(),in:vi.fn().mockReturnThis(),eq:vi.fn().mockReturnThis()};
  query.eq.mockImplementation((key:string) => key === 'generation_batches.sessions.status'
    ? Promise.resolve({data:[{...row,id:valid,storage_path:'owned/current'}, {...row,id:expired,asset_status:'expired',storage_path:'owned/expired'}]}) : query);
  mocks.client.mockReturnValue({rpc:async()=>({data:owner}),from:()=>query});
  mocks.sign.mockResolvedValue({data:[{path:'owned/current',signedUrl:url}]});
  const response = await POST(new Request('http://localhost/api/generations/asset-urls',{
    method:'POST',headers:{origin:'http://localhost'},body:JSON.stringify({ids:[absent,expired,valid]}),
  }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual([
    {generationId:absent,error:'not_found'}, {generationId:expired,error:'asset_expired'},
    {generationId:valid,url,expiresAt:expect.any(String)},
  ]);
  expect(query.eq).toHaveBeenCalledWith('generation_batches.user_id',owner);
  expect(query.eq).toHaveBeenCalledWith('generation_batches.sessions.user_id',owner);
  expect(query.eq).toHaveBeenCalledWith('generation_batches.sessions.status','active');
  expect(mocks.sign).toHaveBeenCalledExactlyOnceWith(['owned/current'],60);
});

it('combines simultaneous cache misses and reuses the returned signature', async () => {
  const fetcher = vi.fn(async () => Response.json([
    {generationId:valid,url,expiresAt:new Date(Date.now()+60_000).toISOString()},
    {generationId:expired,error:'asset_expired'},
  ]));
  const gateway = new HttpWorkspaceGateway({fetcher});
  expect(await Promise.all([gateway.getGenerationAssetUrl(valid), gateway.getGenerationAssetUrl(expired)])).toEqual([url,undefined]);
  expect(await gateway.getGenerationAssetUrl(valid)).toBe(url);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith('/api/generations/asset-urls',expect.objectContaining({method:'POST'}));
});
