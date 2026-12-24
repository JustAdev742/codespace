#include "powertrain.h"

namespace sh {

float engineCurve(const EngineDef& e, float w) {
  float x = clampf(w / (e.redline * 1.1f), 0, 1) * (EngineDef::kN - 1);
  int i = mini((int)x, EngineDef::kN - 2); float f = x - i;
  return e.torque[i] + (e.torque[i + 1] - e.torque[i]) * f;
}

static float motorLimit(const EngineDef& e, float w) {
  return minf(e.maxTorque, e.power / maxf(absf(w), 1.0f)) * clampf((e.redline * 1.05f - absf(w)) / (0.05f * e.redline), 0, 1);
}

// Net crank torque. `slope` returns -dT/dw where that is positive (stabilising).
float Powertrain::engineTorque(const PowertrainState& s, float w, float thr, float& slope) const {
  const EngineDef& e = def.engine;
  auto net = [&](float x) {
    float fr = (e.fric0 + e.fric1 * absf(x) + e.fric2 * x * x) * clampf(x / 8.0f, -1, 1);
    if (s.eng.running <= 0 || s.eng.limiterCut > 0) return -fr;
    // Air flow chokes at part throttle: load falls as speed rises.
    auto load = [&](float t) { float q = 2.2f * t / (x / e.redline + 0.15f); return q / fpow(1 + q * q * q, 1.0f / 3); };
    float l = thr >= 1 ? 1.0f : load(thr) / load(1.0f);
    float boost = 1 - e.boostShare * (1 - s.eng.boost);
    return (engineCurve(e, x) * boost + fr) * l * s.eng.health - fr;
  };
  float t0 = net(w), t1 = net(w + 2.0f);
  slope = maxf((t0 - t1) * 0.5f, 0.0f);
  return t0;
}

// A bigger disc has more surface, but less for its mass: surface goes with mass^(2/3).
void Powertrain::setBrakes(const float* heat) {
  for (int i = 0; i < nWheels; ++i) disc[i] = 0;
  for (int i = 0; i < nWheels; ++i) disc[twin[i] < 0 ? i : twin[i]] += heat[i];
  for (int i = 0; i < nWheels; ++i) { if (disc[i] < 200) disc[i] = 200; cool[i] = fpow(disc[i] / 4200, -1.0f / 3) / 4200; }
}

void Powertrain::build(const PowertrainDef& d, int wheels, const float* wheelJ, const int8_t* twins) {
  *this = Powertrain{};
  def = d; nWheels = wheels;
  for (int i = 0; i < 8; ++i) cage[i] = motorNode[i] = cDiff[i] = cLsd[i] = cProp[i] = -1;
  for (int i = 0; i < wheels; ++i) { node[i].J = wheelJ[i]; twin[i] = twins ? twins[i] : -1; disc[i] = 4200; cool[i] = 1 / 4200.0f; }
  if (d.belts) { for (int i = 0; i < wheels; ++i) side[i & 1] |= 1u << i; for (int i = 0; i < 2; ++i) node[i].bearing = d.beltDrag; }      // step() adds up what turns together, as belts come off
  else for (int i = 0; i < wheels; ++i) if (twin[i] >= 0) { node[twin[i]].J += node[i].J; node[i].J = 0; }        // one rotor
  nNodes = wheels;
  auto addNode = [&](float J, v3 ax) { node[nNodes].J = J; node[nNodes].axis = ax; return nNodes++; };
  auto add = [&](int kind, int a, float ga, int b, float gb, int c, float gc, float k, float cc, float cap) {
    Coupling& q = coup[nCoup]; q = Coupling{}; q.kind = (int16_t)kind;
    q.n[0] = (int16_t)a; q.g[0] = ga; q.n[1] = (int16_t)b; q.g[1] = gb; q.n[2] = (int16_t)c; q.g[2] = gc;
    q.k = k; q.c = cc; q.cap = cap; return nCoup++;
  };
  const v3 yAxis{0, 1, 0}, xAxis{1, 0, 0};
  bool transverse = absf(d.crankAxis.y) > 0.5f;
  v3 propAxis = transverse ? yAxis : xAxis;
  int mech[8], nm = 0;
  for (int i = 0; i < d.axles; ++i) if (!d.axle[i].ownMotor) mech[nm++] = i;

  if (d.engine.kind && nm) {
    engine = addNode(d.engine.J, d.crankAxis);
    if (d.box.kind == 4) output = engine;                  // direct drive: the motor is the output shaft
    else {
      input = addNode(d.box.J + (d.hybridMotor ? d.hybrid.J : 0), d.crankAxis);
      output = addNode(0.03f, propAxis);
      float cc = d.box.clutchCap;
      if (d.box.kind == 1) cLock = add(kConverterLock, engine, 1, input, -1, -1, 0, cc / 0.08f, 2.0f, cc);
      else cClutch = add(kClutch, engine, 1, input, -1, -1, 0, cc / 0.12f, 3.0f, cc);
      cGearA = add(kGearMesh, input, 1, output, -1, -1, 0, 6000, 6, 1e30f);
      cGearB = add(kGearMesh, input, 1, output, -1, -1, 0, 6000, 6, 0);
      if (d.hybridMotor) hybridNode = input;
    }
  }
  for (int i = 0; i < d.axles; ++i) {
    const AxleDrive& a = d.axle[i];
    if (a.ownMotor) { motorNode[i] = addNode(a.motor.J, yAxis); cage[i] = addNode(0.03f, yAxis);
      cProp[i] = add(kMotorMesh, motorNode[i], 1, cage[i], -a.ratio, -1, 0, 9000, 5, 1e30f); }
    else if (output >= 0) cage[i] = addNode(0.05f, yAxis);
    if (cage[i] < 0) continue;
    if (a.right >= 0) {
      cDiff[i] = add(kDiff, cage[i], 1, a.left, -0.5f, a.right, -0.5f, 2 * a.shaftK, 2 * a.shaftC, 1e30f);
      coup[cDiff[i]].breakTorque = 2 * a.shaftBreak;
      if (a.diff) cLsd[i] = add(kLsd, a.left, 1, a.right, -1, -1, 0, a.diff == 4 ? 60000.f : 12000.f, a.diff == 4 ? 60.f : 20.f, a.diff == 4 ? 1e30f : 0);
    } else {
      cDiff[i] = add(kDiff, cage[i], 1, a.left, -1, -1, 0, a.shaftK, a.shaftC, 1e30f);
      coup[cDiff[i]].breakTorque = a.shaftBreak;
    }
    coup[cDiff[i]].axle = (int16_t)i;
  }
  if (output >= 0) {
    if (d.centre == 1 && nm == 2) {
      const AxleDrive &f = d.axle[mech[0]], &r = d.axle[mech[1]];
      cProp[mech[0]] = add(kShaft, output, 1, cage[mech[0]], -f.ratio * d.centreSplit, cage[mech[1]], -r.ratio * (1 - d.centreSplit), 16000, 12, 1e30f);
      cCentre = add(kLsd, cage[mech[0]], f.ratio, cage[mech[1]], -r.ratio, -1, 0, 9000, 5, 0);
    } else for (int k = 0; k < nm; ++k) {
      const AxleDrive& a = d.axle[mech[k]];
      bool onDemand = d.centre >= 2 && d.centre != 4 && k > 0;
      int c = add(onDemand ? kClutch : kShaft, output, 1, cage[mech[k]], -a.ratio, -1, 0, 16000, 12, onDemand ? 0 : 1e30f);
      cProp[mech[k]] = c;
      if (onDemand && cCentre < 0) cCentre = c;
    }
  }
  for (int i = 0; i < wheels; ++i) {
    cBrake[i] = cRoll[i] = -1; if (twin[i] >= 0 && !d.belts) continue;
    cBrake[i] = add(kBrake, i, 1, -1, 0, -1, 0, 1.0e6f, 300, 0); coup[cBrake[i]].wheel = (int16_t)i;
    cRoll[i] = add(kRolling, i, 1, -1, 0, -1, 0, 3000, 30, 0);
  }
  if (d.belts && engine >= 0) cSteer = add(kGearMesh, 0, 1, engine, 0, 1, -1, 2 * d.axle[0].shaftK, 2 * d.axle[0].shaftC, d.steerCap);
  // Who takes the reaction. A propshaft turns freely in its bearings, so its torque comes in at the pinion and goes out at the
  // cage of the same differential: the housing feels both.
  for (int c = 0; c < nCoup; ++c) for (int k = 0; k < 3; ++k) if (coup[c].n[k] >= 0) {
    Coupling& q = coup[c]; const int n = q.n[k]; q.ax[k] = node[n].axis; if (q.axle >= 0) q.at[k] = (int16_t)(1 + q.axle); if (q.wheel >= 0 || q.kind == kRolling) q.ax[k] = {0, 0, 0};
    for (int i = 0; i < d.axles; ++i) {
      if (c == cLsd[i] || (c == cProp[i] && d.axle[i].ownMotor)) q.at[k] = (int16_t)(1 + i);
      else if (n == cage[i] && c != cDiff[i]) { q.at[k] = (int16_t)(1 + i); q.ax[k] = node[n].axis - propAxis * (1 / d.axle[i].ratio); }
      else if (n == output && c == cProp[i]) q.ax[k] = {0, 0, 0};
    }
  }
  bool isDriven[kMaxDriveNodes] = {};
  for (int i = 0; i < d.axles; ++i) if (cage[i] >= 0) { isDriven[d.axle[i].left] = true; if (d.axle[i].right >= 0) isDriven[d.axle[i].right] = true; }
  for (int i = 0; i < nNodes; ++i) { if (i < wheels && twin[i] >= 0) continue; if (i >= wheels || isDriven[i]) driven[nDriven++] = i; else freeWheel[nFree++] = i; }
  for (int c = 0; c < nCoup; ++c) {
    bool all = true; for (int k = 0; k < 3; ++k) if (coup[c].n[k] >= 0 && coup[c].n[k] < wheels && !isDriven[coup[c].n[k]]) all = false;
    if (all) coupList[nCoupList++] = c;
  }
}

void Powertrain::init(PowertrainState& s, float ambient) const {
  s = PowertrainState{};
  s.eng.health = 1; s.eng.running = def.engine.kind ? 1.0f : 0.0f; s.eng.coolant = 88; s.eng.oil = 90; s.eng.coolantMass = 1;
  if (engine >= 0 && def.engine.kind == 1) s.w[engine] = def.engine.idle;
  if (input >= 0 && def.box.kind == 1) s.w[input] = 0;
  s.gear = s.target = s.gearPrev = def.box.kind == 4 ? 1 : 0;
  s.clutch = 1; s.cvt = def.box.cvtMax; s.soc = 0.9f; s.motorTemp = 40;
  for (float& t : s.brakeTemp) t = ambient + 30;
}

int Powertrain::rolling(PowertrainState& s) const {
  float out = 0; int n = 0, gear = 1;
  for (int i = 0; i < def.axles; ++i) if (cage[i] >= 0) {
    const AxleDrive& a = def.axle[i];
    s.w[cage[i]] = a.right >= 0 ? 0.5f * (s.w[a.left] + s.w[a.right]) : s.w[a.left];
    if (motorNode[i] >= 0) s.w[motorNode[i]] = a.ratio * s.w[cage[i]]; else { out += a.ratio * s.w[cage[i]]; ++n; }
  }
  if (engine < 0 || !n) return gear;
  out /= n; s.w[output] = out;
  if (def.box.kind == 4) return gear;
  const float goal = 0.45f * def.engine.redline;
  if (def.box.kind == 3) s.cvt = clampf(goal / maxf(out, 1.0f), def.box.cvtMin, def.box.cvtMax);
  else while (gear < def.box.gears && ratioOf(gear) * out > goal) ++gear;
  float in = (def.box.kind == 3 ? s.cvt : ratioOf(gear)) * out;
  s.w[input] = in; s.w[engine] = maxf(in, def.engine.idle);
  if (out > 1) s.gear = s.target = s.gearPrev = gear;
  return gear;
}

namespace {
// Dense implicit solve of a set of rotating nodes joined by couplings.
struct NetIn { int n; const int* nodes; int nc; const int* list; };
constexpr int kM = kMaxDriveNodes;
}

static void solveNet(const Powertrain& P, PowertrainState& s, const NetIn& in, const float* J, const float* T0, const float* slope,
                     const float* cap, const float* ratioA, const float* lead, const float* yield, float dt, float* tau, Housings& H) {
  const int n = in.n;
  int loc[kMaxDriveNodes];
  for (int i = 0; i < n; ++i) loc[in.nodes[i]] = i;
  double base[kM], rhs0[kM], w0[kM], w[kM];                     // base: the diagonal of the system without its couplings
  for (int i = 0; i < n; ++i) {
    int id = in.nodes[i]; w0[i] = s.w[id];
    base[i] = J[id] / dt + slope[id] + P.node[id].bearing;
    rhs0[i] = (J[id] / dt + slope[id]) * w0[i] + T0[id];
  }
  struct C { int m, l[3]; double g[3], h, k0, cap, soft; int st; };
  C cs[kMaxCouplings]; int nc = 0; int back[kMaxCouplings];
  for (int q = 0; q < in.nc; ++q) {
    int id = in.list[q]; const Coupling& c = P.coup[id];
    tau[id] = 0;
    if ((s.cs[id].flags & 2) || cap[id] <= 0) { s.cs[id].th = s.cs[id].held = 0; s.cs[id].flags &= ~1; continue; }
    C& e = cs[nc]; e.m = 0; double r0 = 0;
    for (int k = 0; k < 3; ++k) if (c.n[k] >= 0) {
      const double g = ratioA[id] != 0 && k == 1 ? -ratioA[id] : P.weight(s, c, k); if (g == 0) continue;
      e.l[e.m] = loc[c.n[k]]; e.g[e.m] = g; r0 += g * w0[e.l[e.m]]; ++e.m;
    }
    bool friction = c.kind == kBrake || c.kind == kRolling || c.kind == kClutch || c.kind == kLsd || c.kind == kConverterLock || cap[id] < 1e29f;
    // Friction couplings use backward Euler, which does not chatter. Their stored twist never
    // exceeds today's capacity, so a clutch that is being released lets go smoothly.
    const double ck = P.stiffness(s, id), cd = ck / c.k * c.c;
    if (friction) { double lim = cap[id]; e.h = ck * dt + cd; e.k0 = ck * s.cs[id].th; e.k0 = e.k0 > lim ? lim : (e.k0 < -lim ? -lim : e.k0); }
    else { e.h = ck * dt * 0.25 + 0.5 * cd; e.k0 = ck * s.cs[id].th + e.h * (r0 + lead[id]); }  // midpoint: no numerical damping
    if (c.kind == kBrake) H.start[c.wheel] = (float)(e.k0 / ck);
    e.k0 += e.h * (lead[id] + s.cs[id].held); e.cap = cap[id];
    e.soft = 1 / (1 + e.h * dt * yield[id]); e.h *= e.soft; e.k0 *= e.soft;      // t = k0 + h (r - dt yield t): the housing turns with it
    e.st = (s.cs[id].flags & 1) ? (s.cs[id].tau > 0 ? 1 : -1) : 0;
    back[nc++] = id;
  }
  // The implicit step minimises a convex, piecewise quadratic function of the new
  // speeds (friction couplings are Huber-like terms). Newton's method with an exact
  // line search therefore always ends, whatever combination of clutches slips.
  auto state = [&](const C& e, double r) { double t = e.k0 + e.h * r; return t > e.cap ? 1 : (t < -e.cap ? -1 : 0); };
  double cur[kM];
  for (int it = 0; it < 24; ++it) {
    double A[kM][kM]; double b[kM];
    for (int i = 0; i < n; ++i) { for (int j = 0; j < i; ++j) A[i][j] = 0; A[i][i] = base[i]; b[i] = rhs0[i]; }
    for (int q = 0; q < nc; ++q) {
      const C& e = cs[q];
      if (e.st == 0) {
        for (int i = 0; i < e.m; ++i) {
          b[e.l[i]] -= e.g[i] * e.k0;
          for (int j = 0; j < e.m; ++j) if (e.l[j] <= e.l[i]) A[e.l[i]][e.l[j]] += e.h * e.g[i] * e.g[j];
        }
      } else for (int i = 0; i < e.m; ++i) b[e.l[i]] -= e.g[i] * e.st * e.cap;
    }
    // Cholesky
    for (int j = 0; j < n; ++j) {
      double d = A[j][j]; for (int k = 0; k < j; ++k) d -= A[j][k] * A[j][k];
      d = 1.0 / std::sqrt(d > 1e-12 ? d : 1e-12); A[j][j] = d;
      for (int i = j + 1; i < n; ++i) { double t = A[i][j]; for (int k = 0; k < j; ++k) t -= A[i][k] * A[j][k]; A[i][j] = t * d; }
    }
    for (int i = 0; i < n; ++i) { double t = b[i]; for (int k = 0; k < i; ++k) t -= A[i][k] * w[k]; w[i] = t * A[i][i]; }
    for (int i = n - 1; i >= 0; --i) { double t = w[i]; for (int k = i + 1; k < n; ++k) t -= A[k][i] * w[k]; w[i] = t * A[i][i]; }
    bool changed = false; double r1[kMaxCouplings], r0[kMaxCouplings];
    for (int q = 0; q < nc; ++q) {
      const C& e = cs[q]; double r = 0; for (int i = 0; i < e.m; ++i) r += e.g[i] * w[e.l[i]];
      r1[q] = r; double t = e.k0 + e.h * r, tol = 1e-9 * e.cap + 1e-9;
      if (e.st == 0 ? (t > e.cap + tol || t < -e.cap - tol) : e.st * t < e.cap - tol) changed = true;
    }
    if (!changed) break;
    if (it > 0) {                                              // line search from cur to w
      double dMd = 0, dMc = 0;
      for (int i = 0; i < n; ++i) { double d = w[i] - cur[i]; dMd += d * base[i] * d; dMc += d * (base[i] * cur[i] - rhs0[i]); }
      for (int q = 0; q < nc; ++q) { const C& e = cs[q]; double r = 0; for (int i = 0; i < e.m; ++i) r += e.g[i] * cur[e.l[i]]; r0[q] = r; }
      auto slope = [&](double al) { double f = dMc + al * dMd; for (int q = 0; q < nc; ++q) { const C& e = cs[q]; double dr = r1[q] - r0[q], t = e.k0 + e.h * (r0[q] + al * dr); f += dr * (t > e.cap ? e.cap : (t < -e.cap ? -e.cap : t)); } return f; };
      if (slope(1) > 0) {
        double lo = 0, hi = 1; for (int k = 0; k < 30; ++k) { double m = 0.5 * (lo + hi); if (slope(m) > 0) hi = m; else lo = m; }
        for (int i = 0; i < n; ++i) w[i] = cur[i] + hi * (w[i] - cur[i]);
      }
    }
    for (int q = 0; q < nc; ++q) { C& e = cs[q]; double r = 0; for (int i = 0; i < e.m; ++i) r += e.g[i] * w[e.l[i]]; e.st = state(e, r); }
    for (int i = 0; i < n; ++i) cur[i] = w[i];
  }
  for (int q = 0; q < nc; ++q) {
    C& e = cs[q]; CouplingState& st = s.cs[back[q]]; const Coupling& c = P.coup[back[q]];
    const double ahead = lead[back[q]] + st.held; double r = ahead, r0 = lead[back[q]]; for (int i = 0; i < e.m; ++i) { r += e.g[i] * w[e.l[i]]; r0 += e.g[i] * w0[e.l[i]]; }
    bool friction = e.cap < 1e29 || c.kind == kBrake || c.kind == kRolling || c.kind == kClutch || c.kind == kLsd || c.kind == kConverterLock;
    double t;
    if (e.st == 0) {
      t = e.k0 + e.h * (r - ahead); if (t > e.cap) t = e.cap; if (t < -e.cap) t = -e.cap;
      const double give = dt * yield[back[q]] * t; r -= give; st.th = (float)(st.th + dt * (friction ? r : 0.5 * (r + r0))); H.gave[back[q]] = (float)(dt * (give - st.held) * (friction ? 1 : 0.5));
      st.flags &= ~1;
    } else { t = e.st * e.cap; st.th = (float)(t / P.stiffness(s, back[q])); st.flags |= 1; }
    st.tau = (float)t; tau[back[q]] = (float)t;
    if (c.kind == kBrake) { const double light = 1 / (J[c.wheel] / dt + slope[c.wheel]), part = 1 / (1 + e.h * light); H.light[c.wheel] = (float)light; H.hold[c.wheel] = (float)(e.h * part); H.most[c.wheel] = (float)e.cap; H.wish[c.wheel] = (float)(t + (e.k0 + e.h * (r - ahead) - t) * part); }
  }
  for (int i = 0; i < n; ++i) s.w[in.nodes[i]] = (float)w[i];
}

// Held by the twist of shafts, gears and clutches [J].
double Powertrain::twistEnergy(const PowertrainState& s) const { double E = 0; for (int i = 0; i < nCoup; ++i) E += 0.5 * stiffness(s, i) * (double)(s.cs[i].th * s.cs[i].th); return E; }

// Once the housings' real motion is known (`more`: how much faster each turned than `rate`, `hubMore`: than `hub`), the twists follow
// it. solveNet() lets every housing give way to the new torque, and takes all else that acts on it as it was in the last step. That is
// exact for a housing that turns freely and for one that is held. Brakes have eased their pull as their hubs turned (H.eased), and
// their wheels turn accordingly. Returns the energy that went into the couplings beyond what step() has counted, less what is lost [J].
double Powertrain::follow(PowertrainState& s, const Housings& H, const float* w0, const v3* more, const float* hubMore, float dt) const {
  double back = 0; float faster[kMaxDriveNodes] = {};
  const auto wind = [&](int c, float by) { if (s.cs[c].flags & 3) return; float& th = s.cs[c].th; const float to = th + by; back += 0.5 * stiffness(s, c) * ((double)to * to - (double)th * th); th = to; };
  for (int i = 0; i < nWheels; ++i) if (rotor(s, i) == i && H.hold[i] > 0) {
    const int c = cBrake[i]; const double t0 = s.cs[c].tau, t = t0 + H.eased[i], u = faster[i] = H.followed ? H.spin[i] - s.w[i] : -H.eased[i] * H.light[i], m = 0.5 * (s.w[i] + w0[i]) - H.hub[i];
    back -= (t * (m + 0.5 * u - hubMore[i]) - t0 * m) * dt; 
    if (H.followed) { CouplingState& b = s.cs[c]; back += 0.5 * stiffness(s, c) * ((double)H.end[i] * H.end[i] - (double)b.th * b.th); b.th = H.end[i]; b.flags = (b.flags & ~1) | (H.slips[i] ? 1 : 0); }
    else wind(c, (float)(u - hubMore[i]) * dt);
    s.cs[c].tau = (float)t; s.w[i] += (float)u;
  }
  for (int i = 0; i < nWheels; ++i) s.w[i] = s.w[rotor(s, i)];
  for (int c = 0; c < nCoup; ++c) if (const Coupling& q = coup[c]; q.kind != kBrake && s.cs[c].tau != 0) {
    float pull = 0; for (int k = 0; k < 3; ++k) if (q.n[k] >= 0 && faster[q.n[k]] != 0) pull += weight(s, q, k) * faster[q.n[k]];       // the wheels are never on the side with a gear ratio
    if (pull != 0) { back -= 0.5 * s.cs[c].tau * pull * dt; wind(c, pull * dt * (q.kind == kDiff && !cutWheel(s, q) ? 0.5f : 1.0f)); }
    if (H.yield[c] == 0) continue;
    float real = 0; for (int k = 0; k < 3; ++k) if (q.n[k] >= 0) real += dot(H.arm[c][k], more[q.at[k]]);
    s.cs[c].held = real + dt * H.yield[c] * s.cs[c].tau; wind(c, H.gave[c] + real * dt);
  }
  return back;
}

void Powertrain::step(PowertrainState& s, const PowerCommand& cmd, const WheelLoad* wl, float dt, float air, float ambient,
                      Housings& H, float& power, double* heat) const {
  const double wound = heat ? twistEnergy(s) : 0; float held[kMaxWheels]; const auto twist = [&](int c) { return 0.5f * stiffness(s, c) * sq(s.cs[c].th); }; for (int i = 0; i < nWheels; ++i) held[i] = rotor(s, i) == i ? twist(cBrake[i]) : 0;
  float T[kMaxDriveNodes] = {}, slope[kMaxDriveNodes] = {}, cap[kMaxCouplings], ratioA[kMaxCouplings] = {}, tau[kMaxCouplings] = {};
  for (int c = 0; c < nCoup; ++c) cap[c] = coup[c].cap;
  float J[kMaxDriveNodes]; for (int i = 0; i < nNodes; ++i) J[i] = inertia(s, i);
  for (int i = 0; i < nWheels; ++i) {
    T[i] = wl[i].T0; slope[i] = wl[i].dT;
    float t = s.brakeTemp[i];                                  // pad friction fades above ~450 C
    float fade = t < 450 ? 1.0f : maxf(1 - (t - 450) * 0.0018f, 0.35f);
    if (t < 60) fade = 0.92f;
    const int to = rotor(s, i); if (to == i) cap[cBrake[i]] = cap[cRoll[i]] = 0; else { T[to] += T[i]; slope[to] += slope[i]; }
    cap[cBrake[to]] += wl[i].brake * fade; cap[cRoll[to]] += wl[i].roll;
  }
  power = 0; float drag = 0;
  float w0[kMaxDriveNodes], src[kMaxDriveNodes] = {}, eSlope = 0;   // speeds before the step; torques put in by engines and motors
  for (int i = 0; i < nNodes; ++i) w0[i] = s.w[i];
  auto mean = [&](int i) { return 0.5f * (w0[i] + s.w[i]); };
  int seat[kMaxDriveNodes] = {}; for (int i = 0; i < def.axles; ++i) if (motorNode[i] >= 0) seat[motorNode[i]] = 1 + i;
  auto own = [&](int i) { return mean(i) - dot(node[i].axis, H.rate[seat[i]]); };            // seen from the housing
  EngineState& E = s.eng;
  const EngineDef& ed = def.engine; const GearboxDef& gb = def.box;
  float thr = cmd.throttle;

  // ---- gear changes -------------------------------------------------------------
  if (engine >= 0 && gb.kind != 4) {
    int want = clampf((float)cmd.gear, -1, (float)gb.gears);
    if (gb.kind == 3) want = clampf((float)want, -1, 1);
    // Reverse does not go in while the car rolls forward at more than a walk: it has no synchroniser, and control units refuse.
    if (want < 0 && s.target >= 0 && -gb.reverse * s.w[output] > 2 * ed.idle) want = 0;
    // Into neutral a clutch just opens, even in the middle of a change: nothing has to be handed over.
    const auto takes = [&] { return s.target || gb.kind == 0 ? gb.shiftTime : minf(gb.shiftTime, 0.1f); };
    if (want != s.target && (s.shiftT <= 0 || (want == 0 && gb.kind != 0))) { s.gearPrev = s.gear; s.target = want; s.shiftT = takes(); if (gb.kind != 0) { s.cs[cGearB] = s.cs[cGearA]; s.cs[cGearA] = CouplingState{}; } }
    float engage = 1 - clampf(cmd.clutchPedal, 0, 1);
    if (s.shiftT > 0) {
      s.shiftT = maxf(s.shiftT - dt, 0.0f);
      float ph = 1 - s.shiftT / takes();                       // 0..1 through the shift
      if (gb.kind == 0) {                                      // manual: declutch, move the lever, re-engage
        engage = minf(engage, ph < 0.3f ? 1 - ph / 0.3f : (ph < 0.6f ? 0.0f : (ph - 0.6f) / 0.4f));
        if (ph >= 0.3f && s.gear != s.target) s.gear = ph < 0.5f ? 0 : s.target;
        if (s.target != 0 && s.gearPrev != 0) {                // auto-blip or lift to match revs
          float want_w = absf(ratioOf(s.target)) * absf(s.w[output]);
          if (ph < 0.95f) thr = s.w[engine] < want_w - 5 && ratioOf(s.target) > ratioOf(s.gearPrev) ? 0.55f : 0.0f;
        }
        cap[cGearB] = 0;
        if (s.gear != 0) cap[cGearA] = ph < 0.62f ? 60.0f + 2500 * maxf(ph - 0.5f, 0.0f) : 1e30f;  // synchroniser first
      } else {                                                 // clutch-to-clutch
        s.gear = s.target;
        float up = smooth01(clampf(ph * 1.6f - 0.3f, 0, 1)), down = 1 - smooth01(clampf(ph * 1.8f, 0, 1));
        float full = gb.clutchCap * 2.2f;
        cap[cGearA] = s.target ? up * full : 0; cap[cGearB] = s.gearPrev ? down * full : 0;
        bool upshift = s.target > s.gearPrev && s.gearPrev > 0;
        if (upshift && ph > 0.15f && ph < 0.8f) thr *= 0.35f;
      }
    } else { s.gear = s.target; cap[cGearB] = 0; }
    if (s.gear == 0) cap[cGearA] = 0;
    float rA = ratioOf(s.gear), rB = gb.kind == 3 && s.gearPrev > 0 ? s.cvt : ratioOf(s.gearPrev);      // the clutch that lets go still turns at the ratio the belt has
    if (gb.kind == 3 && s.gear > 0) {                          // CVT holds the engine speed the pedal asks for
      float wOut = maxf(s.w[output], 1.0f);
      float wWant = lerpf(ed.idle * 1.35f, ed.redline * 0.92f, thr);
      float target = clampf(wWant / wOut, gb.cvtMin, gb.cvtMax);
      // Turning the ratio at the full rate at once would let go of the engine's momentum in one blow, enough to spin a wheel.
      s.cvt += clampf((target - s.cvt) * minf(8 * dt, 1.0f), -1.6f * dt, 1.6f * dt); rA = s.cvt;
    }
    ratioA[cGearA] = rA != 0 ? rA : 1; ratioA[cGearB] = rB != 0 ? rB : 1;
    s.clutch = engage;
    if (cClutch >= 0) cap[cClutch] = gb.clutchCap * engage * engage;
  }

  // ---- combustion engine ---------------------------------------------------------
  if (engine >= 0 && ed.kind == 1) {
    float w = s.w[engine];
    if (!cmd.ignition || E.health <= 0.02f) E.running = 0;
    if (E.running > 0) {
      float e = (ed.idle - w) / ed.idle;
      E.idleI = clampf(E.idleI + e * dt * 0.8f, 0, 0.25f);
      if (thr < 0.05f) thr = maxf(thr, clampf(0.03f + 1.2f * e + E.idleI, 0, 0.6f)); else E.idleI = minf(E.idleI, 0.05f);
      if (w < 0.38f * ed.idle) { E.running = 0; s.stallT = 0; }
      if (w > ed.limiter) E.limiterCut = 0.05f;
    }
    E.limiterCut = maxf(E.limiterCut - dt, 0.0f);
    float load = thr * clampf(w / ed.boostFrom, 0, 1.0f);
    E.boost += (minf(load * 1.15f, 1.0f) - E.boost) * minf(dt / (ed.spool * (E.boost < load ? 1.0f : 0.4f)), 1.0f);
    float te = engineTorque(s, w, minf(thr, 1.0f), slope[engine]); eSlope = slope[engine];
    if (E.running <= 0 && cmd.starter && w < ed.idle * 1.1f) {
      te += 90 + ed.fric0; if (w > 0.55f * ed.idle && E.health > 0.05f) E.running = 1;
    }
    T[engine] += te; E.crankTorque = te; E.throttle = thr;
    src[engine] += te;
    // Cooling: roughly as much heat to coolant as goes to the crank.
    float heatIn = ed.heat * (0.85f * maxf(te * w, 0.0f) + 6000.0f * E.running);
    float fan = E.coolant > 96 ? 6.0f : 0.0f;
    float ua = def.coolerUA * std::sqrt(maxf(air, 0.0f) + fan + 0.5f) * clampf((E.coolant - 82) * 0.12f, 0.04f, 1.0f) * E.coolantMass;
    E.coolant += (heatIn - ua * (E.coolant - ambient)) * dt / (4186.0f * 7.0f * maxf(E.coolantMass, 0.15f) + 460.0f * 0.5f * ed.mass);
    if (E.coolant > 118) E.coolantMass = maxf(E.coolantMass - 0.01f * dt * (E.coolant - 118) * 0.2f, 0.0f);  // boils off
    if (E.coolant > 125) E.health = maxf(E.health - 0.0006f * (E.coolant - 125) * dt, 0.0f);
    if (w > ed.redline * 1.13f) { E.overRev += (w / ed.redline - 1.13f) * dt; E.health = maxf(E.health - (w / ed.redline - 1.13f) * 1.8f * dt, 0.0f); }
  }
  auto motor = [&](const EngineDef& m, int nd, float t, float regenDemand) {
    float w = s.w[nd], lim = motorLimit(m, w) * (s.soc > 0.005f || t < 0 ? 1.0f : 0.0f) * clampf((180 - s.motorTemp) * 0.05f, 0, 1);
    float tq = t > 0.02f ? t * lim : -regenDemand * m.regen * lim * clampf(w * 0.05f, -1, 1) * (s.soc < 0.995f ? 1.0f : 0.0f);
    float p = tq * w; src[nd] += tq;
    T[nd] += tq;
    if (def.battery > 0) { const float by = s.socRest - (p > 0 ? p / 0.92f : p * 0.88f) * dt / def.battery, to = clampf(s.soc + by, 0, 1); s.socRest = to > 0 && to < 1 ? by - (to - s.soc) : 0; s.soc = to; }
    s.motorTemp += (absf(p) * 0.06f + tq * tq * 0.02f - 40.0f * std::sqrt(maxf(air, 0.0f) + 4) * (s.motorTemp - ambient) * 0.05f) * dt / (460.0f * m.mass * 0.3f);
    return tq;
  };
  float dir = cmd.gear < 0 ? -1.0f : (cmd.gear == 0 ? 0.0f : 1.0f);
  if (engine >= 0 && ed.kind == 2) { float t = motor(ed, engine, thr * absf(dir), 1 - thr) ; if (dir < 0) { float w = s.w[engine]; float back = t + thr * motorLimit(ed, w) * clampf((30 + w / maxf(def.axles ? def.axle[0].ratio : 1, 1)) * 0.1f, 0, 1); T[engine] -= back; src[engine] -= back; } E.crankTorque = T[engine]; }
  if (hybridNode >= 0) motor(def.hybrid, hybridNode, s.gear > 0 ? thr * clampf(thr * 1.6f, 0, 1) : 0, s.gear > 0 ? 1 - thr : 0);
  for (int i = 0; i < def.axles; ++i) if (motorNode[i] >= 0) {
    if (dir >= 0) motor(def.axle[i].motor, motorNode[i], thr * dir, 1 - thr);
    else { float back = thr * 0.5f * motorLimit(def.axle[i].motor, s.w[motorNode[i]]) * clampf((100 + s.w[motorNode[i]]) * 0.02f, 0, 1); T[motorNode[i]] -= back; src[motorNode[i]] -= back; }
  }

  // ---- torque converter -------------------------------------------------------------
  float convT = 0, convTR = 1, convS = 0;
  if (cLock >= 0) {
    float wp = maxf(s.w[engine], 1.0f), wt = s.w[input], nu = wt / wp;
    if (nu < 1) { float a = maxf(nu, 0.0f); convT = gb.converterK * wp * wp * (1 - a * a * a * a) ; convTR = maxf(1.0f, gb.stallRatio - (gb.stallRatio - 1) * a / 0.85f); }
    else { float r = wp / maxf(wt, 1.0f); convT = -0.6f * gb.converterK * wt * wt * (1 - r * r); }
    float cs = 2.2f * absf(convT) / maxf(absf(wp - wt), 0.12f * wp);
    cs = maxf(cs, 2 * gb.converterK * wp);
    T[engine] -= convT; T[input] += convT * convTR; slope[engine] += cs; slope[input] += cs * 0.8f; convS = cs;
    bool lock = s.gear >= 2 && s.shiftT <= 0 && nu > 0.86f && s.w[engine] > ed.idle * 1.35f && !cmd.release;
    s.cs[cLock].flags = lock ? (s.cs[cLock].flags | 4) : (s.cs[cLock].flags & ~4);
    cap[cLock] = lock ? gb.clutchCap : 0;
  }
  // Gear losses: a share of the torque carried last step, resisting rotation.
  if (output >= 0) {
    float carried = gb.kind == 4 ? E.crankTorque : s.outTorque, wo = s.w[output];
    float c = (1 - gb.eff) * absf(carried) / maxf(absf(wo), 3.0f);
    T[output] -= c * wo; slope[output] += c; drag = c;
  }
  if (cSteer >= 0) { ratioA[cSteer] = -clampf(cmd.turn, -1, 1) * def.steerRatio; }      // to the left: the right track is the faster one
  // ---- differentials -----------------------------------------------------------------
  for (int i = 0; i < def.axles; ++i) if (cLsd[i] >= 0) {
    const AxleDrive& a = def.axle[i]; float ti = absf(s.cs[cDiff[i]].tau), dw = absf(s.w[a.left] - s.w[a.right]);
    float q = 0;
    if (a.diff == 1) q = a.preload + a.lock * ti;
    else if (a.diff == 2) q = (a.bias - 1) / (a.bias + 1) * ti * 0.5f + 5;     // torque-biasing: ratio limited to `bias`
    else if (a.diff == 3) q = a.visc * dw;
    else if (a.diff == 4) q = 1e30f;
    else if (a.diff == 5) q = a.preload + 1800 * cmd.activeDiff;
    if (s.cs[cDiff[i]].flags & 2) q = 0;
    cap[cLsd[i]] = q;
  }
  for (int i = 0; i < def.axles; ++i) if (s.cut && cDiff[i] >= 0) {            // broken driveshafts: an open differential then spins the loose end
    if (def.belts) break;                                      // the steering unit holds both shafts together: a sprocket without a belt spins along
    const AxleDrive& a = def.axle[i]; const bool l = cutOff(s, a.left), r = a.right < 0 || cutOff(s, a.right); if (!l && !(a.right >= 0 && r)) continue;
    cap[cDiff[i]] = l && r ? 0.0f : cLsd[i] >= 0 ? cap[cLsd[i]] : 0.0f; if (cLsd[i] >= 0) cap[cLsd[i]] = 0;
  }
  if (cCentre >= 0) {
    if (def.centre == 1) cap[cCentre] = def.centreCap * (0.1f + 0.9f * s.centreLock);
    else if (def.centre == 2) cap[cCentre] = cmd.release ? 5.0f : def.centreCap * clampf(0.10f + 0.90f * maxf(s.centreLock, thr), 0, 1);
    else if (def.centre == 3) { const Coupling& c = coup[cCentre]; float r = s.w[c.n[0]] * c.g[0] + s.w[c.n[1]] * c.g[1]; cap[cCentre] = def.centreVisc * absf(r) + 5; }
  }

  // ---- solve ---------------------------------------------------------------------------
  auto gain = [&](int c, int k) { return ratioA[c] != 0 && k == 1 ? -ratioA[c] : weight(s, coup[c], k); };
  float lead[kMaxCouplings];                                   // what the turning of the housings adds to the rate of each coupling
  for (int c = 0; c < nCoup; ++c) { const Coupling& q = coup[c]; lead[c] = q.kind == kBrake ? -H.hub[q.wheel] : 0; for (int k = 0; k < 3; ++k) if (q.n[k] >= 0) { H.arm[c][k] = q.ax[k] * -gain(c, k); lead[c] += dot(H.arm[c][k], H.rate[q.at[k]]); } }
  float yield[kMaxCouplings]; int users[1 + 8] = {};               // the same for how it gives way to their torque; those that share a part share its inertia
  const auto bent = [&](int c) {                              // how much the frame flexes with it, in units of each mode
    Vec6 b{}; for (int k = 0; k < 3; ++k) if (coup[c].n[k] >= 0) { const v3 a = coup[c].ax[k] * gain(c, k); const Vec6* e = H.bend[coup[c].at[k]]; for (int j = 0; j < 8; ++j) b.v[j] += a.x * e[0].v[j] + a.y * e[1].v[j] + a.z * e[2].v[j]; }
    return hsum(load4(b.v) * load4(b.v) + load4(b.v + 4) * load4(b.v + 4));
  };
  int benders = 0; if (H.bends) for (int c = 0; c < nCoup; ++c) benders += cap[c] > 0 && coup[c].kind != kBrake && bent(c) > 0;
  const auto arm = [&](int c, int at) { v3 a{0, 0, 0}; for (int k = 0; k < 3; ++k) if (coup[c].n[k] >= 0 && H.on[coup[c].at[k]] == at) a += coup[c].ax[k] * gain(c, k); return a; };
  for (int c = 0; c < nCoup; ++c) if (cap[c] > 0 && coup[c].kind != kBrake) for (int a = 0; a <= def.axles; ++a) users[a] += len2(arm(c, a)) > 0;
  for (int c = 0; c < nCoup; ++c) {
    yield[c] = 0;
    if (coup[c].kind != kBrake && cap[c] > 0) for (int a = 0; a <= def.axles; ++a) { const v3 q = arm(c, a), g = H.give[a]; yield[c] += (float)users[a] * (q.x * q.x * g.x + q.y * q.y * g.y + q.z * q.z * g.z); }
    if (benders && coup[c].kind != kBrake && cap[c] > 0) yield[c] += (float)benders * bent(c);
    H.yield[c] = cap[c] > 0 && !(s.cs[c].flags & 2) ? yield[c] : 0;
    { CouplingState& q = s.cs[c]; const float full = stiffness(s, c) / (1 - q.eased), now = 1 - minf(1.0f, kFollow / maxf(full * dt * dt * H.yield[c], 1e-9f)); if (now != q.eased) { q.th *= std::sqrt((1 - q.eased) / (1 - now)); q.eased = now; } }
  }
  if (nDriven && def.axles) solveNet(*this, s, {nDriven, driven, nCoupList, coupList}, J, T, slope, cap, ratioA, lead, yield, dt, tau, H);
  const auto alone = [&](int nd) { int list[2] = {cBrake[nd], cRoll[nd]}; solveNet(*this, s, {1, &nd, 2, list}, J, T, slope, cap, ratioA, lead, yield, dt, tau, H); };
  for (int i = 0; i < nFree; ++i) alone(freeWheel[i]);
  if (def.belts && s.cut) for (int i = 2; i < nWheels; ++i) if (rotor(s, i) == i) alone(i);      // road wheels without a belt

  for (int i = 0; i < nWheels; ++i) s.w[i] = s.w[rotor(s, i)];

  // ---- reactions, heat, failures ----------------------------------------------------------
  for (v3& t : H.torque) t = {0, 0, 0};
  for (int i = 0; i < nWheels; ++i) H.brake[i] = 0;
  for (int i = nWheels; i < nNodes; ++i) H.torque[seat[i]] -= node[i].axis * (T[i] - slope[i] * (s.w[i] - w0[i]));      // cylinders, magnets, stator and gear drag
  // Work over a step is torque times the mean of the old and new speeds.
  for (int i = nWheels; i < nNodes; ++i) if (src[i] != 0) power += (src[i] - (i == engine ? eSlope * (s.w[i] - w0[i]) : 0.0f)) * own(i);
  double loss = drag > 0 ? drag * s.w[output] * own(output) : 0; uint32_t snap = 0;
  if (cLock >= 0) loss += (convT + convS * (s.w[engine] - w0[engine])) * own(engine) - (convT * convTR - 0.8f * convS * (s.w[input] - w0[input])) * own(input);
  for (int c = 0; c < nCoup; ++c) {
    const Coupling& q = coup[c]; float t = tau[c]; if (t == 0) continue;
    if (q.kind == kBrake) {
      H.brake[q.wheel] = t;
      const float p = t * (mean(q.wheel) + lead[c]) * dt; loss += p / dt;         // what twists the caliper while the wheel stands is no heat, and comes back
      s.brakeTemp[q.wheel] += maxf(p - (twist(c) - held[q.wheel]), 0.0f) / disc[q.wheel];
      continue;
    }
    if (q.kind == kRolling) { loss += t * mean(q.n[0]); continue; }
    { float r = lead[c]; for (int k = 0; k < 3; ++k) if (q.n[k] >= 0) { const float g = gain(c, k); r += g * mean(q.n[k]); H.torque[q.at[k]] += q.ax[k] * (g * t); }
      loss += r * t; }                                                          // all work done on it: slip, damping, and what its twist holds, which is taken off below
    if (absf(t) > q.breakTorque && q.axle >= 0 && !cutWheel(s, q)) {             // the shaft with the higher torque at its wheel breaks
      const AxleDrive& a = def.axle[q.axle]; snap |= 1u << (a.right >= 0 && absf(T[a.right]) > absf(T[a.left]) ? a.right : a.left);
    }
  }
  for (int i = 0; i < nWheels; ++i) if (node[i].bearing > 0) loss += node[i].bearing * s.w[i] * mean(i);
  for (int i = 0; i < nWheels; ++i) if (const int r = rotor(s, i); r != i) s.brakeTemp[i] = s.brakeTemp[r]; else s.brakeTemp[i] -= (12.0f + 3.2f * std::sqrt(maxf(air, 0.0f)) * 4) * 0.42f * (s.brakeTemp[i] - ambient) * dt * cool[i];
  for (int i = 0; i < def.axles; ++i) if (cDiff[i] >= 0) {                     // twist in a shaft that has just broken is gone
    const uint32_t both = 1u << def.axle[i].left | (def.axle[i].right >= 0 ? 1u << def.axle[i].right : 0u); if (snap & both) s.cs[cDiff[i]].th = 0;
  }
  s.cut |= snap;
  s.outTorque = cGearA >= 0 ? tau[cGearA] * ratioA[cGearA] + tau[cGearB] * ratioA[cGearB] : 0;
  if (heat) *heat += loss * dt - (twistEnergy(s) - wound);
}

}  // namespace sh
