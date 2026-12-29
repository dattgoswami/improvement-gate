import { test } from 'node:test';
import assert from 'node:assert/strict';
import { apiRequest, upsertStickyComment, findBaselineArtifact } from '../src/github.js';
import { makeTestCtx } from './helpers/testctx.js';
import { makeTmpDir } from './helpers/tmp.js';
import { makeZip } from './helpers/zipwrite.js';

/** Sequential stub fetch: each call consumes the next route. */
function stubFetch(routes) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    const route = routes.shift();
    if (!route) throw new Error(`unexpected fetch: ${init.method} ${url}`);
    return {
      status: route.status,
      ok: route.status >= 200 && route.status < 300,
      headers: { get: (k) => (k === 'content-type' ? (route.json !== undefined ? 'application/json' : 'text/plain') : null) },
      json: async () => route.json,
      arrayBuffer: async () => {
        const buf = route.buffer ?? Buffer.alloc(0);
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      },
    };
  };
  return { impl, calls };
}

function ctxWith(t, routes, inputs = { 'github-token': 'tok' }) {
  const { impl, calls } = stubFetch(routes);
  const { ctx } = makeTestCtx(t, {
    cwd: makeTmpDir(t),
    inputs,
    fetchImpl: impl,
    event: { pull_request: { number: 9, base: { ref: 'main', sha: 's' }, labels: [] } },
  });
  return { ctx, calls };
}

test('apiRequest sets auth, api-version and GHES base URL', async (t) => {
  const { ctx, calls } = ctxWith(t, [{ status: 200, json: { ok: true } }]);
  const res = await apiRequest(ctx, 'GET', '/repos/octo/demo/pulls/1');
  assert.equal(res.status, 200);
  assert.equal(calls[0].url, 'https://api.example.test/repos/octo/demo/pulls/1');
  assert.equal(calls[0].headers.authorization, 'Bearer tok');
  assert.equal(calls[0].headers['x-github-api-version'], '2022-11-28');
  assert.match(calls[0].headers['user-agent'], /improvement-gate/);
});

test('apiRequest omits auth without a token and wraps network errors', async (t) => {
  const { ctx, calls } = ctxWith(t, [{ status: 200, json: {} }], {});
  await apiRequest(ctx, 'GET', '/x');
  assert.equal(calls[0].headers.authorization, undefined);

  const failing = makeTestCtx(t, {
    cwd: makeTmpDir(t),
    fetchImpl: async () => {
      throw new Error('ECONNRESET');
    },
  }).ctx;
  await assert.rejects(apiRequest(failing, 'GET', '/y'), /network error calling GET \/y: ECONNRESET/);
});

test('upsertStickyComment creates when absent', async (t) => {
  const { ctx, calls } = ctxWith(t, [
    { status: 200, json: [{ id: 1, body: 'unrelated' }] },
    { status: 201, json: { id: 2 } },
  ]);
  const result = await upsertStickyComment(ctx, {
    prNumber: 9,
    marker: '<!-- improvement-gate:default -->',
    body: '<!-- improvement-gate:default -->\nhello',
  });
  assert.deepEqual(result, { action: 'created' });
  assert.match(calls[1].url, /\/issues\/9\/comments$/);
  assert.equal(calls[1].method, 'POST');
  assert.match(JSON.parse(calls[1].body).body, /^<!-- improvement-gate:default -->/);
});

test('upsertStickyComment updates the marked comment (second page)', async (t) => {
  const page1 = Array.from({ length: 100 }, (_, i) => ({ id: i, body: `noise ${i}` }));
  const { ctx, calls } = ctxWith(t, [
    { status: 200, json: page1 },
    { status: 200, json: [{ id: 777, body: '<!-- improvement-gate:default -->\nold report' }] },
    { status: 200, json: { id: 777 } },
  ]);
  const result = await upsertStickyComment(ctx, {
    prNumber: 9,
    marker: '<!-- improvement-gate:default -->',
    body: 'new body',
  });
  assert.deepEqual(result, { action: 'updated' });
  assert.match(calls[2].url, /\/issues\/comments\/777$/);
  assert.equal(calls[2].method, 'PATCH');
});

test('upsertStickyComment handles fork-PR 403 and updateOnly mode', async (t) => {
  const forbidden = ctxWith(t, [
    { status: 200, json: [] },
    { status: 403, json: { message: 'Resource not accessible by integration' } },
  ]);
  const result = await upsertStickyComment(forbidden.ctx, { prNumber: 9, marker: 'M', body: 'B' });
  assert.equal(result.action, 'skipped');
  assert.match(result.reason, /403.*fork/);

  const updateOnly = ctxWith(t, [{ status: 200, json: [] }]);
  const skipped = await upsertStickyComment(updateOnly.ctx, {
    prNumber: 9,
    marker: 'M',
    body: 'B',
    createIfMissing: false,
  });
  assert.equal(skipped.action, 'skipped');
  assert.match(skipped.reason, /no existing comment/);
});

test('findBaselineArtifact filters branch/expiry, picks newest, downloads zip', async (t) => {
  const zip = makeZip([{ name: 'b.json', data: '{}' }]);
  const { ctx, calls } = ctxWith(t, [
    {
      status: 200,
      json: {
        artifacts: [
          { id: 1, expired: false, created_at: '2026-07-01T00:00:00Z', workflow_run: { head_branch: 'main' } },
          { id: 2, expired: false, created_at: '2026-07-09T00:00:00Z', workflow_run: { head_branch: 'main' } },
          { id: 3, expired: true, created_at: '2026-07-10T00:00:00Z', workflow_run: { head_branch: 'main' } },
          { id: 4, expired: false, created_at: '2026-07-10T00:00:00Z', workflow_run: { head_branch: 'other' } },
        ],
      },
    },
    { status: 200, buffer: zip },
  ]);
  const found = await findBaselineArtifact(ctx, { name: 'improvement-gate-baseline', branch: 'main' });
  assert.equal(found.artifact.id, 2);
  assert.ok(found.buffer.equals(zip));
  assert.match(calls[0].url, /artifacts\?name=improvement-gate-baseline&per_page=100/);
  assert.match(calls[1].url, /artifacts\/2\/zip$/);

  const empty = ctxWith(t, [{ status: 200, json: { artifacts: [] } }]);
  assert.equal(await findBaselineArtifact(empty.ctx, { name: 'x', branch: 'main' }), null);

  const denied = ctxWith(t, [{ status: 403, json: {} }]);
  await assert.rejects(
    findBaselineArtifact(denied.ctx, { name: 'x', branch: 'main' }),
    /HTTP 403.*actions: read/,
  );
});
