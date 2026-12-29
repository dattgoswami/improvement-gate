/** Report-file collectors: eslint-json, junit, json-value. */

import {
  CollectorError,
  requireFiles,
  validatePathsOption,
  validateChoice,
  jsonSelect,
  parseSelect,
  toFiniteNumber,
  topFilesDetail,
} from './util.js';

export const eslintJson = {
  optionKeys: ['path', 'field'],
  defaults: () => ({ direction: 'lower', unit: '', precision: 0 }),
  validate(cfg, addError) {
    if (typeof cfg.path !== 'string' || cfg.path.trim() === '') {
      addError('"path" is required (an `eslint --format json --output-file ...` report)');
    }
    validateChoice(cfg.field, ['errors', 'warnings', 'problems'], 'field', addError);
  },
  async collect(cfg, io) {
    const text = io.readText(cfg.path);
    if (text === null) throw new CollectorError(`file not found: ${cfg.path}`);
    let results;
    try {
      results = JSON.parse(text);
    } catch (error) {
      throw new CollectorError(`could not parse ${cfg.path} as JSON: ${error.message}`);
    }
    if (!Array.isArray(results)) {
      throw new CollectorError(`${cfg.path} is not an ESLint JSON report (expected an array)`);
    }
    const field = cfg.field ?? 'errors';
    const perFile = new Map();
    let total = 0;
    for (const result of results) {
      const errors = Number(result?.errorCount) || 0;
      const warnings = Number(result?.warningCount) || 0;
      const count = field === 'errors' ? errors : field === 'warnings' ? warnings : errors + warnings;
      if (typeof result?.filePath === 'string') perFile.set(result.filePath, count);
      total += count;
    }
    return {
      value: total,
      detail: topFilesDetail(perFile, { noun: field }),
    };
  },
};

const JUNIT_FIELDS = ['tests', 'failures', 'errors', 'skipped', 'passed'];

function countTags(text, tag) {
  const re = new RegExp(`<${tag}[\\s/>]`, 'g');
  let count = 0;
  for (const _ of text.matchAll(re)) count += 1;
  return count;
}

export const junit = {
  optionKeys: ['path', 'paths', 'field'],
  defaults: (cfg) => ({
    direction: cfg.field === undefined || cfg.field === 'tests' || cfg.field === 'passed' ? 'higher' : 'lower',
    unit: '',
    precision: 0,
  }),
  validate(cfg, addError) {
    validatePathsOption(cfg, addError);
    validateChoice(cfg.field, JUNIT_FIELDS, 'field', addError);
  },
  async collect(cfg, io) {
    const files = requireFiles(cfg, io);
    const totals = { tests: 0, failures: 0, errors: 0, skipped: 0 };
    for (const file of files) {
      let text = io.readText(file) ?? '';
      // CDATA blocks and comments can contain literal tag text; drop them.
      text = text.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<!--[\s\S]*?-->/g, '');
      totals.tests += countTags(text, 'testcase');
      totals.failures += countTags(text, 'failure');
      totals.errors += countTags(text, 'error');
      totals.skipped += countTags(text, 'skipped');
    }
    const field = cfg.field ?? 'tests';
    const passed = totals.tests - totals.failures - totals.errors - totals.skipped;
    if (field === 'passed' && passed < 0) {
      throw new CollectorError(
        `malformed JUnit data: computed passed=${passed} from ${JSON.stringify(totals)}`,
      );
    }
    return {
      value: field === 'passed' ? passed : totals[field],
      detail: `${files.length} report file(s): ${totals.tests} tests, ${totals.failures} failures, ${totals.errors} errors, ${totals.skipped} skipped`,
    };
  },
};

export const jsonValue = {
  optionKeys: ['path', 'select'],
  defaults: () => ({ direction: undefined, unit: '', precision: 4 }),
  validate(cfg, addError) {
    if (typeof cfg.path !== 'string' || cfg.path.trim() === '') {
      addError('"path" is required');
    }
    if (typeof cfg.select !== 'string' || cfg.select.trim() === '') {
      addError('"select" is required (e.g. "total.lines.pct" or "suites[0].score")');
      return;
    }
    try {
      parseSelect(cfg.select);
    } catch (error) {
      addError(error.message);
    }
  },
  async collect(cfg, io) {
    const text = io.readText(cfg.path);
    if (text === null) throw new CollectorError(`file not found: ${cfg.path}`);
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new CollectorError(`could not parse ${cfg.path} as JSON: ${error.message}`);
    }
    const value = jsonSelect(parsed, cfg.select);
    if (value === undefined) {
      throw new CollectorError(`select "${cfg.select}" matched nothing in ${cfg.path}`);
    }
    return { value: toFiniteNumber(value, `select "${cfg.select}" in ${cfg.path}`) };
  },
};
