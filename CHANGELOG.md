# Changelog

## 1.0.1 — 2026-12-30

- Shorten the action description to fit the GitHub Marketplace limit. No change in behaviour.

## 1.0.0 — 2026-07-11

Initial release.

- Ratcheting quality gate for pull requests with `gate` / `baseline` modes.
- 10 collectors: `lcov`, `cobertura`, `coverage-summary`, `json-value`,
  `eslint-json`, `junit`, `regex-count`, `file-size`, `file-count`, `command`.
- Policies per metric (`ratchet` / `improve` / `report`), absolute and
  percent regression allowances, hard `min`/`max` bounds, precision-based
  rounding.
- Tamper-resistant baselines: read from the PR base ref via git, or from an
  Actions artifact (dependency-free ZIP reader included).
- Sticky PR comment (marker-based upsert, fork-safe), job-summary report
  card, `::error` annotations, machine-readable `report` output.
- Skip-label escape hatch, `enforce: 'false'` rollout mode,
  `working-directory` for monorepos, GHES support via `GITHUB_API_URL`.
- Zero runtime dependencies; no build step — the action runs its sources.
