# 10 · Docs site & Marketplace presence

> **Status:** ready
> **Prereqs:** 00-orientation; 01 (releases); 03 shipped (market the killer feature)
> **Size:** M–L
> **Target release:** v2.0 (positioning milestone, not breaking changes)

## Objective

A small, fast docs site (GitHub Pages) with task-oriented guides, a
collector reference generated from the schema, an honest comparison page,
and a polished Marketplace listing — so evaluation takes five minutes and
zero README-spelunking.

## Why

The README is already long and will get longer; adoption content (guides,
comparisons, recipes) and reference content (every option of every
collector) have different readers. Marketplace search is where actions get
found; the listing quality is the first impression.

## Current state

- All docs live in README.md (comprehensive), docs/DESIGN.md, docs/ misc.
- No website, no Marketplace listing (repo may not even be public yet —
  check; publishing it is task 01/maintainer territory).
- The JSON schema (`schema/improvement-gate.schema.json`) already encodes
  most reference content (descriptions per option).

## Requirements

1. **Site**: `website/` with its own `package.json` (allowed: sub-package
   deps never ship in the action — orientation invariant #1 nuance; add a
   CI guard asserting `src/` has no imports from `website/`). Static
   generator: Astro Starlight or equivalent lightweight SSG. Deploy via a
   `pages.yml` workflow (build on pushes to main touching `website/`,
   deploy to GitHub Pages).
2. **Content architecture** (write these, don't just port the README):
   - Landing: the ratchet pitch, the report-card sample, 3 command
     quickstart.
   - Guides: "Gate a Node app", "Gate a Python app", "Patch coverage",
     "Monorepos", "Rollout playbook" (report-only → enforce), "Baselines
     explained" (incl. tamper model — adapt DESIGN.md).
   - Reference: **generated** collector/option tables from the JSON schema
     (a `website/scripts/gen-reference.mjs` reading `schema/` — single
     source of truth; CI fails if generated output is stale).
   - Comparison: vs Codecov (patch coverage without a vendor/token), vs
     danger.js (config vs code), vs Betterer (CI-native vs repo-tool), vs
     hand-rolled threshold scripts. HONEST — list what those do better too
     (Codecov's UI/history depth, danger's flexibility). Unfair comparisons
     rot trust with exactly the engineers this tool targets.
   - FAQ: port + expand from README; README keeps a trimmed FAQ and links.
3. **README slimming**: cut to pitch + quickstart + collector table +
   inputs/outputs + links to the site. (Keep it self-sufficient for GHES
   users who may not browse the site — the reference tables stay.)
4. **Marketplace**: publish the listing (name "Improvement Gate", category
   Code quality; icon/color already in action.yml). Listing copy = landing
   pitch. Add the Marketplace badge. Verify the `v1` tag flow (task 01)
   plays well with Marketplace releases (publish on each release).
5. **Social proof scaffolding**: an `ADOPTERS.md` inviting PRs, and a
   "who's using this" site section fed by it (empty is fine; the file
   existing is the ask).

## Design guidance & settled decisions

- The site must never be load-bearing for using the action (GHES/air-gapped
  users): every workflow snippet on the site also exists in `examples/`.
- No analytics beyond GitHub Pages defaults (non-goal: telemetry). No
  cookie banners needed as a result — state it in the footer.
- Screenshots: generate the report-card images from real runs on this repo
  (the dogfood PR from task 01), not mockups; store under
  `website/src/assets/`.
- Domain: default `dattgoswami.github.io/improvement-gate`; a custom domain
  is a maintainer decision — leave a TODO in the site config, don't buy
  anything.

## Acceptance criteria

- [ ] Site builds in CI, deploys to Pages, lighthouse perf ≥ 95 on the
      landing page (dogfood the `lighthouse` collector from task 02 in the
      website CI as `report` policy — cute and real).
- [ ] Reference pages generated from schema with a staleness check in CI.
- [ ] Comparison page reviewed for honesty (each row cites the other tool's
      strength too).
- [ ] README slimmed; all links valid (add a link-check step to site CI).
- [ ] Marketplace listing live with badge (or, if the maintainer hasn't made
      the repo public, everything staged and this box explains the blocker).
- [ ] CHANGELOG entry; ADOPTERS.md exists.

## Out of scope

- Blog/release-notes syndication; versioned docs (single-version docs until
  a v2 breaking change exists).
- Badge JSON endpoints for per-repo metric badges → needs task 05 history +
  a serving story; write a new prompt if demanded.
