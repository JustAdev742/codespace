// Suspension and steering: links, sliding struts, bushings, springs, dampers and anti-roll bars between the car and its wheel
// carriers, and what a blow does to them.
//
// Every connection is a row: one direction in which a spring and a damper act on two or more bodies. Below its strength a row
// is linear in the unknown velocities, so an undamaged car needs a single linear solve. A row that is overloaded gives way at
// constant force and keeps the new length (elastic, ideally plastic with 2% hardening), which is how an arm bends and a wheel
// ends up with toe and camber it did not have before. When it has given way too far it breaks. A carrier that has lost its last
// connection takes its spring, brake and driveshaft with it and leaves as a body of its own.
#include "vehicle.h"

namespace sh {

namespace {
constexpr float kHardening = 0.02f;
constexpr float kJointDrag = 2.0f;            // friction of a ball joint [N m]; workshop manuals ask for a turning torque of 1 to 3.5 N m
constexpr float kBushTwist = 1.2f;            // a rubber bushing or a clamped spring that is turned this far has torn [rad]
constexpr int32_t kTearing = 2;               // value of `broken` between the solve that broke a part and the end of the step
float dotRow(const Row& r, const Vec6* y) {
  float q = 0; for (int i = 0; i < r.n; ++i) q += hsum(load4(r.J[i].v) * load4(y[r.blk[i]].v) + load4(r.J[i].v + 4) * load4(y[r.blk[i]].v + 4)); return q;
}
float damperForce(const StrutDef& d, float v, float& slope) {   // v > 0: extending (rebound)
  const float lo = v > 0 ? d.rebLow : d.bumpLow, hi = v > 0 ? d.rebHigh : d.bumpHigh, a = absf(v);
  if (a <= d.knee) { slope = lo; return lo * v; }
  slope = hi; return signf(v) * (lo * d.knee + hi * (a - d.knee));
}
}  // namespace

// ---- rows in the equation system ------------------------------------------------------------------------------

void Vehicle::addForce(const Row& r, float f) {
  for (int i = 0; i < r.n; ++i) { float* x = sys.x[r.blk[i]].v; const f4 k = splat(f); store4(x, load4(x) + load4(r.J[i].v) * k); store4(x + 4, load4(x + 4) + load4(r.J[i].v + 4) * k); }
}
void Vehicle::addStiffness(const Row& a, const Row& b, float k) {          // k (a b' + b a') / 2, or k a a' when they are the same
  if (k == 0 || wk.impact) return;
  Block6* const A = sys.A.d;
  if (&a == &b) {
    for (int j = 0; j < a.n; ++j) {
      const int q = a.blk[j]; const Vec6 kJ = scaled(a.J[j], k); addOuter(A[sys.colPtr[q]], a.J[j], kJ, true);
      for (int i = 0; i < a.n; ++i) if (a.blk[i] > q) addOuter(A[sys.slot(a.blk[i], q)], a.J[i], kJ);
    }
    return;
  }
  const auto cross = [&](const Row& u, const Row& v) {
    for (int j = 0; j < v.n; ++j) { const int q = v.blk[j]; const Vec6 kJ = scaled(v.J[j], k); for (int i = 0; i < u.n; ++i) if (u.blk[i] >= q) addOuter(A[sys.slot(u.blk[i], q)], u.J[i], kJ, u.blk[i] == q); }
  };
  cross(a, b); cross(b, a);
}

// One spring-damper row: elastic force el and damping force d at the predicted velocity, stretching at `rate`; c and k are its
// damping and stiffness, cap the force at which it gives way.
SuspRow& Vehicle::applyRow(const Row& r, float el, float d, float rate, float c, float k, float cap, RowKind kind, int id, int axis) {
  SuspRow& a = ap.d[ap.n++]; a = SuspRow{}; a.r = r; a.el = el; a.d = d; a.rate = rate; a.c = c; a.kh = k * wk.h; a.cap = cap; a.kind = kind; a.id = (int16_t)id; a.axis = (int8_t)axis; a.f = el + d; a.kt = c + a.kh;
  addForce(r, el + d); if (!holdsWheel(a)) addStiffness(a.r, a.r, a.kt);
  return a;
}

// Most rows hold a wheel carrier to the chassis. Both ends of such a row push along the same line, so what it does to the chassis
// follows from what it does to the carrier: with T moving a wrench from one reference point to the other, J_chassis = -T J_carrier.
// The products J k J' are therefore summed for the carrier alone, and once per carrier that sum is moved to the chassis.
bool Vehicle::holdsWheel(const SuspRow& a) {
  const Row& r = a.r; if (wk.impact || a.kind == kRowArb || r.n > (flexBlk >= 0 ? 3 : 2)) return false;
  int own = -1, at = -1, flex = -1; for (int i = 0; i < r.n; ++i) { if (r.blk[i] < m->carriers.n) { if (own >= 0) return false; own = i; } else if (r.blk[i] == clBlk[0]) at = i; else if (r.blk[i] == flexBlk) flex = i; else return false; }
  if (own < 0 || at < 0 || (r.n == 3 && flex < 0)) return false;
  StepWork::Held& H = wk.held[r.blk[own]]; if (!H.any) { H.any = true; H.own.zero(); H.mix.zero(); }
  const Vec6 kJ = scaled(r.J[own], a.kt); addOuter(H.own, r.J[own], kJ, true);
  if (flex >= 0) { addOuter(H.mix, r.J[flex], kJ); addOuter(sys.A[sys.colPtr[flexBlk]], r.J[flex], scaled(r.J[flex], a.kt), true); }
  return true;
}
void Vehicle::spreadWheels() {
  const int c = clBlk[0]; const auto add = [](Block6& B, const Block6& X) { for (int i = 0; i < 48; i += 4) store4(B.a + i, load4(B.a + i) + load4(X.a + i)); };
  const auto sub = [](Block6& B, const Block6& X) { for (int i = 0; i < 48; i += 4) store4(B.a + i, load4(B.a + i) - load4(X.a + i)); };
  for (int b = 0; b < m->carriers.n; ++b) {
    StepWork::Held& H = wk.held[b]; if (!H.any) continue;
    H.any = false; const v3 arm = wk.P[b].p - wk.CP[0].p; Block6 P, Q;
    const auto moved = [arm](Block6& to, int col, const float* u, const float* t) { const v3 f{u[0], u[1], u[2]}, m = v3{t[0], t[1], t[2]} + cross(arm, f); float* o = to.a + 8 * col; o[0] = f.x; o[1] = f.y; o[2] = f.z; o[3] = m.x; o[4] = m.y; o[5] = m.z; o[6] = o[7] = 0; };
    for (int k = 0; k < 6; ++k) for (int r = 0; r < k; ++r) H.own.a[8 * k + r] = H.own.a[8 * r + k];
    for (int k = 0; k < 6; ++k) moved(P, k, H.own.a + 8 * k, H.own.a + 8 * k + 3);                                          // T K
    for (int k = 0; k < 6; ++k) { float row[6]; for (int r = 0; r < 6; ++r) row[r] = P.a[8 * r + k]; moved(Q, k, row, row + 3); }      // T K T'
    add(sys.A[sys.colPtr[b]], H.own); sub(sys.A[sys.slot(c, b)], P); add(sys.A[sys.colPtr[c]], Q); if (flexBlk < 0) continue;
    add(sys.A[sys.slot(flexBlk, b)], H.mix); Block6 M = H.mix; const v3 e[3] = {{0, -arm.z, arm.y}, {arm.z, 0, -arm.x}, {-arm.y, arm.x, 0}};      // M T': its last three columns gain M_force (e_k x arm)
    for (int k = 0; k < 3; ++k) for (int h = 0; h < 8; h += 4) store4(M.a + 24 + 8 * k + h, load4(M.a + 24 + 8 * k + h) + load4(H.mix.a + h) * splat(e[k].x) + load4(H.mix.a + 8 + h) * splat(e[k].y) + load4(H.mix.a + 16 + h) * splat(e[k].z));
    sub(sys.A[sys.slot(flexBlk, c)], M);
  }
}

void Vehicle::beginSuspension() {
  VehicleState& S = *s; const Model& M = *m; const float h = wk.h; ap.n = 0;
  float rackCmd[4]; for (int i = 0; i < M.steerAxles; ++i) { rackCmd[i] = wk.cmd.steer * M.steer[i].lockTravel; S.rackForce[i] = 0; }
  struct Tie { Row r; float e, rate, g; int id; } tie[4][2]; int nTie[4] = {};
  for (int i = 0; i < M.links.n; ++i) {
    const LinkDef& L = M.links[i]; if (link[i].broken) continue;
    Joint a = jointAt(L.a), b = jointAt(L.b); v3 rd{0, 0, 0};
    if (L.rack >= 0) { rd = axesAt(L.a) * M.steer[L.rack].dir; const v3 out = rd * S.rack[L.rack]; a.r += out; a.p += out; }
    v3 d = b.p - a.p; const float l = len(d); if (l < 1e-4f) continue; d = d * (1 / l);
    const float e = l - link[i].L0, rate = dot(d, b.v - a.v);
    Row r; hold(r, a, a.r, d, -1); hold(r, b, b.r, d, 1);
    if (L.rack >= 0 && nTie[L.rack] < 2) { Tie& t = tie[L.rack][nTie[L.rack]++]; t.r = r; t.rate = rate; t.g = -dot(d, rd); t.e = e - t.g * (S.rack[L.rack] - rackCmd[L.rack]); t.id = i; continue; }
    applyRow(r, -L.k * e, -L.c * rate, rate, L.c, L.k, L.yield, kRowLink, i, 0);
  }
  // Tie rods share a rack that is held by the steering column through a spring. The massless rack is condensed exactly. Moving
  // together, the rods are in series with the column; moving in opposition, the rack stands still. In terms of the two rods
  // that is a 2 x 2 stiffness, so each rod can still bend on its own. Under load the rack stands centimetres away from where the
  // driver wants it. The rods are looked at from where it was a step ago, and their stretch is what it would be, along their present
  // directions, with the rack where it is wanted: a rod that swings round then works with the lever arm it really has.
  for (int a = 0; a < M.steerAxles; ++a) {
    if (nTie[a] == 0) continue;
    if (nTie[a] == 1) {
      const Tie& t = tie[a][0]; const LinkDef& L = M.links[t.id]; const float k = 1 / (1 / L.k + sq(t.g) / M.steer[a].ks);
      applyRow(t.r, -k * t.e, -L.c * t.rate, t.rate, L.c, k, L.yield, kRowLink, t.id, 0);
      const float F = clampf(-k * t.e, -L.yield, L.yield) * t.g; S.rackForce[a] = -F; S.rack[a] = rackCmd[a] + F / M.steer[a].ks; continue;
    }
    const Tie &A = tie[a][0], &B = tie[a][1]; const LinkDef& L = M.links[A.id]; const float gg = std::sqrt(sq(A.g) + sq(B.g)) + 1e-6f, ca = A.g / gg, cb = B.g / gg;
    const float ks = 1 / (1 / L.k + sq(gg) / M.steer[a].ks), cs = L.c * ks / L.k + 2 * std::sqrt(ks * 4.0f) * 0.4f;
    const float kA = ks * ca * ca + L.k * cb * cb, kB = ks * cb * cb + L.k * ca * ca, kX = (ks - L.k) * ca * cb, cA = cs * ca * ca + L.c * cb * cb, cB = cs * cb * cb + L.c * ca * ca, cX = (cs - L.c) * ca * cb;
    SuspRow& p = applyRow(A.r, -kA * A.e - kX * B.e, -cA * A.rate - cX * B.rate, A.rate, cA, kA, L.yield, kRowLink, A.id, 0); p.pair = 1; p.cx = cX; p.kx = kX * h;
    SuspRow& q = applyRow(B.r, -kB * B.e - kX * A.e, -cB * B.rate - cX * A.rate, B.rate, cB, kB, L.yield, kRowLink, B.id, 0); q.pair = -1; q.cx = cX; q.kx = kX * h;
    addStiffness(p.r, q.r, cX + kX * h);
    const float F = clampf(p.f, -L.yield, L.yield) * A.g + clampf(q.f, -L.yield, L.yield) * B.g;            // of the tie rods on the rack along its travel
    S.rackForce[a] = -F; S.rack[a] = rackCmd[a] + F / M.steer[a].ks;
  }
  for (int i = 0; i < M.sliders.n; ++i) {
    const SliderDef& L = M.sliders[i]; if (slider[i].broken) continue;
    const Joint a = jointAt(L.a); const Pose& C = L.body < 0 ? wk.CP[0] : wk.P[L.body]; const int blk = L.body < 0 ? clBlk[0] : L.body;
    const v3 ax = C.R * L.axis, u = C.R * perp(L.axis), rel = a.p - (C.p + C.R * L.p), rb = a.p - C.p, dv = a.v - (C.v + cross(C.w, rb)); const v3 dir[2] = {u, cross(ax, u)};
    for (int k = 0; k < 2; ++k) {
      const v3 d = dir[k]; const float e = dot(rel, d) - slider[i].off[k], rate = dot(dv, d); Row r; hold(r, a, a.r, d, 1); r.end(blk, rb, d, -1);
      applyRow(r, -L.k * e, -L.c * rate, rate, L.c, L.k, L.yield, kRowSlider, i, k);
    }
  }
  for (int i = 0; i < M.bushes.n; ++i) {
    const BushDef& L = M.bushes[i]; if (bush[i].broken) continue;
    const Joint a = jointAt(L.a), b = jointAt(L.b); const m3 ax = axesAt(L.a); const v3 dx = b.p - a.p; quat qa, qb; v3 wa, wb; spinAt(L.a, qa, wa); spinAt(L.b, qb, wb); const v3 dv = b.v - a.v - cross(wa, dx), axis[3] = {ax.c0, ax.c1, ax.c2};
    for (int k = 0; k < 3; ++k) if (L.k[k] > 0) {
      const v3 d = axis[k]; const float e = dot(dx, d) - bush[i].off[k], rate = dot(dv, d); Row r; hold(r, a, a.r + dx, d, -1); hold(r, b, b.r, d, 1);      // the axes turn with a, so a is held where b is
      applyRow(r, -L.k[k] * e, -L.c[k] * rate, rate, L.c[k], L.k[k], L.yield, kRowBush, i, k);
    }
    if (L.kr.x > 0 || L.kr.y > 0 || L.kr.z > 0) {
      // Turning at dw changes the rotation vector th at J dw, with J the inverse of the left Jacobian of SO(3) (e.g. Chirikjian,
      // Stochastic Models, Information Theory, and Lie Groups 2, 2012, section 10.6). The moment has to be the transpose of that
      // to be the slope of the stored energy; along th alone it would do work on a part that hangs from its bushing far turned.
      quat qr = qb * conj(qa); if (qr.w < 0) qr = {-qr.x, -qr.y, -qr.z, -qr.w}; const v3 th = rotvec(qr), dw = wb - wa; const float t2 = len2(th), half = 0.5f * std::sqrt(t2);
      if (t2 > sq(kBushTwist)) bush[i].broken = kTearing;
      const float curl = t2 > 1e-3f ? (1 - half * qr.w / len({qr.x, qr.y, qr.z})) / t2 : 1.0f / 12;
      for (int k = 0; k < 3; ++k) if (L.kr[k] > 0) {
        const v3 n = axis[k], tn = cross(th, n), d = n + tn * 0.5f + cross(th, tn) * curl; const float e = dot(th, n) - bush[i].turn[k], rate = dot(dw, d);
        Row r; holdTurn(r, a, -d); holdTurn(r, b, d);
        applyRow(r, -L.kr[k] * e, -L.cr[k] * rate, rate, L.cr[k], L.kr[k], L.yieldTurn, kRowBush, i, 3 + k);
      }
    }
  }
  for (int i = 0; i < M.struts.n; ++i) {
    const StrutDef& L = M.struts[i]; if (strut[i].broken) continue;
    const Joint a = jointAt(L.a), b = jointAt(L.b); v3 d = b.p - a.p; const float l = len(d); if (l < 1e-3f) continue; d = d * (1 / l);
    const float rate = dot(d, b.v - a.v), l1 = l - strut[i].set, x = l1 - L.rest;   // x > 0: extended
    float k = L.k, el = L.k * (strut[i].free - l1), stop = 0;
    if (x < 0) { el += 0.5f * L.k2 * x * x; k += L.k2 * -x; }
    if (el < 0) { el = 0; k = 0; }                                             // springs do not pull
    if (x < -L.bumpGap) { const float q = -L.bumpGap - x; el += L.kStop * q * (1 + 12 * q); k += L.kStop * (1 + 24 * q); stop = 900; }
    if (x > L.droopGap) { const float q = x - L.droopGap; el -= L.kStop * 2 * q; k += L.kStop * 2; stop = 900; }
    float sl, fd = damperForce(L, rate, sl); fd += stop * rate; sl += stop;
    Row r; hold(r, a, a.r, d, -1); hold(r, b, b.r, d, 1);
    applyRow(r, el, -fd, rate, sl, k, L.breakForce, kRowStrut, i, 0);
  }
  for (int i = 0; i < M.arbs.n; ++i) {
    const ArbDef& L = M.arbs[i]; if (S.slack >> i & 1) continue;
    const Joint aL = jointAt(L.aL), aR = jointAt(L.aR), bL = jointAt(L.bL), bR = jointAt(L.bR); const m3 AL = axesAt(L.aL), AR = axesAt(L.aR);
    const v3 dL = bL.p - aL.p, dR = bR.p - aR.p, uL = AL.c2, uR = AR.c2; Row r;      // each end works along the vertical of the part that holds it, which gets the reaction where the link is
    hold(r, bL, bL.r, uL, 1); hold(r, aL, aL.r + dL, uL, -1); hold(r, bR, bR.r, uR, -1); hold(r, aR, aR.r + dR, uR, 1);
    quat q; v3 wL, wR; spinAt(L.aL, q, wL); spinAt(L.aR, q, wR);
    const float e = wk.twist[i] = dot(dL, uL) - dot(dR, uR), rate = dot(bL.v - aL.v - cross(wL, dL), uL) - dot(bR.v - aR.v - cross(wR, dR), uR);
    applyRow(r, -0.5f * L.k * e, 0, rate, 0, 0.5f * L.k, 1e30f, kRowArb, i, 0);
  }
  if (!wk.impact) spreadWheels();
}

// ---- strength ------------------------------------------------------------------------------------------------------

// Force of every row when the car's velocities change by y, and whether any of them gives way.
bool Vehicle::evaluateRows(const Vec6* y) {
  bool any = false;
  for (SuspRow& a : ap) a.q = dotRow(a.r, y);
  for (int i = 0; i < ap.n; ++i) {
    SuspRow& a = ap[i]; if (a.pair < 0) continue;
    const float k = a.c + a.kh; a.give = 0; a.kt = k;
    if (!a.pair) {
      a.lin = a.f = a.el + a.d - k * a.q; if (absf(a.lin) <= a.cap) continue;
      const float over = (absf(a.lin) - a.cap) / (k * (1 + kHardening)), sg = signf(a.lin);
      a.give = over; a.f = sg * (a.cap + kHardening * k * over); a.kt = k * kHardening / (1 + kHardening); any = true; continue;
    }
    // Two tie rods on one rack: which of them give way is found by trying.
    SuspRow& b = ap[i + 1]; const float kb = b.c + b.kh, x = a.cx + a.kx; b.give = 0; b.kt = kb; a.kxt = b.kxt = x;
    a.lin = a.f = a.el + a.d - k * a.q - x * b.q; b.lin = b.f = b.el + b.d - kb * b.q - x * a.q;
    bool ya = absf(a.lin) > a.cap, yb = absf(b.lin) > b.cap; if (!ya && !yb) continue;
    any = true; const float ka = k * (1 + kHardening), kbb = kb * (1 + kHardening); float pa = 0, pb = 0, sa = signf(a.lin), sb = signf(b.lin);
    for (int tries = 0; tries < 3; ++tries) {
      const float ra = a.lin - sa * a.cap, rb = b.lin - sb * b.cap;
      if (ya && yb) { const float det = ka * kbb - x * x; pa = (kbb * ra - x * rb) / det; pb = (ka * rb - x * ra) / det; } else { pa = ya ? ra / ka : 0; pb = yb ? rb / kbb : 0; }
      const float fa = a.lin - k * pa - x * pb, fb = b.lin - kb * pb - x * pa;
      if (ya && pa * sa < 0) { ya = false; continue; }
      if (yb && pb * sb < 0) { yb = false; continue; }
      if (!ya && absf(fa) > a.cap) { ya = true; sa = signf(fa); continue; }
      if (!yb && absf(fb) > b.cap) { yb = true; sb = signf(fb); continue; }
      break;
    }
    if (!ya) pa = 0;
    if (!yb) pb = 0;
    a.f = a.lin - k * pa - x * pb; b.f = b.lin - kb * pb - x * pa; a.give = absf(pa); b.give = absf(pb);
    if (ya && yb) { const float det = ka * kbb - x * x, ia = kbb / det, ib = ka / det, ix = -x / det;       // K - K (K + H)^-1 K
      a.kt = k - (k * (ia * k + ix * x) + x * (ix * k + ib * x)); b.kt = kb - (x * (ia * x + ix * kb) + kb * (ix * x + ib * kb)); a.kxt = b.kxt = x - (k * (ia * x + ix * kb) + x * (ix * x + ib * kb)); }
    else if (ya) { a.kt = k - k * k / ka; b.kt = kb - x * x / ka; a.kxt = b.kxt = x - k * x / ka; }
    else { b.kt = kb - kb * kb / kbb; a.kt = k - x * x / kbb; a.kxt = b.kxt = x - kb * x / kbb; }
  }
  return any;
}

// The system holds every row as if it were unbreakable. This corrects the ones that give way, about the present iterate.
void Vehicle::assembleRows() {
  for (SuspRow& a : ap) {
    a.kd = a.kt - (a.c + a.kh); a.kxd = a.pair ? a.kxt - (a.cx + a.kx) : 0; if (a.f == a.lin) continue;
    const SuspRow* b = a.pair ? &a + a.pair : nullptr; addForce(a.r, a.f - a.lin + a.kd * a.q + (b ? a.kxd * b->q : 0.0f));
  }
  for (SuspRow& a : ap) { if (a.kd != 0) addStiffness(a.r, a.r, a.kd); if (a.pair > 0 && a.kxd != 0) addStiffness(a.r, (&a + 1)->r, a.kxd); }
}

// Same roles as for frame elements in solveModel(), solveSlope() and solveMismatch(): the extra force of a row that gives way.
void Vehicle::modelRows(const Vec6* step, double& before, double& model) {
  for (SuspRow& a : ap) a.dq = dotRow(a.r, step);
  for (SuspRow& a : ap) { const float extra = a.f - a.lin; a.assumed = extra - a.kd * a.dq - (a.pair ? a.kxd * (&a + a.pair)->dq : 0.0f); before -= extra * a.dq; model -= a.assumed * a.dq; }
}
void Vehicle::mismatchRows(float& worst, double& power) const {
  for (const SuspRow& a : ap) { const float off = a.f - a.lin - a.assumed; if (off == 0) continue; worst = maxf(worst, sq(off / a.cap)); power += (double)off * (a.rate + a.q); }
}

// ---- after the solve ---------------------------------------------------------------------------------------------------

// A row has been stretched for good by `by` [m or rad], which took `work` [J].
void Vehicle::giveWay(SuspRow& a, float by, double work) {
  const Model& M = *m; s->led.plastic += work; s->crashEnergy += work; ++s->shape; a.give = absf(by); float room = 0, now = 0; int32_t* broken = nullptr;
  if (a.kind == kRowLink) { const LinkDef& L = M.links[a.id]; LinkState& l = link[a.id]; l.L0 += by; now = absf(l.L0 - l.made); room = L.breakStrain * l.made; broken = &l.broken; }
  if (a.kind == kRowSlider) { SliderState& l = slider[a.id]; l.off[a.axis] += by; now = std::sqrt(sq(l.off[0]) + sq(l.off[1])); room = M.sliders[a.id].room; broken = &l.broken; }
  if (a.kind == kRowBush) { BushState& l = bush[a.id]; if (a.axis < 3) { l.off[a.axis] += by; now = len(l.off); room = M.bushes[a.id].room; } else { l.turn[a.axis - 3] += by; now = len(l.turn); room = M.bushes[a.id].roomTurn; } broken = &l.broken; }
  if (a.kind == kRowStrut) { strut[a.id].set += by; now = absf(strut[a.id].set); room = 0.03f; broken = &strut[a.id].broken; }   // bottomed out or pulled apart
  if (broken && now > room) *broken = kTearing;
}

// Books the energy that the rows of an implicit step moved.
void Vehicle::finishSuspension() {
  Ledger& led = s->led; const float dt = wk.dt;
  for (SuspRow& a : ap) {
    const float bent = -signf(a.f) * a.give, r = a.rate + a.q; float fd = a.d - a.c * (a.q - bent);          // a row under tension pulls with f < 0
    if (a.pair) { const SuspRow& b = *(&a + a.pair); fd -= a.cx * (b.q + signf(b.f) * b.give); }
    (a.kind == kRowStrut ? led.damper : led.bushing) -= (double)fd * (r - bent) * dt;
  }
  for (SuspRow& a : ap) if (a.give > 0) giveWay(a, -signf(a.f) * a.give * dt, (double)absf(a.f) * a.give * dt);
}

// Dry friction in the joints between each wheel carrier and what holds it. It turns both against their relative rotation, by
// no more than stops it, so it can only take energy out. A wheel that dangles from its last arm comes to rest this way.
void Vehicle::rubJoints() {
  const Model& M = *m; int joints[kMaxWheels] = {}; int32_t to[kMaxWheels][2]; int seen = -1; m3 iC; auto meets = [&](const Attach& a, const Attach& b) { if (b.body >= 0 && joints[b.body]++ == 0) { to[b.body][0] = a.body; to[b.body][1] = a.node; } };
  for (int i = 0; i < M.links.n; ++i) if (!link[i].broken) { if (M.links[i].b.body >= 0) meets(M.links[i].a, M.links[i].b); else meets(M.links[i].b, M.links[i].a); }
  for (int i = 0; i < M.sliders.n; ++i) if (!slider[i].broken) meets(M.sliders[i].a, Attach{M.sliders[i].body, {}, -1});
  for (int c = 0; c < M.carriers.n; ++c) if (joints[c]) {
    BodyState *A = nullptr, &B = carrier[c]; m3 iA; const int n = to[c][1];
    if (to[c][0] >= 0) { A = &carrier[to[c][0]]; const v3 I = M.carriers[to[c][0]].inertia; iA = mdiag(1 / I.x, 1 / I.y, 1 / I.z); }
    else if (n >= 0 && node[n].cluster < 0) { A = &node[n].b; const float j = 1 / M.frame.nodes[n].J; iA = mdiag(j, j, j); }
    else { const int at = n < 0 ? 0 : node[n].cluster; ClusterState& C = s->cl[at]; A = &C.b; if (at != seen) { iC = inverse(C.I); seen = at; } iA = iC; }
    const v3 d = B.w - A->w; const float w = len(d); if (w < 1e-6f) continue;
    const v3 u = d * (1 / w), a = unrotate(A->q, u), b = unrotate(B.q, u), IB = M.carriers[c].inertia, da = rotate(A->q, iA * a), db = rotate(B.q, {b.x / IB.x, b.y / IB.y, b.z / IB.z});
    const float give = dot(u, da) + dot(u, db), j = minf(kJointDrag * joints[c] * wk.dt, w / give); A->w += da * j; B.w -= db * j; s->led.bushing += (double)j * (w - 0.5f * j * give);
  }
}

// Between two calls of beginSuspension() a row acts along a fixed direction. On a part that swings round quickly the ends move
// along an arc, and its true stretch comes out larger than what the row has worked for. Where something has just given way, that
// difference is laid to the permanent part, so that no spring holds energy that nobody put in. Impact solver only.
void Vehicle::trimSuspension() {
  const Model& M = *m; const auto turnOf = [&](const Attach& a) { return a.body >= 0 ? carrier[a.body].q : nodeWorld(a.node < 0 ? 0 : a.node).q; };
  for (int i = 0; i < ap.n;) {
    const SuspRow& a = ap[i]; int n = 1; while (i + n < ap.n && ap[i + n].kind == a.kind && ap[i + n].id == a.id && (ap[i + n].axis < 3) == (a.axis < 3)) ++n;
    double had = 0; bool bent = false;                                         // energy that these rows have worked for, times two
    for (int k = i; k < i + n; ++k) { const SuspRow& r = ap[k]; const float c = r.kh / wk.h, f = r.el + c * (r.rate * wk.ahead - (r.x - r.x0) + r.bent); if (c > 0) had += (double)f * f / c; bent |= r.bent != 0; }
    i += n; if (!bent || (a.kind == kRowLink && M.links[a.id].rack >= 0)) continue;      // a tie rod shares its load with the rack
    if (a.kind == kRowLink) { const LinkDef& L = M.links[a.id]; float& at = link[a.id].L0; const float e = len(attachPoint(L.b) - attachPoint(L.a)) - at, most = (float)std::sqrt(had / L.k); if (absf(e) > most) at += e - signf(e) * most; }
    if (a.kind == kRowSlider) {
      const SliderDef& L = M.sliders[a.id]; const BodyState& c = L.body < 0 ? s->chassis() : carrier[L.body]; const v3 ax = rotate(c.q, L.axis), u = rotate(c.q, perp(L.axis)), r = attachPoint(L.a) - (c.p + rotate(c.q, L.p));
      SliderState& S = slider[a.id]; const float x = dot(r, u) - S.off[0], y = dot(r, cross(ax, u)) - S.off[1]; const double E = L.k * (double)(x * x + y * y);
      if (E > had) { const float q = 1 - (float)std::sqrt(had / E); S.off[0] += x * q; S.off[1] += y * q; }
    }
    if (a.kind == kRowBush) {
      const BushDef& L = M.bushes[a.id]; const quat qa = turnOf(L.a); const bool turns = a.axis >= 3; v3& off = turns ? bush[a.id].turn : bush[a.id].off; const v3& k = turns ? L.kr : L.k;
      const v3 e = (turns ? unrotate(qa, rotvec(turnOf(L.b) * conj(qa))) : unrotate(qa, attachPoint(L.b) - attachPoint(L.a))) - off; const double E = (double)k.x * e.x * e.x + (double)k.y * e.y * e.y + (double)k.z * e.z * e.z;
      if (E > had) { const float q = 1 - (float)std::sqrt(had / E); for (int j = 0; j < 3; ++j) if (k[j] > 0) off[j] += e[j] * q; }
    }
  }
}

// No part is left with more stretch than it can hold: it has moved on since the last force was found, and a bushing loaded to its
// limit along two axes may have both loads on one as the part turns. The rest becomes permanent. Returns the work of it, done
// against the strength of the part. This goes for parts that are tearing in this step, too.
double Vehicle::relaxSuspension() {
  const Model& M = *m; double work = 0; const auto keep = [&](float& off, float e, float strength, float k) { const float over = absf(e) - strength / k; if (over > 0) { off += signf(e) * over; work += (double)strength * over; } };
  const auto turnOf = [&](const Attach& a) { return a.body >= 0 ? carrier[a.body].q : nodeWorld(a.node < 0 ? 0 : a.node).q; };
  for (int i = 0; i < M.links.n; ++i) if (link[i].broken != 1) {
    const LinkDef& L = M.links[i]; v3 d = attachPoint(L.b) - attachPoint(L.a); float soft = 1 / L.k, moved = 0;
    if (L.rack >= 0) { const v3 rd = rotate(turnOf(L.a), M.steer[L.rack].dir); d -= rd * s->rack[L.rack]; moved = -dot(d, rd) / len(d) * (s->rack[L.rack] - s->drv.steer * M.steer[L.rack].lockTravel); soft += 2 / M.steer[L.rack].ks; }
    keep(link[i].L0, len(d) - link[i].L0 - moved, L.yield, 1 / soft);
  }
  for (int i = 0; i < M.sliders.n; ++i) if (slider[i].broken != 1) {
    const SliderDef& L = M.sliders[i]; const BodyState& c = L.body < 0 ? s->chassis() : carrier[L.body]; const v3 ax = rotate(c.q, L.axis), u = rotate(c.q, perp(L.axis)), r = attachPoint(L.a) - (c.p + rotate(c.q, L.p));
    keep(slider[i].off[0], dot(r, u) - slider[i].off[0], L.yield, L.k); keep(slider[i].off[1], dot(r, cross(ax, u)) - slider[i].off[1], L.yield, L.k);
  }
  for (int i = 0; i < M.bushes.n; ++i) if (bush[i].broken != 1) {
    const BushDef& L = M.bushes[i]; const quat qa = turnOf(L.a); const v3 e = unrotate(qa, attachPoint(L.b) - attachPoint(L.a)) - bush[i].off, t = unrotate(qa, rotvec(turnOf(L.b) * conj(qa))) - bush[i].turn;
    for (int k = 0; k < 3; ++k) { if (L.k[k] > 0) keep(bush[i].off[k], e[k], L.yield, L.k[k]); if (L.kr[k] > 0) keep(bush[i].turn[k], t[k], L.yieldTurn, L.kr[k]); }
  }
  for (int i = 0; i < M.struts.n; ++i) if (strut[i].broken != 1) {
    const StrutDef& L = M.struts[i]; const float x = len(attachPoint(L.b) - attachPoint(L.a)) - strut[i].set - L.rest, F = L.breakForce, in = L.bumpGap + (std::sqrt(1 + 48 * F / L.kStop) - 1) / 24, out = L.droopGap + 0.5f * F / L.kStop;
    if (x < -in) { strut[i].set += x + in; work -= (double)F * (x + in); } else if (x > out) { strut[i].set += x - out; work += (double)F * (x - out); }
  }
  return work;
}

// After the bodies have moved: lets go of what broke in this step and of carriers that nothing holds any more, and books the
// energy that their springs held.
void Vehicle::tearSuspension() {
  const Model& M = *m; bool torn = false, bent = false; for (const SuspRow& a : ap) bent |= a.give > 0;
  if (bent) { if (wk.impact) trimSuspension(); const double work = relaxSuspension(); s->led.plastic += work; s->crashEnergy += (float)work; }
  for (int i = 0; i < M.carriers.n; ++i) if (!carrierLoose(i)) {               // a wheel pushed far out of place pulls its shaft out of the joint
    const v3 at = unrotate(s->chassis().q, carrier[i].p - s->chassis().p) + s->cl[0].ref - M.carriers[i].x; if (sq(at.x) + sq(at.y) < sq(0.13f) && absf(at.z) < 0.32f) continue;
    for (int w = 0; w < M.wheels.n; ++w) if (M.wheels[w].carrier == i) s->pt.cut |= 1u << w;
  }
  // Drop links of the anti-roll bars reach this far, up and down, and to the side.
  const auto pulled = [&](const Attach& a, const Attach& b) { const auto built = [&](const Attach& q) { return q.body >= 0 ? M.carriers[q.body].x + q.r : q.r; }; return absf(len(attachPoint(b) - attachPoint(a)) - len(built(b) - built(a))) > 0.35f; };
  uint32_t snap = 0;
  if (wk.impact || !(s->tick & 7)) for (int i = 0; i < M.arbs.n; ++i) if (!(s->slack >> i & 1) && ((M.arbs[i].bL.body >= 0 && carrierLoose(M.arbs[i].bL.body)) || (M.arbs[i].bR.body >= 0 && carrierLoose(M.arbs[i].bR.body)) || absf(wk.twist[i]) > 0.30f || pulled(M.arbs[i].aL, M.arbs[i].bL) || pulled(M.arbs[i].aR, M.arbs[i].bR))) { snap |= 1u << i; torn = true; }
  for (int i = 0; i < M.links.n; ++i) torn |= link[i].broken == kTearing;
  for (int i = 0; i < M.sliders.n; ++i) torn |= slider[i].broken == kTearing;
  for (int i = 0; i < M.bushes.n; ++i) torn |= bush[i].broken == kTearing;
  for (int i = 0; i < M.struts.n; ++i) torn |= strut[i].broken == kTearing;
  if (!torn) return;
  const double before = suspensionEnergy(); s->slack |= snap;
  // A sliding strut is one part with its spring and damper: when the rod snaps or is pulled out, both are gone.
  for (int i = 0; i < M.sliders.n; ++i) for (int k = 0; k < M.struts.n; ++k) if (M.struts[k].b.body == M.sliders[i].body && M.struts[k].corner == M.sliders[i].corner && (slider[i].broken || strut[k].broken)) slider[i].broken = strut[k].broken = 1;
  // So is a leaf spring, which guides the axle and carries it.
  for (int i = 0; i < M.bushes.n; ++i) if (M.bushes[i].k.x > 0 && !(M.bushes[i].k.z > 0)) for (int k = 0; k < M.struts.n; ++k) if (M.struts[k].b.body == M.bushes[i].b.body && M.struts[k].corner == M.bushes[i].corner && (bush[i].broken || strut[k].broken)) bush[i].broken = strut[k].broken = 1;
  int holds[kMaxWheels] = {}; auto hold = [&](const Attach& a, int n) { if (a.body >= 0) holds[a.body] += n; };
  for (int i = 0; i < M.links.n; ++i) if (!link[i].broken) { hold(M.links[i].a, 1); hold(M.links[i].b, 1); } else link[i].broken = 1;
  for (int i = 0; i < M.sliders.n; ++i) if (!slider[i].broken) { hold(M.sliders[i].a, 2); if (M.sliders[i].body >= 0) holds[M.sliders[i].body] += 2; } else slider[i].broken = 1;
  for (int i = 0; i < M.bushes.n; ++i) if (!bush[i].broken) { hold(M.bushes[i].a, 3); hold(M.bushes[i].b, 3); } else bush[i].broken = 1;
  for (int i = 0; i < M.struts.n; ++i) if (strut[i].broken) strut[i].broken = 1;
  for (int c = 0; c < M.carriers.n; ++c) if (!holds[c]) {
    s->loose |= 1u << c;
    for (int i = 0; i < M.struts.n; ++i) if (M.struts[i].b.body == c || M.struts[i].a.body == c) strut[i].broken = 1;
    for (int w = 0; w < M.wheels.n; ++w) if (M.wheels[w].carrier == c) s->pt.cut |= 1u << w;
  }
  s->led.fracture += before - suspensionEnergy(); topoWanted = true; ++s->shape;
}

// How far the two ends of an anti-roll bar are apart in height [m].
float Vehicle::arbTwist(int i) const {
  const ArbDef& L = m->arbs[i]; auto side = [&](const Attach& a, const Attach& b) { return dot(attachPoint(b) - attachPoint(a), rotate(a.body >= 0 ? carrier[a.body].q : a.node < 0 ? s->chassis().q : nodeWorld(a.node).q, {0, 0, 1})); };
  return side(L.aL, L.bL) - side(L.aR, L.bR);
}

// Energy held by springs, links and bushings now [J].
// Air springs with levelling valves: they let air in or out until the vehicle sits at its design height again, however it is
// loaded. A valve reacts to the mean height over a second or so and moves the seat at up to 25 mm/s. The compressor pays for it.
void Vehicle::levelAir() {
  if (!m->levels || s->asleep) return; const float dt = wk.dt;
  for (int i = 0; i < m->struts.n; ++i) if (const StrutDef& L = m->struts[i]; L.air >= 0 && !strut[i].broken) {
    const float l = len(attachPoint(L.b) - attachPoint(L.a)) - strut[i].set; float& low = strut[i].low; low += (L.rest - l - low) * minf(dt, 1.0f);
    if (absf(low) < 0.004f) continue;
    const float by = clampf(clampf(0.8f * low, -0.025f, 0.025f) * dt, L.free * 0.5f - strut[i].free, L.free + 0.6f - strut[i].free), was = maxf(strut[i].free - l, 0.0f); strut[i].free += by; s->led.engine += 0.5 * L.k * (double)(sq(maxf(strut[i].free - l, 0.0f)) - sq(was));
  }
}

// Tie rods, and the rack between them on its column spring, see beginSuspension().
double Vehicle::tieEnergy() const {
  const Model& M = *m; double E = 0; struct T { float e = 0, g = 0; int id = -1; } tie[4][2]; int nt[4] = {};
  for (int i = 0; i < M.links.n; ++i) if (const LinkDef& L = M.links[i]; L.rack >= 0 && link[i].broken != 1) {
    const quat q = L.a.body >= 0 ? carrier[L.a.body].q : L.a.node < 0 ? s->chassis().q : nodeWorld(L.a.node).q; const v3 rd = rotate(q, M.steer[L.rack].dir);
    const v3 d = attachPoint(L.b) - attachPoint(L.a) - rd * s->rack[L.rack]; const float l = len(d), g = -dot(d, rd) / l, e = l - link[i].L0 - g * (s->rack[L.rack] - s->drv.steer * M.steer[L.rack].lockTravel);
    if (nt[L.rack] < 2) tie[L.rack][nt[L.rack]++] = {e, g, i}; else E += 0.5 * L.k * e * e;
  }
  for (int a = 0; a < M.steerAxles; ++a) if (nt[a]) {
    const T &A = tie[a][0], &B = tie[a][1]; const float k = M.links[A.id].k, gg = std::sqrt(sq(A.g) + sq(B.g)) + 1e-6f, ca = A.g / gg, cb = B.g / gg;
    const float es = ca * A.e + cb * B.e, eo = -cb * A.e + ca * B.e; E += 0.5 * es * es / (1 / k + sq(gg) / M.steer[a].ks) + (nt[a] > 1 ? 0.5 * k * eo * eo : 0.0);
  }
  return E;
}
double Vehicle::suspensionEnergy() const {
  const Model& M = *m; double E = tieEnergy(); const quat qc = s->chassis().q; auto at = [&](const Attach& a) { return attachPoint(a); };
  auto turnOf = [&](const Attach& a) { return a.body >= 0 ? carrier[a.body].q : a.node < 0 ? qc : nodeWorld(a.node).q; };
  for (int i = 0; i < M.links.n; ++i) if (const LinkDef& L = M.links[i]; L.rack < 0 && link[i].broken != 1) E += 0.5 * L.k * sq(len(at(L.b) - at(L.a)) - link[i].L0);
  for (int i = 0; i < M.sliders.n; ++i) if (slider[i].broken != 1) {
    const SliderDef& L = M.sliders[i]; const BodyState& c = L.body < 0 ? s->chassis() : carrier[L.body];
    const v3 ax = rotate(c.q, L.axis), u = rotate(c.q, perp(L.axis)), r = at(L.a) - (c.p + rotate(c.q, L.p)); E += 0.5 * L.k * (sq(dot(r, u) - slider[i].off[0]) + sq(dot(r, cross(ax, u)) - slider[i].off[1]));
  }
  for (int i = 0; i < M.bushes.n; ++i) if (bush[i].broken != 1) {
    const BushDef& L = M.bushes[i]; const quat qa = turnOf(L.a); const v3 e = unrotate(qa, at(L.b) - at(L.a)) - bush[i].off, t = unrotate(qa, rotvec(turnOf(L.b) * conj(qa))) - bush[i].turn;
    for (int k = 0; k < 3; ++k) E += 0.5 * L.k[k] * sq(e[k]) + 0.5 * L.kr[k] * sq(t[k]);
  }
  for (int i = 0; i < M.struts.n; ++i) if (strut[i].broken != 1) {
    const StrutDef& L = M.struts[i]; const float l = len(at(L.b) - at(L.a)) - strut[i].set, x = l - L.rest, f = strut[i].free - l;
    if (f > 0) E += 0.5 * L.k * f * f;
    if (x < 0) E += L.k2 * -x * x * x / 6;
    if (x < -L.bumpGap) { const float q = -L.bumpGap - x; E += L.kStop * (0.5 * q * q + 4 * q * q * q); }
    if (x > L.droopGap) E += L.kStop * sq(x - L.droopGap);
  }
  for (int i = 0; i < M.arbs.n; ++i) {
    if (s->slack >> i & 1) continue;
    const float e = arbTwist(i); E += 0.25 * M.arbs[i].k * e * e;
  }
  return E;
}

}  // namespace sh
