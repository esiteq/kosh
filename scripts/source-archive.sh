#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-3.0-only
set -euo pipefail
cd "$(dirname "$0")/.."
dest=${1:?Usage: bash scripts/source-archive.sh /path/to/kosh.tar.gz}
[[ ! -e $dest && ! -L $dest ]] || { echo 'Output already exists' >&2; exit 1; }
files=(.gitattributes .gitignore install.cmd connect.cmd scripts/windows.ps1 scripts/native.ps1 deploy/windows-files.txt AGENTS.md CHANGELOG.md CONTRIBUTING.md CONTRIBUTING.uk.md SECURITY.uk.md LICENSE MEMORY.md README.md README.uk.md CHANGELOG.en.md SECURITY.md
       install.sh orchestra-dashboard.service package.json package-lock.json tsconfig.json
       agents/*.md assets/*.png deploy/*.apparmor docs/*.md scripts/*.{ts,mjs,sh}
       src/*.ts src/locales/*.json tests/*.ts web/*.{js,html,css,png,webmanifest})
for file in "${files[@]}"; do
  [[ -f $file && ! -L $file ]] || { echo "Invalid source: $file" >&2; exit 1; }
done
tar --owner=0 --group=0 --numeric-owner --transform='s,^,kosh/,' -czf "$dest" -- "${files[@]}"
sha256sum "$dest"
