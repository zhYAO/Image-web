import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { ESLint } from 'eslint';
import ts from 'typescript';
import { readImageDelivery } from '../apps/frontend/build/image-delivery.mjs';
import { readPinnedPublicImages, publicImageContract, verifyPublicImageSources } from '../apps/web/build/public-image-build.mjs';

test('the installer, runtime and paired build use the repository toolchain', () => {
  const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
  const node = readFileSync('.node-version', 'utf8').trim();
  const action = readFileSync('.github/actions/build-production-pair/action.yml', 'utf8');
  assert.equal(manifest.engines.node, '>=' + node);
  assert.equal(action.match(/^\s*node-version:\s*(\S+)/m)?.[1], node);
  assert.equal('pnpm@' + action.match(/^\s*version:\s*(\S+)/m)?.[1], manifest.packageManager);
});

test('every application and its tests are checked with strict indexed access', () => {
  for (const project of ['apps/web', 'apps/frontend', 'packages/domain']) {
    const config = ts.getParsedCommandLineOfConfigFile(resolve(project, 'tsconfig.json'), {}, {
      ...ts.sys, onUnRecoverableConfigFileDiagnostic: error => assert.fail(String(error.messageText)),
    });
    assert.deepEqual(config.errors.map(e => e.messageText), [], project);
    assert.equal(config.options.strict, true, project);
    assert.equal(config.options.noUncheckedIndexedAccess, true, project);
    assert.notEqual(config.options.strictNullChecks, false, project);
    assert.notEqual(config.options.noCheck, true, project);
    const dir = resolve(project, 'tests');
    const checked = new Set(config.fileNames);
    const tests = readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter(name => /\.[cm]?tsx?$/.test(name));
    assert.ok(tests.length, project);
    for (const name of tests) {
      const path = resolve(dir, name).replaceAll('\\', '/');
      assert.ok(checked.has(path), `Missing from typecheck: ${path}`);
    }
  }
});

test('Vite and Next ship exactly the same pinned public image bytes', async () => {
  const { manifestSha256 } = readPinnedPublicImages();
  const url = 'https://www.zimage.store/static-assets/' + manifestSha256;
  const images = publicImageContract(url);
  assert.deepEqual(readImageDelivery(undefined, url, '').files, images.files);
  await verifyPublicImageSources(resolve('apps/web/public'), images);
});

test('client and domain imports cannot reach privileged modules', async () => {
  const eslint = new ESLint();
  for (const [filePath, source] of [
    ['apps/frontend/src/page.ts', '../../web/server/route-context'],
    ['apps/web/features/a.ts', '@/lib/supabase/admin'],
    ['apps/web/store/a.ts', '../server/api-error'],
    ['apps/web/gateways/a.ts', '@supabase/supabase-js'],
    ['packages/domain/src/a.ts', 'node:fs'],
    ['packages/domain/src/a.ts', 'fs'],
    ['apps/frontend/src/a.ts', 'fs/promises'],
    ['apps/web/features/a.ts', 'path'],
  ]) {
    const [result] = await eslint.lintText(`import '${source}';`, { filePath });
    assert.ok(result.messages.some(m => m.ruleId === 'no-restricted-imports'), filePath);
  }
});

test('migration versions are unique and historical SQL is append-only on PRs', () => {
  const folder = 'supabase/migrations';
  const versions = new Set();
  for (const file of readdirSync(folder, { withFileTypes: true })) {
    if (!file.name.endsWith('.sql')) continue;
    assert.ok(file.isFile(), file.name);
    assert.match(file.name, /^\d{14}_.+\.sql$/);
    const version = file.name.slice(0, 14);
    assert.ok(!versions.has(version), 'Duplicate migration version ' + version);
    versions.add(version);
  }
  assert.ok(versions.size);
  const base = process.env.PR_BASE_SHA;
  if (!base && process.env.GITHUB_EVENT_NAME !== 'pull_request') return;
  assert.match(base, /^[a-f0-9]{40}$/);
  const changed = execFileSync('git', ['diff', '--no-renames', '--diff-filter=a', '--name-only',
    base, '--', folder + '/*.sql'], { encoding: 'utf8' });
  assert.equal(changed, '', 'Add a migration instead of changing existing SQL: ' + changed);
});
