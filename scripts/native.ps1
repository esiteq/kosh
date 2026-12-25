# SPDX-License-Identifier: GPL-3.0-only
# Invoked from windows.ps1, with its language selection and error handling.
$base = Join-Path $env:LOCALAPPDATA 'KOSH'
$app = Join-Path $base 'kosh'
$tools = Join-Path $base 'tools'
$ws = Join-Path $base 'ai-workspace'
$node = Join-Path $tools 'node\node.exe'
$codex = Join-Path $tools 'codex\bin\codex.exe'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
function GetKoshFile($url,$path,$expected,$algo='SHA256') {
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $path
    if ((Get-FileHash -LiteralPath $path -Algorithm $algo).Hash -ne $expected) { throw "Checksum mismatch: $url" }
}
function InvokeKoshCli {
    & $node src/index.ts @args
    TestKoshResult $LASTEXITCODE
}
if ($env:OS -ne 'Windows_NT' -or ($env:PROCESSOR_ARCHITECTURE -ne 'AMD64' -and $env:PROCESSOR_ARCHITEW6432 -ne 'AMD64')) { throw 'Windows x64 required' }
if (-not $Connect) {
    if ((Test-Path $app) -and !(Test-Path "$app\.kosh-native")) { throw "Existing folder: $app" }
    RequireKoshTool tar.exe
    if (!(Get-Command git.exe -ErrorAction SilentlyContinue)) {
        RequireKoshTool winget.exe
        & winget.exe install --id Git.Git -e --source winget
        TestKoshResult $LASTEXITCODE
        $env:Path += ';' + [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
        RequireKoshTool git.exe
    }
    $stage = Join-Path $base ('setup-' + [guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory -Force -Path $stage,$tools,$ws
    try {
        if (!(Test-Path $node)) {
            Write-Host 'Node.js 24'
            GetKoshFile 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip' "$stage\node.zip" '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
            & tar.exe -xf "$stage\node.zip" -C $stage
            TestKoshResult $LASTEXITCODE
            Move-Item "$stage\node-v24.24.0-win-x64" "$tools\node"
        }
        if (!(Test-Path $codex)) {
            Write-Host 'Codex CLI'
            $hash = [BitConverter]::ToString([Convert]::FromBase64String('/U9I4O4fMDw6NHxvFhgtWnE0LVnQHIOz/dE8ktVFCH/K6dE/3AeDTa2/02KJ9/Itle7zxIyTjYepypJJmLnzAg==')).Replace('-','')
            GetKoshFile 'https://registry.npmjs.org/@openai/codex/-/codex-0.178.0-win32-x64.tgz' "$stage\cli.tgz" $hash SHA512
            & tar.exe -xzf "$stage\cli.tgz" -C $stage
            TestKoshResult $LASTEXITCODE
            Move-Item "$stage\package\vendor\x86_64-pc-windows-msvc" "$tools\codex"
        }
        if (!(Test-Path $app)) {
            $source = Join-Path $stage 'source'
            foreach ($file in Get-Content -LiteralPath "$root\deploy\windows-files.txt") {
                if ($file -notmatch '^[a-zA-Z0-9_.][a-zA-Z0-9_./-]*$' -or $file.Contains('..')) { throw 'Invalid package' }
                $to = Join-Path $source $file
                $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $to)
                Copy-Item -LiteralPath (Join-Path $root $file) -Destination $to
            }
            Set-Content "$source\.kosh-native" 'KOSH'
            Move-Item $source $app
        }
        $model = "$ws\models\qwen3-embedding-0.6b-q8.gguf"
        $sha = '06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439'
        $ram = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory * 1KB
        $free = (Get-Item $base).PSDrive.Free
        if (Test-Path $model) {
            if ((Get-FileHash $model).Hash -ne $sha) { throw 'Invalid Qwen file' }
        } elseif ($ram -ge 2GB -and $free -ge 4GB -and !$NoModel) {
            Write-Host 'Qwen3 Embedding (610 MiB)'
            $null = New-Item -ItemType Directory -Force -Path "$ws\models"
            GetKoshFile 'https://huggingface.co/Qwen/Qwen3-Embedding-0.6B-GGUF/resolve/370f27d7550e0def9b39c1f16d3fbaa13aa67728/Qwen3-Embedding-0.6B-Q8_0.gguf' "$stage\model" $sha
            Move-Item "$stage\model" $model
        } else { Write-Host (TextForKosh 'Keyword search' 'Пошук за словами') }
    } finally { Remove-Item -LiteralPath $stage -Recurse -Force }
}
if (!(Test-Path "$app\.kosh-native")) { throw 'Run install.cmd first.' }
$env:Path = "$tools\node;$tools\codex\bin;$env:Path"
Push-Location -LiteralPath $app
try {
    if (!$Connect) {
        foreach ($task in @('ci','typecheck','build')) {
            if ($task -eq 'ci') { & $node "$tools\node\node_modules\npm\bin\npm-cli.js" ci --include=dev --include=optional --no-audit --no-fund }
            else { & $node "$tools\node\node_modules\npm\bin\npm-cli.js" run $task }
            TestKoshResult $LASTEXITCODE
        }
        InvokeKoshCli language $(if ($uk) {'uk'} else {'en'})
        if (!(Test-Path "$ws\default-project")) {
            if (!(Test-Path "$ws\projects\kosh-demo\project.json")) {
                InvokeKoshCli create 'KOSH Demo' (TextForKosh 'Add a greeting function and a test for it.' 'Додай функцію привітання та тест для неї.') --slug kosh-demo --template node
            }
            [IO.File]::WriteAllText((Join-Path $ws 'default-project'),'kosh-demo')
        }
        InvokeKoshCli status
        InvokeKoshCli index
        $bin = Join-Path $base 'bin'
        $null = New-Item -ItemType Directory -Force -Path $bin
        foreach ($name in 'kosh','orch','orchestra') {
            Set-Content "$bin\$name.cmd" -Encoding ASCII -Value @('@echo off','setlocal','set "PATH=%~dp0..\tools\node;%PATH%"','"%~dp0..\tools\node\node.exe" "%~dp0..\kosh\src\index.ts" %*')
        }
        $path = [Environment]::GetEnvironmentVariable('Path','User')
        if (($path -split ';') -notcontains $bin) { [Environment]::SetEnvironmentVariable('Path',("$path;$bin").Trim(';'),'User') }
    }
    Write-Host (TextForKosh 'Keep this window open. Ctrl+C stops KOSH.' 'Залиште вікно відкритим. Ctrl+C зупиняє KOSH.')
    InvokeKoshCli serve
} finally { Pop-Location }
