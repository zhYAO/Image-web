import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

const network = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }));
vi.mock('node:dns/promises', () => ({ default: network, lookup: network.lookup }));
vi.mock('node:https', () => ({ default: network, request: network.request }));
import { importPublicProductImage } from '@/server/commerce/public-image-import';

const file = readFileSync('public/commerce/meitu-v1/clone-reference.webp');
const origin = 'https://shop.example.com';
const address = { address: '93.184.216.34', family: 4 };
function serve(type: string, bytes: Buffer, headers: Record<string, string> = {}, status = 200) {
  network.request.mockImplementationOnce((_url, options, complete) => {
    // Node asks for all addresses when family auto-selection is active. Pin
    // this request to the exact validated address, including on redirects.
    expect(options.family).toBe(4);
    expect(options.agent).toBe(false);
    const resolved = vi.fn();
    options.lookup('shop.example.com', {}, resolved);
    expect(resolved).toHaveBeenCalledWith(null, address.address, 4);
    return Object.assign(new EventEmitter(), {
      end: () =>
        complete(
          Object.assign(Readable.from([bytes]), {
            statusCode: status,
            headers: { 'content-type': type, 'content-length': String(bytes.length), ...headers },
          }),
        ),
    });
  });
}
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});
describe('T18 HTTPS import', () => {
  it('allows a public IPv4 image, including a direct link larger than the HTML parsing limit', async () => {
    network.lookup.mockResolvedValue([address]);
    serve('image/png', readFileSync('public/commerce/apparel-v2/source-hero.png'));
    const result = await importPublicProductImage(origin + '/item.png');
    expect(result).toMatchObject({ source: 'image', mimeType: 'image/png' });
    expect(result.bytes.length).toBeGreaterThan(1_000_000);
    expect(network.request).toHaveBeenCalledOnce();
  });
  it('rechecks the domain for each extracted image and reports page extraction separately', async () => {
    network.lookup.mockResolvedValue([address]);
    serve(
      'text/html; charset=utf-8',
      Buffer.from('<meta property="og:image" content="/photos/1?x=2&amp;y=3">'),
    );
    serve('image/webp', file);
    const image = await importPublicProductImage(origin + '/product');
    expect(image).toMatchObject({
      source: 'page',
      sourceUrl: origin + '/photos/1?x=2&y=3',
      mimeType: 'image/webp',
    });
    expect(network.lookup).toHaveBeenCalledTimes(2);
  });
  it('treats a direct image redirect as a direct link', async () => {
    network.lookup.mockResolvedValue([address]);
    serve('text/plain', Buffer.alloc(0), { location: '/photos/item.webp' }, 302);
    serve('image/webp', file);
    const result = await importPublicProductImage(origin + '/item');
    expect(result).toMatchObject({ source: 'image', sourceUrl: origin + '/photos/item.webp' });
  });
  it.each(['127.0.0.1', '10.0.0.7', '198.18.0.2', '::1', '::ffff:8.8.8.8', 'fc00::1'])(
    'refuses a mixed nonpublic DNS response %s',
    async (address2) => {
      network.lookup.mockResolvedValue([
        address,
        { address: address2, family: address2.includes(':') ? 6 : 4 },
      ]);
      await expect(importPublicProductImage(origin)).rejects.toMatchObject({
        code: 'bad_request',
        status: 400,
      });
      expect(network.request).not.toHaveBeenCalled();
    },
  );
  describe('local development with synthetic DNS', () => {
    const synthetic = { address: '198.19.0.5', family: 4 };
    function local(pin = address.address) {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('ZIMAGE_DEPLOYMENT_ENV', 'development');
      vi.stubEnv('ZIMAGE_DEV_IMPORT_ADDRESSES', JSON.stringify({ 'shop.example.com': pin }));
      network.lookup.mockResolvedValue([synthetic]);
    }
    it('keeps the original HTTPS hostname and pins only the configured address', async () => {
      local();
      serve('image/webp', file);
      expect(await importPublicProductImage(origin)).toMatchObject({ source: 'image' });
      expect(network.request.mock.calls[0]?.[0]?.hostname).toBe('shop.example.com');
    });
    it('cannot override public, mixed, empty or private answers', async () => {
      local('8.8.8.8');
      network.lookup
        .mockResolvedValueOnce([address])
        .mockResolvedValueOnce([synthetic, address])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ family: 4, address: '10.0.0.2' }]);
      serve('image/webp', file);
      await importPublicProductImage(origin);
      for (let i = 0; i < 3; i++)
        await expect(importPublicProductImage(origin)).rejects.toMatchObject({ status: 400 });
      expect(network.request).toHaveBeenCalledOnce();
    });
    it.each(['127.0.0.1', '198.18.0.5', '169.254.169.254', '::1', '8.8.8.8:8443', 'example.com'])(
      'never connects to an invalid pin %s',
      async (pin) => {
        local(pin);
        await expect(importPublicProductImage(origin)).rejects.toMatchObject({ status: 400 });
        expect(network.request).not.toHaveBeenCalled();
      },
    );
    it.each(['NODE_ENV', 'ZIMAGE_DEPLOYMENT_ENV'])('ignores pins when %s is production', async (key) => {
      local();
      vi.stubEnv(key, 'production');
      await expect(importPublicProductImage(origin)).rejects.toMatchObject({ status: 400 });
      expect(network.request).not.toHaveBeenCalled();
    });
    it('fails closed for bad configuration and revalidates every redirect host', async () => {
      local();
      serve('text/plain', Buffer.alloc(0), { location: 'https://cdn.shop.example.com/secret' }, 302);
      await expect(importPublicProductImage(origin)).rejects.toMatchObject({ status: 400 });
      expect(network.request).toHaveBeenCalledOnce();
      vi.stubEnv('ZIMAGE_DEV_IMPORT_ADDRESSES', '{');
      await expect(importPublicProductImage(origin)).rejects.toMatchObject({ status: 400 });
      expect(network.request).toHaveBeenCalledOnce();
    });
  });
  it('retains the page limit and maps DNS failures to a safe, actionable error', async () => {
    network.lookup.mockResolvedValueOnce([address]).mockRejectedValueOnce(new Error('private DNS trace'));
    serve('text/html', Buffer.alloc(1_000_001));
    await expect(importPublicProductImage(origin)).rejects.toMatchObject({
      code: 'bad_request',
      status: 400,
    });
    const failure = await importPublicProductImage(origin).catch((err: unknown) => err);
    expect(failure).toMatchObject({ code: 'bad_request', message: expect.stringContaining('上传') });
    expect(String(failure)).not.toContain('private DNS trace');
  });
});
