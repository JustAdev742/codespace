# Sets up a private, local Jarvis on Windows: localdive (voice, mouse, keyboard) with a
# British voice, a Jarvis manner, and the strongest brain this PC can hold.
#
#   powershell -ExecutionPolicy Bypass -File setup.ps1            look, ask, then install
#   powershell -ExecutionPolicy Bypass -File setup.ps1 -PlanOnly  only show the plan
#
# Nothing is downloaded before you type yes. Works in Windows PowerShell 5.1 and PowerShell 7.
# Keep this file ASCII: 5.1 misreads anything else.

[CmdletBinding()]
param(
    [switch]$PlanOnly,
    # How Jarvis addresses you, for example -CallMe "boss". Empty: no form of address.
    [ValidateLength(0, 40)][string]$CallMe = "",
    [ValidateLength(0, 40)][string]$WakeWord = "hey jarvis",
    [ValidateSet("auto", "small", "glimmer")][string]$Brain = "auto",
    [string]$InstallDir = "",
    # For a Windows that gives every program administrator rights. Jarvis then has them too.
    [switch]$AllowAdmin,
    # Write the settings here instead of localdive's own folder. For tests, with -PlanOnly.
    [string]$ConfigDir = "",
    # Pretend to be another PC. For tests, with -PlanOnly.
    [double]$RamGB = -1,
    [double]$GpuGB = -1,
    [double]$FreeGB = -1
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version 2.0

# One exact commit, so a later change to localdive cannot arrive unreviewed.
$LocaldiveCommit = "8f13447e25ca090c733f2b4fd366f97c43bf4fce"
$LocaldiveUrl = "https://github.com/EschatiaLabs/localdive/archive/$LocaldiveCommit.zip"
$GlimmerRepo = "https://huggingface.co/ISTA-DASLab/Muse-Glimmer-1.5-30B-GSQ-RCO-GGUF"
$BrainPort = 18080

# Sizes in GB (10^9 bytes), from the model card. Card is what sits on the graphics card.
$Glimmer = @{
    "IQ2_XS"  = @{ File = "Muse-Glimmer-1.5-30B-GSQ-RCO-IQ2_XS.gguf"; Download = 10.99; Card = 8.30 }
    "IQ3_XXS" = @{ File = "Muse-Glimmer-1.5-30B-GSQ-RCO-IQ3_XXS.gguf"; Download = 12.63; Card = 9.94 }
}

function Get-Ram {
    [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB, 1)
}

# Graphics memory of the largest NVIDIA card. Other makes count as 0: the big brain has
# only been reported working on NVIDIA cards, so they get the small one.
function Get-NvidiaMemory {
    $tool = Get-Command nvidia-smi -ErrorAction SilentlyContinue
    if (-not $tool) { return 0.0 }
    try { $lines = & $tool.Source --query-gpu=memory.total --format=csv,noheader,nounits 2>$null }
    catch { return 0.0 }
    $best = 0.0
    foreach ($line in @($lines)) {
        $mib = 0.0
        if ([double]::TryParse("$line".Trim(), [ref]$mib) -and $mib -gt $best) { $best = $mib }
    }
    [math]::Round($best / 1024, 1)
}

function Test-Admin {
    $me = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
    $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function Get-FreeSpace([string]$Path) {
    $root = [IO.Path]::GetPathRoot($Path)
    [math]::Round(([IO.DriveInfo]$root).AvailableFreeSpace / 1e9, 1)
}

# Cards and RAM report a little under their label: a 12 GB card shows 11.9 or less.
function Select-Brain([string]$Wanted, [double]$Ram, [double]$Gpu, [double]$Free) {
    $small = @{ Name = "small"; Build = ""; Why = "" }
    if ($Wanted -eq "small") { $small.Why = "You asked for the small brain."; return $small }
    if ($Gpu -lt 11.5) {
        $small.Why = "Glimmer needs an NVIDIA card with 12 GB. This PC has $Gpu GB it can use."
        return $small
    }
    if ($Ram -lt 15) {
        $small.Why = "Glimmer needs 16 GB of RAM beside the card. This PC has $Ram GB."
        return $small
    }
    $build = if ($Gpu -ge 19.5) { "IQ3_XXS" } else { "IQ2_XS" }
    $needed = [math]::Ceiling($Glimmer[$build].Download + 12)
    if ($Free -lt $needed) {
        $small.Why = "Glimmer needs about $needed GB of free disk space. This PC has $Free GB."
        return $small
    }
    $why = if ($Gpu -lt 15.5) {
        "Glimmer fits, but fills most of the card. Clicking may be slower."
    } else { "Glimmer and the clicking models should fit on the card together." }
    @{ Name = "glimmer"; Build = $build; Why = $why }
}

function ConvertTo-TomlString([string]$Text) {
    $clean = $Text -replace '[\x00-\x1f\x7f]', ' '
    '"' + $clean.Replace('\', '\\').Replace('"', '\"') + '"'
}

function New-Settings([hashtable]$Choice, [string]$Name, [string]$Phrase) {
    $manner = "Your name is Jarvis. Speak calm, polite British English with dry wit. " +
        "Keep spoken answers to one or two short sentences. Say so when you do not know."
    if ($Name.Trim()) { $manner += " Address the user as $($Name.Trim())." }
    $lines = @(
        '# Written by Jarvis setup. Edit it with: localdive config edit'
        'profile = "tiny"'
        "instructions = $(ConvertTo-TomlString $manner)"
        '# Keep this false: Jarvis then asks before it sends, deletes, buys or installs.'
        'allow_risky = false'
        ''
        '[listen]'
        'mode = "always"'
        "wake_word = $(ConvertTo-TomlString $Phrase.Trim())"
        ''
        '[reply]'
        'voice = true'
        'model = "tts-kokoro-en"'
        'voice_name = "bm_george"'
    )
    if ($Choice.Name -eq "glimmer") {
        $lines += @(
            ''
            '[brain]'
            'runtime = "llama.cpp"'
            'model = "muse-glimmer-1.5"'
            "base_url = `"http://127.0.0.1:$BrainPort/v1`""
            'vision = false'
            'context = 16384'
            'timeout = 120.0'
            ''
            '# Without this the big brain would also decide every click, which is slow.'
            '[decider]'
            'runtime = "ollama"'
            'model = "qwen3.5:2b"'
        )
    }
    ($lines -join "`n") + "`n"
}

# Windows PowerShell's own UTF-8 adds a mark that the settings reader rejects.
function Write-TextFile([string]$Path, [string]$Text) {
    $folder = Split-Path -Parent $Path
    if (-not (Test-Path -LiteralPath $folder)) { New-Item -ItemType Directory -Path $folder | Out-Null }
    [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding $false))
}

function New-StartScript([hashtable]$Choice, [string]$Folder) {
    $head = @(
        '# Starts Jarvis. Say the wake phrase, or press Ctrl+Alt+L to type. Escape twice stops it.'
        '$ErrorActionPreference = "Stop"'
    )
    if ($Choice.Name -ne "glimmer") { return (($head + 'localdive up') -join "`r`n") + "`r`n" }
    $model = (Join-Path $Folder $Glimmer[$Choice.Build].File).Replace("'", "''")
    $body = @(
        "`$model = '$model'"
        "`$url = 'http://127.0.0.1:$BrainPort/health'"
        '# 127.0.0.1 keeps the brain reachable from this PC only.'
        '$options = @("-m", "`"$model`"", "--alias", "muse-glimmer-1.5", "-ngl", "99", "-c", "16384",'
        "    `"--jinja`", `"--host`", `"127.0.0.1`", `"--port`", `"$BrainPort`")"
        '$brain = Start-Process llama-server -ArgumentList $options -WindowStyle Hidden -PassThru'
        'try {'
        '    Write-Host "Waking the brain. The first time can take a few minutes."'
        '    $ready = $false'
        '    for ($i = 0; $i -lt 300 -and -not $ready; $i++) {'
        '        if ($brain.HasExited) { throw "The brain stopped while loading. Run setup.ps1 -Brain small to use the small one." }'
        '        try { $ready = (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 }'
        '        catch { Start-Sleep -Seconds 1 }'
        '    }'
        '    if (-not $ready) { throw "The brain did not answer within its time limit." }'
        '    localdive up'
        '} finally {'
        '    if (-not $brain.HasExited) { Stop-Process -Id $brain.Id }'
        '}'
    )
    (($head + $body) -join "`r`n") + "`r`n"
}

function Invoke-Step([string]$What, [scriptblock]$Do) {
    Write-Host ""
    Write-Host "== $What"
    $global:LASTEXITCODE = 0
    & $Do
    if ($LASTEXITCODE -ne 0) { throw "$What failed (code $LASTEXITCODE). Run setup again: it continues where it stopped." }
}

function Update-Path {
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
        [Environment]::GetEnvironmentVariable("Path", "User") + ";" + (Join-Path $HOME ".local\bin")
}

function Install-Tool([string]$Command, [string]$Id) {
    if (Get-Command $Command -ErrorAction SilentlyContinue) { Write-Host "$Command is already here."; return }
    winget install --id $Id --exact --source winget --accept-source-agreements --accept-package-agreements
    Update-Path
    if (-not (Get-Command $Command -ErrorAction SilentlyContinue)) {
        throw "$Id was installed but $Command is not found yet. Open a new PowerShell window and run setup again."
    }
}

# Hugging Face keeps a small text file with the size and SHA-256 of every large file. Checking
# against it catches a broken download. It does not prove who made the model.
function Get-Model([string]$File, [string]$Folder) {
    $target = Join-Path $Folder $File
    $part = "$target.part"
    $pointer = (Invoke-WebRequest "$GlimmerRepo/raw/main/$File" -UseBasicParsing).Content
    if ($pointer -is [byte[]]) { $pointer = [Text.Encoding]::ASCII.GetString($pointer) }
    if ($pointer -notmatch 'sha256:([0-9a-f]{64})') { throw "No checksum was found for $File, so it was not downloaded." }
    $expected = $Matches[1]
    $size = if ($pointer -match '(?m)^size (\d+)') { [long]$Matches[1] } else { -1 }
    if (Test-Path -LiteralPath $target) {
        if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -eq $expected) { Write-Host "$File is already here."; return }
        Remove-Item -LiteralPath $target
    }
    if (-not (Test-Path -LiteralPath $Folder)) { New-Item -ItemType Directory -Path $Folder | Out-Null }
    # A finished part has nothing left to fetch, and asking for more is an error.
    if (-not (Test-Path -LiteralPath $part) -or (Get-Item -LiteralPath $part).Length -ne $size) {
        curl.exe --fail --location --continue-at - --output $part "$GlimmerRepo/resolve/main/$File"
        if ($LASTEXITCODE -ne 0) { return }
    }
    if ((Get-FileHash -LiteralPath $part -Algorithm SHA256).Hash -ne $expected) {
        Remove-Item -LiteralPath $part
        throw "$File did not match its checksum and was removed. Run setup again."
    }
    Move-Item -LiteralPath $part -Destination $target
}

# --- the plan -------------------------------------------------------------------------------

if (-not $PlanOnly -and ($ConfigDir -or $RamGB -ge 0 -or $GpuGB -ge 0 -or $FreeGB -ge 0)) {
    throw "-ConfigDir, -RamGB, -GpuGB and -FreeGB are only for -PlanOnly."
}
if (-not $InstallDir) { $InstallDir = Join-Path $env:LOCALAPPDATA "Jarvis" }
$InstallDir = [IO.Path]::GetFullPath($InstallDir)
if ($RamGB -lt 0) { $RamGB = Get-Ram }
if ($GpuGB -lt 0) { $GpuGB = Get-NvidiaMemory }
if ($FreeGB -lt 0) { $FreeGB = Get-FreeSpace $InstallDir }

$choice = Select-Brain $Brain $RamGB $GpuGB $FreeGB
if ($Brain -eq "glimmer" -and $choice.Name -ne "glimmer") { throw $choice.Why }
$settings = New-Settings $choice $CallMe $WakeWord
$start = New-StartScript $choice $InstallDir

Write-Host "This PC: $RamGB GB of RAM, $GpuGB GB on an NVIDIA card, $FreeGB GB of free disk space."
Write-Host "Brain:   $($choice.Name) $($choice.Build)"
Write-Host "Why:     $($choice.Why)"
Write-Host ""
Write-Host "Setup would download and install:"
Write-Host "  - Ollama and uv, from winget, if they are missing"
Write-Host "  - localdive 0.3.0, from github.com/EschatiaLabs/localdive (commit $($LocaldiveCommit.Substring(0, 7)))"
Write-Host "  - qwen3.5:2b and deixis-0.8b, from ollama.com (about 3.4 GB)"
Write-Host "  - speech models with the George voice, from github.com/k2-fsa/sherpa-onnx (about 0.2 GB)"
if ($choice.Name -eq "glimmer") {
    Write-Host "  - llama.cpp, from winget, if it is missing"
    Write-Host "  - Muse Glimmer 1.5 $($choice.Build), from huggingface.co ($($Glimmer[$choice.Build].Download) GB)"
}
Write-Host ""
Write-Host "Jarvis will be able to hear the microphone, see the screen, and use the mouse and keyboard."

$admin = Test-Admin
if ($admin) {
    Write-Host ""
    Write-Host "Careful: this window has administrator rights, and Jarvis started from it has them too."
    Write-Host "A mistake, or text on a web page that tricks it, could then change anything on this PC."
}

if ($PlanOnly) {
    if ($ConfigDir) {
        Write-TextFile (Join-Path $ConfigDir "config.toml") $settings
        Write-TextFile (Join-Path $ConfigDir "start-jarvis.ps1") $start
    }
    Write-Host "Plan only. Nothing was installed."
    return
}

# --- the installation -----------------------------------------------------------------------

if ($admin -and -not $AllowAdmin) {
    throw "Open a normal PowerShell window, not one run as administrator. If your Windows gives every program those rights, turn User Account Control back on, or add -AllowAdmin to accept the risk."
}
if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    throw "winget is missing. Install 'App Installer' from the Microsoft Store, then run setup again."
}
if ((Read-Host "Type yes to install") -ne "yes") { Write-Host "Nothing was changed."; return }

Invoke-Step "Ollama" { Install-Tool "ollama" "Ollama.Ollama" }
Invoke-Step "uv" { Install-Tool "uv" "astral-sh.uv" }
Invoke-Step "localdive" { uv tool install --python 3.12 --force "localdive[all] @ $LocaldiveUrl" }
Update-Path

Invoke-Step "Ollama is running" {
    for ($i = 0; $i -lt 30; $i++) {
        try { Invoke-WebRequest "http://127.0.0.1:11434/api/version" -UseBasicParsing -TimeoutSec 2 | Out-Null; return }
        catch { if ($i -eq 0) { Start-Process ollama -ArgumentList "serve" -WindowStyle Hidden }; Start-Sleep -Seconds 1 }
    }
    throw "Ollama did not start. Open the Ollama app, then run setup again."
}

$configFile = "$(localdive config path)".Trim()
if (Test-Path -LiteralPath $configFile) {
    $backup = "$configFile.before-jarvis-$(Get-Date -Format yyyyMMdd-HHmmss)"
    Copy-Item -LiteralPath $configFile -Destination $backup
    Write-Host "Your old settings are kept in $backup"
}
Invoke-Step "Models for clicking" { localdive models pull tiny }
if ($choice.Name -eq "glimmer") {
    Invoke-Step "llama.cpp" { Install-Tool "llama-server" "ggml.llamacpp" }
    Invoke-Step "Muse Glimmer 1.5" { Get-Model $Glimmer[$choice.Build].File $InstallDir }
}
Write-TextFile $configFile $settings
Invoke-Step "Voice" { localdive models pull voice }
$startFile = Join-Path $InstallDir "start-jarvis.ps1"
Write-TextFile $startFile $start

Write-Host ""
Write-Host "== Check"
localdive doctor --voice --quick
Write-Host ""
Write-Host "Done. Start Jarvis with:"
Write-Host "  powershell -ExecutionPolicy Bypass -File `"$startFile`""
