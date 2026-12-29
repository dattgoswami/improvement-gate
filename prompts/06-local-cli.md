# 06 · Local CLI & init wizard: adopt in five minutes, run before pushing

> **Status:** ready
> **Prereqs:** 00-orientation; 01 (release flow, for npm publishing)
> **Size:** M
> **Target release:** v1.5

## Objective

`npx improvement-gate` runs the same engine locally: `check` (gate against
the local baseline), `baseline` (write it), and `init` (interactive-ish
scaffolder that detects the stack and writes a starter config + workflow).
Published to npm with provenance; the action itself stays exactly as it is.

## Why

Two adoption killers: (1) you can't try the gate without pushing a branch
and waiting for CI; (2) writing the first config is a blank-page problem.
A local runner turns minutes-per-iteration into seconds, and `init` removes
the blank page. Same engine → what passes locally passes in CI.

## Current state

- The engine is already environment-injected: `run(ctx)` takes a context
  built by `makeContext(env)`; nothing in `src/` touches GitHub-only state
  except through it. E2E tests already run the engine with synthetic envs.
- `package.json` is `private: true`, no `bin`, not published.
- Local runs today require hand-crafting `GITHUB_OUTPUT`/`GITHUB_STEP_SUMMARY`
  env vars (what the dogfood command does).

## Requirements

1. `bin/improvement-gate.js` (ESM, executable) with subcommands:
   - `check` (default): run gate mode against the working tree. Local
     baseline semantics = the committed file in the working tree (this is
     the non-PR path that already exists — no git-ref reads locally).
     Flags: `--config <path>`, `--json` (print the `report` JSON to stdout),
     `--quiet`. Exit code mirrors the gate.
   - `baseline`: write the baseline file (same as `mode: baseline`).
   - `init`: detect the stack and write `.github/improvement-gate.json`
     (never overwrite without `--force`), plus offer
     `.github/workflows/improvement-gate.yml` from the examples. Detection
     heuristics, all filesystem-only: `package.json` (+ jest/vitest/c8
     configs → lcov paths, eslint config → eslint-json suggestion),
     `pyproject.toml`/`setup.cfg` (→ cobertura via pytest-cov),
     `go.mod` (→ go-coverage if task 02 landed), fallback → regex-count
     TODO metric only. Every generated metric starts with `policy: "report"`
     and a comment telling the user to flip to enforcement (safe by default).
2. TTY output: human-readable table using `node:util` `styleText` for color
   (zero deps), plain when not a TTY or `NO_COLOR` is set. Reuse
   `src/report.js` value formatting — do not fork number formatting.
3. Context shim: a `makeLocalContext()` (new `src/local.js` or inside bin/)
   that satisfies the `ctx` surface `run()` uses — log to stdout without
   `::commands`, `setOutput`/`appendSummary` become no-ops or `--json`
   collection points, `isPR: false`. Do NOT fork `run()`; if `run()` needs a
   seam, add the seam.
4. npm packaging: root package gains `bin` + `files: ["src/", "bin/",
   "action.yml", "schema/", "README.md", "LICENSE"]`, drops `private: true`.
   Name: try `improvement-gate`; if taken, `@dattgoswami/improvement-gate`
   (check at publish time, record the outcome here). Publish from the
   release workflow with `--provenance` (needs `id-token: write`), only on
   tags. Runtime `dependencies` stays absent — the gate enforces it.
5. Docs: README "Run it locally" section near the top (it's an adoption
   hook), CLI reference, init behaviour. CHANGELOG.

## Design guidance & settled decisions

- `init` is *non*-interactive by default (agent- and CI-friendly): print
  what was detected and written; `--yes` is implied. An interactive mode is
  a follow-up if users ask.
- Keep bin/ thin: argument parsing by hand (`process.argv` switch — no
  commander), delegating to `run()` and existing modules. If arg parsing
  exceeds ~100 lines, you're building features that belong elsewhere.
- Windows: the bin must work under cmd/PowerShell (npm shims handle the
  shebang; test path handling).
- Engine tests must not depend on the CLI; CLI tests spawn the bin like the
  E2E suite spawns main.js (new `tests/cli.test.js`).

## Acceptance criteria

- [ ] `tests/cli.test.js`: check pass/fail exit codes, `--json` shape equals
      the action's `report` output, `init` on a synthetic node repo writes a
      valid config (validate it through `normalizeConfig`), no-overwrite
      guard, NO_COLOR respected.
- [ ] `npm pack` tarball contains only the `files` list; installing it in a
      temp dir and running the bin works on Node 20+ (document the floor).
- [ ] Release workflow publishes with provenance on tag (dry-run acceptable
      until the npm name is settled — record status here).
- [ ] README/CHANGELOG updated; dogfood unaffected; action behaviour
      byte-identical.

## Out of scope

- Watch mode / pre-commit hook integration (document `npx improvement-gate
  check` in a husky FAQ line instead).
- Interactive TUI, config migration tooling → follow-ups on demand.
