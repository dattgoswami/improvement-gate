# 01 · Release engineering & supply-chain posture

> **Status:** ready
> **Prereqs:** 00-orientation
> **Size:** M
> **Target release:** v1.0.x

## Objective

Turn the repo into a project whose releases are automated, verifiable and
boring: tag-driven release workflow, floating `v1` tag automation, provenance
attestations, security scanners (CodeQL, Scorecard, zizmor), pinned
third-party actions, and a first-CI-run shakeout across the OS matrix.

## Why

Everything after this ships through releases; an action asking repos to trust
it with tokens must be visibly hard to compromise. Also, our own CI matrix
(3 OS × 2 Node) has never actually run — the first pushes will surface
platform issues that must be fixed before features land on top.

## Current state

- `CONTRIBUTING.md` documents a manual release flow (bump version, tag,
  release, move `v1`).
- `.github/workflows/ci.yml` (test matrix + typecheck + dogfood gate) and
  `update-baseline.yml` exist but have never executed.
- Third-party actions are referenced by major tag (`actions/checkout@v5`),
  not SHA. No CodeQL, no Scorecard, no dependabot config, no release workflow.

## Requirements

1. **Shakeout:** push to GitHub, get the full matrix green. Fix any
   Windows/Linux issues (likely suspects: path handling in tests, `command`
   collector quoting, git fixture behaviour). Windows fixes must come with
   regression tests, not `if platform: skip`.
2. **Release workflow** (`release.yml`): on pushing a `v*.*.*` tag —
   run the full test suite, verify `package.json` version matches the tag,
   extract that version's CHANGELOG section as release notes, create the
   GitHub release, then fast-forward the floating major tag (`v1`) to it.
   A version/CHANGELOG mismatch fails the release.
3. **Provenance:** attest the release (e.g. `actions/attest-build-provenance`
   against the tagged tree archive) so consumers can verify the tag they pin.
4. **Scanners:** CodeQL (javascript) on PRs + weekly; OpenSSF Scorecard
   workflow with badge in README; `zizmor` (or equivalent actions-workflow
   linter) in CI over `.github/workflows/` and `action.yml`.
5. **Pinning & updates:** pin every third-party action in our workflows by
   full commit SHA with a `# vX.Y.Z` comment; add `dependabot.yml` for
   `github-actions` (and `npm` for devDeps) so pins stay fresh.
6. **Docs:** CONTRIBUTING's release section rewritten around the automated
   flow; README gets badges (CI, Scorecard, Marketplace once listed).

## Design guidance & settled decisions

- Keep release logic in workflow YAML + tiny `node -e` snippets — do not add
  release tooling dependencies (no semantic-release). The CHANGELOG stays
  hand-written; the workflow only *extracts* it (a ~20-line node script that
  slices the `## X.Y.Z` section; put it in `scripts/` with a unit test).
- The floating-tag move must be atomic-ish and logged:
  `git tag -f v1 <tag> && git push -f origin v1`. Document that consumers
  wanting immutability should pin the SHA (README already says this).
- Scorecard will complain about unpinned actions and missing branch
  protection — fix what code can fix, document the repo-settings checklist
  (branch protection, required checks: `test`, `gate`) in CONTRIBUTING.
- Do not gate merges on Scorecard score; it is a dashboard, not a verdict.

## Acceptance criteria

- [ ] All matrix jobs green on GitHub, including the dogfood gate on a real
      PR (open a trivial one to prove the comment + baseline-from-base-ref
      path works in production).
- [ ] Tagging `v1.0.1` produces: release with correct notes, moved `v1`,
      attestation visible on the release. Dry-run documented.
- [ ] CodeQL, Scorecard, zizmor workflows green; all `uses:` pinned by SHA;
      `dependabot.yml` present.
- [ ] `scripts/extract-changelog.mjs` (or similar) has a test in `tests/`.
- [ ] CONTRIBUTING + README badges updated; CHANGELOG entry.

## Out of scope

- Marketplace listing polish and logos → task 10.
- npm publishing → task 06 (CLI).
- Fuzzing and perf budgets → task 09.
