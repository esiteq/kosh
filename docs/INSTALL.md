# Get KOSH running

[Українська](INSTALL.uk.md) · [About KOSH](../README.md) · [User guide](USAGE.md)

## 1. Windows 10/11 x64

**Windows x64.** [Download the ZIP](https://github.com/esiteq/kosh/archive/refs/heads/main.zip), extract it and open `install.cmd`. Choose your language and press Enter for native Windows (experimental). WSL2 and remote Linux over SSH are also available.

1. Open `install.cmd` from the extracted folder. Press Enter for English or type **2** for Ukrainian.
2. **Enter or 3** installs into `%LOCALAPPDATA%\KOSH`. You need PowerShell 5.1+, tar.exe and Git. If Git is missing, setup calls WinGet. KOSH uses its own Node.js and Codex. If Windows blocks scripts, check the ZIP source and file properties before extracting it.
3. Open the private link and keep the window open. Ctrl+C stops the dashboard. Next time open `connect.cmd` and press Enter after selecting the language. Open a new terminal to use `kosh`.

After signing in to Codex, run `kosh doctor`. Agents require a passing sandbox check. Windows CPU and memory figures cover the dashboard and host. Android, dedicated browser tests and htpasswd administration require Linux.

Other menu options

- **1 — Ubuntu via WSL2**. If prompted, restart, create your Ubuntu 24.04 user and run setup again.
- **2 — remote Linux**. Requires OpenSSH Client. Enter `user@host` and your port or press Enter for the default. Setup transfers files and opens the tunnel.

## 2. Linux x64 or ARM64

Use a regular account with sudo, Bash, wget, tar and util-linux. Setup detects APT, DNF or Pacman. Ubuntu x64 is the primary tested environment. Other glibc distributions and ARM64 need validation on the target hardware. Without user systemd run `kosh serve` in a new terminal.

Setup downloads Qwen with at least 2 GiB available RAM and 4 GiB free disk space. Otherwise keyword search remains available. Linux accepts `--model` or `--no-model` to override this choice.

**Already connected to Linux over SSH?** Run this as a regular user with sudo access

```bash
wget -qO- https://esiteq.github.io/kosh/install.sh | bash
```

This downloads `main` into `~/kosh-stack/kosh` and starts setup. Existing folders are preserved. Run this only if you trust the repository. For dashboard access, open another terminal on your PC and run `ssh -N -L 8787:127.0.0.1:8787 USER@HOST`. Continue at step 3.

If the files are already on your server, run `bash install.sh` in the folder containing it. For remote access, connect with the SSH forwarding option below.

Otherwise open a terminal in the folder containing the archive on your computer. Replace `USER@HOST` with your SSH username and server address.

```bash
scp kosh-0.1.0-auto.tar.gz USER@HOST:kosh.tar.gz
ssh -L 8787:127.0.0.1:8787 USER@HOST
```

On the server, run

```bash
mkdir -p ~/kosh-stack && cd ~/kosh-stack && test ! -e kosh && tar -xzf ~/kosh.tar.gz && cd kosh && bash install.sh
```

Keep SSH open. To reconnect, repeat just the `ssh -L …` command and run `kosh dashboard`.

## 3. Open the dashboard

Copy the entire terminal link into your browser. The part after `#` is a secret key. Keep the link private and port 8787 off the public internet. If your shell cannot find `kosh` yet, run `source ~/.local/share/kosh/path.sh`.

## 4. Sign in to Codex

- **Dashboard** — open **About → AI providers → Sign in with ChatGPT**. Enter the one-time code on the official OpenAI page within 15 minutes. Wait for the dashboard to show “Signed in”.
- **SSH** — run `/opt/kosh/bin/codex login --device-auth` as the service user and follow the prompts. Skip this if you already signed in during setup.

Use only a code you requested yourself on your own server. If you close the tab, cancel the pending attempt and start again. Pending sign-in blocks task launches. Running tasks block account changes. All projects and dashboard administrators share a Codex session. [Access and security](../SECURITY.md).

## 5. Check and run the first task

```bash
/opt/kosh/bin/codex login status
kosh doctor
kosh status
```

Confirm you are signed in and see `Sandbox OK`. If isolation checks fail, inspect permissions and AppArmor. Agents need Codex quota telemetry. You can create projects and use local search without signing in.

**The next command uses quota.** New tasks default to 90% of the five-hour quota and 90% of the weekly quota. Changes to settings apply only to future tasks. For a smaller budget, adjust the limits before creating a new project and run that project’s task instead of the demo.

```bash
kosh run
kosh report SOH-0001
```

Use `kosh watch` in another terminal. Inspect the log and changes in the dashboard before approving them. After a successful review KOSH creates a local commit on the task branch. Publishing and deployment remain separate actions.

Use `kosh --project=my-app status` with your actual project slug to select another project. The default comes from `../ai-workspace/default-project`. A sibling Shelter of Hope repository keeps the legacy game setup. Its Chromium suite and the Android SDK are separate. Android requires JDK 17, SDK 35, Gradle 8.9 and cached dependencies.

## Troubleshooting

- If WSL is missing, run `wsl --install -d Ubuntu-24.04` in an administrator PowerShell. If Ubuntu reports missing systemd, set `systemd=true` under `[boot]` in `/etc/wsl.conf`. Save your work in all distributions, run `wsl --shutdown` from Windows and retry.
- To save space, run `bash install.sh --no-model`. Keyword search still works. For setup without sudo on a prepared Linux system with Node.js 24.12+ in the 24.x series and npm, use `--local`. Start the dashboard manually with `kosh serve`.
- To update, wait for tasks to finish, back up your projects and `~/kosh-stack/ai-workspace`, run `systemctl --user stop orchestra-dashboard`, update the source and rerun `bash install.sh`. Read logs with `journalctl --user -u orchestra-dashboard -n 50`.
