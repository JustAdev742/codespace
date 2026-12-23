// Structural solver bake-off (stage 3). Three solvers run the same frame element, nodes,
// masses and loads; only the way the equations are solved differs:
//   xpbd      extended position-based dynamics, one 6x6 constraint per element, small substeps
//             (Macklin et al. 2016, "XPBD"; 2019, "Small Steps in Physics Simulation")
//   vbd       vertex block descent, one 6x6 solve per node and sweep, with Chebyshev
//             acceleration (Chen et al. 2024, "Vertex Block Descent")
//   implicit  linearly implicit midpoint with a sparse block Cholesky factorisation
//             (co-rotational, one linear solve per step)
// plus the explicit node-beam baseline on a calibrated lattice of the same part.
//
// Test: a load is applied suddenly to an undamped part at rest. The mean of the response is
// the static deflection, its frequency the first natural frequency, its decay the numerical
// damping. usage: bakeoff <part> <solver> <hz> <iterations> <variant>
#include <algorithm>
#include <array>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include "../parts.h"
#include "../../core/src/beam.h"

using namespace sh; using namespace parts;
static v3 tov3(d3 a) { return {(float)a.x, (float)a.y, (float)a.z}; }
static Allocator heapAlloc() { Allocator a; a.alloc = [](size_t n, size_t al, void*) -> void* { void* p = nullptr; return posix_memalign(&p, al < 16 ? 16 : al, n) ? nullptr : p; }; a.free = [](void* p, void*) { std::free(p); }; return a; }

struct Node { d3 x; quat q; v3 v, w; float m, J; bool fixed; v3 f, t; };
struct Elem { int a, b; BeamStiffness k; float L0; BeamFrame ea, eb; };   // section frames in node axes
struct Rig {
  std::vector<Node> n; std::vector<Elem> e; std::vector<std::vector<int>> at;
  static BeamFrame turn(quat q, const BeamFrame& f) { return {rotate(q, f.x), rotate(q, f.y), rotate(q, f.z)}; }
  void deform(const Elem& el, float d[6], BeamB& J, v3& e1, float& L) const { const Node &A = n[el.a], &B = n[el.b]; beamDeform(tov3(B.x - A.x), turn(A.q, el.ea), turn(B.q, el.eb), el.L0, d, J, e1, L); }
};
// Splits every member into k equal elements.
Part refine(const Part& p, int k) {
  Part f = p; f.members.clear();
  for (auto& m : p.members) { int prev = m.a; for (int i = 1; i <= k; ++i) { int nx = m.b; if (i < k) { nx = (int)f.nodes.size(); f.nodes.push_back(lerp(p.nodes[m.a], p.nodes[m.b], (float)i / k)); } f.members.push_back({prev, nx, m.sec, m.up}); prev = nx; } }
  return f;
}
Rig build(const Part& p) {
  Rig r; for (v3 x : p.nodes) { Node n{}; n.x = {x.x, x.y, x.z}; r.n.push_back(n); } r.at.resize(p.nodes.size());
  for (auto& m : p.members) {
    const Section& s = p.secs[m.sec]; v3 c = p.nodes[m.b] - p.nodes[m.a]; float L = len(c); v3 x = c * (1 / L), z = norm(m.up - x * dot(m.up, x)), y = cross(z, x);
    BeamSection bs{(float)(s.E * s.A), (float)(s.G * s.J), (float)(s.E * s.Iy), (float)(s.E * s.Iz), 0, 0};
    Elem e{m.a, m.b, beamStiffness(bs, L), L, {x, y, z}, {x, y, z}}; int id = (int)r.e.size(); r.e.push_back(e); r.at[m.a].push_back(id); r.at[m.b].push_back(id);
    float half = (float)(0.5 * s.rho * s.A) * L; for (int i : {m.a, m.b}) { r.n[i].m += half; r.n[i].J += (float)(0.5 * s.rho * (s.Iy + s.Iz)) * L; }
  }
  for (int c : p.clamped) r.n[c].fixed = true;
  return r;
}
v3 rotvec(quat from, quat to) { quat d = to * conj(from); if (d.w < 0) d = {-d.x, -d.y, -d.z, -d.w}; return v3{d.x, d.y, d.z} * 2.0f; }   // small angles

struct Solver { virtual ~Solver() {} virtual void step(Rig&, float dt) = 0; };

// ---- XPBD ---------------------------------------------------------------------------------
static bool solve6(float A[6][6], float b[6]) {   // in-place Cholesky
  for (int c = 0; c < 6; ++c) { float d = A[c][c]; for (int k = 0; k < c; ++k) d -= A[c][k] * A[c][k]; if (!(d > 0)) return false; d = 1 / std::sqrt(d); A[c][c] = d; for (int r = c + 1; r < 6; ++r) { float s = A[r][c]; for (int k = 0; k < c; ++k) s -= A[r][k] * A[c][k]; A[r][c] = s * d; } }
  for (int i = 0; i < 6; ++i) { float s = b[i]; for (int k = 0; k < i; ++k) s -= A[i][k] * b[k]; b[i] = s * A[i][i]; }
  for (int i = 5; i >= 0; --i) { float s = b[i]; for (int k = i + 1; k < 6; ++k) s -= A[k][i] * b[k]; b[i] = s * A[i][i]; }
  return true;
}
struct Xpbd : Solver {
  int iters; bool midpoint; std::vector<Node> old; std::vector<std::array<float, 6>> lam;
  Xpbd(int i, bool m) : iters(i), midpoint(m) {}
  void step(Rig& r, float dt) override {
    float h = midpoint ? dt * 0.5f : dt; old = r.n; lam.assign(r.e.size(), {});
    for (Node& n : r.n) if (!n.fixed) { v3 v = n.v + n.f * (h / n.m), w = n.w + n.t * (h / n.J); n.x += v * h; n.q = integrate(n.q, w * h); }
    const float ih2 = 1 / (h * h);
    for (int it = 0; it < iters; ++it) for (size_t k = 0; k < r.e.size(); ++k) {
      const Elem& e = r.e[k]; Node &A = r.n[e.a], &B = r.n[e.b]; float d[6]; BeamB J; v3 e1; float L; r.deform(e, d, J, e1, L); float* l = lam[k].data();
      float wa = A.fixed ? 0 : 1 / A.m, wb = B.fixed ? 0 : 1 / B.m, ja = A.fixed ? 0 : 1 / A.J, jb = B.fixed ? 0 : 1 / B.J, W[6][6], rhs[6];
      for (int i = 0; i < 6; ++i) for (int j = 0; j <= i; ++j) W[i][j] = (wa + wb) * dot(J.p[i], J.p[j]) + ja * dot(J.ta[i], J.ta[j]) + jb * dot(J.tb[i], J.tb[j]);
      const BeamStiffness& c = e.k; float dy = c.y0 * c.y0 - c.y1 * c.y1, dz = c.z0 * c.z0 - c.z1 * c.z1;         // compliance C^-1 / h^2
      float ca = ih2 / c.a, ct = ih2 / c.t, y0 = c.y0 / dy * ih2, y1 = -c.y1 / dy * ih2, z0 = c.z0 / dz * ih2, z1 = -c.z1 / dz * ih2;
      W[0][0] += ca; W[1][1] += ct; W[2][2] += y0; W[4][4] += y0; W[4][2] += y1; W[3][3] += z0; W[5][5] += z0; W[5][3] += z1;
      rhs[0] = -d[0] - ca * l[0]; rhs[1] = -d[1] - ct * l[1]; rhs[2] = -d[2] - y0 * l[2] - y1 * l[4]; rhs[4] = -d[4] - y1 * l[2] - y0 * l[4]; rhs[3] = -d[3] - z0 * l[3] - z1 * l[5]; rhs[5] = -d[5] - z1 * l[3] - z0 * l[5];
      if (!solve6(W, rhs)) continue; v3 p{0, 0, 0}, ta{0, 0, 0}, tb{0, 0, 0}; for (int i = 0; i < 6; ++i) { l[i] += rhs[i]; p += J.p[i] * rhs[i]; ta += J.ta[i] * rhs[i]; tb += J.tb[i] * rhs[i]; }
      A.x += p * -wa; B.x += p * wb; if (ja > 0) A.q = integrate(A.q, ta * ja); if (jb > 0) B.q = integrate(B.q, tb * jb);
    }
    for (size_t i = 0; i < r.n.size(); ++i) { Node& n = r.n[i]; const Node& o = old[i]; if (n.fixed) continue; v3 dx = tov3(n.x - o.x), da = rotvec(o.q, n.q); if (midpoint) { n.v = dx * (2 / h) - o.v; n.w = da * (2 / h) - o.w; n.x = o.x + dx * 2.0f; n.q = integrate(o.q, da * 2.0f); } else { n.v = dx * (1 / h); n.w = da * (1 / h); } }
  }
};

// ---- Vertex Block Descent --------------------------------------------------------------------
struct Vbd : Solver {
  int iters; bool midpoint; float rho; std::vector<Node> old, prev, prev2; std::vector<d3> yx; std::vector<quat> yq;
  Vbd(int i, bool m, float rho_) : iters(i), midpoint(m), rho(rho_) {}
  void step(Rig& r, float dt) override {
    float h = midpoint ? dt * 0.5f : dt; old = r.n; size_t N = r.n.size(); yx.resize(N); yq.resize(N);
    for (size_t i = 0; i < N; ++i) { Node& n = r.n[i]; if (n.fixed) continue; yx[i] = n.x + (n.v + n.f * (h / n.m)) * h; yq[i] = integrate(n.q, (n.w + n.t * (h / n.J)) * h); n.x = yx[i]; n.q = yq[i]; }
    float omega = 1; prev = prev2 = r.n; const float ih2 = 1 / (h * h);
    for (int it = 0; it < iters; ++it) {
      prev2.swap(prev); prev = r.n;
      for (size_t i = 0; i < N; ++i) {
        Node& n = r.n[i]; if (n.fixed) continue; float H[6][6] = {}, g[6]; v3 gx = tov3(n.x - yx[i]) * (n.m * ih2), gt = rotvec(yq[i], n.q) * (n.J * ih2); for (int c = 0; c < 3; ++c) { H[c][c] = n.m * ih2; H[c + 3][c + 3] = n.J * ih2; }
        for (int k : r.at[i]) {
          const Elem& e = r.e[k]; float d[6], s[6]; BeamB J; v3 e1; float L; r.deform(e, d, J, e1, L); beamStress(e.k, d, s); bool atA = e.a == (int)i; float u[6][6];
          for (int m = 0; m < 6; ++m) { v3 p = atA ? -J.p[m] : J.p[m], t = atA ? J.ta[m] : J.tb[m]; gx += p * s[m]; gt += t * s[m]; u[m][0] = p.x; u[m][1] = p.y; u[m][2] = p.z; u[m][3] = t.x; u[m][4] = t.y; u[m][5] = t.z; }
          const BeamStiffness& c = e.k; auto add = [&](int a, int b, float kk) { for (int x = 0; x < 6; ++x) for (int y = 0; y <= x; ++y) H[x][y] += kk * u[a][x] * u[b][y]; };
          add(0, 0, c.a); add(1, 1, c.t); add(2, 2, c.y0); add(4, 4, c.y0); add(2, 4, c.y1); add(4, 2, c.y1); add(3, 3, c.z0); add(5, 5, c.z0); add(3, 5, c.z1); add(5, 3, c.z1);
        }
        g[0] = -gx.x; g[1] = -gx.y; g[2] = -gx.z; g[3] = -gt.x; g[4] = -gt.y; g[5] = -gt.z; if (!solve6(H, g)) continue; n.x += v3{g[0], g[1], g[2]}; n.q = integrate(n.q, {g[3], g[4], g[5]});
      }
      if (rho > 0) { omega = it == 0 ? 1 : it == 1 ? 2 / (2 - rho * rho) : 4 / (4 - rho * rho * omega); if (it > 0) for (size_t i = 0; i < N; ++i) if (!r.n[i].fixed) { Node& n = r.n[i]; n.x = prev2[i].x + tov3(n.x - prev2[i].x) * omega; n.q = integrate(prev2[i].q, rotvec(prev2[i].q, n.q) * omega); } }
    }
    for (size_t i = 0; i < N; ++i) { Node& n = r.n[i]; const Node& o = old[i]; if (n.fixed) continue; v3 dx = tov3(n.x - o.x), da = rotvec(o.q, n.q); if (midpoint) { n.v = dx * (2 / h) - o.v; n.w = da * (2 / h) - o.w; n.x = o.x + dx * 2.0f; n.q = integrate(o.q, da * 2.0f); } else { n.v = dx * (1 / h); n.w = da * (1 / h); } }
  }
};

// ---- linearly implicit midpoint, direct ----------------------------------------------------------
struct Implicit : Solver {
  Allocator al = heapAlloc(); BlockSys S; bool ready = false; std::vector<int> id;
  void step(Rig& r, float dt) override {
    if (!ready) { int n = 0; id.assign(r.n.size(), -1); std::vector<int> order; for (size_t i = 0; i < r.n.size(); ++i) order.push_back((int)i); std::stable_sort(order.begin(), order.end(), [&](int a, int b) { return r.n[a].x.x < r.n[b].x.x; }); for (int i : order) if (!r.n[i].fixed) id[i] = n++;
      S.init(al, n, n * n); static uint64_t adj[BlockSys::kMaxN][BlockSys::kWords]; std::memset(adj, 0, sizeof adj); for (auto& e : r.e) { int a = id[e.a], b = id[e.b]; if (a >= 0 && b >= 0) { adj[a][b >> 6] |= 1ull << (b & 63); adj[b][a >> 6] |= 1ull << (a & 63); } } S.analyse(n, adj); ready = true; }
    S.clear(); const float hd = dt * 0.5f;
    for (size_t i = 0; i < r.n.size(); ++i) { Node& n = r.n[i]; if (id[i] < 0) continue; n.x += n.v * hd; n.q = integrate(n.q, n.w * hd); Block6& D = S.A[S.slot(id[i], id[i])]; for (int c = 0; c < 3; ++c) { D.at(c, c) = 2 * n.m / dt; D.at(c + 3, c + 3) = 2 * n.J / dt; } S.x[id[i]].set(n.f, n.t); }
    for (auto& e : r.e) {
      float d[6], s[6]; BeamB J; v3 e1; float L; r.deform(e, d, J, e1, L); beamStress(e.k, d, s); alignas(16) float u[6][8] = {}, w[6][8] = {}; int a = id[e.a], b = id[e.b]; const BeamStiffness& c = e.k;
      for (int m = 0; m < 6; ++m) { v3 p = J.p[m]; u[m][0] = -p.x; u[m][1] = -p.y; u[m][2] = -p.z; u[m][3] = J.ta[m].x; u[m][4] = J.ta[m].y; u[m][5] = J.ta[m].z; w[m][0] = p.x; w[m][1] = p.y; w[m][2] = p.z; w[m][3] = J.tb[m].x; w[m][4] = J.tb[m].y; w[m][5] = J.tb[m].z; }
      // K = B^T C B; first form C B, then the three blocks.
      alignas(16) float cu[6][8], cw[6][8]; auto comb = [&](float (*o)[8], float (*in)[8]) { auto row = [&](int i, float x, int j, float y, int q) { for (int z = 0; z < 8; z += 4) store4(o[i] + z, load4(in[j] + z) * splat(x) + load4(in[q] + z) * splat(y)); }; row(0, c.a, 0, 0, 0); row(1, c.t, 1, 0, 1); row(2, c.y0, 2, c.y1, 4); row(4, c.y0, 4, c.y1, 2); row(3, c.z0, 3, c.z1, 5); row(5, c.z0, 5, c.z1, 3); }; comb(cu, u); comb(cw, w);
      for (int m = 0; m < 6; ++m) { if (a >= 0) { addOuter(S.A[S.slot(a, a)], u[m], cu[m], hd); for (int q = 0; q < 6; ++q) S.x[a].v[q] -= u[m][q] * s[m]; } if (b >= 0) { addOuter(S.A[S.slot(b, b)], w[m], cw[m], hd); for (int q = 0; q < 6; ++q) S.x[b].v[q] -= w[m][q] * s[m]; } if (a >= 0 && b >= 0) { if (a > b) addOuter(S.A[S.slot(a, b)], u[m], cw[m], hd); else addOuter(S.A[S.slot(b, a)], w[m], cu[m], hd); } }
    }
    if (!S.factor()) { r.n[0].x.x = NAN; return; } S.solve();
    for (size_t i = 0; i < r.n.size(); ++i) { Node& n = r.n[i]; if (id[i] < 0) continue; v3 y = S.x[id[i]].lin(), z = S.x[id[i]].ang(); n.x += (n.v + y * 2.0f) * hd; n.q = integrate(n.q, (n.w + z * 2.0f) * hd); n.v += y * 2.0f; n.w += z * 2.0f; }
  }
};

// ---- measurement --------------------------------------------------------------------------------------
struct Fit { double mean, hz, zeta, amp; };
Fit fit(const std::vector<double>& y, double dt, double guess) {
  // Static value and frequency from whole cycles; damping from the amplitude at the start and end.
  double mean = 0; for (double v : y) mean += v; mean /= (double)y.size(); double hz = guess, T = (double)y.size() * dt;
  for (int pass = 0; pass < 3; ++pass) { std::vector<double> z; for (size_t i = 1; i < y.size(); ++i) if (y[i - 1] < mean && y[i] >= mean) { double t = (double)(i - 1) + (mean - y[i - 1]) / (y[i] - y[i - 1]); if (z.empty() || (t - z.back()) * dt > 0.5 / guess) z.push_back(t); } if (z.size() < 3) return {mean, 0, 1, 0}; hz = (double)(z.size() - 1) / ((z.back() - z[0]) * dt); double s = 0; int n = 0; for (size_t i = (size_t)std::ceil(z[0]); i < (size_t)z.back(); ++i) { s += y[i]; ++n; } mean = s / n; }
  auto amp = [&](double t0, double len) { double a = 0, b = 0, w = 0; for (size_t i = (size_t)(t0 / dt); i < y.size() && (double)i * dt < t0 + len; ++i) { double t = (double)i * dt, h = 0.5 - 0.5 * std::cos(2 * M_PI * (t - t0) / len); a += h * (y[i] - mean) * std::cos(2 * M_PI * hz * t); b += h * (y[i] - mean) * std::sin(2 * M_PI * hz * t); w += h; } return 2 * std::hypot(a, b) / w; };
  double len = 0.4 * T, a0 = amp(0, len), a1 = amp(T - len, len); return {mean, hz, std::log(std::max(a0, 1e-12) / std::max(a1, 1e-12)) / (2 * M_PI * hz * (T - len)), a0};
}

int main(int argc, char** argv) {
  const char *part = argv[1], *solver = argv[2]; double hz = atof(argv[3]); int it = argc > 4 ? atoi(argv[4]) : 1; bool mid = argc > 5 && !strcmp(argv[5], "midpoint"); float rho = argc > 6 ? (float)atof(argv[6]) : 0; const double T = getenv("T") ? atof(getenv("T")) : 1.0; const int el = getenv("EL") ? atoi(getenv("EL")) : 8;
  Part p; double refStatic = 0, refHz = 0, P = 0; int tip = 0; std::vector<int> loaded; std::vector<v3> dir; Section s{}; double Lc = 0;
  if (!strcmp(part, "tube")) { s = tube(0.05, 0.002); Lc = 1.5; P = 100; p = cantilever("tube", s, Lc, 1); } else if (!strcmp(part, "rail")) { s = box(0.12, 0.06, 0.003); Lc = 3; P = 400; p = cantilever("rail", s, Lc, 1); }
  else { p = ladder(4); P = 600; }
  if (Lc > 0) { refStatic = tipDeflection(s, Lc, P); refHz = firstBendingHz(s, Lc); tip = 1; loaded = {tip}; dir = {{0, 0, 1}}; }
  else {
    // Twist the free ladder with a couple at each end. Reference: the same frame split into
    // 8 elements per member, static deflection and modes solved exactly in double precision.
    dir = {{0, 0, 1}, {0, 0, -1}, {0, 0, -1}, {0, 0, 1}}; loaded = {0, 4, 5, 9};
    Part f = refine(p, 8); Rig fr = build(f); Dense K = frameStiffness(f); std::vector<double> m; for (auto& n : fr.n) { for (int k = 0; k < 3; ++k) m.push_back(n.m); for (int k = 0; k < 3; ++k) m.push_back(n.J); }
    std::vector<std::vector<double>> sh; auto h = naturalHz(K, m, 6, 6, &sh); double best = 0;
    for (size_t a = 0; a < h.size(); ++a) { double g = 0; for (int c = 0; c < 4; ++c) g += sh[a][6 * loaded[c] + 2] * dir[c].z; double q = g * g * P / std::pow(2 * M_PI * h[a], 2); if (q > best) { best = q; refHz = h[a]; } }
    Dense S = K; std::vector<double> b(K.n, 0.0); for (int i = 0; i < K.n; ++i) S(i, i) += 1e-2 * m[i];   // removes the rigid modes; the load is self-balanced
    for (int c = 0; c < 4; ++c) b[6 * loaded[c] + 2] += dir[c].z * P; cholesky(S); cholSolve(S, b); for (int c = 0; c < 4; ++c) refStatic += b[6 * loaded[c] + 2] * dir[c].z;
  }
  const Part whole = p; p = refine(p, el);
  std::vector<double> y; double cpu = 0; int steps = (int)(T * hz), nn = 0, ne = 0; const int every = std::max(1, (int)(hz / 4000));
  auto now = [] { return std::chrono::duration<double>(std::chrono::steady_clock::now().time_since_epoch()).count(); };
  if (!strcmp(solver, "nodebeam")) {
    int bays = it; double radius = argc > 5 ? atof(argv[5]) : 0.05; std::vector<double> areas; p = whole;
    for (size_t k = 0; k < p.secs.size(); ++k) {   // calibrate on the longest straight run of each section
      double run = 0; int n = 0; for (auto& m : p.members) if (m.sec == (int)k) { run = len(p.nodes[m.b] - p.nodes[m.a]); n = 1; } if (Lc == 0 && k == 0) { run *= 4; n = 4; }
      auto a = calibrate(p.secs[k], run, bays * n, radius); if (a.empty()) { printf("{\"error\":\"cannot calibrate\"}\n"); return 0; } areas.push_back(a[0]); areas.push_back(a[1]);
    }
    Lattice l = buildLattice(p, {bays, radius}, &areas); l.nb.finalize(); nn = l.nb.numNodes(); ne = (int)l.nb.auth.size(); auto zOf = [&](int c) { double z = 0; for (int k : l.cluster[c]) z += l.nb.p(l.nb.nodeOf(k)).z / 3; return z; }; double z0 = 0; for (size_t c = 0; c < loaded.size(); ++c) z0 += zOf(loaded[c]) * dir[c].z;
    double t0 = now(); for (int i = 0; i < steps; ++i) { for (size_t c = 0; c < loaded.size(); ++c) for (int k : l.cluster[loaded[c]]) l.nb.addForce(l.nb.nodeOf(k), dir[c] * (float)(P / 3)); l.nb.step((float)(1 / hz)); if (i % every == 0) { double w = 0; for (size_t c = 0; c < loaded.size(); ++c) w += zOf(loaded[c]) * dir[c].z; y.push_back(w - z0); if (!(std::fabs(w) < 10)) break; } } cpu = now() - t0;
  } else {
    Rig r = build(p); nn = (int)r.n.size(); ne = (int)r.e.size(); for (size_t c = 0; c < loaded.size(); ++c) r.n[loaded[c]].f = dir[c] * (float)P;
    Solver* sv = !strcmp(solver, "xpbd") ? (Solver*)new Xpbd(it, mid) : !strcmp(solver, "vbd") ? (Solver*)new Vbd(it, mid, rho) : (Solver*)new Implicit(); double t0 = now();
    for (int i = 0; i < steps; ++i) { sv->step(r, (float)(1 / hz)); if (i % every == 0) { double w = 0; for (size_t c = 0; c < loaded.size(); ++c) w += r.n[loaded[c]].x.z * dir[c].z; y.push_back(w); if (!(std::fabs(w) < 10)) break; } } cpu = now() - t0; delete sv;
  }
  bool blew = !(std::fabs(y.back()) < 10); Fit f = blew ? Fit{} : fit(y, every / hz, refHz);
  printf("{\"part\":\"%s\",\"solver\":\"%s\",\"hz\":%g,\"el\":%d,\"iters\":%d,\"variant\":\"%s\",\"nodes\":%d,\"elements\":%d,\"stable\":%s,\"static_err\":%.4f,\"freq_err\":%.4f,\"damping_pct\":%.4f,\"ref_mm\":%.3f,\"ref_hz\":%.2f,\"cpu_ms_per_s\":%.4f}\n", part, solver, hz, el, it, argc > 5 ? argv[5] : "-", nn, ne, blew ? "false" : "true", blew ? 0 : f.mean / refStatic - 1, blew ? 0 : f.hz / refHz - 1, blew ? 0 : f.zeta * 100, refStatic * 1000, refHz, cpu / T * 1000);
}
