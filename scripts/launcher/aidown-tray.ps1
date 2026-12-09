$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here
$node = Join-Path $here 'runtime\node.exe'
$server = Join-Path $here 'server\index.cjs'
$icon = Join-Path $here 'icon.ico'
$portFile = Join-Path $here 'data\server.json'

function Read-ServerFile {
  if (-not (Test-Path $portFile)) { return $null }
  try { return (Get-Content $portFile -Raw | ConvertFrom-Json) } catch { return $null }
}
function Test-Alive($port) {
  if (-not $port) { return $false }
  try {
    $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 -Uri ('http://127.0.0.1:' + $port + '/api/meta')
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}
function Wait-Port {
  for ($i = 0; $i -lt 60; $i++) {
    $j = Read-ServerFile
    if ($j -and $j.port -and (Test-Alive ([int]$j.port))) { return [int]$j.port }
    Start-Sleep -Milliseconds 250
  }
  return 0
}

# 单实例：第二次双击只打开已有界面，不再创建第二个托盘图标
$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\AIdownTray', [ref]$created)
if (-not $created) {
  $existing = Read-ServerFile
  if ($existing -and (Test-Alive ([int]$existing.port))) {
    try { Start-Process ('http://127.0.0.1:' + [int]$existing.port) } catch { }
  }
  exit 0
}

# 复用已有服务；没有才启动，保证只有一个实例
$info = Read-ServerFile
$port = 0
$ownedPid = 0
if ($info -and (Test-Alive ([int]$info.port))) {
  $port = [int]$info.port
  $ownedPid = [int]$info.pid
} else {
  Remove-Item $portFile -Force -ErrorAction SilentlyContinue
  $proc = Start-Process -FilePath $node -ArgumentList @($server) -WorkingDirectory $here -WindowStyle Hidden -PassThru
  $ownedPid = $proc.Id
  $port = Wait-Port
}
if ($port) { $url = 'http://127.0.0.1:' + $port } else { $url = '' }

$ni = New-Object System.Windows.Forms.NotifyIcon
if (Test-Path $icon) { $ni.Icon = New-Object System.Drawing.Icon($icon) } else { $ni.Icon = [System.Drawing.SystemIcons]::Application }
$ni.Text = 'aidown · 本地网页版'
$ni.Visible = $true
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$open = $menu.Items.Add('打开界面')
$copy = $menu.Items.Add('复制地址')
$menu.Items.Add('-') | Out-Null
$quit = $menu.Items.Add('退出（结束服务）')
$open.Add_Click({ if ($url) { Start-Process $url } else { [System.Windows.Forms.MessageBox]::Show('服务还没起来，稍等几秒再试。','aidown') } })
$copy.Add_Click({ if ($url) { Set-Clipboard -Value $url; $ni.ShowBalloonTip(2000,'aidown','地址已复制：' + $url,'None') } })
$quit.Add_Click({
  try { if ($ownedPid) { Stop-Process -Id $ownedPid -Force } } catch { }
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*server\\index.cjs*' } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force } catch { } }
  Remove-Item $portFile -Force -ErrorAction SilentlyContinue
  $ni.Visible = $false
  $ni.Dispose()
  [System.Windows.Forms.Application]::Exit()
})
$ni.ContextMenuStrip = $menu
$ni.Add_MouseDoubleClick({ if ($url) { Start-Process $url } })

if ($url) {
  $msg = '界面地址：' + $url + [Environment]::NewLine + '关掉网页不影响服务，双击托盘图标可再次打开。'
  $ni.ShowBalloonTip(3000,'aidown 已启动',$msg,'None')
} else {
  $ni.ShowBalloonTip(4000,'aidown','服务启动失败，右键菜单点“退出”后重试。','Warning')
}
if (-not (Test-Alive $port)) { $ni.Visible = $false; Write-Output 'server failed'; exit 1 }
[System.Windows.Forms.Application]::Run()