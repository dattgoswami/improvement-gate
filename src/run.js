/** Orchestrator: measure → baseline → compare → report → outputs. */

import { readFileSync } from 'node:fs';
import { makeIo } from './io.js';
import { loadConfig, ConfigError } from './config.js';
import { registry, CollectorError } from './collectors/index.js';
import { evaluateMetric, aggregate, roundTo } from './compare.js';
import { loadBaseline, writeBaseline } from './baseline.js';
import { upsertStickyComment } from './github.js';
import {
  buildReport,
  buildBaselineReport,
  buildCommentBody,
  buildJsonReport,
  commentMarker,
  consoleLine,
  emitAnnotations,
} from './report.js';

export function ownVersion() {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
}

/**
 * @param {ReturnType<typeof import('./context.js').makeContext>} ctx
 * @returns {Promise<number>} process exit code
 */
export async function run(ctx) {
  const version = ownVersion();
  const mode = ctx.inputs.mode;
  if (mode !== 'gate' && mode !== 'baseline') {
    throw new ConfigError([`input "mode" must be "gate" or "baseline", got "${mode}"`]);
  }

  ctx.log.info(`Improvement Gate v${version} — mode: ${mode}, working directory: ${ctx.cwd}`);
  if (ctx.eventName === 'pull_request_target') {
    ctx.log.warning(
      'Running on pull_request_target: the default checkout is the BASE branch, so the gate ' +
        'would compare the base against itself. Trigger on pull_request instead.',
    );
  }
  const io = makeIo(ctx.cwd, ctx.log);
  const { config, path: configPath } = loadConfig(io, ctx.inputs.config, registry);
  ctx.log.info(`Config: ${configPath} (${config.metrics.length} metric(s), gate id "${config.gateId}")`);

  // ---- measure ------------------------------------------------------------
  ctx.log.group(`Measuring ${config.metrics.length} metric(s)`);
  const measurements = [];
  for (const metric of config.metrics) {
    try {
      const { value, detail } = await registry[metric.type].collect(metric, io);
      measurements.push({ metric, value, detail });
      ctx.log.info(`  ${metric.id} = ${value}`);
    } catch (error) {
      if (!(error instanceof CollectorError)) throw error;
      measurements.push({ metric, error: error.message });
      ctx.log.warning(`measuring "${metric.id}" failed: ${error.message}`);
    }
  }
  ctx.log.endgroup();

  if (mode === 'baseline') {
    return runBaselineMode(ctx, io, config, configPath, measurements, version);
  }
  return runGateMode(ctx, io, config, configPath, measurements, version);
}

function runBaselineMode(ctx, io, config, configPath, measurements, version) {
  const hardFailures = measurements.filter((m) => m.error !== undefined && !m.metric.optional);
  if (hardFailures.length > 0) {
    for (const failure of hardFailures) {
      ctx.log.error(`cannot record baseline for "${failure.metric.id}": ${failure.error}`, {
        title: 'Improvement Gate',
      });
    }
    ctx.setOutput('passed', 'false');
    ctx.setOutput('baseline-changed', 'false');
    return 1;
  }
  const skipped = measurements.filter((m) => m.error !== undefined);
  for (const skip of skipped) {
    ctx.log.warning(`optional metric "${skip.metric.id}" not recorded: ${skip.error}`);
  }

  const write = writeBaseline(io, config, measurements, { sha: ctx.sha, roundTo });
  const summary = buildBaselineReport(measurements, write, { version, configPath });
  ctx.appendSummary(summary);
  ctx.log.info(
    write.changed ? `Baseline written to ${write.path}` : `Baseline at ${write.path} already up to date`,
  );

  ctx.setOutput('passed', 'true');
  ctx.setOutput('summary', summary);
  ctx.setOutput('baseline-changed', String(write.changed));
  ctx.setOutput('baseline-path', write.path);
  return 0;
}

async function runGateMode(ctx, io, config, configPath, measurements, version) {
  const baseline = await loadBaseline(ctx, io, config);
  for (const warning of baseline.warnings) ctx.log.warning(warning);
  ctx.log.info(`Baseline: ${baseline.provenance}${baseline.found ? '' : ' — not found'}`);

  const results = measurements.map((m) =>
    evaluateMetric(m.metric, m, baseline.values[m.metric.id]),
  );

  let override = null;
  if (config.skipLabel && ctx.pr?.labels.includes(config.skipLabel)) {
    override = `skipped by PR label "${config.skipLabel}"`;
  } else if (!ctx.inputs.enforce) {
    override = 'enforce input is "false" — reporting only';
  }

  const gate = aggregate(results, {
    baselineFound: baseline.found,
    onMissingBaseline: config.baseline.onMissing,
    override,
  });

  for (const result of gate.results) ctx.log.info(consoleLine(result));
  if (config.annotations) emitAnnotations(ctx, gate);

  const meta = {
    mode: 'gate',
    gateId: config.gateId,
    version,
    configPath,
    baseline,
    enforce: ctx.inputs.enforce,
  };
  const reportMd = buildReport(gate, meta);
  ctx.appendSummary(reportMd);

  ctx.setOutput('passed', String(!gate.failed));
  ctx.setOutput('regressed-count', String(gate.counts.regressed));
  ctx.setOutput('improved-count', String(gate.counts.improved));
  ctx.setOutput('summary', reportMd);
  ctx.setOutput('report', buildJsonReport(gate, meta));

  await maybeComment(ctx, config, gate, reportMd);

  if (gate.failed) {
    const failedIds = gate.failedMetrics.map((r) => r.id).join(', ');
    ctx.log.error(
      `Improvement Gate failed — regressed metric(s): ${failedIds}. ` +
        'See the job summary for the full report.',
      { title: 'Improvement Gate' },
    );
    return 1;
  }
  if (gate.wouldHaveFailed) {
    ctx.log.warning('Improvement Gate found regressions but is not enforcing (see report).');
  } else {
    ctx.log.info('Improvement Gate passed.');
  }
  return 0;
}

async function maybeComment(ctx, config, gate, reportMd) {
  const mode = ctx.inputs.comment === 'config' ? config.comment.mode : ctx.inputs.comment;
  if (!['always', 'on-failure', 'never'].includes(mode)) {
    throw new ConfigError([`input "comment" must be "config", "always", "on-failure" or "never", got "${mode}"`]);
  }
  if (mode === 'never') return;
  if (!ctx.isPR || !ctx.repo) return;
  if (!ctx.inputs.token) {
    ctx.log.notice('No github-token provided — skipping the PR comment.');
    return;
  }

  const failing = gate.failed || gate.wouldHaveFailed;
  // In on-failure mode we still refresh an existing comment when the gate
  // recovers, so a stale ❌ comment never outlives the regression it reported.
  const createIfMissing = mode === 'always' || failing;

  const result = await upsertStickyComment(ctx, {
    prNumber: ctx.pr.number,
    marker: commentMarker(config.gateId),
    body: buildCommentBody(reportMd, config.gateId),
    createIfMissing,
  });
  if (result.action === 'skipped') {
    ctx.log.notice(`PR comment skipped: ${result.reason}`);
  } else {
    ctx.log.info(`PR comment ${result.action}.`);
  }
}
