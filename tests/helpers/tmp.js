import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Create a temp dir cleaned up when the test (or subtest) finishes. */
export function makeTmpDir(t, prefix = 'impr-gate-') {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  // Windows cannot delete a directory while a child process still uses it.
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

/** Write a { 'rel/path': content } tree under root. */
export function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(root, ...rel.split('/'));
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
}
