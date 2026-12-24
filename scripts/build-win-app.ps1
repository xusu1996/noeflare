param(
  [switch]$SkipInstall
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

if (-not $SkipInstall) {
  Write-Host '==> [1/5] Installing Node dependencies...'
  npm install
  npm --prefix hearth install
}

Write-Host '==> [2/5] Building Hearth kernel...'
node hearth/Tools/bundle.mjs

Write-Host '==> [3/5] Building Web bundle & System Atlas...'
node scripts/build-web.mjs

Write-Host '==> [4/5] Verifying Windows icon...'
if (-not (Test-Path 'assets/NoefLare.ico')) {
  node scripts/build-win-icons.mjs
}

Write-Host '==> [5/5] Packaging Windows installer & portable exe...'
npx electron-builder --win --config electron-builder.yml
Write-Host 'Done! Output in dist-release/'
