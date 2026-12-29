import { test } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import path from 'node:path';
import { expandBraces, globMatch, globWalk, normalizePath } from '../src/glob.js';
import { makeTmpDir, writeTree } from './helpers/tmp.js';

test('normalizePath cleans separators', () => {
  assert.equal(normalizePath('.\\src\\a.js'), 'src/a.js');
  assert.equal(normalizePath('./src//a.js'), 'src/a.js');
  assert.equal(normalizePath('src/'), 'src');
});

test('expandBraces', () => {
  assert.deepEqual(expandBraces('a{b,c}d'), ['abd', 'acd']);
  assert.deepEqual(expandBraces('*.{js,ts}'), ['*.js', '*.ts']);
  assert.deepEqual(expandBraces('x{1,2}y{a,b}'), ['x1ya', 'x1yb', 'x2ya', 'x2yb']);
  assert.deepEqual(expandBraces('plain'), ['plain']);
  assert.throws(() => expandBraces('a{b{c,d}}'), /nested/i);
  assert.throws(() => expandBraces('a{b'), /Unbalanced/i);
});

test('globMatch semantics', () => {
  assert.ok(globMatch('src/**/*.js', 'src/a.js'));
  assert.ok(globMatch('src/**/*.js', 'src/x/y/b.js'));
  assert.ok(!globMatch('src/**/*.js', 'lib/a.js'));
  assert.ok(!globMatch('src/**/*.js', 'src/a.ts'));
  assert.ok(globMatch('**/*.md', 'README.md'));
  assert.ok(globMatch('**/*.md', 'docs/deep/notes.md'));
  assert.ok(!globMatch('*.md', 'docs/notes.md'));
  assert.ok(globMatch('a?c.txt', 'abc.txt'));
  assert.ok(!globMatch('a?c.txt', 'ac.txt'));
  assert.ok(globMatch('a/**/z.txt', 'a/z.txt'));
  assert.ok(globMatch('a/**/z.txt', 'a/b/c/z.txt'));
  assert.ok(globMatch('src/**', 'src/deep/thing.bin'));
  assert.ok(globMatch('src/*.{js,ts}', 'src/a.ts'));
  assert.ok(globMatch('src/*.js', 'src\\a.js'), 'backslash paths are normalised');
  assert.ok(globMatch('.github/*.json', '.github/gate.json'));
  assert.throws(() => globMatch('a**b', 'x'), /own path segment/);
  assert.throws(() => globMatch('', 'x'), /Invalid glob/);
});

test('regex specials in patterns are literal', () => {
  assert.ok(globMatch('a+b/c.txt', 'a+b/c.txt'));
  assert.ok(!globMatch('a.b', 'axb'));
  assert.ok(globMatch('v1.2/(x)/y.js', 'v1.2/(x)/y.js'));
});

test('globWalk finds, prunes and sorts', (t) => {
  const dir = makeTmpDir(t);
  writeTree(dir, {
    'src/b.js': '1',
    'src/a.js': '1',
    'src/util/c.js': '1',
    'src/readme.md': 'x',
    'node_modules/pkg/index.js': '1',
    '.git/objects/x.js': '1',
    'vendor/lib.js': '1',
  });
  assert.deepEqual(globWalk(dir, 'src/**/*.js'), ['src/a.js', 'src/b.js', 'src/util/c.js']);
  assert.deepEqual(globWalk(dir, '**/*.js', { exclude: ['vendor/**'] }), [
    'src/a.js',
    'src/b.js',
    'src/util/c.js',
  ]);
  // custom ignoreDirs replaces the default set
  const withVendorIgnored = globWalk(dir, '**/*.js', { ignoreDirs: ['vendor', 'node_modules', '.git'] });
  assert.deepEqual(withVendorIgnored, ['src/a.js', 'src/b.js', 'src/util/c.js']);
  assert.deepEqual(globWalk(dir, '**/*.py'), []);
  assert.deepEqual(globWalk(path.join(dir, 'missing-root'), '**/*'), []);
});

test('globWalk skips symlinks', { skip: process.platform === 'win32' }, (t) => {
  const dir = makeTmpDir(t);
  writeTree(dir, { 'real/file.js': '1' });
  symlinkSync(path.join(dir, 'real'), path.join(dir, 'linked'));
  symlinkSync(path.join(dir, 'real/file.js'), path.join(dir, 'file-link.js'));
  assert.deepEqual(globWalk(dir, '**/*.js'), ['real/file.js']);
});
