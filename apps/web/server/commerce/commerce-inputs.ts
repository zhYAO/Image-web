import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  MAX_UPLOAD_BYTES,
  commerceTaskSchema,
  type CommercePlan,
  type CommerceTask,
  isReferenceSize,
  validateCommercePlan,
} from '@zimage/domain';
import { ApiRouteError } from '@/server/api-error';
import { decodeRaster, RASTER_LIMITS, withRasterWork } from '../images/raster-engine';
import { inspectRaster } from '../images/raster-header';
import { isolatedRaster, runImageTool } from '../native/image-tool';
import { profileOfAuthorizedRow } from '../commerce-analysis/sample';
import { recentlyUploaded } from '../assets/recent-uploads';
import { retouchAssets } from './retouch';
import { ownedReferenceMetadata } from '../commerce-analysis/owned-references';

const invalid = (message: string) =>
  new ApiRouteError({ code: 'bad_request', status: 400, retryable: false, message });
const expired = () =>
  new ApiRouteError({
    code: 'asset_expired',
    status: 410,
    retryable: false,
    message: '素材已过期或不属于当前会话，请重新上传。',
  });

export async function checkTransparentLogo(bytes: Uint8Array) {
  return withRasterWork(async () => {
    if (isolatedRaster()) {
      const meta = inspectRaster(bytes, { ...RASTER_LIMITS, maxBytes: MAX_UPLOAD_BYTES, expectedFormat: 'png' });
      return meta.hasAlpha && (await runImageTool('logo', bytes, meta, 1)).toString() === '1';
    }
    const { meta, pixels } = await decodeRaster(bytes, {
      ...RASTER_LIMITS,
      maxBytes: MAX_UPLOAD_BYTES,
      expectedFormat: 'png',
    });
    let visible = false,
      transparent = false;
    if (meta.hasAlpha)
      for (let i = 3; i < pixels.data.length; i += 4) {
        visible ||= pixels.data[i]! > 0;
        transparent ||= pixels.data[i]! < 255;
        if (visible && transparent) return true;
      }
    return false;
  });
}

/** Authorize before decoding. SQL locks the same upload IDs again in the write transaction. */
export async function authorizeCommercePlan(
  admin: SupabaseClient,
  userId: string,
  plan: CommercePlan,
  sessionId?: string,
  taskId?: string,
  ownerClient?: SupabaseClient,
) {
  const target = plan.retouch?.goal ?? plan;
  const guide = plan.retouch?.stage === 'accepted' ? plan.retouch.referenceId : undefined;
  try {
    if (plan.retouch)
      validateCommercePlan(target.brief, target.scene, target.slots, target.templateId, target.apparel);
    validateCommercePlan(plan.brief, plan.scene, plan.slots, plan.templateId, plan.apparel, plan.retouch);
  } catch (error) {
    throw invalid(error instanceof Error ? error.message : '请检查商品资料和图片设置。');
  }
  if (!sessionId && taskId) {
    // This table grants SELECT only to authenticated users under RLS.
    // The private storage client cannot be used for this lookup.
    if (!ownerClient) throw expired();
    const { data, error } = await ownerClient
      .from('commerce_tasks')
      .select('session_id')
      .eq('id', taskId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error)
      throw new ApiRouteError({
        status: 503,
        code: 'service_not_ready',
        retryable: true,
        message: '任务归属暂时无法核对，请刷新原任务。',
      });
    if (!data) throw expired();
    sessionId = data.session_id;
  }
  if (!sessionId) throw expired();
  const references = [
    ...(guide ? [{ id: guide, role: 'product' as const }] : []),
    ...target.brief.productReferenceIds.map((id) => ({ id, role: 'product' as const })),
    ...target.brief.styleReferenceIds.map((id) => ({ id, role: 'style' as const })),
  ];
  const rows = await ownedReferenceMetadata(
    admin,
    userId,
    { sessionId, references },
    MAX_UPLOAD_BYTES * references.length,
  ).catch((error: unknown) => {
    if (error instanceof ApiRouteError && error.retryable) throw error;
    throw expired();
  });
  retouchAssets(
    plan,
    rows.map((r) => r.row),
  );
  for (const input of target.editor?.direction?.inputs ?? []) {
    if (!input.profile) continue;
    const row = rows.find((r) => r.ref.id === input.id)?.row;
    if (!row) throw expired();
    const measured = await profileOfAuthorizedRow(admin, userId, row, input.region);
    // Compare only the measurements available when this reference was
    // observed. Never upgrade or mutate a paid snapshot in place.
    const comparable = {
      ...measured,
      geometry: input.profile.geometry && measured.geometry,
      upperArc: input.profile.upperArc && measured.upperArc,
      rimAboveColumn: input.profile.rimAboveColumn && measured.rimAboveColumn,
      marks: input.profile.marks && measured.marks,
      emphasis: input.profile.emphasis && measured.emphasis,
      edgeColors: input.profile.edgeColors && measured.edgeColors,
    };
    if (JSON.stringify(comparable) !== JSON.stringify(input.profile))
      throw invalid('原图或选区已变化，请刷新样品观察并重新确认。');
  }
  const logoId = target.apparel?.logoReferenceId;
  if (!logoId) return;
  const row = rows.find((entry) => entry.ref.id === logoId)?.row;
  if (!row || row.mime_type !== 'image/png') throw invalid('请上传带透明背景的 PNG Logo。');
  const local = recentlyUploaded(row);
  const { data, error } = local ? { data: local, error: null } : await admin.storage.from('uploads').download(row.storage_path);
  if (error || !data || !isReferenceSize(data.size)) throw expired();
  if (!(await checkTransparentLogo(new Uint8Array(await data.arrayBuffer())).catch((error: unknown) => {
    if (error instanceof ApiRouteError && error.retryable) throw error;
    return false;
  })))
    throw invalid('Logo 需要可见图案与透明背景，请检查 PNG。');
}

export function retiredTask(value: unknown) {
  if (!value || typeof value !== 'object') return false;
  const raw = value as { engine?: string; scene?: string };
  return (
    raw.engine === 'apparel-catalog' ||
    ['xhs-poster', 'social', 'style-reference', 'model'].includes(raw.scene ?? '')
  );
}

// The explicitly enabled pre-migration adapter changes only the stored scene.
// Every paid slot and all inputs still go through the existing task RPC.
export function storagePlan(plan: CommercePlan) {
  if (process.env.ZIMAGE_COMMERCE_LEGACY_STORAGE !== 'true' || !plan.apparel) return plan;
  if (plan.brief.productReferenceIds.length > 6) throw invalid('当前数据库升级前最多支持 6 张服装照片。');
  return { ...plan, scene: 'product-set', apparelStorageVersion: 1 };
}
// Read-only compatibility for isolated pre-migration trials. The old ledger
// carried the guide in its otherwise empty style list. Never apply this to
// untagged tasks, real background/style uploads, product references or logos.
const trialReceipt = z.looseObject({
  legacyGuideVersion: z.literal(1),
  scene: z.literal('product-set'),
  brief: z.looseObject({ styleReferenceIds: z.tuple([z.uuid()]) }),
  retouch: z.looseObject({
    stage: z.literal('accepted'),
    referenceId: z.uuid(),
    goal: z.looseObject({ brief: z.looseObject({ styleReferenceIds: z.array(z.uuid()).length(0) }) }),
  }),
});
export function readTask(value: unknown): CommerceTask {
  if (value && typeof value === 'object' && 'legacyGuideVersion' in value && value.legacyGuideVersion === 1) {
    const trial = trialReceipt.parse(value);
    if (trial.brief.styleReferenceIds[0] !== trial.retouch.referenceId)
      throw invalid('试用订单参考图不匹配。');
    value = { ...trial, brief: { ...trial.brief, styleReferenceIds: [] } };
  }
  // Old, schema-compatible tasks can still satisfy an owner-authorized export.
  // Hide them from the library and handle their deep links in TaskPage.
  if (value && typeof value === 'object' && 'engine' in value && value.engine === 'apparel-catalog')
    throw new ApiRouteError({
      status: 404,
      code: 'not_found',
      message: '原工具已下线，请返回工具目录。',
      retryable: false,
    });
  if (
    value &&
    typeof value === 'object' &&
    'apparelStorageVersion' in value &&
    value.apparelStorageVersion === 1 &&
    'scene' in value &&
    value.scene === 'product-set'
  )
    return commerceTaskSchema.parse({ ...value, scene: 'apparel-catalog' });
  return commerceTaskSchema.parse(value);
}

/** During pre-migration QA, supplement the owner-checked RPC response with
 * expiry data. Missing capability fields never imply permission to regenerate. */
export async function readLegacyAvailability(client: SupabaseClient, userId: string, task: CommerceTask) {
  if (
    process.env.ZIMAGE_COMMERCE_LEGACY_STORAGE !== 'true' ||
    (!task.editor && !task.apparel) ||
    task.referenceExpiresAt
  )
    return task;
  const guide = task.retouch?.stage === 'accepted' ? task.retouch.referenceId : undefined;
  const original = task.retouch?.goal.brief ?? task.brief;
  const refs = [...original.productReferenceIds, ...original.styleReferenceIds, ...(guide ? [guide] : [])];
  const items = task.runs.flatMap((run) => run.items);
  const [references, generations] = await Promise.all([
    client
      .from('reference_uploads')
      .select('id,status,write_state,upload_expires_at')
      .eq('user_id', userId)
      .eq('session_id', task.sessionId)
      .in('id', refs),
    items.length
      ? client
          .from('generations')
          .select(
            'id,asset_expires_at,provider_submission_state,generation_batches!inner(user_id,session_id)',
          )
          .eq('generation_batches.user_id', userId)
          .eq('generation_batches.session_id', task.sessionId)
          .in(
            'id',
            items.map((item) => item.generationId),
          )
      : null,
  ]);
  if (references.error || generations?.error) {
    throw new ApiRouteError({
      code: 'service_not_ready',
      status: 503,
      retryable: true,
      message: '素材状态暂时无法读取，请刷新原任务。',
    });
  }
  const uploads = new Map(references.data.map((u) => [u.id, u]));
  const images = new Map(generations?.data.map((g) => [g.id, g]));
  const referenceExpiresAt = Object.fromEntries(
    refs.map((id) => {
      const u = uploads.get(id);
      return [
        id,
        (u?.status === 'active' && u.write_state === 'ready' && u.upload_expires_at) ||
          new Date(0).toISOString(),
      ];
    }),
  );
  return {
    ...task,
    referenceExpiresAt,
    runs: task.runs.map((run) => ({
      ...run,
      items: run.items.map((item) => {
        const g = images.get(item.generationId);
        return {
          ...item,
          assetExpiresAt: g?.asset_expires_at ?? undefined,
          needsReview:
            (item.status !== 'succeeded' && g?.provider_submission_state === 'unknown') || item.needsReview,
        };
      }),
    })),
  };
}
