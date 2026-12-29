# 04 · Check runs & file/line annotations

> **Status:** ready
> **Prereqs:** 00-orientation; 03 recommended first (its `locations` data is the best payload)
> **Size:** M
> **Target release:** v1.3

## Objective

Optional first-class Checks API presentation: the gate creates/updates a
check run named `Improvement Gate (<gateId>)` on the PR head SHA, with the
report as check output and up to 50 inline file/line annotations (uncovered
changed lines from patch-coverage, regex-count match sites, eslint problem
locations, SARIF result locations). Regressions show up *in the diff view*,
not just in a comment.

## Why

Sticky comments scroll away and step failures bury the report two clicks
deep. A named check with inline annotations is how native GitHub tooling
feels; it also gives branch protection a stable check name that doesn't
depend on the job name.

## Current state

- Presentation lives in `src/report.js` (summary + comment) and step
  failure via exit code in `src/run.js`.
- No collector currently returns structured locations; `regex-count` tracks
  per-file counts only, `eslint-json` discards `messages[].line`, task 03
  introduces internal `locations` for patch coverage.
- `src/github.js` has the fetch client + stub-fetch test pattern.

## Requirements

1. Config: `check: { "enabled": false, "name": null }` (top level, default
   disabled — additive, invariant #4). Input override `check:
   'config'|'true'|'false'` following the `comment` input precedent.
2. Measurement shape: extend collector results with optional
   `locations: [{ path, line, endLine?, message }]` (bounded: collectors cap
   at 50, engine takes the first 50 overall, counts the overflow). Wire it
   through `regex-count` (line numbers via per-line matching — keep the
   single-pass matchAll for counting, add line resolution only when
   `check.enabled`, measured; don't slow the common path), `eslint-json`
   (`messages[].line/ruleId`), and patch-coverage if 03 landed.
3. Check run lifecycle in `src/github.js`:
   `POST /repos/{o}/{r}/check-runs` with `head_sha` = PR head SHA (from the
   event payload — NOT `GITHUB_SHA`, which is the merge commit), name from
   config, `conclusion: success|failure|neutral` (neutral when overridden by
   skip label / enforce=false), `output: { title, summary (the report md),
   annotations }`. Update-in-place on reruns: find an existing check run for
   (name, head_sha) via `GET /commits/{sha}/check-runs?check_name=` and PATCH
   it.
4. Annotations map from locations: `annotation_level: failure` for metrics
   that failed, `warning` otherwise; message includes metric name + note.
   Respect the API's 50-per-request limit (one request is enough; do not
   loop-append in v1 — record the truncation in the summary).
5. Failure semantics unchanged: the step still sets the exit code; check-run
   API failures degrade to a `::notice` and never fail the gate (fork PRs:
   GITHUB_TOKEN lacks `checks: write` — expected, tested).
6. Docs: README section (permissions table gains `checks: write`), FAQ on
   "why both a check and a comment", schema, CHANGELOG.

## Design guidance & settled decisions

- Do NOT stop failing the step when the check is enabled. Two sources of
  truth confuse branch protection; the check run is presentation, the step
  is enforcement. Say this in README.
- `head_sha` correctness matters: on `pull_request` events use
  `ctx.pr.headSha`. If it's missing (weird event), skip the check with a
  notice rather than annotating the merge SHA.
- Keep `src/report.js` pure (no API calls); annotation *construction* goes
  there (`buildAnnotations(gate)`), the API call goes in `github.js`, the
  decision in `run.js` — mirroring the comment flow, testable the same way.
- Neutral vs failure for `report`-policy regressions: they don't fail, so
  they must not produce `failure`-level annotations — `warning`.

## Acceptance criteria

- [ ] Unit: annotation construction (levels, cap at 50 + overflow note);
      check lifecycle create-vs-patch with stub fetch incl. 403 degrade.
- [ ] Integration (tests/run.test.js): check disabled by default; enabled via
      config; input override; overridden gate → neutral conclusion.
- [ ] `regex-count`/`eslint-json` location extraction unit-tested (line
      numbers correct on CRLF files too).
- [ ] README permissions/FAQ/schema/CHANGELOG updated; dogfood config
      enables the check for this repo (we should see our own annotations).
- [ ] Existing comment behaviour byte-identical when `check` is absent.

## Out of scope

- Batched >50 annotations (PATCH loops) — note as follow-up if users ask.
- Check re-request handlers (`rerequested` webhooks) — Actions reruns cover it.
