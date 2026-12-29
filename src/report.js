/** Markdown report card, PR comment body, annotations and JSON output. */

const COMMENT_LIMIT = 60_000;

function fmtNumber(value, precision) {
  const fixed = Math.abs(value).toFixed(precision);
  const [int, frac] = fixed.split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${value < 0 ? '-' : ''}${grouped}${frac ? '.' + frac : ''}`;
}

function fmtBytes(value) {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs < 1024) return `${sign}${abs} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let size = abs;
  let unit = 'B';
  for (const next of units) {
    if (size < 1024) break;
    size /= 1024;
    unit = next;
  }
  return `${sign}${size.toFixed(size >= 100 ? 0 : 1)} ${unit}`;
}

/** Format a metric value with its unit. */
export function fmtValue(value, metric) {
  if (value === undefined) return '—';
  if (metric.unit === 'bytes') return fmtBytes(value);
  if (metric.unit === '%') return `${fmtNumber(value, metric.precision)}%`;
  const num = fmtNumber(value, metric.precision);
  return metric.unit ? `${num} ${metric.unit}` : num;
}

function fmtDelta(delta, metric) {
  if (delta === undefined) return '—';
  if (delta === 0) return '±0';
  return `${delta > 0 ? '+' : '-'}${fmtValue(Math.abs(delta), metric)}`;
}

function fmtAllowance(metric) {
  if (metric.policy === 'improve') return 'must improve';
  if (metric.policy === 'report') return '—';
  if (metric.maxRegressionPercent !== undefined) return `${metric.maxRegressionPercent}%`;
  if (metric.maxRegression !== undefined && metric.maxRegression > 0) {
    return fmtValue(metric.maxRegression, metric);
  }
  return 'none';
}

function statusLabel(result) {
  const report = result.metric.policy === 'report';
  switch (result.status) {
    case 'improved':
      return report ? 'ℹ️ improved' : '✅ improved';
    case 'unchanged':
      return report ? 'ℹ️ unchanged' : '✅ unchanged';
    case 'regressed-tolerated':
      return report ? 'ℹ️ regressed' : '⚠️ regressed (allowed)';
    case 'regressed':
      return report ? 'ℹ️ regressed' : result.failed ? '❌ regressed' : '⚠️ regressed';
    case 'new':
      return result.failed ? '❌ new' : '🆕 new';
    case 'error':
      return result.failed ? '❌ error' : '⚠️ error';
    default:
      return result.status;
  }
}

const escapeCell = (text) => String(text).replaceAll('|', '\\|').replaceAll('\n', ' ');

function buildTable(results) {
  const lines = [
    '| Status | Metric | Baseline | Current | Change | Allowed regression |',
    '|:--|:--|--:|--:|--:|:--|',
  ];
  for (const r of results) {
    const notes = r.notes.length > 0 ? `<br><sub>${escapeCell(r.notes.join('; '))}</sub>` : '';
    lines.push(
      `| ${statusLabel(r)} | **${escapeCell(r.name)}**${notes} ` +
        `| ${escapeCell(fmtValue(r.baseline, r.metric))} ` +
        `| ${escapeCell(fmtValue(r.value, r.metric))} ` +
        `| ${escapeCell(fmtDelta(r.delta, r.metric))} ` +
        `| ${escapeCell(fmtAllowance(r.metric))} |`,
    );
  }
  return lines.join('\n');
}

function buildDetails(results) {
  const blocks = [];
  for (const r of results) {
    if (!r.detail) continue;
    blocks.push(`<details>\n<summary>${escapeCell(r.name)}</summary>\n\n${r.detail}\n\n</details>`);
  }
  return blocks.join('\n');
}

/**
 * Build the Markdown report used for both the job summary and PR comment.
 *
 * @param {any} gate result of aggregate()
 * @param {{ mode: string, version: string, configPath: string, baseline: any, enforce: boolean }} meta
 */
export function buildReport(gate, meta) {
  const parts = [];
  const verdict = gate.failed ? '❌ **failed**' : gate.wouldHaveFailed ? '⚠️ **passed (overridden)**' : '✅ **passed**';
  parts.push(`### 🚦 Improvement Gate — ${verdict}`);

  const banners = [];
  if (!meta.enforce && gate.wouldHaveFailed) {
    banners.push('> ⚠️ Regressions found, but `enforce` is off — reporting only.');
  }
  if (gate.override) {
    banners.push(`> ⚠️ ${gate.override}`);
  }
  for (const note of gate.notes) banners.push(`> ⚠️ ${note}`);
  for (const warning of meta.baseline.warnings ?? []) banners.push(`> ⚠️ ${warning}`);
  if (banners.length > 0) parts.push(banners.join('\n'));

  const c = gate.counts;
  const summaryBits = [];
  if (c.improved) summaryBits.push(`**${c.improved} improved** 🎉`);
  if (c.unchanged) summaryBits.push(`${c.unchanged} unchanged`);
  if (c.tolerated) summaryBits.push(`${c.tolerated} within allowance`);
  if (c.regressed) summaryBits.push(`**${c.regressed} regressed**`);
  if (c.new) summaryBits.push(`${c.new} new`);
  if (c.errors) summaryBits.push(`${c.errors} errored`);
  if (summaryBits.length > 0) parts.push(summaryBits.join(' · '));

  parts.push(buildTable(gate.results));

  const details = buildDetails(gate.results);
  if (details) parts.push(details);

  parts.push(
    `<sub>Improvement Gate v${meta.version} · baseline: ${escapeCell(meta.baseline.provenance)}` +
      ` · config: \`${meta.configPath}\`</sub>`,
  );
  return parts.join('\n\n');
}

/** Report for `mode: baseline` runs. */
export function buildBaselineReport(measurements, write, meta) {
  const parts = [
    `### 🚦 Improvement Gate — baseline ${write.changed ? 'updated' : 'unchanged'}`,
    `Recorded ${Object.keys(write.metrics).length} metric(s) to \`${write.path}\`.`,
  ];
  const lines = ['| Metric | Value |', '|:--|--:|'];
  for (const m of measurements) {
    if (m.error !== undefined) continue;
    lines.push(`| **${escapeCell(m.metric.name)}** | ${escapeCell(fmtValue(m.value, m.metric))} |`);
  }
  parts.push(lines.join('\n'));
  parts.push(`<sub>Improvement Gate v${meta.version} · config: \`${meta.configPath}\`</sub>`);
  return parts.join('\n\n');
}

/** Marker identifying the sticky comment for a given gate id. */
export function commentMarker(gateId) {
  return `<!-- improvement-gate:${gateId} -->`;
}

/** Comment body = marker + report, kept under GitHub's comment size limit. */
export function buildCommentBody(reportMd, gateId) {
  let body = `${commentMarker(gateId)}\n${reportMd}`;
  if (body.length > COMMENT_LIMIT) {
    body = body.replace(/<details>[\s\S]*?<\/details>/g, '_(details omitted — see the job summary)_');
  }
  if (body.length > COMMENT_LIMIT) {
    body = body.slice(0, COMMENT_LIMIT - 40) + '\n\n…(truncated — see the job summary)';
  }
  return body;
}

/** One console line per metric. */
export function consoleLine(result) {
  const base =
    result.baseline !== undefined
      ? ` (baseline ${fmtValue(result.baseline, result.metric)}, change ${fmtDelta(result.delta, result.metric)})`
      : '';
  const value = result.value !== undefined ? fmtValue(result.value, result.metric) : 'n/a';
  return `${statusLabel(result)}  ${result.name}: ${value}${base}`;
}

/** Emit ::error / ::warning annotations for failing metrics. */
export function emitAnnotations(ctx, gate) {
  for (const result of gate.results) {
    if (!result.failed && !(gate.override && result.status === 'regressed')) continue;
    const message =
      `${result.name}: ${result.status === 'error' ? result.notes.join('; ') : `baseline ${fmtValue(result.baseline, result.metric)} → ${fmtValue(result.value, result.metric)} (change ${fmtDelta(result.delta, result.metric)}, allowed ${fmtAllowance(result.metric)})`}`;
    if (gate.override || !result.failed) {
      ctx.log.warning(message, { title: 'Improvement Gate' });
    } else {
      ctx.log.error(message, { title: 'Improvement Gate' });
    }
  }
}

/** Machine-readable result for the `report` output. */
export function buildJsonReport(gate, meta) {
  return JSON.stringify({
    version: 1,
    passed: !gate.failed,
    wouldHaveFailed: gate.wouldHaveFailed,
    override: gate.override,
    mode: meta.mode,
    gateId: meta.gateId,
    counts: gate.counts,
    baseline: { found: meta.baseline.found, provenance: meta.baseline.provenance },
    metrics: gate.results.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.metric.type,
      policy: r.metric.policy,
      direction: r.metric.direction,
      unit: r.metric.unit,
      status: r.status,
      failed: r.failed,
      value: r.value,
      baseline: r.baseline,
      delta: r.delta,
      notes: r.notes,
    })),
  });
}
