param(
  [string]$ProfileDirectory = "Profile 8",
  [string]$TargetUrl = "https://app.runwayml.com/video-tools/teams/sentuless/ai-tools/generate?mode=tools&tool=video&sessionId=0ded0185-44c9-4155-b28e-f7c99e97ce5b",
  [int]$DebugPort = 9222
)

$workspaceRoot = Split-Path -Parent $PSScriptRoot
$sourceRoot = Join-Path $env:LOCALAPPDATA "Google\Chrome\User Data"
$debugRoot = Join-Path $workspaceRoot "output\chrome-debug-user-data"
$profileSource = Join-Path $sourceRoot $ProfileDirectory
$chromePath = Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe"
$workspaceFull = [IO.Path]::GetFullPath($workspaceRoot)
$debugFull = [IO.Path]::GetFullPath($debugRoot)

if (!(Test-Path -LiteralPath $chromePath)) {
  throw "Chrome executable not found at $chromePath"
}

if (!(Test-Path -LiteralPath $profileSource)) {
  throw "Chrome profile not found: $profileSource"
}

if (!$debugFull.StartsWith($workspaceFull, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw "Refusing to remove a debug profile outside the workspace: $debugFull"
}

Write-Host "Stopping Chrome before copying the profile..."
Stop-Process -Name chrome -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 2

if (Test-Path -LiteralPath $debugRoot) {
  Remove-Item -LiteralPath $debugRoot -Recurse -Force
}

New-Item -ItemType Directory -Path $debugRoot | Out-Null
Copy-Item -LiteralPath (Join-Path $sourceRoot "Local State") -Destination (Join-Path $debugRoot "Local State") -Force
robocopy $profileSource (Join-Path $debugRoot $ProfileDirectory) /E /R:1 /W:1 /NFL /NDL /NJH /NJS /NP /MT:8 | Out-Null

Write-Host "Starting Chrome with a copied user-data-dir so remote debugging stays enabled..."
Start-Process -FilePath $chromePath -ArgumentList @(
  "--remote-debugging-port=$DebugPort",
  "--remote-debugging-address=127.0.0.1",
  "--user-data-dir=$debugRoot",
  "--profile-directory=$ProfileDirectory",
  "--no-first-run",
  "--no-default-browser-check",
  $TargetUrl
)

Start-Sleep -Seconds 8
$jsonList = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$DebugPort/json/list" | Select-Object -ExpandProperty Content
Write-Host $jsonList
