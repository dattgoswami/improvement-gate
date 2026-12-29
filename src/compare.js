/**
 * The verdict engine: pure functions that turn (metric config, measurement,
 * baseline value) into a per-metric result, and per-metric results into a
 * gate outcome.
 *
 * All comparisons happen on values rounded to the metric's configured
 * precision. That makes ratchets stable: a coverage report that wobbles by
 * 1e-6 between runs cannot fail a zero-tolerance gate.
 */

/** @typedef {'improved'|'unchanged'|'regressed-tolerated'|'regressed'|'new'|'error'} MetricStatus */

export function roundTo(value, precision) {
  return Number(value.toFixed(precision));
}

/**
 * Evaluate one metric.
 *
 * @param {any} metric normalised metric config
 * @param {{ value?: number, detail?: string, error?: string }} measurement
 * @param {number | undefined} baselineValue
 */
export function evaluateMetric(metric, measurement, baselineValue) {
  const result = {
    id: metric.id,
    name: metric.name,
    metric,
    detail: measurement.detail,
    /** @type {MetricStatus} */ status: 'new',
    failed: false,
    notes: /** @type {string[]} */ ([]),
    value: undefined,
    baseline: undefined,
    delta: undefined,
    allowed: undefined,
  };

  if (measurement.error !== undefined || !Number.isFinite(measurement.value)) {
    result.status = 'error';
    result.notes.push(measurement.error ?? 'collector returned a non-finite value');
    if (metric.optional) {
      result.notes.push('metric is optional — not counted against the gate');
    } else if (metric.policy === 'report') {
      result.notes.push('policy is "report" — not counted against the gate');
    } else {
      result.failed = true;
    }
    return result;
  }

  const value = roundTo(measurement.value, metric.precision);
  result.value = value;

  let boundsViolated = false;
  if (metric.min !== undefined && value < metric.min) {
    boundsViolated = true;
    result.notes.push(`below hard minimum ${metric.min}`);
  }
  if (metric.max !== undefined && value > metric.max) {
    boundsViolated = true;
    result.notes.push(`above hard maximum ${metric.max}`);
  }

  if (baselineValue === undefined || !Number.isFinite(baselineValue)) {
    result.status = 'new';
    result.notes.push('no baseline value — recorded as new');
  } else {
    const baseline = roundTo(baselineValue, metric.precision);
    result.baseline = baseline;
    const delta = roundTo(value - baseline, metric.precision);
    result.delta = delta;
    // Positive `worse` means the metric moved in the bad direction.
    const worse = metric.direction === 'higher' ? -delta : delta;

    if (worse < 0) {
      result.status = 'improved';
    } else if (worse === 0) {
      result.status = 'unchanged';
    } else {
      const allowed =
        metric.maxRegression !== undefined
          ? metric.maxRegression
          : metric.maxRegressionPercent !== undefined
            ? Math.abs(baseline) * (metric.maxRegressionPercent / 100)
            : 0;
      result.allowed = allowed;
      // Epsilon two decades below the metric's precision: float noise in the
      // allowance never flips the verdict, real regressions always do.
      const epsilon = 10 ** -(metric.precision + 2);
      result.status = worse <= allowed + epsilon ? 'regressed-tolerated' : 'regressed';
    }

    if (metric.policy === 'ratchet') {
      result.failed = result.status === 'regressed';
    } else if (metric.policy === 'improve') {
      result.failed = result.status !== 'improved';
      if (result.failed) {
        result.notes.push('policy "improve" requires this metric to strictly improve');
      }
    }
  }

  if (boundsViolated && metric.policy !== 'report') {
    result.failed = true;
  }
  if (metric.policy === 'report' && result.failed) {
    result.failed = false;
  }

  return result;
}

/**
 * Aggregate per-metric results into the gate outcome.
 *
 * @param {ReturnType<typeof evaluateMetric>[]} results
 * @param {{ baselineFound: boolean, onMissingBaseline: 'warn'|'fail', override: string | null }} options
 */
export function aggregate(results, { baselineFound, onMissingBaseline, override }) {
  const counts = {
    improved: results.filter((r) => r.status === 'improved').length,
    unchanged: results.filter((r) => r.status === 'unchanged').length,
    tolerated: results.filter((r) => r.status === 'regressed-tolerated').length,
    regressed: results.filter((r) => r.status === 'regressed').length,
    new: results.filter((r) => r.status === 'new').length,
    errors: results.filter((r) => r.status === 'error').length,
  };

  const failedMetrics = results.filter((r) => r.failed);
  let failed = failedMetrics.length > 0;
  const notes = [];

  if (!baselineFound) {
    if (onMissingBaseline === 'fail') {
      failed = true;
      notes.push('baseline is missing and baseline.onMissing is "fail"');
    } else {
      notes.push('baseline is missing — metrics recorded as new (hard min/max bounds still apply)');
    }
  }

  if (failed && override) {
    notes.push(`gate would have failed, but was overridden: ${override}`);
  }

  return {
    failed: override ? false : failed,
    wouldHaveFailed: failed,
    override,
    counts,
    failedMetrics,
    notes,
    results,
  };
}
