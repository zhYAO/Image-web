import { createHash } from 'node:crypto';
import { referenceUploadFieldsSchema, referenceUploadResponseSchema } from '@zimage/domain';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { ApiRouteError } from '@/server/api-error';
import { compensateReferenceWrite, referenceWriteIntent } from '@/server/assets/reference-promotion-service';
import { rememberUpload } from '@/server/assets/recent-uploads';
import { validateReferenceUpload } from '@/server/assets/reference-upload-service';
import { withUploadRequestBudget } from '@/server/assets/upload-request-budget';
import { reportServerError } from '@/server/observability';
import {
  createPreviewUsageGuard,
  withPreviewUsageReservation,
} from '@/server/preview/preview-usage-guard';
import { assertTrustedOrigin, executeRoute, requireVerifiedUserId } from '@/server/route-context';

export const runtime = 'nodejs';

async function refreshUploadSession(client: Awaited<ReturnType<typeof createSupabaseServerClient>>) {
  // This route deliberately bypasses Next's Proxy body buffering. Refresh
  // explicitly before RPC: supabase-js can discard getSession's refresh error
  // and send the publishable key instead, turning a dependency outage into 401.
  // Keep Proxy's error classification; the live RPC still authorizes the owner
  // and rejects confirmed missing/revoked sessions, even with a valid JWT.
  try {
    const { error } = await client.auth.getClaims();
    if (error && (error.name === 'AuthRetryableFetchError' || error.status === 0 || (error.status ?? 0) >= 500)) {
      throw error;
    }
  } catch {
    throw temporaryFailure('身份验证服务暂时不可用，请稍后重试。');
  }
}

export async function GET(request: Request) {
  return executeRoute(async () => {
    const userClient = await createSupabaseServerClient();
    await refreshUploadSession(userClient);
    const userId = await requireVerifiedUserId(userClient);
    const sessionId = z.uuid().parse(new URL(request.url).searchParams.get('sessionId'));
    const ownership = await userClient.from('sessions').select('id').eq('id', sessionId).eq('user_id', userId).eq('status', 'active').maybeSingle();
    if (ownership.error) throw temporaryFailure('暂时无法验证会话，请稍后重试。');
    if (!ownership.data) throw new ApiRouteError({ code: 'not_found', message: '会话不存在或无权访问。', retryable: false, status: 404 });
    const existing = await userClient.from('reference_uploads').select('id', { count: 'exact', head: true }).eq('session_id', sessionId).eq('user_id', userId).or('status.eq.active,write_state.eq.pending');
    if (existing.error) throw temporaryFailure('暂时无法验证参考图数量，请稍后重试。');
    return NextResponse.json({ count: existing.count ?? 0, limit: 64 }, { headers: { 'cache-control': 'private, no-store' } });
  });
}

function temporaryFailure(message: string) {
  return new ApiRouteError({ code: 'network', message, retryable: true, status: 503 });
}

// A browser can lose the response after Storage has committed. A per-draft
// namespace plus the actual payload makes recovery independent of which API
// process serves it. The client never chooses a row ID or a Storage path.
function referenceId(owner: string, session: string, group: string, file: File, bytes: Uint8Array) {
  const hash = createHash('sha256')
    .update(JSON.stringify(['reference-v1', owner, session, group, file.name, file.type, file.size]))
    .update(bytes).digest();
  // RFC 9562 UUIDv8, with 122 bits from the scoped digest.
  hash[6] = (hash[6]! & 0x0f) | 0x80;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const hex = hash.toString('hex', 0, 16);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export async function POST(request: Request) {
  return executeRoute(async (correlationId) => {
    assertTrustedOrigin(request);
    return withUploadRequestBudget(request, async (budget) => {
      const userClient = await createSupabaseServerClient();
      await refreshUploadSession(userClient);
      const userId = await requireVerifiedUserId(userClient);
      const formData = await budget.formData();
      const file = formData.get('file');
      const { sessionId, uploadGroupId } = referenceUploadFieldsSchema.parse({
        sessionId: formData.get('sessionId'), uploadGroupId: formData.get('uploadGroupId') ?? undefined,
      });
      if (!(file instanceof File)) {
        throw new ApiRouteError({
          code: 'bad_request',
          details: { field: 'file' },
          message: '请选择一张参考图。',
          retryable: false,
          status: 400,
        });
      }

      const [ownership, existing] = await Promise.all([
        userClient.from('sessions').select('id').eq('id', sessionId)
          .eq('user_id', userId).eq('status', 'active').maybeSingle(),
        userClient.from('reference_uploads')
          .select('id,status,write_state,upload_expires_at', { count: 'exact', head: !uploadGroupId })
          .eq('session_id', sessionId).eq('user_id', userId)
          .or('status.eq.active,write_state.eq.pending'),
      ]);
      if (ownership.error) throw temporaryFailure('暂时无法验证会话，请稍后重试。');
      if (!ownership.data) {
        throw new ApiRouteError({
          code: 'not_found',
          message: '会话不存在或无权访问。',
          retryable: false,
          status: 404,
        });
      }

      if (existing.error) throw temporaryFailure('暂时无法验证参考图数量，请稍后重试。');
      const bytes = await budget.fileBytes(file);
      const uploadId = uploadGroupId ? referenceId(userId, sessionId, uploadGroupId, file, bytes) : crypto.randomUUID();
      const previous = uploadGroupId && existing.data?.find(row => row.id === uploadId);
      if (!previous && (existing.count ?? 0) >= 64) {
        throw new ApiRouteError({
          code: 'bad_request',
          details: { field: 'file' },
          message: '每个会话最多保留 64 张有效参考图。',
          retryable: false,
          status: 400,
        });
      }

      const metadata = await validateReferenceUpload({
        bytes,
        mimeType: file.type,
        name: file.name,
        size: file.size,
      });
      if (previous) {
        if (previous.status !== 'active' || previous.write_state !== 'ready' ||
          !(Date.parse(previous.upload_expires_at) > Date.now())) {
          throw temporaryFailure('参考图尚未就绪或已过期，请检查原图后再试。');
        }
        return NextResponse.json(referenceUploadResponseSchema.parse({
          expiresAt: previous.upload_expires_at, height: metadata.height, id: uploadId,
          mimeType: file.type, name: file.name, size: file.size, width: metadata.width,
        }), { status: 201 });
      }
      const storagePath = `${userId}/${sessionId}/references/${uploadId}/reference.${metadata.extension}`;
      const admin = createSupabaseAdminClient();
      return withPreviewUsageReservation(createPreviewUsageGuard(admin), {
        bytes: file.size,
        businessKey: `upload:${correlationId}`,
        correlationId,
        createsSession: false,
        operation: 'upload',
        userId,
      }, async () => {
        const persisted = await admin
          .from('reference_uploads')
          .insert({
            status: 'expired',
            height: metadata.height,
            id: uploadId,
            mime_type: file.type,
            original_filename: file.name,
            session_id: sessionId,
            size_bytes: file.size,
            storage_path: storagePath,
            user_id: userId,
            width: metadata.width,
          })
          .select('id,original_filename,mime_type,size_bytes,width,height,upload_expires_at')
          .single();
        if (persisted.error || !persisted.data) {
          throw temporaryFailure('参考图元数据保存失败，请稍后重试。');
        }

        try {
          await referenceWriteIntent(admin, userId, uploadId, 'register');
        } catch (error) {
          // No Storage call has happened. Metadata can safely be removed even if
          // registration committed but its response was lost; its intent survives.
          await admin.from('reference_uploads').delete().eq('id', uploadId).eq('user_id', userId);
          throw error;
        }
        let stage: 'upload' | 'finalize' = 'upload';
        try {
          const uploaded = await admin.storage.from('uploads').upload(storagePath, bytes, {
            cacheControl: '3600', contentType: file.type, upsert: false,
          });
          if (uploaded.error) throw uploaded.error;
          stage = 'finalize';
          await referenceWriteIntent(admin, userId, uploadId, 'finalize');
        } catch (error) {
          const cause = error && typeof error === 'object' && 'originalError' in error ? error.originalError : error;
          const timedOut = stage === 'upload' && cause instanceof Error && cause.name === 'AbortError';
          reportServerError(cause, { correlationId, operation: timedOut ? 'reference_upload_timeout' : `reference_${stage}` });
          const message = timedOut ? '参考图上传超时，请检查网络或压缩图片后重试。'
            : stage === 'upload' ? '参考图上传失败，请稍后重试。' : '暂时无法确认参考图保存状态，请稍后重试。';
          await compensateReferenceWrite(admin, userId, uploadId, storagePath,
            temporaryFailure(message));
        }

        if (uploadGroupId && persisted.data.id === uploadId) {
          rememberUpload({
            user_id: userId, session_id: sessionId, id: uploadId, storage_path: storagePath,
            size_bytes: persisted.data.size_bytes, mime_type: persisted.data.mime_type,
            upload_expires_at: persisted.data.upload_expires_at,
          }, file);
        }
        return NextResponse.json(referenceUploadResponseSchema.parse({
          expiresAt: persisted.data.upload_expires_at,
          height: persisted.data.height,
          id: persisted.data.id,
          mimeType: persisted.data.mime_type,
          name: persisted.data.original_filename,
          size: persisted.data.size_bytes,
          width: persisted.data.width,
        }), { status: 201 });
      });
    });
  });
}
