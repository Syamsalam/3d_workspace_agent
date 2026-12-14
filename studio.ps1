param([ValidateSet('install','sync','dev','start','test','typecheck','build','test:ui','browser','github','doctor','qa','reach')][string]$Task = 'dev', [string]$Filter = '')
$ErrorActionPreference = 'Stop'
$sourceRoot = $PSScriptRoot
$tools = Join-Path $env:LOCALAPPDATA 'OfficeAgent\bin'
if ($Task -eq 'github') { & (Join-Path $sourceRoot 'tools\setup-gh.ps1') -Destination $tools; exit $LASTEXITCODE }
if ($Task -eq 'reach') {
    $reachSource = Join-Path (Split-Path $sourceRoot -Parent) 'Agent-Reach'
    if (!(Test-Path -LiteralPath (Join-Path $reachSource 'agent_reach\runtime\public_web.py'))) { throw "Checkout Agent-Reach tidak ditemukan: $reachSource" }
    $reachRoot = Join-Path $env:LOCALAPPDATA 'OfficeAgent\agent-reach'
    $reachPython = Join-Path $reachRoot 'Scripts\python.exe'
    if (!(Test-Path -LiteralPath $reachPython)) {
        if (Test-Path -LiteralPath $reachRoot) { throw "Runtime tidak lengkap: $reachRoot. Tidak menimpa direktori tersebut." }
        python.exe -I -m venv $reachRoot
        if ($LASTEXITCODE -ne 0) { throw 'Gagal membuat virtual environment lokal Agent-Reach.' }
    }
    & $reachPython -I -m pip --disable-pip-version-check install --no-input $reachSource
    if ($LASTEXITCODE -ne 0) { throw 'Pemasangan Agent-Reach di runtime lokal gagal.' }
    $catalog = & (Join-Path $reachRoot 'Scripts\agent-reach.exe') channels
    if ($LASTEXITCODE -ne 0) { throw 'CLI tidak mengembalikan katalog kanal yang valid.' }
    $capabilities = $catalog | ConvertFrom-Json
    $webSearch = @($capabilities.channels | Where-Object name -eq 'web' | ForEach-Object { $_.actions } | Where-Object { $_.name -eq 'search' -and $_.backends -contains 'exa' })
    if (!$capabilities.ok -or !$webSearch.Count) { throw 'Kanal web search publik yang diperlukan Ari tidak tersedia.' }
    Write-Host "Agent-Reach siap untuk riset publik Ari: $reachRoot"
    exit 0
}
$hash = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($sourceRoot.ToLowerInvariant()))).Replace('-','').Substring(0,12)
$runtimeRoot = Join-Path $env:LOCALAPPDATA "OfficeAgent\runtime-$hash"
[void](New-Item $runtimeRoot -ItemType Directory -Force)
foreach ($directory in @('server','shared','web','tests','tools')) {
    $from = Join-Path $sourceRoot $directory
    if (Test-Path $from) {
        robocopy $from (Join-Path $runtimeRoot $directory) /E /IS /IT /R:1 /W:0 /NFL /NDL /NJH /NJS /NP /XD node_modules dist | Out-Null
        if ($LASTEXITCODE -ge 8) { throw "Gagal menyalin $directory." }
    }
}
foreach ($name in @('package.json','package-lock.json','tsconfig.json','vite.config.ts','playwright.config.ts')) {
    $from = Join-Path $sourceRoot $name
    if (Test-Path $from) { Copy-Item -LiteralPath $from -Destination $runtimeRoot -Force }
}
Write-Host "Runtime lokal: $runtimeRoot"
Push-Location $runtimeRoot
$previousPath = $env:PATH
try {
    $portable = Join-Path $env:LOCALAPPDATA 'OfficeAgent\node24'
    if (!(Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue) -and (Test-Path -LiteralPath (Join-Path $portable 'node.exe'))) { $env:PATH = "$portable;$env:PATH" }
    node (Join-Path $sourceRoot 'tools\configure-types.mjs') $runtimeRoot
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    node (Join-Path $sourceRoot 'tools\configure-types.mjs') $sourceRoot $runtimeRoot
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    if ($Task -eq 'sync') { exit 0 }
    if (Test-Path (Join-Path $tools 'gh.exe')) { $env:PATH = "$tools;$env:PATH" }
    if ($Task -eq 'install' -or !(Test-Path 'node_modules/.package-lock.json')) {
        if (Test-Path 'package-lock.json') { npm.cmd ci --no-audit --no-fund --loglevel=error }
        else { npm.cmd install --no-audit --no-fund --loglevel=error }
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
        Copy-Item 'package-lock.json' -Destination (Join-Path $sourceRoot 'package-lock.json') -Force
    }
    if ($Task -eq 'install') { npm.cmd ls --depth=0; exit $LASTEXITCODE }
    if ($Task -eq 'browser') { npx.cmd playwright install chromium; exit $LASTEXITCODE }
    if ($Task -eq 'doctor') { node server/doctor.ts; exit $LASTEXITCODE }
    if ($Task -eq 'qa') { node --test --test-concurrency=1 tests/project.test.ts; exit $LASTEXITCODE }
    if ($Task -eq 'test' -and $Filter) { node --test $Filter; exit $LASTEXITCODE }
    npm.cmd run $Task
    exit $LASTEXITCODE
} finally { $env:PATH = $previousPath; Pop-Location }