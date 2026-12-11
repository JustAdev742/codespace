# APEX Blackwell Engineering Suite (`apex`)

Hardware discovery, telemetry, verified GPU tuning, automated benchmarking and a stability-first optimiser for
the **Lenovo LOQ 15AHP11** with the **GeForce RTX 5050 Laptop GPU** (GB207).

Research findings, the technique-by-technique classification, the Nvpwrcontrol audit and the ranked engineering
paths are in **[docs/RESEARCH.md](docs/RESEARCH.md)**. Read that first. It explains why some popular ideas
(VBIOS cross-flash, "unlocking" SMs, unsigned power-limit drivers) are not in this tool.

> Status: v0.1. Everything has been tested against the built-in GPU simulator and the CUDA kernels assemble for
> sm_52/89/120, but **nothing has run on your laptop yet**. The first real run is Stage 2 below.

## What it can change, and what it never touches

| Changes (all through NVIDIA's documented NVML API) | Never touches |
|---|---|
| Core clock offset (moves the V/F curve along the frequency axis, same voltage ceiling) | Voltage |
| Memory clock offset | VBIOS, EC or BIOS firmware |
| Core clock cap (locked clock range, which lowers voltage) | Power limit beyond the range the driver reports (on laptops this is normally fixed) |
| Power limit, only if the driver reports an adjustable range | Kernel drivers, test-signing, Secure Boot |
| | Lenovo firmware settings (read-only for now) |

Every change is cleared by `apex restore`, a driver reset or a reboot.

## Stage 2: run the diagnostic and send me the result

No install needed:

1. Copy the `diagnostics` folder to the laptop.
2. Right-click `Run-Diagnostics.cmd` and choose **Run as administrator**. Admin is needed for the Lenovo
   firmware WMI tables and the Secure Boot / test-signing state; without it you get a partial report.
3. Send back the `LOQ-Diagnostics-<date>.zip` it writes to your Desktop.

It is read-only: WMI/registry reads, `nvidia-smi -q`, and Lenovo WMI **getter** methods from a fixed
allow-list. No setter is ever called. Serial numbers and UUIDs are replaced with `REDACTED` unless you pass
`-NoRedact`.

If Python is installed (next section), `python -m apex discover` runs the same collector *plus* NVML, NVAPI,
CUDA and HWiNFO queries, and writes `discovery.md` with plain-language findings. Send `discovery.json` too.

## Install (Windows 11)

1. Install Python 3.11+ from python.org (tick "Add to PATH") and a current NVIDIA Game Ready or Studio driver.
2. In this folder:

   ```bash
   py -m venv .venv
   ```

   ```bash
   .venv\Scripts\activate
   ```

   ```bash
   pip install -e .
   ```

3. Optional but recommended: [HWiNFO64](https://www.hwinfo.com/) with *Settings → Shared Memory Support*
   enabled, for GPU hotspot, memory junction temperature and CPU package power.
4. For the external workloads (optional): [Blender Benchmark CLI](https://opendata.blender.org/),
   [llama.cpp](https://github.com/ggml-org/llama.cpp) `llama-bench` (CUDA build) and
   [PresentMon](https://github.com/GameTechDev/PresentMon). 3DMark has no CLI in the Steam edition; the runner
   asks you to type the score while it records telemetry.

No CUDA toolkit is needed: the built-in kernels are PTX that the driver compiles.

Changing clocks needs an **Administrator** terminal (NVML requirement). Read-only commands work without it.

## Usage

```bash
python -m apex discover                 # read-only identification report (Component 1 + Stage 2)
```

```bash
python -m apex monitor --csv run.csv    # live telemetry; Ctrl+C to stop
```

```bash
python -m apex bench --stress 120       # built-in FP32, VRAM bandwidth, verified stress at current settings
```

```bash
python -m apex optimize                 # Component 4: find the best *stable* profile (about 1-2 hours)
```

```bash
python -m apex research --plan examples/plan-ai-and-render.json   # Component 3: compare profiles
```

```bash
python -m apex apply --core 150 --mem 1000          # hold a profile; Ctrl+C restores stock
```

```bash
python -m apex apply --core 150 --mem 1000 --keep   # leave it applied (until restore or reboot)
```

```bash
python -m apex restore                  # back to the saved stock state
```

Every command that changes settings prints exactly what it will do and asks first (`-y` skips the question).
Add `--simulate` to any command to run it against the built-in simulated GPU and see what it does without
hardware.

### Benchmark protocol (makes results comparable)

* AC adapter connected, Lenovo **Performance** mode (Fn+Q, red LED), lid open, same desk position.
* For games: dGPU-only mode if your BIOS or Vantage offers it, otherwise full-screen so Advanced Optimus can
  switch to direct mode.
* Close MSI Afterburner, RGB/overlay tools and browsers. Don't change Vantage modes during a run.
* Let `research` do the repeats (3 by default, profile order rotated so heat soak doesn't favour one profile).
* Compare GPU sub-scores (Time Spy *Graphics*) against references from laptops with other CPUs.

## Safety design

* **Two layers of limits.** Every value must be inside the driver's reported range *and* inside the suite's
  caps (core −500..+250 MHz, memory −1000..+1500 MHz, clock cap ≥ 900 MHz). `--expert` widens the caps to the
  driver range only. There is no voltage setting at all.
* **Stock snapshot** before the first change, and a **crash marker** before every change. If a run dies (crash,
  power loss, killed process), the next `apex` command restores stock first.
* **Readback check** after every change. A mismatch restores stock.
* **Restore on exit**: normal exit, Ctrl+C, Ctrl+Break, closing the console window, or an exception.
* **Stability detection**: the CUDA workloads verify their own results on the GPU (exact FP32 arithmetic and
  hashed memory patterns). Windows display-driver resets (Event 4101) and `nvlddmkm` errors during a run mark it
  unstable. Bandwidth that falls as memory clock rises is treated as GDDR7 error-retry, the early sign of
  instability.
* **Temperature watchdog**: research and hold mode restore stock at 90 °C (configurable with `--temp-abort`).
  The optimiser stops raising clocks 3 °C before that. The GPU's own thermal protection is never touched.

## Rollback procedure

| What was changed | How to undo |
|---|---|
| Anything done by `apex` | `python -m apex restore`. If that reports a failure: `python -m apex restore --zero` (all offsets to 0, locks cleared). If that also fails: reboot. NVML clock settings don't survive a reboot. |
| A `--keep` profile | Same: `restore`, or reboot. |
| Saved state | Delete `%LOCALAPPDATA%\APEX\` (stock snapshot, crash marker, kept profile). This doesn't change the GPU. |
| Lenovo settings | The suite doesn't change them. Vantage → Device → Gaming → restore defaults, or Fn+Q to cycle modes. |
| Firmware | Never changed by this suite. |

### If you previously installed Nvpwrcontrol v1.x

`apex discover` reports leftovers. To remove them, in an Administrator terminal:

```bash
sc stop Nvpwr
```

```bash
sc delete Nvpwr
```

```bash
bcdedit /set testsigning off
```

Then open `certlm.msc` and delete "Nvpwr Local Test Cert" from *Trusted Root Certification Authorities* and
*Trusted Publishers*. Delete `C:\Windows\System32\drivers\Nvpwr.sys` if present. Re-enable Secure Boot in BIOS
setup (F2 at power-on), and reboot.

## Layout

| Path | What |
|---|---|
| `diagnostics/Collect-LOQDiagnostics.ps1`, `Run-Diagnostics.cmd` | Zero-install, read-only Stage 2 collector |
| `apex/discover.py` | Component 1: discovery + findings |
| `apex/backend.py` | NVML backend (telemetry + the only write path) |
| `apex/nvapi.py` | Public NVAPI, read-only |
| `apex/cuda.py`, `apex/kernels.py` | CUDA driver API via ctypes; self-verifying FP32/bandwidth/stress kernels (PTX) |
| `apex/hwinfo.py` | HWiNFO shared-memory reader (hotspot, memory junction, CPU package power) |
| `apex/controller.py` | Component 2: profiles, limits, snapshot, crash marker, restore |
| `apex/telemetry.py` | Sampling, CSV, limiter classification (power / thermal / V-F curve / not GPU-bound) |
| `apex/workloads.py` | Built-in, Blender, llama.cpp, PresentMon, command and manual-score workloads |
| `apex/research.py` | Component 3: repeated comparison runs and report |
| `apex/optimizer.py` | Component 4: stability-first search |
| `apex/gpu_db.py` | Device IDs, specs and sourced reference results |
| `apex/sim.py` | GPU simulator used by tests and `--simulate` |
| `examples/` | Research plans (AI + Blender, 3DMark + game) |

## Tests

```bash
pip install -e .[test]
```

```bash
pytest
```

The tests run against the simulator, so no GPU is needed. With `ptxas` on PATH they also assemble the CUDA
kernels for sm_52, sm_89 and sm_120.
