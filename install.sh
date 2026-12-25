#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
set -euo pipefail
umask 077
# When streamed over SSH, fetch a complete checkout before running setup.
if [[ -z ${BASH_SOURCE[0]:-} || ! -f $(dirname -- "${BASH_SOURCE[0]:-install.sh}")/src/index.ts ]]; then
  (
    if (( EUID == 0 )); then echo 'Run as a regular user with sudo access.' >&2; exit 1; fi
    base="$HOME/kosh-stack"
    dest="$base/kosh"
    mkdir -p "$base"
    if [[ -e $dest || -L $dest ]]; then
      echo "Already exists: $dest. Inspect it before retrying. To resume a trusted installation, run: cd ~/kosh-stack/kosh && bash install.sh" >&2
      exit 1
    fi
    stage=$(mktemp -d "$base/.download.XXXXXXXX")
    trap 'find "$stage" -depth -delete' EXIT
    echo 'Downloading KOSH from GitHub…'
    wget --https-only -qO "$stage/source.tar.gz" https://codeload.github.com/esiteq/kosh/tar.gz/refs/heads/main || {
      echo 'Cannot download esiteq/kosh main from GitHub.' >&2; exit 1;
    }
    mkdir "$stage/source"
    tar -xzf "$stage/source.tar.gz" --strip-components=1 --no-same-owner -C "$stage/source"
    for file in install.sh src/index.ts package-lock.json package.json; do
      [[ -s $stage/source/$file ]] || { echo "Incomplete archive: $file" >&2; exit 1; }
    done
    mv -Tn "$stage/source" "$dest"
    [[ ! -e $stage/source ]] || exit 1
    cd "$dest"
    if [[ -t 1 ]] && ( : </dev/tty ) 2>/dev/null; then
      bash ./install.sh "$@" </dev/tty
    else
      bash ./install.sh "$@" </dev/null
    fi
  )
  exit 0
fi
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
root=$(pwd -P)
ws=$(dirname "$root")/ai-workspace
bin=${KOSH_BIN_DIR:-"$HOME/.local/bin"}
system=false
service=false
model=auto
mode=auto
auth=later
lang=en
if [[ -f $ws/language ]] && [[ $(< "$ws/language") == uk ]]; then lang=uk; fi
say() { if [[ $lang == uk ]]; then echo "$2"; else echo "$1"; fi; }
die() { echo "KOSH: $(say "$1" "$2")" >&2; exit 1; }
for option in "$@"; do
  case "$option" in
    --lang=en|--lang=uk) lang=${option#*=} ;;
    --auth=ask|--auth=login|--auth=later) auth=${option#*=} ;;
    --system) system=true; mode=manual ;;
    --local) mode=manual ;;
    --service) service=true; mode=manual ;;
    --model) model=true ;;
    --no-model) model=false ;;
    --help) echo 'bash install.sh [--local | --system] [--service] [--model | --no-model] [--lang=en|uk] [--auth=ask|login|later]'; exit 0 ;;
    *) die "Unknown option: $option" "Невідома опція: $option" ;;
  esac
done
if [[ $mode == auto ]]; then system=true; service=true; fi
(( EUID != 0 )) || die 'Run as a regular user, without sudo.' "Запустіть під звичайним користувачем без sudo."
[[ $(uname -s) == Linux ]] || die 'Use install.cmd on Windows.' 'Для Windows використайте install.cmd.'
case $(uname -m) in
  x86_64)
    arch=x64; vendor_arch=x86_64
    node_hash=e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17
    cli_hash=B/+rnXGqC65TJO29PE38R2W/q+fdUe3l/+EMtStML5l2+0RHWO++8U2nOYMz26CYIeXO4b/m6eQluGbi9Upb+g== ;;
  aarch64|arm64)
    arch=arm64; vendor_arch=aarch64
    node_hash=1d72b6c0f94bed300f455af7a57c373b1b899cf6768c51176b336a200db5de31
    cli_hash=gWK0bE5DGVbjihSwp/gC60ihEdEx+Sdyth1mR8xojzFkLIjG24qP+5wKHPCm18/yYvudQKiey0z9KxC+ZsY5kQ== ;;
  *) die 'Requires x64 or ARM64' 'Потрібно x64 або ARM64' ;;
esac
if [[ -r /etc/os-release ]]; then . /etc/os-release; fi
ram=$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)
space=$(df -Pk "$root" | awk 'END {print int($4/1024)}')
echo "${PRETTY_NAME:-Linux} ($arch) · RAM ${ram:-0} MiB · disk $space MiB"
if [[ $model == auto ]]; then
  model=true
  if (( ram < 2048 || space < 4096 )); then
    model=false
    say 'Using keyword search to save resources. Use --model to force Qwen.' 'Для економії ресурсів працюватиме пошук за словами. Для Qwen додайте --model.'
  fi
fi
if [[ $mode == auto ]] && ! systemctl --user show-environment >/dev/null 2>&1; then
  service=false
  say 'No user systemd session. Start manually with kosh serve.' 'Немає сеансу systemd. Запуск вручну через kosh serve.'
fi
[[ $bin == /* && $root != "$ws" && ! -L "$ws" ]] || die 'Invalid installation directory' "Некоректний каталог інсталяції"
say '[1/5] Checking the server' '[1/5] Перевіряємо сервер'
mkdir -p "$bin" "$ws"
command -v flock >/dev/null || die 'Install util-linux for flock.' 'Встановіть util-linux для flock.'
exec 9>>"$ws/runner.lock"
flock -n 9 || die 'KOSH busy' "KOSH зайнятий"
for name in kosh orchestra orch; do
  if [[ -e $bin/$name || -L $bin/$name ]]; then
    [[ $(readlink -f "$bin/$name") == "$root/src/index.ts" ]] || die "Existing command: $bin/$name" "Команда вже існує: $bin/$name"
  fi
done
unit="$HOME/.config/systemd/user/orchestra-dashboard.service"
if "$service"; then
  [[ $root =~ ^/[a-zA-Z0-9_./-]+$ ]] || die 'Use a path without spaces.' 'Виберіть шлях без пробілів.'
  systemctl --user show-environment >/dev/null 2>&1 || die 'Start a systemd user session or use --system without --service.' 'Увійдіть у сеанс systemd або виконайте інсталяцію з --system без --service.'
  if [[ -e $unit || -L $unit ]]; then
    [[ -f $unit && ! -L $unit ]] && grep -Fxq "WorkingDirectory=$root" "$unit" || die 'Another dashboard service exists.' 'Уже є інша служба панелі.'
    if systemctl --user is-active --quiet orchestra-dashboard.service; then
      say 'KOSH is already running. Use kosh dashboard.' 'KOSH уже працює. Виконайте kosh dashboard.'
      if [[ -t 1 ]]; then source "$HOME/.local/share/kosh/path.sh"; node src/index.ts dashboard; fi
      exit 0
    fi
  fi
fi
tmp=$(mktemp -d)
part=''
cleanup() {
  if [[ -n $part ]]; then unlink "$part"; fi
  find "$tmp" -depth -delete
}
trap cleanup EXIT
fetch() { curl --fail --location --proto '=https' --proto-redir '=https' --retry 3 --connect-timeout 20 --output "$2" "$1"; }
verify() { printf '%s  %s\n' "$1" "$2" | sha256sum --check --status; }
node_ok() { node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a===24&&b>=12?0:1)' 2>/dev/null && command -v npm >/dev/null; }
if "$system"; then
  common=(ca-certificates openssl git util-linux python3 cmake)
  if command -v apt-get >/dev/null; then
    sudo apt-get update
    packages=("${common[@]}" curl xz-utils build-essential libgomp1 apache2-utils)
    if [[ -d /sys/module/apparmor ]]; then packages+=(apparmor); fi
    sudo env DEBIAN_FRONTEND=noninteractive apt-get install -y "${packages[@]}"
  elif command -v dnf >/dev/null; then
    packages=("${common[@]}" xz gcc-c++ make libgomp httpd-tools)
    if ! command -v curl >/dev/null; then packages+=(curl); fi
    sudo dnf install -y "${packages[@]}"
  elif command -v pacman >/dev/null; then
    sudo pacman -S --needed --noconfirm ca-certificates openssl git util-linux python cmake curl xz base-devel gcc-libs apache
  else
    die 'Use apt, dnf, pacman or prepare dependencies and pass --local.' 'Потрібні apt, dnf, pacman або підготовлені залежності й --local.'
  fi
fi
for tool in curl git flock sha256sum tar openssl; do command -v "$tool" >/dev/null || die "Missing $tool. Use --system." "Немає $tool. Запустіть із --system."; done
node_home="$HOME/.local/share/kosh/node-v24.24.0"
if ! node_ok; then
  if [[ ! -x $node_home/bin/node ]]; then
    "$system" || die 'Install Node.js 24.12+ (24.x) and npm, or use --system.' "Встановіть Node.js 24.12+ серії 24 та npm або запустіть із --system."
    fetch https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-$arch.tar.xz "$tmp/node.tar.xz"
    verify "$node_hash" "$tmp/node.tar.xz" || die 'Invalid Node archive' "Некоректний архів Node"
    mkdir -p "$(dirname "$node_home")"
    mkdir "$node_home"
    tar -xf "$tmp/node.tar.xz" --strip-components=1 -C "$node_home"
  fi
  export PATH="$node_home/bin:$PATH"
fi
node_ok || die 'Node.js 24.x with npm required' "Потрібні Node.js 24.x та npm"
if "$system" && [[ ! -x /opt/kosh/bin/codex ]]; then
  [[ ! -e /opt/kosh && ! -L /opt/kosh ]] || die 'Inspect existing /opt/kosh before setup' "Перевірте наявний каталог /opt/kosh"
  fetch https://registry.npmjs.org/@openai/codex/-/codex-0.178.0-linux-$arch.tgz "$tmp/cli.tgz"
  [[ $(openssl dgst -sha512 -binary "$tmp/cli.tgz" | openssl base64 -A) == "$cli_hash" ]] || die 'Invalid CLI archive' "Некоректний архів CLI"
  tar -xzf "$tmp/cli.tgz" -C "$tmp"
  vendor="$tmp/package/vendor/$vendor_arch-unknown-linux-musl"
  sudo install -d -o root -g "$(id -gn)" -m 0750 /opt/kosh{,/bin,/codex-resources,/codex-path}
  for tool in bin/codex bin/codex-code-mode-host codex-resources/bwrap codex-path/rg; do
    sudo install -m 0750 -o root -g "$(id -gn)" "$vendor/$tool" "/opt/kosh/$tool"
  done
fi
if "$system" && [[ -f /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]] && [[ $(< /proc/sys/kernel/apparmor_restrict_unprivileged_userns) == 1 ]]; then
  [[ $(stat -c %u /opt/kosh/bin/codex) == 0 ]] || die 'Codex must be root owned' "Власником Codex має бути root"
  if [[ ! -e /etc/apparmor.d/kosh-codex ]]; then
    sudo install -m 0644 deploy/kosh-codex.apparmor /etc/apparmor.d/kosh-codex
    sudo apparmor_parser -r /etc/apparmor.d/kosh-codex
  fi
fi
say '[2/5] Installing KOSH and checking the build' '[2/5] Встановлюємо KOSH і перевіряємо збірку'
chmod u+x src/index.ts
npm ci --include=dev --include=optional --no-audit --no-fund
npm run typecheck
npm run build
say '[3/5] Preparing local search and the demo' '[3/5] Готуємо локальний пошук і демопроєкт'
if "$model"; then
  mkdir -p "$ws/models"
  target="$ws/models/qwen3-embedding-0.6b-q8.gguf"
  hash=06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439
  if [[ ! -f $target ]]; then
    part=$(mktemp "$ws/models/.qwen.XXXXXXXX")
    if [[ -n ${KOSH_MODEL_FILE:-} ]]; then
      cp "$KOSH_MODEL_FILE" "$part"
    else
      fetch https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/370f27d7550e0def9b39c1f16d3fbaa13aa67728/Qwen3-Embedding-0.6B-Q8_0.gguf "$part"
    fi
    verify "$hash" "$part" || die 'Invalid model SHA-256' "Некоректна SHA-256 моделі"
    mv "$part" "$target"
    part=''
  else
    verify "$hash" "$target" || die 'Existing model SHA-256 mismatch' "SHA-256 наявної моделі не збігається"
  fi
fi
node src/index.ts language "$lang" >/dev/null
if [[ ! -e $ws/default-project && ! -d $root/../shelter-of-hope/.git ]]; then
  if [[ ! -e $ws/projects/kosh-demo/project.json ]]; then
    node src/index.ts create 'KOSH Demo' "$(node --input-type=module -e "import {tr} from './src/i18n.ts'; console.log(tr('demo'))")" --slug kosh-demo --template node
  fi
  echo kosh-demo > "$ws/default-project"
fi
node src/index.ts status
if "$model" && [[ -f $ws/default-project && $(< "$ws/default-project") == kosh-demo && ! -f $ws/library-settings.json ]]; then
  node src/index.ts index > "$tmp/index.json"
  node -e 'const r=require(process.argv[1]); console.log("Local search:",r.mode); if(r.mode!=="qwen3+fts5")process.exit(1)' "$tmp/index.json" || die 'Check native llama.cpp support on this CPU' "Перевірте підтримку llama.cpp на цьому процесорі"
fi
for name in orchestra orch kosh; do
  [[ -L $bin/$name ]] || ln -s "$root/src/index.ts" "$bin/$name"
done
say '[4/5] Checking Codex' '[4/5] Перевіряємо Codex'
if [[ -x /opt/kosh/bin/codex ]]; then
  cli=/opt/kosh/bin/codex
  if ! "$cli" login status >/dev/null 2>&1; then
    if [[ $auth == ask && -t 0 && -t 1 ]]; then
      say 'Codex authentication: [1] Sign in with ChatGPT  [2] Configure later (default)' 'Авторизація Codex: [1] Увійти через ChatGPT  [2] Налаштувати пізніше (типово)'
      read -r -p '> ' choice || choice=2
      if [[ $choice == 1 ]]; then auth=login; fi
    fi
    if [[ $auth == login ]]; then
      "$cli" login --device-auth || say 'Sign-in did not finish.' 'Вхід не завершено.'
    fi
  fi
  if "$cli" login status >/dev/null 2>&1; then
    node src/index.ts doctor
  else
    say 'Setup continues. Sign in under About → AI providers, then run kosh doctor.' 'Продовжуємо встановлення. Увійдіть у розділі «Про програму → Провайдери ШІ» й виконайте kosh doctor.'
  fi
elif "$system"; then
  die 'Missing /opt/kosh/bin/codex' "Немає /opt/kosh/bin/codex"
else
  say 'Local mode only. Run with --system for Codex.' 'Локальний режим. Для Codex запустіть із --system.'
fi
say '[5/5] Setting up dashboard access' '[5/5] Налаштовуємо доступ до панелі'
if "$system"; then
  nodebin=$(dirname "$(command -v node)")
  [[ $bin =~ ^/[a-zA-Z0-9_./-]+$ && $nodebin =~ ^/[a-zA-Z0-9_./-]+$ ]] || die 'Use simple paths for PATH.' 'Використовуйте прості шляхи для PATH.'
  mkdir -p "$HOME/.local/share/kosh"
  printf 'export PATH="%s:%s:$PATH"\n' "$bin" "$nodebin" > "$HOME/.local/share/kosh/path.sh"
  if ! "$service"; then echo 'export KOSH_MANUAL=1' >> "$HOME/.local/share/kosh/path.sh"; fi
  profile="$HOME/.profile"
  for file in "$HOME/.bash_profile" "$HOME/.bash_login"; do
    if [[ -f $file ]]; then profile=$file; break; fi
  done
  line='[ ! -f "$HOME/.local/share/kosh/path.sh" ] || . "$HOME/.local/share/kosh/path.sh"'
  if ! grep -Fqx "$line" "$profile" 2>/dev/null; then printf '\n# KOSH\n%s\n' "$line" >> "$profile"; fi
fi
if "$service"; then
  mkdir -p "$(dirname "$unit")"
  node --input-type=module - "$tmp/service" <<'JS'
import fs from 'node:fs'
import path from 'node:path'
const root=process.cwd(), node=process.execPath
if(![root,node].every(p=>/^\/[a-zA-Z0-9_./-]+$/.test(p)))throw Error('Use simple paths for systemd')
const service=fs.readFileSync('orchestra-dashboard.service','utf8')
  .replace(/^WorkingDirectory=.*$/m,'WorkingDirectory='+root)
  .replace(/^Environment=PATH=.*$/m,'Environment=PATH='+path.dirname(node)+':/usr/local/bin:/usr/bin:/bin')
  .replace(/^ExecStart=.*$/m,'ExecStart='+node+' src/index.ts serve')
fs.writeFileSync(process.argv[2],service,{flag:'wx'})
JS
  if [[ -e $unit ]]; then
    cmp -s "$tmp/service" "$unit" || die 'Existing service settings differ. Check the service file.' 'Налаштування служби відрізняються. Перевірте файл служби.'
  else
    install -m 0600 "$tmp/service" "$unit"
  fi
  systemctl --user daemon-reload
  systemctl --user enable --now orchestra-dashboard.service
  systemctl --user is-active --quiet orchestra-dashboard.service
fi
if "$service"; then
  for ((i=0;i<30;i++)); do
    if curl --silent --fail --noproxy '*' --max-time 2 http://127.0.0.1:8787/ >/dev/null && systemctl --user is-active --quiet orchestra-dashboard.service; then break; fi
    sleep 1
  done
  (( i < 30 )) || die 'Dashboard unavailable. Run journalctl --user -u orchestra-dashboard -n 40' 'Панель недоступна. Виконайте journalctl --user -u orchestra-dashboard -n 40'
fi
printf 'export PATH=%q:%q:$PATH\n' "$bin" "$(dirname "$(command -v node)")"
if "$service"; then say 'KOSH ready. Use kosh dashboard.' 'KOSH готовий. Виконайте kosh dashboard.'
else say 'KOSH ready. Use kosh serve and kosh dashboard.' 'KOSH готовий. Виконайте kosh serve і kosh dashboard.'; fi
if "$service" && [[ -t 1 ]]; then node src/index.ts dashboard; fi
