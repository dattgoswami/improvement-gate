import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadBaseline, writeBaseline } from '../src/baseline.js';
import { roundTo } from '../src/compare.js';
import { makeIo } from '../src/io.js';
import { normalizeConfig } from '../src/config.js';
import { registry } from '../src/collectors/index.js';
import { makeTmpDir, writeTree } from './helpers/tmp.js';
import { initRepo, commitAll } from './helpers/gitrepo.js';
import { makeTestCtx } from './helpers/testctx.js';
import { makeZip } from './helpers/zipwrite.js';

const noLog = { debug() {}, info() {}, warning() {}, error() {} };
const BASE_CONFIG = {
  metrics: [{ id: 'todos', type: 'regex-count', pattern: 'TODO', paths: ['src/**'] }],
};
const config = (extra = {}) => normalizeConfig({ ...BASE_CONFIG, ...extra }, registry);
const baselineDoc = (metrics) => JSON.stringify({ version: 1, metrics }, null, 2);

function prCtx(t, dir, baseSha, extra = {}) {
  return makeTestCtx(t, {
    cwd: dir,
    event: {
      pull_request: { number: 5, base: { ref: 'main', sha: baseSha }, head: { sha: 'h' }, labels: [] },
    },
    ...extra,
  }).ctx;
}

test('writeBaseline: sorted, rounded, unit-annotated, idempotent', (t) => {
  const dir = makeTmpDir(t);
  const io = makeIo(dir, noLog);
  const cfg = config();
  const measurements = [
    { metric: { id: 'zeta', precision: 0, unit: '' }, value: 3 },
    { metric: { id: 'alpha', precision: 2, unit: '%' }, value: 85.71428 },
  ];
  const first = writeBaseline(io, cfg, measurements, { sha: 'abc', roundTo });
  assert.equal(first.changed, true);
  const written = JSON.parse(readFileSync(path.join(dir, cfg.baseline.path), 'utf8'));
  assert.deepEqual(Object.keys(written.metrics), ['alpha', 'zeta']);
  assert.equal(written.metrics.alpha.value, 85.71);
  assert.equal(written.metrics.alpha.unit, '%');
  assert.equal(written.commit, 'abc');

  const second = writeBaseline(io, cfg, measurements, { sha: 'def', roundTo });
  assert.equal(second.changed, false, 'identical metrics must not rewrite the file');
});

test('non-PR events read the working-tree baseline', async (t) => {
  const dir = makeTmpDir(t);
  writeTree(dir, { '.github/improvement-gate.baseline.json': baselineDoc({ todos: { value: 4 } }) });
  const ctx = makeTestCtx(t, { cwd: dir, eventName: 'push' }).ctx;
  const result = await loadBaseline(ctx, makeIo(dir, noLog), config());
  assert.equal(result.found, true);
  assert.equal(result.values.todos, 4);
  assert.match(result.provenance, /working tree/);
});

test('PR events read the baseline from the base ref, ignoring working-tree tampering', async (t) => {
  const dir = makeTmpDir(t);
  initRepo(dir);
  writeTree(dir, {
    '.github/improvement-gate.baseline.json': baselineDoc({ todos: { value: 5 } }),
    'src/a.js': '// clean\n',
  });
  const sha = commitAll(dir, 'baseline');
  // the "PR" tampers with the baseline in its own tree
  writeFileSync(
    path.join(dir, '.github/improvement-gate.baseline.json'),
    baselineDoc({ todos: { value: 999 } }),
  );

  const result = await loadBaseline(prCtx(t, dir, sha), makeIo(dir, noLog), config());
  assert.equal(result.found, true);
  assert.equal(result.values.todos, 5, 'must use the committed value, not the tampered one');
  assert.match(result.provenance, /@/);
});

test('PR with no baseline on the base ref reports absent (bootstrap)', async (t) => {
  const dir = makeTmpDir(t);
  initRepo(dir);
  writeTree(dir, { 'src/a.js': '// x\n' });
  const sha = commitAll(dir, 'no baseline yet');
  const result = await loadBaseline(prCtx(t, dir, sha), makeIo(dir, noLog), config());
  assert.equal(result.found, false);
  assert.match(result.provenance, /absent/);
});

test('PR outside a git repo refuses the working tree unless allowed', async (t) => {
  const dir = makeTmpDir(t);
  writeTree(dir, { '.github/improvement-gate.baseline.json': baselineDoc({ todos: { value: 2 } }) });

  const strict = await loadBaseline(prCtx(t, dir, 'deadbeef'), makeIo(dir, noLog), config());
  assert.equal(strict.found, false);
  assert.match(strict.warnings.join(' '), /refusing to trust the working-tree baseline/);

  const permissive = await loadBaseline(
    prCtx(t, dir, 'deadbeef'),
    makeIo(dir, noLog),
    config({ allowWorkingTreeBaseline: true }),
  );
  assert.equal(permissive.found, true);
  assert.equal(permissive.values.todos, 2);
  assert.match(permissive.warnings.join(' '), /PRs can modify it/);
  assert.match(permissive.provenance, /tamperable/);
});

test('corrupt baseline degrades to missing with a warning', async (t) => {
  const dir = makeTmpDir(t);
  writeTree(dir, { '.github/improvement-gate.baseline.json': '{ nope' });
  const ctx = makeTestCtx(t, { cwd: dir, eventName: 'push' }).ctx;
  const result = await loadBaseline(ctx, makeIo(dir, noLog), config());
  assert.equal(result.found, false);
  assert.match(result.warnings.join(' '), /not valid JSON/);
});

test('artifact baseline: unzips and parses the newest artifact', async (t) => {
  const dir = makeTmpDir(t);
  const ctx = prCtx(t, dir, 'deadbeef', { inputs: { 'github-token': 't0k' } });
  const buffer = makeZip([
    { name: 'improvement-gate.baseline.json', data: baselineDoc({ todos: { value: 7 } }) },
  ]);
  const cfg = config({ baseline: { source: 'artifact' } });
  const result = await loadBaseline(ctx, makeIo(dir, noLog), cfg, {
    findArtifact: async (_ctx, { name, branch }) => {
      assert.equal(name, 'improvement-gate-baseline');
      assert.equal(branch, 'main');
      return { artifact: { id: 11 }, buffer };
    },
  });
  assert.equal(result.found, true);
  assert.equal(result.values.todos, 7);
  assert.match(result.provenance, /artifact "improvement-gate-baseline" #11/);
});

test('artifact baseline: absent artifact or missing token degrade gracefully', async (t) => {
  const dir = makeTmpDir(t);
  const cfg = config({ baseline: { source: 'artifact' } });

  const noToken = await loadBaseline(prCtx(t, dir, 'x'), makeIo(dir, noLog), cfg, {
    findArtifact: async () => assert.fail('should not be called'),
  });
  assert.equal(noToken.found, false);
  assert.match(noToken.warnings.join(' '), /github-token/);

  const ctx = prCtx(t, dir, 'x', { inputs: { 'github-token': 't' } });
  const none = await loadBaseline(ctx, makeIo(dir, noLog), cfg, { findArtifact: async () => null });
  assert.equal(none.found, false);
  assert.match(none.provenance, /none found or expired/);

  const apiFail = await loadBaseline(ctx, makeIo(dir, noLog), cfg, {
    findArtifact: async () => {
      throw new Error('HTTP 403');
    },
  });
  assert.equal(apiFail.found, false);
  assert.match(apiFail.warnings.join(' '), /lookup failed.*403/);
});
