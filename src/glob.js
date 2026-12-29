/**
 * Minimal, dependency-free glob engine.
 *
 * Supported syntax: `**` (any number of directories), `*` (within a path
 * segment), `?` (single character), `{a,b}` (non-nested alternation).
 * Patterns match forward-slash relative paths; backslashes in patterns and
 * paths are normalised, so Windows works. Character classes (`[abc]`) and
 * negation are intentionally not supported — use the `exclude` /
 * `ignoreDirs` options instead.
 */

import { readdirSync } from 'node:fs';
import path from 'node:path';

const MAX_ENTRIES = 200_000;

export const DEFAULT_IGNORE_DIRS = ['.git', 'node_modules'];

/** Normalise a pattern or path to clean forward-slash form. */
export function normalizePath(p) {
  let out = String(p).replaceAll('\\', '/');
  out = out.replace(/\/{2,}/g, '/');
  out = out.replace(/^\.\//, '');
  out = out.replace(/\/$/, '');
  return out;
}

/** Expand non-nested `{a,b}` alternations into multiple patterns. */
export function expandBraces(pattern) {
  const match = /^([^{}]*)\{([^{}]*)\}(.*)$/.exec(pattern);
  if (!match) {
    if (pattern.includes('{') || pattern.includes('}')) {
      throw new Error(`Unbalanced or nested braces in glob pattern: "${pattern}"`);
    }
    return [pattern];
  }
  const [, head, body, tail] = match;
  const out = [];
  for (const option of body.split(',')) {
    for (const rest of expandBraces(head + option + tail)) out.push(rest);
  }
  return out;
}

const REGEX_SPECIALS = new Set(['.', '+', '^', '$', '(', ')', '[', ']', '|']);

function segmentToRegex(segment) {
  let out = '';
  for (const ch of segment) {
    if (ch === '*') out += '[^/]*';
    else if (ch === '?') out += '[^/]';
    else if (REGEX_SPECIALS.has(ch)) out += '\\' + ch;
    else out += ch;
  }
  return out;
}

/**
 * Compile a single glob pattern (no braces at this point) to a RegExp.
 */
function compileOne(pattern) {
  const segments = normalizePath(pattern).split('/');
  let re = '^';
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    const isLast = i === segments.length - 1;
    if (segment === '**') {
      re += isLast ? '.*' : '(?:[^/]+/)*';
      continue;
    }
    if (segment.includes('**')) {
      throw new Error(`"**" must be its own path segment in glob pattern: "${pattern}"`);
    }
    re += segmentToRegex(segment);
    if (!isLast) re += '/';
  }
  re += '$';
  return new RegExp(re);
}

/**
 * Compile one or more glob patterns to an array of RegExps.
 * @param {string | string[]} patterns
 */
export function compileGlobs(patterns) {
  const list = Array.isArray(patterns) ? patterns : [patterns];
  const regexes = [];
  for (const pattern of list) {
    if (typeof pattern !== 'string' || pattern.trim() === '') {
      throw new Error(`Invalid glob pattern: ${JSON.stringify(pattern)}`);
    }
    for (const expanded of expandBraces(pattern.trim())) {
      regexes.push(compileOne(expanded));
    }
  }
  return regexes;
}

/** Test whether a relative path matches any of the given patterns. */
export function globMatch(patterns, relPath) {
  const target = normalizePath(relPath);
  return compileGlobs(patterns).some((re) => re.test(target));
}

/**
 * Walk `root` and return the sorted, forward-slash relative paths of files
 * matching `patterns` (minus `exclude` matches). Directories named in
 * `ignoreDirs` are pruned wherever they appear. Symlinks are skipped.
 *
 * @param {string} root
 * @param {string | string[]} patterns
 * @param {{ exclude?: string[], ignoreDirs?: string[] }} [options]
 * @returns {string[]}
 */
export function globWalk(root, patterns, options = {}) {
  const include = compileGlobs(patterns);
  const exclude = options.exclude?.length ? compileGlobs(options.exclude) : [];
  const ignore = new Set(options.ignoreDirs ?? DEFAULT_IGNORE_DIRS);

  const results = [];
  const stack = [''];
  let seen = 0;

  while (stack.length > 0) {
    const rel = stack.pop();
    let entries;
    try {
      entries = readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      continue; // root missing or unreadable directory: contributes no files
    }
    for (const entry of entries) {
      if (++seen > MAX_ENTRIES) {
        throw new Error(
          `Glob walk exceeded ${MAX_ENTRIES} entries under "${root}". ` +
            'Narrow your patterns or add directories to "ignoreDirs".',
        );
      }
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!ignore.has(entry.name)) stack.push(childRel);
      } else if (entry.isFile()) {
        if (include.some((re) => re.test(childRel)) && !exclude.some((re) => re.test(childRel))) {
          results.push(childRel);
        }
      }
    }
  }

  return results.sort();
}
