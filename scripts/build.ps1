# Builds both native executables: the UI-automation helper and the branded launcher.
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'build-helper.ps1')
& (Join-Path $PSScriptRoot 'build-launcher.ps1')
