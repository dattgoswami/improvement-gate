# 05 · Trends & history: show direction, not just deltas

> **Status:** ready
> **Prereqs:** 00-orientation
> **Size:** M
> **Target release:** v1.4

## Objective

Metric history: `mode: baseline` appends a history record alongside the
baseline; gate reports render a per-metric unicode sparkline (`▂▃▃▅▇`) with
a short window (last ~20 points), so a PR comment shows "coverage has been
sliding for a month" instead of just "-0.2% today".

## Why

Ratchets stop regressions but hide slow trends (tolerances accumulate,
report-only metrics drift). Trends turn the gate from a bouncer into a
dashboard — and they make the PR comment something engineers actually want
to read. Zero-infrastructure history is also a prerequisite for any future
badges/dashboards (task 10/11) without a hosted service.

## Current state

- The baseline file (`.github/improvement-gate.baseline.json`) stores only
  the latest values; `writeBaseline` (`src/baseline.js`) is idempotent.
- The update-baseline workflow commits baseline changes on main.
- Reports are built in `src/report.js`; `buildReport` receives gate + meta.

## Requirements

1. History file: `.github/improvement-gate.history.ndjson` (same directory
   as the baseline, path derived from `baseline.path`), one JSON object per
   line: `{ "t": ISO date, "commit": sha, "metrics": { id: value } }`.
   Append-only from `mode: baseline` runs; skip appending when metrics are
   unchanged AND the last entry is < 24h old (bounded growth on busy repos).
   Config: `history: { "enabled": false, "maxEntries": 400 }` — when the
   file exceeds maxEntries, drop oldest lines on write (rotation, tested).
2. Reading: in gate mode, load history the same tamper-aware way as the
   baseline (base ref via git on PRs — reuse the shared ref-resolution
   helper; if 03 extracted `src/gitrefs.js`, use it, else extract it now).
   Missing/corrupt history → no sparklines, a debug log, never a warning
   banner (history is decoration, not verdict).
3. Rendering (`src/report.js`): pure function
   `sparkline(values, direction)` → 8-level unicode blocks, min–max scaled
   per metric, `·` for gaps; append as a new "Trend" column in the table
   (only when history has ≥ 3 points for that metric — otherwise `—`).
   Deterministic (no locale/time formatting inside the cells).
4. The `report` JSON output gains `history: { points: number }` per metric
   (counts only, not the series — keep output size bounded).
5. Workflow docs: update `examples/update-baseline.yml` and our own
   `update-baseline.yml` to `git add` the history file too (path comes from
   a new `history-path` action output, empty when disabled).
6. Verdict path untouched: history must have zero influence on pass/fail
   (invariant #3 — assert it: the compare tests must not change).

## Design guidance & settled decisions

- NDJSON, not a JSON array: append is O(1), merges are line-wise, corruption
  is line-local (skip bad lines with a debug count).
- Unicode sparklines, not SVG/images: job summaries sanitise inline SVG, and
  external image URLs would leak repo activity to a host (non-goal:
  telemetry). Blocks work everywhere GitHub renders markdown.
- Scale per metric window (min–max of the shown points), and show the range
  in a `<sub>` under the sparkline (`90.0…90.4%`) — an unscaled flat line is
  the honest signal, don't dramatise noise.
- Do not build a separate `mode: history`; it rides `mode: baseline` (one
  writer, one workflow, invariant #2 preserved because PRs never write).

## Acceptance criteria

- [ ] Unit: sparkline scaling/gaps/short-series; NDJSON append/rotation/
      unchanged-within-24h skip; corrupt-line tolerance.
- [ ] Baseline-mode tests extended: history written when enabled, output
      `history-path` set, disabled by default.
- [ ] Gate E2E: with committed history, the summary contains a sparkline
      cell; with tampered working-tree history on a PR, the base-ref version
      wins (mirror the baseline tamper test).
- [ ] action.yml output + README (config table, a screenshot-style sample
      row), schema, CHANGELOG; our own repo enables history.
- [ ] `tests/compare.test.js` untouched.

## Out of scope

- Charts/images, badge endpoints → task 10.
- Cross-repo/org aggregation → task 11.
