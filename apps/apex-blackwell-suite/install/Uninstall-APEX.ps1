<#
.SYNOPSIS
    Removes the APEX Blackwell Engineering Suite installed by Install-APEX.ps1.

.DESCRIPTION
    1. Runs 'apex recover' (undoes changes a crash or power loss left behind), then
       'apex applied'. If APEX still has anything applied (kept GPU profile, an APEX
       power scheme, per-user Windows values, UE config edits, the logon recovery
       task), it lists each with its undo command and stops, because those commands
       live in the install it is about to delete. -Force uninstalls anyway.
    2. Removes what install.json lists: the Start Menu folder, the PATH entry, the
       APEX_HOME variable and %LOCALAPPDATA%\APEX\app (venv, docs, examples, scripts).

    It never deletes %LOCALAPPDATA%\APEX\gpu0 or any other results folder: benchmark
    results, failed ones included, baselines and the ledger stay. Delete that folder
    yourself if you no longer want them.
#>
[CmdletBinding()]
param([switch]$Force, [switch]$NoPause)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3

$App = if ($PSScriptRoot -and (Test-Path (Join-Path $PSScriptRoot 'install.json'))) { $PSScriptRoot }
       else { Join-Path $env:LOCALAPPDATA 'APEX\app' }
$Manifest = Join-Path $App 'install.json'

function Finish([int]$code) {
    if (-not $NoPause) { Write-Host ''; Read-Host 'Press Enter to close' | Out-Null }
    exit $code
}

if (-not (Test-Path $Manifest)) {
    Write-Host "No APEX install found ($Manifest does not exist). Nothing removed."
    Finish 1
}
$m = Get-Content -Raw $Manifest | ConvertFrom-Json
$ApexExe = Join-Path $m.venv 'Scripts\apex.exe'

# ------------------------------------------------------------------ anything still applied?
if (Test-Path $ApexExe) {
    Write-Host 'Undoing anything a crash left applied (apex recover) ...'
    & $ApexExe recover
    Write-Host ''
    Write-Host 'Checking what APEX still has applied (apex applied) ...'
    $json = (& $ApexExe applied --json) -join "`n"
    $code = $LASTEXITCODE
    $items = @()
    try { $items = @((($json.Substring($json.IndexOf('{'))) | ConvertFrom-Json).applied) } catch { }
    if ($code -eq 3 -and $items.Count -gt 0) {
        Write-Host ''
        Write-Host 'APEX still has these applied:' -ForegroundColor Yellow
        foreach ($i in $items) { Write-Host ("  [{0}] {1}   -> undo: {2}" -f $i.area, $i.what, $i.undo) }
        if (-not $Force) {
            Write-Host ''
            Write-Host 'Run those undo commands first (Start menu > APEX Command Prompt; the GPU/CPU ones and'
            Write-Host "'apex recovery uninstall' from 'APEX Command Prompt (administrator)'), then uninstall again."
            Write-Host 'Or run this with -Force to remove APEX and leave those settings as they are'
            Write-Host '(a reboot clears GPU clocks; the rest stays until you change it yourself).'
            Finish 2
        }
        Write-Host '-Force given: continuing; the settings above stay as they are.' -ForegroundColor Yellow
    } elseif ($code -ne 0) {
        Write-Host "'apex applied' failed (exit $code); cannot confirm nothing is applied." -ForegroundColor Yellow
        if (-not $Force) { Write-Host 'Run with -Force to uninstall anyway.'; Finish 2 }
    } else {
        Write-Host '  nothing applied.'
    }
} else {
    Write-Host "apex.exe not found in $($m.venv); skipping the applied-settings check."
}

# ------------------------------------------------------------------ remove
# Leave the folder we are about to delete, or Windows refuses to remove it.
Set-Location $env:TEMP
[Environment]::CurrentDirectory = $env:TEMP

if ($m.shortcuts -and (Test-Path $m.shortcuts)) {
    Remove-Item -Recurse -Force $m.shortcuts
    Write-Host "Removed Start Menu folder $($m.shortcuts)"
}
if ($m.path_entry) {
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    try {
        $raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        $parts = @($raw.Split(';') | Where-Object { $_ -ne '' })
        $keep = @($parts | Where-Object { $_ -ne $m.path_entry })
        if ($keep.Count -ne $parts.Count) {
            $key.SetValue('Path', ($keep -join ';'), [Microsoft.Win32.RegistryValueKind]::ExpandString)
            Write-Host "Removed $($m.path_entry) from your user PATH"
        }
    } finally {
        $key.Close()
    }
}
if ([Environment]::GetEnvironmentVariable('APEX_HOME', 'User')) {
    [Environment]::SetEnvironmentVariable('APEX_HOME', $null, 'User')   # also broadcasts the PATH change
}
if ((Test-Path $m.app) -and ((Split-Path -Leaf $m.app) -eq 'app')) {
    Remove-Item -Recurse -Force $m.app
    Write-Host "Removed $($m.app)"
}

$results = Split-Path -Parent $m.app
Write-Host ''
Write-Host "APEX is uninstalled. Your results, baselines and ledger are still in $results (gpu0, simulated)."
Finish 0
