# Security policy

## Model

- **Zero runtime dependencies.** The action executes only the JavaScript in
  `src/`, directly, with the runner's Node. There is no build output to
  diff against source, no postinstall hooks, no transitive tree.
- **Token use.** The provided `github-token` is used for at most two things:
  upserting the sticky PR comment (`pull-requests: write`) and downloading
  baseline artifacts (`actions: read`). It is never logged, never sent
  anywhere except `GITHUB_API_URL`, and both features degrade gracefully
  without it.
- **Baseline integrity.** On pull requests the baseline is read from the base
  ref via git, never from the PR's tree — see `docs/DESIGN.md` for the model.
- **`command` collector.** Runs shell commands from the repo's own config
  file with the job's existing privileges — identical trust to a `run:` step
  in the same workflow. Treat gate config changes with the same review rigor
  as workflow changes.
- **Recommended usage.** Trigger on `pull_request` (not `pull_request_target`)
  and pin by commit SHA for maximum assurance:
  `uses: dattgoswami/improvement-gate@<full-sha>`.

## Reporting a vulnerability

Please email **dattgoswami@gmail.com** with details and reproduction steps.
You should receive a response within 72 hours. Please do not open public
issues for suspected vulnerabilities.
