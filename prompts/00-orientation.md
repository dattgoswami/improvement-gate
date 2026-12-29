# 00 · Orientation — read this before any task

You are working on **Improvement Gate** (`improvement-gate`): a GitHub Action
implementing a *ratcheting* CI quality gate. PRs must not regress the metrics
a repo configures (coverage, lint problems, bundle size, TODO counts, any
number a command prints). Improvements automatically become the new baseline
via a `mode: baseline` workflow on the default branch. It gates itself with
itself (`.github/improvement-gate.json`).

User docs: `README.md`. Design rationale: `docs/DESIGN.md`. Both are accurate
at v1.0.0 — keep them accurate.

## Invariants (violating these is a rejected PR, not a trade-off)

1. **Zero runtime dependencies for the action.** `package.json` has no
   `dependencies`, ever — the repo's own gate hard-fails at > 0
   (`runtime-deps` metric, `max: 0`). The action is plain Node ES modules run
   directly by the runner (`runs.using: node24`, `main: src/main.js`), no
   build step, no `dist/`. devDependencies are allowed only for CI-side
   tooling (typecheck), installed transiently with `--no-save` in workflows.
   Sub-packages with their own `package.json` (a future `website/`) may have
   their own deps — the gate only reads the root manifest — but nothing they
   produce may be imported by `src/`.
2. **Tamper-resistant baselines.** On pull requests the baseline is read from
   the base ref via `git show <base-sha>:<path>` (`src/baseline.js`), never
   from the PR's working tree. Any new baseline source must preserve the
   property that *the PR author cannot influence the values they are judged
   against*. The `allowWorkingTreeBaseline` escape hatch stays opt-in and
   scary-sounding.
3. **Deterministic verdict path.** No LLM calls, no wall-clock or randomness
   in anything that decides pass/fail. Comparisons happen on
   precision-rounded values (`src/compare.js`), glob walks and baseline keys
   are sorted, gzip level is pinned. Reruns must produce identical verdicts
   and identical baseline bytes. Nondeterministic signals (eval judges,
   benchmarks) belong in `policy: "report"` recipes, not in core semantics.
4. **Config strictness and compatibility.** Unknown config keys are hard
   errors by design (a typo must never silently weaken a gate) — so every new
   feature that adds a key must update, in one PR: `src/config.js` validation,
   `schema/improvement-gate.schema.json`, the README reference tables, and
   tests. Existing configs must keep working across minor versions. The
   baseline file and the `report` output both carry `version: 1`; bump only
   with a documented migration and best-effort reading of old versions.
5. **Failure semantics.** Collector errors fail closed (unless
   `optional: true`); a missing baseline warns by default (bootstrap-friendly,
   `onMissing: "fail"` for strict mode); PR-comment failures never fail the
   gate. Preserve these; they are documented promises.

## Architecture map

```
src/main.js         entrypoint: build context → run() → exit code; all crash handling
src/run.js          orchestrator: measure → baseline → compare → report → outputs → comment
src/context.js      GitHub Actions protocol: INPUT_* env, GITHUB_OUTPUT/STEP_SUMMARY files,
                    ::error/::warning commands, event payload, PR facts
src/config.js       JSONC (comments + trailing commas) + strict validation, search paths
src/compare.js      pure verdict engine: policies (ratchet/improve/report), allowances,
                    min/max bounds, precision rounding, aggregate()
src/baseline.js     baseline load (git base-ref | artifact+zip) and idempotent write
src/report.js       markdown report card, sticky-comment body + marker, annotations, JSON report
src/github.js       fetch-based REST client (GITHUB_API_URL aware), sticky comment upsert,
                    artifact search/download
src/glob.js         dependency-free glob: **, *, ?, {a,b}; pruned iterative walk
src/zip.js          minimal ZIP reader (central directory, store/deflate, CRC via zlib.crc32)
src/io.js           fs/exec access rooted at working-directory (dependency injection seam)
src/exec.js         promisified execFile/exec that never reject; uniform result shape
src/collectors/     registry in index.js; each collector = { optionKeys, defaults(cfg),
                    validate(cfg, addError), collect(cfg, io) } and throws CollectorError
```

Cheat sheet: add a collector → `src/collectors/` + registry + schema + README
table + tests. Change verdict logic → `src/compare.js` (pure; test matrix in
`tests/compare.test.js`). Touch anything GitHub-API → `src/github.js` with the
stub-fetch pattern from `tests/github.test.js`. New action input/output →
`action.yml` + `src/context.js` + README tables.

## Dev loop

```bash
npm test                 # node --test; needs Node >= 22; zero installs
npm run test:coverage    # + coverage/lcov.info (what the dogfood gate reads)
npm run typecheck        # optional locally; CI installs typescript --no-save
```

Tests live in `tests/*.test.js` with helpers in `tests/helpers/`:
`tmp.js` (temp dirs + `writeTree`), `gitrepo.js` (isolated fixture repos),
`testctx.js` (synthetic Actions env + `readOutputs`), `zipwrite.js` (ZIP
fixture writer). The E2E pattern (`tests/e2e.test.js`) spawns `src/main.js`
with a scrubbed env exactly as the runner does — new user-visible behaviour
should get an E2E scenario, not just unit tests. No binary fixtures: generate
fixtures in code.

Style: modern ESM, JSDoc types (checked by `tsc` with `checkJs`), small pure
functions, dependency injection over mocking. Error taxonomy: `ConfigError`
(user's config, aggregate every problem before throwing), `CollectorError`
(one metric's measurement failed), `GitHubApiError` (REST layer). Log through
`ctx.log`, never `console`.

## Definition of done — every task

- [ ] `npm test` green, including new tests for every behaviour change
      (unit + E2E where user-visible). `npm run typecheck` clean.
- [ ] Dogfood gate still passes locally: `npm run test:coverage`, then
      ```bash
      GITHUB_OUTPUT=$(mktemp) GITHUB_STEP_SUMMARY=$(mktemp) \
      GITHUB_EVENT_NAME=push GITHUB_WORKSPACE=$PWD node src/main.js
      ```
      must exit 0 — coverage not below the ratchet, no TODO markers added to
      `src/`, still zero runtime deps. If a metric legitimately moved, update
      `.github/improvement-gate.baseline.json` in the PR and say why.
- [ ] Docs updated in the same PR: README tables/FAQ, `docs/DESIGN.md` if a
      design decision changed, `schema/` for config changes, `CHANGELOG.md`.
- [ ] Backwards compatible: existing configs, baseline files and the `report`
      JSON keep working (or a version bump with migration notes was made
      deliberately and documented).
- [ ] The task prompt's `Status:` line updated; divergences from the plan
      recorded in the prompt.

## Known state & risks at handoff (v1.0.0)

- 89 tests, ~90% line coverage, 10 collectors, all green on macOS/Node 22.
- **Windows and Linux CI have never actually run** — the matrix exists but the
  first push may surface platform issues (paths, shell quoting in the
  `command` collector). Fixing those is part of task 01's shakeout.
- No Marketplace listing yet.
- Known limitations (documented in DESIGN.md): JSONC-only config, no glob
  character classes, symlinks not followed, no proxy for REST calls, `junit`
  tag counting overcounts exotic multi-failure reports.
