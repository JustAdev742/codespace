<#
.SYNOPSIS
    Installs the APEX Blackwell Engineering Suite for the current Windows user.

.DESCRIPTION
    No administrator rights. It changes no GPU, CPU, Windows or firmware setting.
    What it does, and nothing else:

      1. Finds Python 3.10 or newer from python.org (the 'py' launcher or python.exe).
         The Microsoft Store build is refused: it writes AppData files and registry
         values to a private copy, so APEX's UE config and per-user Windows changes
         would never reach UE or Windows. With -InstallPython it runs winget to install
         python.org's Python for your user only (winget asks you to accept its terms).
      2. Creates a virtual environment in %LOCALAPPDATA%\APEX\app\venv and installs APEX
         into it with pip, from this folder. Its one dependency, nvidia-ml-py (NVIDIA's
         NVML binding), comes from PyPI.
      3. Copies README, docs, examples and diagnostics to %LOCALAPPDATA%\APEX\app.
      4. Adds Start Menu shortcuts (folder "APEX Blackwell") and puts an 'apex' command
         on your user PATH (skip with -NoPath / -NoShortcuts).
      5. Writes %LOCALAPPDATA%\APEX\app\install.json listing what it created.
         Uninstall-APEX.ps1 removes exactly those and keeps your results.

    Running it again upgrades in place. Results, baselines and the ledger live in
    %LOCALAPPDATA%\APEX\gpu0 and are never touched by install or uninstall.

.EXAMPLE
    .\Install-APEX.ps1
.EXAMPLE
    .\Install-APEX.ps1 -Python "C:\Users\me\AppData\Local\Programs\Python\Python313\python.exe"
#>
[CmdletBinding()]
param(
    [string]$Python,
    [switch]$InstallPython,
    [switch]$NoPath,
    [switch]$NoShortcuts
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3

$Suite = Split-Path -Parent $PSScriptRoot
$Root = Join-Path $env:LOCALAPPDATA 'APEX'
$App = Join-Path $Root 'app'
$Venv = Join-Path $App 'venv'
$Bin = Join-Path $App 'bin'
$Menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'APEX Blackwell'
$MinVersion = [version]'3.10'

function Say([string]$msg) { Write-Host $msg }
function Fail([string]$msg) { Write-Host ''; Write-Host "Install stopped: $msg" -ForegroundColor Red; exit 1 }

if (-not (Test-Path (Join-Path $Suite 'pyproject.toml'))) {
    Fail "run this from the apex-blackwell-suite\install folder (no pyproject.toml in $Suite)."
}

# ------------------------------------------------------------------ Python
$Probe = 'import sys; print("%d.%d|%s|%s" % (sys.version_info[0], sys.version_info[1], sys.executable, sys.base_prefix))'

function Test-Python([string]$Exe, [string[]]$PreArgs) {
    # Returns @{Exe; Version; Store} or $null. Never throws. Windows PowerShell 5.1 turns a native
    # command's redirected stderr into errors, which 'Stop' would make fatal: relax it here only.
    $ErrorActionPreference = 'SilentlyContinue'
    try {
        # No 'Select-Object -First 1' here: it stops the pipeline early, kills the process and
        # leaves a non-zero exit code.
        $out = @(& $Exe @PreArgs -c $Probe 2>$null)
        if ($LASTEXITCODE -ne 0 -or $out.Count -eq 0) { return $null }
        $out = $out[0]
        $parts = "$out".Split('|')
        if ($parts.Count -lt 3) { return $null }
        $v = [version]$parts[0]
        $base = $parts[2].ToLowerInvariant()
        $store = $base.Contains('\windowsapps\') -and $base.Contains('pythonsoftwarefoundation')
        return @{ Exe = $parts[1]; Version = $v; Store = $store }
    } catch {
        return $null
    }
}

function Find-Python {
    $seen = @()
    $candidates = @()
    if ($Python) { $candidates += , @($Python, @()) }
    else {
        foreach ($v in '3.13', '3.12', '3.11', '3.10') { $candidates += , @('py', @("-$v")) }
        $candidates += , @('py', @('-3'))
        $candidates += , @('python', @())
        foreach ($v in '313', '312', '311', '310') {
            $candidates += , @((Join-Path $env:LOCALAPPDATA "Programs\Python\Python$v\python.exe"), @())
        }
    }
    foreach ($c in $candidates) {
        $r = Test-Python $c[0] $c[1]
        if (-not $r -or $seen -contains $r.Exe) { continue }
        $seen += $r.Exe
        if ($r.Version -lt $MinVersion) { Say "  skipped $($r.Exe): Python $($r.Version) is older than $MinVersion"; continue }
        if ($r.Store) { Say "  skipped $($r.Exe): Microsoft Store build (writes to a private AppData/registry copy)"; continue }
        return $r
    }
    return $null
}

Say 'APEX Blackwell Engineering Suite - installer (current user, no admin)'
Say ''
Say 'Looking for Python 3.10+ ...'
$Py = Find-Python
if (-not $Py -and $InstallPython) {
    $winget = Get-Command winget.exe -ErrorAction SilentlyContinue
    if (-not $winget) { Fail 'winget is not available. Install Python from https://www.python.org/downloads/windows/ and run this again.' }
    Say 'Installing Python 3.13 from python.org for your user with winget (it will ask you to accept its terms) ...'
    & $winget.Source install -e --id Python.Python.3.13 --scope user --source winget
    if ($LASTEXITCODE -ne 0) { Fail "winget exited with code $LASTEXITCODE." }
    $Py = Find-Python
}
if (-not $Py) {
    Fail ('no suitable Python found. Either run this again with -InstallPython (python.org build via winget, ' +
          'your user only), or install Python 3.10+ from https://www.python.org/downloads/windows/ and run it again.')
}
Say "  using Python $($Py.Version) at $($Py.Exe)"

# ------------------------------------------------------------------ venv + package
New-Item -ItemType Directory -Force -Path $App, $Bin | Out-Null
$VenvPy = Join-Path $Venv 'Scripts\python.exe'
if (-not (Test-Path $VenvPy)) {
    Say "Creating the virtual environment in $Venv ..."
    & $Py.Exe -m venv $Venv
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $VenvPy)) { Fail 'python -m venv failed (see the message above).' }
} else {
    Say "Upgrading the existing virtual environment in $Venv ..."
}
Say 'Installing APEX with pip (needs internet for nvidia-ml-py and the build tools) ...'
& $VenvPy -m pip install --disable-pip-version-check --upgrade --quiet $Suite
if ($LASTEXITCODE -ne 0) { Fail "pip install failed with code $LASTEXITCODE (see the message above)." }
$ApexExe = Join-Path $Venv 'Scripts\apex.exe'
$Version = & $ApexExe --version
if ($LASTEXITCODE -ne 0 -or -not $Version) { Fail "the installed 'apex' command does not run ($ApexExe)." }
Say "  installed apex $Version"

# ------------------------------------------------------------------ files
foreach ($d in 'docs', 'examples', 'diagnostics') {
    $dst = Join-Path $App $d
    if (Test-Path $dst) { Remove-Item -Recurse -Force $dst }
    Copy-Item -Recurse -Force (Join-Path $Suite $d) $dst
}
Copy-Item -Force (Join-Path $Suite 'README.md') (Join-Path $App 'README.md')
Copy-Item -Force (Join-Path $PSScriptRoot 'Uninstall-APEX.ps1') (Join-Path $App 'Uninstall-APEX.ps1')

$created = [ordered]@{
    version = "$Version"; python = $Py.Exe; app = $App; venv = $Venv; bin = $Bin
    shortcuts = $null; path_entry = $null; installed = (Get-Date).ToString('s')
}

$lines = @{
    # Relative paths only: cmd reads .cmd files in the OEM code page, so a non-ASCII user name
    # in an absolute path would break them.
    'apex.cmd' = @('@echo off', '"%~dp0..\venv\Scripts\apex.exe" %*')
    'apex-shell.cmd' = @(
        '@echo off',
        'set "PATH=%~dp0;%PATH%"',
        'cd /d "%USERPROFILE%"',
        'echo APEX Blackwell Engineering Suite - type "apex --help" for every command.',
        'echo Read-only first steps: apex discover, apex applied, apex windows audit, apex dashboard',
        'echo.')
    'apex-restore.cmd' = @(
        '@echo off',
        'echo Restoring stock GPU clocks and the CPU power scheme, then listing anything still applied.',
        'call "%~dp0apex.cmd" recover',
        'call "%~dp0apex.cmd" restore',
        'echo.',
        'call "%~dp0apex.cmd" applied',
        'echo.',
        'pause')
}
foreach ($name in $lines.Keys) {
    Set-Content -Path (Join-Path $Bin $name) -Value $lines[$name] -Encoding ASCII
}

# ------------------------------------------------------------------ shortcuts
function New-Shortcut([string]$Name, [string]$Target, [string]$Arguments, [string]$Description, [switch]$Admin) {
    $path = Join-Path $Menu "$Name.lnk"
    $ws = New-Object -ComObject WScript.Shell
    $lnk = $ws.CreateShortcut($path)
    $lnk.TargetPath = $Target
    $lnk.Arguments = $Arguments
    $lnk.WorkingDirectory = $env:USERPROFILE
    $lnk.Description = $Description
    $lnk.Save()
    if ($Admin) {
        # LinkFlags bit RunAsUser (0x2000): byte 0x15, bit 0x20. Windows then asks UAC on launch.
        $bytes = [IO.File]::ReadAllBytes($path)
        $bytes[0x15] = $bytes[0x15] -bor 0x20
        [IO.File]::WriteAllBytes($path, $bytes)
    }
    return $path
}

if (-not $NoShortcuts) {
    New-Item -ItemType Directory -Force -Path $Menu | Out-Null
    $cmd = Join-Path $env:SystemRoot 'System32\cmd.exe'
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shell = Join-Path $Bin 'apex-shell.cmd'
    $made = @(
        (New-Shortcut 'APEX Dashboard' $ApexExe 'dashboard' 'Live GPU/CPU telemetry in your browser (local only)'),
        (New-Shortcut 'APEX Command Prompt' $cmd "/k `"$shell`"" 'A prompt with the apex command; read-only commands need no admin'),
        (New-Shortcut 'APEX Command Prompt (administrator)' $cmd "/k `"$shell`"" 'For apply/optimize/restore: NVML clock changes need admin' -Admin),
        (New-Shortcut 'APEX Restore stock settings' (Join-Path $Bin 'apex-restore.cmd') '' 'Undo APEX GPU/CPU changes and list anything still applied' -Admin),
        (New-Shortcut 'APEX Hardware diagnostics' (Join-Path $App 'diagnostics\Run-Diagnostics.cmd') '' 'Read-only diagnostic report (zip on your Desktop)' -Admin),
        (New-Shortcut 'APEX folder' (Join-Path $env:SystemRoot 'explorer.exe') "`"$Root`"" 'Install, docs, examples and results'),
        (New-Shortcut 'Uninstall APEX' $ps "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $App 'Uninstall-APEX.ps1')`"" 'Removes the APEX install, keeps your results')
    )
    $created.shortcuts = $Menu
    Say "Start Menu shortcuts: $Menu ($($made.Count))"
}

# ------------------------------------------------------------------ PATH
if (-not $NoPath) {
    # Read and write HKCU\Environment directly with DoNotExpandEnvironmentNames, so %VARS% in your
    # PATH stay unexpanded and the value keeps its REG_EXPAND_SZ type.
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment', $true)
    try {
        $raw = [string]$key.GetValue('Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        $parts = @($raw.Split(';') | Where-Object { $_ -ne '' })
        if ($parts -notcontains $Bin) {
            $key.SetValue('Path', (($parts + $Bin) -join ';'), [Microsoft.Win32.RegistryValueKind]::ExpandString)
            $created.path_entry = $Bin
            Say "Added $Bin to your user PATH (new terminals see 'apex')."
        } else {
            $created.path_entry = $Bin
        }
    } finally {
        $key.Close()
    }
    # Setting a variable through .NET broadcasts WM_SETTINGCHANGE, so Explorer picks up the PATH too.
    [Environment]::SetEnvironmentVariable('APEX_HOME', $App, 'User')
}

$created | ConvertTo-Json | Set-Content -Path (Join-Path $App 'install.json') -Encoding UTF8

Say ''
Say "Done: apex $Version for $env:USERNAME. Nothing on the system was tuned."
Say ''
Say 'Next (all read-only):'
Say '  1. Start menu > APEX Hardware diagnostics   (send the zip it puts on your Desktop)'
Say '  2. apex discover        hardware report and findings'
Say '  3. apex windows audit   Windows/Lenovo settings that cost performance, with evidence'
Say '  4. apex dashboard       live telemetry'
Say 'Optional, elevated: apex recovery install  (logon task that undoes APEX changes left by a crash or power loss)'
