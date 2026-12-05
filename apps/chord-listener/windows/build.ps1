# 在 64 位 Windows 上编译 MidideChords.exe。
# 需要：Windows PowerShell 5 或更高、Node.js >= 22.18、仓库依赖已安装。
# 使用系统自带的 .NET Framework csc.exe，不需要 Visual Studio 或 .NET SDK。
param(
  [switch]$Run
)

$ErrorActionPreference = "Stop"

function Get-LeadingVersion([string]$text) {
  if ($text -match '^v?(\d+)\.(\d+)') {
    return @{ Major = [int]$Matches[1]; Minor = [int]$Matches[2]; Raw = $text.Trim() }
  }
  throw "无法识别 Node 版本：$text"
}

$win = $PSScriptRoot
$pkg = Split-Path -Parent $win
$apps = Split-Path -Parent $pkg
$repo = Split-Path -Parent $apps
$src = Join-Path $win "src"
$manifest = Join-Path $win "app.manifest"
$out = Join-Path $win "dist"
$install = Join-Path (Join-Path $env:USERPROFILE "Applications") "MidideChords"

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  throw "找不到 node.exe。请先安装 Node.js 22.18 或更高，并重新打开 PowerShell。"
}
$node = $nodeCmd.Source
$versionText = (& $node -p "process.versions.node").Trim()
if ($LASTEXITCODE -ne 0) { throw "无法运行 node" }
$version = Get-LeadingVersion $versionText
if ($version.Major -lt 22 -or ($version.Major -eq 22 -and $version.Minor -lt 18)) {
  throw "当前 Node 是 $($version.Raw)，需要 22.18 或更高。"
}
Write-Host "Node $($version.Raw)"
Write-Host $node

$csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path -LiteralPath $csc)) {
  throw "找不到 64 位 csc.exe（$csc）。需要 64 位 Windows 自带的 .NET Framework 4.x。"
}

foreach ($name in @("MidideChords", "wasapi-loopback")) {
  Get-Process -Name $name -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
}

$vite = Join-Path $pkg "node_modules\vite\bin\vite.js"
if (-not (Test-Path -LiteralPath $vite)) {
  $vite = Join-Path $repo "node_modules\vite\bin\vite.js"
}
if (-not (Test-Path -LiteralPath $vite)) {
  throw "缺少 vite。在仓库根目录执行：corepack enable; corepack prepare pnpm@9.15.0 --activate; pnpm install"
}

Write-Host "构建识别程序 cli.mjs"
Push-Location $pkg
& $node $vite build --logLevel warn
$code = $LASTEXITCODE
Pop-Location
if ($code -ne 0) { throw "构建 cli.mjs 失败，退出码 $code" }
$cli = Join-Path $pkg "dist\cli.mjs"
if (-not (Test-Path -LiteralPath $cli)) { throw "没有生成 $cli" }

$sources = @(
  (Join-Path $src "Program.cs"),
  (Join-Path $src "SelfTest.cs"),
  (Join-Path $src "JsonChord.cs"),
  (Join-Path $src "Resampler.cs"),
  (Join-Path $src "WasapiLoopback.cs"),
  (Join-Path $src "OverlayForm.cs"),
  (Join-Path $src "ChordApplication.cs")
)
foreach ($file in $sources) {
  if (-not (Test-Path -LiteralPath $file)) { throw "缺少源文件 $file" }
}

if (-not (Test-Path -LiteralPath $out)) {
  New-Item -ItemType Directory -Path $out | Out-Null
}

$gui = Join-Path $out "MidideChords.exe"
$console = Join-Path $out "wasapi-loopback.exe"
$refs = @("/reference:System.dll", "/reference:System.Drawing.dll", "/reference:System.Windows.Forms.dll")

Write-Host "编译 MidideChords.exe"
& $csc /nologo /optimize+ /warn:4 /platform:x64 /target:winexe /utf8output "/win32manifest:$manifest" "/out:$gui" @refs @sources
if ($LASTEXITCODE -ne 0) { throw "编译悬浮窗失败，退出码 $LASTEXITCODE" }

Write-Host "编译 wasapi-loopback.exe"
& $csc /nologo /optimize+ /warn:4 /platform:x64 /target:exe /utf8output "/win32manifest:$manifest" "/out:$console" @refs @sources
if ($LASTEXITCODE -ne 0) { throw "编译命令行采集程序失败，退出码 $LASTEXITCODE" }

Write-Host "重采样与 JSON 自测"
& $console --self-test
if ($LASTEXITCODE -ne 0) { throw "自测失败，退出码 $LASTEXITCODE" }

Copy-Item -LiteralPath $cli -Destination (Join-Path $out "cli.mjs") -Force
$escaped = $node.Replace('\', '\\').Replace('"', '\"')
$json = '{ "node": "' + $escaped + '" }'
$utf8 = New-Object System.Text.UTF8Encoding $false
[System.IO.File]::WriteAllText((Join-Path $out "config.json"), $json, $utf8)

if (-not (Test-Path -LiteralPath $install)) {
  New-Item -ItemType Directory -Path $install | Out-Null
}
foreach ($name in @("MidideChords.exe", "wasapi-loopback.exe", "cli.mjs", "config.json")) {
  Copy-Item -LiteralPath (Join-Path $out $name) -Destination (Join-Path $install $name) -Force
}

Write-Host ""
Write-Host "已安装到 $install"
Write-Host "启动悬浮窗："
Write-Host ("  & `"" + (Join-Path $install "MidideChords.exe") + "`"")
Write-Host "命令行采集请在 cmd 里执行（PowerShell 5 的管道会弄坏 PCM）："
Write-Host "  cd /d $install"
Write-Host "  wasapi-loopback.exe --stdout | node cli.mjs --stdin"

if ($Run) {
  Start-Process -FilePath (Join-Path $install "MidideChords.exe")
}
