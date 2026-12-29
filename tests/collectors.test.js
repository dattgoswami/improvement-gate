import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { registry, CollectorError } from '../src/collectors/index.js';
import { jsonSelect, parseSelect, toFiniteNumber } from '../src/collectors/util.js';
import { makeIo } from '../src/io.js';
import { makeTmpDir, writeTree } from './helpers/tmp.js';

const noLog = { debug() {}, info() {}, warning() {}, error() {} };
const io = (t, files = {}) => {
  const dir = makeTmpDir(t);
  writeTree(dir, files);
  return makeIo(dir, noLog);
};
const collect = (type, cfg, ioObj) =>
  registry[type].collect({ ignoreDirs: ['.git', 'node_modules'], ...cfg }, ioObj);

// --- select/number helpers --------------------------------------------------

test('parseSelect / jsonSelect', () => {
  assert.deepEqual(parseSelect('total.lines.pct'), ['total', 'lines', 'pct']);
  assert.deepEqual(parseSelect('suites[0].cases[2].score'), ['suites', 0, 'cases', 2, 'score']);
  assert.deepEqual(parseSelect('[1].x'), [1, 'x']);
  assert.throws(() => parseSelect('a..b'), /invalid select/);
  assert.throws(() => parseSelect('a[b]'), /invalid select/);
  assert.equal(jsonSelect({ a: { b: [{ c: 7 }] } }, 'a.b[0].c'), 7);
  assert.equal(jsonSelect({ a: 1 }, 'a.b.c'), undefined);
});

test('toFiniteNumber', () => {
  assert.equal(toFiniteNumber(3.5, 'x'), 3.5);
  assert.equal(toFiniteNumber(' 42 ', 'x'), 42);
  assert.throws(() => toFiniteNumber('85.3%', 'x'), CollectorError);
  assert.throws(() => toFiniteNumber(Infinity, 'x'), CollectorError);
  assert.throws(() => toFiniteNumber('', 'x'), CollectorError);
});

// --- coverage collectors ----------------------------------------------------

const LCOV = `TN:
SF:src/a.js
FNF:2
FNH:1
LF:4
LH:3
BRF:2
BRH:1
end_of_record
SF:src/b.js
LF:6
LH:3
end_of_record
`;

test('lcov sums records across files and fields', async (t) => {
  const ioObj = io(t, { 'coverage/lcov.info': LCOV });
  const lines = await collect('lcov', { path: 'coverage/lcov.info' }, ioObj);
  assert.equal(lines.value, 60); // (3+3)/(4+6)
  assert.match(lines.detail, /6\/10 lines .* 2 source file/);
  const fns = await collect('lcov', { path: 'coverage/lcov.info', field: 'functions' }, ioObj);
  assert.equal(fns.value, 50);
  await assert.rejects(
    collect('lcov', { path: 'coverage/lcov.info', field: 'branches' }, io(t, { 'coverage/lcov.info': 'SF:x\nLF:1\nLH:1\n' })),
    /no branches records/,
  );
  await assert.rejects(collect('lcov', { path: 'missing.info' }, ioObj), /no files matched/);
});

test('cobertura reads rate attributes off the root element', async (t) => {
  const xml = `<?xml version="1.0" ?>\n<!DOCTYPE coverage SYSTEM "http://cobertura.sourceforge.net/xml/coverage-04.dtd">\n<coverage line-rate="0.855" branch-rate="0.7012" lines-covered="171" timestamp="0" version="7">\n</coverage>`;
  const ioObj = io(t, { 'coverage.xml': xml });
  assert.equal((await collect('cobertura', { path: 'coverage.xml' }, ioObj)).value, 85.5);
  assert.equal((await collect('cobertura', { path: 'coverage.xml', field: 'branches' }, ioObj)).value, 70.12);
  await assert.rejects(collect('cobertura', { path: 'nope.xml' }, ioObj), /file not found/);
  await assert.rejects(
    collect('cobertura', { path: 'bad.xml' }, io(t, { 'bad.xml': '<notcoverage/>' })),
    /no <coverage> element/,
  );
});

test('coverage-summary reads istanbul json-summary totals', async (t) => {
  const summary = {
    total: {
      lines: { total: 50, covered: 40, pct: 80 },
      branches: { total: 10, covered: 5, pct: 50 },
    },
  };
  const ioObj = io(t, { 'coverage/coverage-summary.json': JSON.stringify(summary) });
  const result = await collect('coverage-summary', {}, ioObj);
  assert.equal(result.value, 80);
  assert.equal(result.detail, '40/50 lines covered');
  assert.equal((await collect('coverage-summary', { field: 'branches' }, ioObj)).value, 50);
  await assert.rejects(
    collect('coverage-summary', {}, io(t, { 'coverage/coverage-summary.json': '{}' })),
    /no total\.lines\.pct/,
  );
});

// --- report collectors -------------------------------------------------------

test('eslint-json sums counts and lists top files', async (t) => {
  const report = [
    { filePath: '/repo/a.js', errorCount: 2, warningCount: 1 },
    { filePath: '/repo/b.js', errorCount: 0, warningCount: 4 },
  ];
  const ioObj = io(t, { 'eslint.json': JSON.stringify(report) });
  assert.equal((await collect('eslint-json', { path: 'eslint.json' }, ioObj)).value, 2);
  assert.equal((await collect('eslint-json', { path: 'eslint.json', field: 'warnings' }, ioObj)).value, 5);
  const problems = await collect('eslint-json', { path: 'eslint.json', field: 'problems' }, ioObj);
  assert.equal(problems.value, 7);
  assert.match(problems.detail, /b\.js.*4/);
  await assert.rejects(
    collect('eslint-json', { path: 'eslint.json' }, io(t, { 'eslint.json': '{"not":"array"}' })),
    /expected an array/,
  );
});

const JUNIT = `<?xml version="1.0"?>
<testsuites tests="3" failures="1">
  <testsuite name="a" tests="2" failures="1">
    <testcase name="t1"/>
    <testcase name="t2">
      <failure message="boom">stack</failure>
      <system-out><![CDATA[ fake <failure> inside cdata ]]></system-out>
    </testcase>
  </testsuite>
  <!-- a comment with <testcase name="ghost"/> -->
  <testsuite name="b" tests="1">
    <testcase name="t3"><skipped/></testcase>
  </testsuite>
</testsuites>`;

test('junit counts tags, ignoring CDATA and comments', async (t) => {
  const ioObj = io(t, { 'results/junit.xml': JUNIT });
  const cfg = { paths: ['results/*.xml'] };
  assert.equal((await collect('junit', cfg, ioObj)).value, 3);
  assert.equal((await collect('junit', { ...cfg, field: 'failures' }, ioObj)).value, 1);
  assert.equal((await collect('junit', { ...cfg, field: 'skipped' }, ioObj)).value, 1);
  const passed = await collect('junit', { ...cfg, field: 'passed' }, ioObj);
  assert.equal(passed.value, 1);
  assert.match(passed.detail, /3 tests, 1 failures/);
});

test('json-value selects nested numbers', async (t) => {
  const ioObj = io(t, { 'bench.json': JSON.stringify({ suites: [{ score: '91.5' }] }) });
  const result = await collect('json-value', { path: 'bench.json', select: 'suites[0].score' }, ioObj);
  assert.equal(result.value, 91.5);
  await assert.rejects(
    collect('json-value', { path: 'bench.json', select: 'suites[1].score' }, ioObj),
    /matched nothing/,
  );
});

// --- file collectors ----------------------------------------------------------

test('regex-count counts matches with details, skips binaries', async (t) => {
  const ioObj = io(t, {
    'src/a.js': '// TODO one\n// TODO two\n',
    'src/deep/b.js': 'todo lower\nTODO real\n',
    'src/c.txt': 'TODO not js\n',
  });
  ioObj.writeText('src/bin.js', ''); // placeholder, replaced below with binary
  const { writeFileSync } = await import('node:fs');
  writeFileSync(ioObj.resolve('src/bin.js'), Buffer.from([0x54, 0x4f, 0x44, 0x4f, 0x00, 0x54, 0x4f, 0x44, 0x4f]));

  const result = await collect('regex-count', { pattern: 'TODO', paths: ['src/**/*.js'] }, ioObj);
  assert.equal(result.value, 3);
  assert.match(result.detail, /src\/a\.js.*2 match/);

  const insensitive = await collect(
    'regex-count',
    { pattern: 'todo', flags: 'i', paths: ['src/**/*.js'] },
    ioObj,
  );
  assert.equal(insensitive.value, 4);

  const none = await collect('regex-count', { pattern: 'TODO', paths: ['gone/**'] }, ioObj);
  assert.equal(none.value, 0);
});

test('file-size sums bytes, optionally gzipped', async (t) => {
  const big = 'x'.repeat(10_000);
  const ioObj = io(t, { 'dist/app.js': big, 'dist/vendor.js': 'y'.repeat(500) });
  const plain = await collect('file-size', { paths: ['dist/*.js'] }, ioObj);
  assert.equal(plain.value, 10_500);
  const gz = await collect('file-size', { paths: ['dist/*.js'], gzip: true }, ioObj);
  const expected = gzipSync(Buffer.from(big), { level: 9 }).length + gzipSync(Buffer.from('y'.repeat(500)), { level: 9 }).length;
  assert.equal(gz.value, expected);
  await assert.rejects(collect('file-size', { paths: ['nope/*.js'] }, ioObj), /no files matched/);
});

test('file-count counts matches', async (t) => {
  const ioObj = io(t, { 'src/a.js': '', 'src/b.ts': '', 'src/c.js': '' });
  assert.equal((await collect('file-count', { paths: ['src/*.js'] }, ioObj)).value, 2);
  assert.equal((await collect('file-count', { paths: ['src/*.rs'] }, ioObj)).value, 0);
});

// --- command collector ---------------------------------------------------------

const node = JSON.stringify(process.execPath);

test('command parses stdout as a number', async (t) => {
  const ioObj = io(t);
  const result = await collect('command', { command: `${node} -e "console.log(42.5)"` }, ioObj);
  assert.equal(result.value, 42.5);
});

test('command extract pulls a number out of noise', async (t) => {
  const result = await collect(
    'command',
    {
      command: `${node} -e "console.log('coverage: 85.5% of lines')"`,
      extract: 'coverage: ([\\d.]+)%',
    },
    io(t),
  );
  assert.equal(result.value, 85.5);
});

test('command json mode selects into stdout JSON', async (t) => {
  const result = await collect(
    'command',
    {
      command: `${node} -e "console.log(JSON.stringify({bench:{ops:1234}}))"`,
      parse: 'json',
      select: 'bench.ops',
    },
    io(t),
  );
  assert.equal(result.value, 1234);
});

test('command failure modes', async (t) => {
  const ioObj = io(t);
  await assert.rejects(
    collect('command', { command: `${node} -e "console.error('bad'); process.exit(3)"` }, ioObj),
    /exited with code 3.*bad/s,
  );
  const ignored = await collect(
    'command',
    { command: `${node} -e "console.log(7); process.exit(3)"`, ignoreExitCode: true },
    ioObj,
  );
  assert.equal(ignored.value, 7);
  await assert.rejects(
    collect('command', { command: `${node} -e "console.log('not a number')"` }, ioObj),
    /not a finite number/,
  );
  await assert.rejects(
    collect('command', { command: `${node} -e "setTimeout(()=>{}, 2000)"`, timeoutMs: 400 }, ioObj),
    /timed out after 400ms/,
  );
  // On Windows the timeout kills the shell but not its child, which keeps the
  // temp directory locked until it exits.
  if (process.platform === 'win32') await delay(3000);
});
