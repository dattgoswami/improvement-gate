# Contributing

Thanks for improving Improvement Gate!

## Ground rules

- **No runtime dependencies.** This is load-bearing (see `SECURITY.md` and
  the `runtime-deps` metric in our own gate, which hard-fails at > 0).
  devDependencies are acceptable only for CI-side checks (typecheck).
- **Node ≥ 22 to develop** (`node --test` with coverage); the action itself
  runs on the runner's Node 24.
- Every behaviour change needs a test. The suite is fast (`npm test`, ~1s).
- The PR gate runs this action on this repo — your PR must not regress
  coverage or add TODO markers to `src/`.

## Picking up work

The roadmap is encoded as executable work orders in [`prompts/`](prompts/):
read `prompts/00-orientation.md` (the contract for any change), pick a task
from `prompts/ROADMAP.md`, and follow its acceptance criteria. One task per
PR; flip the prompt's `Status:` line when you finish.

## Workflow

```bash
npm test                # full suite
npm run test:coverage   # with lcov (what the dogfood gate reads)
node --test tests/e2e.test.js   # just the end-to-end scenarios
```

Keep modules dependency-injected (see `src/io.js`) so they stay testable
against temp directories, and keep `docs/DESIGN.md` honest when you change a
design decision.

## Releasing (maintainers)

1. Update `package.json` version and `CHANGELOG.md`.
2. Tag `vX.Y.Z`, push, create a GitHub release (this publishes to the
   Marketplace once the listing exists).
3. Move the `v1` major tag: `git tag -f v1 vX.Y.Z && git push -f origin v1`.
