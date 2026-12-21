# Builds bin/claudedive-helper.exe with the C# compiler that ships with Windows (.NET Framework 4).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$fw = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$wpf = Join-Path $fw 'WPF'
$out = Join-Path $root 'bin\claudedive-helper.exe'
New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
$refs = @(
  (Join-Path $wpf 'UIAutomationClient.dll'),
  (Join-Path $wpf 'UIAutomationTypes.dll'),
  (Join-Path $wpf 'WindowsBase.dll'),
  (Join-Path $fw 'System.Web.Extensions.dll'),
  'System.Drawing.dll', 'System.Core.dll'
) | ForEach-Object { "/r:$_" }
$src = Get-ChildItem (Join-Path $root 'helper') -Filter *.cs | ForEach-Object FullName
& (Join-Path $fw 'csc.exe') /nologo /target:exe /platform:x64 /optimize+ /out:$out $refs $src
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }
Write-Output "built $out"
