/** Integration tests for run(): comment wiring with an injected fetch. */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../src/run.js';
import { makeTmpDir, writeTree } from './helpers/tmp.js';
import { initRepo, commitAll } from './helpers/gitrepo.js';
import { makeTestCtx } from './helpers/testctx.js';

function commentRepo(t, { baseTodos, headTodos, config = {} }) {
  const dir = makeTmpDir(t, 'gate-run-');
  initRepo(dir);
  writeTree(dir, {
    '.github/improvement-gate.json': JSON.stringify({
      metrics: [{ id: 'todos', type: 'regex-count', pattern: 'TODO', paths: ['src/**'] }],
      ...config,
    }),
    '.github/improvement-gate.baseline.json': JSON.stringify({
      version: 1,
      metrics: { todos: { value: baseTodos } },
    }),
    'src/app.js': 'TODO\n'.repeat(baseTodos),
  });
  const baseSha = commitAll(dir, 'base');
  writeTree(dir, { 'src/app.js': 'TODO\n'.repeat(headTodos) });
  return { dir, baseSha };
}

function fetchRecorder(routes) {
  const calls = [];
  return {
    calls,
    impl: async (url, init = {}) => {
      calls.push({ url, method: init.method, body: init.body });
      const route = routes.shift() ?? { status: 200, json: [] };
      return {
        status: route.status,
        ok: route.status < 300,
        headers: { get: () => 'application/json' },
        json: async () => route.json,
        arrayBuffer: async () => new ArrayBuffer(0),
      };
    },
  };
}

const prEvent = (baseSha) => ({
  pull_request: { number: 3, base: { ref: 'main', sha: baseSha }, head: { sha: 'h' }, labels: [] },
});

test('run() posts a sticky comment on PRs when a token is present', async (t) => {
  const { dir, baseSha } = commentRepo(t, { baseTodos: 2, headTodos: 1 });
  const { impl, calls } = fetchRecorder([
    { status: 200, json: [] },
    { status: 201, json: { id: 1 } },
  ]);
  const { ctx } = makeTestCtx(t, {
    cwd: dir,
    event: prEvent(baseSha),
    inputs: { 'github-token': 'tok' },
    fetchImpl: impl,
  });
  const code = await run(ctx);
  assert.equal(code, 0);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].method, 'POST');
  const body = JSON.parse(calls[1].body).body;
  assert.ok(body.startsWith('<!-- improvement-gate:default -->'));
  assert.match(body, /✅ \*\*passed\*\*/);
});

test('run() comment mode on-failure: silent on pass, updates stale comment on recovery', async (t) => {
  // Passing gate, no existing comment: on-failure => no create call.
  const pass = commentRepo(t, { baseTodos: 1, headTodos: 1, config: { comment: { mode: 'on-failure' } } });
  const quiet = fetchRecorder([{ status: 200, json: [] }]);
  const quietCtx = makeTestCtx(t, {
    cwd: pass.dir,
    event: prEvent(pass.baseSha),
    inputs: { 'github-token': 'tok' },
    fetchImpl: quiet.impl,
  });
  assert.equal(await run(quietCtx.ctx), 0);
  assert.equal(quiet.calls.length, 1, 'only the list call, no create');

  // Passing gate but a stale failure comment exists: it gets refreshed.
  const recover = commentRepo(t, { baseTodos: 1, headTodos: 1, config: { comment: { mode: 'on-failure' } } });
  const refresh = fetchRecorder([
    { status: 200, json: [{ id: 9, body: '<!-- improvement-gate:default -->\nold ❌' }] },
    { status: 200, json: { id: 9 } },
  ]);
  const refreshCtx = makeTestCtx(t, {
    cwd: recover.dir,
    event: prEvent(recover.baseSha),
    inputs: { 'github-token': 'tok' },
    fetchImpl: refresh.impl,
  });
  assert.equal(await run(refreshCtx.ctx), 0);
  assert.equal(refresh.calls[1].method, 'PATCH');
});

test('run() skips commenting without a token and never fails the gate on comment errors', async (t) => {
  const { dir, baseSha } = commentRepo(t, { baseTodos: 2, headTodos: 1 });
  const { ctx, logged } = makeTestCtx(t, { cwd: dir, event: prEvent(baseSha) });
  assert.equal(await run(ctx), 0);
  assert.match(logged.join(''), /No github-token provided — skipping the PR comment/);

  const failing = commentRepo(t, { baseTodos: 2, headTodos: 1 });
  const broken = makeTestCtx(t, {
    cwd: failing.dir,
    event: prEvent(failing.baseSha),
    inputs: { 'github-token': 'tok' },
    fetchImpl: async () => {
      throw new Error('DNS exploded');
    },
  });
  assert.equal(await run(broken.ctx), 0, 'comment failures must not fail the gate');
  assert.match(broken.logged.join(''), /PR comment skipped/);
});

test('run() input comment=never wins over config always', async (t) => {
  const { dir, baseSha } = commentRepo(t, { baseTodos: 2, headTodos: 1 });
  const recorder = fetchRecorder([]);
  const { ctx } = makeTestCtx(t, {
    cwd: dir,
    event: prEvent(baseSha),
    inputs: { 'github-token': 'tok', comment: 'never' },
    fetchImpl: recorder.impl,
  });
  assert.equal(await run(ctx), 0);
  assert.equal(recorder.calls.length, 0);
});
