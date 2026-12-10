<#
.SYNOPSIS
  Installs the Kolslaw USPTO Form Status Checker into Adobe Acrobat and/or
  PDF-XChange Editor as a folder-level JavaScript.

.DESCRIPTION
  Copies dist\kolslaw-uspto-form-checker.js into each application's
  JavaScripts folder. Run from the repo root (or the unzipped release folder)
  in a normal PowerShell window. Restart the PDF application afterwards.

  Silent/IT deployment (no prompts, all users where the app allows):
      powershell -ExecutionPolicy Bypass -File install.ps1 -Silent

  Uninstall:
      powershell -ExecutionPolicy Bypass -File install.ps1 -Uninstall

  NOTE (doc §12.6): a signed MSI is the eventual distribution vehicle for
  firm IT; this script is the v1 path and the documented manual fallback.

.NOTES
  Folder-level script locations this targets:
    Acrobat (per-user):   %APPDATA%\Adobe\Acrobat\Privileged\<ver>\JavaScripts
    Acrobat (machine):    <install>\Acrobat\Javascripts   (admin required)
    PDF-XChange v11+:     %APPDATA%\PDF-XChange\PDF Editor\JavaScripts
    PDF-XChange v10:      %APPDATA%\Tracker Software\PDF Editor\JavaScripts
    (v11 renamed "Tracker Software" to "PDF-XChange" in every path; source:
     forum.pdf-xchange.com/viewtopic.php?p=205012 and the v11 SysAdmin
     manual "Path Changes in Version 11". VERIFY on a real machine.)
  Exact paths vary by version — the script probes the common ones and reports
  what it found. If none are found, it prints manual instructions.
#>
param(
  [switch]$Silent,
  [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
if (-not $Silent) {
  Write-Host ""
  Write-Host "Kolslaw USPTO Form Status Checker" -ForegroundColor Green
  Write-Host "A Kolslaw Utensil - https://utensils.kolslaw.com/uspto-forms/"
  Write-Host ""
}
$scriptName = "kolslaw-uspto-form-checker.js"
# The plugin file sits next to this script when downloaded from
# utensils.kolslaw.com/uspto-forms/, and in ..\..\site\uspto-forms\ in the repo.
$source = Join-Path $PSScriptRoot $scriptName
if (-not (Test-Path $source)) { $source = Join-Path $PSScriptRoot "..\..\site\uspto-forms\$scriptName" }

if (-not $Uninstall -and -not (Test-Path $source)) {
  Write-Error "Cannot find $scriptName next to this script. Download both files from https://utensils.kolslaw.com/uspto-forms/ into one folder."
}

# Candidate JavaScripts folders (probe: newest Acrobat versions first).
$candidates = @()
foreach ($ver in "DC", "2020", "2024", "2025", "2026") {
  $candidates += Join-Path $env:APPDATA "Adobe\Acrobat\Privileged\$ver\JavaScripts"
}
$candidates += Join-Path $env:APPDATA "PDF-XChange\PDF Editor\JavaScripts"
$candidates += Join-Path $env:APPDATA "Tracker Software\PDF Editor\JavaScripts"

# Machine-wide Acrobat folder (needs admin; only used if it already exists).
$acroInstall = @(
  "$env:ProgramFiles\Adobe\Acrobat DC\Acrobat\Javascripts",
  "${env:ProgramFiles(x86)}\Adobe\Acrobat DC\Acrobat\Javascripts"
) | Where-Object { Test-Path $_ }
$candidates += $acroInstall

$installed = @()
foreach ($dir in $candidates) {
  $parent = Split-Path $dir -Parent
  # Only act where the application's tree already exists — never create app dirs.
  if (-not (Test-Path $parent)) { continue }
  try {
    if ($Uninstall) {
      $target = Join-Path $dir $scriptName
      if (Test-Path $target) {
        Remove-Item $target -Force
        $installed += "REMOVED  $target"
      }
    } else {
      New-Item -ItemType Directory -Force -Path $dir | Out-Null
      Copy-Item $source (Join-Path $dir $scriptName) -Force
      $installed += "INSTALLED $dir"
    }
  } catch {
    $installed += "SKIPPED  $dir  ($($_.Exception.Message))"
  }
}

if ($installed.Count -eq 0) {
  Write-Host "No Acrobat or PDF-XChange Editor JavaScripts locations were found." -ForegroundColor Yellow
  Write-Host "Manual install: copy $scriptName into your app's JavaScripts folder:"
  Write-Host "  Acrobat:      %APPDATA%\Adobe\Acrobat\Privileged\DC\JavaScripts"
  Write-Host "  PDF-XChange:  %APPDATA%\PDF-XChange\PDF Editor\JavaScripts   (v11 and later)"
  Write-Host "               %APPDATA%\Tracker Software\PDF Editor\JavaScripts (v10)"
  Write-Host "Step-by-step help: https://utensils.kolslaw.com/uspto-forms/"
  exit 1
}

$installed | ForEach-Object { Write-Host $_ }
if (-not $Silent) {
  Write-Host ""
  Write-Host "Done. Restart Acrobat / PDF-XChange Editor to load the checker." -ForegroundColor Green
  Write-Host "Three buttons will appear in the Add-on / Plug-in tools: USPTO Form Check, USPTO forms and Feedback."
  Write-Host "Help, updates and the colour guide: https://utensils.kolslaw.com/uspto-forms/"
}
