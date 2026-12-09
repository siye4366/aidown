$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$ver = (Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
$release = Join-Path $root 'release\aidown'
$zip = Join-Path $root ('release\aidown-web-' + $ver + '.zip')

Write-Host '==> build renderer'
Push-Location $root
npm run build:renderer | Out-Null
Pop-Location

Write-Host '==> copy runtime files'
foreach ($dir in @('dist','server','electron')) { if (Test-Path (Join-Path $release $dir)) { Remove-Item (Join-Path $release $dir) -Recurse -Force } }
Copy-Item (Join-Path $root 'dist') (Join-Path $release 'dist') -Recurse -Force
Copy-Item (Join-Path $root 'server') (Join-Path $release 'server') -Recurse -Force
New-Item -ItemType Directory -Force -Path (Join-Path $release 'electron') | Out-Null
Copy-Item (Join-Path $root 'electron\lib') (Join-Path $release 'electron\lib') -Recurse -Force
Copy-Item (Join-Path $root 'package.json') $release -Force
Copy-Item (Join-Path $root 'package-lock.json') $release -Force
Copy-Item (Join-Path $root 'README.md') $release -Force
if (Test-Path (Join-Path $release 'docs')) { Remove-Item (Join-Path $release 'docs') -Recurse -Force }
Copy-Item (Join-Path $root 'docs') (Join-Path $release 'docs') -Recurse -Force
Copy-Item (Join-Path $root 'LICENSE') $release -Force
Copy-Item (Join-Path $root 'build\icon.ico') $release -Force
Copy-Item (Join-Path $root 'scripts\launcher\aidown-tray.ps1') $release -Force
Copy-Item (Join-Path $root 'scripts\launcher\aidown.vbs') $release -Force

Write-Host '==> zip (skip data/)'
$stage = Join-Path $root 'release\_stage'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Get-ChildItem $release | Where-Object { $_.Name -ne 'data' } | ForEach-Object {
  Copy-Item $_.FullName -Destination $stage -Recurse -Force
}
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal
Remove-Item $stage -Recurse -Force
Write-Host ('DONE ' + $zip)
