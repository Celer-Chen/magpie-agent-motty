[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [string]$Source
)

$ErrorActionPreference = 'Stop'
$Repo = 'github:Celer-Chen/magpie-agent-motty'
if ([string]::IsNullOrWhiteSpace($Source)) {
  if (-not [string]::IsNullOrWhiteSpace($PSScriptRoot)) {
    $Source = $PSScriptRoot
  } else {
    $Source = $Repo
  }
}
if (-not (Test-Path -LiteralPath $Source -PathType Container)) {
  if ($Source -notmatch '^(github:|https://github\.com/)') {
    Write-Error "Plugin source directory does not exist: $Source"
    exit 2
  }
}

$magpie = Get-Command magpie -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $magpie -and $IsMacOS -and (Test-Path -LiteralPath '/Applications/magpie.app/Contents/MacOS/magpie' -PathType Leaf)) {
  $magpiePath = '/Applications/magpie.app/Contents/MacOS/magpie'
} elseif ($magpie) {
  $magpiePath = $magpie.Source
} else {
  Write-Error 'magpie not found on PATH (nor /Applications/magpie.app). Install Magpie first.'
  exit 1
}

Write-Host "Installing Motty plugin from $Source ..."
& $magpiePath plugin add $Source
$nativeExitCode = $LASTEXITCODE
if ($null -ne $nativeExitCode -and $nativeExitCode -ne 0) {
  exit $nativeExitCode
}
Write-Host 'Installed. In Magpie, select a model for Motty and wait for the sync status before reopening Motty.'
