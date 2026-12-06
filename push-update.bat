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
$changelogPath = Join-Path $root 'CHANGELOG.md'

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
Write-Host '  AutoCut AI Shorts - Push Update & Auto GitHub Release' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ''
Write-Host "  Versi Aktif Saat Ini : v$curVer" -ForegroundColor Yellow
Write-Host ''

while ($true) {
    $inputVer = Read-Host "  Masukkan versi release baru [Enter = $sugVer]"
    if ([string]::IsNullOrWhiteSpace($inputVer)) {
        $newVer = $sugVer
    } else {
        $newVer = $inputVer.Trim().TrimStart('v', 'V')
    }
    if ($newVer -match '^\d+\.\d+\.\d+$') {
        break
    }
    Write-Host '  [!] Format versi harus X.Y.Z (contoh: 1.2.1)' -ForegroundColor Red
}

$logNote = Read-Host '  Masukkan ringkasan LOG pembaruan (contoh: Perbaikan presisi AI)'
if ([string]::IsNullOrWhiteSpace($logNote)) {
    $logNote = "Pembaruan AutoCut AI Shorts v$newVer"
}

Write-Host ''
Write-Host "[1/3] Memperbarui versi ke v$newVer dan CHANGELOG.md ..." -ForegroundColor Green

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
$th = [regex]::Replace($th, '"v\d+\.\d+\.\d+"', "`"v$newVer`"")
[IO.File]::WriteAllText($headerPath, $th, $utf8NoBom)

$today = Get-Date -Format 'yyyy-MM-dd'
$newSection = "## [v$newVer] - $today`r`n### Pembaruan`r`n- $logNote`r`n"
if (Test-Path $changelogPath) {
    $cl = [IO.File]::ReadAllText($changelogPath, $utf8NoBom)
    if ($cl -notmatch [regex]::Escape("[v$newVer]")) {
        $idx = $cl.IndexOf("## [v")
        if ($idx -ge 0) {
            $cl = $cl.Insert($idx, "$newSection`r`n")
        } else {
            $cl = $cl.TrimEnd() + "`r`n`r`n$newSection"
        }
        [IO.File]::WriteAllText($changelogPath, $cl, $utf8NoBom)
    }
} else {
    [IO.File]::WriteAllText($changelogPath, "# Changelog AutoCut 9:16 (AIShort)`r`n`r`n$newSection", $utf8NoBom)
}

Write-Host '[2/3] Commit perubahan ke Git ...' -ForegroundColor Green
& git add -A
& git commit -m "release: v$newVer - $logNote"

Write-Host '[3/3] Push ke GitHub (branch main) ...' -ForegroundColor Green
& git push origin main
if ($LASTEXITCODE -ne 0) {
    Write-Host '[ERROR] Push gagal. Periksa koneksi atau status Git.' -ForegroundColor Red
    Read-Host 'Tekan Enter untuk keluar'
    exit $LASTEXITCODE
}

Write-Host ''
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host "  SELESAI! v$newVer sudah di-push ke GitHub." -ForegroundColor Green
Write-Host '  GitHub Actions sedang mem-build Installer & membuat Release LOG.' -ForegroundColor White
Write-Host '  Pantau di: https://github.com/Fauzannet/AIShort/actions' -ForegroundColor Gray
Write-Host '============================================================' -ForegroundColor Cyan
Write-Host ''
Read-Host 'Tekan Enter untuk menutup'
