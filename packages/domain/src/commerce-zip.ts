/** ZIP32 uncompressed entries for already compressed photographs. No extra image recompression. */
export function zipEntryHeaders(name: string, size: number, offset: number, crc: number) {
  const encoded = new TextEncoder().encode(name);
  if (size > 0xffffffff || offset > 0xffffffff || encoded.length > 0xffff)
    throw Error('文件超出压缩包上限。');
  const local = new Uint8Array(30 + encoded.length),
    central = new Uint8Array(46 + encoded.length);
  const header = new DataView(local.buffer),
    entry = new DataView(central.buffer);
  header.setUint32(0, 0x04034b50, true);
  header.setUint16(4, 20, true);
  header.setUint16(6, 0x0800, true);
  header.setUint32(14, crc, true);
  header.setUint32(18, size, true);
  header.setUint32(22, size, true);
  header.setUint16(26, encoded.length, true);
  local.set(encoded, 30);
  entry.setUint32(0, 0x02014b50, true);
  entry.setUint16(4, 20, true);
  central.set(local.subarray(4, 30), 6);
  entry.setUint32(42, offset, true);
  central.set(encoded, 46);
  return { local, central };
}
export function* zipDirectory<T extends Uint8Array>(directory: T[], offset: number) {
  const size = directory.reduce((sum, entry) => sum + entry.length, 0);
  yield* directory;
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, directory.length, true);
  view.setUint16(10, directory.length, true);
  view.setUint32(12, size, true);
  view.setUint32(16, offset, true);
  yield end;
}
