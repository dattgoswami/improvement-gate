# 11 · Org-wide policy: reusable workflow → (maybe) a GitHub App

> **Status:** ready (stage 1); stages 2–3 gated on demand evidence
> **Prereqs:** 00-orientation; 07 (multi-gate), 08 (`extends`) strongly recommended
> **Size:** L (mostly decisions; stage 1 alone is S–M)
> **Target release:** v3 track

## Objective

Let a platform team roll the gate out to 200 repos without 200 hand-edited
workflows — starting with zero new infrastructure (reusable workflow + org
config conventions), and only escalating to a GitHub App if real demand
proves the workflow approach insufficient. This prompt is deliberately
staged; each stage ends with a ship/stop decision recorded here.

## Why

Individual repos adopt tools; organisations standardise them. The org story
is where "big" happens — but it is also where scope explodes (hosting,
tokens, dashboards). The cheapest credible version first, evidence before
infrastructure.

## Stage 1 — reusable workflow + org conventions (build now)

1. `.github/workflows/reusable-gate.yml` in this repo:
   `on: workflow_call` with inputs mirroring the action's
   (config/mode/enforce/working-directory/discover) and
   `secrets: inherit`-friendly design. Consumer repos then need 5 lines:
   ```yaml
   jobs:
     gate:
       uses: dattgoswami/improvement-gate/.github/workflows/reusable-gate.yml@v1
   ```
   Ship the same for the baseline-ratchet workflow (the auto-commit steps
   move inside it).
2. Org config pattern, documented as a guide: a `.github` (or `platform`)
   repo holds `improvement-gate.base.json`; repos consume it via a checkout
   step of that repo + `extends: ["../org-config/improvement-gate.base.json"]`
   (extends is local-path only by design — the workflow materialises the
   file; trust stays explicit in the workflow, not the gate).
3. A "rollout at scale" guide: seeding configs across repos with a script
   (`gh api` + PR creation loop — provide `scripts/rollout.mjs` as a
   documented, dry-run-first utility), org ruleset requiring the check name,
   staged enforcement (org-wide `enforce: 'false'` week one).
4. **Exit criteria for stage 1**: guide + workflows shipped; feedback
   collected (issues labelled `org-scale`). Decision point: list what real
   users couldn't do (that's stage 2's requirements source). Record here.

## Stage 2 — GitHub App (build ONLY on evidence)

Scope if justified: an App (probot-style or bare webhooks on a minimal
worker) that (a) manages required-check configuration across repos, (b)
opens config-sync PRs when the org base config changes, (c) surfaces an
org dashboard reading `report` JSON artifacts from runs (needs `actions:
read` app permission) — the App never computes verdicts; Actions remains
the execution engine (invariants #2/#3 stay intact because the App only
reads).

Hard requirements before writing code: a design doc PR
(`docs/APP-DESIGN.md`) covering hosting (who pays/operates — this repo's
maintainer? a `-app` sibling repo?), token custody, GHES story, and why the
stage-1 workflow demonstrably can't serve the demand. Maintainer sign-off
on that doc is the gate. This prompt intentionally contains no
implementation detail beyond the read-only constraint — write the design
doc first.

## Stage 3 — hosted dashboard/SaaS

Explicit non-goal until stages 1–2 shipped AND the maintainer opts in
(ROADMAP non-goals). If reached: separate repo, separate trust
announcement, the action never gains a phone-home default. Nothing further
specified here on purpose.

## Acceptance criteria (stage 1 only — stages 2/3 have their own gates)

- [ ] Reusable gate + ratchet workflows shipped, E2E-tested from a scratch
      consumer repo (document the manual test; CI can't easily cross-repo).
- [ ] Org rollout guide published (site if task 10 landed, else docs/);
      `scripts/rollout.mjs` with `--dry-run` default and tests for its
      plan-building logic.
- [ ] `extends`-based org config pattern documented with a worked example.
- [ ] This file updated with stage-1 findings and the stage-2 go/no-go
      evidence checklist.

## Out of scope

- Anything that makes the action itself call home or depend on a service.
- Cross-repo baselines (each repo's baseline stays its own — org policy
  standardises *rules*, not *state*).
