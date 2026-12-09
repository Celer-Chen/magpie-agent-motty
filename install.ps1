[CmdletBinding()]
param(
  [Parameter(Position = 0)]
  [string]$Source
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($Source)) {
  if (-not [string]::IsNullOrWhiteSpace($PSScriptRoot)) {
    $Source = $PSScriptRoot
  } else {
    Write-Error 'A local plugin source directory is required when install.ps1 is piped to PowerShell.'
    exit 2
  }
}
if (-not (Test-Path -LiteralPath $Source -PathType Container)) {
  Write-Error "Plugin source directory does not exist: $Source"
  exit 2
}

$magpie = Get-Command magpie -CommandType Application -ErrorAction SilentlyContinue
if (-not $magpie -and $IsMacOS -and (Test-Path -LiteralPath '/Applications/magpie.app/Contents/MacOS/magpie' -PathType Leaf)) {
  $magpiePath = '/Applications/magpie.app/Contents/MacOS/magpie'
} elseif ($magpie) {
  $magpiePath = $magpie.Source
} else {
  Write-Error 'magpie not found on PATH (nor /Applications/magpie.app). Install Magpie first.'
  exit 1
}

Write-Host "Installing local Motty plugin from $Source ..."
& $magpiePath plugin add $Source
$nativeExitCode = $LASTEXITCODE
if ($null -ne $nativeExitCode -and $nativeExitCode -ne 0) {
  exit $nativeExitCode
}
Write-Host 'Installed. In Magpie, select a model for Motty and wait for the sync status before reopening Motty.'
