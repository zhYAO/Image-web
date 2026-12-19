import { it, expect } from 'vitest';
import { freeImages, groupBySession, type LibraryBatch } from '@zimage/domain';
import { zipEntryHeaders, zipDirectory } from '@zimage/domain';
import { crc32 } from 'node:zlib';
const id = () => crypto.randomUUID();

it('T12 excludes commerce by batch or generation before grouping mixed and paged sessions', () => {
  const sessionId = id();
  const batch = (count: number, sid = sessionId, createdAt = '2026-11-11'): LibraryBatch => ({
    sessionId: sid,
    id: id(),
    createdAt,
    images: Array.from({ length: count }, () => ({ id: id(), expired: false })),
  });
  const first = batch(3);
  const paid = batch(2);
  const recent = batch(4, sessionId, '2026-12-19');
  const other = batch(1, id(), '2026-12-01');
  const excluded = [
    { batchId: paid.id, generationId: paid.images[0]!.id },
    { batchId: id(), generationId: first.images[1]!.id },
  ];
  const page1 = freeImages([first, paid], excluded);
  const page2 = freeImages([recent, other], excluded);
  expect(page1).toHaveLength(1);
  expect(page1[0]!.images).toEqual([first.images[0], first.images[2]]);
  const groups = groupBySession([...page1, ...page2, ...page1]);
  expect(groups).toHaveLength(2);
  expect(groups[0]?.images).toHaveLength(6);
  expect(groups[0]?.turns).toBe(2);
  expect(groups[0]?.images.slice(0, 3)).toEqual(recent.images.slice(0, 3));
});
it('T12 retains all-expired summaries and drops batches with no successful images', () => {
  const sessionId = id();
  expect(groupBySession([{ id: id(), sessionId, createdAt: '2026-11-03', images: [] }])).toHaveLength(0);
  const images = [{ id: id(), expired: true }];
  expect(groupBySession([{ id: id(), sessionId, createdAt: '2026-11-03', images }])[0]?.images).toEqual(
    images,
  );
});
it('T07 shares UTF-8 ZIP record layout between mixed browser and server export', () => {
  const data = Buffer.from('size');
  const { local, central } = zipEntryHeaders('02-尺码.png', data.length, 0, crc32(data));
  const buffer = Buffer.concat([local, data, ...zipDirectory([central], local.length + data.length)]);
  expect(buffer.readUInt32LE(14)).toBe(crc32(data));
  expect(buffer.readUInt32LE(local.length + data.length + 16)).toBe(crc32(data));
  expect(buffer.readUInt32LE(buffer.length - 6)).toBe(local.length + data.length);
  expect(buffer.readUInt16LE(buffer.length - 12)).toBe(1);
});
