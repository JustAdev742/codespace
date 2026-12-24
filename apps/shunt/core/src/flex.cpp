#include "vehicle.h"

namespace sh {

// ---- finding the modes, once per model -----------------------------------------------------------------------------------

Element elementOf(const Structure& F, const BeamDef& D) {
  Element e; e.a = D.a; e.b = D.b; BeamState S; beamInit(D, S, F.nodes[D.a].x, F.nodes[D.b].x); float d[6], L; BeamB J; v3 along;
  beamDeform(F.nodes[D.b].x - F.nodes[D.a].x, {rotate(S.qa, {0, 1, 0}), rotate(S.qa, {0, 0, 1})}, {rotate(S.qb, {0, 1, 0}), rotate(S.qb, {0, 0, 1})}, S.L0, d, J, along, L);
  double B[6][12], CB[6][12]; for (int i = 0; i < 6; ++i) for (int k = 0; k < 3; ++k) { B[i][k] = -J.p[i][k]; B[i][3 + k] = J.ta[i][k]; B[i][6 + k] = J.p[i][k]; B[i][9 + k] = J.tb[i][k]; }
  const BeamStiffness& k = D.k; for (int c = 0; c < 12; ++c) {
    CB[0][c] = k.a * B[0][c]; CB[1][c] = k.t * B[1][c]; CB[2][c] = k.ya * B[2][c] + k.yc * B[4][c]; CB[4][c] = k.yc * B[2][c] + k.yb * B[4][c]; CB[3][c] = k.za * B[3][c] + k.zc * B[5][c]; CB[5][c] = k.zc * B[3][c] + k.zb * B[5][c];
  }
  for (int r = 0; r < 12; ++r) for (int c = 0; c < 12; ++c) { double s = 0; for (int i = 0; i < 6; ++i) s += B[i][r] * CB[i][c]; e.k[r][c] = s; }
  return e;
}

namespace {
constexpr int kMostCases = 32;
constexpr double kShift = 10;                   // [1/s^2] keeps the stiffness matrix of a free frame regular: 0.5 Hz
constexpr float kSag = 0.02f;                   // damping ratio of joints and trim on top of the members' own; car bodies in white measure 0.5 to 1 %, trimmed ones 3 to 6 %

struct Rigid {                                  // the frame as a rigid body, to take rigid motion out of a shape
  double M = 0, com[3] = {}, iI[3][3];
  void init(const Structure& F) {
    double I[3][3] = {}; for (const NodeDef& d : F.nodes) { M += d.m; for (int k = 0; k < 3; ++k) com[k] += d.m * d.x[k]; } for (double& c : com) c /= M;
    for (const NodeDef& d : F.nodes) { const double r[3] = {d.x.x - com[0], d.x.y - com[1], d.x.z - com[2]}, r2 = r[0] * r[0] + r[1] * r[1] + r[2] * r[2]; for (int i = 0; i < 3; ++i) for (int j = 0; j < 3; ++j) I[i][j] += (i == j ? d.m * r2 + d.J : 0) - d.m * r[i] * r[j]; }
    const auto minor = [&](int i, int j) { const int a = (i + 1) % 3, b = (i + 2) % 3, c = (j + 1) % 3, e = (j + 2) % 3; return I[a][c] * I[b][e] - I[a][e] * I[b][c]; };
    const double det = I[0][0] * minor(0, 0) + I[0][1] * minor(0, 1) + I[0][2] * minor(0, 2); for (int i = 0; i < 3; ++i) for (int j = 0; j < 3; ++j) iI[i][j] = minor(j, i) / det;
  }
  // p: linear and angular momentum per unit of time or motion. Returns the rigid motion that has it.
  void motion(const double p[6], double v[3], double w[3]) const { for (int i = 0; i < 3; ++i) { v[i] = p[i] / M; w[i] = iI[i][0] * p[3] + iI[i][1] * p[4] + iI[i][2] * p[5]; } }
};
void cross3(const double a[3], const double b[3], double o[3]) { o[0] = a[1] * b[2] - a[2] * b[1]; o[1] = a[2] * b[0] - a[0] * b[2]; o[2] = a[0] * b[1] - a[1] * b[0]; }

// Sparse Cholesky factor in double precision with 6 x 6 blocks, on the pattern that BlockSys finds.
struct Factor {
  const BlockSys& p; Array<double> A;
  Factor(const BlockSys& s, const Allocator* al) : p(s), A(al) { A.resize(36 * s.A.n); for (double& a : A) a = 0; }
  double* at(int slot) { return A.d + 36 * slot; }                             // row major, block row >= block column
  bool factor() {
    for (int j = 0; j < p.n; ++j) {
      double* D = at(p.colPtr[j]);
      for (int c = 0; c < 6; ++c) { for (int r = c; r < 6; ++r) { double s = D[6 * r + c]; for (int k = 0; k < c; ++k) s -= D[6 * r + k] * D[6 * c + k]; if (r == c) { if (!(s > 0)) return false; D[6 * c + c] = std::sqrt(s); } else D[6 * r + c] = s / D[6 * c + c]; } }
      for (int s = p.colPtr[j] + 1; s < p.colPtr[j + 1]; ++s) { double* B = at(s); for (int r = 0; r < 6; ++r) for (int c = 0; c < 6; ++c) { double q = B[6 * r + c]; for (int k = 0; k < c; ++k) q -= B[6 * r + k] * D[6 * c + k]; B[6 * r + c] = q / D[6 * c + c]; } }
      for (int u = p.updPtr[j]; u < p.updPtr[j + 1]; ++u) { double* C = at(p.upd[u].dst); const double *a = at(p.upd[u].a), *b = at(p.upd[u].b); for (int r = 0; r < 6; ++r) for (int c = 0; c < 6; ++c) { double q = 0; for (int k = 0; k < 6; ++k) q += a[6 * r + k] * b[6 * c + k]; C[6 * r + c] -= q; } }
    }
    return true;
  }
  void solve(double* x) {                                                      // 6 per block, in elimination order
    for (int j = 0; j < p.n; ++j) {
      const double* D = at(p.colPtr[j]); double* y = x + 6 * j; for (int r = 0; r < 6; ++r) { for (int k = 0; k < r; ++k) y[r] -= D[6 * r + k] * y[k]; y[r] /= D[6 * r + r]; }
      for (int s = p.colPtr[j] + 1; s < p.colPtr[j + 1]; ++s) { const double* B = at(s); double* z = x + 6 * p.rowOf[s]; for (int r = 0; r < 6; ++r) for (int k = 0; k < 6; ++k) z[r] -= B[6 * r + k] * y[k]; }
    }
    for (int j = p.n - 1; j >= 0; --j) {
      const double* D = at(p.colPtr[j]); double* y = x + 6 * j; for (int s = p.colPtr[j] + 1; s < p.colPtr[j + 1]; ++s) { const double* B = at(s); const double* z = x + 6 * p.rowOf[s]; for (int r = 0; r < 6; ++r) for (int k = 0; k < 6; ++k) y[k] -= B[6 * r + k] * z[r]; }
      for (int r = 5; r >= 0; --r) { for (int k = r + 1; k < 6; ++k) y[r] -= D[6 * k + r] * y[k]; y[r] /= D[6 * r + r]; }
    }
  }
};

// Eigenvalues and vectors of a small symmetric matrix (cyclic Jacobi; Golub & Van Loan, Matrix Computations, section 8.5).
void jacobi(double (*A)[kMostCases], double (*V)[kMostCases], int n) {
  for (int i = 0; i < n; ++i) for (int j = 0; j < n; ++j) V[i][j] = i == j;
  for (int sweep = 0; sweep < 40; ++sweep) {
    double off = 0, all = 0; for (int i = 0; i < n; ++i) for (int j = 0; j < n; ++j) (i == j ? all : off) += A[i][j] * A[i][j];
    if (off <= 1e-24 * all) return;
    for (int p = 0; p < n; ++p) for (int q = p + 1; q < n; ++q) if (A[p][q] != 0) {
      const double th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = (th >= 0 ? 1 : -1) / (std::fabs(th) + std::sqrt(th * th + 1)), c = 1 / std::sqrt(t * t + 1), s = t * c;
      for (int k = 0; k < n; ++k) { const double x = A[k][p], y = A[k][q]; A[k][p] = c * x - s * y; A[k][q] = s * x + c * y; }
      for (int k = 0; k < n; ++k) { const double x = A[p][k], y = A[q][k]; A[p][k] = c * x - s * y; A[q][k] = s * x + c * y; }
      for (int k = 0; k < n; ++k) { const double x = V[k][p], y = V[k][q]; V[k][p] = c * x - s * y; V[k][q] = s * x + c * y; }
    }
  }
}
}  // namespace

void findModes(Model& m) {
  const Structure& F = m.frame; const int n = F.nodes.n, N = 6 * n; m.flex.n = 0; if (n < 4 || !F.beams.n) return;
  Array<Element> el(&m.al); for (const BeamDef& D : F.beams) el.push(elementOf(F, D));
  Array<double> work(&m.al); work.resize(N * kMostCases); int cases = 0; const auto shape = [&](int i) { return work.d + N * i; };
  constexpr float kTow = 0.3f;
  // Load cases: every spring along its axis, and what holds each wheel carrier sideways and lengthwise; the coupling in all directions. A
  // coupling carries about a third of what a wheel does, so the shapes it calls for count for less.
  const auto next = [&]() -> double* { if (cases == kMostCases) return nullptr; double* f = shape(cases++); for (int i = 0; i < N; ++i) f[i] = 0; return f; };
  const auto push = [&](double* f, const Attach& a, v3 d) { const v3 t = cross(a.r - F.nodes[a.node].x, d); for (int k = 0; k < 3; ++k) { f[6 * a.node + k] += d[k]; f[6 * a.node + 3 + k] += t[k]; } };
  const auto held = [](const Attach& a) { return a.body < 0 && a.node >= 0; };
  for (const StrutDef& s : m.struts) if (held(s.a)) if (double* f = next()) push(f, s.a, {0, 0, 1});
  for (int c = 0; c < m.carriers.n; ++c) for (int axis = 0; axis < 2; ++axis) {
    const v3 d = axis ? v3{1, 0, 0} : v3{0, 1, 0}; double* f = nullptr; int arms = 0; const auto hold = [&](const Attach& a, const Attach& b) { if (b.body == c && held(a) && (f || (f = next()))) { push(f, a, d); ++arms; } };
    for (const LinkDef& L : m.links) { hold(L.a, L.b); hold(L.b, L.a); }
    for (const BushDef& L : m.bushes) { hold(L.a, L.b); hold(L.b, L.a); }
    for (const SliderDef& L : m.sliders) hold(L.a, Attach{L.body, {}, -1});
    if (f) for (int i = 0; i < N; ++i) f[i] /= arms;                          // shared by all the arms
  }
  for (const HitchDef* h : {&m.hitch, &m.drawbar}) if (h->type && held(h->at)) for (int k = 0; k < 3; ++k) if (double* f = next()) push(f, h->at, {k == 0 ? kTow : 0.0f, k == 1 ? kTow : 0.0f, k == 2 ? kTow : 0.0f});
  if (!cases) return;

  // (K + shift M) u = f, with the load balanced by the inertia of the frame.
  BlockSys sys; { Array<uint64_t> adj(&m.al); adj.resize(n * BlockSys::kWords); auto A = (uint64_t(*)[BlockSys::kWords])adj.d; for (const BeamDef& D : F.beams) { const int a = F.rank[D.a], b = F.rank[D.b]; A[a][b >> 6] |= 1ull << (b & 63); A[b][a >> 6] |= 1ull << (a & 63); }
    int slots, ups; BlockSys::count(n, A, slots, ups); sys.init(m.al, n, slots, ups); sys.analyse(n, A); }
  Factor K(sys, &m.al);
  for (const Element& e : el) for (int p = 0; p < 2; ++p) for (int q = 0; q < 2; ++q) {
    const int i = F.rank[p ? e.b : e.a], j = F.rank[q ? e.b : e.a]; if (i < j) continue;
    double* B = K.at(sys.slot(i, j)); for (int r = 0; r < 6; ++r) for (int c = 0; c < 6; ++c) B[6 * r + c] += e.k[6 * p + r][6 * q + c];
  }
  for (int i = 0; i < n; ++i) { double* B = K.at(sys.slot(F.rank[i], F.rank[i])); for (int k = 0; k < 6; ++k) B[7 * k] += kShift * (k < 3 ? F.nodes[i].m : F.nodes[i].J); }
  if (!K.factor()) return;
  Rigid body; body.init(F); Array<double> tmp(&m.al); tmp.resize(N);
  const auto arm = [&](int i, double r[3]) { for (int k = 0; k < 3; ++k) r[k] = F.nodes[i].x[k] - body.com[k]; };
  // Takes the rigid motion out of a shape, or balances a load by inertia forces (then `load` is true).
  const auto free = [&](double* u, bool load) {
    double p[6] = {}, r[3], c[3], v[3], w[3]; for (int i = 0; i < n; ++i) { arm(i, r); const double M = load ? 1 : F.nodes[i].m, J = load ? 1 : F.nodes[i].J; double* x = u + 6 * i; cross3(r, x, c); for (int k = 0; k < 3; ++k) { p[k] += M * x[k]; p[3 + k] += M * c[k] + J * x[3 + k]; } }
    body.motion(p, v, w); for (int i = 0; i < n; ++i) { arm(i, r); cross3(w, r, c); const double M = load ? F.nodes[i].m : 1, J = load ? F.nodes[i].J : 1; for (int k = 0; k < 3; ++k) { u[6 * i + k] -= M * (v[k] + c[k]); u[6 * i + 3 + k] -= J * w[k]; } }
  };
  const auto inner = [&](const double* a, const double* b) { double s = 0; for (int i = 0; i < n; ++i) { const double M = F.nodes[i].m, J = F.nodes[i].J; for (int k = 0; k < 3; ++k) s += M * a[6 * i + k] * b[6 * i + k] + J * a[6 * i + 3 + k] * b[6 * i + 3 + k]; } return s; };
  // How the frame gives way under each load.
  Array<double> give(&m.al); give.resize(N * cases); const auto dotN = [&](const double* a, const double* b) { double s = 0; for (int i = 0; i < N; ++i) s += a[i] * b[i]; return s; };
  for (int c = 0; c < cases; ++c) {
    double* u = give.d + N * c; std::memcpy(u, shape(c), sizeof(double) * (size_t)N); free(u, true);
    for (int i = 0; i < n; ++i) for (int k = 0; k < 6; ++k) tmp[6 * F.rank[i] + k] = u[6 * i + k];
    K.solve(tmp.d); for (int i = 0; i < n; ++i) for (int k = 0; k < 6; ++k) u[6 * i + k] = tmp[6 * F.rank[i] + k];
    free(u, false);
  }
  // Principal combinations of the loads: under each of them the frame gives way in a shape of its own that stores no energy
  // together with any other. A few of these shapes make up most of all the give.
  double C[kMostCases][kMostCases], V[kMostCases][kMostCases]; for (int i = 0; i < cases; ++i) for (int j = 0; j < cases; ++j) C[i][j] = dotN(shape(i), give.d + N * j);
  for (int i = 0; i < cases; ++i) for (int j = 0; j < i; ++j) C[i][j] = C[j][i] = 0.5 * (C[i][j] + C[j][i]);
  jacobi(C, V, cases); double all = 0, sum = 0; for (int j = 0; j < cases; ++j) all += C[j][j];
  Array<double> best(&m.al); best.resize(N * kModes); for (double& x : best) x = 0; int kept = 0; bool used[kMostCases] = {};
  for (; kept < kModes; ++kept) {
    int j = -1; for (int i = 0; i < cases; ++i) if (!used[i] && C[i][i] > 1e-6 * all && (j < 0 || C[i][i] > C[j][j])) j = i;
    if (j < 0) break;
    used[j] = true; const double s = 1 / std::sqrt(C[j][j]); double* q = best.d + N * kept; for (int c = 0; c < cases; ++c) { const double f = s * V[c][j]; const double* u = give.d + N * c; for (int i = 0; i < N; ++i) q[i] += f * u[i]; }
  }
  // The vibrations in the space of these shapes, which have unit stiffness: the eigenvalues of their mass matrix are 1 / w^2.
  for (int i = 0; i < kept; ++i) for (int j = 0; j <= i; ++j) C[i][j] = C[j][i] = inner(best.d + N * i, best.d + N * j);
  jacobi(C, V, kept);
  m.flex.node.resize(n); for (FlexNode& f : m.flex.node) for (int k = 0; k < 3; ++k) { f.d[k].zero(); f.t[k].zero(); }
  m.flex.k.zero(); m.flex.c.zero(); m.flex.rest.zero(); for (int k = 0; k < kModes; ++k) m.flex.k[k] = 1e4f;
  for (int j = 0; j < kept; ++j) {
    const double w2 = 1 / C[j][j]; if (w2 > 2000.0 * 2000.0) continue;           // [rad/s]^2: too stiff to matter, and for the substeps of an impact to follow
    const int k = m.flex.n++; m.flex.k[k] = (float)w2; m.flex.c[k] = (float)(F.beta * w2 + 2 * kSag * std::sqrt(w2)); const double s = std::sqrt(w2);
    for (int i = 0; i < n; ++i) for (int a = 0; a < 3; ++a) { double d = 0, t = 0; for (int q = 0; q < kept; ++q) { d += s * V[q][j] * best[N * q + 6 * i + a]; t += s * V[q][j] * best[N * q + 6 * i + 3 + a]; } m.flex.node[i].d[a][k] = (float)d; m.flex.node[i].t[a][k] = (float)t; }
  }
  for (int c = 0; c < cases; ++c) for (int k = 0; k < m.flex.n; ++k) { double f = 0; for (int i = 0; i < n; ++i) for (int a = 0; a < 3; ++a) f += shape(c)[6 * i + a] * m.flex.node[i].d[a][k] + shape(c)[6 * i + 3 + a] * m.flex.node[i].t[a][k]; sum += f * f / m.flex.k[k]; }
  m.flex.part = all > 0 ? (float)(sum / all) : 0;

  // What the members feel of it. The sum of the squares over all modes bounds how much of its strength a member uses per joule.
  m.flex.strain.resize(F.beams.n); float most = 0;
  for (int i = 0; i < F.beams.n; ++i) {
    const BeamDef& D = F.beams[i]; const FlexNode &fa = m.flex.node[D.a], &fb = m.flex.node[D.b]; FlexStrain& e = m.flex.strain[i];
    BeamState S; beamInit(D, S, F.nodes[D.a].x, F.nodes[D.b].x); float d[6], L; BeamB J; v3 along; const BeamFrame A{rotate(S.qa, {0, 1, 0}), rotate(S.qa, {0, 0, 1})}; beamDeform(F.nodes[D.b].x - F.nodes[D.a].x, A, A, S.L0, d, J, along, L);
    for (Vec6& x : e.d) x.zero(); const BeamLimits lim = beamLimits(D, S); float use = 0;
    for (int k = 0; k < m.flex.n; ++k) {
      Vec6 q; q.zero(); q[k] = 1; const v3 u = fb.move(q) - fa.move(q), wa = fa.turn(q), wb = fb.turn(q); float s[6]; for (int r = 0; r < 6; ++r) e.d[r][k] = d[r] = dot(J.p[r], u) + dot(J.ta[r], wa) + dot(J.tb[r], wb);
      beamStress(D.k, d, s); use += (sq(s[0] / minf(lim.Nt, lim.Nc)) + sq(s[1] / lim.T) + maxf(sq(s[2] / lim.My[0]) + sq(s[3] / lim.Mz[0]), sq(s[4] / lim.My[1]) + sq(s[5] / lim.Mz[1]))) * 2 / m.flex.k[k];
    }
    most = maxf(most, use);
  }
  m.flex.calm = most > 0 ? kWakeUse / most : 0;
}

// ---- in the step -----------------------------------------------------------------------------------------------------------

// The modes in the equations of an implicit step, midpoint rule like everything else.
void Vehicle::beginFlex() {
  if (flexBlk < 0 || wk.impact) return;
  const FlexDef& X = m->flex; const float i2 = 2 / wk.dt; Block6& B = sys.A[sys.slot(flexBlk, flexBlk)]; Vec6& x = sys.x[flexBlk];
  for (int k = 0; k < kModes; ++k) { B.at(k, k) += i2 + X.c[k] + X.k[k] * wk.h; x[k] -= X.k[k] * wk.fq[k] + X.c[k] * s->fv[k]; }
}
void Vehicle::finishFlex() {
  if (flexBlk < 0) return;
  const Vec6& y = sys.x[flexBlk]; double lost = 0;
  for (int k = 0; k < kModes; ++k) { const float u = s->fv[k] + y[k]; lost += m->flex.c[k] * u * u; s->fq[k] += u * wk.dt; s->fv[k] += 2 * y[k]; }
  s->led.material += lost * wk.dt;
}
// A car seen from farther away does not vibrate. Its frame keeps the shape it has and slowly takes the one it has at rest.
void Vehicle::freezeFlex(float dt) {
  const double was = kinetic() + flexEnergy(); s->fv.zero(); const float k = minf(4 * dt, 1.0f);
  if (!s->shape) for (int i = 0; i < kModes; ++i) s->fq[i] += (m->flex.rest[i] - s->fq[i]) * k;
  s->led.projection += was - kinetic() - flexEnergy();
}
// The modes know no limit of strength. Members that get near theirs wake up, and the frame goes on in detail.
void Vehicle::strainFlex() {
  if (!s->flexing || flexEnergy() < m->flex.calm) return;
  const Structure& F = m->frame; for (int i = 0; i < F.beams.n; ++i) {
    const BeamDef& D = F.beams[i]; if (beam[i].broken || node[D.a].cluster != 0 || node[D.b].cluster != 0) continue;
    float d[6], st[6]; const FlexStrain& e = m->flex.strain[i]; for (int r = 0; r < 6; ++r) d[r] = FlexNode::sum(e.d[r], s->fq);
    beamStress(stiffnessOf(D, beam[i]), d, st); if (beamUse(beamLimits(D, beam[i]), st) > kWakeUse) { rouse(D.a); rouse(D.b); }
  }
}
double Vehicle::flexEnergy() const { double e = 0; if (s->flexing) for (int k = 0; k < kModes; ++k) e += 0.5 * m->flex.k[k] * (double)(s->fq[k] * s->fq[k]); return e; }

// A row that pulls on a joint also pulls on the modes. arm: where, from the reference point of the joint's body, world axes.
void Vehicle::hold(Row& r, const Joint& j, v3 arm, v3 d, float sgn) const {
  r.end(j.blk, arm, d, sgn); if (!j.flex) return;
  const m3& R = wk.CP[0].R; const v3 f = tmul(R, d) * sgn; const Vec6 e = j.flex->load(f, cross(tmul(R, arm) - j.at, f)); r.put(flexBlk, e.lin(), e.ang());
}
void Vehicle::holdTurn(Row& r, const Joint& j, v3 t) const {
  r.put(j.blk, {0, 0, 0}, t); if (!j.flex) return;
  const Vec6 e = j.flex->load({0, 0, 0}, tmul(wk.CP[0].R, t)); r.put(flexBlk, e.lin(), e.ang());
}

// ---- when the structure wakes up ---------------------------------------------------------------------------------------------

// Puts the present shape into the nodes and remembers how fast each of them moves with the modes. Returns the energy before.
// The modes are linear: a section that turns grows with it, by L t^2 / 2, which would stretch the stiff members across it. So
// each node goes along the arc that its own turn describes, to second order (modal warping, Choi and Ko 2005). What is left of the
// stretch, which matters in a frame that has twisted a long way, goes in a few sweeps over the members: each gets the length that
// the modes give it, in the shape that they were found for (position-based dynamics, Mueller et al. 2007). A short, stiff member
// would still take the last tenth of a millimetre for a heavy load, so its shape without stress is set to where it carries what
// it carried before plus what the modes put into it, and no more.
double Vehicle::flexFold() {
  const Structure& F = m->frame; const ClusterState& C = s->cl[0]; const auto inside = [&](int i) { return !beam[i].broken && node[F.beams[i].a].cluster == 0 && node[F.beams[i].b].cluster == 0; };
  const auto deform = [&](int i, float d[6], v3& e) {
    const BeamState& S = beam[i]; const BodyState &A = node[F.beams[i].a].b, &B = node[F.beams[i].b].b; const quat qa = A.q * S.qa, qb = B.q * S.qb; float L; BeamB J;
    beamDeform(B.p - A.p, {rotate(qa, {0, 1, 0}), rotate(qa, {0, 0, 1})}, {rotate(qb, {0, 1, 0}), rotate(qb, {0, 0, 1})}, S.L0, d, J, e, L, 1, stubOf(S));
  }; double E = kinetic() + flexEnergy() + suspensionEnergy(); for (int i = 0; i < F.beams.n; ++i) E += beamStored(i);
  for (int i = 0; i < F.beams.n; ++i) if (const BeamDef& D = F.beams[i]; inside(i)) {
    float* want = &beamWant[6 * i]; v3 e; deform(i, want, e); for (int r = 0; r < 6; ++r) want[r] += FlexNode::sum(m->flex.strain[i].d[r], s->fq);
    const v3 c = F.nodes[D.b].x - F.nodes[D.a].x; beamLength[i] = len(node[D.b].b.p - node[D.a].b.p) + dot(c, m->flex.node[D.b].move(s->fq) - m->flex.node[D.a].move(s->fq)) / len(c);
  }
  for (int i = 0; i < F.nodes.n; ++i) {
    NodeState& N = node[i]; N.tmp.p = {0, 0, 0}; N.tmp.q = {0, 0, 0, 0}; if (N.cluster != 0) continue;
    const FlexNode& f = m->flex.node[i]; const v3 w = rotate(C.b.q, f.turn(s->fv)); N.tmp.p = rotate(C.b.q, f.move(s->fv)); N.tmp.q = {w.x, w.y, w.z, 0}; const v3 u = f.move(s->fq); N.b.p += u + cross(f.turn(s->fq), u) * 0.5f; N.b.q = integrate(N.b.q, f.turn(s->fq));
  }
  for (int sweep = 0; sweep < 12; ++sweep) for (int j = 0; j < F.beams.n; ++j) {
    const int i = sweep & 1 ? F.beams.n - 1 - j : j; const BeamDef& D = F.beams[i]; if (!inside(i)) continue;
    v3 &a = node[D.a].b.p, &b = node[D.b].b.p; const v3 c = b - a; const float l = len(c), wa = 1 / F.nodes[D.a].m, wb = 1 / F.nodes[D.b].m; const v3 by = c * ((beamLength[i] / l - 1) / (wa + wb)); a -= by * wa; b += by * wb;
  }
  for (int i = 0; i < F.beams.n; ++i) if (inside(i)) {
    BeamState& S = beam[i]; const float fold = S.fold, turnA = S.turnA, turnB = S.turnB; float d[6], dp[6]; v3 e; deform(i, d, e); for (int r = 0; r < 6; ++r) dp[r] = d[r] - beamWant[6 * i + r];
    beamFlow(S, d, dp, e, node[F.beams[i].a].b.q, node[F.beams[i].b].b.q); S.fold = fold; S.turnA = turnA; S.turnB = turnB;
  }
  s->flexing = 0; skinDirty = topoDirty = true; return E;
}
// When the frame is of one piece again. The stress locked in as it came to rest is that of the bent members among themselves,
// which does no work along any shape that fits together (virtual work), and that of the loads it carries just then. The second
// part goes to the modes, as the amplitudes that hold those loads, and the frame springs back by as much. Left where it is,
// it would be there twice: the loads would bend the modes as well.
void Vehicle::flexTake() {
  const Structure& F = m->frame; ClusterState& C = s->cl[0]; Vec6 q; q.zero(); const auto energy = [&] { double e = kinetic() + suspensionEnergy() + flexEnergy(); for (int i = 0; i < F.beams.n; ++i) e += beamStored(i); return e; };
  for (int i = 0; i < F.beams.n; ++i) if (!beam[i].broken && node[F.beams[i].a].cluster == 0 && node[F.beams[i].b].cluster == 0) for (int r = 0; r < 6; ++r) for (int k = 0; k < kModes; ++k) q[k] += m->flex.strain[i].d[r][k] * beam[i].rest[r];
  double E = 0; for (int k = 0; k < kModes; ++k) { q[k] /= m->flex.k[k]; E += 0.5 * m->flex.k[k] * (double)(q[k] * q[k]); }
  const float share = E > 9 * m->flex.calm ? (float)std::sqrt(9 * m->flex.calm / E) : 1.0f;      // a frame that carries more than that would soon wake up again
  const double was = energy(); const v3 v = C.b.v, L = C.I * unrotate(C.b.q, C.b.w);
  s->fv.zero(); for (int k = 0; k < kModes; ++k) { q[k] *= share; s->fq[k] = -q[k]; } s->flexing = 1; flexFold();
  refreshCluster(0); C.b.v = v; C.b.w = rotate(C.b.q, inverse(C.I) * L); for (int i = 0; i < F.beams.n; ++i) if (!beam[i].broken) beamRest(i);
  s->fq = q; s->flexing = 1; s->led.projection += was - energy();
}
// After nodes have left the chassis: each takes its own motion along. What stays rigid gets the momentum of its share, and the
// little energy a rigid body cannot hold is booked, and so is what the longer way along the arc changes in the suspension.
void Vehicle::flexShare(double before) {
  const Structure& F = m->frame; const auto spin = [](const NodeState& N) { return v3{N.tmp.q.x, N.tmp.q.y, N.tmp.q.z}; };
  for (int i = 0; i < F.nodes.n; ++i) if (NodeState& N = node[i]; N.cluster < 0) { N.b.v += N.tmp.p; N.b.w += spin(N); N.u = N.b.v; N.o = N.b.w; }
  for (int c = 0; c < kMaxClusters; ++c) if (ClusterState& C = s->cl[c]; C.alive) {
    v3 P{0, 0, 0}, L{0, 0, 0}; for (int i = 0; i < F.nodes.n; ++i) if (const NodeState& N = node[i]; N.cluster == c) { const v3 p = N.tmp.p * F.nodes[i].m; P += p; L += cross(rotate(C.b.q, N.b.p - C.ref), p) + spin(N) * F.nodes[i].J; }
    C.b.v += P * (1 / C.mass); C.b.w += rotate(C.b.q, inverse(C.I) * unrotate(C.b.q, L));
  }
  double E = kinetic() + suspensionEnergy(); for (int i = 0; i < F.beams.n; ++i) E += beamStored(i);
  s->led.projection += before - E;
}

}  // namespace sh
