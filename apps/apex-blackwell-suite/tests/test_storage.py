"""Storage lab: real I/O on a small file in tmp_path, data verification, placement advice."""
import json

import pytest

from apex import storage
from apex.cli import main
from apex.workloads import RunContext, from_spec


def test_pattern_detects_wrong_data():
    p = storage.Pattern(seed=1)
    blk = p.block(7, 2)
    p.check(7, blk, 2)
    with pytest.raises(storage.IntegrityError, match="header of"):
        p.check(7, p.block(8, 2), 2)                # a misdirected read: another block's data
    bad = bytearray(blk)
    bad[100] ^= 0xFF
    with pytest.raises(storage.IntegrityError, match="payload differs"):
        p.check(7, bytes(bad), 2)                   # a flipped bit
    with pytest.raises(storage.IntegrityError):
        p.check(7, p.block(7, 1), 2)                # a lost write (stale generation)


def test_bench_small_file_verifies_and_cleans_up(tmp_path):
    res = storage.bench(tmp_path, size_mib=8, seconds=0.3, qd=2, log=lambda *_: None)
    by = {(r.test, r.threads): r for r in res}
    assert all(r.ok for r in res), [r.error for r in res]
    assert by[("seq_read", 1)].verified_blocks == 8 * 256
    assert by[("rand_read", 2)].value > 0 and by[("rand_read", 1)].lat_us_p50 is not None
    assert by[("rand_write", 1)].verified_blocks > 0
    assert by[("verify_all", 1)].verified_blocks == 8 * 256
    assert not list(tmp_path.glob("apex-storage-*"))           # its own file, deleted


def test_corruption_is_a_failure_not_a_number(tmp_path, monkeypatch):
    real = storage.RawFile.pread

    def flaky(self, offset, n):
        data = real(self, offset, n)
        if offset == 3 * storage.CHUNK:
            buf = bytearray(data)
            buf[5000] ^= 1                                       # one bit in block 3*256+1
            return memoryview(bytes(buf))
        return data
    monkeypatch.setattr(storage.RawFile, "pread", flaky)
    r = storage.run_test("seq_read", tmp_path, size_mib=4)
    assert not r.ok and "DATA INTEGRITY FAILURE" in r.error and "block 769" in r.error
    assert not list(tmp_path.glob("apex-storage-*"))


def test_refuses_without_space(tmp_path, monkeypatch):
    monkeypatch.setattr(storage.shutil, "disk_usage",
                        lambda p: type("U", (), {"free": 3 * storage.GIB, "total": 10 * storage.GIB})())
    r = storage.run_test("seq_read", tmp_path, size_mib=2048)
    assert not r.ok and "not enough free space" in r.error


def test_lab_workload_names_and_validity(tmp_path):
    w = from_spec({"type": "storage", "test": "rand_read", "threads": 4, "size_mib": 4, "seconds": 0.2,
                   "path": str(tmp_path)})
    assert w.name == "storage_rand_read_qd4" and w.unit == "IOPS"
    r = w.run(RunContext(None, tmp_path))
    assert r.valid and r.value > 0 and r.details["verified_blocks"] > 0
    w = from_spec({"type": "storage", "test": "seq_write", "size_mib": 4, "path": str(tmp_path)})
    assert w.name == "storage_seq_write" and w.unit == "MB/s"
    with pytest.raises(ValueError):
        from_spec({"type": "storage", "test": "format_c"})
    from apex import matrix
    assert matrix.areas_for("storage_rand_read_qd1", {"type": "storage"}) == ["storage"]


def test_placement_advice(tmp_path):
    proj = tmp_path / "OneDrive" / "NY"
    proj.mkdir(parents=True)
    (proj / "a.uasset").write_bytes(b"x" * 1000)
    rows = storage.placement({"UE project": proj, "Missing": tmp_path / "nope"}, env={})
    r = {x["name"]: x for x in rows}
    assert r["UE project"]["onedrive"] and any("OneDrive" in a for a in r["UE project"]["advice"])
    assert r["Missing"]["exists"] is False
    md = storage.placement_markdown(rows)
    assert "not present" in md and "OneDrive" in md
    locs = storage.default_locations({"LOCALAPPDATA": "C:/Users/u/AppData/Local", "TEMP": "C:/t"})
    assert "UE Zen DDC" in locs and "NVIDIA shader cache (DX)" in locs and "Temp" in locs


def test_cli_bench_and_placement(tmp_path, capsys):
    out = tmp_path / "out"
    rc = main(["--state-dir", str(tmp_path / "st"), "storage", "bench", "--path", str(tmp_path / "t"),
               "--size-mib", "4", "--seconds", "0.2", "--qd", "2", "--out", str(out)])
    assert rc == 0
    data = json.loads((out / "storage.json").read_text())
    assert {r["test"] for r in data["results"]} >= {"seq_write", "seq_read", "rand_read", "rand_write", "verify_all"}
    assert main(["--state-dir", str(tmp_path / "st"), "storage", "placement", "--no-defaults",
                 "--folder", f"Models={tmp_path}"]) == 0
    assert "Models" in capsys.readouterr().out
