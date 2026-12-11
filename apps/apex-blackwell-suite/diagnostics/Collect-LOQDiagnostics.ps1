<#
.SYNOPSIS
  APEX Blackwell Engineering Suite - hardware diagnostic (READ-ONLY).

.DESCRIPTION
  Collects everything needed to identify this exact laptop, GPU, VBIOS and
  firmware configuration. It changes nothing:

    * WMI/CIM and registry reads only.
    * nvidia-smi query mode only (-q). No -pl, -lgc, -ac or any setter.
    * Lenovo firmware WMI: lists classes and methods (metadata), reads data
      classes, and calls ONLY getter methods from a fixed allow-list
      (names starting Get / Is / GPU_Get). No Set method is ever invoked.
    * No driver is loaded and nothing is installed.

  Serial numbers and UUIDs are replaced with "REDACTED" unless -NoRedact.
  Output: a folder and a .zip on your Desktop. Run as Administrator for the
  Lenovo WMI section and Secure Boot / test-signing status.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File .\Collect-LOQDiagnostics.ps1
#>
[CmdletBinding()]
param(
    [string]$OutputRoot = [Environment]::GetFolderPath('Desktop'),
    [switch]$NoRedact,
    [switch]$JsonOnly
)

$ErrorActionPreference = 'SilentlyContinue'
$CollectorVersion = '2.0.0'
$Redact = -not $NoRedact
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$OutDir = Join-Path $OutputRoot "LOQ-Diagnostics-$stamp"
New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
$Errors = New-Object System.Collections.ArrayList

function Note-Error([string]$where, $err) {
    $msg = if ($err.Exception) { $err.Exception.Message } else { "$err" }
    [void]$Errors.Add(("{0}: {1}" -f $where, $msg.Trim()))
}

function R([object]$value) {
    if ($Redact -and $null -ne $value -and "$value".Trim() -ne '') { return 'REDACTED' }
    return $value
}

function Safe([string]$where, [scriptblock]$block) {
    try { return & $block } catch { Note-Error $where $_; return $null }
}

$isAdmin = $false
try {
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
        [Security.Principal.WindowsBuiltInRole]::Administrator)
} catch { Note-Error 'admin check' $_ }

Write-Host "APEX Blackwell diagnostic $CollectorVersion (read-only). Admin: $isAdmin"

# ---------------------------------------------------------------- system
$cs  = Safe 'Win32_ComputerSystem' { Get-CimInstance Win32_ComputerSystem }
$csp = Safe 'Win32_ComputerSystemProduct' { Get-CimInstance Win32_ComputerSystemProduct }
$bios = Safe 'Win32_BIOS' { Get-CimInstance Win32_BIOS }
$bb  = Safe 'Win32_BaseBoard' { Get-CimInstance Win32_BaseBoard }
$os  = Safe 'Win32_OperatingSystem' { Get-CimInstance Win32_OperatingSystem }
$cpu = Safe 'Win32_Processor' { Get-CimInstance Win32_Processor | Select-Object -First 1 }

$system = [ordered]@{
    manufacturer   = $cs.Manufacturer
    machine_type_model = $cs.Model            # Lenovo MTM, e.g. 83TNxxxxxx
    system_family  = $cs.SystemFamily
    product_version = $csp.Version            # marketing name, e.g. "LOQ 15AHP11"
    sku            = $cs.SystemSKUNumber
    serial         = R $csp.IdentifyingNumber
    uuid           = R $csp.UUID
}
$biosInfo = [ordered]@{
    vendor        = $bios.Manufacturer
    version       = $bios.SMBIOSBIOSVersion
    release_date  = if ($bios.ReleaseDate) { $bios.ReleaseDate.ToString('yyyy-MM-dd') } else { $null }
    bios_major_minor = "$($bios.SystemBiosMajorVersion).$($bios.SystemBiosMinorVersion)"
    embedded_controller_version = "$($bios.EmbeddedControllerMajorVersion).$($bios.EmbeddedControllerMinorVersion)"
    smbios_version = "$($bios.SMBIOSMajorVersion).$($bios.SMBIOSMinorVersion)"
}
$board = [ordered]@{ manufacturer = $bb.Manufacturer; product = $bb.Product; version = $bb.Version; serial = R $bb.SerialNumber }
$cpuInfo = [ordered]@{
    name = $cpu.Name; cores = $cpu.NumberOfCores; threads = $cpu.NumberOfLogicalProcessors
    max_clock_mhz = $cpu.MaxClockSpeed; l2_kb = $cpu.L2CacheSize; l3_kb = $cpu.L3CacheSize
}
$osInfo = [ordered]@{ caption = $os.Caption; version = $os.Version; build = $os.BuildNumber; ps_version = "$($PSVersionTable.PSVersion)" }

# ---------------------------------------------------------------- memory
$mods = @(Safe 'Win32_PhysicalMemory' { Get-CimInstance Win32_PhysicalMemory })
$arr  = Safe 'Win32_PhysicalMemoryArray' { Get-CimInstance Win32_PhysicalMemoryArray | Select-Object -First 1 }
$modList = @($mods | Where-Object { $_ } | ForEach-Object {
    [ordered]@{ locator = $_.DeviceLocator; bank = $_.BankLabel; capacity_gb = [math]::Round($_.Capacity / 1GB, 1)
                speed_mts = $_.Speed; configured_speed_mts = $_.ConfiguredClockSpeed
                manufacturer = $_.Manufacturer; part_number = "$($_.PartNumber)".Trim()
                smbios_memory_type = $_.SMBIOSMemoryType      # 34 = DDR5
                form_factor = $_.FormFactor                   # 12 = SODIMM
                configured_voltage_mv = $_.ConfiguredVoltage; data_width = $_.DataWidth }
})
$assessment = switch ($modList.Count) {
    0 { 'unknown' }
    1 { 'SINGLE-CHANNEL: one SODIMM installed. The second slot is empty; a matching module doubles CPU memory bandwidth (helps CPU-bound games and the iGPU).' }
    default { 'dual-channel (two or more modules installed)' }
}
$memory = [ordered]@{
    modules = $modList
    total_gb = [math]::Round((($mods | Measure-Object Capacity -Sum).Sum) / 1GB, 1)
    slots_total = $arr.MemoryDevices
    channel_assessment = $assessment
}

# ---------------------------------------------------------------- security
$security = [ordered]@{
    secure_boot = Safe 'Confirm-SecureBootUEFI' { Confirm-SecureBootUEFI }
    testsigning = $null
    nointegritychecks = $null
    device_guard = Safe 'DeviceGuard' {
        $dg = Get-CimInstance -Namespace root\Microsoft\Windows\DeviceGuard -ClassName Win32_DeviceGuard
        [ordered]@{ vbs_status = $dg.VirtualizationBasedSecurityStatus; services_running = $dg.SecurityServicesRunning }
    }
}
if ($isAdmin) {
    $bcd = Safe 'bcdedit' { & bcdedit /enum '{current}' 2>$null | Out-String }
    if ($bcd) {
        $security.testsigning = [bool]($bcd -match '(?im)^\s*testsigning\s+Yes')
        $security.nointegritychecks = [bool]($bcd -match '(?im)^\s*nointegritychecks\s+Yes')
    }
}

# ---------------------------------------------------------------- GPUs
function Parse-PnpId([string]$id) {
    $o = [ordered]@{ vendor_id = $null; device_id = $null; subsystem_id = $null; revision = $null }
    if ($id -match 'VEN_([0-9A-F]{4})') { $o.vendor_id = "0x$($Matches[1])" }
    if ($id -match 'DEV_([0-9A-F]{4})') { $o.device_id = "0x$($Matches[1])" }
    if ($id -match 'SUBSYS_([0-9A-F]{8})') { $o.subsystem_id = "0x$($Matches[1])" }
    if ($id -match 'REV_([0-9A-F]{2})') { $o.revision = "0x$($Matches[1])" }
    return $o
}

$gpus = @(Safe 'Win32_VideoController' { Get-CimInstance Win32_VideoController } | Where-Object { $_ } | ForEach-Object {
    $ids = Parse-PnpId $_.PNPDeviceID
    [ordered]@{
        name = $_.Name; pnp_device_id = $_.PNPDeviceID; ids = $ids
        driver_version = $_.DriverVersion
        driver_date = if ($_.DriverDate) { $_.DriverDate.ToString('yyyy-MM-dd') } else { $null }
        status = $_.Status; availability = $_.Availability
        current_resolution = if ($_.CurrentHorizontalResolution) { "$($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution)@$($_.CurrentRefreshRate)" } else { $null }
        video_processor = $_.VideoProcessor
    }
})

# Display adapters' registry entries: VBIOS string, memory size, chip type.
$displayClass = 'HKLM:\SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}'
$regAdapters = @(Safe 'display-class-registry' {
    Get-ChildItem $displayClass | Where-Object { $_.PSChildName -match '^\d{4}$' } | ForEach-Object {
        $p = Get-ItemProperty $_.PSPath
        $biosString = $p.'HardwareInformation.BiosString'
        if ($biosString -is [byte[]]) { $biosString = [Text.Encoding]::Unicode.GetString($biosString).TrimEnd([char]0) }
        $mem = $p.'HardwareInformation.qwMemorySize'
        [ordered]@{
            key = $_.PSChildName; driver_desc = $p.DriverDesc; provider = $p.ProviderName
            driver_version = $p.DriverVersion; matching_device_id = $p.MatchingDeviceId
            bios_string = $biosString
            chip_type = $(if ($p.'HardwareInformation.ChipType' -is [byte[]]) { [Text.Encoding]::Unicode.GetString($p.'HardwareInformation.ChipType').TrimEnd([char]0) } else { $p.'HardwareInformation.ChipType' })
            memory_bytes = $mem
        }
    }
})

# NVIDIA and NVIDIA-platform devices (incl. NVPCF, the Dynamic Boost controller).
$pnpNvidia = @(Safe 'Get-PnpDevice' {
    Get-PnpDevice -PresentOnly | Where-Object { $_.InstanceId -match 'VEN_10DE|NVDA|NVPCF' -or $_.FriendlyName -match 'NVIDIA' } |
        ForEach-Object { [ordered]@{ name = $_.FriendlyName; class = $_.Class; status = "$($_.Status)"; instance_id = $_.InstanceId } }
})

$pciLink = $null
$nvGpu = $gpus | Where-Object { $_.ids.vendor_id -eq '0x10DE' } | Select-Object -First 1
if ($nvGpu) {
    $pciLink = Safe 'pci-link' {
        $keys = 'DEVPKEY_PciDevice_CurrentLinkSpeed','DEVPKEY_PciDevice_CurrentLinkWidth','DEVPKEY_PciDevice_MaxLinkSpeed','DEVPKEY_PciDevice_MaxLinkWidth','DEVPKEY_Device_LocationInfo','DEVPKEY_Device_DriverVersion'
        $o = [ordered]@{}
        Get-PnpDeviceProperty -InstanceId $nvGpu.pnp_device_id -KeyName $keys | ForEach-Object { $o[$_.KeyName -replace 'DEVPKEY_(PciDevice|Device)_', ''] = $_.Data }
        $o
    }
}

# ---------------------------------------------------------------- nvidia-smi (query only)
$smi = @("$env:SystemRoot\System32\nvidia-smi.exe", "$env:ProgramFiles\NVIDIA Corporation\NVSMI\nvidia-smi.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
$nvsmi = [ordered]@{ path = $smi }
if ($smi) {
    $fields = 'name,pci.device_id,pci.sub_device_id,vbios_version,driver_version,pstate,power.draw,power.limit,enforced.power.limit,power.default_limit,power.min_limit,power.max_limit,clocks.gr,clocks.mem,clocks.max.graphics,clocks.max.memory,temperature.gpu,pcie.link.gen.current,pcie.link.gen.max,pcie.link.width.current,pcie.link.width.max,memory.total'
    $csv = Safe 'nvidia-smi query-gpu' { & $smi "--query-gpu=$fields" --format=csv 2>&1 | Out-String }
    $nvsmi.query_gpu_csv = $csv
    $xml = Safe 'nvidia-smi -q -x' { & $smi -q -x 2>&1 | Out-String }
    if ($xml) {
        if ($Redact) {
            $xml = $xml -replace '<serial>[^<]*</serial>', '<serial>REDACTED</serial>'
            $xml = $xml -replace '<uuid>[^<]*</uuid>', '<uuid>REDACTED</uuid>'
            $xml = $xml -replace '<gpu_serial>[^<]*</gpu_serial>', '<gpu_serial>REDACTED</gpu_serial>'
        }
        Set-Content -Path (Join-Path $OutDir 'nvidia-smi-q.xml') -Value $xml -Encoding UTF8
        $nvsmi.query_xml_file = 'nvidia-smi-q.xml'
    }
    $txt = Safe 'nvidia-smi -q -d' { & $smi -q -d POWER,CLOCK,PERFORMANCE,TEMPERATURE,SUPPORTED_CLOCKS,VOLTAGE 2>&1 | Out-String }
    if ($txt) {
        if ($Redact) { $txt = $txt -replace '(?im)^(\s*(Serial Number|GPU UUID)\s*:\s*).*$', '$1REDACTED' }
        Set-Content -Path (Join-Path $OutDir 'nvidia-smi-details.txt') -Value $txt -Encoding UTF8
        $nvsmi.details_file = 'nvidia-smi-details.txt'
    }
}

# ---------------------------------------------------------------- Lenovo firmware WMI (getters only)
$AllowedGetters = @{
    'LENOVO_GPU_METHOD'    = @('GPU_Get_Default_PPAB_cTGP_PowerLimit','GPU_Get_cTGP_PowerLimit','GPU_Get_PPAB_PowerLimit','GPU_Get_Temperature_Limit')
    'LENOVO_GAMEZONE_DATA' = @('IsSupportSmartFan','GetSmartFanMode','IsSupportGSync','GetGSyncStatus','IsSupportIGPUMode','GetIGPUModeStatus','IsSupportGpuOC','IsACFitForOC','GetPowerChargeMode','GetDGPUHWId','IsSupportOD','GetODStatus','GetIntelligentSubMode','GetThermalMode','GetVersion','GetFanCount','GetFanMaxSpeed','GetCPUTemp','GetGPUTemp','GetFan1Speed','GetFan2Speed')
    'LENOVO_OTHER_METHOD'  = @('GetSupportThermalMode','Get_Legion_Device_Support_Feature','Get_DGPU_Device_DIDVID')
}
$DataClasses = @('LENOVO_CAPABILITY_DATA_00','LENOVO_CAPABILITY_DATA_01','LENOVO_CAPABILITY_DATA_02','LENOVO_DISCRETE_DATA','LENOVO_DEFAULT_VALUE_IN_DIFFERENT_MODE_DATA','LENOVO_FAN_TABLE_DATA','LENOVO_INTELLIGENT_OP_LIST')

function Plain($obj) {
    if ($null -eq $obj) { return $null }
    $o = [ordered]@{}
    foreach ($p in $obj.CimInstanceProperties) {
        if ($p.Name -ne 'PSComputerName') { $o[$p.Name] = $p.Value }
    }
    return $o
}

function Out-Params($res) {
    # CimMethodResult: copy its output parameters (not ReturnValue) into a plain dictionary.
    $r = [ordered]@{}
    if ($null -eq $res) { return $r }
    if ($res.OutParameters) {
        foreach ($op in $res.OutParameters) { if ($op.Name -ne 'ReturnValue') { $r[$op.Name] = $op.Value } }
    } else {
        foreach ($p in $res.PSObject.Properties) {
            if ($p.Name -notin @('PSComputerName','ReturnValue','OutParameters')) { $r[$p.Name] = $p.Value }
        }
    }
    return $r
}

$lenovo = [ordered]@{ classes = @(); data = [ordered]@{}; getters = [ordered]@{}; feature_values = [ordered]@{} }
$classes = @(Safe 'Lenovo class list' { Get-CimClass -Namespace root/WMI -ClassName 'LENOVO_*' })
$lenovo.classes = @($classes | Where-Object { $_ } | ForEach-Object {
    [ordered]@{ name = $_.CimClassName
                methods = @($_.CimClassMethods | ForEach-Object { $_.Name })
                properties = @($_.CimClassProperties | ForEach-Object { $_.Name }) }
})
foreach ($dc in $DataClasses) {
    if ($classes.CimClassName -contains $dc) {
        $lenovo.data[$dc] = @(Safe "data $dc" { Get-CimInstance -Namespace root/WMI -ClassName $dc | ForEach-Object { Plain $_ } })
    }
}
foreach ($cls in $AllowedGetters.Keys) {
    $def = $classes | Where-Object { $_.CimClassName -eq $cls }
    if (-not $def) { continue }
    $inst = Safe "instance $cls" { Get-CimInstance -Namespace root/WMI -ClassName $cls | Select-Object -First 1 }
    if (-not $inst) { continue }
    $res = [ordered]@{}
    foreach ($m in $AllowedGetters[$cls]) {
        if ($m -notmatch '^(Get|Is|GPU_Get)') { continue }   # belt and braces: never a setter
        $md = $def.CimClassMethods | Where-Object { $_.Name -eq $m }
        if (-not $md) { continue }
        if (@($md.Parameters | Where-Object { $_.Qualifiers.Name -contains 'In' }).Count -gt 0) { continue } # needs input: skip
        $out = Safe "$cls.$m" { Invoke-CimMethod -InputObject $inst -MethodName $m }
        if ($out) { $res[$m] = Out-Params $out }
    }
    $lenovo.getters[$cls] = $res
}
# GetFeatureValue for every capability ID the firmware itself publishes (getter, one input: IDs).
$om = $classes | Where-Object { $_.CimClassName -eq 'LENOVO_OTHER_METHOD' }
if ($om -and ($om.CimClassMethods.Name -contains 'GetFeatureValue')) {
    $inst = Get-CimInstance -Namespace root/WMI -ClassName LENOVO_OTHER_METHOD | Select-Object -First 1
    $ids = @()
    foreach ($k in 'LENOVO_CAPABILITY_DATA_01','LENOVO_CAPABILITY_DATA_00') {
        if ($lenovo.data[$k]) { $ids += @($lenovo.data[$k] | ForEach-Object { $_.IDs }) }
    }
    $ptype = ($om.CimClassMethods | Where-Object { $_.Name -eq 'GetFeatureValue' }).Parameters | Where-Object { $_.Name -eq 'IDs' } | Select-Object -ExpandProperty CimType
    foreach ($id in ($ids | Where-Object { $null -ne $_ } | Sort-Object -Unique)) {
        $arg = if ("$ptype" -match 'UInt32') { [uint32]$id } else { [int32]$id }
        $v = Safe ("GetFeatureValue 0x{0:X8}" -f [uint32]$id) { Invoke-CimMethod -InputObject $inst -MethodName GetFeatureValue -Arguments @{ IDs = $arg } }
        if ($v) { $lenovo.feature_values[('0x{0:X8}' -f [uint32]$id)] = (Out-Params $v)['Value'] }
    }
}

# ---------------------------------------------------------------- power, software, events
$power = [ordered]@{
    active_scheme = Safe 'powercfg' { (& powercfg /getactivescheme 2>&1 | Out-String).Trim() }
    battery_status = Safe 'BatteryStatus' { Get-CimInstance -Namespace root/WMI -ClassName BatteryStatus | Select-Object PowerOnline, Charging, Discharging, ChargeRate, DischargeRate, Voltage, RemainingCapacity }
    battery_full_capacity = Safe 'BatteryFullChargedCapacity' { (Get-CimInstance -Namespace root/WMI -ClassName BatteryFullChargedCapacity | Select-Object -First 1).FullChargedCapacity }
    battery_design_capacity = Safe 'BatteryStaticData' { (Get-CimInstance -Namespace root/WMI -ClassName BatteryStaticData | Select-Object -First 1).DesignedCapacity }
}

$software = [ordered]@{
    lenovo_appx = @(Safe 'appx' { Get-AppxPackage -Name '*Lenovo*' | ForEach-Object { "$($_.Name) $($_.Version)" } })
    lenovo_services = @(Safe 'services' { Get-Service | Where-Object { $_.Name -match 'Lenovo|ImController|LITSSVC' } | ForEach-Object { "$($_.Name) [$($_.Status)]" } })
    msi_afterburner = (Test-Path "${env:ProgramFiles(x86)}\MSI Afterburner\MSIAfterburner.exe")
    hwinfo_running = [bool](Get-Process -Name 'HWiNFO64','HWiNFO' -ErrorAction SilentlyContinue)
    nvpwr_service = Safe 'nvpwr service' { $s = Get-Service -Name 'Nvpwr' -ErrorAction Stop; "$($s.Status)" }
    nvpwr_driver_file = (Test-Path "$env:SystemRoot\System32\drivers\Nvpwr.sys")
    nvpwr_root_cert = @(Safe 'nvpwr cert' { Get-ChildItem Cert:\LocalMachine\Root, Cert:\LocalMachine\TrustedPublisher | Where-Object { $_.Subject -like '*Nvpwr*' } | ForEach-Object { "$($_.PSParentPath -replace '.*::','') $($_.Subject) $($_.Thumbprint)" } })
}

$since = (Get-Date).AddDays(-30)
$events = [ordered]@{
    display_tdr_4101_30d = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Display'; Id = 4101; StartTime = $since } -ErrorAction SilentlyContinue).Count
    nvlddmkm_30d = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'nvlddmkm'; StartTime = $since } -ErrorAction SilentlyContinue).Count
    recent = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Display','nvlddmkm'; StartTime = $since } -MaxEvents 10 -ErrorAction SilentlyContinue |
        ForEach-Object { [ordered]@{ time = $_.TimeCreated.ToString('o'); provider = $_.ProviderName; id = $_.Id; message = (($_.Message -replace '\s+', ' ') + '').Substring(0, [Math]::Min(200, (($_.Message -replace '\s+', ' ') + '').Length)) } })
}

# ---------------------------------------------------------------- platform (APEX 2.0, all reads)
function RegValue([string]$path, [string]$name) {
    try { return (Get-ItemProperty -Path $path -Name $name -ErrorAction Stop).$name } catch { return $null }
}
function PowerSetting([string]$alias) {
    # Language-independent: the last two 0x........ values are the AC and DC indexes.
    $t = Safe "powercfg $alias" { & powercfg /q SCHEME_CURRENT SUB_PROCESSOR $alias 2>&1 | Out-String }
    if (-not $t) { return $null }
    $m = [regex]::Matches($t, '0x([0-9a-fA-F]{8})\s*$', 'Multiline')
    if ($m.Count -ge 2) { return [ordered]@{ ac = [Convert]::ToInt32($m[$m.Count-2].Groups[1].Value, 16); dc = [Convert]::ToInt32($m[$m.Count-1].Groups[1].Value, 16) } }
    return $null
}
$bar1 = $null
if ($smi) {
    $memTxt = Safe 'nvidia-smi -q -d MEMORY' { & $smi -q -d MEMORY 2>&1 | Out-String }
    if ($memTxt -match '(?s)BAR1 Memory Usage\s*\r?\n\s*Total\s*:\s*(\d+)\s*MiB') { $bar1 = [int]$Matches[1] }
}
$pmf = @(Safe 'PnP AMD platform' { Get-PnpDevice -PresentOnly | Where-Object { $_.FriendlyName -match 'Platform Management Framework|AMD PMF|AMD PPM Provisioning|AMD Power' } | ForEach-Object { "$($_.FriendlyName) [$($_.Status)]" } })
$platform = [ordered]@{
    resizable_bar = [ordered]@{
        bar1_total_mib = $bar1
        note = 'BAR1 at least as large as VRAM means Resizable BAR is active; 256 MiB means it is off.'
    }
    hags_hwschmode = RegValue 'HKLM:\SYSTEM\CurrentControlSet\Control\GraphicsDrivers' 'HwSchMode'   # 2 = on, 1 = off
    game_mode_auto = RegValue 'HKCU:\Software\Microsoft\GameBar' 'AutoGameModeEnabled'
    gpu_preferences_count = Safe 'UserGpuPreferences' { @((Get-Item 'HKCU:\Software\Microsoft\DirectX\UserGpuPreferences' -ErrorAction Stop).Property).Count }
    processor_power = [ordered]@{
        boost_mode = PowerSetting 'PERFBOOSTMODE'; max_state_pct = PowerSetting 'PROCTHROTTLEMAX'
        min_state_pct = PowerSetting 'PROCTHROTTLEMIN'; epp = PowerSetting 'PERFEPP'
    }
    power_mode_overlay_ac = RegValue 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes' 'ActiveOverlayAcPowerScheme'
    power_schemes = Safe 'powercfg /list' { (& powercfg /list 2>&1 | Out-String).Trim() }
    displays = @(Safe 'display refresh' { Get-CimInstance Win32_VideoController | ForEach-Object {
        [ordered]@{ adapter = $_.Name; refresh_hz = $_.CurrentRefreshRate; max_refresh_hz = $_.MaxRefreshRate
                    resolution = if ($_.CurrentHorizontalResolution) { "$($_.CurrentHorizontalResolution)x$($_.CurrentVerticalResolution)" } else { $null } } } })
    amd_platform_devices = $pmf
    hvci_enabled = RegValue 'HKLM:\SYSTEM\CurrentControlSet\Control\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity' 'Enabled'
    battery = Safe 'Win32_Battery' { Get-CimInstance Win32_Battery | Select-Object -First 1 Name, EstimatedChargeRemaining, BatteryStatus, DesignVoltage }
    whea_errors_30d = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-WHEA-Logger'; StartTime = $since } -ErrorAction SilentlyContinue).Count
    kernel_power_41_30d = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power'; Id = 41; StartTime = $since } -ErrorAction SilentlyContinue).Count
    apex_state_present = (Test-Path (Join-Path $env:LOCALAPPDATA 'APEX'))
}

# ---------------------------------------------------------------- write
$report = [ordered]@{
    collector = [ordered]@{ name = 'APEX Blackwell Engineering Suite diagnostic'; version = $CollectorVersion; generated = (Get-Date).ToString('o'); admin = $isAdmin; redacted = $Redact }
    system = $system; bios = $biosInfo; baseboard = $board; cpu = $cpuInfo; os = $osInfo
    memory = $memory; security = $security
    gpus = $gpus; display_class_registry = $regAdapters; pnp_nvidia = $pnpNvidia; nvidia_pci_link = $pciLink
    nvidia_smi = $nvsmi; lenovo_wmi = $lenovo; power = $power; software = $software; driver_events = $events
    platform = $platform
    errors = @($Errors)
}
$jsonPath = Join-Path $OutDir 'loq-diagnostics.json'
$report | ConvertTo-Json -Depth 10 | Set-Content -Path $jsonPath -Encoding UTF8

if ($JsonOnly) { Write-Output $jsonPath; exit 0 }

# Human summary
$nv = $gpus | Where-Object { $_.ids.vendor_id -eq '0x10DE' } | Select-Object -First 1
# Build compound strings first: inside @( a, b + c, d ) the comma binds tighter than +.
$panelText = ($gpus | ForEach-Object { "$($_.name)=$($_.current_resolution)" }) -join '; '
$gpuGetterText = 'none answered'
if ($lenovo.getters['LENOVO_GPU_METHOD']) { $gpuGetterText = $lenovo.getters['LENOVO_GPU_METHOD'] | ConvertTo-Json -Compress -Depth 4 }
$lines = @(
    "APEX Blackwell diagnostic $CollectorVersion  ($((Get-Date).ToString('yyyy-MM-dd HH:mm')))  admin=$isAdmin  redacted=$Redact",
    "Machine : $($system.product_version)  MTM $($system.machine_type_model)  board $($board.product)",
    "BIOS    : $($biosInfo.version) ($($biosInfo.release_date))  EC $($biosInfo.embedded_controller_version)",
    "CPU     : $($cpuInfo.name)",
    "Memory  : $($memory.total_gb) GB in $($modList.Count) module(s) - $($memory.channel_assessment)",
    "GPU     : $($nv.name)  DEV $($nv.ids.device_id)  SUBSYS $($nv.ids.subsystem_id)  REV $($nv.ids.revision)  driver $($nv.driver_version)",
    "Panel   : $panelText",
    "Security: SecureBoot=$($security.secure_boot) TestSigning=$($security.testsigning) HVCI=$($platform.hvci_enabled)",
    "Graphics: ReBAR BAR1=$($platform.resizable_bar.bar1_total_mib) MiB  HAGS=$($platform.hags_hwschmode)  GameMode=$($platform.game_mode_auto)",
    "CPU pwr : boost=$($platform.processor_power.boost_mode.ac) max=$($platform.processor_power.max_state_pct.ac)% EPP=$($platform.processor_power.epp.ac)",
    "Health  : WHEA errors 30d = $($platform.whea_errors_30d); unexpected shutdowns (Kernel-Power 41) = $($platform.kernel_power_41_30d)",
    "Nvpwr   : service=$($software.nvpwr_service) driver_file=$($software.nvpwr_driver_file) certs=$($software.nvpwr_root_cert.Count)",
    "Lenovo  : $($lenovo.classes.Count) LENOVO_* WMI classes; GPU getters: $gpuGetterText",
    "Events  : display resets (4101) last 30 days = $($events.display_tdr_4101_30d); nvlddmkm = $($events.nvlddmkm_30d)",
    "Errors  : $($Errors.Count) (see loq-diagnostics.json)"
)
$lines | Set-Content -Path (Join-Path $OutDir 'summary.txt') -Encoding UTF8
$lines | ForEach-Object { Write-Host $_ }

$zip = "$OutDir.zip"
Compress-Archive -Path (Join-Path $OutDir '*') -DestinationPath $zip -Force
Write-Host ""
Write-Host "Done. Send this file back: $zip"
Write-Host "Nothing on the system was changed."
