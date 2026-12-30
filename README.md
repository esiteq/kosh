**English** · [Українська](README.uk.md)

<p align="center"><img src="assets/kosh-logo.png" width="320" alt="Kosh the cat in a tuxedo holding a conductor’s baton"></p>

# KOSH

**Coordinate AI development agents with a local dashboard, Git worktrees and semantic search.**

Describe a task in your browser or terminal. Kosh plans it, Sonya implements it in a separate worktree and Simba reviews the changes after automated checks. You can inspect each round, see quota usage and decide which version to approve.

[Install](docs/INSTALL.md) · [User guide](docs/USAGE.md) · [Changelog](CHANGELOG.en.md) · [Contributing](CONTRIBUTING.md) · [GPL-3.0-only](LICENSE)

## Available in 0.1.0

Suppose you ask KOSH to find animals by name and test what happens when there are no matches. Open the task card to read the plan, inspect changed files, open the test log and compare Simba’s feedback with Sonya’s fixes.

| Feature | What you can do |
| --- | --- |
| Projects | Create Node.js or Android projects using the web form, `kosh create` or the structured `kosh chat` dialog. |
| Tasks | Start, pause after a stage, resume, cancel, reply to agents and review history. `add --codex` accepts a task description on standard input. |
| Version control | Use separate Git worktrees, detect external edits, approve a baseline and preview a rollback. |
| Design | Browse images, compare versions and upload a replacement as a draft. |
| Search and reporting | Search locally, rate results and inspect tokens, quotas, CPU, memory and disk usage. |
| Authentication | Sign in with ChatGPT, cancel, sign in again or sign out under **About → AI providers**. All projects share one Codex session. |

**Without signing in**, you can open the dashboard, create projects and search local files. Running agents requires Codex CLI, a signed-in account and quota telemetry. The provider list marks Claude Code and Gemini CLI as planned integrations.

## Roadmap

- Integrate Claude Code and Gemini CLI and let users choose a provider and model for each role.
- Support multiple agents per role and hand off work to an available agent with the required skills.
- Share [verified solutions across projects](docs/KOSH_SPEC.md) (Ukrainian). When a fix in one project helps another, record the conditions, supporting evidence and limits of the solution.
- Send email and messaging notifications, including requests for human decisions.

## Quick start

**Already connected to Linux over SSH?** Run this as a regular user with sudo access

```bash
wget -qO- https://esiteq.github.io/kosh/install.sh | bash
```

**Windows x64.** [Download the ZIP](https://github.com/esiteq/kosh/archive/refs/heads/main.zip), extract it and open `install.cmd`. Choose your language and press Enter for native Windows (experimental). WSL2 and remote Linux over SSH are also available.

**Linux x64 / ARM64.** Run `bash install.sh` from the KOSH folder as a regular user with sudo access. English is the default.

Open the private link printed in the terminal. Next time on Windows, use `connect.cmd`.

[Step-by-step guide and Codex sign-in](docs/INSTALL.md)

## Language

New installations use English. Choose **English** or **Українська** in the dashboard header or run `kosh language en` or `kosh language uk`. One setting applies to all projects on the installation, including new agent runs. Existing user content, logs and project history keep their original language.

## Meet the team

| Team member | Role |
| --- | --- |
| Kosh, conductor | Plans tasks and defines acceptance criteria |
| Sonya, developer | Writes code and addresses feedback |
| Simba, reviewer | Checks the implementation and test results |
| Vasyl, librarian | Retrieves relevant files and learns from search ratings |
| Alice, designer | Represents the image gallery and version history |

Three agent roles currently use Codex CLI. Alice represents the design tools. The librarian combines SQLite FTS5 with Qwen3 Embedding on CPU. Ratings improve local ranking while Qwen weights stay unchanged. Cross-project learning and other providers are [planned features](docs/KOSH_SPEC.md) (Ukrainian).

## How a task works

1. KOSH checks current files, project rules, memory, approved references and earlier changes.
2. It creates a branch and Git worktree. One task runs at a time across the installation.
3. For Node.js, it runs type checks, tests and a build. The developer can make up to two rounds of fixes.
4. A successful review leads to a local commit on the task branch. You control approval, publication and deployment.

The default task budget is 90% of each five-hour and weekly quota. Usage estimates cover the whole account. Lower the limits in settings before creating new tasks if needed.

## Privacy

The dashboard listens on `127.0.0.1:8787`. Keep the private link, logs and `ai-workspace` out of Git. Agent runs can send task descriptions, code excerpts and local search results to Codex. Use trusted projects and review the [security notes](SECURITY.md).

## Why KOSH?

Oleksii Bugrov built KOSH while developing Shelter of Hope. The name honors Ukrainian conductor Oleksandr Koshyts. The cats have real-life counterparts. You can use KOSH independently of the game.

## License

Copyright © 2026 Oleksii Bugrov. KOSH code is distributed under [GNU GPL version 3 only](LICENSE), without warranty. Separately downloaded models, Codex CLI and dependencies have their own terms.

## Mobile dashboard and task progress

Open the dashboard over HTTPS. In About, choose **Install and notifications** to install the app or subscribe on this device. Alerts cover all projects on the dashboard and contain the task ID, project and status. Send a test notification before relying on alerts. Devices share the dashboard credential, so disable notifications before giving up access to a shared device.

Task cards show the active stage, elapsed time, last activity and test counts. For Shelter of Hope, automatic checks can skip Chromium for documentation and unused media. Explicit verification still runs it.

### Optional Shelter of Hope integrations

Both features default to off. These files belong in the game workspace, outside Git.

- `enable-preview` enables isolated previews on Linux with systemd and an authorized build environment. The preview button requires an authenticated HTTPS proxy. A failed preview does not invalidate a reviewed commit.
- `auto-publish-shelter` must contain the HTTPS origin of a Vite site serving the local game checkout. Approval then fast-forwards a clean local main, checks the served game source and attempts to restore the previous checkout if verification fails and the tree is still clean. Approval remains recorded. This workflow does not push to a remote.
