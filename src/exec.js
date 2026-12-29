/**
 * Small promise wrappers over child_process that never reject on non-zero
 * exit codes — callers get a uniform { code, stdout, stderr, timedOut }
 * result and decide what a failure means.
 */

import { execFile as _execFile, exec as _exec } from 'node:child_process';

const MAX_BUFFER = 16 * 1024 * 1024;

function normalize(error, stdout, stderr) {
  if (!error) {
    return { code: 0, stdout: stdout ?? '', stderr: stderr ?? '', timedOut: false, signal: null, spawnError: null };
  }
  if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    return {
      code: null,
      stdout: stdout ?? '',
      stderr: stderr ?? '',
      timedOut: false,
      signal: null,
      spawnError: `output exceeded the ${MAX_BUFFER / (1024 * 1024)}MB buffer limit`,
    };
  }
  const exitedWithCode = typeof error.code === 'number';
  const wasKilled = Boolean(error.killed || error.signal);
  return {
    code: exitedWithCode ? error.code : null,
    stdout: stdout ?? '',
    stderr: stderr ?? '',
    // `killed` means *we* killed it — for exec/execFile that is the timeout.
    timedOut: Boolean(error.killed && !exitedWithCode),
    signal: error.signal ?? null,
    spawnError: exitedWithCode || wasKilled ? null : error.message,
  };
}

/**
 * Run an executable directly (no shell). Used for git.
 *
 * @param {string} file
 * @param {string[]} args
 * @param {{ cwd?: string, timeoutMs?: number, env?: Record<string, string|undefined> }} [options]
 * @returns {Promise<{code: number|null, stdout: string, stderr: string, timedOut: boolean, spawnError?: string|null}>}
 */
export function execFileP(file, args, options = {}) {
  return new Promise((resolve) => {
    _execFile(
      file,
      args,
      {
        cwd: options.cwd,
        timeout: options.timeoutMs ?? 60_000,
        maxBuffer: MAX_BUFFER,
        env: options.env ?? process.env,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => resolve(normalize(error, stdout, stderr)),
    );
  });
}

/**
 * Run a command through the platform shell. Used by the `command` collector.
 *
 * @param {string} command
 * @param {{ cwd?: string, timeoutMs?: number, env?: Record<string, string|undefined> }} [options]
 * @returns {Promise<{code: number|null, stdout: string, stderr: string, timedOut: boolean, spawnError?: string|null}>}
 */
export function shellExec(command, options = {}) {
  return new Promise((resolve) => {
    _exec(
      command,
      {
        cwd: options.cwd,
        timeout: options.timeoutMs ?? 120_000,
        maxBuffer: MAX_BUFFER,
        env: options.env ?? process.env,
        encoding: 'utf8',
      },
      (error, stdout, stderr) => resolve(normalize(error, stdout, stderr)),
    );
  });
}
