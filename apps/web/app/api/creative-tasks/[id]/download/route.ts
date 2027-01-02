import type { SupabaseClient } from '@supabase/supabase-js';
import { captionFor, garmentDefaultFrame, garmentAllowsDetail, garmentAllowsOriginal, garmentUsesPortraitMatte, commerceDownloadSchema, apparelExportSchema, apparelExportResultSchema, isListingSet, selectedSetImage, type CommerceTask } from '@zimage/domain';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { assertTrustedOrigin, executeRoute, readJson, requireVerifiedUserId } from '@/server/route-context';
import { createCommerceService } from '@/server/commerce/commerce-service';
import { commerceCropTarget, renderCommerceImage, prepareStitchSource, stitchCommerceImages, stitchGeometry, stitchNativePng, zipCommerceStream } from '@/server/commerce/commerce-export';
import { createApparelService } from '@/server/apparel/apparel-service';
import { ApiRouteError } from '@/server/api-error';
import { mapInOrder } from '@/features/commerce/map-in-order';
import { canExportCommerceSafePng } from '@/features/commerce/commerce-safe-export';
import { discardDeliverySource, downloadExportSource, readDeliverySource, renderDeliveryProof } from '@/server/commerce/export-source';
import { stageNativeExport } from '@/server/native/export';
import { requireImageCapacity } from '@/server/native/image-tool';
import { RASTER_LIMITS } from '@/server/images/raster-engine';
import { inspectRaster } from '@/server/images/raster-header';
import { readCommerceSafeSource } from '@/server/commerce/commerce-safe-export';

export const runtime = 'nodejs';
export const maxDuration = 120;
const requestSchema = commerceDownloadSchema.superRefine((input, context) => {
  if (input.mode === 'preview' && (input.format !== 'png' || input.selections.length !== 1 || input.focus || input.safeExport)) {
    context.addIssue({ code: 'custom', message: '套图预览仅支持单张原始 PNG。' });
  }
  if (input.safeExport && (input.mode !== 'single' || input.format !== 'png' || input.selections.length !== 1)) {
    context.addIssue({ code: 'custom', message: '安全导出仅支持单张 PNG。' });
  }
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return executeRoute(async correlationId => {
    // All slow apparel reads share one budget, leaving time for rendering.
    const readUntil = Date.now() + 90_000;
    assertTrustedOrigin(request);
    const userId = await requireVerifiedUserId(await createSupabaseServerClient());
    const { id } = await context.params;
    const raw = await readJson(request);
    const admin: SupabaseClient = createSupabaseAdminClient();
    if (new URL(request.url).searchParams.get('engine') === 'apparel-catalog') {
      if (raw && typeof raw === 'object' && 'safeExport' in raw) throw new ApiRouteError({ code: 'bad_request', status: 400, retryable: false, message: '服装固定排版不支持此安全导出。' });
      if (raw && typeof raw === 'object' && ('frames' in raw || 'focus' in raw)) {
        throw new ApiRouteError({ code: 'bad_request', status: 400, retryable: false, message: '服装固定排版不能另设画幅或裁切。' });
      }
      const input = apparelExportSchema.parse(raw), service = createApparelService(admin);
      const manifest = apparelExportResultSchema.parse(await service.dispatch(userId,'export',id,input,correlationId));
      async function* files() {
        for (const item of manifest.items) {
          const asset = await service.asset(userId,id,item.id,correlationId);
          yield { name: item.name, bytes: asset.bytes };
        }
      }
      return new Response(zipCommerceStream(files()), { headers: { 'content-type':'application/zip','content-disposition':'attachment; filename="apparel-catalog.zip"','cache-control':'private, no-store' } });
    }
    const input = requestSchema.parse(raw);
    const service = createCommerceService(admin);
    const task = await service.dispatch(userId, 'get', id, {}, correlationId) as CommerceTask;
    const framing = (slotId: string) =>
      garmentDefaultFrame(task.apparel, task.slots.find(slot => slot.id === slotId), task.brief.description);
    if (Object.entries(input.frames ?? {}).some(([key, frame]) =>
      frame.fit === 'detail' && !garmentAllowsDetail(task.apparel, task.slots.find(slot => slot.id === key), task.brief.description)
    )) {
      throw new ApiRouteError({
        code: 'bad_request', status: 400, retryable: false,
        message: '微距适配仅支持未锁定构图且不含 Logo 的新版服装微距图。',
      });
    }
    for (const [key, frame] of Object.entries(input.frames ?? {})) {
      if (frame.fit !== 'original') continue;
      const slot = task.slots.find(s => s.id === key);
      if (task.scene !== 'apparel-catalog' || !slot || !garmentAllowsOriginal(task.apparel, slot) || captionFor(slot)) {
        throw new ApiRouteError({
          code: 'bad_request', status: 400, retryable: false,
          message: '原画幅仅支持没有固定尺寸和额外排版的服装摄影图。',
        });
      }
    }
    const listing = isListingSet(task);
    const apparel = task.scene === 'apparel-catalog' && !!task.apparel;
    if (apparel && (task.id !== id || task.revision !== input.revision)) {
      throw new ApiRouteError({ code: 'conflict', status: 409, retryable: false, message: '服装选图已变化，请刷新后重试。' });
    }
    const proof = input.mode === 'proof';
    if (input.mode === 'preview' || proof) {
      const selected = input.selections[0]!;
      if ((!proof && (!listing || task.archived)) || task.id !== id || task.revision !== input.revision ||
        selectedSetImage(task, selected.slotId)?.generationId !== selected.generationId) {
        throw new ApiRouteError({ code: 'conflict', status: 409, retryable: false, message: '套图选图已变化，请刷新后重试。' });
      }
    }
    if (input.safeExport) {
      const selected = input.selections[0]!;
      if (!canExportCommerceSafePng(task, selected.slotId)) throw new ApiRouteError({ code: 'bad_request', status: 400, retryable: false, message: '安全导出仅支持详情模块模板的当前有效选图，不支持 A+ 裁切尺寸。' });
      if (task.revision !== input.revision || task.selections.find(entry => entry.slotId === selected.slotId)?.generationId !== selected.generationId) throw new ApiRouteError({ code: 'conflict', status: 409, retryable: false, message: '方案或当前选图已变化，请刷新后重新选择安全导出。' });
    }
    if ((input.mode === 'single' && input.selections.length !== 1) ||
        (input.mode === 'long' && new Set(input.selections.map(s => task.slots.find(slot => slot.id === s.slotId)?.outputSpec)).size > 1))
      throw new ApiRouteError({ code: 'bad_request', status: 400, retryable: false, message: '请检查导出数量和长图规格。' });
    const manifest = proof || input.mode === 'preview' ? { items: input.selections }
      : await service.dispatch(userId, 'export', id, input, correlationId) as { items: Array<{ slotId: string; generationId: string }> };
    const origin = input.safeExport && process.env.ZIMAGE_BACKEND !== 'native' ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!) : undefined;
    const metadata = await admin.from('generations').select('id,status,storage_bucket,storage_path,asset_status,asset_expires_at')
      .in('id',manifest.items.map(item => item.generationId));
    if (metadata.error) throw new Error('commerce_generation_unavailable');
    const byId = new Map(metadata.data?.map(row => [row.id,row]));
    const native = process.env.ZIMAGE_BACKEND === 'native';
    let earliestExpiry = Infinity;
    async function checkDelivery(body?: ReadableStream<Uint8Array>) {
      if (earliestExpiry > Date.now()) return;
      await body?.cancel().catch(() => undefined);
      throw new ApiRouteError({ code: 'asset_expired', status: 410, retryable: false, message: '原图已过期或不可用。' });
    }
    async function loadSelection(selection: typeof input.selections[number]) {
      const item = manifest.items.find(entry => entry.slotId === selection.slotId);
      const slot = task.slots.find(entry => entry.id === selection.slotId);
      if (!item || !slot || item.generationId !== selection.generationId) throw new Error('commerce_generation_unavailable');
      const generation = byId.get(item.generationId);
      if (generation?.storage_bucket !== 'generated' || !generation.storage_path || generation.asset_status !== 'active' ||
        ((listing || proof || apparel) && generation.status !== 'succeeded') || (generation.asset_expires_at && !(Date.parse(generation.asset_expires_at) > Date.now()))) {
        throw new ApiRouteError({ code: 'asset_expired', status: 410, retryable: false, message: '原图已过期或不可用。' });
      }
      if (generation.asset_expires_at) earliestExpiry = Math.min(earliestExpiry, Date.parse(generation.asset_expires_at));
      // The export RPC can authorize a previous result. Share bytes with
      // previews only for a current selection, never for historical exports.
      const current = generation.status === 'succeeded' && task.id === id && task.revision === input.revision &&
        selectedSetImage(task, slot.id)?.generationId === item.generationId;
      let source: Uint8Array;
      if (input.safeExport && origin) {
        const signed = await admin.storage.from('generated').createSignedUrl(generation.storage_path, 60);
        if (signed.error || !signed.data.signedUrl) throw new Error('export_source_unavailable');
        const asset = new URL(signed.data.signedUrl);
        if (asset.origin !== origin.origin || !asset.pathname.includes('/storage/v1/object/sign/')) throw new Error('invalid_export_url');
        const response = await fetch(asset, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
        if (!response.ok || Number(response.headers.get('content-length') ?? 0) > 20 * 1024 * 1024) throw new Error('export_source_unavailable');
        source = await readCommerceSafeSource(response);
      } else if (current && !input.safeExport) {
        source = await readDeliverySource(admin, generation.storage_path, userId, task.id, item.generationId, apparel ? readUntil : undefined);
      } else {
        source = await downloadExportSource(admin, generation.storage_path, apparel ? readUntil : undefined);
      }
      if (generation.asset_expires_at && !(Date.parse(generation.asset_expires_at) > Date.now())) {
        discardDeliverySource(source);
        throw new ApiRouteError({ code: 'asset_expired', status: 410, retryable: false, message: '原图已过期或不可用。' });
      }
      if (source.length > 20 * 1024 * 1024) throw new Error('export_source_too_large');
      return { source, slot, expires: generation.asset_expires_at };
    }
    const deliveryHeaders = {
      'x-zimage-delivery-task': task.id,
      'x-zimage-delivery-revision': String(task.revision),
      'x-zimage-delivery-source': input.selections
        .map((selection) => `${selection.slotId}:${selection.generationId}`)
        .join(','),
    };
    if (input.mode === 'preview') {
      const { source } = await loadSelection(input.selections[0]!);
      try {
        inspectRaster(source, { ...RASTER_LIMITS, expectedFormat: 'png' });
      } catch (error) {
        discardDeliverySource(source);
        throw error;
      }
      return new Response(Buffer.from(source), { headers: {
        'content-type': 'image/png', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
        ...deliveryHeaders,
      } });
    }
    async function renderSelection(selection: typeof input.selections[number]) {
      const { source, slot, expires } = await loadSelection(selection);
      try {
        const target = input.frames?.[slot.id]?.fit === 'original' ? undefined
          : slot.targetWidth && slot.targetHeight ? { width: slot.targetWidth, height: slot.targetHeight }
          : !input.safeExport && slot.model.startsWith('gpt-image-') ? commerceCropTarget(source, slot.aspectRatio) : undefined;
        const requested = input.frames?.[slot.id] ?? (!input.focus && (proof || task.editor || (task.apparel?.presentation?.version ?? 0) >= 8)
          ? framing(slot.id) : undefined);
        const presentation = task.apparel?.presentation;
        const protectDetailEdges = requested?.fit === 'contain' && presentation && presentation.version >= 16 &&
          !!presentation.fabricFocus && task.apparel?.modules.some(m =>
            m.kind === 'ai' && m.slotId === slot.id && m.id === 'fabric');
        const portraitMatte = requested?.fit === 'contain' && garmentUsesPortraitMatte(task.apparel, slot, task.brief.description);
        const frame = portraitMatte ? { ...requested, portraitMatte } : protectDetailEdges ? { ...requested, protectDetailEdges } : requested;
        const caption=captionFor(slot);
        const paint = () => renderCommerceImage(source,input.format,target,input.focus,input.safeExport,frame,caption,proof);
        const rendered = input.mode === 'long'
          ? prepareStitchSource(source,target,input.focus,frame,caption)
          : proof && !caption
            ? await renderDeliveryProof(source, JSON.stringify([
                userId, task.id, task.revision, slot.id, selection.generationId,
                input.format, target, input.focus, frame,
              ]), paint)
            : await paint();
        if (expires && !(Date.parse(expires) > Date.now())) {
          throw new ApiRouteError({ code: 'asset_expired', status: 410, retryable: false, message: '原图已过期或不可用。' });
        }
        const index = task.apparel
          ? task.apparel.modules.findIndex(m => m.kind === 'ai' && m.slotId === slot.id)
          : task.slots.indexOf(slot);
        return { ...rendered, name: `${String(index + 1).padStart(2, '0')}-${input.safeExport ? 'safe-image' : slot.outputSpec ?? 'image'}.${input.format}`, spec: slot.outputSpec };
      } catch (error) {
        if (!(error instanceof ApiRouteError && error.status === 503)) discardDeliverySource(source);
        throw error;
      }
    }
    const entry = (image: Awaited<ReturnType<typeof renderSelection>>) => ({
      name: image.spec === 'desktop' || image.spec === 'mobile' ? `${image.spec}/${image.name}` : image.name,
      bytes: image.bytes,
    });
    const zipResponse = (body: ReadableStream<Uint8Array>) => new Response(body, { headers: {
      'content-type': 'application/zip', 'content-disposition': 'attachment; filename="commerce-images.zip"',
      'cache-control': 'private, no-store',
      ...deliveryHeaders,
    } });
    if (native && input.mode === 'zip' && input.selections.length > 2) {
      async function* staged() {
        for (const selection of input.selections) {
          request.signal.throwIfAborted();
          await checkDelivery();
          yield entry(await renderSelection(selection));
        }
      }
      const body = await stageNativeExport(() => zipCommerceStream(staged()), request.signal);
      await checkDelivery(body);
      return zipResponse(body);
    }
    // Overlap at most two reads. Finish every selection before returning a successful response.
    const images: Awaited<ReturnType<typeof renderSelection>>[] = [];
    if (native && input.mode === 'long') {
      for (const selection of input.selections) {
        request.signal.throwIfAborted();
        await checkDelivery();
        requireImageCapacity(8);
        images.push(await renderSelection(selection));
        stitchGeometry(images);
      }
    } else {
      images.push(...await mapInOrder(input.selections, 2, renderSelection));
    }
    await checkDelivery();
    let output: Uint8Array;
    let mime: string;
    let filename: string;
    if (proof) {
      const image = images[0]!;
      return new Response(Buffer.from(image.bytes), {headers:{
        'content-type':input.format === 'png' ? 'image/png' : 'image/jpeg',
        'cache-control':'private, no-store','x-content-type-options':'nosniff',
        ...deliveryHeaders,
        ...('inspection' in image && image.inspection ? {'x-zimage-inspection':JSON.stringify(image.inspection)}:{}),
        'x-image-width': String(image.width),'x-image-height':String(image.height),
      }});
    }
    if (input.mode === 'single') {
      if (images.length !== 1) throw new Error('single_export_requires_one_image');
      output = images[0]!.bytes; mime = input.format === 'png' ? 'image/png' : 'image/jpeg'; filename = images[0]!.name;
    } else if (input.mode === 'long') {
      if (new Set(images.map(image => image.spec)).size > 1) throw new Error('select_one_aplus_spec_for_long_image');
      if (native && input.format === 'png') {
        const body = await stitchNativePng(images, request.signal);
        await checkDelivery(body);
        return new Response(body, { headers: { 'content-type': 'image/png', 'content-disposition': 'attachment; filename="commerce-long.png"', 'cache-control': 'private, no-store', ...deliveryHeaders } });
      }
      output = await stitchCommerceImages(images, input.format);
      await checkDelivery(); mime = input.format === 'png' ? 'image/png' : 'image/jpeg'; filename = `commerce-long.${input.format}`;
    } else {
      async function* files() {
        for (const image of images) yield entry(image);
      }
      return zipResponse(zipCommerceStream(files()));
    }
    return new Response(Buffer.from(output), { headers: { 'content-type': mime, 'content-disposition': `attachment; filename="${filename}"`, 'cache-control': 'private, no-store', ...deliveryHeaders } });
  });
}
