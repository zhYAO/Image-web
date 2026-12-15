import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { apiErrorSchema } from '@zimage/domain';

const client = vi.hoisted(() => vi.fn(() => { throw new Error('unexpected service access'); }));
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: client }));
vi.mock('@/lib/supabase/admin', () => ({ createSupabaseAdminClient: client }));
vi.mock('@/server/observability', () => ({ reportServerError: vi.fn() }));

const retired = new Set([
  'POST creative-batches',
  'POST creative-batches/[id]',
  'POST internal/creative-batch-worker',
]);
const root = resolve('app/api');
const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
  .map(path => path.replaceAll('\\', '/')).filter(path => path.endsWith('/route.ts'));

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it.each([undefined, 'https://foreign.invalid'])('rejects Origin %s before any API mutation or service access', async origin => {
  vi.stubEnv('ZIMAGE_ALLOWED_ORIGINS', '');
  vi.stubGlobal('fetch', client);
  const id = crypto.randomUUID();
  let count = 0;
  for (const file of files) {
    const handlers = await import(/* @vite-ignore */ resolve(root, file));
    const path = file.slice(0, -'/route.ts'.length);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      if (!Object.hasOwn(handlers, method)) continue;
      const operation = `${method} ${path}`;
      const request = new Request(`https://shop.invalid/api/${path.replace('[id]', id)}`, {
        method, headers: origin ? { origin } : {}, body: '{}',
      });
      const response: Response = await handlers[method](request, { params: Promise.resolve({ id }) });
      expect(client, operation).not.toHaveBeenCalled();
      expect(response.headers.get('cache-control'), operation).toContain('no-store');
      if (retired.has(operation)) {
        expect(response.status, operation).toBe(410);
      } else {
        expect(response.status, operation).toBe(403);
        const error = apiErrorSchema.parse(await response.json());
        expect(error.code, operation).toBe('unauthorized');
        expect(error.correlationId, operation).toBe(response.headers.get('x-correlation-id'));
        count++;
      }
    }
  }
  expect(count).toBeGreaterThan(0);
});
