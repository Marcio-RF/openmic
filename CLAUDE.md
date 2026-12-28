## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues (`Marcio-RF/openmic`) using the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Windows app

After changing the interface in `apps/windows/src`, see it in the real app: `pnpm --filter @openmic/windows dev-check` starts the dev app, prints the text of each window and stops it. The tests render static markup only, so no effect or handler runs in them.

`dev-check` also checks which commands each window can call. Add a new command that changes nothing to `CALLS` in `apps/windows/scripts/dev-check.ts`.

After changing `set_up` in `main.rs` or a command that a page calls as it loads, run `dev-check` with `--starts 10` too: a crash as the app opens may not come every time.

The tests of both sides read the examples in `apps/windows/wire/`. After changing one, run both: `pnpm --filter @openmic/windows test` and `pnpm --filter @openmic/windows check:rust`.
