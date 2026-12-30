"""Minimal GGUF reader (enough to pull F32/F16 tensors out of a model file).

Written for this project so the weight statistics do not depend on an external
package. Only the parts of the format we need are implemented.
Format reference: the GGUF specification in the ggml repository.
"""
from __future__ import annotations

import mmap
import struct
from dataclasses import dataclass

import numpy as np

_SCALAR = {0: "<B", 1: "<b", 2: "<H", 3: "<h", 4: "<I", 5: "<i", 6: "<f", 7: "<?", 10: "<Q", 11: "<q", 12: "<d"}
GGML_F32, GGML_F16 = 0, 1


@dataclass
class TensorInfo:
    name: str
    shape: tuple[int, ...]
    ggml_type: int
    offset: int  # relative to the start of the tensor-data section


class GGUF:
    def __init__(self, path: str):
        self._f = open(path, "rb")
        self._m = mmap.mmap(self._f.fileno(), 0, access=mmap.ACCESS_READ)
        self._p = 0
        if self._read(4) != b"GGUF":
            raise ValueError("not a GGUF file")
        self.version = self._u32()
        n_tensors, n_kv = self._u64(), self._u64()
        self.metadata: dict[str, object] = {}
        for _ in range(n_kv):
            key = self._string()
            self.metadata[key] = self._value(self._u32())
        self.tensors: dict[str, TensorInfo] = {}
        for _ in range(n_tensors):
            name = self._string()
            ndim = self._u32()
            # GGUF stores dimensions innermost-first; reverse to numpy order.
            dims = tuple(self._u64() for _ in range(ndim))[::-1]
            ttype = self._u32()
            self.tensors[name] = TensorInfo(name, dims, ttype, self._u64())
        align = int(self.metadata.get("general.alignment", 32))
        self._data_start = (self._p + align - 1) // align * align

    # -- low level -----------------------------------------------------
    def _read(self, n: int) -> bytes:
        b = self._m[self._p:self._p + n]
        self._p += n
        return b

    def _u32(self) -> int:
        return struct.unpack("<I", self._read(4))[0]

    def _u64(self) -> int:
        return struct.unpack("<Q", self._read(8))[0]

    def _string(self) -> str:
        return self._read(self._u64()).decode("utf-8", errors="replace")

    def _value(self, vtype: int):
        if vtype in _SCALAR:
            fmt = _SCALAR[vtype]
            return struct.unpack(fmt, self._read(struct.calcsize(fmt)))[0]
        if vtype == 8:
            return self._string()
        if vtype == 9:
            etype, count = self._u32(), self._u64()
            return [self._value(etype) for _ in range(count)]
        raise ValueError(f"unknown GGUF value type {vtype}")

    # -- tensors -------------------------------------------------------
    def tensor(self, name: str) -> np.ndarray:
        """Return a float32 copy of an F32 or F16 tensor."""
        info = self.tensors[name]
        count = int(np.prod(info.shape))
        start = self._data_start + info.offset
        if info.ggml_type == GGML_F16:
            a = np.frombuffer(self._m, dtype="<f2", count=count, offset=start)
        elif info.ggml_type == GGML_F32:
            a = np.frombuffer(self._m, dtype="<f4", count=count, offset=start)
        else:
            raise ValueError(f"{name}: tensor type {info.ggml_type} not supported by this reader")
        return a.astype(np.float32).reshape(info.shape)
