$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$release = Join-Path $root 'release\aidown'
$zip = Join-Path $root 'release\aidown-1.1.0-win-x64.zip'
Write-Host '==> build renderer'
Push-Location $root
npm run build:renderer | Out-Null
Pop-Location
if (Test-Path (Join-Path $root 'release')) { Remove-Item (Join-Path $root 'release') -Recurse -Force }
New-Item -ItemType Directory -Force -Path $release | Out-Null
Write-Host '==> publish host'
dotnet publish (Join-Path $root 'host\AIdown.Host.csproj') -c Release -r win-x64 --self-contained false -o $release | Out-Null
Get-ChildItem $release -Filter '*.xml' | Remove-Item -Force
Write-Host '==> copy runtime sources'
Copy-Item (Join-Path $root 'server') (Join-Path $release 'server') -Recurse
New-Item -ItemType Directory -Force -Path (Join-Path $release 'electron') | Out-Null
Copy-Item (Join-Path $root 'electron\lib') (Join-Path $release 'electron\lib') -Recurse
Copy-Item (Join-Path $root 'dist') (Join-Path $release 'dist') -Recurse
Copy-Item (Join-Path $root 'package.json') $release
Copy-Item (Join-Path $root 'package-lock.json') $release
Copy-Item (Join-Path $root 'README.md') $release
Copy-Item (Join-Path $root 'LICENSE') $release
Copy-Item (Join-Path $root 'build\icon.ico') $release
New-Item -ItemType Directory -Force -Path (Join-Path $release 'runtime') | Out-Null
$node = (Get-Command node.exe).Source
Copy-Item $node (Join-Path $release 'runtime\node.exe')
Copy-Item (Join-Path $root 'host\icon.ico') $release
Write-Host '==> install production dependencies'
Push-Location $release
npm ci --omit=dev --ignore-scripts --no-audit --no-fund | Out-Null
Pop-Location
Write-Host '==> zip'
Compress-Archive -Path (Join-Path $release '*') -DestinationPath $zip -CompressionLevel Optimal
Write-Host ('DONE ' + $release)
Write-Host ('ZIP  ' + $zip)
