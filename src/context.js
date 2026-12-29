/**
 * GitHub Actions runtime protocol, implemented directly on top of the
 * documented environment contract (INPUT_* variables, GITHUB_OUTPUT /
 * GITHUB_STEP_SUMMARY files and `::` workflow commands) so the action needs
 * no runtime dependencies.
 */

import { appendFileSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

/** Escape a workflow-command message payload. */
export function escapeData(value) {
  return String(value)
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
}

/** Escape a workflow-command property (title=, file=, ...). */
export function escapeProperty(value) {
  return escapeData(value).replaceAll(':', '%3A').replaceAll(',', '%2C');
}

function formatCommand(command, properties, message) {
  const props = Object.entries(properties ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}=${escapeProperty(v)}`)
    .join(',');
  return `::${command}${props ? ' ' + props : ''}::${escapeData(message)}\n`;
}

/**
 * Build the execution context from an environment map.
 *
 * @param {Record<string, string | undefined>} env
 * @param {{ write?: (s: string) => void, fetchImpl?: typeof fetch }} [opts]
 */
export function makeContext(env = process.env, opts = {}) {
  const write = opts.write ?? ((s) => process.stdout.write(s));

  const getInput = (name) => {
    const key = `INPUT_${name.replace(/ /g, '_').toUpperCase()}`;
    return (env[key] ?? '').trim();
  };

  const getBooleanInput = (name, fallback) => {
    const raw = getInput(name).toLowerCase();
    if (raw === '') return fallback;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    throw new Error(`Input "${name}" must be "true" or "false", got "${raw}"`);
  };

  let event = {};
  if (env.GITHUB_EVENT_PATH) {
    try {
      event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    } catch {
      event = {};
    }
  }

  const [owner, repo] = (env.GITHUB_REPOSITORY ?? '').split('/');
  const eventName = env.GITHUB_EVENT_NAME ?? '';
  const prPayload = event.pull_request;
  const isPR =
    (eventName === 'pull_request' || eventName === 'pull_request_target') &&
    Boolean(prPayload);

  const workingDirectory = getInput('working-directory') || '.';
  const cwd = path.resolve(env.GITHUB_WORKSPACE ?? process.cwd(), workingDirectory);

  const log = {
    info: (msg) => write(`${msg}\n`),
    debug: (msg) => write(formatCommand('debug', {}, msg)),
    notice: (msg, properties) => write(formatCommand('notice', properties, msg)),
    warning: (msg, properties) => write(formatCommand('warning', properties, msg)),
    error: (msg, properties) => write(formatCommand('error', properties, msg)),
    group: (name) => write(`::group::${escapeData(name)}\n`),
    endgroup: () => write('::endgroup::\n'),
  };

  const setOutput = (name, value) => {
    const file = env.GITHUB_OUTPUT;
    const str = String(value);
    if (!file) {
      log.debug(`GITHUB_OUTPUT not set; skipping output "${name}"`);
      return;
    }
    const delimiter = `gh_out_${randomUUID()}`;
    appendFileSync(file, `${name}<<${delimiter}\n${str}\n${delimiter}\n`);
  };

  const appendSummary = (markdown) => {
    const file = env.GITHUB_STEP_SUMMARY;
    if (!file) {
      log.debug('GITHUB_STEP_SUMMARY not set; skipping job summary');
      return;
    }
    appendFileSync(file, markdown.endsWith('\n') ? markdown : markdown + '\n');
  };

  return {
    env,
    cwd,
    getInput,
    getBooleanInput,
    inputs: {
      config: getInput('config'),
      mode: getInput('mode') || 'gate',
      token: getInput('github-token'),
      comment: getInput('comment') || 'config',
      enforce: getBooleanInput('enforce', true),
      workingDirectory,
    },
    event,
    eventName,
    repo: owner && repo ? { owner, repo } : null,
    apiUrl: env.GITHUB_API_URL || 'https://api.github.com',
    serverUrl: env.GITHUB_SERVER_URL || 'https://github.com',
    sha: env.GITHUB_SHA ?? '',
    refName: env.GITHUB_REF_NAME ?? '',
    runId: env.GITHUB_RUN_ID ?? '',
    isPR,
    pr: isPR
      ? {
          number: prPayload.number,
          baseRef: prPayload.base?.ref ?? env.GITHUB_BASE_REF ?? '',
          baseSha: prPayload.base?.sha ?? '',
          headSha: prPayload.head?.sha ?? '',
          labels: (prPayload.labels ?? []).map((l) => l?.name).filter(Boolean),
        }
      : null,
    log,
    setOutput,
    appendSummary,
    fetchImpl: opts.fetchImpl ?? globalThis.fetch,
  };
}
