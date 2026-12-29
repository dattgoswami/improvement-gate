/**
 * Filesystem/process access rooted at the working directory. Everything the
 * collectors and baseline code touch goes through this object, which keeps
 * them trivially testable against temp directories.
 */

import { readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { globWalk } from './glob.js';
import { shellExec, execFileP } from './exec.js';

/**
 * @param {string} cwd absolute working directory
 * @param {{ debug: (s: string) => void }} log
 */
export function makeIo(cwd, log) {
  const resolve = (rel) => path.resolve(cwd, rel);

  const swallowMissing = (error) => {
    if (error && (error.code === 'ENOENT' || error.code === 'EISDIR' || error.code === 'ENOTDIR')) {
      return null;
    }
    throw error;
  };

  return {
    cwd,
    log,
    resolve,

    /** @returns {string | null} BOM-stripped file contents, or null if missing */
    readText(rel) {
      try {
        let text = readFileSync(resolve(rel), 'utf8');
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
        return text;
      } catch (error) {
        return swallowMissing(error);
      }
    },

    /** @returns {Buffer | null} */
    readBuffer(rel) {
      try {
        return readFileSync(resolve(rel));
      } catch (error) {
        return swallowMissing(error);
      }
    },

    /** @returns {import('node:fs').Stats | null} */
    stat(rel) {
      try {
        return statSync(resolve(rel));
      } catch {
        return null;
      }
    },

    writeText(rel, text) {
      const target = resolve(rel);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, text);
    },

    /** @returns {string[]} sorted relative forward-slash paths */
    glob(patterns, options = {}) {
      return globWalk(cwd, patterns, options);
    },

    shellExec: (command, options = {}) =>
      shellExec(command, { ...options, cwd: options.cwd ?? cwd }),

    execFileP: (file, args, options = {}) =>
      execFileP(file, args, { ...options, cwd: options.cwd ?? cwd }),
  };
}
