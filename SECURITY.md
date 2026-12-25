# Security

[Українська](SECURITY.uk.md)

Use a dedicated non-root Linux account and trusted projects. Do not grant agents unrestricted sudo. The AppArmor profile allows Codex to create user namespaces. Run `kosh doctor` to check isolation. A Git worktree shares its repository with other checkouts.

The private dashboard link grants access to all projects. For remote access, use an SSH tunnel. A custom HTTPS proxy requires authentication, a fixed local upstream Host header and a securely managed Bearer token. Store the allowed HTTPS origin in `ai-workspace/https-origin`, for example `https://example.org` without a trailing slash. This file alone does not grant access.

Keep workspaces, credentials, logs, sessions and private archives out of Git. Search filters cannot guarantee that all secrets are excluded. Review Git history before publication. Report security issues privately to the repository owner and omit real credentials and private code from issues.

All dashboard users can manage the shared Codex session for every project. Signing out affects other Codex processes under the same Linux account. Limit access to trusted administrators. Only the initiating tab receives the device code. KOSH does not log the code.
