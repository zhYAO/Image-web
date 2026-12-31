import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { File as NodeFile } from 'node:buffer';
const mocks = vi.hoisted(() => ({ user: vi.fn(), admin: vi.fn(), validate: vi.fn(), intent: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: mocks.user }));
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: mocks.admin }));
vi.mock('@/server/assets/reference-upload-service', () => ({ validateReferenceUpload: mocks.validate }));
vi.mock('@/server/assets/reference-promotion-service', () => ({ referenceWriteIntent: mocks.intent, compensateReferenceWrite: vi.fn() }));
vi.mock('@/server/preview/preview-usage-guard', () => ({ createPreviewUsageGuard: () => ({}), withPreviewUsageReservation: (_g: unknown, _i: unknown, run: () => unknown) => run() }));
vi.mock('@/server/observability', () => ({ reportServerError: vi.fn() }));
import { POST } from '@/app/api/uploads/route';
import { compensateReferenceWrite } from '@/server/assets/reference-promotion-service';
import { getUploadBudgetState, MAX_UPLOAD_BODY_BYTES } from '@/server/assets/upload-request-budget';
import { getDrainState, lifecycle, MaintenanceError } from '@/server/lifecycle/request-lifecycle';

const userId = '00000000-0000-4000-8000-000000000001', sessionId = '00000000-0000-4000-8000-000000000002';
beforeEach(() => {
  vi.stubGlobal('File', NodeFile);
  mocks.user.mockReset(); mocks.admin.mockReset(); mocks.validate.mockReset(); mocks.intent.mockReset();
  const chain = { select: vi.fn(), eq: vi.fn(), or: vi.fn(), maybeSingle: async () => ({ data: { id: sessionId }, error: null }) };
  chain.select.mockReturnValue(chain); chain.eq.mockReturnValue(chain); chain.or.mockResolvedValue({ count: 0, error: null });
  mocks.user.mockResolvedValue({ auth: { getClaims: async () => ({ data: { claims: { sub: userId } }, error: null }) }, rpc: async () => ({ data: userId, error: null }), from: () => chain });
  const persisted = { id: crypto.randomUUID(), mime_type: 'image/png', original_filename: 'reference.png', size_bytes: 1, width: 1, height: 1, upload_expires_at: new Date(Date.now() + 60000).toISOString() };
  mocks.admin.mockReturnValue({ from: () => ({ insert: () => ({ select: () => ({ single: async () => ({ data: persisted, error: null }) }) }) }), storage: { from: () => ({ upload: async () => ({ error: null }) }) } });
  mocks.validate.mockResolvedValue({ extension: 'png', width: 1, height: 1 });
  mocks.intent.mockResolvedValue(undefined);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function upload(bytes = new Uint8Array([1]), origin = 'http://app.test', group?: string, session = sessionId) {
  const recovery = group === undefined ? '' : `--test\r\nContent-Disposition: form-data; name="uploadGroupId"\r\n\r\n${group}\r\n`;
  const prefix = new TextEncoder().encode(`${recovery}--test\r\nContent-Disposition: form-data; name="sessionId"\r\n\r\n${session}\r\n--test\r\nContent-Disposition: form-data; name="file"; filename="reference.png"\r\nContent-Type: image/png\r\n\r\n`);
  const suffix = new TextEncoder().encode('\r\n--test--\r\n');
  return new Request('http://app.test/api/uploads', { method: 'POST', duplex: 'half', headers: { origin, 'content-type': 'multipart/form-data; boundary=test' }, body: new ReadableStream({ start(c) { c.enqueue(prefix); c.enqueue(bytes); c.enqueue(suffix); c.close(); } }) } as RequestInit);
}

it('replays only an identical committed upload in this owner, session and draft, even at the reference limit', async () => {
  const group = crypto.randomUUID();
  const request = (bytes = 1, draft: string = group, sid = sessionId) => POST(upload(new Uint8Array([bytes]), undefined, draft, sid));
  const client = await mocks.user();
  const chain = client.from('reference_uploads');
  expect((await request()).status).toBe(201);
  expect(mocks.intent).toHaveBeenCalledTimes(2);
  const ready = { id: mocks.intent.mock.calls[0]![2], status: 'active', write_state: 'ready', upload_expires_at: new Date(Date.now() + 60_000).toISOString() };
  chain.or.mockResolvedValue({ data: [ready], count: 64, error: null });
  const replay = await request();
  expect(replay.status).toBe(201);
  expect(await replay.json()).toMatchObject({ id: ready.id, name: 'reference.png', size: 1, expiresAt: ready.upload_expires_at });
  expect((await request(2)).status).toBe(400);
  expect((await request(1, crypto.randomUUID())).status).toBe(400);
  expect((await request(1, group, crypto.randomUUID())).status).toBe(400);
  client.rpc = async () => ({ data: '00000000-0000-4000-8000-000000000003', error: null });
  expect((await request()).status).toBe(400);
  expect(mocks.admin).toHaveBeenCalledTimes(1);
  expect(mocks.intent).toHaveBeenCalledTimes(2);
});

it('never reuses pending or expired objects or starts another write under a conflicting key', async () => {
  const group = crypto.randomUUID();
  const request = () => POST(upload(undefined, undefined, group));
  const chain = (await mocks.user()).from('reference_uploads');
  expect((await request()).status).toBe(201);
  const ready = { id: mocks.intent.mock.calls[0]![2], status: 'active', write_state: 'ready', upload_expires_at: new Date(Date.now() + 60_000).toISOString() };
  for (const change of [{ write_state: 'pending' }, { status: 'expired' }, { upload_expires_at: '2020-01-01T00:00:00.000Z' }]) {
    chain.or.mockResolvedValue({ data: [{ ...ready, ...change }], count: 1, error: null });
    expect((await request()).status).toBe(503);
  }
  chain.maybeSingle = async () => ({ data: null, error: null });
  expect((await request()).status).toBe(404);
  expect((await POST(upload(undefined, undefined, 'bad-group'))).status).toBe(400);
  expect(mocks.admin).toHaveBeenCalledTimes(1);
  expect(mocks.intent).toHaveBeenCalledTimes(2);
});

it('enforces Origin and maintenance before SDK, parsing, bytes or Storage', async () => {
  expect((await POST(upload(undefined, 'http://untrusted.test'))).status).toBe(403);
  vi.spyOn(lifecycle, 'admission').mockImplementation(() => { throw new MaintenanceError(); });
  const response = await POST(upload());
  expect(response.status).toBe(503); expect(response.headers.get('retry-after')).toBe('30');
  expect(mocks.user).not.toHaveBeenCalled(); expect(mocks.admin).not.toHaveBeenCalled();
  expect(getUploadBudgetState().activeUploads).toBe(0);
});

it('rejects actual oversized input before Sharp, quota reservation or Storage', async () => {
  const response = await POST(upload(new Uint8Array(MAX_UPLOAD_BODY_BYTES)));
  expect(response.status).toBe(413);
  expect(mocks.validate).not.toHaveBeenCalled(); expect(mocks.admin).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(getUploadBudgetState().activeUploads).toBe(0));
});

it('compensates a Storage deadline and distinguishes it from a finalization error', async () => {
  const client = mocks.admin();
  const error = { originalError: Object.assign(new Error('private path'), { name: 'AbortError' }) };
  client.storage.from = () => ({ upload: async () => ({ error }) });
  vi.mocked(compensateReferenceWrite).mockImplementationOnce(async (_client, _user, _id, _path, original) => { throw original; });
  const response = await POST(upload());
  expect(response.status).toBe(503);
  const body = await response.json();
  expect(body.message).toContain('参考图上传超时');
  expect(JSON.stringify(body)).not.toContain('private path');
  expect(mocks.intent).toHaveBeenCalledTimes(1);
  expect(compensateReferenceWrite).toHaveBeenCalledTimes(1);
});

it('holds the real upload route and slot until Storage finalization completes', async () => {
  let release!: () => void, entered!: () => void;
  const finish = new Promise<void>(r => { release = r; });
  const finalizing = new Promise<void>(r => { entered = r; });
  const before = getDrainState().counters.activeMutations;
  mocks.intent.mockImplementation(async (_admin, _user, _upload, stage) => { if (stage === 'finalize') { entered(); await finish; } });
  const request = POST(upload());
  await finalizing;
  expect(getUploadBudgetState().activeUploads).toBe(1);
  expect(getDrainState().counters.activeMutations).toBe(before + 1);
  release(); const response = await request;
  expect(response.status).toBe(201);
  await vi.waitFor(() => expect(getUploadBudgetState().activeUploads).toBe(0));
  expect(getDrainState().counters.activeMutations).toBe(before);
});

it('hands off confirmed immutable bytes only to the authorized upload and drops them promptly', async () => {
  const { recentlyUploaded } = await import('@/server/assets/recent-uploads');
  let stored: Record<string, unknown> = {};
  const client = mocks.admin();
  client.from = () => ({ insert: (value: Record<string, unknown>) => {
    stored = { ...value, upload_expires_at: new Date(Date.now() + 600_000).toISOString() };
    return { select: () => ({ single: async () => ({ data: stored }) }) };
  } });
  const ready = () => ({ ...stored, status: 'active', write_state: 'ready', storage_bucket: 'uploads' }) as Parameters<typeof recentlyUploaded>[0];
  mocks.intent.mockImplementation(async () => { expect(recentlyUploaded(ready())).toBeUndefined(); });
  expect((await POST(upload(new Uint8Array([42]), undefined, crypto.randomUUID()))).status).toBe(201);
  const row = ready();
  const file = recentlyUploaded(row);
  expect(new Uint8Array(await file!.arrayBuffer())).toEqual(new Uint8Array([42]));
  for (const patch of [
    { user_id: crypto.randomUUID() }, { session_id: crypto.randomUUID() }, { status: 'expired' },
    { write_state: 'pending' }, { storage_bucket: 'generated' }, { storage_path: 'wrong' },
    { mime_type: 'image/jpeg' }, { size_bytes: 2 }, { id: crypto.randomUUID() },
    { upload_expires_at: '2000-01-01' }, { upload_expires_at: 'not-a-date' },
  ]) expect(recentlyUploaded({ ...row, ...patch })).toBeUndefined();
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 90_001);
  expect(recentlyUploaded(row)).toBeUndefined();
});
