import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HttpWorkspaceGateway } from '@/gateways/http-workspace-gateway';
import { Reference } from '@/features/commerce/workbench/Fields';
import { originalBlob } from '@/features/commerce/workbench/sizing';
import { readReferenceBytes, referencePng, stubReferenceBitmap } from './reference-file-fixtures';

beforeEach(() => stubReferenceBitmap());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const png = new File([referencePng], 'top.png', { type: 'image/png' });
const ref = { file: png, name: png.name, mimeType: png.type, size: png.size };
const signed = 'https://private.invalid/sample';
const expiresAt = () => new Date(Date.now() + 3_600_000).toISOString();

function setup() {
  const url = vi.fn(() => 'blob:original');
  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = url;
    static revokeObjectURL = revoke;
  });
  const remote = vi.fn(async () => new Response(new Uint8Array([1])));
  vi.stubGlobal('fetch', remote);
  const id = crypto.randomUUID();
  const receipt = { id, name: png.name, size: png.size, mimeType: png.type, expiresAt: expiresAt(), width: 1, height: 1 };
  const api = vi.fn<typeof fetch>().mockImplementation(async (path) =>
    Response.json(path === '/api/uploads' ? receipt : { url: signed, expiresAt: expiresAt() }),
  );
  const { commerce: gateway } = new HttpWorkspaceGateway({ fetcher: api });
  const upload = () => gateway.upload(crypto.randomUUID(), ref, crypto.randomUUID());
  return { api, remote, gateway, upload, id, receipt, url, revoke };
}

it('uses the exact uploaded file after ownership checks for both preview and garment details, then releases the URL', async () => {
  const { api, remote, gateway, upload, id, url, revoke } = setup();
  await upload();
  const view = render(<Reference gateway={gateway} id={id} name="商品实拍" />);
  const image = await screen.findByRole('img');
  expect(image).toHaveAttribute('src', 'blob:original');
  expect(url).toHaveBeenCalledWith(png);
  expect(api.mock.calls.map(([path]) => path)).toEqual(['/api/uploads', '/api/references/' + id + '/asset-url']);
  expect(await readReferenceBytes(await originalBlob(gateway, id))).toEqual(referencePng);
  expect(remote).not.toHaveBeenCalled();
  view.unmount();
  expect(revoke).toHaveBeenCalledWith('blob:original');
  gateway.clearAssetCache();
  await originalBlob(gateway, id);
  expect(remote).toHaveBeenCalledTimes(1);
});

it('refreshes a damaged local preview once and does not reuse it for extraction', async () => {
  const { api, gateway, upload, id, revoke, remote } = setup();
  await upload();
  render(<Reference gateway={gateway} id={id} name="实拍" />);
  const image = await screen.findByRole('img');
  fireEvent.error(image);
  await waitFor(() => expect(screen.getByRole('img')).toHaveAttribute('src', signed));
  expect(revoke).toHaveBeenCalledWith('blob:original');
  await originalBlob(gateway, id);
  expect(remote).toHaveBeenCalledTimes(1);
  expect(api).toHaveBeenCalledTimes(3);
});

it('never displays local material when the server says it expired', async () => {
  const { api, remote, gateway, upload, id, url } = setup();
  await upload();
  api.mockResolvedValueOnce(Response.json({
    code: 'asset_expired', message: '已过期', retryable: false, correlationId: crypto.randomUUID(),
  }, { status: 410 }));
  render(<Reference gateway={gateway} id={id} name="照片" />);
  expect(await screen.findByText('已过期')).toBeVisible();
  expect(remote).not.toHaveBeenCalled();
  expect(url).not.toHaveBeenCalled();
});

it('does not revive bytes from an upload that completed across a sign-out', async () => {
  const { api, gateway, upload, receipt } = setup();
  api.mockImplementationOnce(async () => {
    gateway.clearAssetCache();
    return Response.json(receipt);
  });
  await expect(upload()).rejects.toThrow();
});

it.each(['size', 'type', 'expired'])('falls back to the verified remote original on %s mismatch', async (field) => {
  const { gateway, upload, receipt, remote } = setup();
  if (field === 'size') receipt.size++;
  if (field === 'type') receipt.mimeType = 'image/jpeg';
  if (field === 'expired') receipt.expiresAt = '2000-01-01T00:00:00Z';
  await originalBlob(gateway, await upload());
  expect(remote).toHaveBeenCalledTimes(1);
});
