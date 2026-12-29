import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMetric, aggregate, roundTo } from '../src/compare.js';

const metric = (overrides = {}) => ({
  id: 'm',
  name: 'Metric',
  type: 'json-value',
  direction: 'higher',
  policy: 'ratchet',
  maxRegression: 0,
  precision: 2,
  unit: '%',
  optional: false,
  ...overrides,
});

test('ratchet verdicts, higher-is-better', () => {
  assert.equal(evaluateMetric(metric(), { value: 90 }, 85).status, 'improved');
  assert.equal(evaluateMetric(metric(), { value: 85 }, 85).status, 'unchanged');
  const regressed = evaluateMetric(metric(), { value: 84.99 }, 85);
  assert.equal(regressed.status, 'regressed');
  assert.equal(regressed.failed, true);
  assert.equal(regressed.delta, -0.01);
});

test('lower-is-better flips the direction', () => {
  const m = metric({ direction: 'lower', unit: '', precision: 0 });
  assert.equal(evaluateMetric(m, { value: 3 }, 5).status, 'improved');
  const worse = evaluateMetric(m, { value: 6 }, 5);
  assert.equal(worse.status, 'regressed');
  assert.equal(worse.failed, true);
});

test('absolute allowance tolerates small regressions', () => {
  const m = metric({ maxRegression: 0.5 });
  const within = evaluateMetric(m, { value: 84.5 }, 85);
  assert.equal(within.status, 'regressed-tolerated');
  assert.equal(within.failed, false);
  const beyond = evaluateMetric(m, { value: 84.49 }, 85);
  assert.equal(beyond.status, 'regressed');
  assert.equal(beyond.failed, true);
});

test('percent allowance is baseline-relative', () => {
  const m = metric({ direction: 'lower', maxRegression: undefined, maxRegressionPercent: 10, precision: 0, unit: '' });
  assert.equal(evaluateMetric(m, { value: 219 }, 200).status, 'regressed-tolerated');
  assert.equal(evaluateMetric(m, { value: 220 }, 200).status, 'regressed-tolerated');
  assert.equal(evaluateMetric(m, { value: 221 }, 200).status, 'regressed');
});

test('rounding kills float noise', () => {
  const result = evaluateMetric(metric(), { value: 85.71428 }, 85.71429);
  assert.equal(result.status, 'unchanged');
  assert.equal(result.failed, false);
  assert.equal(roundTo(85.71428, 2), 85.71);
});

test('improve policy requires strict improvement', () => {
  const m = metric({ policy: 'improve', maxRegression: undefined });
  assert.equal(evaluateMetric(m, { value: 86 }, 85).failed, false);
  const same = evaluateMetric(m, { value: 85 }, 85);
  assert.equal(same.failed, true);
  assert.match(same.notes.join(' '), /strictly improve/);
  // no baseline -> new, not failed
  assert.equal(evaluateMetric(m, { value: 85 }, undefined).failed, false);
});

test('report policy never fails, even on bounds', () => {
  const m = metric({ policy: 'report', min: 90 });
  const result = evaluateMetric(m, { value: 50 }, 85);
  assert.equal(result.status, 'regressed');
  assert.equal(result.failed, false);
  assert.match(result.notes.join(' '), /below hard minimum/);
});

test('hard bounds apply independently of the baseline', () => {
  const m = metric({ min: 60 });
  const newButLow = evaluateMetric(m, { value: 50 }, undefined);
  assert.equal(newButLow.status, 'new');
  assert.equal(newButLow.failed, true);
  const maxed = evaluateMetric(metric({ max: 100, direction: 'lower' }), { value: 101 }, 50);
  assert.equal(maxed.failed, true);
});

test('collector errors respect optional and report', () => {
  assert.equal(evaluateMetric(metric(), { error: 'boom' }, 85).failed, true);
  assert.equal(evaluateMetric(metric({ optional: true }), { error: 'boom' }, 85).failed, false);
  assert.equal(evaluateMetric(metric({ policy: 'report' }), { error: 'boom' }, 85).failed, false);
});

test('aggregate counts, missing baseline policy and override', () => {
  const results = [
    evaluateMetric(metric(), { value: 90 }, 85),
    evaluateMetric(metric({ id: 'b' }), { value: 80 }, 85),
    evaluateMetric(metric({ id: 'c' }), { value: 1 }, undefined),
  ];
  const gate = aggregate(results, { baselineFound: true, onMissingBaseline: 'warn', override: null });
  assert.deepEqual(
    { improved: gate.counts.improved, regressed: gate.counts.regressed, new: gate.counts.new },
    { improved: 1, regressed: 1, new: 1 },
  );
  assert.equal(gate.failed, true);

  const overridden = aggregate(results, { baselineFound: true, onMissingBaseline: 'warn', override: 'label' });
  assert.equal(overridden.failed, false);
  assert.equal(overridden.wouldHaveFailed, true);

  const missingWarn = aggregate([results[0]], { baselineFound: false, onMissingBaseline: 'warn', override: null });
  assert.equal(missingWarn.failed, false);
  assert.match(missingWarn.notes.join(' '), /baseline is missing/);

  const missingFail = aggregate([results[0]], { baselineFound: false, onMissingBaseline: 'fail', override: null });
  assert.equal(missingFail.failed, true);
});
