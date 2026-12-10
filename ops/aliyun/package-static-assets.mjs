import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, open, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { inspectRaster } from '../../apps/web/server/images/raster-header.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicImageContract, verifyPublicImageSources } from '../../apps/web/build/public-image-build.mjs';

// Offline asset packager: sources and the output parent must remain unchanged during a run.
// The exclusive sibling lock coordinates this CLI only. Node's rename is atomic, but
// does not provide RENAME_NOREPLACE against uncooperative concurrent filesystem writers.
const mimeTypes = new Map([
  ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'],
  ['.json', 'application/json'], ['.md', 'text/markdown'], ['.txt', 'text/plain'],
]);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function safePath(value) {
  if (typeof value !== 'string' || !value || path.posix.isAbsolute(value) || path.win32.isAbsolute(value) ||
      value.split('/').some(part => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(part) || part === '.' || part === '..'))
    throw new Error(`Unsafe asset path: ${value}`);
  return value;
}
function contains(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}
async function noSymlinkAncestors(target) {
  const absolute = path.resolve(target);
  let current = path.parse(absolute).root;
  for (const part of absolute.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const stat = await lstat(current);
    if (stat.isSymbolicLink()) throw new Error(`Symlink input or output ancestor: ${current}`);
    if (!stat.isDirectory()) throw new Error(`Expected directory: ${current}`);
  }
}
async function mustNotExist(target) {
  try { await lstat(target); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  throw new Error(`Output already exists: ${target}`);
}
async function checkedRead(target) {
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    if (!before.isFile()) throw new Error(`Expected regular source file: ${target}`);
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (before.size !== bytes.length || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs)
      throw new Error(`Source changed while reading: ${target}`);
    return bytes;
  } finally { await handle.close(); }
}
async function walk(directory, prefix = '') {
  const stat = await lstat(directory);
  if (stat.isSymbolicLink()) throw new Error(`Symlink source: ${directory}`);
  if (!stat.isDirectory()) throw new Error(`Expected source directory: ${directory}`);
  const files = [];
  for (const name of (await readdir(directory)).sort()) {
    const relative = safePath(prefix ? `${prefix}/${name}` : name);
    const full = path.join(directory, name), entry = await lstat(full);
    if (entry.isSymbolicLink()) throw new Error(`Symlink source: ${full}`);
    if (entry.isDirectory()) files.push(...await walk(full, relative));
    else if (entry.isFile()) files.push(relative);
    else throw new Error(`Unsupported source file type: ${full}`);
  }
  return files;
}
async function setPublishedModes(directory) {
  for (const name of await readdir(directory)) {
    const target = path.join(directory, name), stat = await lstat(target);
    if (stat.isDirectory()) await setPublishedModes(target);
    else if (stat.isFile()) await chmod(target, 0o644);
    else throw new Error(`Unsupported staged file type: ${target}`);
  }
  // Explicit chmod is required: mkdir/writeFile modes are restricted by umask.
  // This tree is newly created staging output; source and existing paths are untouched.
  await chmod(directory, 0o755);
}
function provenanceFor(file, publicPaths) {
  let directory = path.posix.dirname(file);
  while (true) {
    const found = ['manifest.json', 'README.md'].map(name => directory === '.' ? name : `${directory}/${name}`)
      .filter(candidate => candidate !== file && publicPaths.has(candidate));
    if (found.length) return found;
    if (directory === '.') return [];
    directory = path.posix.dirname(directory);
  }
}
async function packageAssets(project, output, modelOnly) {
  const images = process.env.ZIMAGE_PUBLIC_IMAGE_BASE_URL ? publicImageContract(process.env.ZIMAGE_PUBLIC_IMAGE_BASE_URL) : undefined;
  if (modelOnly && !images) throw new Error('Model-only assets require an independent pinned public image contract');
  if (contains(project, output) || contains(output, project)) throw new Error('Output and project paths overlap');
  await noSymlinkAncestors(project);
  const publicRoot = path.join(project, 'apps/web/public');
  await noSymlinkAncestors(publicRoot);
  await noSymlinkAncestors(path.dirname(output));
  await mustNotExist(output);
  const lock = path.join(path.dirname(output), `.${path.basename(output)}.static-assets.lock`);
  await mkdir(lock, { mode: 0o700 }); // EEXIST rejects cooperating concurrent runs; never remove another run's lock.
  let stage;
  try {
    await mustNotExist(output);
    const policy = JSON.parse(await checkedRead(fileURLToPath(new URL('./release-public-policy.json', import.meta.url))));
    const excluded = new Set(policy.excludedSourceFiles.map(safePath));
    // Any change to the exclusion list must be a deliberate policy edit, not a typo.
    if (excluded.size !== 4 || policy.excludedSourceFiles.length !== 4) throw new Error('Expected exactly four source exclusions');
    if (images) await verifyPublicImageSources(publicRoot, images);
    const imagePaths = new Set(images?.files.map(file => file.path));
    const publicFiles = (await walk(publicRoot)).filter(file => !excluded.has(file) && !imagePaths.has(file));
    const publicPaths = new Set(publicFiles), assets = [];
    for (const relative of publicFiles) {
      if (relative === 'asset-manifest.json' || relative === 'fonts' || relative.startsWith('fonts/'))
        throw new Error(`Reserved asset path: ${relative}`);
      const extension = path.posix.extname(relative), mime = mimeTypes.get(extension);
      if (!mime) throw new Error(`Unknown resource type: ${relative}`);
      const assetPath = safePath(relative);
      const bytes = await checkedRead(path.join(publicRoot, relative));
      const entry = { path: assetPath, kind: 'public', bytes: bytes.length, sha256: hash(bytes), mime };
      if (mime.startsWith('image/')) {
        const metadata = inspectRaster(bytes, { maxBytes: 64 * 1024 * 1024, maxEdge: 16384, maxPixels: 64_000_000 }); // No resize, encode or rotate.
        const expected = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp' }[extension];
        if (metadata.format !== expected || !metadata.width || !metadata.height) throw new Error(`Invalid image metadata: ${relative}`);
        Object.assign(entry, { width: metadata.width, height: metadata.height, hasAlpha: Boolean(metadata.hasAlpha), orientation: metadata.orientation === 1 ? null : metadata.orientation, blurDataURL: null });
      }
      const provenance = provenanceFor(relative, publicPaths);
      if (provenance.length) entry.provenance = provenance;
      assets.push({ entry, bytes });
    }
    assets.sort((a, b) => a.entry.path < b.entry.path ? -1 : a.entry.path > b.entry.path ? 1 : 0);
    const manifestBytes = Buffer.from(`${JSON.stringify({ schema: modelOnly ? 2 : 1, productionReady: false, ...(modelOnly ? { runtimeProfile: 'model-only-jsquash' } : {}), ...(images ? { publicImages: images } : {}), files: assets.map(asset => asset.entry) }, null, 2)}\n`);
    const manifestSha256 = hash(manifestBytes);
    stage = await mkdtemp(path.join(path.dirname(output), `.${path.basename(output)}.static-assets.tmp-`));
    const version = path.join(stage, manifestSha256);
    await mkdir(version);
    for (const asset of assets) {
      const destination = path.join(version, asset.entry.path);
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(destination, asset.bytes, { flag: 'wx', mode: 0o644 });
    }
    await writeFile(path.join(version, 'asset-manifest.json'), manifestBytes, { flag: 'wx', mode: 0o644 });
    // Read back every written byte before publishing the entire output in one rename.
    for (const { entry } of assets) {
      const bytes = await checkedRead(path.join(version, entry.path));
      if (bytes.length !== entry.bytes || hash(bytes) !== entry.sha256) throw new Error(`Written asset hash mismatch: ${entry.path}`);
    }
    if (hash(await checkedRead(path.join(version, 'asset-manifest.json'))) !== manifestSha256) throw new Error('Written manifest hash mismatch');
    await noSymlinkAncestors(path.dirname(output));
    await mustNotExist(output);
    await setPublishedModes(stage);
    await rename(stage, output);
    stage = undefined;
    const rawPublicBytes = assets.reduce((total, asset) => total + asset.entry.bytes, 0);
    return { productionReady: false, manifestSha256, versionDirectory: path.join(output, manifestSha256), files: assets.length,
      imageFiles: assets.filter(asset => asset.entry.mime.startsWith('image/')).length,
      rawPublicBytes, rawFontBytes: 0, rawManifestBytes: manifestBytes.length, rawTotalBytes: rawPublicBytes + manifestBytes.length,
      concurrency: 'Exclusive cooperative lock; uncooperative concurrent source/output changes are unsupported.' };
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true });
    await rm(lock, { recursive: true });
  }
}
function argumentsFor(argv) {
  const options = new Map();
  for (let index = 0; index < argv.length; index += 2) {
    const key = argv[index], value = argv[index + 1];
    if (!['--project', '--output', '--runtime-profile'].includes(key) || !value || value.startsWith('--') || options.has(key)) throw new Error('Usage: node package-static-assets.mjs [--project REPO] [--runtime-profile model-only-jsquash] --output NEW_DIRECTORY');
    options.set(key, value);
  }
  const modelOnly = options.get('--runtime-profile') === 'model-only-jsquash';
  if (options.has('--runtime-profile') && !modelOnly) throw new Error('Unsupported asset runtime profile');
  if (!options.has('--output')) throw new Error('--output NEW_DIRECTORY is required');
  return { modelOnly, project: path.resolve(options.get('--project') ?? fileURLToPath(new URL('../../', import.meta.url))), output: path.resolve(options.get('--output')) };
}
try {
  const { project, output, modelOnly } = argumentsFor(process.argv.slice(2));
  console.log(JSON.stringify(await packageAssets(project, output, modelOnly), null, 2));
} catch (error) {
  console.error(`Static asset package failed: ${error.message}`);
  process.exitCode = 1;
}
