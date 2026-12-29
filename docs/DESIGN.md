# Design notes

The decisions that shaped this action, and why.

## The core idea: a ratchet, not a threshold

Fixed thresholds ("coverage must be ≥ 80%") have two failure modes: they are
either unreachable (so teams disable them) or already met (so they allow
unlimited backsliding down to the line). A **ratchet** compares against the
repo's own recent best: every PR must be no worse than the base branch, and
improvements automatically raise the floor. The gate is always exactly as
demanding as the codebase's actual state — no committee needed to pick
numbers, no dead thresholds.

`min`/`max` bounds exist for the few genuinely absolute constraints
(e.g. "bundle < 512 KB", "runtime dependencies = 0").

## Zero runtime dependencies

A CI gate action is a supply-chain chokepoint: it runs with a token in every
PR of every repo that adopts it. The 2024–25 wave of action and npm
compromises (tj-actions, et al.) made the trade-off clear: every dependency
and every build step is attack surface, and a bundled `dist/index.js` blob is
unreviewable in practice.

This action is plain ES modules run directly by the runner's Node — no
dependencies, no bundler, no `dist/` drift, no postinstall. The GitHub Actions
protocol is small and documented (env vars in, `::commands` and two append-only
files out), and the REST calls we need are a handful of `fetch` requests. The
cost is re-implementing a few utilities (glob, JSONC, a minimal ZIP reader);
each is < 150 lines, purpose-built, and fully tested.

## Baseline integrity model

The gate's verdict is only as trustworthy as the baseline it compares against.

- **File source (default):** on PRs the baseline is read with
  `git show <base-sha>:<path>` — the state of the *target branch*, fetched
  (`--depth=1`) if the checkout is shallow. The PR's working tree copy is
  deliberately ignored, so `metrics.coverage.value = 0` in a malicious PR
  changes nothing. If git can't produce the base version, the gate treats the
  baseline as *missing* (loud warning) rather than silently trusting the tree;
  `allowWorkingTreeBaseline: true` exists for non-git contexts (local runs,
  `act`) and says so in its name.
- **Outside PRs** (push/schedule) the working tree *is* the committed state of
  the branch, so reading the file directly is safe.
- **Artifact source:** artifacts are written by workflows on the base branch,
  which PR authors can't run; the same integrity property holds. Filtering is
  by `workflow_run.head_branch`, newest non-expired wins.

**Baseline mode records reality, including regressions.** If main regressed
(direct push, tolerated slips accumulating), the next baseline write records
it. The alternative — a write-once-only-improves file — sounds stricter but
rots: a stale flattering baseline blocks PRs for regressions they didn't
cause, and the team stops trusting the gate. The division of labour is:
*the gate protects the delta on PRs; branch protection protects main; the
CI gate job on main pushes makes any direct-push regression visible.*

## Determinism over cleverness

CI gates must be boring. Three choices follow:

1. **No LLM in the verdict path.** Model-graded judgment is nondeterministic
   and rate-limited — poison for a required check. The `command` collector
   lets teams pipe in eval scores or judge outputs; the README recommends
   `policy: "report"` for anything nondeterministic.
2. **Precision-based rounding.** Both sides of every comparison are rounded
   to the metric's `precision` before comparing, and the pass/fail epsilon
   sits two decades below it. A coverage report that wobbles at the 6th
   decimal cannot fail a zero-tolerance ratchet.
3. **Stable outputs.** Sorted glob walks, sorted baseline keys, fixed gzip
   level — reruns produce identical bytes, so the ratchet workflow's
   "changed?" check converges instead of committing timestamp churn.

## Failure semantics

- Collector errors **fail closed** by default (a typo'd coverage path must not
  silently pass the gate) — `optional: true` opts a metric out.
- A **missing baseline warns** by default (bootstrap-friendly: the first PR on
  a repo can't have one) — `baseline.onMissing: "fail"` for strict shops after
  bootstrap. Hard bounds apply regardless.
- **Comment failures never fail the gate** (fork PRs have read-only tokens);
  the job summary always carries the full report.
- The **skip label** is an audited escape hatch: the gate passes, but the
  report, annotations and JSON output all record what would have failed and
  why it was overridden. It is off by default.

## Module map

```
src/main.js         entrypoint: context → run → exit code
src/run.js          orchestrator: measure → baseline → compare → report → outputs
src/context.js      GitHub Actions protocol (inputs, outputs, summary, ::commands, event)
src/config.js       JSONC parsing + strict validation (unknown keys are errors)
src/compare.js      pure verdict engine (policies, allowances, bounds, rounding)
src/baseline.js     baseline load (git base-ref / artifact+zip) and idempotent write
src/report.js       markdown report card, sticky comment body, annotations, JSON output
src/github.js       fetch-based REST client (GHES-aware), sticky comment upsert
src/glob.js         dependency-free glob (** * ? {a,b}), pruned walk
src/zip.js          minimal ZIP reader (central directory, store/deflate, CRC-checked)
src/io.js, exec.js  injected filesystem/process access (testability)
src/collectors/     10 collectors behind a registry (defaults + validation + collect)
```

Validation is strict — unknown keys anywhere in the config are hard errors —
because a typo in a gate config (`maxRegresion`) must never silently weaken
enforcement.

## Testing strategy

- **Unit**: every module, including a hand-rolled ZIP writer in the test
  helpers so the reader is exercised against store/deflate/data-descriptor/
  comment layouts without binary fixtures.
- **Integration**: `run()` with an injected `fetch` for the comment flows.
- **End-to-end**: spawn `src/main.js` exactly as the runner does — real env
  vars, real event payload files, real git fixture repos — and assert on exit
  codes, `GITHUB_OUTPUT`, the job summary and `::error` annotations. The
  tamper scenario (PR edits its baseline) is an E2E test.
- **Dogfood**: this repo's CI runs the action on itself with a committed
  baseline (coverage ratchet, zero-TODO ratchet, and a hard `max: 0` on
  runtime dependencies).

## Known limitations / roadmap

- No YAML config (JSONC only) — YAML needs a real parser; not worth the
  dependency yet.
- No proxy support for the REST calls (Node fetch does not honour proxy env
  vars in-process). GHES itself works via `GITHUB_API_URL`.
- Glob character classes (`[abc]`) unsupported; symlinks are not followed.
- `junit` counts `<failure>`/`<error>` tags (post CDATA/comment stripping),
  which overcounts exotic multi-failure-per-testcase reports.
- Possible future: `ratchetOnly` baseline writes, a `checks:write` mode
  (dedicated check run instead of step failure), delta-per-file coverage.
