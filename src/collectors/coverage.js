/** Coverage collectors: lcov, cobertura XML, istanbul json-summary. */

import {
  CollectorError,
  requireFiles,
  validatePathsOption,
  validateChoice,
  jsonSelect,
  toFiniteNumber,
} from './util.js';

const LCOV_FIELDS = {
  lines: ['LF:', 'LH:'],
  functions: ['FNF:', 'FNH:'],
  branches: ['BRF:', 'BRH:'],
};

export const lcov = {
  optionKeys: ['path', 'paths', 'field'],
  defaults: () => ({ direction: 'higher', unit: '%', precision: 2 }),
  validate(cfg, addError) {
    validatePathsOption(cfg, addError);
    validateChoice(cfg.field, Object.keys(LCOV_FIELDS), 'field', addError);
  },
  async collect(cfg, io) {
    const field = cfg.field ?? 'lines';
    const [foundPrefix, hitPrefix] = LCOV_FIELDS[field];
    const files = requireFiles(cfg, io);
    let found = 0;
    let hit = 0;
    let sources = 0;
    for (const file of files) {
      const text = io.readText(file) ?? '';
      for (const rawLine of text.split('\n')) {
        const line = rawLine.trim();
        if (line.startsWith('SF:')) sources += 1;
        else if (line.startsWith(foundPrefix)) found += Number.parseInt(line.slice(foundPrefix.length), 10) || 0;
        else if (line.startsWith(hitPrefix)) hit += Number.parseInt(line.slice(hitPrefix.length), 10) || 0;
      }
    }
    if (found === 0) {
      throw new CollectorError(
        `no ${field} records (${foundPrefix}) found in ${files.length} lcov file(s): ${files.join(', ')}`,
      );
    }
    return {
      value: (hit / found) * 100,
      detail: `${hit}/${found} ${field} covered across ${sources} source file(s)`,
    };
  },
};

export const cobertura = {
  optionKeys: ['path', 'field'],
  defaults: () => ({ direction: 'higher', unit: '%', precision: 2 }),
  validate(cfg, addError) {
    if (typeof cfg.path !== 'string' || cfg.path.trim() === '') {
      addError('"path" is required');
    }
    validateChoice(cfg.field, ['lines', 'branches'], 'field', addError);
  },
  async collect(cfg, io) {
    const text = io.readText(cfg.path);
    if (text === null) throw new CollectorError(`file not found: ${cfg.path}`);
    const coverageTag = /<coverage\b[^>]*>/.exec(text);
    if (!coverageTag) throw new CollectorError(`no <coverage> element in ${cfg.path}`);
    const attr = cfg.field === 'branches' ? 'branch-rate' : 'line-rate';
    const match = new RegExp(`\\b${attr}\\s*=\\s*"([^"]*)"`).exec(coverageTag[0]);
    if (!match) throw new CollectorError(`no ${attr} attribute on <coverage> in ${cfg.path}`);
    const rate = toFiniteNumber(match[1], `${attr} in ${cfg.path}`);
    return { value: rate * 100 };
  },
};

export const coverageSummary = {
  optionKeys: ['path', 'field'],
  defaults: () => ({ direction: 'higher', unit: '%', precision: 2 }),
  validate(cfg, addError) {
    if (cfg.path !== undefined && (typeof cfg.path !== 'string' || cfg.path.trim() === '')) {
      addError('"path" must be a non-empty string');
    }
    validateChoice(cfg.field, ['lines', 'statements', 'functions', 'branches'], 'field', addError);
  },
  async collect(cfg, io) {
    const file = cfg.path ?? 'coverage/coverage-summary.json';
    const field = cfg.field ?? 'lines';
    const text = io.readText(file);
    if (text === null) throw new CollectorError(`file not found: ${file}`);
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new CollectorError(`could not parse ${file} as JSON: ${error.message}`);
    }
    const pct = jsonSelect(parsed, `total.${field}.pct`);
    if (pct === undefined) {
      throw new CollectorError(`no total.${field}.pct in ${file} — is this an istanbul json-summary report?`);
    }
    const covered = jsonSelect(parsed, `total.${field}.covered`);
    const total = jsonSelect(parsed, `total.${field}.total`);
    return {
      value: toFiniteNumber(pct, `total.${field}.pct in ${file}`),
      detail:
        typeof covered === 'number' && typeof total === 'number'
          ? `${covered}/${total} ${field} covered`
          : undefined,
    };
  },
};
