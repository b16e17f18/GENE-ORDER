param([ValidateSet('start','stop','setup')][string]$Action = 'start')
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$OutputEncoding = [Console]::OutputEncoding
try {
  $rootPath = Split-Path -Parent $PSScriptRoot
  $nodePath = $null
  if ($env:GO_NODE_PATH) {
    if (-not (Test-Path -LiteralPath $env:GO_NODE_PATH -PathType Leaf)) { throw 'GO_NODE_PATHのNode.jsが見つかりません。設定を確認してください。' }
    $nodePath = $env:GO_NODE_PATH
  } else {
    $foundNode = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($foundNode) { $nodePath = $foundNode.Source }
    if (-not $nodePath) {
      foreach ($candidate in @((Join-Path $env:ProgramFiles 'nodejs\node.exe'), (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe'))) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) { $nodePath = $candidate; break }
      }
    }
  }
  if (-not $nodePath) { throw 'Node.jsが見つかりません。Node.js 22以上を https://nodejs.org/ からインストールして、もう一度起動してください。' }
  $env:Path = (Split-Path -Parent $nodePath) + ';' + $env:Path
  $nodeVersion = (& $nodePath --version | Out-String).Trim()
  if ($LASTEXITCODE -ne 0 -or $nodeVersion -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) { throw 'Node.js 22以上が必要です。Node.jsを更新してください。' }
  if ($Action -eq 'setup') {
    $packageDir = Join-Path $rootPath 'server'
    Write-Host '通信パッケージの初回準備を行います。インターネット接続が必要です。通常の起動では導入しません。'
    $pnpmCommand = Get-Command pnpm.cmd -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($pnpmCommand) { & $pnpmCommand.Source --dir $packageDir install --frozen-lockfile --prod --ignore-scripts }
    else {
      $npmPath = Join-Path (Split-Path -Parent $nodePath) 'npm.cmd'
      if (-not (Test-Path -LiteralPath $npmPath)) { throw 'npmが見つかりません。npmを含む標準のNode.jsをインストールしてください。' }
      & $npmPath exec --yes --package=pnpm@11.25.0 -- pnpm --dir $packageDir install --frozen-lockfile --prod --ignore-scripts
    }
    if ($LASTEXITCODE -ne 0) { throw '通信パッケージの導入に失敗しました。インターネット接続と上のエラーを確認してください。' }
    Write-Host '初回準備が完了しました。「GENE ORDER 起動.bat」を実行してください。'
    exit 0
  }
  & $nodePath (Join-Path $PSScriptRoot 'local-launcher.mjs') $Action
  exit $LASTEXITCODE
} catch {
  Write-Host ('エラー：' + $_.Exception.Message) -ForegroundColor Red
  exit 1
}
