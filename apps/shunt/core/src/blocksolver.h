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

// Adds s * u v^T to block (rows u, cols v).
SH_INLINE void addOuter(Block6& B, const float* u, const float* v, float s) {
  f4 u0 = load4(u), u1 = load4(u + 4);
  for (int c = 0; c < 6; ++c) {
    f4 k = splat(v[c] * s);
    store4(B.a + 8 * c, load4(B.a + 8 * c) + u0 * k);
    store4(B.a + 8 * c + 4, load4(B.a + 8 * c + 4) + u1 * k);
  }
}

}  // namespace sh
