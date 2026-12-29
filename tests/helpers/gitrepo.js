import { execFileSync } from 'node:child_process';

const gitEnv = {
  ...process.env,
  // Not os.devNull: on Windows that is `\\\\.\\nul`, which git rejects. Git for
  // Windows understands the literal /dev/null.
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Gate Test',
  GIT_AUTHOR_EMAIL: 'gate-test@example.com',
  GIT_COMMITTER_NAME: 'Gate Test',
  GIT_COMMITTER_EMAIL: 'gate-test@example.com',
};

export function git(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: gitEnv });
}

export function initRepo(dir) {
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'core.autocrlf', 'false');
}

/** Stage everything and commit; returns the commit sha. */
export function commitAll(dir, message) {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--no-gpg-sign', '-m', message);
  return git(dir, 'rev-parse', 'HEAD').trim();
}
