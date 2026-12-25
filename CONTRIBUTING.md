# Contributing to KOSH

[Українська](CONTRIBUTING.uk.md)

Read [the project rules](AGENTS.md) and [installation guide](docs/INSTALL.md). Work on a separate branch. Include a regression test, update both language catalogs under `src/locales` and document changes in both changelogs.

```bash
bash -n install.sh
npm ci
npm run typecheck
npm test
npm run build
```

The isolation test requires Codex CLI. Check for skipped tests. The optional rehearsal script uses real agents and consumes quota.

Describe the problem, changes and checks in your pull request. Only submit material you can distribute under GPL-3.0-only. Exclude credentials, private data and local models.

To prepare a source archive without Git history, run `bash scripts/source-archive.sh ../kosh.tar.gz`. Inspect the file list and contents before release.
