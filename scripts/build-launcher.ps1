# Builds bin/claudedive.exe — the branded launcher — with the Windows C# compiler (.NET Framework 4).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$fw = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
$out = Join-Path $root 'bin\claudedive.exe'
$icon = Join-Path $root 'assets\claudedive.ico'
New-Item -ItemType Directory -Force (Split-Path $out) | Out-Null
& (Join-Path $fw 'csc.exe') /nologo /target:winexe /platform:anycpu /optimize+ `
  /r:System.Windows.Forms.dll `
  /win32icon:$icon /out:$out (Join-Path $root 'launcher\Launcher.cs')
if ($LASTEXITCODE -ne 0) { throw "csc failed with exit code $LASTEXITCODE" }
Write-Output "built $out"
