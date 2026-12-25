# SPDX-License-Identifier: GPL-3.0-only
param([switch]$Connect,[switch]$NoModel)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$uk = (Read-Host 'Language [1] English (default) / [2] Українська') -eq '2'
function TextForKosh([string]$en, [string]$ua) {
    if ($uk) { return $ua }
    return $en
}
function RequireKoshTool([string]$program) {
    if (-not (Get-Command $program -CommandType Application -ErrorAction SilentlyContinue)) {
        throw (TextForKosh "Missing $program. Check Windows optional features." "Немає $program. Перевірте додаткові компоненти Windows.")
    }
}
function TestKoshResult([int]$status) {
    if ($status -ne 0) { throw (TextForKosh "Command failed ($status)." "Команда завершилася з помилкою ($status).") }
}
$mode = Read-Host (TextForKosh '[1] WSL2  [2] Linux server (SSH)  [3] Windows native (default)' '[1] WSL2  [2] Сервер Linux (SSH)  [3] Windows без WSL (типово)')
if (!$mode -or $mode -eq '3') { . "$PSScriptRoot/native.ps1"; return }
if ($mode -notin '1','2') { throw (TextForKosh 'Choose 1, 2 or 3.' 'Виберіть 1, 2 або 3.') }
$local = $mode -eq '1'
$distro = 'Ubuntu-24.04'
if ($local) {
    RequireKoshTool wsl.exe
    $distros = ((& wsl.exe --list --quiet) -join "`n").Replace([string][char]0,'')
    if ($distros -notmatch '(?m)^Ubuntu-24\.04\s*$') {
        if ($Connect) { throw 'Run install.cmd first.' }
        Write-Host (TextForKosh 'Installing Ubuntu. If prompted, restart Windows, create a Linux user and run install.cmd again.' 'Встановлюємо Ubuntu. За потреби перезавантажте Windows, створіть користувача Linux і знову відкрийте install.cmd.')
        & wsl.exe --install -d $distro --no-launch
        TestKoshResult $LASTEXITCODE
    }
    & wsl.exe -d $distro -- bash -c 'test $(id -u) -ne 0'
    if ($LASTEXITCODE -ne 0) { throw (TextForKosh 'Open Ubuntu 24.04, finish user setup, then retry.' 'Відкрийте Ubuntu 24.04, завершіть створення користувача й повторіть спробу.') }
} else {
    RequireKoshTool ssh.exe
    $target = Read-Host (TextForKosh 'SSH address (user@host or SSH alias)' 'SSH-адреса (user@host або псевдонім SSH)')
    if ($target -notmatch '^([a-zA-Z0-9_][a-zA-Z0-9_.-]*@)?[a-zA-Z0-9][a-zA-Z0-9.-]*$') { throw 'Invalid SSH address' }
    $port = Read-Host (TextForKosh 'SSH port (Enter for SSH default)' 'Порт SSH (Enter для стандартного)')
    $sshPort = @()
    $scpPort = @()
    if ($port) {
        if ($port -notmatch '^[0-9]{1,5}$' -or [int]$port -lt 1 -or [int]$port -gt 65535) { throw 'Invalid SSH port' }
        $sshPort = @('-p',$port)
        $scpPort = @('-P',$port)
    }
}
$lang = if ($uk) { 'uk' } else { 'en' }
$hold = if ($uk) {'Залиште вікно відкритим. Enter завершує підключення.'} else {'Keep this window open. Press Enter to disconnect.'}
$session = 'set -e; cd ~/kosh-stack/kosh; . ~/.local/share/kosh/path.sh; if test "${KOSH_MANUAL:-0}" = 1; then exec kosh serve; fi; systemctl --user start orchestra-dashboard; kosh dashboard; echo ' + "'$hold'" + '; read answer'
$tempDir = Join-Path ([IO.Path]::GetTempPath()) ('kosh-'+[guid]::NewGuid().ToString('N'))
try {
    if (-not $Connect) {
        RequireKoshTool tar.exe
        $bundle = 'kosh-'+[guid]::NewGuid().ToString('N')+'.tar.gz'
        $null = New-Item -ItemType Directory -Path $tempDir
        $archive = Join-Path $tempDir $bundle
        Push-Location -LiteralPath $root
        try {
            $files = Get-Content -LiteralPath 'deploy/windows-files.txt'
            foreach ($file in $files) {
                if ($file -notmatch '^[a-zA-Z0-9_.][a-zA-Z0-9_./-]*$' -or $file.Contains('..') -or -not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Invalid package file: $file" }
            }
            & tar.exe -czf $archive @files
            TestKoshResult $LASTEXITCODE
        } finally { Pop-Location }
        $digest = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
        $source = "./$bundle"
        if (-not $local) {
            RequireKoshTool scp.exe
            & scp.exe @scpPort $archive ("${target}:$bundle")
            TestKoshResult $LASTEXITCODE
            $source = "~/$bundle"
        }
        $setup = "set -e; umask 077; test " + '$(sha256sum ' + $source + " | cut -c1-64) = $digest; "
        $setup += "mkdir -p ~/kosh-stack; "
        $setup += "if test -e ~/kosh-stack/kosh; then grep -qx $digest ~/kosh-stack/kosh/.kosh-package || { echo 'Existing KOSH folder. Use connect.cmd or a fresh installation directory.'; exit 1; }; "
        $setup += "else mkdir ~/kosh-stack/kosh; tar -xzf $source -C ~/kosh-stack/kosh; echo $digest > ~/kosh-stack/kosh/.kosh-package; fi; "
        if (-not $local) { $setup += "unlink $source; " }
        $setup += "cd ~/kosh-stack/kosh; bash install.sh --lang=$lang --auth=later; "
        $setup += '. ~/.local/share/kosh/path.sh; if test "${KOSH_MANUAL:-0}" = 1; then exec kosh serve; fi; '
        $session = $setup + "echo '$hold'; read answer || :"
    }
    if ($local) {
        if ($Connect) { & wsl.exe -d $distro -- bash -c $session }
        else { & wsl.exe -d $distro --cd $tempDir -- bash -c $session }
    } else {
        & ssh.exe @sshPort -t -o ExitOnForwardFailure=yes -L 127.0.0.1:8787:127.0.0.1:8787 $target $session
    }
    TestKoshResult $LASTEXITCODE
} finally {
    if ($archive -and (Test-Path -LiteralPath $archive)) { Remove-Item -LiteralPath $archive }
    if (Test-Path -LiteralPath $tempDir) { [IO.Directory]::Delete($tempDir) }
}
