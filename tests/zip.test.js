import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractZip } from '../src/zip.js';
import { makeZip } from './helpers/zipwrite.js';

const FILES = [
  { name: 'baseline.json', data: '{"version":1,"metrics":{"x":{"value":3}}}' },
  { name: 'notes.txt', data: 'hello world '.repeat(100) },
];

test('roundtrip: deflate', () => {
  const entries = extractZip(makeZip(FILES));
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, 'baseline.json');
  assert.equal(entries[0].data.toString(), FILES[0].data);
  assert.equal(entries[1].data.toString(), FILES[1].data);
});

test('roundtrip: store', () => {
  const entries = extractZip(makeZip(FILES, { method: 'store' }));
  assert.equal(entries[1].data.toString(), FILES[1].data);
});

test('roundtrip: data descriptors (streaming writers)', () => {
  const entries = extractZip(makeZip(FILES, { dataDescriptor: true }));
  assert.equal(entries[0].data.toString(), FILES[0].data);
});

test('roundtrip: archive comment does not break EOCD scan', () => {
  const entries = extractZip(makeZip(FILES, { comment: 'PK\x05\x06 sneaky comment' }));
  assert.equal(entries.length, 2);
});

test('directory entries are skipped', () => {
  const entries = extractZip(makeZip([{ name: 'dir/', data: '' }, ...FILES]));
  assert.deepEqual(entries.map((e) => e.name), ['baseline.json', 'notes.txt']);
});

test('rejects garbage, encryption and corruption', () => {
  assert.throws(() => extractZip(Buffer.from('definitely not a zip file, no sig')), /not a ZIP/);
  assert.throws(() => extractZip(Buffer.alloc(4)), /too small/);

  const encrypted = makeZip(FILES);
  // set the encryption bit in the first central-directory entry
  const cdOffset = encrypted.readUInt32LE(encrypted.length - 22 + 16);
  encrypted.writeUInt16LE(0x1, cdOffset + 8);
  assert.throws(() => extractZip(encrypted), /encrypted/);

  const corrupt = makeZip([FILES[0]]);
  const dataStart = 30 + 'baseline.json'.length;
  corrupt[dataStart] ^= 0xff; // flip a byte in the compressed stream
  assert.throws(() => extractZip(corrupt));
});
