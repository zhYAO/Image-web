import { describe, expect, it, vi } from 'vitest';
import { createClient } from '@supabase/supabase-js';

import {
  createPreviewUsageGuard,
  PreviewUsageRetentionError,
  withPreviewUsageReservation,
} from '@/server/preview/preview-usage-guard';

const userId = '00000000-0000-4000-8000-0000000000a1';
const correlationId = '10000000-0000-4000-8000-0000000000a1';

function rpcClient(result: { data: unknown; error: { code?: string; message?: string } | null }) {
  return { rpc: vi.fn().mockResolvedValue(result) };
}

describe('preview usage guard', () => {
  const chat = { businessKey: `credits:${correlationId}`, correlationId, createsSession: true, operation: 'chat', userId } as const;

  it('handles a dropped fetch through the installed Supabase SDK', async () => {
    const fetcher = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(Response.json(true));
    const client = createClient('https://example.invalid', 'test-key', {
      global: { fetch: fetcher },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    await expect(createPreviewUsageGuard(client).reserve(chat)).resolves.toBeUndefined();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0]![1].body).toBe(fetcher.mock.calls[1]![1].body);
  });

  it.each([0, 502, 503, 504])('retries only the same admission after a transport failure (%i)', async status => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: null, status, error: { message: 'network' } })
      .mockResolvedValue({ data: true, status: 200, error: null });
    const mutation = vi.fn().mockResolvedValue('ok');
    await expect(withPreviewUsageReservation(createPreviewUsageGuard({ rpc }), chat, mutation)).resolves.toBe('ok');
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['reserve_preview_usage', 'reserve_preview_usage', 'commit_preview_usage']);
    expect(rpc.mock.calls[0]).toEqual(rpc.mock.calls[1]);
    expect(mutation).toHaveBeenCalledTimes(1);
  });

  it('stops after one retry and keeps the model gated when the network is down', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, status: 0, error: { message: 'AbortError' } });
    const mutation = vi.fn();
    await expect(withPreviewUsageReservation(createPreviewUsageGuard({ rpc }), chat, mutation))
      .rejects.toMatchObject({ code: 'network', status: 503 });
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(mutation).not.toHaveBeenCalled();
  });

  it('maps an atomic database quota rejection to the existing HTTP 429 contract', async () => {
    const client = rpcClient({ data: null, error: { message: 'preview_quota_exceeded' } });
    const guard = createPreviewUsageGuard(client);

    await expect(guard.reserve({
      businessKey: `session:${correlationId}`,
      correlationId,
      createsSession: true,
      operation: 'session_create',
      userId,
    })).rejects.toMatchObject({ code: 'quota_exceeded', status: 429 });
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['write_hour', '下一个整点'],
    ['upload_user_day', '今日图片上传'],
    ['upload_global_day', '今日平台图片上传'],
  ])('distinguishes the %s limit from the account credit balance', async (metric, notice) => {
    const client = rpcClient({ data: null, error: { message: 'preview_quota_exceeded:' + metric } });
    await expect(createPreviewUsageGuard(client).reserve({
      businessKey: `session:${correlationId}`, correlationId, createsSession: true, operation: 'session_create', userId,
    })).rejects.toMatchObject({ status: 429, retryable: false, message: expect.stringContaining(notice) });
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it('maps disabled public-preview features to a fail-closed provider error', async () => {
    const client = rpcClient({ data: null, error: { message: 'feature_disabled:generation' } });
    const guard = createPreviewUsageGuard(client);

    await expect(guard.reserve({
      businessKey: `generation:${correlationId}`,
      correlationId,
      createsSession: false,
      operation: 'generation',
      userId,
    })).rejects.toMatchObject({ code: 'provider_error', status: 503 });
    expect(client.rpc).toHaveBeenCalledTimes(1);
  });

  it('releases a reservation when the protected mutation fails', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: true, error: null });
    const guard = createPreviewUsageGuard({ rpc });
    const failure = new Error('storage_failed');

    await expect(withPreviewUsageReservation(guard, {
      bytes: 1024,
      businessKey: `upload:${correlationId}`,
      correlationId,
      createsSession: false,
      operation: 'upload',
      userId,
    }, async () => { throw failure; })).rejects.toBe(failure);

    expect(rpc).toHaveBeenNthCalledWith(1, 'reserve_preview_usage', expect.objectContaining({
      p_bytes: 1024,
      p_operation: 'upload',
    }));
    expect(rpc).toHaveBeenNthCalledWith(2, 'release_preview_usage', {
      p_business_key: `upload:${correlationId}`,
      p_correlation_id: correlationId,
      p_user_id: userId,
    });
  });

  it('commits a reservation after the mutation succeeds', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: true, error: null });
    const guard = createPreviewUsageGuard({ rpc });

    await expect(withPreviewUsageReservation(guard, {
      businessKey: `write:${correlationId}`,
      correlationId,
      createsSession: false,
      operation: 'session_update',
      userId,
    }, async () => 'ok')).resolves.toBe('ok');

    expect(rpc).toHaveBeenNthCalledWith(2, 'commit_preview_usage', {
      p_business_key: `write:${correlationId}`,
      p_user_id: userId,
    });
  });

  it('returns durable work and retains usage when the commit response is unknown', async () => {
    const rpc = vi.fn()
      .mockResolvedValueOnce({ data: true, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'commit_connection_lost' } });
    const guard = createPreviewUsageGuard({ rpc });

    await expect(withPreviewUsageReservation(guard, {
      businessKey: `write:${correlationId}`,
      correlationId,
      createsSession: false,
      operation: 'session_update',
      userId,
    }, async () => 'durable-write')).resolves.toBe('durable-write');

    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).not.toHaveBeenCalledWith('release_preview_usage', expect.anything());
  });

  it('retains the reservation when compensating persistence cleanup fails', async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: true, error: null });
    const guard = createPreviewUsageGuard({ rpc });
    const failure = new Error('metadata_cleanup_failed');

    await expect(withPreviewUsageReservation(guard, {
      bytes: 1024,
      businessKey: `upload:${correlationId}`,
      correlationId,
      createsSession: false,
      operation: 'upload',
      userId,
    }, async () => {
      throw new PreviewUsageRetentionError(failure);
    })).rejects.toBe(failure);

    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
