#include "structure.h"

namespace sh {

void Structure::finish() {
  const int n = nodes.n;
  adjStart.resize(n + 1); for (int i = 0; i <= n; ++i) adjStart[i] = 0;
  for (const BeamDef& b : beams) { ++adjStart[b.a + 1]; ++adjStart[b.b + 1]; }
  for (int i = 0; i < n; ++i) adjStart[i + 1] += adjStart[i];
  adjBeam.resize(2 * beams.n);
  Array<int32_t> at(nodes.al); at.resize(n); for (int i = 0; i < n; ++i) at[i] = adjStart[i];
  for (int i = 0; i < beams.n; ++i) { adjBeam[at[beams[i].a]++] = i; adjBeam[at[beams[i].b]++] = i; }

  // Elimination order: repeatedly take the node with the fewest neighbours (minimum degree).
  constexpr int W = BlockSys::kWords;
  Array<uint64_t> g(nodes.al); g.resize(n * W); for (auto& x : g) x = 0;
  auto set = [&](int i, int j) { g[i * W + (j >> 6)] |= 1ull << (j & 63); };
  for (const BeamDef& b : beams) { set(b.a, b.b); set(b.b, b.a); }
  Array<uint8_t> done(nodes.al); done.resize(n); for (auto& x : done) x = 0;
  rank.resize(n);
  auto count = [&](int i) { int c = 0; for (int w = 0; w < W; ++w) for (uint64_t x = g[i * W + w]; x; x &= x - 1) ++c; return c; };
  for (int k = 0; k < n; ++k) {
    int best = -1, bc = 1 << 30;
    for (int i = 0; i < n; ++i) if (!done[i]) { int c = count(i) + (i == anchor ? 1000 : 0); if (c < bc) { bc = c; best = i; } }
    done[best] = 1; rank[best] = (int16_t)k;
    for (int i = 0; i < n; ++i) if (g[best * W + (i >> 6)] >> (i & 63) & 1) {
      for (int w = 0; w < W; ++w) g[i * W + w] |= g[best * W + w];
      g[i * W + (i >> 6)] &= ~(1ull << (i & 63)); g[i * W + (best >> 6)] &= ~(1ull << (best & 63));
    }
  }

  // Pairs that could meet when the car folds: not joined, and not too far apart at rest.
  pairs.n = 0;
  for (int i = 0; i < n; ++i) for (int j = i + 1; j < n; ++j) {
    float d = len(nodes[i].x - nodes[j].x), gap = nodes[i].r + nodes[j].r;
    if (nodes[i].r <= 0 || nodes[j].r <= 0 || d > 1.6f) continue;
    bool joined = false; for (const BeamDef& b : beams) if ((b.a == i && b.b == j) || (b.a == j && b.b == i)) joined = true;
    if (!joined) pairs.push({(int16_t)i, (int16_t)j, minf(gap, 0.8f * d)});
  }
}

void beamInit(const BeamDef& D, BeamState& S, v3 xa, v3 xb) {
  S = BeamState{}; v3 e = norm(xb - xa), z = norm(D.up - e * dot(D.up, e), perp(e)), y = cross(z, e);
  S.qa = S.qb = frommat({e, y, z}); S.L0 = len(xb - xa); S.fold = S.turnA = S.turnB = 0; S.broken = 0;
}

void beamRebase(const BeamDef&, BeamState& S, v3 c, quat qa, quat qb) {
  v3 e = norm(c), z = rotate(qa * S.qa, {0, 0, 1}); z = norm(z - e * dot(z, e), perp(e)); quat f = frommat({e, cross(z, e), z});
  S.qa = qnorm(conj(qa) * f); S.qb = qnorm(conj(qb) * f); S.L0 = len(c);
}

BeamLimits beamLimits(const BeamDef& D, const BeamState& S, float n) {
  BeamLimits l; l.T = D.T;
  auto hinge = [&](float turn) { return D.soften + (1 - D.soften) * fexp(-turn * 4.0f); };
  float ha = hinge(S.turnA), hb = hinge(S.turnB);
  l.My[0] = D.My * ha; l.My[1] = D.My * hb; l.Mz[0] = D.Mz * ha; l.Mz[1] = D.Mz * hb;
  if (n >= 0) { l.N = D.Nt; return l; }
  float full = S.L0 + S.fold, strain = S.fold / full, solid = 1 - D.squash;
  l.N = D.Nc * (1 + (D.peak - 1) * fexp(-strain * 40));
  if (strain > solid - 0.08f) l.N *= 1 + sq((strain - solid + 0.08f) * 25) * 1.5f;     // folds touch: it turns into a solid block
  return l;
}

// Closest-point return onto the two end surfaces (Simo & Hughes, Computational Inelasticity,
// 1998, ch. 3). With Q_e the weights of surface e and l_e its multiplier,
//     s = X d,   X = (C^-1 + 2 l_0 Q_0 + 2 l_1 Q_1)^-1,   s' Q_e s = 1 where l_e > 0,
// where d is the trial deformation. The multipliers follow from Newton's method on 1/sqrt(s'Qs) = 1, which is
// linear for a single term and so converges in a few passes from any distance.
// The tangent X - X N (N' X N)^-1 N' X is the exact derivative of the returned stress.
bool beamReturn(const BeamDef& D, const BeamState& S, const float d[6], float s[6], float dp[6], float K[6][6], float& work) {
  BeamLimits l = beamLimits(D, S, s[0]); const BeamStiffness& k = D.k;
  const float iN = 1 / sq(l.N), iT = 1 / sq(l.T);
  const float iy[2] = {1 / sq(l.My[0]), 1 / sq(l.My[1])}, iz[2] = {1 / sq(l.Mz[0]), 1 / sq(l.Mz[1])};
  auto f = [&](int e) { return sq(s[0]) * iN + sq(s[1]) * iT + sq(s[2 + 2 * e]) * iy[e] + sq(s[3 + 2 * e]) * iz[e]; };
  float f0 = f(0), f1 = f(1);
  if (f0 <= 1 && f1 <= 1) return false;
  float lam[2] = {0, 0}; bool on[2] = {f0 > 1, f1 > 1};
  float x0 = k.a, x1 = k.t, y0 = k.ya, y1 = k.yb, yc = k.yc, z0 = k.za, z1 = k.zb, zc = k.zc;      // X, whose shape is that of C
  float n[2][6], c[2][6];                                                                          // normals and X times the normals
  auto update = [&] {
    float a = 2 * (lam[0] + lam[1]); x0 = k.a / (1 + k.a * a * iN); x1 = k.t / (1 + k.t * a * iT);
    float p = 2 * lam[0] * iy[0], q = 2 * lam[1] * iy[1], w = 1 / ((1 + k.ya * p) * (1 + k.yb * q) - k.yc * k.yc * p * q);
    y0 = (k.ya * (1 + k.yb * q) - k.yc * k.yc * q) * w; y1 = (k.yb * (1 + k.ya * p) - k.yc * k.yc * p) * w; yc = k.yc * w;
    p = 2 * lam[0] * iz[0]; q = 2 * lam[1] * iz[1]; w = 1 / ((1 + k.za * p) * (1 + k.zb * q) - k.zc * k.zc * p * q);
    z0 = (k.za * (1 + k.zb * q) - k.zc * k.zc * q) * w; z1 = (k.zb * (1 + k.za * p) - k.zc * k.zc * p) * w; zc = k.zc * w;
    s[0] = x0 * d[0]; s[1] = x1 * d[1]; s[2] = y0 * d[2] + yc * d[4]; s[4] = yc * d[2] + y1 * d[4]; s[3] = z0 * d[3] + zc * d[5]; s[5] = zc * d[3] + z1 * d[5];
    for (int e = 0; e < 2; ++e) {
      float ny = 2 * s[2 + 2 * e] * iy[e], nz = 2 * s[3 + 2 * e] * iz[e];
      for (int i = 0; i < 6; ++i) n[e][i] = c[e][i] = 0;
      n[e][0] = 2 * s[0] * iN; n[e][1] = 2 * s[1] * iT; n[e][2 + 2 * e] = ny; n[e][3 + 2 * e] = nz;
      c[e][0] = x0 * n[e][0]; c[e][1] = x1 * n[e][1]; if (e == 0) { c[e][2] = y0 * ny; c[e][4] = yc * ny; c[e][3] = z0 * nz; c[e][5] = zc * nz; } else { c[e][2] = yc * ny; c[e][4] = y1 * ny; c[e][3] = zc * nz; c[e][5] = z1 * nz; }
    }
  };
  auto dot6 = [](const float* a, const float* b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] + a[4] * b[4] + a[5] * b[5]; };
  update();
  for (int it = 0; it < 14; ++it) {
    float r[2], H[2][2];
    for (int e = 0; e < 2; ++e) { float q = maxf(f(e), 1e-12f), iq = 1 / std::sqrt(q); if (!on[e] && q > 1.0005f) on[e] = true; r[e] = on[e] ? 1 - iq : 0; float g = 0.5f * iq * iq * iq; for (int j = 0; j < 2; ++j) H[e][j] = g * dot6(n[e], c[j]); }
    if (absf(r[0]) < 2e-4f && absf(r[1]) < 2e-4f) break;
    float d0, d1;
    if (on[0] && on[1]) { H[0][0] *= 1.002f; H[1][1] *= 1.002f;                       // pure compression loads both surfaces alike
      float w = H[0][0] * H[1][1] - H[0][1] * H[1][0]; d0 = (r[0] * H[1][1] - r[1] * H[0][1]) / w; d1 = (r[1] * H[0][0] - r[0] * H[1][0]) / w; }
    else { d0 = on[0] ? r[0] / maxf(H[0][0], 1e-30f) : 0; d1 = on[1] ? r[1] / maxf(H[1][1], 1e-30f) : 0; }
    lam[0] += d0; lam[1] += d1;
    for (int e = 0; e < 2; ++e) if (lam[e] < 0) { lam[e] = 0; on[e] = false; }
    if (!on[0] && !on[1]) { on[0] = f0 >= f1; on[1] = !on[0]; }
    update();
  }
  work = 0; for (int i = 0; i < 6; ++i) { dp[i] = lam[0] * n[0][i] + lam[1] * n[1][i]; work += s[i] * dp[i]; for (int j = 0; j < 6; ++j) K[i][j] = 0; }
  K[0][0] = x0; K[1][1] = x1; K[2][2] = y0; K[4][4] = y1; K[2][4] = K[4][2] = yc; K[3][3] = z0; K[5][5] = z1; K[3][5] = K[5][3] = zc;
  // Remove the direction(s) in which the section flows.
  float a[2][6]; int na = 0;
  if (lam[0] > 0) { float q = dot6(n[0], c[0]); if (q > 1e-20f) { q = 1 / std::sqrt(q); for (int i = 0; i < 6; ++i) a[na][i] = c[0][i] * q; ++na; } }
  if (lam[1] > 0) {
    float v[6], nn[6]; for (int i = 0; i < 6; ++i) { v[i] = c[1][i]; nn[i] = n[1][i]; }
    float q0 = dot6(n[1], c[1]);
    if (na) { float q = dot6(n[0], c[0]), t = dot6(n[0], c[1]) / q; for (int i = 0; i < 6; ++i) { v[i] -= t * c[0][i]; nn[i] -= t * n[0][i]; } }
    float q = dot6(nn, v); if (q > 1e-3f * q0 && q > 1e-20f) { q = 1 / std::sqrt(q); for (int i = 0; i < 6; ++i) a[na][i] = v[i] * q; ++na; }
  }
  for (int e = 0; e < na; ++e) for (int i = 0; i < 6; ++i) for (int j = 0; j < 6; ++j) K[i][j] -= 0.995f * a[e][i] * a[e][j];
  return true;
}

void beamFlow(BeamState& S, const float dp[6], v3 e, v3 y, v3 z, quat qa, quat qb) {
  // d2 = +(rotation of end a about y), d3 = +(about z), likewise at b; the section frame turns
  // the other way relative to its node, so that the node keeps its position and the stress drops.
  auto turn = [&](quat& q, quat node, float ay, float az, float ax) { v3 r = y * ay + z * az + e * ax; q = qnorm(conj(node) * integrate(node * q, r * -1.0f)); };
  turn(S.qa, qa, dp[2], dp[3], -0.5f * dp[1]); turn(S.qb, qb, dp[4], dp[5], 0.5f * dp[1]);
  S.L0 = maxf(S.L0 + dp[0], 0.01f); S.fold = maxf(S.fold - dp[0], 0.0f);
  S.turnA += std::sqrt(sq(dp[2]) + sq(dp[3])); S.turnB += std::sqrt(sq(dp[4]) + sq(dp[5]));
}

}  // namespace sh
