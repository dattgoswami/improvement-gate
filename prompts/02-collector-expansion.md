# 02 · Collector expansion: meet more ecosystems where they are

> **Status:** ready
> **Prereqs:** 00-orientation
> **Size:** M
> **Target release:** v1.1

## Objective

Add collectors so the top CI ecosystems work with zero `command`-collector
glue: `sarif` (CodeQL/semgrep/trivy finding counts), `jacoco` (JVM),
`go-coverage` (Go), `tsc-errors` (TypeScript burn-down), `clover`
(PHP/older JS), `lighthouse` (web perf scores). Plus a written **collector
authoring guide** so contributors can add the long tail.

## Why

Every ecosystem a team can gate without writing glue is an adoption cliff
removed. SARIF alone unlocks "security findings may never increase" — a gate
with obvious executive appeal. The guide converts drive-by users into
contributors.

## Current state

10 collectors exist under `src/collectors/` behind the registry in
`index.js` (see orientation for the entry contract). Shared helpers:
`util.js` (`requireFiles`, `jsonSelect`, `toFiniteNumber`, `topFilesDetail`).
Tests per collector family live in `tests/collectors.test.js` with fixtures
written inline via `writeTree`.

## Requirements

1. `sarif`: options `path|paths` (globs), `level` filter
   (`error|warning|note|all`, default `error`), optional `ruleId` regex
   filter. Value = count of results across files; direction lower. Detail:
   top rules by count. Must handle multi-run SARIF files (`runs[].results[]`)
   and `level` defaulting via rule metadata when absent on the result
   (SARIF's `defaultConfiguration.level`, default `warning` per spec).
2. `jacoco`: JaCoCo XML report; options `path`, `field:
   lines|branches|instructions|methods` (default lines). Value = percentage
   from the root `<counter type="LINE" missed covered>` elements (sum across
   `<report>`-level counters only — do not double-count package/class
   levels). Direction higher, unit `%`, precision 2.
3. `go-coverage`: parse `go tool cover -func=coverage.out` output? No —
   that needs running go. Parse the `coverage.out` profile directly
   (`mode: set|count|atomic` header, then `file:startL.C,endL.C numStmt hits`)
   and compute statement coverage % = covered stmts / total stmts. Options
   `path` (default `coverage.out`).
4. `tsc-errors`: count TypeScript compiler errors without depending on tsc:
   options `path` pointing at a saved log (`tsc --noEmit > tsc.log || true`)
   OR `command: true` mode is NOT added — instead parse the log file for
   `error TS\d+:` occurrences (careful: exclude summary lines "Found 3
   errors"). Direction lower. Document the two-line workflow snippet.
5. `lighthouse`: read a Lighthouse JSON report; options `path`, `category:
   performance|accessibility|best-practices|seo` (default performance).
   Value = `categories[category].score * 100`. Direction higher.
6. Every collector: registry entry with `optionKeys`, `defaults()`,
   `validate()` (strict — bad options are ConfigErrors), fixtures + tests
   covering happy path, malformed input, missing file, and field/option
   variants. Schema + README collector table + `examples/improvement-gate.json`
   updated.
7. **`docs/COLLECTORS.md` authoring guide**: the entry contract, the shared
   helpers, error-message style ("what was wrong, where, what to do"),
   fixture conventions, the checklist (registry, schema, README, tests,
   CHANGELOG). Link it from CONTRIBUTING.

## Design guidance & settled decisions

- XML without a parser: follow the `cobertura`/`junit` precedent — targeted
  regex extraction over stripped input (drop CDATA/comments first), and say
  so in the guide's "XML honesty" section: we parse the *de facto* shapes
  emitted by real tools, verified by fixtures, not arbitrary XML. If a format
  is too irregular for that (deep nesting mattering), it does not get a
  collector; users have `command`.
- Fixtures: build minimal-but-real files by hand from each tool's documented
  output; never vendor multi-KB real reports. One fixture per meaningful
  shape (e.g. SARIF with result-level `level`, SARIF relying on rule
  defaults).
- Naming: kebab-case type ids matching the tool's common name. Don't add
  aliases.
- Resist scope creep toward "coverage diff per file" — that's task 03's
  engine, not a collector.

## Acceptance criteria

- [ ] 6 new collectors registered, validated, tested (aim ≥ 4 tests each in
      `tests/collectors.test.js` or a new `tests/collectors-v2.test.js`).
- [ ] Schema, README table, examples, CHANGELOG updated; `docs/COLLECTORS.md`
      exists and CONTRIBUTING links it.
- [ ] Dogfood gate green; coverage ratchet not regressed (write tests first).
- [ ] `node --test` still runs with zero installs.

## Out of scope

- SARIF file/line annotations in PRs → task 04 (but design your SARIF
  result iteration so locations are easy to surface later — keep the parsed
  result objects, don't just count).
- Benchmark/eval harness integrations beyond `lighthouse` → `command`
  collector recipes in README.
