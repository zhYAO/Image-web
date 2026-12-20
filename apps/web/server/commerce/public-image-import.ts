import { ApiRouteError } from '@/server/api-error';
import { MAX_UPLOAD_BYTES } from '@zimage/domain';
import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { validateReferenceUpload } from '@/server/assets/reference-upload-service';

// Node's BlockList treats IPv4 as IPv4-mapped IPv6 internally. Keep family
// checks separate so denying mapped IPv6 does not deny every public IPv4.
const blocked4 = new BlockList();
const blocked6 = new BlockList();
function invalidLink(message: string) {
  return new ApiRouteError({
    code: 'bad_request',
    status: 400,
    message,
    retryable: false,
    details: { field: 'url' },
  });
}
for (const [ip, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  blocked4.addSubnet(ip, bits, 'ipv4');
for (const [ip, bits] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['2001:db8::', 32],
  ['::ffff:0:0', 96],
  ['ff00::', 8],
  ['::', 96],
] as const)
  blocked6.addSubnet(ip, bits, 'ipv6');

export function assertPublicImportUrl(raw: string) {
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !url.hostname ||
    url.href.length > 2048
  )
    throw invalidLink('仅支持公开 HTTPS 商品链接。');
  if (isIP(url.hostname.replace(/^\[|\]$/g, ''))) throw invalidLink('请使用公开商品域名。');
  return url;
}
// Some local proxies synthesize only RFC 2544 benchmark addresses. Never
// connect to those. An operator can supply a public IPv4 for an exact host
// in development only. Keep the URL, TLS name and all address checks intact.
function developmentAddress(host: string, answers: { address: string; family: number }[]) {
  if (
    process.env.NODE_ENV !== 'development' ||
    process.env.ZIMAGE_DEPLOYMENT_ENV !== 'development' ||
    !process.env.ZIMAGE_DEV_IMPORT_ADDRESSES ||
    !answers.length ||
    !answers.every(({ address, family }) => family === 4 && /^198\.(18|19)\./.test(address))
  )
    return;
  const pins: unknown = JSON.parse(process.env.ZIMAGE_DEV_IMPORT_ADDRESSES);
  if (!pins || typeof pins !== 'object' || !Object.hasOwn(pins, host)) return;
  const address = (pins as Record<string, unknown>)[host];
  if (typeof address === 'string' && isIP(address) === 4) return { address, family: 4 };
}

async function publicAddress(host: string) {
  const answers = await lookup(host, { all: true, verbatim: true });
  const pin = developmentAddress(host, answers);
  const addresses = pin ? [pin] : answers;
  if (
    !addresses.length ||
    addresses.some((entry) =>
      entry.family === 4 ? blocked4.check(entry.address, 'ipv4') : blocked6.check(entry.address, 'ipv6'),
    )
  )
    throw invalidLink('商品链接无法安全访问，请上传参考图。');
  return addresses[0]!;
}
async function fetchPublic(
  url: URL,
  signal: AbortSignal,
  redirects = 0,
): Promise<{ bytes: Uint8Array; contentType: string; url: URL }> {
  if (redirects > 3) throw invalidLink('商品链接跳转过多，请上传参考图。');
  const address = await publicAddress(url.hostname);
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const call = httpsRequest(
      url,
      {
        signal,
        agent: false,
        family: address.family,
        timeout: 15_000,
        headers: {
          accept: 'text/html,image/png,image/jpeg,image/webp',
          'user-agent': 'ZImage-commerce-import/1.0',
        },
        lookup: (_host, _options, callback) => callback(null, address.address, address.family),
      },
      resolve,
    );
    call.on('error', reject);
    call.on('timeout', () => call.destroy(new Error('商品链接读取超时，请上传参考图。')));
    call.end();
  });
  if (
    response.statusCode &&
    response.statusCode >= 300 &&
    response.statusCode < 400 &&
    response.headers.location
  ) {
    response.destroy();
    return fetchPublic(
      assertPublicImportUrl(new URL(response.headers.location, url).href),
      signal,
      redirects + 1,
    );
  }
  const contentType = String(response.headers['content-type'] ?? '')
    .split(';')[0]!
    .trim()
    .toLowerCase();
  const maxBytes = contentType === 'text/html' ? 1_000_000 : MAX_UPLOAD_BYTES;
  if (response.statusCode !== 200 || Number(response.headers['content-length'] ?? 0) > maxBytes) {
    response.destroy();
    throw invalidLink('商品链接无法读取，请上传参考图。');
  }
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of response) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += bytes.length;
    if (length > maxBytes) {
      response.destroy();
      throw invalidLink('链接内容过大，请上传不超过 10 MB 的参考图。');
    }
    chunks.push(bytes);
  }
  return { bytes: Buffer.concat(chunks), contentType, url };
}

export async function importPublicProductImage(raw: string) {
  try {
    return await readProductImage(raw);
  } catch (error) {
    if (error instanceof ApiRouteError) throw error;
    throw invalidLink('无法读取此链接，请检查公开地址或手动上传参考图。');
  }
}

async function readProductImage(raw: string) {
  const signal = AbortSignal.timeout(30_000);
  const page = await fetchPublic(assertPublicImportUrl(raw), signal);
  let image = page;
  if (page.contentType === 'text/html') {
    const html = new TextDecoder().decode(page.bytes);
    const tags = html.match(/<meta\b[^>]*>/gi) ?? [];
    const tag = tags.find((value) =>
      /(?:property|name)\s*=\s*["'](?:og:image|twitter:image)["']/i.test(value),
    );
    const candidate = tag?.match(/content\s*=\s*["']([^"']+)["']/i)?.[1]?.replace(/&amp;/g, '&');
    if (!candidate) throw invalidLink('未找到公开商品图片，请保留链接并手动上传参考图。');
    const imageUrl = assertPublicImportUrl(new URL(candidate, page.url).href);
    image = await fetchPublic(imageUrl, signal);
  }
  const extension =
    image.contentType === 'image/jpeg'
      ? 'jpg'
      : image.contentType === 'image/png'
        ? 'png'
        : image.contentType === 'image/webp'
          ? 'webp'
          : undefined;
  if (!extension) throw invalidLink('链接未提供可用的 JPG、PNG 或 WebP 图片，请手动上传。');
  await validateReferenceUpload({
    bytes: image.bytes,
    mimeType: image.contentType,
    name: `imported-product.${extension}`,
    size: image.bytes.byteLength,
  });
  return {
    bytes: image.bytes,
    mimeType: image.contentType,
    name: `imported-product.${extension}`,
    sourceUrl: image.url.href,
    source: page.contentType === 'text/html' ? 'page' : 'image',
  };
}
