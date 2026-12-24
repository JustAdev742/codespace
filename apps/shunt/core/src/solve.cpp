// Newton's method for one step of a car: driving, scraping along something, structure that rings.
//
// Suspension, tires and gravity are linear in y and assembled once. Frame elements, contacts and suspension parts that give way
// are evaluated again in every iteration. The step is the minimum of a convex function (kinetic energy change plus elastic energy plus dissipation;
// Ortiz & Stainier, CMAME 171, 1999), so Newton's method with a line search always gets there.
#include "solve.h"

namespace sh {

// ---- one car's share ---------------------------------------------------------------------------------

void Vehicle::keepSystem() {
  A0.n = sys.A.n; std::memcpy((void*)A0.d, sys.A.d, sizeof(Block6) * (size_t)sys.A.n);
  b0.n = y0.n = dy.n = sys.n; std::memcpy((void*)b0.d, sys.x.d, sizeof(Vec6) * (size_t)sys.n);
}
void Vehicle::solveBegin() {
  const Structure& F = m->frame; const int nb = sys.n, nc = m->carriers.n; keepSystem();
  // First guess: every node keeps the mean velocity of the last step, not its present velocity. The joints between stiff
  // members ring far above the step rate, and extrapolating that ring would show yielding that never happens.
  for (int i = 0; i < nb; ++i) y0[i].zero();
  for (int k = 0; k < nAwake; ++k) { const NodeState& N = node[awake[k]]; y0[nc + k].set(N.u - N.b.v, N.o - N.b.w); }
  nodesBegin();
  for (int q = 0; q < nLive; ++q) {
    const BeamDef& D = F.beams[live[q]]; BeamEval& ev = evals[q];
    ev.c0 = mid[D.b].x0 - mid[D.a].x0; ev.len0 = len(ev.c0); ev.lim = beamLimits(D, beam[live[q]]); ev.k = stiffnessOf(D, beam[live[q]]); ev.booked = 0; if (audit) ev.e0 = (float)beamStored(live[q]);
  }
}

void Vehicle::solveEvaluate(const Vec6* y, bool freshen) {
  beamEvaluate(y, wk.h + m->frame.beta);                                       // slightly ahead of the middle: that is the material damping
  for (Contact& c : con) c.evaluate(c.a.velocity(y), wk.dt, freshen);
  evaluateRows(y);
}

// The linear system about y0: the constant part plus elements and contacts.
void Vehicle::solveAssemble() {
  std::memcpy((void*)sys.A.d, A0.d, sizeof(Block6) * (size_t)A0.n); std::memcpy((void*)sys.x.d, b0.d, sizeof(Vec6) * (size_t)b0.n);
  beamAssemble(y0.d, wk.h + m->frame.beta);
  for (const Contact& c : con) { const m3 K = c.stiffness(); addContact(sys, c.a, K, c.F + K * c.a.velocity(y0.d)); }
  assembleRows();
}

// Derivatives of the function along dy at its start (`before`) and of its quadratic model at the end (`model`).
// Also keeps the stresses and forces which the linear solution assumed.
void Vehicle::solveModel(double& before, double& model) {
  const Structure& F = m->frame; const float hd = wk.h + F.beta;
  for (int q = 0; q < nLive; ++q) {
    float* r = assumed[q].rate; float ds[6]; beamRate(evals[q], dy.d, r); beamTangent(evals[q], r, ds);
    for (int i = 0; i < 6; ++i) { before += evals[q].s[i] * r[i]; assumed[q].s[i] = evals[q].s[i] + ds[i] * hd; model += assumed[q].s[i] * r[i]; }
  }
  for (Contact& c : con) { const v3 v = c.a.velocity(dy.d); c.Fa = c.F - c.stiffness() * v; before -= dot(c.F, v); model -= dot(c.Fa, v); }
  modelRows(dy.d, before, model);
}

double Vehicle::solveSlope() const {
  double g = 0; float r[6];
  for (int q = 0; q < nLive; ++q) { beamRate(evals[q], dy.d, r); for (int i = 0; i < 6; ++i) g += evals[q].s[i] * r[i]; }
  for (const Contact& c : con) g -= dot(c.F, c.a.velocity(dy.d));
  for (const SuspRow& a : ap) g -= (double)(a.f - a.lin) * a.dq;
  return g;
}

// How far the solution is off: the largest mismatch between assumed and real stress relative to the member's strength, and
// the power [W] that the mismatches add to or take from the car.
void Vehicle::solveMismatch(float& worst, double& power) const {
  const Structure& F = m->frame;
  for (int q = 0; q < nLive; ++q) {
    const BeamDef& D = F.beams[live[q]]; const BeamEval& ev = evals[q]; const float *a = assumed[q].s, *b = ev.s;
    const float N = 1 / sq(b[0] < 0 ? maxf(ev.lim.Nc, -b[0]) : D.Nt), My = 1 / sq(D.My), Mz = 1 / sq(D.Mz);
    worst = maxf(worst, sq(a[0] - b[0]) * N + sq(a[1] - b[1]) / sq(D.T) + (sq(a[2] - b[2]) + sq(a[4] - b[4])) * My + (sq(a[3] - b[3]) + sq(a[5] - b[5])) * Mz);
    for (int i = 0; i < 6; ++i) power += (a[i] - b[i]) * ev.rate[i];
  }
  for (const Contact& c : con) worst = maxf(worst, contactMismatch(c, wk.strong, c.v0 + c.a.velocity(sys.x.d), power));
  mismatchRows(worst, power);
}

float contactMismatch(const Contact& c, float strong, v3 v, double& power) {
  power += dot(c.F - c.Fa, v);
  return (len2(c.F - c.Fa) + sq(c.mu * (c.fn - c.held))) / sq(4e4f * strong);
}

double Vehicle::solveCurvature() const {                                     // dy' A0 dy
  double sum = 0;
  for (int j = 0; j < sys.n; ++j) for (int k = sys.colPtr[j]; k < sys.colPtr[j + 1]; ++k) {
    const Block6& B = A0[k]; const Vec6& r = dy[sys.rowOf[k]]; f4 lo = zero4(), hi = zero4();
    for (int c = 0; c < 6; ++c) { const f4 v = splat(dy[j].v[c]); lo = lo + load4(B.a + 8 * c) * v; hi = hi + load4(B.a + 8 * c + 4) * v; }
    sum += (k == sys.colPtr[j] ? 1.0 : 2.0) * (hsum(lo * load4(r.v)) + hsum(hi * load4(r.v + 4)));
  }
  return sum;
}

// ---- the iteration ------------------------------------------------------------------------------------

// Leaves the mid-step velocity change of every body in sys.x. False if it does not settle: then the car is being crushed so
// fast that the step has to be cut up.
bool Vehicle::newtonSolve() {
  constexpr int kMaxIt = 12; const float dt = wk.dt; const size_t bytes = sizeof(Vec6) * (size_t)sys.n; const double mass = m->mass; const int limit = m->frame.substep > 0 ? 6 : kMaxIt; bool settled = false;
  auto along = [&](float al) { const f4 k = splat(al); for (int i = 0; i < sys.n; ++i) for (int j = 0; j < 8; j += 4) store4(sys.x[i].v + j, load4(y0[i].v + j) + load4(dy[i].v + j) * k); };
  solveBegin(); newton = 0; std::memcpy((void*)sys.x.d, y0.d, bytes); solveEvaluate(sys.x.d, true);
  for (int it = 0; it < limit; ++it) {
    if (it) for (Contact& c : con) c.evaluate(c.a.velocity(y0.d), dt, true);
    solveAssemble(); ++newton;
    if (!sys.factor()) { for (int i = 0; i < sys.n; ++i) sys.x[i].zero(); solveEvaluate(sys.x.d, true); break; }
    sys.solve();
    double before = 0, model = 0, power = 0; float worst = 0;
    f4 most = zero4(); for (int i = 0; i < sys.n; ++i) for (int j = 0; j < 8; j += 4) { const f4 d = load4(sys.x[i].v + j) - load4(y0[i].v + j); store4(dy[i].v + j, d); most = max4(most, d * d); }
    solveModel(before, model); solveEvaluate(sys.x.d, false); solveMismatch(worst, power);
    settled = worst < sq(0.01f) && std::fabs(power) * dt < 5e-5 * mass;
    // Rounding alone leaves tens of newtons on a short steel member. Corrections this small [m/s, rad/s] say that nothing else is left.
    if (it) { float q[4]; store4(q, most); settled |= maxf(maxf(q[0], q[1]), maxf(q[2], q[3])) < sq(5e-4f); }
    if (settled || it == limit - 1) break;

    // Slope of the function at the full step. If it points uphill the step was too long: find the bottom on the way.
    const double end = solveSlope() - model;
    if (end > 0) {
      const double curve = solveCurvature(); double start = before - model - curve; if (!(start < 0)) start = -1e-9;
      if (end > -0.1 * start) {
        float a0 = 0, a1 = 1; double g0 = start, g1 = end;
        for (int t = 0; t < 8; ++t) {
          const float al = a0 + (a1 - a0) * clampf((float)(g0 / (g0 - g1)), 0.08f, 0.92f); along(al); solveEvaluate(sys.x.d, false);
          const double g = solveSlope() - model - (1 - (double)al) * curve; if (std::fabs(g) < -0.15 * start) break;
          if (g > 0) { a1 = al; g1 = g; } else { a0 = al; g0 = g; }
        }
      }
    }
    std::memcpy((void*)y0.d, sys.x.d, bytes);
  }
  if (!settled && m->frame.substep > 0) return false;
  beamCommit(); return true;
}

bool Vehicle::solve() {
  if (nLive || con.n) return newtonSolve();
  newton = 0; keepSystem(); if (sys.factor()) sys.solve(); else sys.clear();     // an undamaged car on its wheels: one linear solve
  if (!evaluateRows(sys.x.d)) return true;
  std::memcpy((void*)sys.A.d, A0.d, sizeof(Block6) * (size_t)sys.A.n); std::memcpy((void*)sys.x.d, b0.d, sizeof(Vec6) * (size_t)sys.n);   // something bends: start over
  return newtonSolve();
}

}  // namespace sh
