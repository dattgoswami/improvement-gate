# 🚦 Improvement Gate

**A ratcheting quality gate for CI.** Every pull request must leave the codebase at least as good as it found it — for the metrics *you* choose. Improvements automatically become the new baseline, so quality only moves in one direction.

- **Any metric that is a number**: coverage, ESLint problems, bundle size, TODO counts, test counts, type-error burn-downs, benchmark scores, eval pass rates, …
- **Zero runtime dependencies.** Pure Node.js, no build step, no bundled blobs — the entire action is ~2,600 lines of auditable source. `npm audit` has nothing to audit.
- **Tamper-resistant.** On pull requests the baseline is read from the *base branch via git*, so a PR cannot edit the baseline to weaken its own gate.
- **Deterministic.** No LLM judging, no network flakiness in the verdict path, precision-based rounding so float noise never fails a build.

The gate posts a sticky PR comment like this:

> ### 🚦 Improvement Gate — ✅ **passed**
>
> **1 improved** 🎉 · 2 unchanged
>
> | Status | Metric | Baseline | Current | Change | Allowed regression |
> |:--|:--|--:|--:|--:|:--|
> | ✅ improved | **Line coverage** | 84.10% | 85.62% | +1.52% | 0.20% |
> | ✅ unchanged | **TODO markers** | 12 | 12 | ±0 | none |
> | ✅ unchanged | **Bundle size (gzip)** | 118.4 KB | 118.4 KB | ±0 | 2% |

## Quick start

**1. Add a config** at `.github/improvement-gate.json` (comments allowed):

```jsonc
{
  "metrics": [
    {
      "id": "line-coverage",
      "type": "lcov",
      "path": "coverage/lcov.info",
      "maxRegression": 0.2,   // allow 0.2pp of noise
      "min": 60               // hard floor, baseline-independent
    },
    {
      "id": "todos",
      "type": "regex-count",
      "pattern": "TODO|FIXME",
      "paths": ["src/**/*.{js,ts}"]
    }
  ]
}
```

**2. Gate pull requests** — `.github/workflows/improvement-gate.yml`:

```yaml
name: Improvement Gate
on: pull_request
permissions:
  contents: read
  pull-requests: write   # sticky PR comment
jobs:
  gate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      # ... produce the reports your metrics read (run tests with coverage, etc.)
      - uses: dattgoswami/improvement-gate@v1
```

**3. Ratchet the baseline on main** — copy [`examples/update-baseline.yml`](examples/update-baseline.yml). After every merge it re-measures, writes `.github/improvement-gate.baseline.json` and commits it if anything changed. Improvements become the new floor; the gate tightens itself.

That's it. The first PR before any baseline exists passes with a "no baseline" warning (hard `min`/`max` bounds still apply), and the ratchet workflow bootstraps the baseline on the next push to main.

## How it works

```
        PR opened/updated                          merge to main
 ┌──────────────────────────────┐         ┌──────────────────────────────┐
 │ 1. measure metrics (HEAD)    │         │ 1. measure metrics (main)    │
 │ 2. read baseline from BASE   │         │ 2. write baseline file       │
 │    ref via git (tamper-proof)│         │ 3. commit if changed         │
 │ 3. compare with allowances   │         └──────────────┬───────────────┘
 │ 4. report + pass/fail        │                        │
 └──────────────────────────────┘             next PR gates against
                                              the ratcheted values
```

Verdict per metric: **improved** / **unchanged** / **regressed within allowance** (⚠️ passes) / **regressed** (❌ fails) / **new** (no baseline entry — passes) / **error** (measurement failed — fails unless `optional`).

## Collectors

| type | measures | direction default | key options |
|:--|:--|:--|:--|
| `lcov` | coverage % from lcov files | higher | `path`/`paths`, `field`: `lines`\|`functions`\|`branches` |
| `cobertura` | coverage % from cobertura XML (pytest-cov, JaCoCo→cobertura, …) | higher | `path`, `field`: `lines`\|`branches` |
| `coverage-summary` | istanbul `coverage-summary.json` totals | higher | `path`, `field`: `lines`\|`statements`\|`functions`\|`branches` |
| `json-value` | any number in any JSON file | **required** | `path`, `select` (`"total.lines.pct"`, `"suites[0].score"`) |
| `eslint-json` | problem counts from `eslint -f json` output | lower | `path`, `field`: `errors`\|`warnings`\|`problems` |
| `junit` | test counts from JUnit XML | by field | `path`/`paths`, `field`: `tests`\|`failures`\|`errors`\|`skipped`\|`passed` |
| `regex-count` | regex matches across files (burn-downs) | lower | `pattern`, `flags`, `paths` |
| `file-size` | total bytes of matched files | lower | `paths`, `gzip: true` for gzipped size |
| `file-count` | number of matched files | **required** | `paths` |
| `command` | a number parsed from any command's stdout | **required** | `command`, `parse: number\|json`, `select`, `extract`, `timeoutMs`, `ignoreExitCode` |

Globs support `**`, `*`, `?` and `{a,b}`. `.git` and `node_modules` are pruned everywhere (override with `ignoreDirs`). Literal paths (no wildcards) bypass pruning.

### Common metric options

| option | default | meaning |
|:--|:--|:--|
| `direction` | per collector | `higher` or `lower` is better |
| `policy` | `ratchet` | `ratchet`: no regression beyond allowance · `improve`: must strictly improve every PR · `report`: informational, never fails |
| `maxRegression` | `0` | allowed slip in metric units (absolute) |
| `maxRegressionPercent` | — | allowed slip as % of baseline (mutually exclusive with `maxRegression`) |
| `min` / `max` | — | hard bounds on the current value, enforced even without a baseline |
| `precision` | per collector | decimal places for comparison & display — float noise below it can't fail the gate |
| `optional` | `false` | measurement errors don't fail the gate |
| `unit` | per collector | display unit; `bytes` gets humanized (KB/MB) |

### Top-level options

```jsonc
{
  "gateId": "web",                     // distinguishes gates in monorepos (comment marker)
  "baseline": {
    "source": "file",                  // or "artifact" — see below
    "path": ".github/improvement-gate.baseline.json",
    "onMissing": "warn"                // or "fail" once you're bootstrapped
  },
  "comment": { "mode": "always" },     // "on-failure" | "never"
  "annotations": true,                 // ::error annotations on failures
  "skipLabel": "skip-improvement-gate",// PR label as audited escape hatch (default: off)
  "metrics": [ /* ... */ ]
}
```

## Baseline sources

**`file` (default, recommended).** The baseline lives in your repo. On PRs it is read from the **base ref via git** (`git show <base-sha>:<path>`), never from the PR's working tree — a PR that edits the baseline file changes nothing about how it is judged. The ratchet workflow on main is the only writer. Transparent, reviewable, no infrastructure.

**`artifact`.** The baseline is the newest `improvement-gate-baseline` artifact on the base branch, written by a `mode: baseline` run + `actions/upload-artifact` ([example](examples/artifact-baseline.yml)). No bot commits, but artifacts expire (90 days by default) and PRs need `actions: read` permission. If the artifact is gone, `baseline.onMissing` decides.

## Action inputs & outputs

| input | default | |
|:--|:--|:--|
| `config` | *search* | config path; otherwise searches `.github/improvement-gate.json(c)`, `improvement-gate.json(c)` |
| `mode` | `gate` | `gate` compares against the baseline; `baseline` measures and writes the baseline file |
| `github-token` | `${{ github.token }}` | for the PR comment and artifact download |
| `comment` | `config` | override: `always` \| `on-failure` \| `never` |
| `enforce` | `true` | `false` = full report, annotations and comment, but never fails the step |
| `working-directory` | `.` | monorepo package root; config, paths, commands and git resolve from here |

| output | |
|:--|:--|
| `passed` | `"true"` / `"false"` |
| `regressed-count` / `improved-count` | integers |
| `report` | full JSON result (schema-stable, `version: 1`) |
| `summary` | the Markdown report |
| `baseline-changed` / `baseline-path` | baseline mode only |

## Rollout guide

1. **Observe** — add the config and workflow with `enforce: 'false'`. PRs get the report comment; nothing fails.
2. **Bootstrap** — run the baseline workflow once (push to main), or let the first merge do it.
3. **Enforce** — remove `enforce: 'false'`. Optionally set `baseline.onMissing: "fail"` and a `skipLabel` for emergencies.
4. **Tighten** — add metrics, shrink allowances, add `min`/`max` bounds as the team gains confidence.

## Recipes

<details>
<summary><b>TypeScript migration</b> — JS file count can only go down</summary>

```jsonc
{ "id": "js-files", "type": "file-count", "paths": ["src/**/*.{js,jsx}"], "direction": "lower" }
```
</details>

<details>
<summary><b>Type-error burn-down</b> — suppressions must shrink</summary>

```jsonc
{ "id": "ts-expect-error", "type": "regex-count", "pattern": "@ts-expect-error|@ts-ignore",
  "paths": ["src/**/*.{ts,tsx}"], "policy": "improve" }
```
`policy: "improve"` makes every PR that touches nothing else fail — use it for focused campaign branches, or stick with `ratchet` (never worse) for day-to-day.
</details>

<details>
<summary><b>Bundle budget</b> — 2% slack per PR, hard cap</summary>

```jsonc
{ "id": "bundle", "type": "file-size", "paths": ["dist/assets/*.js"], "gzip": true,
  "maxRegressionPercent": 2, "max": 524288 }
```
</details>

<details>
<summary><b>AI eval scores</b> — gate on your eval suite (or report-only)</summary>

```jsonc
{ "id": "evals", "type": "command", "command": "python -m evals --json",
  "parse": "json", "select": "aggregate.passRate", "direction": "higher",
  "maxRegression": 0.5, "precision": 1 }
```
Anything that prints a number or JSON works — benchmark harnesses, `claude -p` judge scripts (use `policy: "report"` for nondeterministic judges so they inform reviewers without flaking CI), pytest counts, DB migration lints…
</details>

<details>
<summary><b>Monorepo</b> — one gate per package</summary>

Run the action twice with different `working-directory` values; give each package its own config with a distinct `gateId` (keeps the sticky comments separate) and its own baseline path.
</details>

## Security notes

- **Zero runtime dependencies**, no postinstall scripts, no compiled artifacts — what you read in `src/` is what runs. Pin a commit SHA if you want the strongest guarantee: `uses: dattgoswami/improvement-gate@<sha>`.
- The `command` collector runs shell commands **you** wrote in **your** config from **your** repo — the same trust level as any `run:` step.
- Use with `pull_request`, not `pull_request_target`. The gate needs the PR's code checked out; `pull_request_target` would both defeat the purpose and expose an elevated token to PR-controlled config.
- Fork PRs: the read-only token can't comment — the gate still enforces and writes the job summary; the comment is skipped with a notice.
- The minimal permission set is in the [examples](examples/); `pull-requests: write` is only needed for the comment, `actions: read` only for artifact baselines.

## FAQ

**The first PR after adding the gate?** Passes with a "no baseline" warning (`min`/`max` still enforced). Merge it; the ratchet workflow writes the baseline; the next PR is gated.

**A metric is flaky by ±0.1.** Raise its `precision` (coarser rounding) or give it a small `maxRegression`. Gates must be boring.

**Emergency merge with a known regression?** Add the configured `skipLabel` to the PR — the gate passes but the report and annotations still show the regression, and the label is the audit trail. Or lower the baseline intentionally: edit the baseline file *on main* (or merge and let the ratchet record the new reality).

**Does `mode: baseline` ratchet in one direction only?** No — it records main's actual state, including regressions that made it in (direct pushes, tolerated slips). The gate protects the *delta* on PRs; branch protection protects main. A stale flattering baseline would block innocent PRs.

**GHES?** Works — the API base comes from `GITHUB_API_URL`. Corporate proxies for the comment/artifact API calls are not supported yet (Node fetch limitation).

**Windows runners?** Supported; paths in globs are normalized both ways.

## Development

```bash
npm test              # node --test — no dependencies needed
npm run test:coverage # + lcov report (the dogfood gate reads it)
```

This repo gates itself with itself: see [`.github/improvement-gate.json`](.github/improvement-gate.json) — line coverage ≥ 80% ratcheted, zero TODOs, and a hard `max: 0` on runtime dependencies. Design rationale in [`docs/DESIGN.md`](docs/DESIGN.md).

The forward roadmap lives in [`prompts/`](prompts/) as self-contained work orders (patch coverage, check runs, trends, local CLI, monorepo mode, …) that any contributor — human or coding agent — can pick up and execute; start with [`prompts/README.md`](prompts/README.md).

## License

MIT © Datt Goswami
