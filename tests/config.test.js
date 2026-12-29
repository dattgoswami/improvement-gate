import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripJsonComments, normalizeConfig, loadConfig, ConfigError, CONFIG_SEARCH_PATHS } from '../src/config.js';
import { registry } from '../src/collectors/index.js';
import { makeIo } from '../src/io.js';
import { makeTmpDir, writeTree } from './helpers/tmp.js';

const noLog = { debug() {}, info() {}, warning() {}, error() {} };

test('stripJsonComments', () => {
  const jsonc = `{
    // line comment
    "url": "http://example.com/x", /* block */
    "slash": "a\\"//b",
    "list": [1, 2, /* mid */ 3,],
    "n": 1,
  }`;
  const parsed = JSON.parse(stripJsonComments(jsonc));
  assert.deepEqual(parsed, { url: 'http://example.com/x', slash: 'a"//b', list: [1, 2, 3], n: 1 });
});

test('stripJsonComments keeps trailing comma when not before a closer', () => {
  assert.deepEqual(JSON.parse(stripJsonComments('[1, 2 , 3]')), [1, 2, 3]);
  assert.deepEqual(JSON.parse(stripJsonComments('[1,\n// c\n]')), [1]);
  assert.deepEqual(JSON.parse(stripJsonComments('{"a":1,/*x*/}')), { a: 1 });
});

const minimalMetric = { id: 'todos', type: 'regex-count', pattern: 'TODO', paths: ['src/**'] };

test('normalizeConfig fills defaults', () => {
  const config = normalizeConfig({ metrics: [minimalMetric] }, registry);
  const metric = config.metrics[0];
  assert.equal(metric.direction, 'lower');
  assert.equal(metric.policy, 'ratchet');
  assert.equal(metric.maxRegression, 0);
  assert.equal(metric.precision, 0);
  assert.equal(metric.name, 'todos');
  assert.equal(metric.optional, false);
  assert.deepEqual(metric.ignoreDirs, ['.git', 'node_modules']);
  assert.equal(config.gateId, 'default');
  assert.equal(config.baseline.source, 'file');
  assert.equal(config.baseline.path, '.github/improvement-gate.baseline.json');
  assert.equal(config.baseline.onMissing, 'warn');
  assert.equal(config.comment.mode, 'always');
  assert.equal(config.annotations, true);
  assert.equal(config.skipLabel, null);
});

test('explicit allowance suppresses the strict-ratchet default', () => {
  const config = normalizeConfig(
    { metrics: [{ ...minimalMetric, maxRegressionPercent: 5 }] },
    registry,
  );
  assert.equal(config.metrics[0].maxRegression, undefined);
  assert.equal(config.metrics[0].maxRegressionPercent, 5);
});

test('normalizeConfig aggregates all errors', () => {
  const bad = {
    typo: true,
    metrics: [
      { id: 'a b', type: 'nope' },
      { id: 'ok', type: 'command', command: 'x', policy: 'improve', maxRegression: 1 },
      { id: 'ok', type: 'file-count', paths: ['src/**'] },
      { id: 'bounds', type: 'regex-count', pattern: '(', paths: ['x'], min: 5, max: 1, precision: 99 },
    ],
  };
  const error = /** @type {ConfigError} */ (
    (() => {
      try {
        normalizeConfig(bad, registry);
        return null;
      } catch (e) {
        return e;
      }
    })()
  );
  assert.ok(error instanceof ConfigError);
  const text = error.errors.join('\n');
  assert.match(text, /unknown top-level key "typo"/);
  assert.match(text, /metrics\[0\]\.id/);
  assert.match(text, /not a known collector/);
  assert.match(text, /"improve" cannot be combined/);
  assert.match(text, /direction .* is required for type "command"|direction \("higher" or "lower"\) is required/);
  assert.match(text, /is duplicated/);
  assert.match(text, /min \(5\) must be <= max \(1\)/);
  assert.match(text, /precision must be an integer/);
  assert.match(text, /invalid "pattern"/);
});

test('unknown metric option keys are rejected per collector', () => {
  assert.throws(
    () => normalizeConfig({ metrics: [{ ...minimalMetric, gzip: true }] }, registry),
    /unknown key "gzip" for type "regex-count"/,
  );
});

test('direction required for ambiguous collectors', () => {
  assert.throws(
    () => normalizeConfig({ metrics: [{ id: 'x', type: 'json-value', path: 'r.json', select: 'a' }] }, registry),
    /direction/,
  );
  const ok = normalizeConfig(
    { metrics: [{ id: 'x', type: 'json-value', path: 'r.json', select: 'a', direction: 'higher' }] },
    registry,
  );
  assert.equal(ok.metrics[0].direction, 'higher');
});

test('junit direction default depends on field', () => {
  const config = normalizeConfig(
    {
      metrics: [
        { id: 'tests', type: 'junit', paths: ['r.xml'] },
        { id: 'skipped', type: 'junit', paths: ['r.xml'], field: 'skipped' },
      ],
    },
    registry,
  );
  assert.equal(config.metrics[0].direction, 'higher');
  assert.equal(config.metrics[1].direction, 'lower');
});

test('loadConfig searches the default locations', (t) => {
  const dir = makeTmpDir(t);
  writeTree(dir, {
    'improvement-gate.json': JSON.stringify({ metrics: [minimalMetric] }),
  });
  const io = makeIo(dir, noLog);
  const { config, path: found } = loadConfig(io, '', registry);
  assert.equal(found, 'improvement-gate.json');
  assert.equal(config.metrics.length, 1);
  assert.deepEqual(CONFIG_SEARCH_PATHS[0], '.github/improvement-gate.json');
});

test('loadConfig errors clearly', (t) => {
  const dir = makeTmpDir(t);
  const io = makeIo(dir, noLog);
  assert.throws(() => loadConfig(io, '', registry), /no config file found/);
  assert.throws(() => loadConfig(io, 'nope.json', registry), /config file not found: nope\.json/);
  writeTree(dir, { 'bad.json': '{ not json' });
  assert.throws(() => loadConfig(io, 'bad.json', registry), /could not parse bad\.json/);
});
