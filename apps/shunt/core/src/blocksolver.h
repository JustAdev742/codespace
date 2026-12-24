// Sparse block Cholesky for symmetric positive definite systems made of 6x6
// blocks (one block per rigid node, cluster or set of flex modes).
//
// The elimination order is the block index order. `analyse` finds the fill-in
// with bitsets and records every block operation, so `factor` runs a flat list
// with no searching. Blocks are column major, each column padded to 8 floats.
#pragma once
#include "mem.h"

namespace sh {

struct alignas(16) Block6 {
  float a[48];
  void zero() { for (int i = 0; i < 48; i += 4) store4(a + i, zero4()); }
  float& at(int r, int c) { return a[c * 8 + r]; }
  float at(int r, int c) const { return a[c * 8 + r]; }
};
struct alignas(16) Vec6 {
  float v[8];
  void zero() { store4(v, zero4()); store4(v + 4, zero4()); }
  float& operator[](int i) { return v[i]; }
  float operator[](int i) const { return v[i]; }
  v3 lin() const { return {v[0], v[1], v[2]}; }
  v3 ang() const { return {v[3], v[4], v[5]}; }
  void set(v3 l, v3 w) { v[0] = l.x; v[1] = l.y; v[2] = l.z; v[3] = w.x; v[4] = w.y; v[5] = w.z; v[6] = v[7] = 0; }
};

struct BlockSys {
  static constexpr int kMaxN = 256;
  static constexpr int kWords = kMaxN / 64;
  struct Update { uint16_t dst, a, b; };       // L[dst] -= L[a] * L[b]^T

  int n = 0;
  // Column j owns slots colPtr[j] .. colPtr[j+1]-1; the first is the diagonal.
  uint16_t colPtr[kMaxN + 1];
  uint16_t updPtr[kMaxN + 1];
  Array<uint16_t> rowOf;                       // block row of every slot
  Array<uint16_t> slotTab;                     // n*n -> slot (0xffff if structurally zero)
  Array<Update> upd;
  Array<Block6> A;                             // assembled matrix, overwritten by its factor
  Array<Block6> invL;                          // inverse Cholesky factor of each diagonal block
  Array<Vec6> x;                               // right-hand side in, solution out
  int tabN = 0;

  void init(const Allocator& al, int maxBlocks, int maxSlots, int maxUpdates);
  static void count(int n, const uint64_t (*adj)[kWords], int& slots, int& updates);   // storage that `analyse` will need
  // adj[j] has bit i set when blocks i and j are coupled (any order). Returns false if out of slots.
  bool analyse(int n, const uint64_t (*adj)[kWords]);
  int slot(int i, int j) const { return i >= j ? slotTab[i * tabN + j] : slotTab[j * tabN + i]; }
  void clear();
  bool factor();                               // false if not positive definite
  void solve() { solve(x.d); }
  void solve(Vec6* rhs) const;                 // in place, reusing the factor
};

// Adds u kv' to the block of rows u and columns v, where kv is v times the stiffness. Of a diagonal block only the lower triangle is
// ever read, so there the upper half of the last two columns is left out.
SH_INLINE void addOuter(Block6& B, const Vec6& u, const Vec6& kv, bool diagonal = false) {
  const f4 u0 = load4(u.v), u1 = load4(u.v + 4), k0 = load4(kv.v), k1 = load4(kv.v + 4); float* a = B.a;
  const auto lo = [&](int c, f4 k) { store4(a + 8 * c, load4(a + 8 * c) + u0 * k); };
  const auto hi = [&](int c, f4 k) { store4(a + 8 * c + 4, load4(a + 8 * c + 4) + u1 * k); };
  const f4 c0 = shuffle4<0, 0, 0, 0>(k0, k0), c1 = shuffle4<1, 1, 1, 1>(k0, k0), c2 = shuffle4<2, 2, 2, 2>(k0, k0), c3 = shuffle4<3, 3, 3, 3>(k0, k0), c4 = shuffle4<0, 0, 0, 0>(k1, k1), c5 = shuffle4<1, 1, 1, 1>(k1, k1);
  lo(0, c0); hi(0, c0); lo(1, c1); hi(1, c1); lo(2, c2); hi(2, c2); lo(3, c3); hi(3, c3); if (!diagonal) lo(4, c4); hi(4, c4); if (!diagonal) lo(5, c5); hi(5, c5);
}
SH_INLINE Vec6 scaled(const Vec6& u, float k) { Vec6 o; const f4 s = splat(k); store4(o.v, load4(u.v) * s); store4(o.v + 4, load4(u.v + 4) * s); return o; }

}  // namespace sh
