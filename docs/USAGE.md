# Using KOSH

[Українська](USAGE.uk.md) · [Installation](INSTALL.md) · [README](../README.md)

## Choose a language

Use the selector in the header or run `kosh language en` or `kosh language uk`. Run `kosh language` to print the current choice. The setting is shared across this installation and saved in `ai-workspace/language`. Refresh other open tabs after changing it. The next CLI process or agent run uses the new preference. Historical output and user text remain intact. Dates and numbers use the chosen locale. Times and daily usage boundaries follow Kyiv time.

## Create and select a project

Use **New project**, type `kosh chat`, or supply a name and a first task directly.

```bash
kosh create "Animal records" "List rescued animals and test the empty state" --slug rescue --template node
kosh --project=rescue status
```

In chat try “Create a project called Animal records, purpose: list rescued animals”. Adjust the preview with `folder: rescue`, `name: Animal records`, `description: List animals` or `template: Android`. Reply `yes` to create or `cancel` to discard. The parser accepts both languages. Chat uses a structured command parser.

KOSH creates a sibling Git repository, project rules, memory, a changelog, documentation and a pending task. Existing directories are protected. Editing the description before the first run also updates that task. Later edits provide context for future tasks.

## Run and monitor

```bash
kosh --project=rescue doctor
kosh --project=rescue run
kosh --project=rescue watch
kosh --project=rescue report SOH-0001
kosh --project=rescue history
```

Run watch in a second terminal. Pause with `kosh --project=rescue pause SOH-0001`. The current stage finishes first. Use `kosh --project=rescue resume` and append an answer when requested. To cancel, use `kosh --project=rescue cancel SOH-0001`. File history and logs are retained.

Only one task runs at once per installation. A project can have one unfinished task. After completion, use `kosh --project=rescue add "Task and acceptance criteria"` or **New task**. To submit from a Codex integration, pipe the description to `kosh --project=rescue add --codex`. KOSH labels the source and waits for a separate run command.

## Review and approve

Home shows task status, reviews, fixes, runtime, logs and limits. Development includes code changes and project search. Design lists image revisions and accepts replacements as drafts. Testing shows check outputs by attempt. About shows connected roles, release notes and resource statistics.

The controller uses a separate worktree and branch. Node projects run type checks, tests and a build. Setup uses offline npm dependencies, so prepare caches beforehand. Review can trigger up to two fix cycles. Read the diff and test results before approving a version. Each project keeps its approved baseline in `refs/kosh/approved` and a source snapshot in `refs/kosh/source`. Approval affects future tasks. Merge and deployment are separate actions.

External edits are refreshed before a run. Changes during a task can pause it between stages. Resolve conflicts and inspect any pending work before cancelling a stale task. Check the rollback preview before confirming. Depending on the state, KOSH creates a revert commit or archives a draft. Manually copied changes may require separate handling.

## Account usage

Task limits default to 90 percentage points in each five-hour and weekly window. Zero disables a limit. Settings apply to new tasks. Account-wide quota changes are sampled every 15 seconds during agent work and can include other sessions. Missing telemetry pauses execution. Agent token totals and account quota percentages are separate metrics.

When a task exhausts a limit, use the budget dialog or `kosh resume --add-five=5` or `kosh resume --add-week=5` for the relevant window. Previously measured usage is retained. Use `kosh stats` to inspect reports. Test counts include retries.

## Local librarian

Run `kosh index` and `kosh search "your query"`. SQLite FTS5 indexes supported text files. Tree-sitter extracts JS and TS symbols. Qwen3 generates local embeddings for semantic search. Each role can receive up to five matches as context. Rate results to improve project-specific ranking, or clear a rating. Qwen weights are unchanged.

Use KOSH settings or About to disable the librarian. Model files, indexes and training examples remain on disk. CPU and memory figures are sampled, so very short processes may be missed. Process RSS can include shared pages.
