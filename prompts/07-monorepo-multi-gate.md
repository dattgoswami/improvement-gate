# 07 · Monorepo multi-gate: many packages, one verdict

> **Status:** ready
> **Prereqs:** 00-orientation; 04 recommended first (aggregate presentation lands once)
> **Size:** M–L
> **Target release:** v1.6

## Objective

First-class monorepo support: one action invocation discovers per-package
gate configs (`discover` input glob), runs each as a sub-gate, skips gates
whose package didn't change (opt-in), and publishes ONE aggregated comment/
summary/check with per-gate sections. Outputs become aggregate + per-gate.

## Why

Today a monorepo needs N action steps, N sticky comments and N baseline
workflows — it works (documented recipe) but scales embarrassingly. Real
monorepos are where quality gates pay off most; this removes the largest
setup burden for the largest repos.

## Current state

- Multi-gate today = multiple steps with `working-directory` +
  distinct `gateId` per config (README "Monorepo" recipe).
- `run()` (`src/run.js`) assumes exactly one config; comment marker is
  per-gateId (`src/report.js` `commentMarker`); outputs are single-valued.
- `config.gateId` already exists and namespaces the sticky comment.

## Requirements

1. New input `discover` (default empty): a glob, relative to
   `working-directory`, matching config files (e.g.
   `packages/*/improvement-gate.json`). Mutually exclusive with `config`
   (validation error if both). Each discovered config runs with its
   containing directory as the sub-gate working directory; its `gateId`
   defaults to that directory's path (slug-ified) instead of `"default"`;
   duplicate explicit gateIds across discovered configs are a ConfigError.
2. Execution: sequential (deterministic logs; collectors may be
   CPU/IO-heavy commands). Each sub-gate produces its existing per-gate
   result object; a failure in one gate's *infrastructure* (config error)
   fails the whole run with a clear message naming the config path.
3. Change filtering: per-config top-level option
   `onlyIfChanged: false | true | ["extra/globs"]`. When truthy on a PR,
   compute changed paths once (`git diff --name-only <base> HEAD`, reusing
   the shared base-ref helper) and skip the gate unless the diff touches the
   sub-gate directory (or the extra globs). Skipped gates appear in the
   report as `⏭️ skipped (no changes)` and never fail. On non-PR events,
   `onlyIfChanged` is ignored (baselines/pushes always measure).
4. Aggregation: one job summary and one sticky comment (marker
   `improvement-gate:aggregate`) containing a top verdict line
   (`3 gates: 2 passed · 1 failed`), then each gate's existing report as an
   `<h4>`/`<details>` section (failed gates expanded, passing collapsed).
   One check run per gate if 04 landed (names already namespaced) — plus an
   optional aggregate check. Exit code 1 if any gate failed.
5. Outputs: `passed` (all), `report` (JSON: `{ version: 2 — no; keep 1 and
   add "gates": [...] alongside existing fields for the single-gate case }`
   — single-gate invocations must produce byte-compatible output; aggregate
   invocations set `gates: [perGateReport...]` and top-level rollups).
   Document precisely in README.
6. `mode: baseline` with `discover`: writes every gate's baseline, output
   `baseline-path` becomes newline-separated list (documented), and the
   example workflow `git add`s them all.

## Design guidance & settled decisions

- Refactor `run()` into `runSingleGate(ctx, io, config, ...)` and a thin
  multiplexer — the single-gate path must remain the same code, not a
  special case of the aggregate path (protects all existing tests; they
  should pass unmodified except where they touch output plumbing).
- Change detection must be conservative: if the diff cannot be computed
  (fetch failed), run the gate (fail open on *skipping*, closed on
  *verdicts* — skipping a gate because git hiccuped would silently drop
  enforcement).
- Comment size: aggregate comments hit the 65K limit fast — reuse
  `buildCommentBody` truncation per section (details first), and cap gates
  shown expanded.
- Don't parallelise collectors in this task even though it's tempting;
  determinism of logs and command collector resource contention argue for
  sequential. Note parallelism as a possible perf follow-up in 09.

## Acceptance criteria

- [ ] E2E: fixture monorepo with 2 packages (one regressing, one clean,
      one skipped via onlyIfChanged) → exit 1, aggregate summary shows
      ❌/✅/⏭️ sections, single sticky comment.
- [ ] Baseline mode E2E across discovered gates.
- [ ] Single-gate invocations: all existing tests pass unmodified; `report`
      output back-compat asserted explicitly.
- [ ] README monorepo section rewritten around `discover` (keep the
      multi-step recipe as the "manual" alternative); action.yml, schema
      (`onlyIfChanged`), CHANGELOG.

## Out of scope

- Workspace-graph awareness (pnpm/turbo dependency closure for
  change detection) — `onlyIfChanged` extra globs cover it manually; a
  graph integration is a future prompt if demanded.
- Parallel execution → task 09 perf work.
