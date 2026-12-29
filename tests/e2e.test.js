/**
 * End-to-end tests: spawn the real entrypoint (src/main.js) as GitHub's
 * runner would, against fixture git repositories, and assert on exit codes,
 * GITHUB_OUTPUT, the job summary and log annotations.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTmpDir, writeTree } from './helpers/tmp.js';
import { initRepo, commitAll } from './helpers/gitrepo.js';
import { readOutputs } from './helpers/testctx.js';

const MAIN = fileURLToPath(new URL('../src/main.js', import.meta.url));

const GATE_CONFIG = {
  skipLabel: 'skip-improvement-gate',
  metrics: [
    { id: 'todos', name: 'TODO markers', type: 'regex-count', pattern: 'TODO', paths: ['src/**/*.js'] },
  ],
};

/** Build a repo whose base commit has `baseTodos` TODOs and a committed baseline. */
function fixtureRepo(t, { baseTodos, headTodos, withBaseline = true, config = GATE_CONFIG }) {
  const dir = makeTmpDir(t, 'gate-e2e-');
  initRepo(dir);
  const todoLines = (n) => Array.from({ length: n }, (_, i) => `// TODO item ${i}`).join('\n') + '\n';
  const files = {
    '.github/improvement-gate.json': JSON.stringify(config, null, 2),
    'src/app.js': todoLines(baseTodos),
  };
  if (withBaseline) {
    files['.github/improvement-gate.baseline.json'] = JSON.stringify(
      { version: 1, metrics: { todos: { value: baseTodos } } },
      null,
      2,
    );
  }
  writeTree(dir, files);
  const baseSha = commitAll(dir, 'base');
  writeFileSync(path.join(dir, 'src/app.js'), todoLines(headTodos));
  return { dir, baseSha };
}

/** Run src/main.js with a synthetic Actions environment. */
function runGate(t, dir, { baseSha, inputs = {}, labels = [], eventName = 'pull_request' } = {}) {
  const scratch = makeTmpDir(t, 'gate-e2e-env-');
  const outputFile = path.join(scratch, 'output.txt');
  const summaryFile = path.join(scratch, 'summary.md');
  writeFileSync(outputFile, '');
  writeFileSync(summaryFile, '');

  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(GITHUB_|INPUT_|RUNNER_|ACTIONS_)/.test(key)) delete env[key];
  }
  Object.assign(env, {
    GITHUB_OUTPUT: outputFile,
    GITHUB_STEP_SUMMARY: summaryFile,
    GITHUB_WORKSPACE: dir,
    GITHUB_REPOSITORY: 'octo/demo',
    GITHUB_SHA: 'ffff000000000000000000000000000000000000',
    GITHUB_REF_NAME: 'main',
  });
  if (baseSha) {
    const eventPath = path.join(scratch, 'event.json');
    writeFileSync(
      eventPath,
      JSON.stringify({
        pull_request: {
          number: 12,
          base: { ref: 'main', sha: baseSha },
          head: { sha: 'headsha' },
          labels: labels.map((name) => ({ name })),
        },
      }),
    );
    env.GITHUB_EVENT_PATH = eventPath;
    env.GITHUB_EVENT_NAME = eventName;
  }
  for (const [name, value] of Object.entries(inputs)) {
    env[`INPUT_${name.replace(/ /g, '_').toUpperCase()}`] = value;
  }

  return new Promise((resolve) => {
    execFile(process.execPath, [MAIN], { cwd: dir, env, encoding: 'utf8' }, (error, stdout, stderr) => {
      resolve({
        code: error ? error.code ?? 1 : 0,
        stdout,
        stderr,
        outputs: readOutputs(outputFile),
        summary: readFileSync(summaryFile, 'utf8'),
      });
    });
  });
}

test('e2e: PR that improves the metric passes and celebrates', async (t) => {
  const { dir, baseSha } = fixtureRepo(t, { baseTodos: 2, headTodos: 1 });
  const result = await runGate(t, dir, { baseSha });
  assert.equal(result.code, 0, result.stdout);
  assert.equal(result.outputs.passed, 'true');
  assert.equal(result.outputs['improved-count'], '1');
  assert.match(result.summary, /✅ \*\*passed\*\*/);
  assert.match(result.summary, /\*\*1 improved\*\* 🎉/);
  assert.match(result.stdout, /Improvement Gate passed/);
  const report = JSON.parse(result.outputs.report);
  assert.equal(report.metrics[0].status, 'improved');
  assert.equal(report.metrics[0].baseline, 2);
  assert.equal(report.metrics[0].value, 1);
});

test('e2e: PR that regresses fails with annotation and outputs', async (t) => {
  const { dir, baseSha } = fixtureRepo(t, { baseTodos: 0, headTodos: 2 });
  const result = await runGate(t, dir, { baseSha });
  assert.equal(result.code, 1);
  assert.equal(result.outputs.passed, 'false');
  assert.equal(result.outputs['regressed-count'], '1');
  assert.match(result.summary, /❌ \*\*failed\*\*/);
  assert.match(result.stdout, /::error title=Improvement Gate::TODO markers: baseline 0 → 2/);
  assert.match(result.stdout, /::error title=Improvement Gate::Improvement Gate failed — regressed metric\(s\): todos/);
});

test('e2e: skip label overrides a failing gate', async (t) => {
  const { dir, baseSha } = fixtureRepo(t, { baseTodos: 0, headTodos: 3 });
  const result = await runGate(t, dir, { baseSha, labels: ['skip-improvement-gate'] });
  assert.equal(result.code, 0, result.stdout);
  assert.equal(result.outputs.passed, 'true');
  assert.match(result.summary, /passed \(overridden\)/);
  assert.match(result.summary, /skipped by PR label/);
  const report = JSON.parse(result.outputs.report);
  assert.equal(report.wouldHaveFailed, true);
});

test('e2e: enforce=false reports without failing', async (t) => {
  const { dir, baseSha } = fixtureRepo(t, { baseTodos: 0, headTodos: 1 });
  const result = await runGate(t, dir, { baseSha, inputs: { enforce: 'false' } });
  assert.equal(result.code, 0);
  assert.match(result.stdout, /::warning/);
  assert.match(result.summary, /enforce.*reporting only|Regressions found/);
});

test('e2e: missing baseline warns by default, fails when configured', async (t) => {
  const warn = fixtureRepo(t, { baseTodos: 1, headTodos: 1, withBaseline: false });
  const warnResult = await runGate(t, warn.dir, { baseSha: warn.baseSha });
  assert.equal(warnResult.code, 0, warnResult.stdout);
  assert.match(warnResult.summary, /baseline is missing/);
  assert.match(warnResult.summary, /🆕 new/);

  const strictConfig = { ...GATE_CONFIG, baseline: { onMissing: 'fail' } };
  const strict = fixtureRepo(t, { baseTodos: 1, headTodos: 1, withBaseline: false, config: strictConfig });
  const strictResult = await runGate(t, strict.dir, { baseSha: strict.baseSha });
  assert.equal(strictResult.code, 1);
  assert.match(strictResult.summary, /onMissing is "fail"/);
});

test('e2e: baseline tampering in the PR tree is ignored', async (t) => {
  const { dir, baseSha } = fixtureRepo(t, { baseTodos: 0, headTodos: 2 });
  // attacker edits the baseline to claim 100 TODOs were always fine
  writeFileSync(
    path.join(dir, '.github/improvement-gate.baseline.json'),
    JSON.stringify({ version: 1, metrics: { todos: { value: 100 } } }),
  );
  const result = await runGate(t, dir, { baseSha });
  assert.equal(result.code, 1, 'gate must still fail using the committed baseline');
});

test('e2e: baseline mode writes the file and reports idempotency', async (t) => {
  const { dir } = fixtureRepo(t, { baseTodos: 2, headTodos: 2, withBaseline: false });
  const first = await runGate(t, dir, { inputs: { mode: 'baseline' } });
  assert.equal(first.code, 0, first.stdout);
  assert.equal(first.outputs['baseline-changed'], 'true');
  assert.equal(first.outputs['baseline-path'], '.github/improvement-gate.baseline.json');
  const doc = JSON.parse(readFileSync(path.join(dir, '.github/improvement-gate.baseline.json'), 'utf8'));
  assert.equal(doc.metrics.todos.value, 2);
  assert.match(first.summary, /baseline updated/);

  const second = await runGate(t, dir, { inputs: { mode: 'baseline' } });
  assert.equal(second.outputs['baseline-changed'], 'false');
  assert.match(second.summary, /baseline unchanged/);
});

test('e2e: config errors fail fast with a readable message', async (t) => {
  const dir = makeTmpDir(t, 'gate-e2e-');
  writeTree(dir, { '.github/improvement-gate.json': JSON.stringify({ metrics: [{ id: 'x', type: 'wat' }] }) });
  const result = await runGate(t, dir, {});
  assert.equal(result.code, 1);
  assert.match(result.stdout, /::error title=Improvement Gate::Invalid improvement-gate configuration/);
  assert.match(result.stdout, /not a known collector/);

  const noConfig = await runGate(t, makeTmpDir(t, 'gate-e2e-'), {});
  assert.equal(noConfig.code, 1);
  assert.match(noConfig.stdout, /no config file found/);
});

test('e2e: bad mode input fails fast', async (t) => {
  const { dir } = fixtureRepo(t, { baseTodos: 1, headTodos: 1 });
  const result = await runGate(t, dir, { inputs: { mode: 'yolo' } });
  assert.equal(result.code, 1);
  assert.match(result.stdout, /"mode" must be "gate" or "baseline"/);
});

test('e2e: bad boolean input still produces a clean ::error', async (t) => {
  const { dir } = fixtureRepo(t, { baseTodos: 1, headTodos: 1 });
  const result = await runGate(t, dir, { inputs: { enforce: 'yep' } });
  assert.equal(result.code, 1);
  assert.match(result.stdout, /::error title=Improvement Gate::Input "enforce" must be "true" or "false"/);
});
