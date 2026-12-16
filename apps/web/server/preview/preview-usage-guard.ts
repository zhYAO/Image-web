import { ApiRouteError } from '@/server/api-error';
import { reportServerError } from '@/server/observability';

export type PreviewOperation =
  | 'chat'
  | 'generation'
  | 'generation_recreate'
  | 'session_create'
  | 'session_delete'
  | 'session_update'
  | 'upload';

interface RpcError {
  code?: string;
  message?: string;
}

export interface PreviewUsageRpcClient {
  rpc(
    name: string,
    input?: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: RpcError | null; status?: number }>;
}

export interface PreviewUsageInput {
  bytes?: number;
  businessKey: string;
  correlationId: string;
  createsSession: boolean;
  operation: PreviewOperation;
  userId: string;
}

function usageFailure(error: RpcError | null) {
  const diagnostic = `${error?.code ?? ''} ${error?.message ?? ''}`;
  if (diagnostic.includes('preview_quota_exceeded')) {
    const messages: Record<string, string> = {
      write_hour: '本小时操作次数已达上限，请在下一个整点后再试。',
      upload_user_day: '今日图片上传已达上限，每天北京时间 08:00 重置。可以继续使用已上传的原图。',
      upload_global_day: '今日平台图片上传已达上限，每天北京时间 08:00 重置。可以继续使用已上传的原图。',
    };
    const reason = diagnostic.match(/preview_quota_exceeded:(write_hour|upload_user_day|upload_global_day)\b/)?.[1];
    return new ApiRouteError({
      code: 'quota_exceeded',
      message: (reason && messages[reason]) || '当前使用额度已用完，请在额度重置后重试。',
      retryable: false,
      status: 429,
    });
  }
  if (diagnostic.includes('feature_disabled:')) {
    return new ApiRouteError({
      code: 'provider_error',
      message: '该能力当前已由服务端关闭，请稍后重试。',
      retryable: true,
      status: 503,
    });
  }
  return new ApiRouteError({
    code: 'network',
    message: '暂时无法核验使用额度，请稍后重试。',
    retryable: true,
    status: 503,
  });
}

export function createPreviewUsageGuard(client: PreviewUsageRpcClient) {
  return {
    async commit(userId: string, businessKey: string) {
      const { data, error } = await client.rpc('commit_preview_usage', {
        p_business_key: businessKey,
        p_user_id: userId,
      });
      if (error || data !== true) throw usageFailure(error);
    },

    async release(userId: string, businessKey: string, correlationId: string) {
      const { data, error } = await client.rpc('release_preview_usage', {
        p_business_key: businessKey,
        p_correlation_id: correlationId,
        p_user_id: userId,
      });
      if (error || data !== true) throw usageFailure(error);
    },

    async reserve(input: PreviewUsageInput) {
      const args = {
        p_business_key: input.businessKey,
        p_bytes: input.bytes ?? 0,
        p_correlation_id: input.correlationId,
        p_creates_session: input.createsSession,
        p_operation: input.operation,
        p_user_id: input.userId,
      };
      // reserve_preview_usage serializes by owner and deduplicates business keys.
      // Only replay admission, never the protected mutation or a provider call.
      const reserve = () => client.rpc('reserve_preview_usage', args);
      let result = await reserve();
      if (result.error && [0, 502, 503, 504].includes(result.status ?? -1)
        && usageFailure(result.error).code === 'network') {
        await new Promise(resolve => setTimeout(resolve, 250));
        result = await reserve();
      }
      if (!result.error && result.data === true) return;
      const failure = usageFailure(result.error);
      if (failure.code === 'network') {
        // Never log the raw PostgREST error, which can contain request details.
        const reason = result.status === 0
          ? (result.error?.message?.startsWith('AbortError') ? 'timeout' : 'transport')
          : result.status ?? 'unknown';
        reportServerError(failure, {
          correlationId: input.correlationId,
          operation: `preview_usage_reserve_${input.operation}_${reason}`,
        });
      }
      throw failure;
    },
  };
}

export type PreviewUsageGuard = ReturnType<typeof createPreviewUsageGuard>;

export class PreviewUsageRetentionError extends Error {
  constructor(readonly originalError: unknown) {
    super('preview_usage_must_remain_reserved');
    this.name = 'PreviewUsageRetentionError';
  }
}

export async function withPreviewUsageReservation<T>(
  guard: PreviewUsageGuard,
  input: PreviewUsageInput,
  mutation: () => Promise<T>,
) {
  await guard.reserve(input);
  let result: T;
  try {
    result = await mutation();
  } catch (error: unknown) {
    if (error instanceof PreviewUsageRetentionError) throw error.originalError;
    try {
      await guard.release(input.userId, input.businessKey, input.correlationId);
    } catch {
      // The original mutation error is the actionable failure. A stale reservation
      // remains fail-safe and is removed by the bounded-retention cleanup.
    }
    throw error;
  }
  try {
    await guard.commit(input.userId, input.businessKey);
  } catch (error: unknown) {
    reportServerError(error, {
      correlationId: input.correlationId,
      operation: `preview_usage_commit_${input.operation}`,
    });
  }
  return result;
}
