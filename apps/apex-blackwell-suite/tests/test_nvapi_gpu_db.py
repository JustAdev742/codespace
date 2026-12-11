import ctypes

from apex import gpu_db, nvapi


def test_struct_sizes_match_sdk():
    assert ctypes.sizeof(nvapi.PSTATES20_V2) == 7416
    assert nvapi._ver(nvapi.PSTATES20_V2, 2) == 0x21CF8


def test_interface_ids_unique():
    ids = list(nvapi.IDS.values())
    assert len(ids) == len(set(ids))
    assert nvapi.IDS["Initialize"] == 0x0150E828
    assert not any(k.startswith("GPU_Set") or "SetControl" in k for k in nvapi.IDS)   # read-only by design


def test_identify():
    assert gpu_db.identify("0x2D98")["chip"] == "GB207"
    assert gpu_db.identify(0x2DD8)["product"].startswith("GeForce RTX 5050 Laptop")
    assert gpu_db.identify("0x2D59")["chip"] == "GB206"
    unk = gpu_db.identify("0x2DAA")
    assert not unk["known"] and unk["chip"].startswith("GB207")
    assert gpu_db.identify(None) == {"known": False}


def test_references_and_theory():
    ts = gpu_db.references_for("3dmark_timespy_graphics")
    assert {r["gpu"] for r in ts} == {"RTX 5050 Laptop", "RTX 5060 Laptop", "RTX 5070 Laptop", "RX 6700 XT"}
    assert all(r["source"].startswith("https://") for r in ts)
    assert all(r["kind"] in gpu_db.KIND_RANK and r["read"] in ("page", "snippet") for r in gpu_db.REFERENCES)
    # a median beats a single device for the same GPU
    assert gpu_db.best_reference("3dmark_timespy_graphics", "RTX 5060 Laptop")["kind"] == "median"
    assert gpu_db.best_reference("fma", "RTX 5060 Laptop")["kind"] == "theoretical"
    assert "unverified" in gpu_db.ref_label(gpu_db.best_reference("blender_opendata", "RX 6700 XT"))
    fma = {r["gpu"]: r["value"] for r in gpu_db.references_for("fma")}
    assert round(fma["RTX 5050 Laptop"], 1) == 13.6     # 2560 * 2 * 2662 MHz
    assert fma["RTX 5070 Laptop"] > fma["RTX 5060 Laptop"] > fma["RTX 5050 Laptop"]
