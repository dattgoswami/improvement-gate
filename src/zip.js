/**
 * Minimal, dependency-free ZIP reader — just enough to open a GitHub Actions
 * artifact (small, single-JSON-file archives). Parses the central directory,
 * supports store (0) and deflate (8), rejects encrypted and zip64 archives.
 */

import zlib from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const EOCD_MIN_SIZE = 22;
const ZIP64_MARKER = 0xffffffff;

function findEocd(buf) {
  const earliest = Math.max(0, buf.length - EOCD_MIN_SIZE - 65535);
  for (let pos = buf.length - EOCD_MIN_SIZE; pos >= earliest; pos--) {
    if (buf.readUInt32LE(pos) !== EOCD_SIG) continue;
    const commentLength = buf.readUInt16LE(pos + 20);
    if (pos + EOCD_MIN_SIZE + commentLength === buf.length) return pos;
  }
  return -1;
}

/**
 * List and extract every entry in a ZIP buffer.
 * @param {Buffer} buf
 * @returns {{ name: string, data: Buffer }[]}
 */
export function extractZip(buf) {
  if (buf.length < EOCD_MIN_SIZE) throw new Error('not a ZIP archive (too small)');
  const eocd = findEocd(buf);
  if (eocd === -1) throw new Error('not a ZIP archive (no end-of-central-directory record)');

  const totalEntries = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset === ZIP64_MARKER || totalEntries === 0xffff) {
    throw new Error('zip64 archives are not supported');
  }

  const entries = [];
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== CENTRAL_SIG) {
      throw new Error('corrupt ZIP: bad central directory entry');
    }
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const crc = buf.readUInt32LE(pos + 16);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLength = buf.readUInt16LE(pos + 28);
    const extraLength = buf.readUInt16LE(pos + 30);
    const commentLength = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLength);
    pos += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith('/')) continue; // directory entry
    if (flags & 0x1) throw new Error(`ZIP entry "${name}" is encrypted`);
    if (compressedSize === ZIP64_MARKER || uncompressedSize === ZIP64_MARKER || localOffset === ZIP64_MARKER) {
      throw new Error('zip64 archives are not supported');
    }
    if (method !== 0 && method !== 8) {
      throw new Error(`ZIP entry "${name}" uses unsupported compression method ${method}`);
    }

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_SIG) {
      throw new Error(`corrupt ZIP: bad local header for "${name}"`);
    }
    const localNameLength = buf.readUInt16LE(localOffset + 26);
    const localExtraLength = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    if (dataStart + compressedSize > buf.length) {
      throw new Error(`corrupt ZIP: entry "${name}" extends past end of archive`);
    }
    const raw = buf.subarray(dataStart, dataStart + compressedSize);
    const data = method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw);

    if (data.length !== uncompressedSize) {
      throw new Error(
        `corrupt ZIP: entry "${name}" inflated to ${data.length} bytes, expected ${uncompressedSize}`,
      );
    }
    if (typeof zlib.crc32 === 'function' && zlib.crc32(data) !== crc) {
      throw new Error(`corrupt ZIP: CRC mismatch for "${name}"`);
    }
    entries.push({ name, data });
  }
  return entries;
}
