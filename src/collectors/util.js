/** Shared helpers for metric collectors. */

/** A recoverable measurement failure; surfaces as a per-metric error status. */
export class CollectorError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CollectorError';
  }
}

const WILDCARD = /[*?{]/;

/** Normalise the `path` / `paths` options into a pattern array. */
export function getPathsOption(cfg) {
  if (typeof cfg.path === 'string') return [cfg.path];
  if (Array.isArray(cfg.paths)) return cfg.paths;
  return [];
}

/**
 * Validate the `path` / `paths` options (exactly one, correct shapes).
 * @param {(msg: string) => void} addError
 */
export function validatePathsOption(cfg, addError, { required = true } = {}) {
  const hasPath = cfg.path !== undefined;
  const hasPaths = cfg.paths !== undefined;
  if (hasPath && hasPaths) {
    addError('use either "path" or "paths", not both');
    return;
  }
  if (!hasPath && !hasPaths) {
    if (required) addError('"path" or "paths" is required');
    return;
  }
  if (hasPath && (typeof cfg.path !== 'string' || cfg.path.trim() === '')) {
    addError('"path" must be a non-empty string');
  }
  if (
    hasPaths &&
    (!Array.isArray(cfg.paths) ||
      cfg.paths.length === 0 ||
      cfg.paths.some((p) => typeof p !== 'string' || p.trim() === ''))
  ) {
    addError('"paths" must be a non-empty array of non-empty strings');
  }
}

/** @param {(msg:string)=>void} addError */
export function validateChoice(value, choices, label, addError) {
  if (value !== undefined && !choices.includes(value)) {
    addError(`"${label}" must be one of: ${choices.join(', ')}`);
  }
}

/**
 * Resolve `path`/`paths` patterns to existing files. Literal paths (no
 * wildcards) are checked directly so they work even inside ignored
 * directories; wildcard patterns go through the glob walker.
 *
 * @returns {string[]} sorted unique relative paths
 */
export function resolveFiles(cfg, io) {
  const patterns = getPathsOption(cfg);
  const literals = [];
  const wildcards = [];
  for (const pattern of patterns) {
    (WILDCARD.test(pattern) ? wildcards : literals).push(pattern);
  }
  const found = new Set();
  for (const literal of literals) {
    const stats = io.stat(literal);
    if (stats?.isFile()) found.add(literal.replaceAll('\\', '/'));
  }
  if (wildcards.length > 0) {
    for (const file of io.glob(wildcards, { ignoreDirs: cfg.ignoreDirs })) {
      found.add(file);
    }
  }
  return [...found].sort();
}

/** Like resolveFiles but throws a CollectorError when nothing matched. */
export function requireFiles(cfg, io) {
  const files = resolveFiles(cfg, io);
  if (files.length === 0) {
    throw new CollectorError(
      `no files matched ${JSON.stringify(getPathsOption(cfg))} (cwd: ${io.cwd})`,
    );
  }
  return files;
}

/** Parse a dotted select expression ("total.lines.pct", "suites[0].count"). */
export function parseSelect(select) {
  const tokens = [];
  for (const segment of String(select).split('.')) {
    const match = /^([^[\]]*)((?:\[\d+\])*)$/.exec(segment);
    if (!match || (match[1] === '' && match[2] === '')) {
      throw new CollectorError(`invalid select expression: "${select}"`);
    }
    if (match[1] !== '') tokens.push(match[1]);
    for (const index of match[2].matchAll(/\[(\d+)\]/g)) {
      tokens.push(Number(index[1]));
    }
  }
  if (tokens.length === 0) throw new CollectorError(`invalid select expression: "${select}"`);
  return tokens;
}

/** Walk `select` into a parsed JSON value. */
export function jsonSelect(root, select) {
  let current = root;
  for (const token of parseSelect(select)) {
    if (current === null || typeof current !== 'object') return undefined;
    current = current[token];
  }
  return current;
}

/** Coerce a number or numeric string to a finite number, or throw. */
export function toFiniteNumber(value, what) {
  const num =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value.trim())
        : NaN;
  if (!Number.isFinite(num)) {
    throw new CollectorError(
      `${what} is not a finite number (got ${JSON.stringify(value)?.slice(0, 120)})`,
    );
  }
  return num;
}

/** Render a "top offenders" markdown list for report details. */
export function topFilesDetail(perFile, { limit = 5, noun = 'matches' } = {}) {
  const top = [...perFile.entries()]
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit);
  if (top.length === 0) return undefined;
  return ['Top files:', ...top.map(([file, count]) => `- \`${file}\` — ${count} ${noun}`)].join('\n');
}
