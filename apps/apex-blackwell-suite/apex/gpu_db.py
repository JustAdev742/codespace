"""Reference data: device IDs, specifications and sourced benchmark figures.

Every number carries its source. Device IDs are from the supported-GPU table in
NVIDIA's open-gpu-kernel-modules README (release 620.85.02). The chip column is
inferred from NVIDIA's ID ranges (0x2D0x-0x2D7x: GB206; 0x2D8x-0x2DFx: GB207)
and agrees with published specifications.
"""

from __future__ import annotations

SRC_NVIDIA_IDS = "https://github.com/NVIDIA/open-gpu-kernel-modules/blob/main/README.md"
SRC_PSREF = "https://psref.lenovo.com/syspool/Sys/PDF/LOQ/LOQ_15AHP11/LOQ_15AHP11_Spec.PDF"
SRC_NVIDIA_LAPTOPS = "https://www.nvidia.com/en-us/geforce/laptops/compare/"
SRC_NVIDIA_50L = "https://www.nvidia.com/en-us/geforce/laptops/50-series/"
SRC_NVIDIA_5050_NEWS = "https://www.nvidia.com/en-us/geforce/news/rtx-5050-desktop-gpu-and-laptops/"
SRC_NBC_5050 = "https://www.notebookcheck.net/Nvidia-GeForce-RTX-5050-Laptop-Benchmarks-and-Specs.934804.0.html"
SRC_NBC_5060 = "https://www.notebookcheck.net/Nvidia-GeForce-RTX-5060-Laptop-Benchmarks-and-Specs.934941.0.html"
SRC_NBC_5070 = "https://www.notebookcheck.net/Nvidia-GeForce-RTX-5070-Laptop-Benchmarks-and-Specs.934942.0.html"
SRC_NBC_6700XT = ("https://www.notebookcheck.net/The-new-mid-range-The-AMD-Radeon-RX-6700-XT-Desktop-GPU-is-"
                  "equipped-with-12-GB-of-VRAM.528182.0.html")
SRC_NBC_LOQ_AHP10 = ("https://www.notebookcheck.net/Lenovo-LOQ-15-laptop-review-The-mobile-RTX-5060-celebrates-"
                     "its-debut.1050248.0.html")
SRC_NBC_LOQ_AHP11 = "https://www.notebookcheck.net/Eyesore-or-eye-catcher-Lenovo-LOQ-15-gaming-laptop-review.1338691.0.html"
SRC_NBC_5050_LAUNCH = ("https://www.notebookcheck.net/RTX-5050-laptop-GPU-goes-official-with-GDDR7-VRAM-and-33-3-"
                       "wider-bus-than-RTX-4050.1043215.0.html")
SRC_NBC_TUF16_5050 = "https://www.notebookcheck.net/Budget-laptop-with-RTX-5050-Asus-TUF-Gaming-16-review.1445346.0.html"
SRC_NBC_R7_250 = "https://www.notebookcheck.net/AMD-Ryzen-7-250-Processor-Benchmarks-and-Specs.945901.0.html"
SRC_UL_6700XT = "https://benchmarks.ul.com/hardware/gpu/AMD+Radeon+RX+6700+XT+review"
SRC_UL_5050L = "https://benchmarks.ul.com/hardware/gpu/NVIDIA%20GeForce%20RTX%205050%20(notebook)+review"
SRC_UL_5060L = "https://benchmarks.ul.com/hardware/gpu/NVIDIA%20GeForce%20RTX%205060%20(notebook)+review"
SRC_UL_5070L = "https://benchmarks.ul.com/hardware/gpu/NVIDIA%20GeForce%20RTX%205070%20(notebook)+review"
SRC_FPSREVIEW_6700XT = "https://www.thefpsreview.com/2021/06/22/asus-tuf-gaming-radeon-rx-6700-xt-oc-edition-review/4/"
SRC_KITGURU_6700XT = "https://www.kitguru.net/components/graphic-cards/dominic-moass/amd-rx-6700-xt-review/"
SRC_BLENDER_SECONDARY = "https://itechlevel.com/best-laptop-for-blender/"
SRC_BLENDER_6700XT = "https://cpugate.com/gpu-specs/amd_radeon_rx_6700_xt"
SRC_LLAMA_VULKAN = "https://github.com/ggml-org/llama.cpp/discussions/10879"
SRC_TPU_5050 = "https://www.techpowerup.com/review/gigabyte-geforce-rtx-5050-gaming-oc/"

DEVICE_IDS: dict[int, tuple[str, str]] = {
    0x2D98: ("GeForce RTX 5050 Laptop GPU", "GB207"),
    0x2DD8: ("GeForce RTX 5050 Laptop GPU", "GB207"),
    0x2D83: ("GeForce RTX 5050 (desktop)", "GB207"),
    0x2DB8: ("RTX PRO 1000 Blackwell Laptop GPU", "GB207"),
    0x2DB9: ("RTX PRO 500 Blackwell Laptop GPU", "GB207"),
    0x2D19: ("GeForce RTX 5060 Laptop GPU", "GB206"),
    0x2D59: ("GeForce RTX 5060 Laptop GPU", "GB206"),
    0x2D18: ("GeForce RTX 5070 Laptop GPU", "GB206"),
    0x2D58: ("GeForce RTX 5070 Laptop GPU", "GB206"),
    0x2D05: ("GeForce RTX 5060 (desktop)", "GB206"),
    0x2D04: ("GeForce RTX 5060 Ti (desktop)", "GB206"),
    0x2C58: ("GeForce RTX 5090 Laptop GPU", "GB203"),
    0x2C59: ("GeForce RTX 5080 Laptop GPU", "GB203"),
}

# Specifications. Boost clock and TGP are the Lenovo LOQ 15AHP11 values (PSREF).
# "cuda_cores" means FP32 lanes (stream processors for the Radeon).
SPECS: dict[str, dict] = {
    "RTX 5050 Laptop": {
        "chip": "GB207", "sms": 20, "cuda_cores": 2560, "bus_bits": 128,
        "memory": "8 GB GDDR7", "bandwidth_gbps": 384, "l2_mib": 32,
        "loq_boost_mhz": 2662, "loq_tgp_w": 115,
        "sources": [SRC_PSREF, SRC_NVIDIA_LAPTOPS, SRC_TPU_5050],
        "note": "All 20 SMs of GB207 are enabled on RTX 5050 parts (TechPowerUp).",
    },
    "RTX 5060 Laptop": {
        "chip": "GB206", "sms": 26, "cuda_cores": 3328, "bus_bits": 128,
        "memory": "8 GB GDDR7", "bandwidth_gbps": 384, "l2_mib": None,
        "loq_boost_mhz": 2497, "loq_tgp_w": 115,
        "sources": [SRC_PSREF, SRC_NVIDIA_LAPTOPS],
    },
    "RTX 5070 Laptop": {
        "chip": "GB206", "sms": 36, "cuda_cores": 4608, "bus_bits": 128,
        "memory": "8 GB GDDR7", "bandwidth_gbps": 384, "l2_mib": None,
        "loq_boost_mhz": 2347, "loq_tgp_w": 115,
        "sources": [SRC_PSREF, SRC_NVIDIA_LAPTOPS],
        "note": "Notebookcheck's spec box lists 512 GB/s; NVIDIA lists 384 GB/s. NVIDIA's figure is used.",
    },
    "RX 6700 XT": {
        "chip": "Navi 22", "sms": 40, "cuda_cores": 2560, "bus_bits": 192,
        "memory": "12 GB GDDR6 16 Gbps", "bandwidth_gbps": 384, "l2_mib": None, "infinity_cache_mib": 96,
        "loq_boost_mhz": 2581, "loq_tgp_w": 230, "desktop": True,
        "sources": [SRC_KITGURU_6700XT, SRC_NBC_6700XT],
        "note": "User's desktop GPU. 40 CUs / 40 ray accelerators; 'loq_boost_mhz' holds the reference boost "
                "clock, 'loq_tgp_w' the 230 W board power; no Tensor-core equivalent (RDNA2 has no matrix units).",
    },
}


def theoretical_tflops(name: str, clock_mhz: float | None = None) -> float:
    s = SPECS[name]
    return s["cuda_cores"] * 2 * (clock_mhz or s["loq_boost_mhz"]) / 1e6


# Published results. Medians move as sites add devices; re-check and update.
# kind: median (many devices pooled across TGPs) | single (one device) | vendor (manufacturer claim).
# read: "page" = number read from the page itself; "snippet" = only seen in a search-result
# summary because the page refused automated fetching - treat as unverified.
# These are other machines (different CPUs, RAM, cooling, drivers, TGP): directional, never definitive.
REFERENCES: list[dict] = [
    # 3DMark Time Spy Graphics
    {"benchmark": "3dmark_timespy_graphics", "gpu": "RTX 5050 Laptop", "value": 8941, "unit": "points",
     "kind": "median", "read": "page", "source": SRC_NBC_5050, "note": "Notebookcheck median of 10 (7166-9828)."},
    {"benchmark": "3dmark_timespy_graphics", "gpu": "RTX 5060 Laptop", "value": 12052, "unit": "points",
     "kind": "median", "read": "page", "source": SRC_NBC_5060, "note": "Notebookcheck median."},
    {"benchmark": "3dmark_timespy_graphics", "gpu": "RTX 5060 Laptop", "value": 12135, "unit": "points",
     "kind": "single", "read": "page", "source": SRC_NBC_LOQ_AHP10, "note": "Lenovo LOQ 15AHP10, 115 W."},
    {"benchmark": "3dmark_timespy_graphics", "gpu": "RTX 5070 Laptop", "value": 13562, "unit": "points",
     "kind": "median", "read": "page", "source": SRC_NBC_5070, "note": "Notebookcheck median."},
    {"benchmark": "3dmark_timespy_graphics", "gpu": "RX 6700 XT", "value": 11473, "unit": "points",
     "kind": "single", "read": "page", "source": SRC_NBC_6700XT, "note": "Reference card, Ryzen 9 5900X, 2021."},
    # 3DMark Steel Nomad (UL medians of user submissions)
    {"benchmark": "3dmark_steel_nomad", "gpu": "RTX 5050 Laptop", "value": 2130, "unit": "points",
     "kind": "median", "read": "page", "source": SRC_UL_5050L, "note": "UL median of user results."},
    {"benchmark": "3dmark_steel_nomad", "gpu": "RTX 5060 Laptop", "value": 2639, "unit": "points",
     "kind": "median", "read": "page", "source": SRC_UL_5060L, "note": "UL median of user results."},
    {"benchmark": "3dmark_steel_nomad", "gpu": "RTX 5070 Laptop", "value": 3012, "unit": "points",
     "kind": "median", "read": "page", "source": SRC_UL_5070L, "note": "UL median of user results."},
    {"benchmark": "3dmark_steel_nomad", "gpu": "RX 6700 XT", "value": 2424, "unit": "points",
     "kind": "median", "read": "page", "source": SRC_UL_6700XT, "note": "UL median of user results."},
    # 3DMark Port Royal (ray tracing)
    {"benchmark": "3dmark_port_royal", "gpu": "RTX 5050 Laptop", "value": 6106, "unit": "points",
     "kind": "vendor", "read": "page", "source": SRC_NBC_5050_LAUNCH,
     "note": "NVIDIA's own launch figure at 115 W; NVIDIA puts 115 W 5060/5070 Laptop ~18%/~33% higher."},
    {"benchmark": "3dmark_port_royal", "gpu": "RX 6700 XT", "value": 5839, "unit": "points",
     "kind": "single", "read": "page", "source": SRC_FPSREVIEW_6700XT, "note": "ASUS TUF OC (factory OC), 2021."},
    # Blender Open Data (median score, higher = faster)
    {"benchmark": "blender_opendata", "gpu": "RTX 5050 Laptop", "value": 2963, "unit": "samples/min",
     "kind": "median", "read": "page", "source": SRC_BLENDER_SECONDARY,
     "note": "Blender 4.5 OptiX, 145 runs; secondary site citing Open Data (opendata.blender.org refused fetching)."},
    {"benchmark": "blender_opendata", "gpu": "RTX 5060 Laptop", "value": 3494, "unit": "samples/min",
     "kind": "median", "read": "page", "source": SRC_BLENDER_SECONDARY, "note": "Blender 4.5 OptiX, 302 runs."},
    {"benchmark": "blender_opendata", "gpu": "RTX 5070 Laptop", "value": 4014, "unit": "samples/min",
     "kind": "median", "read": "page", "source": SRC_BLENDER_SECONDARY, "note": "Blender 4.5 OptiX, 231 runs."},
    {"benchmark": "blender_opendata", "gpu": "RX 6700 XT", "value": 1462, "unit": "samples/min",
     "kind": "median", "read": "snippet", "source": SRC_BLENDER_6700XT,
     "note": "Blender 4.5, backend not stated (HIP is the only GPU backend for RDNA2). Unverified snippet."},
    # llama.cpp (Llama 2 7B Q4_0, the scoreboard model)
    {"benchmark": "llama_tg128_llama2_7b_q4_0", "gpu": "RX 6700 XT", "value": 88.43, "unit": "tokens/s",
     "kind": "single", "read": "page", "source": SRC_LLAMA_VULKAN, "note": "Vulkan, flash attention on."},
    {"benchmark": "llama_pp512_llama2_7b_q4_0", "gpu": "RX 6700 XT", "value": 1304.95, "unit": "tokens/s",
     "kind": "single", "read": "page", "source": SRC_LLAMA_VULKAN, "note": "Vulkan, flash attention on."},
    # Games, 1080p (Notebookcheck averages across laptops)
    {"benchmark": "cyberpunk2077_1080p_ultra", "gpu": "RTX 5050 Laptop", "value": 68, "unit": "fps",
     "kind": "median", "read": "page", "source": SRC_NBC_5050, "note": "Average of 11 laptops (55.3-76.9)."},
    {"benchmark": "cyberpunk2077_1080p_ultra", "gpu": "RTX 5060 Laptop", "value": 85, "unit": "fps",
     "kind": "median", "read": "page", "source": SRC_NBC_5060, "note": "Average across laptops."},
    {"benchmark": "cyberpunk2077_1080p_ultra", "gpu": "RTX 5060 Laptop", "value": 88.5, "unit": "fps",
     "kind": "single", "read": "page", "source": SRC_NBC_LOQ_AHP11, "note": "LOQ 15AHP11 (RTX 5060 at 105 W)."},
    {"benchmark": "cyberpunk2077_1080p_ultra", "gpu": "RTX 5070 Laptop", "value": 100, "unit": "fps",
     "kind": "median", "read": "page", "source": SRC_NBC_5070, "note": "Average across laptops."},
    {"benchmark": "baldursgate3_1080p_ultra", "gpu": "RTX 5050 Laptop", "value": 77, "unit": "fps",
     "kind": "median", "read": "page", "source": SRC_NBC_5050, "note": "Average across laptops."},
    {"benchmark": "baldursgate3_1080p_ultra", "gpu": "RTX 5060 Laptop", "value": 103, "unit": "fps",
     "kind": "median", "read": "page", "source": SRC_NBC_5060, "note": "Average across laptops."},
    {"benchmark": "baldursgate3_1080p_ultra", "gpu": "RTX 5070 Laptop", "value": 122, "unit": "fps",
     "kind": "median", "read": "page", "source": SRC_NBC_5070, "note": "Average across laptops."},
]

# CPU references (for the desktop comparison; Cinebench 2024, higher = faster).
CPU_REFERENCES: list[dict] = [
    {"benchmark": "cinebench2024_multi", "cpu": "Ryzen 7 250", "value": 831, "kind": "single", "read": "page",
     "source": SRC_NBC_LOQ_AHP11, "note": "In a LOQ 15AHP11 (PL1 43 W / PL2 53 W)."},
    {"benchmark": "cinebench2024_single", "cpu": "Ryzen 7 250", "value": 101, "kind": "single", "read": "page",
     "source": SRC_NBC_LOQ_AHP11, "note": "In a LOQ 15AHP11."},
    {"benchmark": "cinebench2024_multi", "cpu": "Ryzen 5 5600", "value": 657, "kind": "median", "read": "snippet",
     "source": "https://www.cpu-monkey.com/en/cpu-AMD_Ryzen_5_5600", "note": "Unverified snippet."},
    {"benchmark": "cinebench2024_single", "cpu": "Ryzen 5 5600", "value": 85, "kind": "median", "read": "snippet",
     "source": "https://www.cpu-monkey.com/en/cpu-AMD_Ryzen_5_5600", "note": "Unverified snippet."},
]

# Built-in workloads have theoretical references computed from the specs.
THEORETICAL = {
    "fma": ("fp32_tflops", lambda gpu: theoretical_tflops(gpu)),
    "bandwidth": ("read_gbps", lambda gpu: float(SPECS[gpu]["bandwidth_gbps"])),
}


def identify(device_id: str | int | None) -> dict:
    """Map a PCI device ID to a product and chip."""
    if device_id is None:
        return {"known": False}
    did = int(device_id, 16) if isinstance(device_id, str) else int(device_id)
    did &= 0xFFFF
    name, chip = DEVICE_IDS.get(did, (None, None))
    if name is None:
        if 0x2D80 <= did <= 0x2DFF:
            chip = "GB207 (by ID range)"
        elif 0x2D00 <= did <= 0x2D7F:
            chip = "GB206 (by ID range)"
    return {"known": name is not None, "device_id": f"0x{did:04X}", "product": name, "chip": chip,
            "source": SRC_NVIDIA_IDS}


def references_for(benchmark: str) -> list[dict]:
    rows = [r for r in REFERENCES if r["benchmark"] == benchmark]
    if benchmark in THEORETICAL:
        metric, fn = THEORETICAL[benchmark]
        for gpu in SPECS:
            rows.append({"benchmark": benchmark, "gpu": gpu, "value": round(fn(gpu), 2),
                         "unit": metric, "source": "theoretical peak from specifications", "kind": "theoretical",
                         "note": "Peak at the listed boost clock; real kernels reach less."})
    return rows


KIND_RANK = {"median": 0, "single": 1, "vendor": 2, "theoretical": 3}


def best_reference(benchmark: str, gpu: str) -> dict | None:
    """The most trustworthy reference for one GPU: median > single device > vendor claim >
    theoretical peak, preferring numbers read from the page over search snippets."""
    rows = [r for r in references_for(benchmark) if r["gpu"] == gpu]
    if not rows:
        return None
    return min(rows, key=lambda r: (KIND_RANK.get(r.get("kind"), 9), r.get("read") == "snippet"))


def ref_label(ref: dict | None, nd: int = 1) -> str:
    if not ref:
        return "-"
    v = ref["value"]
    txt = f"{v:.{nd}f}" if isinstance(v, float) else str(v)
    tag = {"median": "median", "single": "1 device", "vendor": "vendor claim", "theoretical": "theoretical"}
    t = tag.get(ref.get("kind"), ref.get("kind") or "?")
    if ref.get("read") == "snippet":
        t += ", unverified"
    return f"{txt} ({t})"
