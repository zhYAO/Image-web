import { TemporaryImageCache } from '@/gateways/temporary-image-cache';
import { assetUrlBatcher } from './asset-url-batcher';
import { HttpApparelGateway } from './http-apparel-gateway';
import { normalizeReferenceUploadFile } from './reference-upload-file';
import {
  apiErrorSchema,
  commerceTaskSchema,
  decodeInspection,
  type CommerceInspection,
  retouchAccessSchema,
  sampleRequestSchema,
  sampleReportSchema,
  commerceDownloadSchema,
  commercePromoteResultSchema,
  commerceExportResultSchema,
  referenceUploadResponseSchema,
  WorkspaceError,
  type CommerceGateway,
} from "@zimage/domain";
import { z, type ZodType } from "zod";
type JsonRequest = <T>(
  path: string,
  schema: ZodType<T>,
  init?: RequestInit,
) => Promise<T>;
const temporaryRead = (code?: string) => code === 'service_not_ready' || code === 'network';
// Only for an allow-listed reference read. Sharing the promise also shares
// its one recheck. Never replay an upload, export or paid action.
function readReferenceOnceMore<T>(read: () => Promise<T>) {
  return read().catch((error: unknown) => {
    if (!(error instanceof WorkspaceError && error.safe.retryable && temporaryRead(error.safe.apiCode)))
      throw error;
    return read();
  });
}
export class HttpCommerceGateway implements CommerceGateway {
  private readonly signAsset = assetUrlBatcher((path, schema, init) => this.json(path, schema, init));
  private readonly assetCache = new Map<
    string,
    { url: string; validUntil: number }
  >();
  private readonly assetRequests = new Map<
    string,
    Promise<{ url?: string; expired: boolean }>
  >();
  private readonly referenceCache = new Map<string, { url: string; validUntil: number }>();
  private readonly referenceRequests = new Map<string, Promise<{ url?: string; expired: boolean }>>();
  private readonly uploads = new TemporaryImageCache(16, 24 * 1024 * 1024, 300_000);
  private assetEpoch = 0;
  readonly apparel: HttpApparelGateway;
  constructor(private readonly json: JsonRequest, private readonly fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init), readonly assertOwnerCurrent: () => void = () => undefined) {
    this.apparel = new HttpApparelGateway(json, (sessionId, reference) => this.upload(sessionId, reference), fetcher, assertOwnerCurrent);
  }
  async retouchAccess() {
    this.assertOwnerCurrent();
    const access = await this.json('/api/creative-tasks/retouch', retouchAccessSchema, {cache:'no-store'});
    this.assertOwnerCurrent();
    return access;
  }
  private readonly inspections = new WeakMap<Blob, CommerceInspection>();
  inspectionFor(file:Blob){ return this.inspections.get(file); }
  async downloadFile(taskId: string, input: unknown) {
    this.assertOwnerCurrent();
    const body = JSON.stringify(input);
    // Proofs only read the currently selected image. Never replay an export
    // manifest, even if the failing endpoint and payload look similar.
    const read = async (canRetry: boolean): Promise<Response> => {
      const response = await this.fetcher(`/api/creative-tasks/${taskId}/download`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
      this.assertOwnerCurrent();
      if (response.ok) return response;
      const failure = await response.json().catch(() => null);
      this.assertOwnerCurrent();
      const result = apiErrorSchema.safeParse(failure);
      if (
        canRetry &&
        [500, 502, 503, 504].includes(response.status) &&
        !response.headers.has('retry-after') &&
        result.success &&
        result.data.retryable &&
        temporaryRead(result.data.code) &&
        body &&
        commerceDownloadSchema.safeParse(JSON.parse(body)).data?.mode === 'proof'
      ) {
        return read(false);
      }
      throw new Error(failure?.message || '导出失败，请稍后重试。');
    };
    const response = await read(true);
    const blob = await response.blob();
    this.assertOwnerCurrent();
    const metrics = decodeInspection(response.headers?.get('x-zimage-inspection'));
    if (metrics) this.inspections.set(blob, metrics);
    return blob;
  }
  async previewForDelivery(taskId: string, revision: number, slotId: string, generationId: string) {
    const request = commerceDownloadSchema.parse({
      mode: 'preview', format: 'png', requestId: crypto.randomUUID(), revision, selections: [{ slotId, generationId }],
    });
    const blob = await this.downloadFile(taskId, request);
    if (blob.type !== 'image/png' || !blob.size) throw new Error('暂时无法载入套图预览。');
    return blob;
  }
  async observeSample(input: z.infer<typeof sampleRequestSchema>) {
    const readUpperArc = input.role === 'product' && !input.region ? true : undefined;
    const body = JSON.stringify(sampleRequestSchema.parse({ ...input, cameraVersion: 4, readUpperArc }));
    const read = () => {
      this.assertOwnerCurrent();
      // A capability header is ignored by older servers. Older tabs still
      // get their strict response shape without a second observation.
      return this.json('/api/creative-tasks/observe', sampleReportSchema, {
        method: 'POST',
        body,
        ...(readUpperArc && { headers: { 'X-ZImage-Study-History': '2', 'X-ZImage-Rim-Observation': '1', 'X-ZImage-Adjacent-Rooms': '1' } }),
      });
    };
    // This endpoint only reads the original. Never replay the upload,
    // task write, analysis purchase or image order.
    const value = await readReferenceOnceMore(read);
    this.assertOwnerCurrent();
    return value;
  }
  async list(sessionId: string) {
    return this.json(`/api/creative-tasks?sessionId=${encodeURIComponent(sessionId)}`,
      z.array(commerceTaskSchema));
  }
  async get(taskId: string, requestId?:string) {
    const query=requestId?'?'+new URLSearchParams({requestId}):'';
    return this.json(`/api/creative-tasks/${taskId}${query}`, commerceTaskSchema,{cache:'no-store'});
  }
  async create(input: Parameters<CommerceGateway["create"]>[0]) {
    return this.json("/api/creative-tasks", commerceTaskSchema, {
        method: "POST",
        body: JSON.stringify(input),
      });
  }
  async save(taskId: string, input: Parameters<CommerceGateway["save"]>[1]) {
    return this.json(`/api/creative-tasks/${taskId}`, commerceTaskSchema, {
        method: "PATCH",
        body: JSON.stringify(input),
      });
  }
  async submit(
    taskId: string,
    input: Parameters<CommerceGateway["submit"]>[1],
  ) {
    return this.mutate(taskId, "submit", input);
  }
  async select(
    taskId: string,
    input: Parameters<CommerceGateway["select"]>[1],
  ) {
    return this.mutate(taskId, "select", input);
  }
  async archive(
    taskId: string,
    input: Parameters<CommerceGateway["archive"]>[1],
  ) {
    return this.mutate(taskId, "archive", input);
  }
  async cancel(
    taskId: string,
    input: Parameters<CommerceGateway["cancel"]>[1],
  ) {
    return this.mutate(taskId, "cancel", input);
  }
  private async mutate(taskId: string, operation: string, input: unknown) {
    return this.json(
        `/api/creative-tasks/${taskId}/${operation}`,
        commerceTaskSchema,
        { method: "POST", body: JSON.stringify(input) },
      );
  }
  assetUrl(generationId: string, refresh = false) { return this.asset(generationId, !refresh); }
  async referenceUrl(referenceId: string, refresh = false): Promise<{ url?: string; expired: boolean }> {
    this.assertOwnerCurrent();
    // A failed image or a revoked upload must not be served to a concurrent
    // preview while its replacement URL is being checked.
    if (refresh) {
      this.referenceCache.delete(referenceId);
      this.uploads.delete(referenceId);
    } else {
      const cached = this.referenceCache.get(referenceId);
      if (cached && cached.validUntil > Date.now()) return { url: cached.url, expired: false };
    }
    const pending = this.referenceRequests.get(referenceId);
    if (pending) return pending;
    const epoch = this.assetEpoch;
    const active = () => {
      this.assertOwnerCurrent();
      if (epoch !== this.assetEpoch) throw new Error('Asset owner changed');
    };
    const request = readReferenceOnceMore(() => {
      active();
      return this.json(`/api/references/${referenceId}/asset-url`,
        z.object({ url: z.url(), expiresAt: z.string() }), { cache: 'no-store' });
    })
      .then(result => {
        active();
        this.referenceCache.set(referenceId, { url: result.url,
          validUntil: Date.parse(result.expiresAt) - 30_000 });
        if (this.referenceCache.size > 512) this.referenceCache.delete(this.referenceCache.keys().next().value!);
        return { url: result.url, expired: false };
      }).catch(error => {
        active();
        if (error instanceof WorkspaceError && error.safe.code === 'ASSET_EXPIRED') return { expired: true };
        throw error;
      }).finally(() => {
        if (this.referenceRequests.get(referenceId) === request) this.referenceRequests.delete(referenceId);
      });
    this.referenceRequests.set(referenceId, request);
    return request;
  }
  // Only return the uploaded bytes alongside a currently valid, owner-checked
  // signature. The normal reference lookup still handles revocation and expiry.
  localReference(id: string, verifiedUrl: string) {
    this.assertOwnerCurrent();
    const signed = this.referenceCache.get(id);
    if (signed?.url === verifiedUrl && signed.validUntil > Date.now()) return this.uploads.get(id);
  }
  clearAssetCache() {
    this.signAsset.cancel();
    this.uploads.clear();
    this.assetEpoch++;
    this.assetCache.clear(); this.assetRequests.clear();
    this.referenceCache.clear(); this.referenceRequests.clear();
  }
  async export(
    taskId: string,
    input: Parameters<CommerceGateway["export"]>[1],
  ) {
    const result = await this.json(
      `/api/creative-tasks/${taskId}/export`,
      commerceExportResultSchema,
      { method: "POST", body: JSON.stringify(input) },
    );
    return {
      ...result,
      items: await Promise.all(
        result.items.map(async (item) => ({
          ...item,
          ...(await this.asset(item.generationId)),
        })),
      ),
    };
  }
  async promote(
    taskId: string,
    input: Parameters<CommerceGateway["promote"]>[1],
  ) {
    return this.json(
      `/api/creative-tasks/${taskId}/promote`,
      commercePromoteResultSchema,
      { method: "POST", body: JSON.stringify(input) },
    );
  }
  async upload(
    sessionId: string,
    reference: Parameters<CommerceGateway["upload"]>[1],
    uploadGroupId?: string,
  ) {
    if (reference.id) return reference.id;
    if (!reference.file)
      throw new WorkspaceError({
        code: "BAD_REQUEST",
        message: "请重新选择商品图片。",
        retryable: false,
      });
    this.assertOwnerCurrent();
    const epoch = this.assetEpoch;
    const active = () => {
      this.assertOwnerCurrent();
      if (epoch !== this.assetEpoch) throw new Error('Asset owner changed');
    };
    const form = new FormData();
    form.set("sessionId", sessionId);
    if (uploadGroupId) form.set("uploadGroupId", uploadGroupId);
    const file = await normalizeReferenceUploadFile(reference.file);
    active();
    form.set("file", file);
    const saved = await this.json("/api/uploads", referenceUploadResponseSchema, {
      method: "POST",
      body: form,
    });
    active();
    if (saved.size === file.size && saved.mimeType === file.type)
      this.uploads.put(saved.id, file, Date.parse(saved.expiresAt));
    return saved.id;
  }
  private async asset(
    generationId: string,
    allowCache = false,
  ): Promise<{ url?: string; expired: boolean }> {
    if (allowCache) {
      const cached = this.assetCache.get(generationId);
      if (cached && cached.validUntil > Date.now())
        return { url: cached.url, expired: false };
    }
    const pending = this.assetRequests.get(generationId);
    if (pending) return pending;
    const request = this.fetchAsset(generationId);
    this.assetRequests.set(generationId, request);
    try { return await request; }
    finally {
      if (this.assetRequests.get(generationId) === request) this.assetRequests.delete(generationId);
    }
  }
  private async fetchAsset(generationId: string): Promise<{ url?: string; expired: boolean }> {
    try {
      const epoch = this.assetEpoch;
      const result = await this.signAsset(generationId);
      if (epoch !== this.assetEpoch) throw new Error('Asset owner changed');
      this.assetCache.set(generationId, {
        url: result.url,
        validUntil: Date.parse(result.expiresAt) - 30_000,
      });
      if (this.assetCache.size > 512)
        this.assetCache.delete(this.assetCache.keys().next().value!);
      return { url: result.url, expired: false };
    } catch (error) {
      this.assetCache.delete(generationId);
      if (
        error instanceof WorkspaceError &&
        error.safe.code === "ASSET_EXPIRED"
      )
        return { expired: true };
      throw error;
    }
  }
}
