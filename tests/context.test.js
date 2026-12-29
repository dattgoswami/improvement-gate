import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { escapeData, escapeProperty } from '../src/context.js';
import { makeTestCtx, readOutputs } from './helpers/testctx.js';
import { makeTmpDir } from './helpers/tmp.js';

test('escaping follows the workflow-command rules', () => {
  assert.equal(escapeData('50% done\r\nnext'), '50%25 done%0D%0Anext');
  assert.equal(escapeProperty('a:b,c%'), 'a%3Ab%2Cc%25');
});

test('inputs map through INPUT_* env vars (hyphens preserved)', (t) => {
  const { ctx } = makeTestCtx(t, {
    cwd: makeTmpDir(t),
    inputs: { 'github-token': 'tok-123', mode: 'baseline', enforce: 'false' },
  });
  assert.equal(ctx.inputs.token, 'tok-123');
  assert.equal(ctx.inputs.mode, 'baseline');
  assert.equal(ctx.inputs.enforce, false);
  assert.equal(ctx.inputs.comment, 'config');
});

test('boolean input rejects junk', (t) => {
  assert.throws(
    () => makeTestCtx(t, { cwd: makeTmpDir(t), inputs: { enforce: 'yep' } }),
    /must be "true" or "false"/,
  );
});

test('setOutput writes heredoc blocks, appendSummary appends', (t) => {
  const { ctx, outputFile, summaryFile } = makeTestCtx(t, { cwd: makeTmpDir(t) });
  ctx.setOutput('passed', 'true');
  ctx.setOutput('report', 'line1\nline2');
  const outputs = readOutputs(outputFile);
  assert.equal(outputs.passed, 'true');
  assert.equal(outputs.report, 'line1\nline2');

  ctx.appendSummary('# Title');
  ctx.appendSummary('body\n');
  assert.equal(readFileSync(summaryFile, 'utf8'), '# Title\nbody\n');
});

test('log emits workflow commands', (t) => {
  const { ctx, logged } = makeTestCtx(t, { cwd: makeTmpDir(t) });
  ctx.log.error('boom: x', { title: 'Improvement Gate' });
  ctx.log.warning('careful');
  ctx.log.group('Section');
  ctx.log.endgroup();
  assert.equal(logged[0], '::error title=Improvement Gate::boom: x\n');
  assert.equal(logged[1], '::warning::careful\n');
  assert.equal(logged[2], '::group::Section\n');
  assert.equal(logged[3], '::endgroup::\n');
});

test('PR event parsing', (t) => {
  const cwd = makeTmpDir(t);
  const { ctx } = makeTestCtx(t, {
    cwd,
    event: {
      pull_request: {
        number: 42,
        base: { ref: 'main', sha: 'abc123' },
        head: { sha: 'def456' },
        labels: [{ name: 'bug' }, { name: 'skip-gate' }],
      },
    },
  });
  assert.equal(ctx.isPR, true);
  assert.equal(ctx.pr.number, 42);
  assert.equal(ctx.pr.baseRef, 'main');
  assert.equal(ctx.pr.baseSha, 'abc123');
  assert.deepEqual(ctx.pr.labels, ['bug', 'skip-gate']);
  assert.deepEqual(ctx.repo, { owner: 'octo', repo: 'demo' });
  assert.equal(ctx.apiUrl, 'https://api.example.test');
});

test('non-PR events have pr=null', (t) => {
  const { ctx } = makeTestCtx(t, { cwd: makeTmpDir(t), event: { after: 'x' }, eventName: 'push' });
  assert.equal(ctx.isPR, false);
  assert.equal(ctx.pr, null);
});

test('working-directory input resolves against the workspace', (t) => {
  const cwd = makeTmpDir(t);
  const { ctx } = makeTestCtx(t, { cwd, inputs: { 'working-directory': 'packages/web' } });
  assert.equal(ctx.cwd, path.resolve(cwd, 'packages/web'));
});
