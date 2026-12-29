# 09 · Fuzzing, performance budgets & hardening

> **Status:** ready
> **Prereqs:** 00-orientation; 01 (CI green) 
> **Size:** M
> **Target release:** rolling (v1.x)

## Objective

The parsers never hang, crash the process, or lie on hostile input; the glob
walker has a measured performance budget; proxy support is resolved; the
platform matrix (incl. GHES) has a documented, tested compatibility story.

## Why

This action parses attacker-adjacent inputs (a PR can modify lcov outputs,
junit XML, artifact zips transit the network) inside people's CI. "Zero
dependencies" is only a security story if our own 150-line parsers are
hardened like dependencies would be. Perf: monorepos will point
`regex-count` at 100k-file trees; better we find the cliff first.

## Current state

- Parsers: `src/zip.js` (CRC-checked, structural guards), `src/config.js`
  (JSONC stripper), lcov/cobertura/junit regex parsers, `src/glob.js`
  (iterative walk, 200k-entry cap). All example-tested, none fuzzed.
- Perf: no benchmarks. `MAX_ENTRIES` guard exists; `regex-count` skips
  binaries and >10MB files.
- Proxy: unsupported, documented. Node 24 introduced `NODE_USE_ENV_PROXY`.
- User regexes (`pattern`, `extract`) are trusted config (documented) —
  ReDoS is accepted there, but OUR OWN regexes must be linear-time.

## Requirements

1. **Deterministic fuzz harness** (`tests/fuzz.test.js`, runs in normal
   `npm test` with fixed seeds; `FUZZ_ITERS`/`FUZZ_SEED` env to crank
   locally): a tiny seeded PRNG (mulberry32) + generators; every case
   asserts the invariant *"returns a result or throws the module's error
   type — never hangs (wrap with a time budget), never throws TypeError
   /RangeError from our frames, never returns NaN values"*.
   Targets: (a) zip.js — bit-flips and truncations of valid archives from
   `tests/helpers/zipwrite.js`, random EOCD-ish tails; (b) JSONC stripper —
   random nesting of strings/escapes/comments; property: output parses as
   JSON whenever the input was valid JSONC by construction; (c) lcov/junit/
   cobertura — record soup; (d) `parseSelect`.
2. **Regex audit**: review every regex in `src/` for catastrophic
   backtracking (the JSONC stripper and junit tag counters are hand-rolled
   scans — keep them that way); add a comment `// linear: <why>` on any
   non-obvious one. Add a fuzz case feeding 1MB pathological strings to the
   report escaping and glob compilation under a time budget.
3. **Perf benchmark** (`scripts/bench.mjs`, run manually + a `report`-policy
   dogfood metric via the `command` collector so trends are visible):
   synthesise a 50k-file tree in tmp, measure globWalk and regex-count
   wall-time; assert soft budgets (< 2s walk on CI hardware) in the bench
   script output, not in `npm test` (no flaky CI).
4. **Proxy**: document + test the `NODE_USE_ENV_PROXY: 1` step-env approach
   (runner spawns node after step env is set, so it reaches fetch). Add to
   README FAQ with a working snippet; verify on a real proxy or a local
   mitm test double if feasible — record findings here.
5. **GHES/compat matrix doc** (`docs/COMPAT.md`): node24 runner minimums,
   GHES API-version notes (`GITHUB_API_URL` already honoured), what
   degrades without `checks: write` / `actions: read`. Test the API client
   against `GITHUB_API_URL` with a path-prefix (GHES style `/api/v3`) in
   unit tests.
6. **Resource ceilings**: zip.js gains a decompressed-size ceiling
   (reject entries inflating > 64MB — zip-bomb guard) and an entry-count
   ceiling; glob walker's cap error message audited for actionability.

## Design guidance & settled decisions

- Fuzzing stays inside `node:test` — no external fuzzer deps. Fixed default
  seeds keep CI deterministic (invariant #3 applies to the gate, and to our
  own CI's stability).
- Time-budget assertion pattern: run the target in the same process with
  `performance.now()` bounds generous enough for slow CI (e.g. 5× local),
  not worker isolation — a hang will still trip the test runner's timeout,
  which is acceptable detection.
- Zip-bomb ceiling is a behaviour change on absurd inputs only; note in
  CHANGELOG under hardening.

## Acceptance criteria

- [ ] Fuzz suite in `npm test` (< 2s at default iterations), cranked run
      documented; at least one real bug found-and-fixed OR a note here that
      N million iterations found none (both are results).
- [ ] Bench script + dogfood `report` metric wired; numbers recorded here.
- [ ] Proxy FAQ verified + documented; COMPAT.md exists; GHES path-prefix
      unit test added.
- [ ] Zip ceilings implemented + tested; CHANGELOG updated.

## Out of scope

- RE2/regex engine swaps (violates zero-dep; config regexes remain trusted).
- Parallel collector execution (perf follow-up floated in 07 — separate
  decision, needs determinism story for logs).
