import zlib from 'node:zlib';

/**
 * Tiny ZIP writer for test fixtures. Supports store/deflate, optional data
 * descriptors (like streaming uploaders such as upload-artifact use) and an
 * archive comment — the layouts the reader must handle.
 *
 * @param {{ name: string, data: string | Buffer }[]} entries
 * @param {{ method?: 'store'|'deflate', dataDescriptor?: boolean, comment?: string }} [opts]
 */
export function makeZip(entries, opts = {}) {
  const method = opts.method === 'store' ? 0 : 8;
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name);
    const raw = Buffer.from(entry.data);
    const isDir = entry.name.endsWith('/');
    const comp = isDir ? Buffer.alloc(0) : method === 0 ? raw : zlib.deflateRawSync(raw);
    const crc = isDir ? 0 : zlib.crc32(raw);
    const flags = opts.dataDescriptor ? 0x08 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    if (!opts.dataDescriptor) {
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(comp.length, 18);
      local.writeUInt32LE(isDir ? 0 : raw.length, 22);
    }
    local.writeUInt16LE(nameBuf.length, 26);
    const parts = [local, nameBuf, comp];
    if (opts.dataDescriptor) {
      const dd = Buffer.alloc(16);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(crc, 4);
      dd.writeUInt32LE(comp.length, 8);
      dd.writeUInt32LE(raw.length, 12);
      parts.push(dd);
    }
    const entryBuf = Buffer.concat(parts);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(20, 4);
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(flags, 8);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(isDir ? 0 : raw.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([cen, nameBuf]));

    chunks.push(entryBuf);
    offset += entryBuf.length;
  }

  const cd = Buffer.concat(central);
  const commentBuf = Buffer.from(opts.comment ?? '');
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(commentBuf.length, 20);
  return Buffer.concat([...chunks, cd, eocd, commentBuf]);
}
