@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$m='@PS_'+'SCRIPT_START@'; $c=(Get-Content -Raw '%~f0') -split $m,2; Invoke-Expression $c[1]"
exit /b %ERRORLEVEL%
@PS_SCRIPT_START@
$ErrorActionPreference = 'Stop'
$root = Get-Location
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)

$pkgPath = Join-Path $root 'package.json'
$tauriConfPath = Join-Path $root 'src-tauri\tauri.conf.json'
$cargoPath = Join-Path $root 'src-tauri\Cargo.toml'
$headerPath = Join-Path $root 'src\components\TopHeaderBar.tsx'
$storePath = Join-Path $root 'src\store\useEditorStore.ts'

$pkgJson = Get-Content -Raw $pkgPath | ConvertFrom-Json
$curVer = [string]$pkgJson.version
$parts = $curVer.Split('.')
if ($parts.Length -eq 3 -and $parts[2] -match '^\d+$') {
    $parts[2] = [string]([int]$parts[2] + 1)
    $sugVer = $parts -join '.'
} else {
    $sugVer = $curVer
}

Clear-Host
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  AutoCut AI Shorts - Release Builder (Installer & Portable)' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ''
Write-Host "  Current Version : $curVer" -ForegroundColor Yellow
Write-Host ''

while ($true) {
    $inputVer = Read-Host "  Masukkan versi build baru [Enter = $sugVer]"
    if ([string]::IsNullOrWhiteSpace($inputVer)) {
        $newVer = $sugVer
    } else {
        $newVer = $inputVer.Trim()
    }
    if ($newVer -match '^\d+\.\d+\.\d+$') {
        break
    }
    Write-Host '  [!] Format versi harus X.Y.Z (contoh: 1.0.5)' -ForegroundColor Red
}

Write-Host ''
Write-Host "[1/4] Memperbarui versi ke v$newVer ..." -ForegroundColor Green

$pj = [IO.File]::ReadAllText($pkgPath, $utf8NoBom)
$pj = ([regex]'("version"\s*:\s*")[^"]+(")').Replace($pj, "`${1}$newVer`${2}", 1)
[IO.File]::WriteAllText($pkgPath, $pj, $utf8NoBom)

$tc = [IO.File]::ReadAllText($tauriConfPath, $utf8NoBom)
$tc = ([regex]'("version"\s*:\s*")[^"]+(")').Replace($tc, "`${1}$newVer`${2}", 1)
[IO.File]::WriteAllText($tauriConfPath, $tc, $utf8NoBom)

$ct = [IO.File]::ReadAllText($cargoPath, $utf8NoBom)
$ct = ([regex]'(?m)^(version\s*=\s*")[^"]+(")').Replace($ct, "`${1}$newVer`${2}", 1)
[IO.File]::WriteAllText($cargoPath, $ct, $utf8NoBom)

$th = [IO.File]::ReadAllText($headerPath, $utf8NoBom)
$th = [regex]::Replace($th, 'v\d+\.\d+\.\d+', "v$newVer")
[IO.File]::WriteAllText($headerPath, $th, $utf8NoBom)

$st = [IO.File]::ReadAllText($storePath, $utf8NoBom)
$st = [regex]::Replace($st, '(version\s*:\s*")\d+\.\d+\.\d+(")', "`${1}$newVer`${2}")
[IO.File]::WriteAllText($storePath, $st, $utf8NoBom)

Write-Host "[2/4] Menghapus hasil build lama (timpa versi sebelumnya) ..." -ForegroundColor Green

$msiDir = Join-Path $root 'src-tauri\target\release\bundle\msi'
$nsisDir = Join-Path $root 'src-tauri\target\release\bundle\nsis'
if (Test-Path $msiDir) {
    Get-ChildItem $msiDir -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
}
if (Test-Path $nsisDir) {
    Get-ChildItem $nsisDir -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue
}

$distDir = Join-Path $root 'dist-release'
$distInstaller = Join-Path $distDir 'Installer'
$distPortable = Join-Path $distDir 'Portable'
if (Test-Path $distDir) {
    Remove-Item $distDir -Recurse -Force
}
New-Item -ItemType Directory -Path $distInstaller -Force | Out-Null
New-Item -ItemType Directory -Path $distPortable -Force | Out-Null

Write-Host "[3/4] Menjalankan npm run tauri build (v$newVer) ..." -ForegroundColor Green
Write-Host ''

& npm run tauri build
if ($LASTEXITCODE -ne 0) {
    Write-Host ''
    Write-Host "[ERROR] Build gagal dengan exit code $LASTEXITCODE" -ForegroundColor Red
    Read-Host 'Tekan Enter untuk keluar'
    exit $LASTEXITCODE
}

Write-Host ''
Write-Host "[4/4] Mengemas Installer & Portable ke dist-release\ ..." -ForegroundColor Green

if (Test-Path $nsisDir) {
    Get-ChildItem $nsisDir -Filter '*.exe' -File | ForEach-Object {
        Copy-Item $_.FullName -Destination (Join-Path $distInstaller $_.Name) -Force
    }
}
if (Test-Path $msiDir) {
    Get-ChildItem $msiDir -Filter '*.msi' -File | ForEach-Object {
        Copy-Item $_.FullName -Destination (Join-Path $distInstaller $_.Name) -Force
    }
}

$releaseExe = Join-Path $root 'src-tauri\target\release\auto_short_editor.exe'
$portableExe = Join-Path $distPortable 'AutoCut AI Shorts.exe'
if (-not (Test-Path $releaseExe)) {
    Write-Host "[ERROR] Executable release tidak ditemukan: $releaseExe" -ForegroundColor Red
    Read-Host 'Tekan Enter untuk keluar'
    exit 1
}
Copy-Item $releaseExe -Destination $portableExe -Force

$whisperSrc = Join-Path $root 'src-tauri\whisper-runtime'
$whisperDst = Join-Path $distPortable 'whisper-runtime'
if (Test-Path $whisperSrc) {
    New-Item -ItemType Directory -Path $whisperDst -Force | Out-Null
    Copy-Item (Join-Path $whisperSrc '*') -Destination $whisperDst -Recurse -Force
}

$zipPath = Join-Path $distDir "AutoCut-AI-Shorts_${newVer}_Portable.zip"
Compress-Archive -Path (Join-Path $distPortable '*') -DestinationPath $zipPath -Force

Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host "  BUILD SELESAI - VERSI v$newVer" -ForegroundColor Green
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host "  Installer : $distInstaller" -ForegroundColor White
Get-ChildItem $distInstaller -File | ForEach-Object {
    $mb = [math]::Round($_.Length / 1MB, 2)
    Write-Host "    - $($_.Name) ($mb MB)" -ForegroundColor Gray
}
Write-Host "  Portable  : $distPortable" -ForegroundColor White
Write-Host "    - AutoCut AI Shorts.exe + whisper-runtime" -ForegroundColor Gray
$zipMb = [math]::Round((Get-Item $zipPath).Length / 1MB, 2)
Write-Host "  Zip Port. : $zipPath ($zipMb MB)" -ForegroundColor White
Write-Host ''
Read-Host 'Tekan Enter untuk menutup'
