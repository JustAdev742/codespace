#include "blocksolver.h"

namespace sh {

void BlockSys::init(const Allocator& al, int maxBlocks, int maxSlots, int maxUpdates) {
  rowOf.al = slotTab.al = upd.al = A.al = invL.al = x.al = &al;
  tabN = maxBlocks;
  rowOf.reserve(maxSlots); A.reserve(maxSlots);
  invL.reserve(maxBlocks); x.reserve(maxBlocks);
  slotTab.resize(maxBlocks * maxBlocks);
  upd.reserve(maxUpdates);
}

// Pattern of L below the diagonal: each column hands its rows to its parent in the elimination tree.
static void fillPattern(int n, const uint64_t (*adj)[BlockSys::kWords], uint64_t (*pat)[BlockSys::kWords]) {
  constexpr int W = BlockSys::kWords;
  for (int j = 0; j < n; ++j) for (int w = 0; w < W; ++w) {                   // keep rows > j
    uint64_t m = adj[j][w];
    if (w < (j >> 6)) m = 0; else if (w == (j >> 6)) m &= (j & 63) == 63 ? 0 : (~0ull << ((j & 63) + 1));
    pat[j][w] = m;
  }
  for (int j = 0; j < n; ++j) {
    int parent = -1;
    for (int w = 0; w < W && parent < 0; ++w) if (pat[j][w]) for (int b = 0; b < 64; ++b) if (pat[j][w] >> b & 1) { parent = w * 64 + b; break; }
    if (parent < 0) continue;
    for (int w = 0; w < W; ++w) pat[parent][w] |= pat[j][w];
    pat[parent][parent >> 6] &= ~(1ull << (parent & 63));
  }
}

void BlockSys::count(int n, const uint64_t (*adj)[kWords], int& slots, int& updates) {
  uint64_t pat[kMaxN][kWords]; fillPattern(n, adj, pat); slots = updates = 0;
  for (int j = 0; j < n; ++j) { int c = 0; for (int w = 0; w < kWords; ++w) for (uint64_t m = pat[j][w]; m; m &= m - 1) ++c; slots += c + 1; updates += c * (c + 1) / 2; }
}

bool BlockSys::analyse(int n_, const uint64_t (*adj)[kWords]) {
  n = n_;
  uint64_t pat[kMaxN][kWords]; fillPattern(n, adj, pat);
  for (int i = 0; i < n * tabN; ++i) slotTab[i] = 0xffff;
  int slots = 0;
  for (int j = 0; j < n; ++j) {
    colPtr[j] = (uint16_t)slots;
    if (slots + 1 > rowOf.cap) return false;
    rowOf.n = slots; rowOf.push((uint16_t)j); slotTab[j * tabN + j] = (uint16_t)slots++;
    for (int i = j + 1; i < n; ++i) if (pat[j][i >> 6] >> (i & 63) & 1) {
      if (slots + 1 > rowOf.cap) return false;
      rowOf.push((uint16_t)i); slotTab[i * tabN + j] = (uint16_t)slots++;
    }
  }
  colPtr[n] = (uint16_t)slots;
  if (slots > A.cap) return false;
  A.n = slots; invL.n = n; x.n = n;
  upd.clear();
  for (int j = 0; j < n; ++j) {
    updPtr[j] = (uint16_t)upd.n;
    for (int b = colPtr[j] + 1; b < colPtr[j + 1]; ++b)
      for (int a = b; a < colPtr[j + 1]; ++a) {
        if (upd.n == upd.cap || upd.n >= 65535) return false;
        upd.push({slotTab[rowOf[a] * tabN + rowOf[b]], (uint16_t)a, (uint16_t)b});
      }
  }
  updPtr[n] = (uint16_t)upd.n;
  return true;
}

void BlockSys::clear() {
  for (int i = 0; i < A.n; ++i) A[i].zero();
  for (int i = 0; i < n; ++i) x[i].zero();
}

// C -= A * B^T
static SH_INLINE void gemmSub(Block6& C, const Block6& A, const Block6& B) {
  f4 a0[6], a1[6];
  for (int k = 0; k < 6; ++k) { a0[k] = load4(A.a + 8 * k); a1[k] = load4(A.a + 8 * k + 4); }
  for (int c = 0; c < 6; ++c) {
    f4 lo = load4(C.a + 8 * c), hi = load4(C.a + 8 * c + 4);
    for (int k = 0; k < 6; ++k) { f4 s = splat(B.a[8 * k + c]); lo = lo - a0[k] * s; hi = hi - a1[k] * s; }
    store4(C.a + 8 * c, lo); store4(C.a + 8 * c + 4, hi);
  }
}

bool BlockSys::factor() {
  for (int j = 0; j < n; ++j) {
    Block6& D = A[colPtr[j]]; Block6& I = invL[j];
    // Scalar Cholesky of the diagonal block, then the inverse of its factor.
    float L[6][6];
    for (int c = 0; c < 6; ++c) {
      float d = D.at(c, c);
      for (int k = 0; k < c; ++k) d -= L[c][k] * L[c][k];
      if (!(d > 0)) return false;
      float id = 1.0f / std::sqrt(d); L[c][c] = id;           // stores the reciprocal
      for (int r = c + 1; r < 6; ++r) {
        float s = D.at(r, c);
        for (int k = 0; k < c; ++k) s -= L[r][k] * L[c][k];
        L[r][c] = s * id;
      }
    }
    I.zero();
    for (int c = 0; c < 6; ++c) {
      I.at(c, c) = L[c][c];
      for (int r = c + 1; r < 6; ++r) {
        float s = 0;
        for (int k = c; k < r; ++k) s -= L[r][k] * I.at(k, c);
        I.at(r, c) = s * L[r][r];
      }
    }
    // L_ij = A_ij * L_jj^-T
    for (int s = colPtr[j] + 1; s < colPtr[j + 1]; ++s) {
      Block6& B = A[s];
      f4 b0[6], b1[6];
      for (int k = 0; k < 6; ++k) { b0[k] = load4(B.a + 8 * k); b1[k] = load4(B.a + 8 * k + 4); }
      for (int c = 5; c >= 0; --c) {
        f4 lo = b0[0] * splat(I.at(c, 0)), hi = b1[0] * splat(I.at(c, 0));
        for (int k = 1; k <= c; ++k) { f4 t = splat(I.at(c, k)); lo = lo + b0[k] * t; hi = hi + b1[k] * t; }
        store4(B.a + 8 * c, lo); store4(B.a + 8 * c + 4, hi);
      }
    }
    for (int u = updPtr[j]; u < updPtr[j + 1]; ++u) gemmSub(A[upd[u].dst], A[upd[u].a], A[upd[u].b]);
  }
  return true;
}

void BlockSys::solve(Vec6* r) const {
  for (int j = 0; j < n; ++j) {
    const Block6& I = invL[j];
    f4 lo = zero4(), hi = zero4();
    for (int k = 0; k < 6; ++k) { f4 s = splat(r[j].v[k]); lo = lo + load4(I.a + 8 * k) * s; hi = hi + load4(I.a + 8 * k + 4) * s; }
    store4(r[j].v, lo); store4(r[j].v + 4, hi);
    for (int s = colPtr[j] + 1; s < colPtr[j + 1]; ++s) {
      const Block6& B = A[s]; float* t = r[rowOf[s]].v;
      f4 a = load4(t), b = load4(t + 4);
      for (int k = 0; k < 6; ++k) { f4 q = splat(r[j].v[k]); a = a - load4(B.a + 8 * k) * q; b = b - load4(B.a + 8 * k + 4) * q; }
      store4(t, a); store4(t + 4, b);
    }
  }
  for (int j = n - 1; j >= 0; --j) {
    float t[6];
    for (int k = 0; k < 6; ++k) t[k] = r[j].v[k];
    for (int s = colPtr[j] + 1; s < colPtr[j + 1]; ++s) {
      const Block6& B = A[s]; f4 a = load4(r[rowOf[s]].v), b = load4(r[rowOf[s]].v + 4);
      for (int k = 0; k < 6; ++k) t[k] -= hsum(load4(B.a + 8 * k) * a + load4(B.a + 8 * k + 4) * b);
    }
    const Block6& I = invL[j];
    for (int c = 0; c < 6; ++c) { float s = 0; for (int k = c; k < 6; ++k) s += I.at(k, c) * t[k]; r[j].v[c] = s; }
    r[j].v[6] = r[j].v[7] = 0;
  }
}

}  // namespace sh
