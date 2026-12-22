# Builds and runs the helper's own tests: C# unit tests, then a real window driven through the helper's protocol.
# Needs a desktop session (a small test window opens for a few seconds) and a built helper (npm run build:helper).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$fw = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$out = Join-Path $root 'out\test'
New-Item -ItemType Directory -Force $out | Out-Null
$refs = @('WPF\UIAutomationClient.dll', 'WPF\UIAutomationTypes.dll', 'WPF\WindowsBase.dll', 'System.Web.Extensions.dll') |
  ForEach-Object { '/r:' + (Join-Path $fw $_) }
$src = @(Get-ChildItem (Join-Path $root 'helper') -Filter *.cs | ForEach-Object FullName) + (Join-Path $root 'test\helper\Unit.cs')
& (Join-Path $fw 'csc.exe') /nologo /target:exe /platform:x64 /main:ClaudeDive.Unit "/out:$out\unit.exe" $refs /r:System.Drawing.dll /r:System.Core.dll $src
if ($LASTEXITCODE -ne 0) { throw 'csc failed (unit tests)' }
& (Join-Path $fw 'csc.exe') /nologo /target:winexe /platform:x64 "/out:$out\TestWindow.exe" /r:System.Windows.Forms.dll /r:System.Drawing.dll (Join-Path $root 'test\helper\TestWindow.cs')
if ($LASTEXITCODE -ne 0) { throw 'csc failed (test window)' }
& (Join-Path $out 'unit.exe')
if ($LASTEXITCODE -ne 0) { throw 'unit tests failed' }
node --test (Join-Path $root 'test\helper\window.test.ts')
if ($LASTEXITCODE -ne 0) { throw 'window tests failed' }
