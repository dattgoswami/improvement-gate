import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMetric, aggregate } from '../src/compare.js';
import {
  fmtValue,
  buildReport,
  buildCommentBody,
  buildJsonReport,
  commentMarker,
  consoleLine,
  emitAnnotations,
} from '../src/report.js';
import { makeTestCtx } from './helpers/testctx.js';
import { makeTmpDir } from './helpers/tmp.js';

const metric = (overrides = {}) => ({
  id: 'coverage',
  name: 'Line coverage',
  type: 'lcov',
  direction: 'higher',
  policy: 'ratchet',
  maxRegression: 0,
  precision: 2,
  unit: '%',
  optional: false,
  ...overrides,
});

const meta = (baseline = {}, extra = {}) => ({
  mode: 'gate',
  gateId: 'default',
  version: '1.0.0',
  configPath: '.github/improvement-gate.json',
  enforce: true,
  baseline: { found: true, provenance: 'file x @ abc1234', warnings: [], ...baseline },
  ...extra,
});

test('fmtValue formats units', () => {
  assert.equal(fmtValue(85.5, metric()), '85.50%');
  assert.equal(fmtValue(1536, metric({ unit: 'bytes', precision: 0 })), '1.5 KB');
  assert.equal(fmtValue(345, metric({ unit: 'bytes', precision: 0 })), '345 B');
  assert.equal(fmtValue(1234567, metric({ unit: '', precision: 0 })), '1,234,567');
  assert.equal(fmtValue(12.5, metric({ unit: 'ms', precision: 1 })), '12.5 ms');
  assert.equal(fmtValue(undefined, metric()), '—');
});

test('buildReport renders verdict, table, banners and footer', () => {
  const results = [
    evaluateMetric(metric(), { value: 84, detail: 'x' }, 85),
    evaluateMetric(metric({ id: 'todos', name: 'TODOs', direction: 'lower', unit: '', precision: 0 }), { value: 3 }, 5),
  ];
  const gate = aggregate(results, { baselineFound: true, onMissingBaseline: 'warn', override: null });
  const md = buildReport(gate, meta());
  assert.match(md, /### 🚦 Improvement Gate — ❌ \*\*failed\*\*/);
  assert.match(md, /\*\*1 improved\*\* 🎉/);
  assert.match(md, /\| ❌ regressed \| \*\*Line coverage\*\*/);
  assert.match(md, /85\.00%/);
  assert.match(md, /-1\.00%/);
  assert.match(md, /✅ improved \| \*\*TODOs\*\*/);
  assert.match(md, /<details>/);
  assert.match(md, /Improvement Gate v1\.0\.0 · baseline: file x @ abc1234/);
});

test('buildReport shows overrides and missing-baseline banners', () => {
  const results = [evaluateMetric(metric(), { value: 84 }, 85)];
  const overridden = aggregate(results, {
    baselineFound: false,
    onMissingBaseline: 'warn',
    override: 'skipped by PR label "gate-skip"',
  });
  const md = buildReport(overridden, meta({ found: false, warnings: ['w1'] }, { enforce: false }));
  assert.match(md, /⚠️ \*\*passed \(overridden\)\*\*/);
  assert.match(md, /skipped by PR label/);
  assert.match(md, /baseline is missing/);
  assert.match(md, /> ⚠️ w1/);
});

test('comment body carries the marker and survives truncation', () => {
  const results = [evaluateMetric(metric(), { value: 90, detail: 'blah '.repeat(20_000) }, 85)];
  const gate = aggregate(results, { baselineFound: true, onMissingBaseline: 'warn', override: null });
  const md = buildReport(gate, meta());
  const body = buildCommentBody(md, 'default');
  assert.ok(body.startsWith(commentMarker('default')));
  assert.ok(body.length <= 60_000);
  assert.match(body, /details omitted/);
});

test('buildJsonReport is parseable and complete', () => {
  const results = [evaluateMetric(metric(), { value: 84 }, 85)];
  const gate = aggregate(results, { baselineFound: true, onMissingBaseline: 'warn', override: null });
  const parsed = JSON.parse(buildJsonReport(gate, meta()));
  assert.equal(parsed.passed, false);
  assert.equal(parsed.metrics[0].id, 'coverage');
  assert.equal(parsed.metrics[0].status, 'regressed');
  assert.equal(parsed.metrics[0].baseline, 85);
  assert.equal(parsed.counts.regressed, 1);
});

test('consoleLine and annotations', (t) => {
  const failing = evaluateMetric(metric(), { value: 84 }, 85);
  assert.match(consoleLine(failing), /❌ regressed {2}Line coverage: 84\.00% \(baseline 85\.00%, change -1\.00%\)/);

  const { ctx, logged } = makeTestCtx(t, { cwd: makeTmpDir(t) });
  const gate = aggregate([failing], { baselineFound: true, onMissingBaseline: 'warn', override: null });
  emitAnnotations(ctx, gate);
  assert.match(logged.join(''), /::error title=Improvement Gate::Line coverage: baseline 85\.00%/);

  const overriddenLog = makeTestCtx(t, { cwd: makeTmpDir(t) });
  const overridden = aggregate([failing], { baselineFound: true, onMissingBaseline: 'warn', override: 'label' });
  emitAnnotations(overriddenLog.ctx, overridden);
  assert.match(overriddenLog.logged.join(''), /::warning title=Improvement Gate::/);
  assert.doesNotMatch(overriddenLog.logged.join(''), /::error/);
});
