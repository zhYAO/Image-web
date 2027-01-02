import { buildCommerceSlots, WorkspaceError } from "@zimage/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpWorkspaceGateway } from "@/gateways/http-workspace-gateway";
import { HttpCommerceGateway } from "@/gateways/http-commerce-gateway";
import { validateReferenceUpload } from '@/server/assets/reference-upload-service';
import { readReferenceBytes, referencePng, stubReferenceBitmap } from './reference-file-fixtures';
beforeEach(() => stubReferenceBitmap());
afterEach(() => vi.unstubAllGlobals());
it('invokes a standalone preview with the browser fetch receiver', async () => {
  const gateway = new HttpCommerceGateway(async () => { throw new Error('unexpected API request'); });
  vi.stubGlobal('fetch', function (this: unknown) {
    expect(this).toBe(globalThis);
    return Promise.resolve(new Response('ok', { headers: { 'content-type': 'image/png' } }));
  });
  await expect(gateway.previewForDelivery(crypto.randomUUID(), 1, crypto.randomUUID(), crypto.randomUUID())).resolves.toMatchObject({ size: 2 });
});
const settings = {
  provider: "openai",
  model: "gpt-image-2.6-flare",
  aspectRatio: "1:1" as const,
  resolution: "1K" as const,
};
it('uses authenticated single PNG previews and rejects non-image bodies', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('ok', { headers: { 'content-type': 'image/png' } }))
    .mockResolvedValueOnce(new Response('invalid'));
  const gateway = new HttpWorkspaceGateway({ fetcher });
  const generation = crypto.randomUUID(), slot = crypto.randomUUID(), taskId = crypto.randomUUID();
  const blob = await gateway.commerce.previewForDelivery(taskId, 2, slot, generation);
  expect(blob.size).toBe(2);
  expect(fetcher.mock.calls[0]![0]).toBe('/api/creative-tasks/' + taskId + '/download');
  expect(JSON.parse(String(fetcher.mock.calls[0]![1]?.body))).toEqual({ mode: 'preview', format: 'png', revision: 2,
    requestId: expect.any(String), selections: [{ slotId: slot, generationId: generation }] });
  await expect(gateway.commerce.previewForDelivery(taskId, 2, slot, generation)).rejects.toThrow('预览');
});
const brief = {
  name: "杯子",
  facts: "白色",
  sellingPoints: "",
  platform: "taobao" as const,
  placement: "商品展示",
  productReferenceIds: [crypto.randomUUID()],
  styleReferenceIds: [],
};
const task = {
  id: crypto.randomUUID(),
  sessionId: crypto.randomUUID(),
  scene: "product-set",
  revision: 1,
  templateId: "soft-studio",
  brief,
  slots: buildCommerceSlots(brief, "product-set", 3, settings),
  createdAt: "2026-09-08T00:00:00Z",
  updatedAt: "2026-09-08T00:00:00Z",
  runs: [],
  selections: [],
};
describe("HTTP commerce contract", () => {
  it.each(['commerce', 'apparel'] as const)('uploads readable PNG bytes via %s through the strict server validator without altering bytes', async entry => {
    const file = new File([referencePng], '微信图片_20260831201450_3011_4.jpg', { type: 'image/jpeg' });
    const id = crypto.randomUUID();
    let uploaded: File | undefined;
    const fetcher = vi.fn<typeof fetch>(async (_path, init) => {
      uploaded = (init!.body as FormData).get('file') as File;
      const bytes = await readReferenceBytes(uploaded);
      try {
        const metadata = await validateReferenceUpload({ bytes, name: uploaded.name, mimeType: uploaded.type, size: uploaded.size });
        return Response.json({ id, name: uploaded.name, mimeType: uploaded.type, size: uploaded.size, width: metadata.width, height: metadata.height, expiresAt: '2026-11-01T00:00:00Z' });
      } catch {
        return Response.json({ code: 'bad_request', message: '仅支持内容与扩展名一致的 PNG、JPEG 或 WebP 图片。', retryable: false, correlationId: crypto.randomUUID() }, { status: 400 });
      }
    });
    const gateway = new HttpWorkspaceGateway({ fetcher });
    const uploader = entry === 'apparel' ? gateway.commerce.apparel : gateway.commerce;
    await expect(uploader.upload(task.sessionId, { file, name: file.name, mimeType: file.type, size: file.size, status: 'ready' })).resolves.toBe(id);
    expect(uploaded!.name).toBe('微信图片_20260831201450_3011_4.png');
    expect(uploaded!.type).toBe('image/png');
    expect(await readReferenceBytes(uploaded!)).toEqual(referencePng);
    expect(file.name).toMatch(/\.jpg$/);
    expect(file.type).toBe('image/jpeg');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("submits one atomic group and preserves the exact request id, revision and selections on retry", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("connection lost"))
      .mockResolvedValueOnce(Response.json(task));
    const gateway = new HttpWorkspaceGateway({ fetcher });
    const input = {
      requestId: crypto.randomUUID(),
      revision: 1,
      slotIds: task.slots.map((s) => s.id),
    };
    await expect(gateway.commerce.submit(task.id, input)).rejects.toThrow();
    await gateway.commerce.submit(task.id, input);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]![0]).toBe(
      `/api/creative-tasks/${task.id}/submit`,
    );
    expect(fetcher.mock.calls[0]![1]!.body).toBe(
      fetcher.mock.calls[1]![1]!.body,
    );
    expect(JSON.parse(fetcher.mock.calls[1]![1]!.body as string)).toEqual(
      input,
    );
  });
  it("returns an immutable export selection even if signing an expired asset fails", async () => {
    const generationId = crypto.randomUUID(),
      slotId = task.slots[0]!.id;
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          id: crypto.randomUUID(),
          revision: 1,
          createdAt: task.createdAt,
          items: [{ slotId, generationId }],
        }),
      )
      .mockResolvedValueOnce(
        Response.json(
          {
            code: "asset_expired",
            message: "已过期",
            retryable: false,
            correlationId: crypto.randomUUID(),
          },
          { status: 410 },
        ),
      );
    const gateway = new HttpWorkspaceGateway({ fetcher });
    const result = await gateway.commerce.export(task.id, {
      requestId: crypto.randomUUID(),
      revision: 1,
      selections: [{ slotId, generationId }],
    });
    expect(result.items).toEqual([{ slotId, generationId, expired: true }]);
  });
  it("leaves status reads unsigned and signs only an explicitly opened image", async () => {
    const generationId = crypto.randomUUID(),
      slotId = task.slots[0]!.id;
    const completed = {
      ...task,
      runs: [
        {
          id: crypto.randomUUID(),
          revision: 1,
          requestId: crypto.randomUUID(),
          createdAt: task.createdAt,
          items: [
            {
              slotId,
              generationId,
              batchId: crypto.randomUUID(),
              status: "succeeded",
              compatibilityHash: "h",
              selectionVersion: 0,
            },
          ],
        },
      ],
    };
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (path) => {
      if (String(path).endsWith("/asset-url"))
        return Response.json({
          generationId,
          url: "https://example.com/image.png",
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
        });
      if (String(path).endsWith("/export"))
        return Response.json({
          id: crypto.randomUUID(),
          revision: 1,
          createdAt: task.createdAt,
          items: [{ slotId, generationId }],
        });
      return Response.json(completed);
    });
    const gateway = new HttpWorkspaceGateway({ fetcher });
    await gateway.commerce.get(task.id);
    await gateway.commerce.get(task.id);
    expect(
      fetcher.mock.calls.filter(([path]) =>
        String(path).endsWith("/asset-url"),
      ),
    ).toHaveLength(0);
    await gateway.commerce.assetUrl?.(generationId);
    await gateway.commerce.assetUrl?.(generationId);
    expect(fetcher.mock.calls.filter(([path]) => String(path).endsWith('/asset-url'))).toHaveLength(1);
    await gateway.commerce.export(task.id, {
      requestId: crypto.randomUUID(),
      revision: 1,
      selections: [{ slotId, generationId }],
    });
    expect(
      fetcher.mock.calls.filter(([path]) =>
        String(path).endsWith("/asset-url"),
      ),
    ).toHaveLength(2);
  });
  it('joins concurrent explicit renewals for the same image', async () => {
    const generationId = crypto.randomUUID();
    let resolve!: (value: Response) => void;
    const fetcher = vi.fn<typeof fetch>().mockImplementation(() => new Promise(done => { resolve = done; }));
    const gateway = new HttpWorkspaceGateway({ fetcher });
    const first = gateway.commerce.assetUrl?.(generationId, true);
    const second = gateway.commerce.assetUrl?.(generationId, true);
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledTimes(1);
    resolve(Response.json({ generationId, url: 'https://example.com/image.png',
      expiresAt: new Date(Date.now() + 300_000).toISOString() }));
    await expect(Promise.all([first, second])).resolves.toEqual([
      { url: 'https://example.com/image.png', expired: false },
      { url: 'https://example.com/image.png', expired: false },
    ]);
  });
  it('shares and caches signed original references until the account changes', async () => {
    const referenceId = crypto.randomUUID();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({
      url: 'https://example.com/original.png', expiresAt: new Date(Date.now() + 300_000).toISOString(),
    }));
    const gateway = new HttpWorkspaceGateway({ fetcher });
    const result = await Promise.all([
      gateway.commerce.referenceUrl?.(referenceId), gateway.commerce.referenceUrl?.(referenceId),
    ]);
    expect(result[0]?.url).toBe('https://example.com/original.png');
    expect(fetcher).toHaveBeenCalledTimes(1);
    await gateway.commerce.referenceUrl?.(referenceId);
    expect(fetcher).toHaveBeenCalledTimes(1);
    gateway.clearAssetCaches();
    await gateway.commerce.referenceUrl?.(referenceId);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("uploads through the existing protected upload API without sending object URLs", async () => {
    const id = crypto.randomUUID();
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
      Response.json({
        id,
        name: "p.png",
        mimeType: "image/png",
        size: 3,
        width: 1,
        height: 1,
        expiresAt: "2026-10-08T00:00:00Z",
      }),
    );
    const gateway = new HttpWorkspaceGateway({ fetcher });
    const group = crypto.randomUUID();
    await gateway.commerce.upload(task.sessionId, {
      file: new File([referencePng], "p.png", { type: "image/png" }),
      name: "p.png",
      mimeType: "image/png",
      size: 3,
      previewUrl: "blob:local-only",
    }, group);
    const body = fetcher.mock.calls[0]![1]!.body as FormData;
    expect(fetcher.mock.calls[0]![0]).toBe("/api/uploads");
    expect(body.get("sessionId")).toBe(task.sessionId);
    expect(body.get("uploadGroupId")).toBe(group);
    expect(body.has("previewUrl")).toBe(false);
  });
});

describe('free product observation', () => {
  const input = { sessionId: crypto.randomUUID(), id: crypto.randomUUID(), role: 'product' as const };
  const transient = new WorkspaceError({
    code: 'NETWORK',
    apiCode: 'service_not_ready',
    message: '读取超时',
    retryable: true,
  });
  it('rechecks the owner and rereads only the same sample after an explicitly transient read error', async () => {
    const ok = { historyAvailable: false, recent: [] };
    const read = vi.fn().mockRejectedValueOnce(transient).mockResolvedValue(ok);
    const owner = vi.fn();
    const gateway = new HttpCommerceGateway(read, fetch, owner);
    await expect(gateway.observeSample(input)).resolves.toBe(ok);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[0]).toEqual(read.mock.calls[1]);
    expect(read.mock.calls[0]?.[0]).toBe('/api/creative-tasks/observe');
    expect(JSON.parse(read.mock.calls[0]?.[2].body)).toEqual({ ...input, cameraVersion: 4, readUpperArc: true });
    expect(read.mock.calls[0]?.[2].headers).toEqual({ 'X-ZImage-Study-History': '2', 'X-ZImage-Rim-Observation': '1', 'X-ZImage-Adjacent-Rooms': '1' });
    expect(owner).toHaveBeenCalledTimes(3);
  });
  it('does not request same-product studies for a crop, style or background', async () => {
    const read = vi.fn().mockResolvedValue({ recent: [], historyAvailable: false });
    const gateway = new HttpCommerceGateway(read, fetch, vi.fn());
    await gateway.observeSample({ ...input, region: { x: 0, y: 0, w: 0.5, h: 0.5 } });
    for (const role of ['style', 'background'] as const) await gateway.observeSample({ ...input, role });
    expect(read).toHaveBeenCalledTimes(3);
    for (const [, , options] of read.mock.calls) {
      expect(options.headers).toBeUndefined();
      expect(JSON.parse(options.body)).not.toHaveProperty('readUpperArc');
    }
  });
  it('stops after one retry and never reads another account, an expired reference or a rate-limited request', async () => {
    for (const [reason, expected] of [
      [transient, 2],
      [new WorkspaceError({ ...transient.safe, apiCode: 'asset_expired' }), 1],
      [new WorkspaceError({ ...transient.safe, apiCode: 'quota_exceeded' }), 1],
      [new WorkspaceError({ ...transient.safe, retryable: false }), 1],
      [new Error('bad contract'), 1],
    ] as const) {
      const read = vi.fn().mockRejectedValue(reason);
      await expect(new HttpCommerceGateway(read).observeSample(input)).rejects.toBe(reason);
      expect(read).toHaveBeenCalledTimes(expected);
    }
    const read = vi.fn().mockRejectedValue(transient);
    const owner = vi
      .fn()
      .mockImplementationOnce(() => {})
      .mockImplementation(() => {
        throw Error('changed');
      });
    await expect(new HttpCommerceGateway(read, fetch, owner).observeSample(input)).rejects.toThrow('changed');
    expect(read).toHaveBeenCalledOnce();
  });
});

describe('recover only read-only samples and proofs after a transient server error', () => {
  const input = {
    requestId: crypto.randomUUID(),
    revision: 1,
    mode: 'proof',
    format: 'png',
    selections: [{ slotId: crypto.randomUUID(), generationId: crypto.randomUUID() }],
  };
  const failure = (status = 500, code = 'network', retryable = true) =>
    Response.json(
      {
        code,
        message: '服务暂时不可用',
        retryable,
        correlationId: crypto.randomUUID(),
      },
      { status },
    );
  it('rechecks ownership and sends the same free observation again for a verified temporary network error', async () => {
    const error = new WorkspaceError({
      code: 'NETWORK',
      apiCode: 'network',
      retryable: true,
      message: '暂时不可用',
    });
    const read = vi
      .fn()
      .mockRejectedValueOnce(error)
      .mockResolvedValue({ recent: [], historyAvailable: true });
    const check = vi.fn();
    const gateway = new HttpCommerceGateway(read, fetch, check);
    await expect(
      gateway.observeSample({ id: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'background' }),
    ).resolves.toBeDefined();
    expect(read.mock.calls[1]).toEqual(read.mock.calls[0]);
    expect(check).toHaveBeenCalledTimes(3);
  });
  it('uses the same proof and crop exactly once more after a transient 500 and stops on ownership change', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(failure())
      .mockResolvedValueOnce(new Response('abc'));
    const read = new HttpCommerceGateway(vi.fn(), fetcher);
    await expect(read.downloadFile(crypto.randomUUID(), input)).resolves.toMatchObject({ size: 3 });
    expect(fetcher.mock.calls).toHaveLength(2);
    expect(fetcher.mock.calls[0]).toEqual(fetcher.mock.calls[1]);
    const again = vi.fn<typeof fetch>().mockImplementation(async () => failure(503));
    await expect(
      new HttpCommerceGateway(vi.fn(), again).downloadFile(crypto.randomUUID(), input),
    ).rejects.toThrow();
    expect(again).toHaveBeenCalledTimes(2);
    const check = vi
      .fn()
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {})
      .mockImplementation(() => {
        throw Error('changed');
      });
    again.mockClear();
    await expect(
      new HttpCommerceGateway(vi.fn(), again, check).downloadFile(crypto.randomUUID(), input),
    ).rejects.toThrow('changed');
    expect(again).toHaveBeenCalledOnce();
  });
  it('does not replay exports, expired results, maintenance or ambiguous responses', async () => {
    for (const mode of ['single', 'long', 'zip', 'proof']) {
      const errors =
        mode === 'proof'
          ? [
              failure(410, 'asset_expired'),
              failure(409, 'conflict'),
              failure(500, 'network', false),
              failure(429, 'quota_exceeded'),
              failure(403),
              new Response('bad gateway', { status: 502 }),
              new Response('{}', { status: 500 }),
            ]
          : [failure()];
      const pause = failure(503);
      pause.headers.set('retry-after', '30');
      errors.push(pause);
      for (const r of errors) {
        const send = vi.fn<typeof fetch>().mockResolvedValue(r);
        await expect(
          new HttpCommerceGateway(vi.fn(), send).downloadFile(crypto.randomUUID(), { ...input, mode }),
        ).rejects.toThrow();
        expect(send).toHaveBeenCalledOnce();
      }
    }
  });
});

describe('private original preview', () => {
  const id = crypto.randomUUID();
  const fail = (code = 'service_not_ready', retryable = true, status = 503) =>
    Response.json({ code, retryable, message: '暂时无法读取', correlationId: crypto.randomUUID() }, { status });
  const success = () => Response.json({
    url: 'https://cdn.example/original.png', expiresAt: new Date(Date.now() + 600_000).toISOString(),
  });
  it.each(['service_not_ready', 'network'])('shares one retry of an explicit %s read across previews', async (code) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(fail(code)).mockResolvedValueOnce(success());
    const gw = new HttpWorkspaceGateway({ fetcher });
    const open = () => gw.commerce.referenceUrl!(id);
    await expect(Promise.all([open(), open()])).resolves.toEqual(Array(2).fill({url:'https://cdn.example/original.png',expired:false}));
    await open();
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [path,init] of fetcher.mock.calls) {
      expect(path).toBe('/api/references/'+id+'/asset-url');
      expect(init?.method).toBe('GET');
      expect(init?.body).toBeUndefined();
    }
  });
  it('stops after one repeat and permits a later explicit refresh', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(fail()).mockResolvedValueOnce(fail()).mockResolvedValueOnce(success());
    const gw = new HttpWorkspaceGateway({ fetcher });
    await expect(gw.commerce.referenceUrl!(id)).rejects.toBeInstanceOf(WorkspaceError);
    expect(fetcher).toHaveBeenCalledTimes(2);
    await expect(gw.commerce.referenceUrl!(id,true)).resolves.toMatchObject({expired:false});
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it('never falls back to a cached original once a refresh finds the upload expired', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(success())
      .mockImplementation(async () => fail('asset_expired', false, 410));
    const gw = new HttpWorkspaceGateway({ fetcher });
    await expect(gw.commerce.referenceUrl!(id)).resolves.toMatchObject({ expired: false });
    const refresh = gw.commerce.referenceUrl!(id, true);
    const next = gw.commerce.referenceUrl!(id);
    await expect(Promise.all([refresh, next])).resolves.toEqual([{ expired: true }, { expired: true }]);
    await expect(gw.commerce.referenceUrl!(id)).resolves.toEqual({ expired: true });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
  it('does not issue a new read after the owner changes', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(fail());
    const gw = new HttpWorkspaceGateway({fetcher});
    const request = gw.commerce.referenceUrl!(id);
    gw.clearAssetCaches();
    await expect(request).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('keeps permanent, throttled and unverified errors distinct and does not retry them', async () => {
    for (const response of [fail('not_found',false,404),fail('unauthorized',false,401),fail('quota_exceeded',true,429),fail('network',false), new Response('unavailable',{status:503})]) {
      const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(response);
      const gw=new HttpWorkspaceGateway({fetcher});
      await expect(gw.commerce.referenceUrl!(id)).rejects.toBeInstanceOf(WorkspaceError);
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
    const fetcher=vi.fn<typeof fetch>().mockResolvedValueOnce(fail('asset_expired',false,410));
    const gw=new HttpWorkspaceGateway({fetcher});
    await expect(gw.commerce.referenceUrl!(id)).resolves.toEqual({expired:true});
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
