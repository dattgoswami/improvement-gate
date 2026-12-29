# prompts/ — the executable roadmap

This folder is the handoff kit for growing **Improvement Gate** from v1.0 into a
big project. Each numbered file is a self-contained work order that a capable
coding agent (Claude Opus, GPT, a human with coffee) can execute in one or a
few sessions, without any other context than this repo.

## How to run a task with an agent

Paste this (adjust the task number):

> You are continuing development of the Improvement Gate GitHub Action in this
> repo. Read `prompts/00-orientation.md` fully, then execute
> `prompts/03-patch-coverage.md`. Follow its Acceptance criteria as the
> definition of done. Obey the invariants in the orientation doc — especially
> zero runtime dependencies. Work test-first where practical, run `npm test`
> frequently, and finish by updating the prompt's Status line and the
> CHANGELOG.

Rules of engagement:

- **One task per branch/PR.** Tasks are sized to be reviewable.
- **`00-orientation.md` is mandatory context** for every task. It is the
  contract; task prompts assume it.
- **The order is a recommendation, not a law.** `ROADMAP.md` shows the
  dependency edges; anything without an unmet prerequisite is fair game.
- **Prompts are living documents.** When you finish a task, flip its `Status:`
  header to `done (vX.Y)` in the same PR. If reality diverged from the prompt
  (a decision went the other way), edit the prompt to record what actually
  happened — the next agent must not inherit fiction. If an invariant changes,
  update `00-orientation.md` and `docs/DESIGN.md` together.
- **New ideas** get a new numbered prompt written from `TEMPLATE.md`, plus a
  row in `ROADMAP.md`. Don't bolt scope onto an existing prompt.

## Index

| # | Prompt | Theme | Target |
|---|--------|-------|--------|
| 00 | [Orientation](00-orientation.md) | Context capsule + invariants (read first) | — |
| 01 | [Release engineering & supply chain](01-release-engineering.md) | Tags, provenance, Scorecard, CodeQL | v1.0.x |
| 02 | [Collector expansion](02-collector-expansion.md) | SARIF, JaCoCo, Go, tsc, Lighthouse… | v1.1 |
| 03 | [Patch coverage](03-patch-coverage.md) | Coverage of changed lines (the killer feature) | v1.2 |
| 04 | [Check runs & file annotations](04-check-runs-annotations.md) | First-class Checks API presentation | v1.3 |
| 05 | [Trends & history](05-trends-history.md) | Sparklines, metric history branch | v1.4 |
| 06 | [Local CLI & init wizard](06-local-cli.md) | `npx` runner, config scaffolding | v1.5 |
| 07 | [Monorepo multi-gate](07-monorepo-multi-gate.md) | Gate discovery, aggregated report | v1.6 |
| 08 | [Config ergonomics](08-config-ergonomics.md) | `extends`, better errors, the YAML decision | v1.7 |
| 09 | [Fuzzing, perf & hardening](09-fuzzing-perf-hardening.md) | Parser fuzzing, perf budgets, proxy | v1.x |
| 10 | [Docs site & Marketplace](10-docs-site-marketplace.md) | Website, listing, comparison pages | v2.0 |
| 11 | [GitHub App / org policy](11-github-app-org-policy.md) | Org-wide gates (design-first, staged) | v3 track |

`ROADMAP.md` explains sequencing and lists **non-goals** — things this project
has explicitly decided not to do. Read those before proposing them again.
