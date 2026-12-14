param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
if (Get-Command gh.exe -ErrorAction SilentlyContinue) { gh.exe --version; return }
$executable = Join-Path $Destination 'gh.exe'
if (Test-Path $executable) { & $executable --version; return }
$arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') {'arm64'} elseif ([Environment]::Is64BitOperatingSystem) {'amd64'} else {'386'}
$release = Invoke-RestMethod -Uri 'https://api.github.com/repos/cli/cli/releases/latest' -Headers @{'User-Agent'='LantaiStudioSetup'}
$version = $release.tag_name -replace '^v',''
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Versi GitHub CLI tidak valid.' }
$archive = "gh_${version}_windows_${arch}.zip"
$download = "https://github.com/cli/cli/releases/download/v$version"
$scratch = Join-Path ([IO.Path]::GetTempPath()) ("lantai-gh-" + [Guid]::NewGuid().ToString('N'))
[void](New-Item $scratch -ItemType Directory)
try {
    $checksums = (Invoke-WebRequest -UseBasicParsing -Uri "$download/gh_${version}_checksums.txt").Content
    if ($checksums -is [byte[]]) { $checksums = [Text.Encoding]::UTF8.GetString($checksums) }
    $pattern = '(?im)^([0-9a-f]{64})\s+\*?' + [regex]::Escape($archive) + '\s*$'
    $match = [regex]::Match($checksums,$pattern)
    if (!$match.Success) { throw 'Checksum resmi GitHub CLI tidak ditemukan.' }
    $zip = Join-Path $scratch $archive
    Invoke-WebRequest -UseBasicParsing -Uri "$download/$archive" -OutFile $zip
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $match.Groups[1].Value) { throw 'Checksum paket GitHub CLI tidak cocok.' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $package = [IO.Compression.ZipFile]::OpenRead($zip)
    try {
        $entries = @($package.Entries | Where-Object { $_.FullName -match '(^|/)gh\.exe$' })
        if ($entries.Count -ne 1) { throw 'Arsip tidak memiliki satu executable gh.exe.' }
        [void](New-Item $Destination -ItemType Directory -Force)
        [IO.Compression.ZipFileExtensions]::ExtractToFile($entries[0],$executable,$false)
    } finally { $package.Dispose() }
    & $executable --version
} finally { Remove-Item -LiteralPath $scratch -Recurse -Force }