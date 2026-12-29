/**
 * The `command` collector — the universal escape hatch. Runs a shell command
 * in the job (no additional privileges: it is the same shell your workflow
 * already has) and parses a number from its stdout.
 */

import { CollectorError, jsonSelect, parseSelect, toFiniteNumber } from './util.js';

const STDERR_TAIL = 300;

export const command = {
  optionKeys: ['command', 'parse', 'select', 'extract', 'timeoutMs', 'ignoreExitCode'],
  defaults: () => ({ direction: undefined, unit: '', precision: 4 }),
  validate(cfg, addError) {
    if (typeof cfg.command !== 'string' || cfg.command.trim() === '') {
      addError('"command" is required');
    }
    validateParse(cfg, addError);
    if (cfg.timeoutMs !== undefined && (!Number.isInteger(cfg.timeoutMs) || cfg.timeoutMs <= 0)) {
      addError('"timeoutMs" must be a positive integer');
    }
    if (cfg.ignoreExitCode !== undefined && typeof cfg.ignoreExitCode !== 'boolean') {
      addError('"ignoreExitCode" must be a boolean');
    }
  },
  async collect(cfg, io) {
    const timeoutMs = cfg.timeoutMs ?? 120_000;
    const result = await io.shellExec(cfg.command, { timeoutMs });
    if (result.spawnError) {
      throw new CollectorError(`command failed: ${result.spawnError}`);
    }
    if (result.timedOut) {
      throw new CollectorError(`command timed out after ${timeoutMs}ms`);
    }
    if (result.code === null) {
      throw new CollectorError(`command was killed${result.signal ? ` by ${result.signal}` : ''}`);
    }
    if (result.code !== 0 && !cfg.ignoreExitCode) {
      const tail = (result.stderr || result.stdout).trim().slice(-STDERR_TAIL);
      throw new CollectorError(
        `command exited with code ${result.code}${tail ? `: ${tail}` : ''} ` +
          '(set "ignoreExitCode": true if a non-zero exit is expected)',
      );
    }

    if ((cfg.parse ?? 'number') === 'json') {
      let parsed;
      try {
        parsed = JSON.parse(result.stdout);
      } catch (error) {
        throw new CollectorError(
          `command stdout is not valid JSON: ${error.message} (stdout starts: ${JSON.stringify(result.stdout.slice(0, 120))})`,
        );
      }
      const value = jsonSelect(parsed, cfg.select);
      if (value === undefined) {
        throw new CollectorError(`select "${cfg.select}" matched nothing in command output`);
      }
      return { value: toFiniteNumber(value, `select "${cfg.select}" in command output`) };
    }

    let text = result.stdout;
    if (cfg.extract !== undefined) {
      const match = new RegExp(cfg.extract).exec(text);
      if (!match) {
        throw new CollectorError(
          `extract pattern ${JSON.stringify(cfg.extract)} did not match command output ` +
            `(stdout starts: ${JSON.stringify(text.slice(0, 120))})`,
        );
      }
      text = match[1] ?? match[0];
    }
    return {
      value: toFiniteNumber(text.trim(), 'command output'),
    };
  },
};

function validateParse(cfg, addError) {
  const parse = cfg.parse ?? 'number';
  if (parse !== 'number' && parse !== 'json') {
    addError('"parse" must be "number" or "json"');
    return;
  }
  if (parse === 'json') {
    if (typeof cfg.select !== 'string' || cfg.select.trim() === '') {
      addError('"select" is required when parse is "json"');
    } else {
      try {
        parseSelect(cfg.select);
      } catch (error) {
        addError(error.message);
      }
    }
    if (cfg.extract !== undefined) addError('"extract" only applies when parse is "number"');
  } else {
    if (cfg.select !== undefined) addError('"select" only applies when parse is "json"');
    if (cfg.extract !== undefined) {
      if (typeof cfg.extract !== 'string' || cfg.extract === '') {
        addError('"extract" must be a non-empty regex string');
      } else {
        try {
          new RegExp(cfg.extract);
        } catch (error) {
          addError(`invalid "extract" regex: ${error.message}`);
        }
      }
    }
  }
}
