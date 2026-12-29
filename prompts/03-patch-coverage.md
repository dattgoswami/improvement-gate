# 03 · Patch coverage: gate the lines this PR actually touched

> **Status:** ready
> **Prereqs:** 00-orientation; 01 shipped (needs green CI to iterate safely)
> **Size:** M–L
> **Target release:** v1.2

## Objective

A new `patch-coverage` metric type: the percentage of *changed executable
lines in this PR* that are covered by tests. `"min": 80` then means "new code
must arrive 80% tested" — regardless of how bad the legacy total is. This is
the feature that makes teams with 40% coverage adopt a coverage gate today
instead of "after the big refactor".

## Why

Total-coverage ratchets punish PRs for history they didn't write and barely
move on small PRs. Patch coverage is per-PR fair, immediately meaningful, and
is the marquee feature of paid tools (Codecov/Coveralls). Shipping it
dependency-free and vendor-free is this project's strongest differentiator.

## Current state

- `lcov` collector parses only aggregate `LF:/LH:` records; per-line `DA:`
  records are ignored (`src/collectors/coverage.js`).
- Git plumbing exists in `src/baseline.js` (fetching/reading the base ref)
  but there is no diff machinery.
- The verdict engine already supports baseline-less metrics: a metric with
  no baseline entry gets status `new` and hard `min`/`max` bounds still
  enforce (see `tests/compare.test.js` "hard bounds apply independently").
  Patch coverage rides on exactly that — **no baseline participation**.

## Requirements

1. New metric type `patch-coverage` with options: `path|paths` (lcov files),
   `stripPrefix` (optional string/array: prefixes to remove from lcov `SF:`
   paths so they match git paths), `ignore` (optional globs of files to
   exclude, e.g. generated code). Direction higher, unit `%`, precision 2,
   and it must reject `policy: "improve"` and baseline allowances in
   validation (they are meaningless here) with a clear message.
2. Line data: parse lcov `DA:<line>,<hits>` records per `SF:` section into
   `{ file -> Map<line, hits> }`.
3. Changed lines: `git diff --unified=0 <base> HEAD -- .` where `<base>` is
   the PR base sha (same candidates/fetch fallback logic as
   `src/baseline.js` — extract that resolution into a shared helper rather
   than duplicating it). Parse hunk headers `@@ -a,b +c,d @@` to get the sets
   of added/modified line numbers per file (renames: use `--find-renames`
   and the new path).
4. Value = 100 × (changed lines with hits > 0) / (changed lines present in
   the coverage data). Changed lines in files absent from the lcov data are
   *excluded from the denominator* (they're not instrumentable: docs,
   configs) — but count them and surface in `detail` ("212 changed lines in
   uncovered files ignored") so silent mismatches are visible.
5. Edge cases, all tested: empty diff (docs-only PR) → value 100 with note
   "no measurable changed lines" (NOT an error — must not block docs PRs);
   non-PR events → CollectorError unless `optional: true` (recommend
   `optional: true` in docs so push runs skip cleanly); base unfetchable →
   CollectorError with the fetch stderr tail.
6. `detail` must list up to 10 uncovered changed lines as `file:line` — this
   is what makes the failure actionable (and what task 04 will turn into
   inline annotations: return structured `locations` internally, format at
   the report layer).
7. Docs: README collector table + a dedicated README section with the
   two-metric recommended setup (total ratchet + patch min), FAQ entry on
   `stripPrefix` (monorepo lcov paths), example config. Schema + CHANGELOG.

## Design guidance & settled decisions

- Module layout: `src/collectors/patch-coverage.js` for the collector face,
  `src/diff.js` for hunk parsing (pure, heavily unit-tested against
  hand-written diff fixtures — do NOT shell out per-file), and reuse a new
  `src/gitrefs.js` extracted from baseline.js for base-ref resolution.
  Keep `baseline.js` behaviour byte-identical (its tests must not change).
- lcov path matching: normalise both sides to forward slashes; try exact
  match, then with each `stripPrefix` removed, then suffix-match as a last
  resort only if unambiguous (document that order).
- The E2E test (add to `tests/e2e.test.js`): fixture repo where the PR adds
  a file with known DA records in a committed-then-regenerated lcov — assert
  pass at `min: 50` and fail at `min: 90`, and assert the `file:line` list
  appears in the summary.
- Do not attempt branch (BRDA) patch coverage in v1 of this feature; line
  coverage is the 95% case. Note it as a possible follow-up in this prompt
  when you finish.

## Acceptance criteria

- [ ] `tests/diff.test.js` covers hunk parsing incl. renames, deletions-only
      hunks, multiple hunks, `\ No newline` markers.
- [ ] Collector tests cover matching/stripPrefix/ignore/empty-diff/non-PR.
- [ ] E2E scenario as above; dogfood optionally adds patch-coverage to our
      own gate (`optional: true`) — decide and record.
- [ ] README/schema/CHANGELOG/examples updated; DESIGN.md gains a short
      "patch coverage" subsection (baseline-less design rationale).
- [ ] No change to existing baseline.js test expectations.

## Out of scope

- Cobertura/JaCoCo line-level support (follow-up once lcov version is
  proven; note in prompt status when done).
- Inline PR annotations for uncovered lines → task 04 (emit `locations`
  internally now, render later).
