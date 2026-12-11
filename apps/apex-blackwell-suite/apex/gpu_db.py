"""Reference data: device IDs, specifications and sourced benchmark figures.

Every number carries its source. Device IDs are from the supported-GPU table in
NVIDIA's open-gpu-kernel-modules README (release 620.85.02). The chip column is
inferred from NVIDIA's ID ranges (0x2D0x-0x2D7x: GB206; 0x2D8x-0x2DFx: GB207)
and agrees with published specifications.
"""

from __future__ import annotations

SRC_NVIDIA_IDS = "https://github.com/NVIDIA/open-gpu-kernel-modules/blob/main/README.md"
SRC_PSREF = "https://psref.lenovo.com/syspool/Sys/PDF/LOQ/LOQ_15AHP11/LOQ_15AHP11_Spec.pdf"
SRC_NVIDIA_LAPTOPS = "https://www.nvidia.com/en-us/geforce/laptops/compare/"
SRC_NBC_5050 = "https://www.notebookcheck.net/Nvidia-GeForce-RTX-5050-Laptop-Benchmarks-and-Specs.934804.0.html"
SRC_NBC_5060_DE = "https://www.notebookcheck.com/Nvidia-GeForce-RTX-5060-Laptop-Grafikkarte-Benchmarks-und-Spezifikationen.940150.0.html"
SRC_NBC_5070 = "https://www.notebookcheck.net/NVIDIA-GeForce-RTX-5070-Laptop-Benchmarks-and-Specs.934942.0.html"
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
    },
}


def theoretical_tflops(name: str, clock_mhz: float | None = None) -> float:
    s = SPECS[name]
    return s["cuda_cores"] * 2 * (clock_mhz or s["loq_boost_mhz"]) / 1e6


# Published results. Medians move as Notebookcheck adds laptops; re-check the
# pages and update. These are other laptops (different CPUs, RAM, cooling,
# drivers), so compare with care.
REFERENCES: list[dict] = [
    {"benchmark": "3dmark_timespy_graphics", "gpu": "RTX 5050 Laptop", "value": 9784,
     "unit": "points", "source": SRC_NBC_5050,
     "note": "Notebookcheck median; range 9202-9814; other pages show 9202 depending on sample set."},
    {"benchmark": "3dmark_timespy_graphics", "gpu": "RTX 5060 Laptop", "value": 12052,
     "unit": "points", "source": SRC_NBC_5060_DE, "note": "Notebookcheck (German page) median."},
    {"benchmark": "3dmark_timespy_graphics", "gpu": "RTX 5070 Laptop", "value": 13561,
     "unit": "points", "source": SRC_NBC_5070, "note": "Notebookcheck median (13561-13583 across pages)."},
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
                         "unit": metric, "source": "theoretical peak from specifications",
                         "note": "Peak at the Lenovo-listed boost clock; real kernels reach less."})
    return rows
