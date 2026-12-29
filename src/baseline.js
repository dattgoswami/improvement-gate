/**
 * Baseline loading and writing.
 *
 * Two sources:
 *  - "file": a JSON ratchet file committed to the repo. On pull requests it
 *    is read from the BASE ref via git (never the working tree), so a PR
 *    cannot weaken its own gate by editing the baseline.
 *  - "artifact": the newest actions artifact with the configured name on the
 *    base branch, produced by a `mode: baseline` run + upload-artifact.
 */

import { extractZip } from './zip.js';
import { findBaselineArtifact } from './github.js';

export const BASELINE_VERSION = 1;

/**
 * @param {string} text
 * @param {string} provenance human-readable description of where it came from
 * @param {string[]} warnings
 */
function parseBaseline(text, provenance, warnings) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    warnings.push(`baseline at ${provenance} is not valid JSON (${error.message}) — treating as missing`);
    return { found: false, values: {}, provenance, warnings };
  }
  if (typeof raw !== 'object' || raw === null || typeof raw.metrics !== 'object' || raw.metrics === null) {
    warnings.push(`baseline at ${provenance} has no "metrics" object — treating as missing`);
    return { found: false, values: {}, provenance, warnings };
  }
  if (raw.version !== undefined && raw.version > BASELINE_VERSION) {
    warnings.push(
      `baseline at ${provenance} has version ${raw.version} (this action understands ${BASELINE_VERSION}); reading best-effort`,
    );
  }
  const values = {};
  for (const [id, entry] of Object.entries(raw.metrics)) {
    const value = typeof entry === 'number' ? entry : entry?.value;
    if (Number.isFinite(value)) values[id] = value;
  }
  return { found: true, values, provenance, commit: raw.commit, warnings };
}

async function loadFileBaseline(ctx, io, config) {
  const warnings = [];
  const relPath = config.baseline.path;

  // Outside a PR the checked-out tree IS the committed state of the branch —
  // reading the working tree is safe and needs no git.
  if (!ctx.isPR) {
    const text = io.readText(relPath);
    if (text === null) {
      return { found: false, values: {}, provenance: `file ${relPath} (working tree)`, warnings };
    }
    return parseBaseline(text, `file ${relPath} (working tree)`, warnings);
  }

  const git = (...args) => io.execFileP('git', args);

  const prefixResult = await git('rev-parse', '--show-prefix');
  if (prefixResult.code !== 0) {
    warnings.push('not inside a git repository — cannot read the baseline from the base ref');
    return fallbackToWorkingTree(io, config, warnings);
  }
  const repoRelPath = (prefixResult.stdout.trim() + relPath).replaceAll('\\', '/');

  const candidates = [];
  if (ctx.pr.baseSha) candidates.push({ ref: ctx.pr.baseSha, fetch: ctx.pr.baseSha });
  if (ctx.pr.baseRef) {
    candidates.push({
      ref: `refs/remotes/origin/${ctx.pr.baseRef}`,
      fetch: `+refs/heads/${ctx.pr.baseRef}:refs/remotes/origin/${ctx.pr.baseRef}`,
    });
  }

  for (const candidate of candidates) {
    let available = (await git('cat-file', '-e', `${candidate.ref}^{commit}`)).code === 0;
    if (!available) {
      const fetched = await git('fetch', '--depth=1', 'origin', candidate.fetch);
      if (fetched.code !== 0) {
        warnings.push(`git fetch for ${candidate.ref} failed: ${lastLine(fetched.stderr)}`);
      }
      available = (await git('cat-file', '-e', `${candidate.ref}^{commit}`)).code === 0;
    }
    if (!available) continue;

    const shown = await git('show', `${candidate.ref}:${repoRelPath}`);
    if (shown.code === 0) {
      const shortRef = candidate.ref.replace('refs/remotes/', '').slice(0, 40);
      return parseBaseline(shown.stdout, `${repoRelPath} @ ${shortRef}`, warnings);
    }
    if (/does not exist|exists on disk, but not in|fatal: [Pp]ath/.test(shown.stderr)) {
      // The base ref genuinely has no baseline file yet (bootstrap case).
      return {
        found: false,
        values: {},
        provenance: `${repoRelPath} @ ${candidate.ref.replace('refs/remotes/', '')} (absent)`,
        warnings,
      };
    }
    warnings.push(`git show ${candidate.ref}:${repoRelPath} failed: ${lastLine(shown.stderr)}`);
  }

  warnings.push('could not read the baseline from the base ref');
  return fallbackToWorkingTree(io, config, warnings);
}

function fallbackToWorkingTree(io, config, warnings) {
  const relPath = config.baseline.path;
  if (!config.allowWorkingTreeBaseline) {
    warnings.push(
      'refusing to trust the working-tree baseline on a pull request ' +
        '(a PR could edit it to weaken the gate). Set "allowWorkingTreeBaseline": true to override.',
    );
    return { found: false, values: {}, provenance: 'none', warnings };
  }
  const text = io.readText(relPath);
  if (text === null) {
    return { found: false, values: {}, provenance: `file ${relPath} (working tree)`, warnings };
  }
  warnings.push('using the working-tree baseline (allowWorkingTreeBaseline=true) — PRs can modify it');
  return parseBaseline(text, `file ${relPath} (working tree — tamperable)`, warnings);
}

async function loadArtifactBaseline(ctx, config, deps) {
  const warnings = [];
  const name = config.baseline.name;
  const branch =
    config.baseline.branch ?? (ctx.isPR ? ctx.pr.baseRef : ctx.refName || ctx.env.GITHUB_REF_NAME || '');
  if (!ctx.repo || !ctx.inputs.token) {
    warnings.push('artifact baseline requires a github-token and repository context');
    return { found: false, values: {}, provenance: 'none', warnings };
  }
  let found;
  try {
    found = await (deps.findArtifact ?? findBaselineArtifact)(ctx, { name, branch });
  } catch (error) {
    warnings.push(`artifact baseline lookup failed: ${error.message}`);
    return { found: false, values: {}, provenance: 'none', warnings };
  }
  if (!found) {
    return {
      found: false,
      values: {},
      provenance: `artifact "${name}" on branch "${branch}" (none found or expired)`,
      warnings,
    };
  }
  let entries;
  try {
    entries = extractZip(found.buffer);
  } catch (error) {
    warnings.push(`could not read artifact "${name}" (${error.message})`);
    return { found: false, values: {}, provenance: 'none', warnings };
  }
  const entry = entries.find((e) => e.name.endsWith('.json')) ?? entries[0];
  if (!entry) {
    warnings.push(`artifact "${name}" is empty`);
    return { found: false, values: {}, provenance: 'none', warnings };
  }
  return parseBaseline(
    entry.data.toString('utf8'),
    `artifact "${name}" #${found.artifact.id} (branch "${branch}")`,
    warnings,
  );
}

/**
 * Load the baseline according to config.
 * @returns {Promise<{found: boolean, values: Record<string, number>, provenance: string, commit?: string, warnings: string[]}>}
 */
export async function loadBaseline(ctx, io, config, deps = {}) {
  if (config.baseline.source === 'artifact') return loadArtifactBaseline(ctx, config, deps);
  return loadFileBaseline(ctx, io, config);
}

/**
 * Serialise measurements into the baseline file. Returns whether the
 * metrics content actually changed (timestamps/commit are ignored for the
 * comparison so auto-commit workflows converge).
 *
 * @param {any} io
 * @param {any} config
 * @param {{ metric: any, value?: number, error?: string }[]} measurements
 * @param {{ sha?: string, roundTo: (v: number, p: number) => number }} meta
 */
export function writeBaseline(io, config, measurements, meta) {
  const metrics = {};
  for (const m of [...measurements].sort((a, b) => a.metric.id.localeCompare(b.metric.id))) {
    if (m.error !== undefined || !Number.isFinite(m.value)) continue; // caller validates
    metrics[m.metric.id] = { value: meta.roundTo(m.value, m.metric.precision) };
    if (m.metric.unit) metrics[m.metric.id].unit = m.metric.unit;
  }

  const existingText = io.readText(config.baseline.path);
  let changed = true;
  let previous = null;
  if (existingText !== null) {
    try {
      previous = JSON.parse(existingText);
      changed = JSON.stringify(previous?.metrics ?? null) !== JSON.stringify(metrics);
    } catch {
      changed = true;
    }
  }

  if (changed) {
    const doc = {
      version: BASELINE_VERSION,
      generatedAt: new Date().toISOString(),
      commit: meta.sha || undefined,
      metrics,
    };
    io.writeText(config.baseline.path, JSON.stringify(doc, null, 2) + '\n');
  }

  return { changed, path: config.baseline.path, metrics };
}

function lastLine(text) {
  const lines = String(text ?? '').trim().split('\n');
  return lines[lines.length - 1] ?? '';
}
