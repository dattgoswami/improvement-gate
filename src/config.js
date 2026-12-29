/**
 * Config loading, JSONC tolerance and strict validation.
 *
 * The config file is JSON with comments and trailing commas allowed. Unknown
 * keys are hard errors: a typo in a gate's configuration must never silently
 * weaken the gate.
 */

export const CONFIG_SEARCH_PATHS = [
  '.github/improvement-gate.json',
  '.github/improvement-gate.jsonc',
  'improvement-gate.json',
  'improvement-gate.jsonc',
];

export class ConfigError extends Error {
  /** @param {string[]} errors */
  constructor(errors) {
    super(`Invalid improvement-gate configuration:\n  - ${errors.join('\n  - ')}`);
    this.name = 'ConfigError';
    this.errors = errors;
  }
}

/**
 * Strip `//` and `/* *\/` comments plus trailing commas from JSON text,
 * preserving string contents exactly.
 */
export function stripJsonComments(text) {
  let out = '';
  let i = 0;
  const n = text.length;
  let inString = false;

  const skipComment = (j) => {
    if (text[j] === '/' && text[j + 1] === '/') {
      while (j < n && text[j] !== '\n') j++;
      return j;
    }
    if (text[j] === '/' && text[j + 1] === '*') {
      j += 2;
      while (j < n && !(text[j] === '*' && text[j + 1] === '/')) j++;
      return Math.min(j + 2, n);
    }
    return -1;
  };

  while (i < n) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === '\\' && i + 1 < n) {
        out += text[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') inString = false;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }
    const afterComment = skipComment(i);
    if (afterComment !== -1) {
      i = afterComment;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < n) {
        if (/\s/.test(text[j])) {
          j++;
          continue;
        }
        const after = skipComment(j);
        if (after !== -1) {
          j = after;
          continue;
        }
        break;
      }
      if (j < n && (text[j] === '}' || text[j] === ']')) {
        i++; // drop trailing comma; whitespace/comments after it are handled normally
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out;
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

const TOP_LEVEL_KEYS = new Set([
  '$schema',
  'gateId',
  'baseline',
  'comment',
  'annotations',
  'skipLabel',
  'ignoreDirs',
  'allowWorkingTreeBaseline',
  'metrics',
]);

const COMMON_METRIC_KEYS = new Set([
  'id',
  'name',
  'type',
  'direction',
  'policy',
  'maxRegression',
  'maxRegressionPercent',
  'min',
  'max',
  'precision',
  'unit',
  'optional',
  'ignoreDirs',
]);

const isPlainObject = (v) =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

function validateStringList(value, label, errors) {
  if (!Array.isArray(value) || value.some((s) => typeof s !== 'string' || s.trim() === '')) {
    errors.push(`${label} must be an array of non-empty strings`);
    return false;
  }
  return true;
}

/**
 * Validate a raw parsed config object against the collector registry and
 * fill in defaults. Returns the normalised config; throws ConfigError with
 * every problem found (not just the first).
 *
 * @param {any} raw
 * @param {Record<string, any>} registry collector registry (type -> definition)
 */
export function normalizeConfig(raw, registry) {
  const errors = [];
  if (!isPlainObject(raw)) {
    throw new ConfigError(['config root must be a JSON object']);
  }

  for (const key of Object.keys(raw)) {
    if (!TOP_LEVEL_KEYS.has(key)) errors.push(`unknown top-level key "${key}"`);
  }

  const config = {
    gateId: 'default',
    baseline: {
      source: 'file',
      path: '.github/improvement-gate.baseline.json',
      name: 'improvement-gate-baseline',
      branch: null,
      onMissing: 'warn',
    },
    comment: { mode: 'always' },
    annotations: true,
    skipLabel: null,
    ignoreDirs: ['.git', 'node_modules'],
    allowWorkingTreeBaseline: false,
    metrics: [],
  };

  if (raw.gateId !== undefined) {
    if (typeof raw.gateId !== 'string' || !ID_PATTERN.test(raw.gateId)) {
      errors.push('gateId must match [A-Za-z0-9][A-Za-z0-9_-]{0,63}');
    } else config.gateId = raw.gateId;
  }

  if (raw.baseline !== undefined) {
    if (!isPlainObject(raw.baseline)) {
      errors.push('baseline must be an object');
    } else {
      const allowed = new Set(['source', 'path', 'name', 'branch', 'onMissing']);
      for (const key of Object.keys(raw.baseline)) {
        if (!allowed.has(key)) errors.push(`unknown baseline key "${key}"`);
      }
      const b = raw.baseline;
      if (b.source !== undefined) {
        if (b.source !== 'file' && b.source !== 'artifact') {
          errors.push('baseline.source must be "file" or "artifact"');
        } else config.baseline.source = b.source;
      }
      if (b.path !== undefined) {
        if (typeof b.path !== 'string' || b.path.trim() === '') {
          errors.push('baseline.path must be a non-empty string');
        } else config.baseline.path = b.path;
      }
      if (b.name !== undefined) {
        if (typeof b.name !== 'string' || b.name.trim() === '') {
          errors.push('baseline.name must be a non-empty string');
        } else config.baseline.name = b.name;
      }
      if (b.branch !== undefined && b.branch !== null) {
        if (typeof b.branch !== 'string' || b.branch.trim() === '') {
          errors.push('baseline.branch must be a non-empty string or null');
        } else config.baseline.branch = b.branch;
      }
      if (b.onMissing !== undefined) {
        if (b.onMissing !== 'warn' && b.onMissing !== 'fail') {
          errors.push('baseline.onMissing must be "warn" or "fail"');
        } else config.baseline.onMissing = b.onMissing;
      }
    }
  }

  if (raw.comment !== undefined) {
    if (!isPlainObject(raw.comment)) {
      errors.push('comment must be an object');
    } else {
      for (const key of Object.keys(raw.comment)) {
        if (key !== 'mode') errors.push(`unknown comment key "${key}"`);
      }
      if (raw.comment.mode !== undefined) {
        if (!['always', 'on-failure', 'never'].includes(raw.comment.mode)) {
          errors.push('comment.mode must be "always", "on-failure" or "never"');
        } else config.comment.mode = raw.comment.mode;
      }
    }
  }

  if (raw.annotations !== undefined) {
    if (typeof raw.annotations !== 'boolean') errors.push('annotations must be a boolean');
    else config.annotations = raw.annotations;
  }

  if (raw.skipLabel !== undefined && raw.skipLabel !== null) {
    if (typeof raw.skipLabel !== 'string' || raw.skipLabel.trim() === '') {
      errors.push('skipLabel must be a non-empty string or null');
    } else config.skipLabel = raw.skipLabel.trim();
  }

  if (raw.ignoreDirs !== undefined) {
    if (validateStringList(raw.ignoreDirs, 'ignoreDirs', errors)) {
      config.ignoreDirs = [...raw.ignoreDirs];
    }
  }

  if (raw.allowWorkingTreeBaseline !== undefined) {
    if (typeof raw.allowWorkingTreeBaseline !== 'boolean') {
      errors.push('allowWorkingTreeBaseline must be a boolean');
    } else config.allowWorkingTreeBaseline = raw.allowWorkingTreeBaseline;
  }

  if (!Array.isArray(raw.metrics) || raw.metrics.length === 0) {
    errors.push('metrics must be a non-empty array');
    throw new ConfigError(errors);
  }

  const seenIds = new Set();
  raw.metrics.forEach((rawMetric, index) => {
    const where = `metrics[${index}]`;
    if (!isPlainObject(rawMetric)) {
      errors.push(`${where} must be an object`);
      return;
    }

    const metric = { ...rawMetric };

    if (typeof metric.id !== 'string' || !ID_PATTERN.test(metric.id)) {
      errors.push(`${where}.id is required and must match [A-Za-z0-9][A-Za-z0-9_-]{0,63}`);
    } else if (seenIds.has(metric.id)) {
      errors.push(`${where}.id "${metric.id}" is duplicated`);
    } else {
      seenIds.add(metric.id);
    }

    const def = typeof metric.type === 'string' ? registry[metric.type] : undefined;
    if (!def) {
      errors.push(
        `${where}.type "${metric.type ?? ''}" is not a known collector ` +
          `(known: ${Object.keys(registry).sort().join(', ')})`,
      );
      return; // cannot validate further without a collector definition
    }

    for (const key of Object.keys(metric)) {
      if (!COMMON_METRIC_KEYS.has(key) && !def.optionKeys.includes(key)) {
        errors.push(`${where} has unknown key "${key}" for type "${metric.type}"`);
      }
    }

    const defaults = def.defaults(metric);

    if (metric.name === undefined) metric.name = metric.id;
    else if (typeof metric.name !== 'string' || metric.name.trim() === '') {
      errors.push(`${where}.name must be a non-empty string`);
    }

    if (metric.direction === undefined) {
      if (defaults.direction === undefined) {
        errors.push(`${where}.direction ("higher" or "lower") is required for type "${metric.type}"`);
      } else metric.direction = defaults.direction;
    } else if (metric.direction !== 'higher' && metric.direction !== 'lower') {
      errors.push(`${where}.direction must be "higher" or "lower"`);
    }

    if (metric.policy === undefined) metric.policy = 'ratchet';
    else if (!['ratchet', 'improve', 'report'].includes(metric.policy)) {
      errors.push(`${where}.policy must be "ratchet", "improve" or "report"`);
    }

    for (const key of ['maxRegression', 'maxRegressionPercent']) {
      if (metric[key] !== undefined && (!isFiniteNumber(metric[key]) || metric[key] < 0)) {
        errors.push(`${where}.${key} must be a non-negative number`);
      }
    }
    if (metric.maxRegression !== undefined && metric.maxRegressionPercent !== undefined) {
      errors.push(`${where}: maxRegression and maxRegressionPercent are mutually exclusive`);
    }
    if (
      metric.policy === 'improve' &&
      (metric.maxRegression !== undefined || metric.maxRegressionPercent !== undefined)
    ) {
      errors.push(`${where}: policy "improve" cannot be combined with a regression allowance`);
    }

    for (const key of ['min', 'max']) {
      if (metric[key] !== undefined && !isFiniteNumber(metric[key])) {
        errors.push(`${where}.${key} must be a finite number`);
      }
    }
    if (
      isFiniteNumber(metric.min) &&
      isFiniteNumber(metric.max) &&
      metric.min > metric.max
    ) {
      errors.push(`${where}: min (${metric.min}) must be <= max (${metric.max})`);
    }

    if (metric.precision === undefined) metric.precision = defaults.precision;
    else if (!Number.isInteger(metric.precision) || metric.precision < 0 || metric.precision > 10) {
      errors.push(`${where}.precision must be an integer between 0 and 10`);
    }

    if (metric.unit === undefined) metric.unit = defaults.unit;
    else if (typeof metric.unit !== 'string') {
      errors.push(`${where}.unit must be a string`);
    }

    if (metric.optional === undefined) metric.optional = false;
    else if (typeof metric.optional !== 'boolean') {
      errors.push(`${where}.optional must be a boolean`);
    }

    if (metric.ignoreDirs === undefined) metric.ignoreDirs = config.ignoreDirs;
    else validateStringList(metric.ignoreDirs, `${where}.ignoreDirs`, errors);

    if (
      metric.policy === 'ratchet' &&
      metric.maxRegression === undefined &&
      metric.maxRegressionPercent === undefined
    ) {
      metric.maxRegression = 0; // strict ratchet by default
    }

    def.validate(metric, (message) => errors.push(`${where} (${metric.type}): ${message}`));

    config.metrics.push(metric);
  });

  if (errors.length > 0) throw new ConfigError(errors);
  return config;
}

/**
 * Locate, parse and validate the config file.
 *
 * @param {{ readText: (rel: string) => string | null }} io
 * @param {string} explicitPath from the `config` action input ('' = search)
 * @param {Record<string, any>} registry
 * @returns {{ config: any, path: string }}
 */
export function loadConfig(io, explicitPath, registry) {
  let configPath = explicitPath;
  let text = null;

  if (configPath) {
    text = io.readText(configPath);
    if (text === null) {
      throw new ConfigError([`config file not found: ${configPath}`]);
    }
  } else {
    for (const candidate of CONFIG_SEARCH_PATHS) {
      text = io.readText(candidate);
      if (text !== null) {
        configPath = candidate;
        break;
      }
    }
    if (text === null) {
      throw new ConfigError([
        `no config file found (searched: ${CONFIG_SEARCH_PATHS.join(', ')}). ` +
          'Create .github/improvement-gate.json or pass the "config" input.',
      ]);
    }
  }

  let raw;
  try {
    raw = JSON.parse(stripJsonComments(text));
  } catch (parseError) {
    throw new ConfigError([`could not parse ${configPath}: ${parseError.message}`]);
  }

  return { config: normalizeConfig(raw, registry), path: configPath };
}
