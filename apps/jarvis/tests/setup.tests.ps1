# Tests setup.ps1 without installing anything. Run from any folder, in PowerShell 5.1 or 7:
#   powershell -ExecutionPolicy Bypass -File tests/setup.tests.ps1
$ErrorActionPreference = "Stop"
$setup = Join-Path (Split-Path -Parent $PSScriptRoot) "setup.ps1"
$work = Join-Path ([IO.Path]::GetTempPath()) ("jarvis-test-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $work | Out-Null
$script:failed = 0

function Check([string]$What, [bool]$Ok) {
    if ($Ok) { Write-Host "ok    $What" } else { Write-Host "FAIL  $What"; $script:failed++ }
}
function Plan([string]$Name, [hashtable]$More) {
    $folder = Join-Path $work $Name
    & $setup -PlanOnly -ConfigDir $folder -InstallDir (Join-Path $work "it's here") @More 6>$null | Out-Null
    @{ Config = [IO.File]::ReadAllText((Join-Path $folder "config.toml"))
       Bytes = [IO.File]::ReadAllBytes((Join-Path $folder "config.toml"))
       Start = [IO.File]::ReadAllText((Join-Path $folder "start-jarvis.ps1")) }
}
function Throws([scriptblock]$Do) { try { & $Do 6>$null | Out-Null; $false } catch { $true } }

# Which brain each PC gets.
$cases = @(
    @{ Name = "no-card"; Ram = 16; Gpu = 0; Free = 200; Want = "" }
    @{ Name = "card-8"; Ram = 32; Gpu = 8; Free = 200; Want = "" }
    @{ Name = "card-12"; Ram = 15.8; Gpu = 11.9; Free = 200; Want = "IQ2_XS" }
    @{ Name = "card-16"; Ram = 32; Gpu = 15.9; Free = 200; Want = "IQ2_XS" }
    @{ Name = "card-24"; Ram = 32; Gpu = 23.9; Free = 200; Want = "IQ3_XXS" }
    @{ Name = "little-ram"; Ram = 7.9; Gpu = 11.9; Free = 200; Want = "" }
    @{ Name = "full-disk"; Ram = 32; Gpu = 23.9; Free = 10; Want = "" }
)
foreach ($c in $cases) {
    $p = Plan $c.Name @{ RamGB = $c.Ram; GpuGB = $c.Gpu; FreeGB = $c.Free }
    if ($c.Want) {
        Check "$($c.Name): Glimmer $($c.Want)" ($p.Start.Contains("RCO-$($c.Want).gguf") -and $p.Config.Contains('muse-glimmer-1.5'))
        Check "$($c.Name): a small model decides the clicks" ($p.Config -match '(?s)\[decider\]\s+runtime = "ollama"')
        Check "$($c.Name): the brain listens on this PC only" ($p.Start.Contains('"--host", "127.0.0.1"'))
    } else {
        Check "$($c.Name): small brain" (-not $p.Config.Contains("[brain]") -and -not $p.Start.Contains("llama-server"))
    }
    Check "$($c.Name): asks before risky actions" ($p.Config.Contains("allow_risky = false"))
    Check "$($c.Name): no byte order mark" ($p.Bytes[0] -ne 0xEF)
    $errors = $null
    [Management.Automation.Language.Parser]::ParseInput($p.Start, [ref]$null, [ref]$errors) | Out-Null
    Check "$($c.Name): the start script is valid" ($errors.Count -eq 0)
}
Plan "odd-name" @{ RamGB = 16; GpuGB = 0; FreeGB = 200; CallMe = 'a"b\c'; WakeWord = "" } | Out-Null
Check "a wish that cannot be met stops setup" (Throws { & $setup -PlanOnly -Brain glimmer -RamGB 16 -GpuGB 0 -FreeGB 200 })
Check "test switches do not work in a real installation" (Throws { & $setup -GpuGB 24 })

# Setup stops in a window with administrator rights, unless the user accepts that. Without the
# switch it ends before its first question, so this installs nothing.
$me = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if ($me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $message = ""
    try { & $setup -Brain small 6>$null | Out-Null } catch { $message = "$_" }
    Check "administrator rights stop setup" ($message -match "AllowAdmin")
    $plan = (& $setup -PlanOnly -Brain small 6>&1 | Out-String)
    Check "the plan warns about administrator rights" ($plan -match "has administrator rights")
}

# Every settings file has to be readable, and hold only what localdive knows.
python (Join-Path $PSScriptRoot "check_settings.py") $work
Check "the settings files are valid" ($LASTEXITCODE -eq 0)

# Downloads, against a small local server that stands in for Hugging Face.
$ast = [Management.Automation.Language.Parser]::ParseFile($setup, [ref]$null, [ref]$null)
$found = $ast.Find({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq "Get-Model" }, $true)
. ([scriptblock]::Create($found.Extent.Text))
$site = Join-Path $work "site"
foreach ($d in "raw/main", "resolve/main") { New-Item -ItemType Directory -Path (Join-Path $site $d) -Force | Out-Null }
foreach ($name in "good.gguf", "bad.gguf", "unlisted.gguf") {
    [IO.File]::WriteAllText((Join-Path $site "resolve/main/$name"), "model $name")
    $hash = (Get-FileHash (Join-Path $site "resolve/main/$name") -Algorithm SHA256).Hash.ToLower()
    if ($name -eq "bad.gguf") { $hash = "0" * 64 }
    $text = if ($name -eq "unlisted.gguf") { "not a pointer" } else { "version x`noid sha256:$hash`nsize $("model $name".Length)`n" }
    [IO.File]::WriteAllText((Join-Path $site "raw/main/$name"), $text)
}
$port = 18971
$GlimmerRepo = "http://127.0.0.1:$port"
$server = Start-Process python -ArgumentList "-m", "http.server", "$port", "--bind", "127.0.0.1", "--directory", "`"$site`"" -PassThru -WindowStyle Hidden
try {
    for ($i = 0; $i -lt 30; $i++) { try { Invoke-WebRequest $GlimmerRepo -UseBasicParsing -TimeoutSec 2 | Out-Null; break } catch { Start-Sleep -Milliseconds 500 } }
    $models = Join-Path $work "models"
    Get-Model "good.gguf" $models
    Check "a good download is kept" (Test-Path (Join-Path $models "good.gguf"))
    [IO.File]::WriteAllText((Join-Path $models "good.gguf.part"), "model good.gguf"); Remove-Item (Join-Path $models "good.gguf")
    Get-Model "good.gguf" $models
    Check "a finished part is used" (Test-Path (Join-Path $models "good.gguf"))
    Check "a wrong checksum is refused" (Throws { Get-Model "bad.gguf" $models })
    Check "a refused file is removed" (-not (Test-Path (Join-Path $models "bad.gguf*")))
    Check "a file without a checksum is refused" (Throws { Get-Model "unlisted.gguf" $models })
} finally { Stop-Process -Id $server.Id }

Remove-Item -Recurse -Force $work
if ($script:failed) { Write-Host "$($script:failed) failed"; exit 1 }
Write-Host "All passed"
exit 0
