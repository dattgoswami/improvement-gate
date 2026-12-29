/** File-based collectors: regex-count, file-size, file-count. */

import { gzipSync } from 'node:zlib';
import {
  CollectorError,
  resolveFiles,
  requireFiles,
  validatePathsOption,
  topFilesDetail,
} from './util.js';

const BINARY_SNIFF_BYTES = 8192;
const MAX_TEXT_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_FLAGS = /^[imsu]*$/;

export const regexCount = {
  optionKeys: ['path', 'paths', 'pattern', 'flags'],
  defaults: () => ({ direction: 'lower', unit: '', precision: 0 }),
  validate(cfg, addError) {
    validatePathsOption(cfg, addError);
    if (typeof cfg.pattern !== 'string' || cfg.pattern === '') {
      addError('"pattern" is required');
      return;
    }
    if (cfg.flags !== undefined && (typeof cfg.flags !== 'string' || !ALLOWED_FLAGS.test(cfg.flags))) {
      addError('"flags" may only contain the characters i, m, s, u');
      return;
    }
    try {
      new RegExp(cfg.pattern, (cfg.flags ?? '') + 'g');
    } catch (error) {
      addError(`invalid "pattern": ${error.message}`);
    }
  },
  async collect(cfg, io) {
    const re = new RegExp(cfg.pattern, (cfg.flags ?? '') + 'g');
    const perFile = new Map();
    let total = 0;
    for (const file of resolveFiles(cfg, io)) {
      const buffer = io.readBuffer(file);
      if (buffer === null) continue;
      if (buffer.length > MAX_TEXT_FILE_BYTES) {
        io.log.debug(`regex-count: skipping ${file} (larger than ${MAX_TEXT_FILE_BYTES} bytes)`);
        continue;
      }
      if (buffer.subarray(0, BINARY_SNIFF_BYTES).includes(0)) {
        io.log.debug(`regex-count: skipping ${file} (binary)`);
        continue;
      }
      let text = buffer.toString('utf8');
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
      let count = 0;
      for (const _ of text.matchAll(re)) count += 1;
      perFile.set(file, count);
      total += count;
    }
    return {
      value: total,
      detail: topFilesDetail(perFile, { noun: 'match(es)' }),
    };
  },
};

export const fileSize = {
  optionKeys: ['path', 'paths', 'gzip'],
  defaults: () => ({ direction: 'lower', unit: 'bytes', precision: 0 }),
  validate(cfg, addError) {
    validatePathsOption(cfg, addError);
    if (cfg.gzip !== undefined && typeof cfg.gzip !== 'boolean') {
      addError('"gzip" must be a boolean');
    }
  },
  async collect(cfg, io) {
    const files = requireFiles(cfg, io);
    const perFile = new Map();
    let total = 0;
    for (const file of files) {
      let size;
      if (cfg.gzip) {
        const buffer = io.readBuffer(file);
        if (buffer === null) continue;
        size = gzipSync(buffer, { level: 9 }).length;
      } else {
        const stats = io.stat(file);
        if (stats === null) continue;
        size = stats.size;
      }
      perFile.set(file, size);
      total += size;
    }
    return {
      value: total,
      detail:
        `${files.length} file(s)${cfg.gzip ? ', gzipped' : ''}\n\n` +
        (topFilesDetail(perFile, { noun: 'bytes' }) ?? ''),
    };
  },
};

export const fileCount = {
  optionKeys: ['path', 'paths'],
  defaults: () => ({ direction: undefined, unit: '', precision: 0 }),
  validate(cfg, addError) {
    validatePathsOption(cfg, addError);
  },
  async collect(cfg, io) {
    const files = resolveFiles(cfg, io);
    return { value: files.length };
  },
};

export { CollectorError };
