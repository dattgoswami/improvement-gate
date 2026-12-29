import { writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { makeContext } from '../../src/context.js';
import { makeTmpDir } from './tmp.js';

/**
 * Build a real context against a synthetic GitHub Actions environment.
 * Captures log lines and provides the outputs/summary file paths.
 */
export function makeTestCtx(t, { cwd, inputs = {}, event = null, eventName = 'pull_request', env: extraEnv = {}, fetchImpl } = {}) {
  const scratch = makeTmpDir(t, 'gate-ctx-');
  const outputFile = path.join(scratch, 'output.txt');
  const summaryFile = path.join(scratch, 'summary.md');
  writeFileSync(outputFile, '');
  writeFileSync(summaryFile, '');

  const env = {
    GITHUB_OUTPUT: outputFile,
    GITHUB_STEP_SUMMARY: summaryFile,
    GITHUB_WORKSPACE: cwd,
    GITHUB_REPOSITORY: 'octo/demo',
    GITHUB_API_URL: 'https://api.example.test',
    GITHUB_SHA: 'e2e0000000000000000000000000000000000000',
    GITHUB_REF_NAME: 'main',
  };
  if (event) {
    const eventPath = path.join(scratch, 'event.json');
    writeFileSync(eventPath, JSON.stringify(event));
    env.GITHUB_EVENT_PATH = eventPath;
    env.GITHUB_EVENT_NAME = eventName;
  }
  for (const [name, value] of Object.entries(inputs)) {
    env[`INPUT_${name.replace(/ /g, '_').toUpperCase()}`] = value;
  }
  Object.assign(env, extraEnv);

  const logged = [];
  const ctx = makeContext(env, { write: (s) => logged.push(s), fetchImpl });
  return { ctx, outputFile, summaryFile, logged, env };
}

/** Parse a GITHUB_OUTPUT file (heredoc format) into { name: value }. */
export function readOutputs(file) {
  const text = readFileSync(file, 'utf8');
  const outputs = {};
  const re = /^(.+?)<<(\S+)\n([\s\S]*?)\n\2\n/gm;
  let match;
  while ((match = re.exec(text))) outputs[match[1]] = match[3];
  return outputs;
}
