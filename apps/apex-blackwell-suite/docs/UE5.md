# Unreal Engine 5 pipeline optimiser (`apex ue5`)

The open-world New York project is the workload that matters most, so APEX treats the UE5
development pipeline as a first-class benchmark rather than a game to measure FPS in.

## Commands

```bash
python -m apex ue5 discover --project C:\UE\NewYork                # engines, project, storage, DDC
python -m apex ue5 audit    --project C:\UE\NewYork                # findings for this machine
python -m apex ue5 suite    --project C:\UE\NewYork --map /Game/Maps/NewYork --cold-ddc D:\APEX-DDC-test
python -m apex lab run      --suite apex-results\ue5-suite-NewYork.json --label loq-stock
python -m apex ue5 tune     --project C:\UE\NewYork --workers 8,13,14 --cold-ddc D:\APEX-DDC-test --allow-zen
python -m apex ue5 apply    --project C:\UE\NewYork                # keeps a measured winner, nothing else
python -m apex ue5 revert                                          # puts UserEngine.ini back
python -m apex ue5 logs     --project C:\UE\NewYork                # GPU crashes, OOM, over-budget lines
```

`--preset desktop` audits the same project for the Ryzen 5 5600 / RX 6700 XT; the suite file
runs unchanged on the desktop so `apex lab compare` can put the two machines side by side.

## What is measured

| Workload | What it times | Why |
|---|---|---|
| `ue5_editor_open` | launch to the editor accepting commands with the map loaded (`-ExecCmds=QUIT_EDITOR`) | daily iteration cost; storage, RAM and CPU bound |
| `ue5_ddc_fill_cold` | `-run=DerivedDataCache -fill` into an empty local DDC | every shader built from nothing: the shader-worker benchmark |
| `ue5_cook` | `-run=cook -targetplatform=Windows` with the normal DDC | packaging cost; CPU and storage |
| `ue5_cpp_rebuild` | `Rebuild.bat <Project>Editor Win64 Development` (C++ projects) | compile throughput; RAM limits parallelism |

Every run also records, from outside UE: the largest number of ShaderCompileWorker and
compiler processes seen together, peak memory commit against physical RAM (page-file use),
whether another editor was running, what UBT or the commandlet reported about itself
(parallel actions, its own timer, error/warning counts), and pattern counts from the
project log written during the run. A failed run is kept, with its error, never dropped.

## How a setting earns its place

1. `tune` runs stock and each variant interleaved (A B C, B C A, C A B ...), so heat soak and
   background load hit all of them equally.
2. Variants go on the command line (`-ini:Engine:[Section]:Key=Value`); no file is edited
   during an experiment.
3. A variant only counts if it **took effect**: for worker variants, the observed
   ShaderCompileWorker count must differ from stock. If an engine version ignores the
   override, the report says so instead of reporting "no difference".
4. A winner must be faster than stock by more than twice the combined run-to-run spread,
   with no failed runs.
5. `apply` writes only that winner, to `%LOCALAPPDATA%\Unreal Engine\Engine\Config\UserEngine.ini`
   - the per-user layer UE reads after the project's own config. It is outside the project
   and its source control, and it is not read by Shipping builds. The original file is
   backed up; the write is journalled so a crash mid-write is undone by `apex recover`;
   `revert` refuses to overwrite the file if you or the editor changed it since (use `--force`).

## Facts relied on, and how sure they are

| Fact | Source | Confidence |
|---|---|---|
| Config layers: engine Base, project Default, platform, user `User*.ini` in `%LOCALAPPDATA%\Unreal Engine\Engine\Config` and Documents, project `Config/User*.ini`, editor-saved | [Epic: Configuration Files](https://dev.epicgames.com/documentation/unreal-engine/configuration-files-in-unreal-engine); [forum: C++ vs C# hierarchy](https://forums.unrealengine.com/t/confighierarchy-divergence-between-c-and-c/2709331) | documented |
| ini overrides on the command line work in development/editor builds, not Shipping | [forum](https://forums.unrealengine.com/t/configuration-flags-ue-5-5-4/2587610) | documented behaviour; exact `-ini:` syntax verified at run time by the worker count |
| `[DevOptions.Shaders]`: above `ShaderCompilerCoreCountThreshold` (12) threads, `PercentageUnusedShaderCompilingThreads` (50) are kept free; otherwise `NumUnusedShaderCompilingThreads` (3) | [forum, citing the UE5 source](https://forums.unrealengine.com/t/how-to-maximize-shader-compiling-threads/614820); [cvar wiki](https://indxzero.github.io/ue544cvarwiki/articles/shadercompilercorecountthreshold) | community reading of the source; APEX treats it as a **prediction** and counts real processes |
| So the 16-thread LOQ starts 8 workers by default and the 12-thread desktop 9 | arithmetic on the rule above | prediction; confirmed or refuted by the first measured run |
| UBT reads `BuildConfiguration.xml` from Engine/Saved, `%APPDATA%\Unreal Engine\UnrealBuildTool`, Documents and the project's Saved folder | [Epic: Build Configuration](https://dev.epicgames.com/documentation/unreal-engine/build-configuration-for-unreal-engine) | documented |
| UE 5.4+ uses a Zen store as the local DDC (default `AppSettingsDir/Zen/Data`); `UE-LocalDataCachePath` / `-LocalDataCachePath=` override the local path; `UE-ZenDataPath` overrides Zen's | [Epic: DDC](https://dev.epicgames.com/documentation/en-us/unreal-engine/using-derived-data-cache-in-unreal-engine); [Epic: Zen cooked output](https://dev.epicgames.com/documentation/unreal-engine/using-zen-storage-server-as-cooked-output-store-for-unreal-engine) | documented |
| A different Zen data path can make Zen clear the existing local cache | [one forum report](https://forums.unrealengine.com/t/zen-autolaunch-datapath-local-zen-ddc/2735146) | single report: why cold runs on 5.4+ need `--allow-zen` |
| Epic recommends 32 GB RAM for UE5 development | [Epic: hardware specifications](https://dev.epicgames.com/documentation/en-us/unreal-engine/hardware-and-software-specifications-for-unreal-engine) | documented |

Log patterns (`apex ue5 logs`) are heuristics: UE's wording changes between versions, so a
count points at a problem rather than proving one.

## What APEX will not do here

- Edit the project's `Config/*.ini`, `.uproject` or source. Project-level recommendations
  (targeted shader formats, ray tracing support, static lighting) are reported with the
  benchmark that would show their effect; the change is yours.
- Add Defender exclusions. A Windows Dev Drive is suggested instead: it keeps Defender on
  (performance mode) and can be a VHDX file, so it is reversible.
- Report a simulated tune (`--simulate`) as evidence, or apply it.

## Expected outcome on the LOQ (to be measured)

The audit's strongest prediction is that the default worker rule leaves half of the LOQ's
16 threads idle during shader compiles, while the desktop uses 9 of its 12. Whether more
workers help on 16 GB of single-channel RAM is exactly what `tune` measures: if commit goes
past RAM, the report says the limit is memory and that the 2x16 GB upgrade is the change
that would let the extra threads count.
