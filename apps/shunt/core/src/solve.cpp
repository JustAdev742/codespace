// Newton's method for one step of a car, or of several cars in contact.
//
// Suspension, tires and gravity are linear in y and assembled once. Frame elements, contacts and suspension parts that give way
// are evaluated again in every iteration. The step is the minimum of a convex function (kinetic energy change plus elastic energy plus dissipation;
// Ortiz & Stainier, CMAME 171, 1999), so Newton's method with a line search always gets there.
//
// Cars that touch each other are solved together: each car's matrix, factored on its own, is the preconditioner of a
// conjugate gradient iteration that adds the coupling through the contacts. Both cars see the same contact force to
// rounding, so momentum passes between them without loss.
#include "solve.h"

namespace sh {

// ---- one car's share ---------------------------------------------------------------------------------

void Vehicle::keepSystem() {
  A0.n = sys.A.n; std::memcpy((void*)A0.d, sys.A.d, sizeof(Block6) * (size_t)sys.A.n);
  b0.n = y0.n = dy.n = cgP.n = cgM.n = cgR.n = sys.n; std::memcpy((void*)b0.d, sys.x.d, sizeof(Vec6) * (size_t)sys.n);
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
    ev.c0 = mid[D.b].x0 - mid[D.a].x0; ev.len0 = len(ev.c0); ev.lim = beamLimits(D, beam[live[q]]); ev.booked = 0; if (audit) ev.e0 = (float)beamStored(live[q]);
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
    float* r = assumed[q].rate; float ds[6]; beamRate(evals[q], dy.d, r); beamTangent(F.beams[live[q]], evals[q], r, ds);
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

// ---- all cars together --------------------------------------------------------------------------------

namespace {

struct Group {
  Vehicle* const* car; int n; float dt; int nt = 0;                             // nt: contacts between the cars

  template <class Fn> void touches(Fn f) const { for (int k = 0; k < n; ++k) for (CarContact& t : car[k]->bumps) f(t); }
  static v3 across(const CarContact& t, Array<Vec6> Vehicle::*y) { return t.c.a.velocity((t.a->*y).d) - t.other.velocity((t.b->*y).d); }
  static v3 solved(const CarContact& t) { return t.c.a.velocity(t.a->sys.x.d) - t.other.velocity(t.b->sys.x.d); }

  static void spread(const ContactSide& s, v3 f, Vec6* x) {
    for (int i = 0; i < s.n; ++i) { float* o = x[s.blk[i]].v; const v3 g = f * s.w[i], t = cross(s.r[i], g); o[0] += g.x; o[1] += g.y; o[2] += g.z; o[3] += t.x; o[4] += t.y; o[5] += t.z; }
  }
  double sum(Array<Vec6> Vehicle::*a, Array<Vec6> Vehicle::*b) const {
    double s = 0; for (int k = 0; k < n; ++k) { const Vec6 *x = (car[k]->*a).d, *y = (car[k]->*b).d; for (int i = 0; i < car[k]->sys.n; ++i) s += hsum(load4(x[i].v) * load4(y[i].v)) + hsum(load4(x[i].v + 4) * load4(y[i].v + 4)); }
    return s;
  }
  // out += s * C in, where C couples the cars: -J_a' K J_b and its transpose. in, out: car -> vector.
  template <class In, class Out> void couple(In in, Out out, float s) const {
    touches([&](CarContact& t) {
      const m3 K = t.c.stiffness(); const v3 fa = K * t.other.velocity(in(*t.b)) * -s, fb = K * t.c.a.velocity(in(*t.a)) * -s;
      spread(t.c.a, fa, out(*t.a)); spread(t.other, fb, out(*t.b));
    });
  }
  static void axpy(Vec6* y, const Vec6* x, float a, int n) { const f4 k = splat(a); for (int i = 0; i < n; ++i) { store4(y[i].v, load4(y[i].v) + load4(x[i].v) * k); store4(y[i].v + 4, load4(y[i].v + 4) + load4(x[i].v + 4) * k); } }

  void evaluate(bool freshen) {                                                // at sys.x of every car
    for (int k = 0; k < n; ++k) car[k]->solveEvaluate(car[k]->sys.x.d, freshen);
    touches([&](CarContact& t) { t.c.evaluate(solved(t), dt, freshen); });
  }
  void assemble() {
    for (int k = 0; k < n; ++k) car[k]->solveAssemble();
    touches([&](CarContact& t) { const m3 K = t.c.stiffness(); const v3 f = t.c.F + K * across(t, &Vehicle::y0); addContact(t.a->sys, t.c.a, K, f); addContact(t.b->sys, t.other, K, -f); });
  }
  // Solves the assembled system. Preconditioned conjugate gradients on (M + C) x = b, with M the cars on their own. M p follows
  // from the residuals, so the matrices themselves are not needed after they have been factored.
  bool solve() {
    for (int k = 0; k < n; ++k) { if (!car[k]->sys.factor()) return false; car[k]->sys.solve(); }
    if (!nt) return true;
    double start = 0; for (int k = 0; k < n; ++k) { Vehicle& v = *car[k]; for (int i = 0; i < v.sys.n; ++i) v.cgR[i].zero(); start += dotSys(v); }
    couple([](Vehicle& v) { return v.sys.x.d; }, [](Vehicle& v) { return v.cgR.d; }, -1);
    for (int k = 0; k < n; ++k) { Vehicle& v = *car[k]; const size_t bytes = sizeof(Vec6) * (size_t)v.sys.n; std::memcpy((void*)v.cgP.d, v.cgR.d, bytes); std::memcpy((void*)v.cgM.d, v.cgR.d, bytes); v.sys.solve(v.cgP.d); }
    double rz = sum(&Vehicle::cgR, &Vehicle::cgP);
    for (int it = 0; it < 40 && rz > 1e-10 * start; ++it) {
      // q = M p + C p, kept in dy
      for (int k = 0; k < n; ++k) std::memcpy((void*)car[k]->dy.d, car[k]->cgM.d, sizeof(Vec6) * (size_t)car[k]->sys.n);
      couple([](Vehicle& v) { return v.cgP.d; }, [](Vehicle& v) { return v.dy.d; }, 1);
      const double pq = sum(&Vehicle::cgP, &Vehicle::dy); if (!(pq > 0)) break;
      const float al = (float)(rz / pq);
      for (int k = 0; k < n; ++k) { Vehicle& v = *car[k]; axpy(v.sys.x.d, v.cgP.d, al, v.sys.n); axpy(v.cgR.d, v.dy.d, -al, v.sys.n); std::memcpy((void*)v.dy.d, v.cgR.d, sizeof(Vec6) * (size_t)v.sys.n); v.sys.solve(v.dy.d); }
      const double next = sum(&Vehicle::cgR, &Vehicle::dy); const float be = (float)(next / rz); rz = next;
      for (int k = 0; k < n; ++k) { Vehicle& v = *car[k]; const f4 b = splat(be); for (int i = 0; i < v.sys.n; ++i) for (int j = 0; j < 8; j += 4) {
        store4(v.cgP[i].v + j, load4(v.dy[i].v + j) + load4(v.cgP[i].v + j) * b); store4(v.cgM[i].v + j, load4(v.cgR[i].v + j) + load4(v.cgM[i].v + j) * b); } }
    }
    return true;
  }
  static double dotSys(const Vehicle& v) { double s = 0; for (int i = 0; i < v.sys.n; ++i) s += hsum(load4(v.sys.x[i].v) * load4(v.b0[i].v)) + hsum(load4(v.sys.x[i].v + 4) * load4(v.b0[i].v + 4)); return std::fabs(s) + 1e-3; }

  void run() {
    constexpr int kMaxIt = 12; double mass = 0; nt = 0; touches([&](CarContact&) { ++nt; });
    for (int k = 0; k < n; ++k) { Vehicle& v = *car[k]; v.solveBegin(); v.newton = 0; mass += v.m->mass; std::memcpy((void*)v.sys.x.d, v.y0.d, sizeof(Vec6) * (size_t)v.sys.n); }
    evaluate(true);
    for (int it = 0; it < kMaxIt; ++it) {
      if (it) { for (int k = 0; k < n; ++k) for (Contact& c : car[k]->con) c.evaluate(c.a.velocity(car[k]->y0.d), dt, true); touches([&](CarContact& t) { t.c.evaluate(across(t, &Vehicle::y0), dt, true); }); }
      assemble(); if (!solve()) { for (int k = 0; k < n; ++k) for (int i = 0; i < car[k]->sys.n; ++i) car[k]->sys.x[i].zero(); evaluate(true); break; }
      double before = 0, after = 0, model = 0, power = 0; float worst = 0;
      for (int k = 0; k < n; ++k) { Vehicle& v = *car[k]; ++v.newton; for (int i = 0; i < v.sys.n; ++i) for (int j = 0; j < 8; j += 4) store4(v.dy[i].v + j, load4(v.sys.x[i].v + j) - load4(v.y0[i].v + j)); v.solveModel(before, model); }
      touches([&](CarContact& t) { Contact& c = t.c; const v3 d = across(t, &Vehicle::dy); c.Fa = c.F - c.stiffness() * d; before -= dot(c.F, d); model -= dot(c.Fa, d); });
      evaluate(false);
      for (int k = 0; k < n; ++k) car[k]->solveMismatch(worst, power);
      touches([&](CarContact& t) { worst = maxf(worst, contactMismatch(t.c, t.a->wk.strong, t.c.v0 + solved(t), power)); });
      if ((worst < sq(0.01f) && std::fabs(power) * dt < 5e-5 * mass) || it == kMaxIt - 1) break;

      // Slope of the function at the full step. If it points uphill the step was too long: find the bottom on the way.
      auto slope = [&] { double g = 0; for (int k = 0; k < n; ++k) g += car[k]->solveSlope(); touches([&](CarContact& t) { g -= dot(t.c.F, across(t, &Vehicle::dy)); }); return g; };
      after = slope(); const double end = after - model;
      if (end > 0) {
        double curve = 0; for (int k = 0; k < n; ++k) curve += car[k]->solveCurvature();
        double start = before - model - curve; if (!(start < 0)) start = -1e-9;
        if (end > -0.1 * start) {
          float a0 = 0, a1 = 1; double g0 = start, g1 = end;
          for (int t = 0; t < 8; ++t) {
            const float al = a0 + (a1 - a0) * clampf((float)(g0 / (g0 - g1)), 0.08f, 0.92f);
            for (int k = 0; k < n; ++k) { Vehicle& v = *car[k]; for (int i = 0; i < v.sys.n; ++i) for (int j = 0; j < 8; j += 4) store4(v.sys.x[i].v + j, load4(v.y0[i].v + j) + load4(v.dy[i].v + j) * splat(al)); }
            evaluate(false); const double g = slope() - model - (1 - (double)al) * curve;
            if (std::fabs(g) < -0.15 * start) break;
            if (g > 0) { a1 = al; g1 = g; } else { a0 = al; g0 = g; }
          }
        }
      }
      for (int k = 0; k < n; ++k) std::memcpy((void*)car[k]->y0.d, car[k]->sys.x.d, sizeof(Vec6) * (size_t)car[k]->sys.n);
    }
    for (int k = 0; k < n; ++k) car[k]->beamCommit();
  }
};

}  // namespace

void solveCars(Vehicle* const* car, int n, float dt) {
  if (n == 1 && !car[0]->nLive && !car[0]->con.n) {                            // an undamaged car on its wheels: one linear solve
    Vehicle& v = *car[0]; v.newton = 0; v.keepSystem(); if (v.sys.factor()) v.sys.solve(); else v.sys.clear();
    if (!v.evaluateRows(v.sys.x.d)) return;
    std::memcpy((void*)v.sys.A.d, v.A0.d, sizeof(Block6) * (size_t)v.sys.A.n); std::memcpy((void*)v.sys.x.d, v.b0.d, sizeof(Vec6) * (size_t)v.sys.n);   // something bends: start over
  }
  Group{car, n, dt}.run();
}

void stepGroup(const World& w, Vehicle** car, int n, float dt) {
  // Contacts between a and b are stored with the one that comes first, so that the result does not depend on who asks.
  for (int i = 0; i < n; ++i) {
    Vehicle& v = *car[i]; v.bumps.n = 0; v.group = i; v.pressOld.n = v.s->presses; std::memcpy(v.pressOld.d, v.s->press, sizeof(MemberPress) * (size_t)v.s->presses); v.s->presses = 0;
  }
  auto root = [&](int i) { while (car[i]->group != i) i = car[i]->group; return i; };
  for (int i = 0; i < n; ++i) for (int j = i + 1; j < n; ++j) if (carsNear(*car[i], *car[j])) {
    const int had = car[i]->bumps.n; touchFrames(*car[i], *car[j], *car[i]); touchSkins(*car[i], *car[j], *car[i]); touchSkins(*car[j], *car[i], *car[i]);
    if (car[i]->bumps.n > had) { const int a = root(i), b = root(j); car[maxi(a, b)]->group = mini(a, b); }
  }
  // Cars that hang together become neighbours in the list (a stable insertion sort by the first of them).
  for (int i = n - 1; i >= 0; --i) car[i]->first = root(i);
  for (int i = 1; i < n; ++i) { Vehicle* v = car[i]; int j = i; for (; j > 0 && car[j - 1]->first > v->first; --j) car[j] = car[j - 1]; car[j] = v; }
  for (int i = 0, j; i < n; i = j) { for (j = i + 1; j < n && car[j]->first == car[i]->first; ++j) {} solveCars(car + i, j - i, dt); }
  for (int i = 0; i < n; ++i) finishBumps(*car[i]);
  for (int i = 0; i < n; ++i) car[i]->finish(w);
}

void Vehicle::step(const World& w, float dt) { begin(w, dt); Vehicle* self = this; stepGroup(w, &self, 1, dt); }

}  // namespace sh
