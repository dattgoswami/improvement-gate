# Roadmap — from v1.0 to big

## Milestones

| Release | Theme | Tasks |
|---|---|---|
| v1.0.x | Ship & stabilise: first real CI runs, releases you can trust | 01 (+ CI shakeout) |
| v1.1 | Cover more ecosystems out of the box | 02 |
| v1.2 | **Patch coverage** — the single biggest adoption driver | 03 |
| v1.3 | Native Checks presentation, file/line annotations | 04 |
| v1.4 | Trends: gates that show direction, not just deltas | 05 |
| v1.5 | Local CLI + `--init` wizard: 5-minute adoption | 06 |
| v1.6 | Monorepo-grade: many gates, one verdict | 07 |
| v1.7 | Config ergonomics: `extends`, better errors, YAML decision | 08 |
| ongoing | Hardening: fuzzing, perf budgets, proxy, GHES matrix | 09 |
| v2.0 | Docs site, Marketplace push, comparison content | 10 |
| v3 track | Org-wide policy (reusable workflow → maybe an App) | 11 |

## Dependency edges (everything else is parallelisable)

- 01 first: every later task wants trustworthy releases and a green matrix.
- 04 (annotations) reuses location data introduced in 03 for patch coverage,
  and 02's SARIF collector benefits from it — do 03 before 04 if possible;
  02 ↔ 03 order is free.
- 06 (CLI) is nicer after 08's `extends` but does not require it.
- 07 (monorepo) touches the comment/report layer; land 04 first to avoid
  building the aggregate view twice.
- 10 (docs site) any time after 03 — market the killer feature, not promises.
- 11 starts with a zero-code deliverable (reusable workflow + org config
  pattern) and is gated on real-world demand signals.

## Sizing reality check

01, 08 are S–M. 02, 04, 05, 06, 09 are M. 03, 07, 10 are M–L. 11 is L and
mostly *decisions*, not code. If a session is running long, ship the subset
that is green and update the prompt's Status with what remains.

## Non-goals (decided; do not re-propose without new evidence)

- **No LLM judgment in the verdict path.** Ever. Nondeterminism belongs in
  `policy: "report"`. (DESIGN.md "Determinism over cleverness".)
- **No runtime dependencies in the action.** Not for YAML, not for globs,
  not for anything. The constraint is the product.
- **No telemetry / phone-home.** A CI gate holding tokens must be boring and
  silent. Adoption signals come from GitHub search and Marketplace stats.
- **No auto-fixing.** The gate reports and enforces; it never rewrites the
  user's code or baseline on PRs (the ratchet workflow on main is the only
  writer, and it's the user's workflow).
- **No hosted service before task 11 stage 3 is explicitly approved** by the
  maintainer. Zero-infrastructure is a core promise; a SaaS contradicts it
  and needs a deliberate, separate decision.
- **No `pull_request_target` support.** The gate warns and will keep warning.
  The threat model does not work with an elevated token on PR-controlled
  config; this is a documented refusal, not a gap.
