import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { productSetPlan } from '@zimage/domain';
import { completed, draft } from './workbench-fixtures';
import { solid, rgb } from './raster-fixture';
import { POST } from '@/app/api/creative-tasks/[id]/download/route';
import { safeExportIds as ids, safeExportTask } from './commerce-safe-export-fixtures';

const boundary = vi.hoisted(() => ({ rpc: vi.fn(), verified: vi.fn(), signed: vi.fn(), direct: vi.fn(), generation: vi.fn(), upload: vi.fn(), invoke: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({ rpc: boundary.verified }) }));
vi.mock('@/server/observability', () => ({ reportServerError: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: () => ({
  rpc: boundary.rpc,
  from: () => ({ select: () => ({ in: async (_key: string, ids: string[]) => { const r = await boundary.generation(); return { ...r, data: Array.isArray(r.data) ? r.data : r.data ? [{ ...r.data, id: ids[0] }] : [] }; } }) }),
  storage: { from: () => ({ download: () => ({ asStream: boundary.direct }), createSignedUrl: boundary.signed, upload: boundary.upload }) },
  functions: { invoke: boundary.invoke },
}) }));

describe('authorized EC03 safe download (local RPC/Storage mocks, real WASM codecs)', () => {
  let task = safeExportTask();
  let source: Buffer;
  let fetcher: ReturnType<typeof vi.fn>;
  beforeEach(async () => {
    vi.clearAllMocks();
    task = safeExportTask();
    source = await solid(300, 400, '#123456');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://synthetic.invalid');
    boundary.verified.mockResolvedValue({ data: ids.user, error: null });
    boundary.rpc.mockImplementation(async (name, args) => {
      if (name !== 'commerce_dispatch' || !['get', 'export'].includes(args.p_operation)) throw new Error('unexpected_operation');
      if (args.p_user_id !== ids.user || args.p_task_id !== ids.task) throw new Error('unexpected_owner');
      return { error: null, data: args.p_operation === 'get' ? task : { id: ids.request, revision: 1, createdAt: 'now', items: args.p_input.selections } };
    });
    boundary.generation.mockResolvedValue({ error: null, data: { storage_bucket: 'generated', storage_path: 'private/original.png', asset_status: 'active', asset_expires_at: '2099-01-01' } });
    boundary.signed.mockResolvedValue({ error: null, data: { signedUrl: 'https://synthetic.invalid/storage/v1/object/sign/generated/private/original.png?token=synthetic' } });
    boundary.direct.mockImplementation(async () => ({data:new Response(Buffer.from(source)).body,error:null}));
    fetcher = vi.fn(async (url: URL) => {
      if (url.origin !== 'https://synthetic.invalid' || !url.pathname.includes('/storage/v1/object/sign/')) throw new Error('unexpected_network_or_model_call');
      return new Response(Buffer.from(source), { headers: { 'content-length': String(source.length) } });
    });
    vi.stubGlobal('fetch', fetcher);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  function request(overrides: Record<string, unknown> = {}, origin = 'http://localhost', engine = '') {
    return new Request(`http://localhost/api/creative-tasks/${ids.task}/download${engine}`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ requestId: ids.request, revision: 1, selections: [{ slotId: ids.slot, generationId: ids.generation }], mode: 'single', format: 'png', safeExport: 'ec03-white-8', ...overrides }) });
  }
  const context = () => ({ params: Promise.resolve({ id: ids.task }) });
  function useListing() {
    const { provider, model, aspectRatio, resolution } = task.slots[0]!;
    Object.assign(task, productSetPlan(task.brief, { provider, model, aspectRatio, resolution }, 3, []));
    task.slots[0]!.id = ids.slot;
    task.slotHashes[ids.slot] = 'synthetic';
    const row = { storage_bucket: 'generated', storage_path: crypto.randomUUID() + '.png',
      status: 'succeeded', asset_status: 'active', asset_expires_at: '2099-01-01' };
    boundary.generation.mockResolvedValue({ error: null, data: row });
    return row;
  }
  const preview = { safeExport: undefined, mode: 'preview' };
  function many() {
    vi.stubEnv('ZIMAGE_BACKEND', 'native');
    const form = draft();
    delete form.retouchMode;
    task = { ...completed(form), id: ids.task };
    const selections = task.selections.slice(0, 3).reverse();
    expect(selections).toHaveLength(3);
    const rows = selections.map(({generationId: id}) => ({
      storage_bucket: 'generated', storage_path: id + '.png',
      status: 'succeeded', asset_status: 'active', asset_expires_at: '2099-01-01', id,
    }));
    boundary.generation.mockResolvedValue({ error: null, data: rows });
    const read = (mode = 'zip') => POST(request({mode, safeExport: undefined, selections}),context());
    return { rows,read };
  }
  it('stages a native multi-file download in caller order and enforces expiry again on a warm read', async () => {
    const { rows,read } = many();
    const response = await read();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const files = Buffer.from(await response.arrayBuffer());
    expect(files.subarray(0,2).toString()).toBe('PK');
    expect(files.indexOf('03-image.png')).toBeGreaterThan(0);
    expect(files.indexOf('03-image.png')).toBeLessThan(files.indexOf('02-image.png'));
    expect(files.indexOf('02-image.png')).toBeLessThan(files.indexOf('01-image.png'));
    expect(boundary.direct).toHaveBeenCalledTimes(3);
    rows[2]!.asset_expires_at = '2020-01-01';
    expect((await read()).status).toBe(410);
    expect(boundary.direct).toHaveBeenCalledTimes(3);
    expect(boundary.rpc.mock.calls.map(([,args]) => args.p_operation)).toEqual(['get','export','get','export']);
    assertNoExternalWritesOrGeneration();
  });
  it('does not deliver a staged ZIP or long image after the first photo expires during a later read', async () => {
    for(const mode of ['zip','long']) {
      const { rows,read } = many();
      const clock = vi.spyOn(Date,'now');
      try {
        rows[0]!.asset_expires_at = new Date(Date.now()+30_000).toISOString();
        const data = () => ({data:new Response(Buffer.from(source)).body,error:null});
        boundary.direct.mockImplementationOnce(data).mockImplementationOnce(() => {
          clock.mockReturnValue(Date.parse(rows[0]!.asset_expires_at));
          return data();
        });
        const response = await read(mode);
        expect(response.status,mode).toBe(410);
        await response.body?.cancel();
      } finally { clock.mockRestore(); }
    }
  });
  it('declines an unaffordable native long image before loading all its panels', async () => {
    const { read } = many();
    vi.stubEnv('ZIMAGE_NATIVE_API_MIB','8');
    expect((await read('long')).status).toBe(503);
    expect(boundary.direct).not.toHaveBeenCalled();
  });
  it('rechecks ownership, selection and expiry on warm reads, recording only the ZIP as an export', async () => {
    const row = useListing();
    const initial = await POST(request(preview), context());
    expect(initial.status).toBe(200);
    expect(initial.headers.get('cache-control')).toBe('private, no-store');
    expect(initial.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await initial.arrayBuffer())).toEqual(source);
    expect(boundary.rpc.mock.calls.map(([,args]) => args.p_operation)).toEqual(['get']);
    const zip = await POST(request({ ...preview, mode: 'zip' }), context());
    expect(zip.status).toBe(200);
    expect(Buffer.from(await zip.arrayBuffer()).subarray(0, 2).toString()).toBe('PK');
    expect(boundary.rpc.mock.calls.map(([,args]) => args.p_operation)).toEqual(['get','get','export']);
    expect(boundary.generation).toHaveBeenCalledTimes(2);
    row.asset_expires_at = '2000-01-01';
    expect((await POST(request(preview), context())).status).toBe(410);
    row.asset_expires_at = '2099-01-01';
    row.status = 'failed';
    expect((await POST(request(preview), context())).status).toBe(410);
    task.archived = true;
    expect((await POST(request(preview), context())).status).toBe(409);
    boundary.verified.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'unauthorized' } });
    expect((await POST(request(preview), context())).status).toBe(401);
    expect(boundary.direct).toHaveBeenCalledTimes(1);
    assertNoExternalWritesOrGeneration();
  });
  it('rejects invalid previews before reading any asset', async () => {
    expect((await POST(request(preview), context())).status).toBe(409);
    useListing();
    for (const change of [{ format: 'jpg' }, { focus: { x: 0, y: 0 } }, { safeExport: 'ec03-white-8' },
      { selections: [...task.selections, ...task.selections] }]) {
      expect((await POST(request({ ...preview, ...change }), context())).status).toBe(400);
    }
    for (const change of [{ revision: 2 }, { selections: [{ slotId: ids.slot, generationId: ids.user }] }]) {
      expect((await POST(request({ ...preview, ...change }), context())).status).toBe(409);
    }
    task.slotHashes[ids.slot] = 'changed';
    expect((await POST(request(preview), context())).status).toBe(409);
    expect(boundary.direct).not.toHaveBeenCalled();
    expect(boundary.generation).not.toHaveBeenCalled();
    expect(boundary.rpc.mock.calls.every(([,args]) => args.p_operation === 'get')).toBe(true);
  });
  it('keeps the original slot number after a partial delivery and renders the approved proof without a new export', async () => {
    useListing();
    task.slots[0]!.id = crypto.randomUUID();
    task.slots[2]!.id = ids.slot;
    const zip = await POST(request({ ...preview, mode:'zip' }), context());
    expect(zip.status).toBe(200);
    expect(Buffer.from(await zip.arrayBuffer()).includes(Buffer.from('03-image.png'))).toBe(true);
    const spec = { ...preview, mode:'proof', frames:{ [ids.slot]: { fit:'contain' } } };
    const proof = await POST(request(spec), context());
    expect(proof.status).toBe(200);
    expect(boundary.rpc.mock.calls.map(([,args]) => args.p_operation)).toEqual(['get','export','get']);
    const single = await POST(request({ ...spec, mode:'single' }), context());
    expect(await proof.arrayBuffer()).toEqual(await single.arrayBuffer());
    expect((await POST(request({ ...spec, frames: { [ids.user]: { fit:'contain' } } }),context())).status).toBe(400);
    expect((await POST(request({ ...spec, revision: 3 }),context())).status).toBe(409);
    assertNoExternalWritesOrGeneration();
  });

  it.each(['png', 'jpg'])('preserves the approved source ratio on a %s proof, single and ZIP, without recording a proof', async (format) => {
    const d = draft('apparel-catalog');
    d.apparel.selected = ['hero'];
    task = { ...completed(d), id: ids.task };
    source = await solid(200, 300, '#254463', [[0, 0, 20, 20, '#ff0000'], [180, 280, 20, 20, '#ffeeaa']]);
    const slot = task.slots[0]!;
    slot.aspectRatio = '3:4';
    boundary.generation.mockResolvedValue({ error: null, data: {
      storage_bucket: 'generated', storage_path: crypto.randomUUID() + '.png',
      status: 'succeeded', asset_status: 'active', asset_expires_at: '2099-01-01',
    } });
    const read = (mode: string, fit = 'original') => POST(request({ mode, format, safeExport: undefined, selections: task.selections, frames: { [slot.id]: { fit } } }), context());
    const proof = await read('proof');
    expect(proof.status).toBe(200);
    expect(boundary.rpc.mock.calls.every(([, args]) => args.p_operation === 'get')).toBe(true);
    const bytes = Buffer.from(await proof.arrayBuffer());
    expect((await rgb(bytes)).info).toMatchObject({ width: 200, height: 300 });
    const single = await read('single');
    expect(Buffer.from(await single.arrayBuffer())).toEqual(bytes);
    const zip = await read('zip');
    expect(Buffer.from(await zip.arrayBuffer()).includes(bytes)).toBe(true);
    const fitted = await read('proof', 'contain');
    expect((await rgb(new Uint8Array(await fitted.arrayBuffer()))).info).toMatchObject({ width: 198, height: 264 });
    expect((await read('long')).status).toBe(400);
    expect((await read('long', 'contain')).status).toBe(200);
  });
  it('denies original framing before recording an export on incompatible modules or required layouts', async () => {
    const d = draft('apparel-catalog');
    d.apparel.selected = ['hero'];
    for (const change of [{ targetWidth: 100 }, { targetHeight: 100 }, { outputSpec: 'desktop' }, { textMode: 'exact', exactText: '印花保护' }, { }]) {
      task = { ...completed(d), id: ids.task };
      Object.assign(task.slots[0]!, change);
      if (!Object.keys(change).length) task.apparel = undefined;
      const response = await POST(request({ safeExport: undefined, selections: task.selections, frames: { [task.slots[0]!.id]: { fit: 'original' } } }), context());
      expect(response.status).toBe(400);
    }
    expect(boundary.rpc.mock.calls.every(([, args]) => args.p_operation === 'get')).toBe(true);
    expect(boundary.generation).not.toHaveBeenCalled();
  });
  it('shares the verified apparel photo across proof, ZIP, long and single while authorizing each export', async () => {
    const d = draft('apparel-catalog');
    d.apparel.selected = ['hero'];
    task = { ...completed(d), id: ids.task };
    const row = {
      storage_bucket: 'generated', storage_path: crypto.randomUUID() + '.png',
      status: 'succeeded', asset_status: 'active', asset_expires_at: '2099-01-01',
    };
    boundary.generation.mockResolvedValue({ error: null, data: row });
    const read = (mode: string) => POST(request({ mode, safeExport: undefined, selections: task.selections }), context());
    const proof = await read('proof');
    expect(proof.status).toBe(200);
    expect(proof.headers.get('x-zimage-delivery-task')).toBe(task.id);
    expect(proof.headers.get('x-zimage-delivery-revision')).toBe(String(task.revision));
    expect(proof.headers.get('x-zimage-delivery-source')).toBe(
      `${task.selections[0]!.slotId}:${task.selections[0]!.generationId}`,
    );
    const bytes = Buffer.from(await proof.arrayBuffer());
    for (const mode of ['zip', 'long', 'single']) {
      const next = await read(mode);
      expect(next.status).toBe(200);
      expect(next.headers.get('x-zimage-delivery-task')).toBe(task.id);
      expect(next.headers.get('x-zimage-delivery-revision')).toBe(String(task.revision));
      expect(next.headers.get('x-zimage-delivery-source')).toBe(
        `${task.selections[0]!.slotId}:${task.selections[0]!.generationId}`,
      );
      const payload = Buffer.from(await next.arrayBuffer());
      if (mode === 'single') expect(payload).toEqual(bytes);
    }
    expect(boundary.generation).toHaveBeenCalledTimes(4);
    expect(boundary.verified).toHaveBeenCalledTimes(4);
    expect(boundary.rpc.mock.calls.map(([, args]) => args.p_operation))
      .toEqual(['get', 'get', 'export', 'get', 'export', 'get', 'export']);
    expect(boundary.direct).toHaveBeenCalledTimes(1);

    for (const invalid of [{ asset_expires_at: '2001-01-01' }, { asset_status: 'deleted' }, { status: 'failed' }]) {
      boundary.generation.mockResolvedValueOnce({ error: null, data: { ...row, ...invalid } });
      expect((await read('single')).status).toBe(410);
    }
    boundary.verified.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'unauthorized' } });
    expect((await read('zip')).status).toBe(401);
    expect(boundary.direct).toHaveBeenCalledTimes(1);
    row.storage_path = crypto.randomUUID() + '.png';
    expect((await read('single')).status).toBe(200);
    expect(boundary.direct).toHaveBeenCalledTimes(2);
    expect(boundary.invoke).not.toHaveBeenCalled();
  });
  it('keeps authorized older apparel exports separate from current proofs and ignores expired cache entries', async () => {
    const d = draft('apparel-catalog');
    d.apparel.selected = ['hero'];
    task = { ...completed(d), id: ids.task };
    task.apparel!.presentation!.version = 15;
    const old = task.selections.map(({ slotId, generationId }) => ({ slotId, generationId }));
    const row = {
      storage_bucket: 'generated', storage_path: crypto.randomUUID() + '.png',
      status: 'succeeded', asset_status: 'active', asset_expires_at: '2099-01-01',
    };
    boundary.generation.mockResolvedValue({ error: null, data: row });
    const read = (mode: string, revision = 1) =>
      POST(request({ mode, safeExport: undefined, selections: old, revision }), context());
    expect((await read('proof')).status).toBe(200);
    expect((await read('single', 2)).status).toBe(409);
    task.selections[0]!.generationId = crypto.randomUUID();
    expect((await read('proof')).status).toBe(409);
    task.archived = true;
    expect((await read('single')).status).toBe(200);
    expect(boundary.direct).toHaveBeenCalledTimes(2);
    expect(boundary.rpc.mock.calls.filter(([, args]) => args.p_operation === 'export')).toHaveLength(1);
    row.asset_expires_at = '2020-01-01';
    expect((await read('single')).status).toBe(410);
    expect(boundary.direct).toHaveBeenCalledTimes(2);
  });
  it('evicts a garment image that expired during a slow storage read', async () => {
    const d = draft('apparel-catalog');
    d.apparel.selected = ['hero'];
    task = { ...completed(d), id: ids.task };
    const row = { storage_bucket: 'generated', storage_path: crypto.randomUUID() + '.png',
      status: 'succeeded', asset_status: 'active', asset_expires_at: new Date(Date.now() + 5_000).toISOString() };
    const clock = vi.spyOn(Date, 'now');
    try {
      boundary.generation.mockResolvedValue({ error: null, data: row });
      boundary.direct.mockImplementationOnce(async () => {
        clock.mockReturnValue(Date.parse(row.asset_expires_at));
        return { data: new Response(Buffer.from(source)).body, error: null };
      });
      const proof = () => POST(request({ mode: 'proof', safeExport: undefined, selections: task.selections }), context());
      expect((await proof()).status).toBe(410);
      row.asset_expires_at = '2099-01-01';
      expect((await proof()).status).toBe(200);
      expect(boundary.direct).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });
  it('protects white margins only on new marked apparel macros in proofs, single and long exports', async () => {
    const d = draft('apparel-catalog', 2);
    d.apparel.selected = ['fabric'];
    d.description = '蕾丝袖口';
    boundary.generation.mockResolvedValue({ error: null, data: {
      storage_bucket: 'generated', storage_path: crypto.randomUUID() + '.png',
      status: 'succeeded', asset_status: 'active', asset_expires_at: '2099-01-01',
    } });
    d.settings = { ...d.settings, aspectRatio: '3:4' };
    d.photos[0]!.garmentView = 'front';
    d.photos[1]!.garmentView = 'detail';
    d.photos[1]!.extract = { id: d.photos[0]!.id!, box: { x: 0.2, y: 0.3, w: 0.3, h: 0.4 } };
    source = await solid(240, 360, '#ffffff', [[238, 178, 2, 3, '#000000']]);
    const render = async (mode: string) => {
      const result = await POST(request({
        safeExport: undefined, mode, selections: task.selections,
        frames: { [task.slots[0]!.id]: { fit: 'contain' } },
      }), context());
      expect(result.status).toBe(200);
      const { data, info } = await rgb(new Uint8Array(await result.arrayBuffer()));
      expect([info.width, info.height]).toEqual([240, 320]);
      const column = (x: number) => Math.min(...Array.from({ length: info.height }, (_, y) => data[(y * info.width + x) * 3]!));
      expect(column(225)).toBeLessThan(100);
      return column(226);
    };
    task = { ...completed(d), id: ids.task };
    expect(await render('proof')).toBeLessThan(255);
    d.apparel.fabricFocus = d.photos[1]!.extract;
    const crop = d.photos.pop()!;
    task = { ...completed(d), id: ids.task };
    expect(await render('proof')).toBe(255);
    d.photos.push(crop);
    task = { ...completed(d), id: ids.task };
    for (const mode of ['proof', 'single', 'long']) expect(await render(mode)).toBe(255);
    task.apparel!.presentation!.version = 15;
    task.slots[0]!.referenceIds = [...task.brief.productReferenceIds];
    expect(await render('single')).toBeLessThan(255);
  });
  it('restricts detail fitting to unlocked new fabric shots before fetching assets or recording exports', async () => {
    const check = (mode: string) =>
      POST(
        request({
          safeExport: undefined,
          mode,
          frames: { [task.slots[0]!.id]: { fit: 'detail' } },
          selections: task.selections.map(({ slotId, generationId }) => ({ slotId, generationId })),
        }),
        context(),
      );
    useListing();
    expect((await check('proof')).status).toBe(400);
    const d = draft('apparel-catalog');
    d.description = '';
    d.apparel.productName = '针织开衫';
    d.settings = { ...d.settings, aspectRatio: '3:4' };
    d.apparel.selected = ['hero'];
    task = { ...completed(d), id: ids.task };
    expect((await check('single')).status).toBe(400);
    d.apparel.selected = ['fabric'];
    task = { ...completed(d), id: ids.task };
    task.apparel!.presentation!.version = 7;
    expect((await check('zip')).status).toBe(400);
    d.description = '保持原图角度';
    task = { ...completed(d), id: ids.task };
    expect((await check('proof')).status).toBe(400);
    expect(boundary.generation).not.toHaveBeenCalled();
    expect(boundary.rpc.mock.calls.every(([, args]) => args.p_operation === 'get')).toBe(true);
    d.description = '';
    task = { ...completed(d), id: ids.task };
    source = await solid(240, 360, '#123456', [[0, 0, 240, 18, '#00ff00']]);
    const proof = await check('proof');
    expect(proof.status).toBe(200);
    const single = await check('single');
    expect(single.status).toBe(200);
    const rendered = await proof.arrayBuffer();
    expect(rendered).toEqual(await single.arrayBuffer());
    delete task.editor;
    const implicit = { safeExport: undefined, selections: task.selections };
    const implicitProof = await POST(request({ ...implicit, mode: 'proof' }), context());
    const implicitExport = await POST(request({ ...implicit, mode: 'single' }), context());
    expect(await implicitProof.arrayBuffer()).toEqual(rendered);
    expect(await implicitExport.arrayBuffer()).toEqual(rendered);
    // A belt tip within the 6% edge must survive every default export of a marked shot.
    d.apparel.fabricFocus = { id:d.photos[0]!.id!,box:{x:0.3,y:0.36,w:0.3,h:0.42} };
    task = { ...completed(d), id: ids.task };
    delete task.editor;
    const marked = { safeExport:undefined, selections:task.selections };
    const full = await POST(request({ ...marked, mode:'proof',frames:{[task.slots[0]!.id]:{fit:'contain'}} }),context());
    const expected = await full.arrayBuffer();
    expect(full.status).toBe(200);
    expect(Buffer.compare(Buffer.from(expected), Buffer.from(rendered))).not.toBe(0);
    const topPixel = async (bytes: ArrayBuffer) => {
      const { data, info } = await rgb(new Uint8Array(bytes));
      const start = 3 * Math.floor(info.width / 2);
      return Array.from(data.subarray(start, start + 3));
    };
    expect(await topPixel(expected)).toEqual([0,255,0]);
    expect(await topPixel(rendered)).toEqual([18,52,86]);
    for (const mode of ['proof','single']) {
      const response = await POST(request({...marked,mode}),context());
      expect(response.status).toBe(200);
      expect(Buffer.compare(Buffer.from(await response.arrayBuffer()), Buffer.from(expected))).toBe(0);
    }
    const optIn = await check('proof');
    expect(optIn.status).toBe(200);
    expect(await optIn.arrayBuffer()).toEqual(rendered);
    task.apparel!.presentation!.version = 12;
    const prior = await POST(request({ ...marked,mode:'proof' }),context());
    expect(await prior.arrayBuffer()).toEqual(rendered);
    assertNoExternalWritesOrGeneration();
  });

  it('reuses only a current verified product proof for single, ZIP and long exports without skipping any authorization', async () => {
    const row = { storage_bucket: 'generated', storage_path: crypto.randomUUID() + '.png',
      status: 'succeeded', asset_status: 'active', asset_expires_at: '2099-01-01' };
    boundary.generation.mockResolvedValue({ error: null, data: row });
    task.scene = 'product-main';
    task.slotHashes[ids.slot] = 'synthetic';
    const read = (mode: string) => POST(request({ ...preview, mode }), context());
    const original = await read('proof');
    expect(original.status).toBe(200);
    const one = await read('single');
    expect(one.status).toBe(200);
    expect(Buffer.from(await one.arrayBuffer())).toEqual(Buffer.from(await original.arrayBuffer()));
    for (const mode of ['zip', 'long']) expect((await read(mode)).status).toBe(200);
    expect(boundary.generation).toHaveBeenCalledTimes(4);
    expect(boundary.rpc.mock.calls.map(([, args]) => args.p_operation)).toEqual([
      'get', 'get', 'export', 'get', 'export', 'get', 'export',
    ]);
    expect(boundary.direct).toHaveBeenCalledTimes(1);
    // The export RPC can authorize an older snapshot. Do not use a prior warm entry.
    task.selections = [];
    expect((await read('single')).status).toBe(200);
    expect(boundary.direct).toHaveBeenCalledTimes(2);
    row.asset_expires_at = '2020-01-01';
    expect((await read('zip')).status).toBe(410);
    expect(boundary.direct).toHaveBeenCalledTimes(2);
    assertNoExternalWritesOrGeneration();
  });

  it('rechecks access for every focus change while reading the selected raw object only once', async () => {
    const row = { storage_bucket: 'generated', storage_path: crypto.randomUUID() + '.png',
      status: 'succeeded', asset_status: 'active', asset_expires_at: '2099-01-01' };
    boundary.generation.mockResolvedValue({ error: null, data: row });
    task.slotHashes[ids.slot] = 'synthetic';
    const proof = { ...preview, mode: 'proof' };
    const full = await POST(request(proof), context());
    expect(full.status).toBe(200);
    const crop = await POST(request({ ...proof, format: 'jpg', frames: { [ids.slot]: { fit: 'cover', x: 0, y: 1 } } }), context());
    expect(crop.status).toBe(200);
    expect(crop.headers.get('content-type')).toBe('image/jpeg');
    expect(crop.headers.get('cache-control')).toBe('private, no-store');
    expect(boundary.direct).toHaveBeenCalledTimes(1);
    expect(boundary.generation).toHaveBeenCalledTimes(2);
    row.asset_status = 'deleted';
    expect((await POST(request(proof), context())).status).toBe(410);
    row.asset_status = 'active';
    row.asset_expires_at = '2001-01-01';
    expect((await POST(request(proof), context())).status).toBe(410);
    row.asset_expires_at = '2099-01-01';
    row.status = 'failed';
    expect((await POST(request(proof), context())).status).toBe(410);
    row.status = 'succeeded';
    boundary.verified.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'unauthorized' } });
    expect((await POST(request(proof), context())).status).toBe(401);
    expect(boundary.direct).toHaveBeenCalledTimes(1);
    expect(boundary.rpc.mock.calls.every(([, args]) => args.p_operation === 'get')).toBe(true);
    assertNoExternalWritesOrGeneration();
  });

  it('does not pin a corrupt storage response when the user explicitly reloads the same proof', async () => {
    const row = useListing();
    const spec = { ...preview, mode: 'proof' };
    boundary.direct.mockResolvedValueOnce({ data: new Response(new Uint8Array([1, 2, 3])).body, error: null });
    expect((await POST(request(spec), context())).ok).toBe(false);
    expect(boundary.direct).toHaveBeenCalledTimes(1);
    expect((await POST(request(spec), context())).status).toBe(200);
    expect((await POST(request(spec), context())).status).toBe(200);
    expect(boundary.direct).toHaveBeenCalledTimes(2);
    row.storage_path = crypto.randomUUID() + '.png';
    expect((await POST(request(spec), context())).status).toBe(200);
    expect(boundary.direct).toHaveBeenCalledTimes(3);
    assertNoExternalWritesOrGeneration();
  });

  function assertNoExternalWritesOrGeneration() {
    expect(boundary.upload).not.toHaveBeenCalled();
    expect(boundary.invoke).not.toHaveBeenCalled();
    expect(boundary.rpc.mock.calls.every(([name, args]) => name === 'commerce_dispatch' && ['get', 'export'].includes(args.p_operation) && args.p_compiled.length === 0)).toBe(true);
  }

  it('returns a safe PNG using the authorized current selection and exactly one source read', async () => {
    const response = await POST(request(), context());
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('content-disposition')).toContain('safe');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const { data, info } = await rgb(new Uint8Array(await response.arrayBuffer()));
    expect([info.width, info.height]).toEqual([300, 400]);
    expect([...data.subarray(0, 3)]).toEqual([255, 255, 255]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(boundary.signed).toHaveBeenCalledTimes(1);
    expect(boundary.rpc.mock.calls.map(([, args]) => args.p_operation)).toEqual(['get', 'export']);
    assertNoExternalWritesOrGeneration();
  });

  it.each([{ mode: 'zip' }, { mode: 'long' }, { format: 'jpg' }, { safeExport: 'unknown' }, { selections: [{ slotId: ids.slot, generationId: ids.generation }, { slotId: ids.slot, generationId: ids.generation }] }])('rejects unsupported request %j before export or source access', async overrides => {
    expect((await POST(request(overrides), context())).status).toBe(400);
    expect(boundary.rpc.mock.calls.filter(([, args]) => args.p_operation === 'export')).toHaveLength(0);
    expect(fetcher).not.toHaveBeenCalled();
    assertNoExternalWritesOrGeneration();
  });

  it.each(['soft-studio', 'detail-hero', 'xhs-fresh'])('rejects other template %s before source access', async templateId => {
    task.templateId = templateId;
    expect((await POST(request(), context())).status).toBe(400);
    expect(boundary.rpc).toHaveBeenCalledTimes(1);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([{ outputSpec: 'standard' as const }, { outputSpec: 'desktop' as const }, { outputSpec: 'mobile' as const }, { targetWidth: 970 }, { targetHeight: 600 }])('rejects A+ metadata %j without crop fallback', async metadata => {
    Object.assign(task.slots[0]!, metadata);
    expect((await POST(request(), context())).status).toBe(400);
    expect(boundary.signed).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects a generation that is not the current selection before export', async () => {
    expect((await POST(request({ selections: [{ slotId: ids.slot, generationId: ids.request }] }), context())).status).toBe(409);
    expect(boundary.rpc).toHaveBeenCalledTimes(1);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects absent or failed current candidates', async () => {
    task.runs = [];
    expect((await POST(request(), context())).status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects stale revision before writing an export manifest', async () => {
    task.revision = 2;
    expect((await POST(request(), context())).status).toBe(409);
    expect(boundary.rpc).toHaveBeenCalledTimes(1);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('keeps the explicitly requested snapshot when a later selection changes during export', async () => {
    const originalRpc = boundary.rpc.getMockImplementation()!;
    boundary.rpc.mockImplementation(async (name, args) => {
      // A later selection does not change the A bound to this download request.
      if (args.p_operation === 'export') task.selections[0]!.generationId = ids.request;
      return originalRpc(name, args);
    });
    expect((await POST(request(), context())).status).toBe(200);
    const exportCall = boundary.rpc.mock.calls.find(([, args]) => args.p_operation === 'export')!;
    expect(exportCall[1].p_input.selections[0].generationId).toBe(ids.generation);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('keeps archived tasks downloadable', async () => {
    task.archived = true;
    expect((await POST(request(), context())).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('preserves origin, login, ownership, session and revision guards before source reads', async () => {
    expect((await POST(request({}, 'https://foreign.invalid'), context())).status).toBe(403);
    boundary.verified.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'unauthorized' } });
    expect((await POST(request(), context())).status).toBe(401);
    boundary.verified.mockResolvedValue({ data: ids.user, error: null });
    for (const message of ['task_not_found', 'session_deleting', 'revision_conflict']) {
      boundary.rpc.mockResolvedValueOnce({ data: null, error: { message } });
      expect((await POST(request(), context())).status).toBe(message === 'revision_conflict' ? 409 : 404);
    }
    expect(fetcher).not.toHaveBeenCalled();
    assertNoExternalWritesOrGeneration();
  });

  it.each([{ asset_status: 'deleted' }, { asset_expires_at: '2000-01-01' }, { storage_bucket: 'references' }])('preserves invalid/expired asset rejection %j', async data => {
    boundary.generation.mockResolvedValue({ error: null, data: { storage_bucket: 'generated', storage_path: 'private/original.png', asset_status: 'active', asset_expires_at: '2099-01-01', ...data } });
    expect((await POST(request(), context())).status).not.toBe(200);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('fails on corrupt and oversized bytes without returning the original or retrying', async () => {
    source = Buffer.from([1, 2, 3]);
    const response = await POST(request(), context());
    expect(response.status).toBe(400);
    expect(response.headers.get('content-type')).toContain('json');
    expect((await response.json()).retryable).toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
    source = Buffer.alloc(20 * 1024 * 1024 + 1);
    expect((await POST(request(), context())).status).not.toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(2);
    assertNoExternalWritesOrGeneration();
  });
  it('does not fetch a signed URL outside the authorized Storage origin', async () => {
    boundary.signed.mockResolvedValue({ error: null, data: { signedUrl: 'https://foreign.invalid/storage/v1/object/sign/generated/private/original.png' } });
    expect((await POST(request(), context())).status).not.toBe(200);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('does not retry a failed source fetch', async () => {
    fetcher.mockRejectedValue(new Error('synthetic timeout'));
    expect((await POST(request(), context())).status).not.toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
    assertNoExternalWritesOrGeneration();
  });
  it.each([undefined, '1'])('cancels oversized source streaming with Content-Length=%s before EOF', async contentLength => {
    let emitted = 0;
    const cancelled = vi.fn();
    fetcher.mockImplementation(async () => new Response(new ReadableStream({
      pull(controller) {
        if (emitted === 25) { controller.close(); return; }
        emitted++;
        controller.enqueue(new Uint8Array(1024 * 1024));
      },
      cancel: cancelled,
    }), { headers: contentLength === undefined ? {} : { 'content-length': contentLength } }));
    const response = await POST(request(), context());
    expect(response.status).toBe(400);
    expect((await response.json()).retryable).toBe(false);
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(emitted).toBeLessThan(25);
    expect(fetcher).toHaveBeenCalledTimes(1);
    assertNoExternalWritesOrGeneration();
  });

  it('leaves ordinary PNG/JPG, ZIP and long-image exports available with no safe strategy', async () => {
    for (const overrides of [{ mode: 'single', format: 'png' }, { mode: 'single', format: 'jpg' }, { mode: 'zip', format: 'png' }, { mode: 'long', format: 'png' }]) {
      expect((await POST(request({ ...overrides, safeExport: undefined }), context())).status).toBe(200);
    }
    expect(boundary.direct).toHaveBeenCalledTimes(4);
    expect(fetcher).not.toHaveBeenCalled();
    assertNoExternalWritesOrGeneration();
  });
});
