#include "structure.h"
#include "pull.h"

namespace sh {

void Structure::finish() {
  const int n = nodes.n; for (BeamDef& b : beams) b.made = len(nodes[b.b].x - nodes[b.a].x);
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

namespace {
// Rayleigh quotient of the free structure: power iteration on M^-1 K about the undeformed shape.
struct Modes {
  const Structure& F; const Hung* B; int nB; const Hanger* H; int nH; Array<BeamB> J; Array<v3> u, w, f, t; Array<float> e;
  Modes(const Structure& F_, const Hung* b, int nb, const Hanger* g, int ng) : F(F_), B(b), nB(nb), H(g), nH(ng), J(F_.nodes.al), u(F_.nodes.al), w(F_.nodes.al), f(F_.nodes.al), t(F_.nodes.al), e(F_.nodes.al) {
    const int n = F.nodes.n + nB; J.resize(F.beams.n); e.resize(3 * F.beams.n + nH); u.resize(n); w.resize(n); f.resize(n); t.resize(n);
    for (int i = 0; i < F.beams.n; ++i) {
      const BeamDef& D = F.beams[i]; BeamState S; const v3 xa = F.nodes[D.a].x, xb = F.nodes[D.b].x; beamInit(D, S, xa, xb);
      const BeamFrame A{rotate(S.qa, {0, 1, 0}), rotate(S.qa, {0, 0, 1})}; float d[6], L; v3 x; beamDeform(xb - xa, A, A, S.L0, d, J[i], x, L);
    }
    for (int i = 0; i < n; ++i) { u[i] = {fsin(i * 1.3f), fcos(i * 2.1f), fsin(i * 0.7f)}; w[i] = {fcos(i * 3.0f), fsin(i * 4.0f), fcos(i * 5.0f)}; }
  }
  float run(int passes) {                                    // leaves in e the energy of each member (axial, twist, bending) and hanger
    const int nf = F.nodes.n, n = nf + nB; double top = 0;
    for (int it = 0; it < passes; ++it) {
      for (int i = 0; i < n; ++i) f[i] = t[i] = {0, 0, 0};
      for (int i = 0; i < F.beams.n; ++i) {
        const BeamDef& D = F.beams[i]; const BeamB& q = J[i]; const v3 dv = u[D.b] - u[D.a]; float d[6], s[6];
        for (int k = 0; k < 6; ++k) d[k] = dot(q.p[k], dv) + dot(q.ta[k], w[D.a]) + dot(q.tb[k], w[D.b]);
        beamStress(D.k, d, s); e[3 * i] = d[0] * s[0]; e[3 * i + 1] = d[1] * s[1]; e[3 * i + 2] = d[2] * s[2] + d[3] * s[3] + d[4] * s[4] + d[5] * s[5];
        for (int k = 0; k < 6; ++k) { f[D.b] += q.p[k] * s[k]; f[D.a] -= q.p[k] * s[k]; t[D.a] += q.ta[k] * s[k]; t[D.b] += q.tb[k] * s[k]; }
      }
      for (int i = 0; i < nH; ++i) {
        const Hanger& g = H[i]; const float x = g.turns ? dot(g.d, w[g.b] - w[g.a]) : dot(g.d, u[g.b] + cross(w[g.b], g.rb) - u[g.a] - cross(w[g.a], g.ra)); const v3 q = g.d * (g.k * x); e[3 * F.beams.n + i] = g.k * x * x;
        if (!g.turns) { f[g.b] += q; f[g.a] -= q; }
        t[g.b] += g.turns ? q : cross(g.rb, q); t[g.a] -= g.turns ? q : cross(g.ra, q);
      }
      double sum = 0; for (int i = 0; i < n; ++i) {
        const float m = i < nf ? F.nodes[i].m : B[i - nf].m; const v3 I = i < nf ? v3{F.nodes[i].J, F.nodes[i].J, F.nodes[i].J} : B[i - nf].J;
        u[i] = f[i] * (1 / m); w[i] = {t[i].x / I.x, t[i].y / I.y, t[i].z / I.z}; sum += m * (double)len2(u[i]) + (double)dot(t[i], w[i]);
      }
      top = std::sqrt(sum); if (!(top > 0)) return 0;
      const float q = (float)(1 / top); for (int i = 0; i < n; ++i) { u[i] *= q; w[i] *= q; }
    }
    return (float)std::sqrt(top);
  }
};
}  // namespace

float Structure::fastest() const { return beams.n ? Modes(*this, nullptr, 0, nullptr, 0).run(400) : 0; }

// Explicit steps of length h need every natural frequency below 2 / h. The fastest modes are stretching waves between
// neighbouring nodes, far above anything that shapes a crash: a member reaches its strength after a millimetre either way.
void Structure::limit(float h, const Hung* hung, int nHung, Hanger* hanger, int nHanger) {
  const float most = 1.45f / h; Modes M(*this, hung, nHung, hanger, nHanger); substep = h;
  // Left and right are treated alike, or the car would pull to one side.
  const int nb = nodes.n + nHung, ne = beams.n + nHanger; Array<int16_t> twin(nodes.al), other(nodes.al); twin.resize(nb); other.resize(ne);
  auto place = [&](int i) { return i < nodes.n ? nodes[i].x : hung[i - nodes.n].x; }; auto flip = [](v3 v) { return v3{v.x, -v.y, v.z}; };
  for (int i = 0; i < nb; ++i) { twin[i] = (int16_t)i; for (int j = 0; j < nb; ++j) if ((i < nodes.n) == (j < nodes.n) && len2(place(j) - flip(place(i))) < 1e-6f) twin[i] = (int16_t)j; }
  for (int i = 0; i < ne; ++i) {
    other[i] = (int16_t)i;
    if (i < beams.n) { for (int j = 0; j < beams.n; ++j) if ((beams[j].a == twin[beams[i].a] && beams[j].b == twin[beams[i].b]) || (beams[j].a == twin[beams[i].b] && beams[j].b == twin[beams[i].a])) other[i] = (int16_t)j; continue; }
    const Hanger& g = hanger[i - beams.n]; for (int j = 0; j < nHanger; ++j) {
      const Hanger& o = hanger[j]; const float along = absf(dot(o.d, flip(g.d)));
      if (o.turns == g.turns && along > 0.999f && ((o.a == twin[g.a] && o.b == twin[g.b] && len2(o.ra - flip(g.ra)) < 1e-6f) || (o.a == twin[g.b] && o.b == twin[g.a] && len2(o.ra - flip(g.rb)) < 1e-6f))) other[i] = (int16_t)(beams.n + j);
    }
  }
  for (int pass = 0; pass < 400; ++pass) {
    const float top = M.run(pass ? 25 : 200); if (top <= most) { if (M.run(200) <= most) break; continue; }
    float worst = 0; for (float x : M.e) worst = maxf(worst, x);
    const float r = maxf(sq(most / top) * 0.98f, 0.5f); const auto by = [&](int c, int d) { return 1 - (1 - r) * std::sqrt(maxf(maxf(M.e[c], M.e[d]) / worst, 0.0f)); };
    for (int i = 0; i < nHanger; ++i) hanger[i].k *= by(3 * beams.n + i, 3 * beams.n + other[beams.n + i] - beams.n);
    for (int i = 0; i < beams.n; ++i) {
      BeamStiffness& k = beams[i].k; const int o = other[i]; k.a *= by(3 * i, 3 * o); k.t *= by(3 * i + 1, 3 * o + 1); const float b = by(3 * i + 2, 3 * o + 2); k.ya *= b; k.yb *= b; k.yc *= b; k.za *= b; k.zb *= b; k.zc *= b;
    }
  }
  // The same for the bound that keeps a bent frame stable (see beamsLoad()): what holds as built is not softened when it wakes up.
  // Here the carriers count as well, with their struts drawn out as far as they go.
  const auto im = [&](int i) { return 1 / (i < nodes.n ? nodes[i].m : hung[i - nodes.n].m); };
  const auto J = [&](int i) { return i < nodes.n ? v3{nodes[i].J, nodes[i].J, nodes[i].J} : hung[i - nodes.n].J; }; const auto ij = [&](int i) { const v3 I = J(i); return 1 / minf(I.x, minf(I.y, I.z)); };
  Array<Pull> pull(nodes.al); Array<float> size(nodes.al), less(nodes.al); pull.resize(nb); size.resize(nb); less.resize(nb);
  for (int pass = 0; pass < 200; ++pass) {
    for (Pull& p : pull) p = Pull{}; bool done = true;
    for (const BeamDef& d : beams) { const v3 c = nodes[d.b].x - nodes[d.a].x; const float iL = 1 / len(c); addPulls(pull[d.a], pull[d.b], d.k, 1, c * iL, iL); }
    for (int i = 0; i < nHanger; ++i) {
      const Hanger& g = hanger[i]; const v3 far = g.rb + g.slide, none{0, 0, 0};
      for (int e = 0; e < 2; ++e) { const int b = e ? g.b : g.a; const v3 a = g.turns ? g.d : cross(e ? (len2(far) > len2(g.rb) ? far : g.rb) : g.ra, g.d), I = J(b); addSpring(pull[b], g.turns ? none : g.d, a, g.k, im(b), ij(b), a.x * a.x / I.x + a.y * a.y / I.y + a.z * a.z / I.z); }
    }
    for (int i = 0; i < nb; ++i) size[i] = topOf(pull[i], im(i), ij(i));
    // Where the two ends of a member want too much together, everything at the end that wants more gives way, and at the other end in
    // proportion. (Softening only the member between them would take it down to nothing while the others keep their stiffness.)
    for (float& q : less) q = 1;
    const auto judge = [&](int a, int b) {
      const float q = 0.995f * sq(kStable / h) / (size[a] + size[b]), top = maxf(size[a], size[b]); if (q >= 0.995f) return; done = false;
      less[a] = minf(less[a], 1 - (1 - q) * size[a] / top); less[b] = minf(less[b], 1 - (1 - q) * size[b] / top);
    };
    for (const BeamDef& d : beams) judge(d.a, d.b);
    for (int i = 0; i < nHanger; ++i) judge(hanger[i].a, hanger[i].b);
    const auto keep = [&](int a, int b) { return minf(less[a], less[b]); };
    for (BeamDef& d : beams) { const float q = keep(d.a, d.b); BeamStiffness& k = d.k; k.a *= q; k.t *= q; k.ya *= q; k.yb *= q; k.yc *= q; k.za *= q; k.zb *= q; k.zc *= q; }
    for (int i = 0; i < nHanger; ++i) hanger[i].k *= keep(hanger[i].a, hanger[i].b);
    if (done) break;
  }
  // A frame element is made for small elastic turns. What has become soft yields before it is twisted or bent by a third of a radian.
  for (BeamDef& d : beams) { const auto within = [](float& most, float k) { if (k > 0) most = minf(most, 0.35f * k); }; within(d.T, d.k.t); within(d.My, d.k.ya); within(d.Mz, d.k.za); }
}

void beamInit(const BeamDef& D, BeamState& S, v3 xa, v3 xb) {
  S = BeamState{}; v3 e = norm(xb - xa), z = norm(D.up - e * dot(D.up, e), perp(e)), y = cross(z, e);
  S.qa = S.qb = frommat({e, y, z}); S.L0 = len(xb - xa); S.fold = S.turnA = S.turnB = 0; S.soft = S.hard = 1; S.broken = 0;
}

BeamLimits beamLimits(const BeamDef& D, const BeamState& S) {
  const float full = S.L0 + S.fold; BeamLimits l; l.T = D.T; l.Nt = D.Nt; l.solid = D.Nt * full / S.L0;       // same metal, shorter and thicker
  // Half of the hardening is there after a hinge has turned by 0.02 rad, or after 4 % of stretch.
  const auto harder = [&](float flow, float half) { return D.harden * flow / (flow + half); };
  auto hinge = [&](float turn) { return turn > 0 ? (D.soften + (1 - D.soften) * fexp(-turn * D.fades)) * (1 + D.bends * harder(turn, 0.02f)) : 1.0f; };
  if (D.made > 0 && full > D.made) l.Nt *= 1 + harder(full / D.made - 1, 0.04f);
  float ha = hinge(S.turnA), hb = hinge(S.turnB);
  l.My[0] = D.My * ha; l.My[1] = D.My * hb; l.Mz[0] = D.Mz * ha; l.Mz[1] = D.Mz * hb;
  l.room = roomOf(D, S); l.stub = stubOf(S);
  l.Nc = l.room > 0 ? D.Nc * (1 + (D.peak - 1) * (S.fold > 0 ? fexp(-kUnpeak * S.fold / full) : 1.0f)) : l.solid;
  return l;
}

// Closest-point return onto the two end surfaces (Simo & Hughes, Computational Inelasticity,
// 1998, ch. 3) with the axial capacity N. With Q_e the weights of surface e and l_e its multiplier,
//     s = X d,   X = (C^-1 + 2 l_0 Q_0 + 2 l_1 Q_1)^-1,   s' Q_e s = 1 where l_e > 0,
// where d is the trial deformation. The multipliers follow from Newton's method on 1/sqrt(s'Qs) = 1, which is
// linear for a single term and so converges in a few passes from any distance.
// The tangent X - X N (N' X N)^-1 N' X is the exact derivative of the returned stress.
static bool returnTo(const BeamStiffness& k, const BeamLimits& l, float N, const float d[6], float s[6], float dp[6], float K[6][6], float& work) {
  const float iN = 1 / sq(N), iT = 1 / sq(l.T);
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
  for (int it = 0; it < 24; ++it) {
    float r[2], H[2][2];
    for (int e = 0; e < 2; ++e) { float q = maxf(f(e), 1e-12f), iq = 1 / std::sqrt(q), g = 0.5f * iq * iq * iq; r[e] = 1 - iq; if (r[e] > 0) on[e] = true; for (int j = 0; j < 2; ++j) H[e][j] = g * dot6(n[e], c[j]); }
    if ((!on[0] || absf(r[0]) < 2e-4f) && (!on[1] || absf(r[1]) < 2e-4f)) break;
    float s0 = on[0] ? r[0] / maxf(H[0][0], 1e-30f) : 0, s1 = on[1] ? r[1] / maxf(H[1][1], 1e-30f) : 0, d0 = s0, d1 = s1;   // each surface on its own
    if (on[0] && on[1]) {
      if (it > 12) { if (r[0] > r[1]) d1 = 0; else d0 = 0; }                                       // in turns: slow, but always arrives
      else {
        float h0 = H[0][0] * 1.002f, h1 = H[1][1] * 1.002f, w = h0 * h1 - H[0][1] * H[1][0];        // pure compression loads both surfaces alike
        d0 = (r[0] * h1 - r[1] * H[0][1]) / w; d1 = (r[1] * h0 - r[0] * H[1][0]) / w;
        if (lam[0] + d0 < 0) { d0 = -lam[0]; d1 = (r[1] - H[1][0] * d0) / h1; } else if (lam[1] + d1 < 0) { d1 = -lam[1]; d0 = (r[0] - H[0][1] * d1) / h0; }
      }
    }
    lam[0] += d0; lam[1] += d1;
    for (int e = 0; e < 2; ++e) if (lam[e] <= 0) { lam[e] = 0; on[e] = false; }
    if (!on[0] && !on[1]) on[f0 >= f1 ? 0 : 1] = true;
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

bool beamReturn(const BeamStiffness& k, const BeamLimits& l, float ahead, const float d[6], float s[6], float dp[6], float K[6][6], float& work) {
  if (d[0] >= 0) return returnTo(k, l, l.Nt, d, s, dp, K, work);
  if (!returnTo(k, l, l.Nc, d, s, dp, K, work)) return false;
  float p = -dp[0]; if (l.room <= 0 || ahead * p <= l.room) return true;
  if (ahead <= 1) {                                          // folded shut on the way: the rest of the path presses on a solid block
    float t[6]; for (int i = 0; i < 6; ++i) t[i] = d[i];
    t[0] = d[0] + l.room; beamStress(k, t, s);
    if (!returnTo(k, l, l.solid, t, s, dp, K, work)) { work = 0; for (int i = 0; i < 6; ++i) dp[i] = 0; }
    dp[0] -= l.room; work += l.room * l.Nc; return true;
  }
  // Mean force over the path 0..ahead p. It rises with p, so there is exactly one answer.
  const float rise = l.solid - l.Nc; float lo = l.Nc, hi = l.solid, N = lo, slope = 0;
  for (int it = 0; it < 12; ++it) {
    float want = ahead * p > l.room ? l.solid - rise * l.room / (ahead * p) : l.Nc, h = N - want;
    slope = ahead * p > l.room ? rise * l.room / (ahead * p * p) : 0;                       // d want / dp
    if (absf(h) < 2e-3f * l.solid) break;
    if (h < 0) lo = N; else hi = N;
    float next = N - h / (1 + slope / k.a); N = next > lo && next < hi ? next : 0.5f * (lo + hi);
    beamStress(k, d, s); p = returnTo(k, l, N, d, s, dp, K, work) ? -dp[0] : 0;
  }
  if (p <= 0) return false;
  const float share = -s[0] / N; float axial = minf(p, l.room) * l.Nc + maxf(p - l.room, 0.0f) * l.solid;
  work += s[0] * -dp[0] + share * axial;
  float v[6]; v[0] = 1 - K[0][0] / k.a; for (int i = 1; i < 6; ++i) v[i] = -K[0][i] / k.a;   // the force rises with the flow: hardening
  float c = share / maxf(v[0], 0.3f), g = c * slope / (1 + slope * c * v[0] / k.a);
  for (int i = 0; i < 6; ++i) for (int j = 0; j < 6; ++j) K[i][j] += g * v[i] * v[j];
  return true;
}

static void finishFlow(BeamState& S, const float dp[6]) { S.L0 = maxf(S.L0 + dp[0], 0.01f); S.fold = maxf(S.fold - dp[0], 0.0f); }
void beamFlow(BeamState& S, const float d[6], const float dp[6], v3 e, quat qa, quat qb) {
  // Each section turns by the smallest rotation after which the chord e has exactly the elastic part of the bending
  // measures, whatever the size of the flow. (d2, d3) are the components of e along the section's z and -y axes, for a stub
  // times the length over what stands in for it, see beamDeform().
  const float now = maxf(absf(S.L0 + d[0]), 1e-6f), longer = std::sqrt(1 + sq(stubOf(S) / now));
  auto bend = [&](quat& q, quat node, float ez, float ey) {
    ez *= longer; ey *= longer; quat f = node * q; float l2 = ey * ey + ez * ez; if (l2 > 0.81f) { float c = 0.9f / std::sqrt(l2); ey *= c; ez *= c; l2 = 0.81f; }
    v3 t = rotate(f, {std::sqrt(1 - l2), ey, ez}); float c = 1 + dot(t, e); v3 x = cross(t, e);
    quat r = c > 1e-4f ? qnorm(quat{x.x, x.y, x.z, c}) : quat{rotate(f, {0, 0, 1}).x, rotate(f, {0, 0, 1}).y, rotate(f, {0, 0, 1}).z, 0};
    q = qnorm(conj(node) * (r * f)); return 2 * len(x) / maxf(c, 0.5f);          // 2 tan(angle / 2)
  };
  // First the twist, about the axis that the twist is measured about (beamDeform).
  const quat fa = qa * S.qa, fb = qb * S.qb; const v3 t = (cross(rotate(fb, {0, 1, 0}), rotate(fa, {0, 0, 1})) - cross(rotate(fb, {0, 0, 1}), rotate(fa, {0, 1, 0}))) * 0.5f, tw = t * (0.5f * dp[1] / maxf(len2(t), 0.1f));
  S.qa = qnorm(conj(qa) * integrate(fa, tw)); S.qb = qnorm(conj(qb) * integrate(fb, -tw));
  S.turnA += bend(S.qa, qa, d[2] - dp[2], -(d[3] - dp[3])); S.turnB += bend(S.qb, qb, d[4] - dp[4], -(d[5] - dp[5]));
  // Two sections that turn a long way about different axes also end up twisted against each other. Half each about the chord,
  // which leaves the bending as it is, brings the twist back to its elastic part.
  const quat ga = qa * S.qa, gb = qb * S.qb; const v3 Ay = rotate(ga, {0, 1, 0}), Az = rotate(ga, {0, 0, 1}), By = rotate(gb, {0, 1, 0}), Bz = rotate(gb, {0, 0, 1});
  float s = 0.5f * (dot(Az, By) - dot(Ay, Bz)), c = 0.5f * (dot(Ay, By) + dot(Az, Bz)); const float m = std::sqrt(s * s + c * c); if (m < 1e-3f) return finishFlow(S, dp);
  const float want = clampf((d[1] - dp[1]) / m, -0.9f, 0.9f), cw = std::sqrt(1 - want * want);      // the measure of twist is m times the sine of the angle
  s /= m; c /= m; float sn = s * cw - c * want, cs = c * cw + s * want; for (int k = 0; k < 2; ++k) { const float r = 1 / std::sqrt(maxf(sq(1 + cs) + sn * sn, 1e-12f)); cs = (1 + cs) * r; sn *= r; }
  S.qa = qnorm(conj(qa) * (quat{e.x * sn, e.y * sn, e.z * sn, cs} * ga)); S.qb = qnorm(conj(qb) * (quat{-e.x * sn, -e.y * sn, -e.z * sn, cs} * gb)); finishFlow(S, dp);
}

}  // namespace sh
