# 08 · Config ergonomics: `extends`, sharper errors, the YAML decision

> **Status:** ready
> **Prereqs:** 00-orientation
> **Size:** S–M (without YAML) / L (with YAML)
> **Target release:** v1.7

## Objective

Make configs shareable and mistakes cheaper: `extends` for local base
configs, config errors that point at the offending location, an opt-in
`baseline.ratchetOnly` write mode — and a *decided outcome* on YAML support
(implement a strict subset, or formally decline with documentation).

## Why

Teams standardising across many repos copy-paste configs today; drift
follows. Better errors compound across every user's first hour. YAML is the
most-asked question a config-file tool gets — the project needs a recorded
answer either way.

## Current state

- `src/config.js`: JSONC (strip comments/trailing commas) + strict
  validation that aggregates all errors, but errors carry no line/column.
- No `extends`. No YAML. DESIGN.md lists both under limitations/roadmap.
- `writeBaseline` records reality including regressions (deliberate —
  DESIGN.md explains); a `ratchetOnly` option was floated there.

## Requirements

1. **`extends`** (top-level, string or array of strings): local repo paths
   only (relative to the extending file), each itself a valid JSONC gate
   config fragment. Merge semantics, documented and tested:
   scalars/objects override deep-ily; `metrics` merges **by id** (same id →
   child metric's keys override parent's, key-wise; new ids append; child
   `"remove": true` on a metric id deletes it — validated key, only legal
   under extends-merging); other arrays replace wholesale. Cycles and
   missing files are ConfigErrors naming the chain. `$schema`/`extends`
   themselves are not inherited.
2. **Error locations**: `ConfigError` entries gain `path` context beyond the
   current `metrics[2].field` style — include the config file (important
   once extends exists: `base.json → metrics[1].maxRegression: …`). Parse
   errors report line/column (compute from the offset JSON.parse reports,
   or a light bracket-tracking pass — do not vendor a parser).
3. **`baseline.ratchetOnly`** (default false): in baseline mode, per metric,
   keep the old value when the new one is worse (direction-aware); improved
   values still ratchet. Report which metrics were held back in the
   baseline-mode summary. Document the trade-off honestly next to the
   existing "records reality" rationale in DESIGN.md (both modes are valid
   philosophies; default stays reality).
4. **The YAML decision** — execute ONE of:
   a. *Decline*: FAQ entry + DESIGN.md paragraph ("JSONC is deliberate:
      zero-dep YAML is a bug farm; workflows are YAML but tool configs in
      JSON with comments are mainstream — tsconfig, VS Code"). Close.
   b. *Strict subset* (only if the maintainer opts in — ask before
      building): `improvement-gate.yml` support via a frozen ~300-line
      parser handling ONLY: UTF-8, 2-space indent block maps/sequences,
      plain + single/double-quoted scalars, `#` comments, null/bool/number
      scalar typing matching JSON semantics. NO anchors, aliases, tags,
      flow collections, multiline scalars, multi-doc. Unsupported syntax →
      hard error naming the construct and pointing at JSONC. Property-fuzz
      it in task 09's harness.
   Record the chosen branch and rationale in this file's Status.
5. Schema/README/CHANGELOG for everything shipped; `CONFIG_SEARCH_PATHS`
   extended only if YAML happens.

## Design guidance & settled decisions

- `extends` resolution happens *before* `normalizeConfig` (merge raw
  objects, then validate the merged result once — plus a light per-fragment
  "is it an object" check). Validation errors must cite the file whose key
  survived the merge; track key provenance in a side map during merge
  rather than complicating the validator.
- No remote extends (URLs, `owner/repo` refs). That's task 11's org-config
  territory with its own trust story; local-only keeps invariant #2 intact.
- Merge-by-id for metrics is the whole point (override one allowance from a
  shared base without redefining the metric); test that heavily, including
  "child narrows paths", "child flips policy", "remove".

## Acceptance criteria

- [ ] `tests/config.test.js` grows: extends chains (2 deep), override/append/
      remove by id, cycle error, missing file error, provenance in messages.
- [ ] ratchetOnly: baseline-mode unit + E2E (regressed metric held, improved
      metric ratchets, summary lists holds).
- [ ] Parse errors show line/col (test with a deliberately broken fixture).
- [ ] YAML: decision recorded here; if built — parser fully tested incl.
      rejection cases, search paths + schema + docs updated.
- [ ] DESIGN.md updated (extends semantics, ratchetOnly trade-off, YAML
      stance); CHANGELOG.

## Out of scope

- Env-var interpolation in configs (`${{ }}`-style) — rejected: it makes
  configs non-deterministic inputs to a deterministic gate. Workflows can
  template values via the `command` collector if truly needed.
- Org-level shared config distribution → task 11.
