// One step of a vehicle, in two halves around the solve:
//   begin()   predicts the middle of the step and assembles everything that acts on the car
//   (solve.cpp finds the velocities, for one car or for several that touch each other)
//   finish()  moves the car, wears and heats its parts, and books where the energy went
#include "vehicle.h"

namespace sh {

namespace {
float dotRow(const Row& r, const Array<Vec6>& y) {
  float q = 0;
  for (int i = 0; i < r.n; ++i) q += hsum(load4(r.J[i].v) * load4(y[r.blk[i]].v) + load4(r.J[i].v + 4) * load4(y[r.blk[i]].v + 4));
  return q;
}
float damperForce(const StrutDef& d, float v, float& slope) {   // v > 0: extending (rebound)
  const float lo = v > 0 ? d.rebLow : d.bumpLow, hi = v > 0 ? d.rebHigh : d.bumpHigh, a = absf(v);
  if (a <= d.knee) { slope = lo; return lo * v; }
  slope = hi; return signf(v) * (lo * d.knee + hi * (a - d.knee));
}
m3 worldInertia(const m3& R, const m3& I) { return R * I * transpose(R); }
}  // namespace

// ---- forces and stiffness on the equation blocks ----------------------------------------------------

void Vehicle::addForce(const Row& r, float f) {
  for (int i = 0; i < r.n; ++i) { float* x = sys.x[r.blk[i]].v; const f4 k = splat(f); store4(x, load4(x) + load4(r.J[i].v) * k); store4(x + 4, load4(x + 4) + load4(r.J[i].v + 4) * k); }
}
void Vehicle::addStiffness(const Row& r, float k) {
  for (int i = 0; i < r.n; ++i) for (int j = 0; j < r.n; ++j) if (r.blk[i] >= r.blk[j]) addOuter(sys.A[sys.slot(r.blk[i], r.blk[j])], r.J[i].v, r.J[j].v, k);
}
void Vehicle::addWrench(int b, v3 f, v3 t) { float* x = sys.x[b].v; x[0] += f.x; x[1] += f.y; x[2] += f.z; x[3] += t.x; x[4] += t.y; x[5] += t.z; }

// One spring-damper row: elastic force el, damping force d, both at the predicted velocity, and their slope k with it.
void Vehicle::applyRow(const Row& r, float el, float d, float rate, float k, RowKind kind, int id) {
  addForce(r, el + d); addStiffness(r, k);
  if (ap.n < ap.cap) ap.d[ap.n++] = {r, el + d, k, rate, el, kind, id};
}

// ---- points of the car in the middle of the step ------------------------------------------------------

Vehicle::Body3 Vehicle::bodyOf(int n) const {
  const NodeState& N = node[n]; if (N.cluster < 0) return {N.b.p + N.b.v * wk.h, N.b.v, N.b.w, nodeBlk[n]};
  const Pose& C = wk.CP[N.cluster]; return {C.p, C.v, C.w, nodeBlk[n]};
}
v3 Vehicle::nodeAt(int n) const {
  const NodeState& N = node[n]; if (N.cluster < 0) return N.b.p + N.b.v * wk.h;
  const Pose& C = wk.CP[N.cluster]; return C.p + C.R * (N.b.p - s->cl[N.cluster].ref);
}
Vehicle::Joint Vehicle::onNode(int n, v3 X) const {
  const NodeState& N = node[n]; const v3 rn = X - m->frame.nodes[n].x; Joint o; o.blk = nodeBlk[n];
  if (N.cluster < 0) { const quat q = integrate(N.b.q, N.b.w * wk.h); o.r = rotate(q, rn); o.p = N.b.p + N.b.v * wk.h + o.r; o.v = N.b.v + cross(N.b.w, o.r); }
  else { const Pose& C = wk.CP[N.cluster]; o.r = C.R * (N.b.p + rotate(N.b.q, rn) - s->cl[N.cluster].ref); o.p = C.p + o.r; o.v = C.v + cross(C.w, o.r); }
  return o;
}
Vehicle::Joint Vehicle::jointAt(const Attach& a) const {
  if (a.body < 0 && a.node >= 0) return onNode(a.node, a.r);
  const Pose& C = a.body < 0 ? wk.CP[0] : wk.P[a.body]; Joint o; o.blk = a.body < 0 ? clBlk[0] : a.body;
  o.r = C.R * (a.body < 0 ? a.r - s->cl[0].ref : a.r); o.p = C.p + o.r; o.v = C.v + cross(C.w, o.r); return o;
}
// Orientation and spin of the part that holds an attachment (steering rack, bushings).
void Vehicle::spinAt(const Attach& a, quat& q, v3& w) const {
  if (a.body >= 0) { q = wk.P[a.body].q; w = wk.P[a.body].w; return; }
  if (a.node < 0) { q = wk.CP[0].q; w = wk.CP[0].w; return; }
  const NodeState& N = node[a.node];
  if (N.cluster < 0) { q = integrate(N.b.q, N.b.w * wk.h); w = N.b.w; } else { q = wk.CP[N.cluster].q * N.b.q; w = wk.CP[N.cluster].w; }
}
m3 Vehicle::axesAt(const Attach& a) const { quat q; v3 w; spinAt(a, q, w); return tomat(q); }

// ---- first half of the step ------------------------------------------------------------------------------

void Vehicle::begin(const World& w, float dt) {
  VehicleState& S = *s; const Model& M = *m;
  wk.dt = dt; wk.h = 0.5f * dt; wk.strong = clampf(M.mass / 1300, 0.12f, 8.0f); ap.n = con.n = 0;
  ++S.tick; if (topoWanted) { topoDirty = true; topoWanted = false; }
  wakeWanted(); settle(dt); if (topoDirty) rebuild();
  S.tel.contactForce = 0; S.tel.contacts = 0;

  const float h = wk.h;
  auto middle = [&](const BodyState& b) { Pose o; o.p = b.p + b.v * h; o.q = integrate(b.q, b.w * h); o.R = tomat(o.q); o.v = b.v; o.w = b.w; return o; };
  for (int i = 0; i < M.carriers.n; ++i) wk.P[i] = middle(carrier[i]);
  for (int c = 0; c < kMaxClusters; ++c) if (S.cl[c].alive) wk.CP[c] = middle(S.cl[c].b);
  wk.fwd = wk.CP[0].R.c0; wk.left = wk.CP[0].R.c1; wk.up = wk.CP[0].R.c2;

  sys.clear();
  beginMasses(w); addWrench(clBlk[0], pushF, pushT);
  drive(w); gatherWorld(w); beginTires(w); beginSuspension(); beginAero(w);
  placeSkin(); touchWorld(w); touchWheels(w); touchSelf();
}

void Vehicle::beginMasses(const World& w) {
  const Model& M = *m; const Structure& F = M.frame; const float i2 = 2 / wk.dt; const int nc = M.carriers.n;
  auto mass = [&](int b, float kg, const m3& I) {
    Block6& B = sys.A[sys.slot(b, b)];
    for (int k = 0; k < 3; ++k) B.at(k, k) += kg * i2;
    for (int c = 0; c < 3; ++c) for (int r = 0; r < 3; ++r) B.at(3 + r, 3 + c) += I.at(r, c) * i2;
    addWrench(b, w.gravity * kg, {0, 0, 0});
  };
  for (int c = 0; c < kMaxClusters; ++c) if (s->cl[c].alive) { wk.IC[c] = worldInertia(wk.CP[c].R, s->cl[c].I); mass(clBlk[c], s->cl[c].mass, wk.IC[c]); }
  for (int i = 0; i < nc; ++i) { const CarrierDef& c = M.carriers[i]; wk.IK[i] = worldInertia(wk.P[i].R, mdiag(c.inertia.x, c.inertia.y, c.inertia.z)); mass(i, c.mass, wk.IK[i]); }
  for (int k = 0; k < nAwake; ++k) { const NodeDef& d = F.nodes[awake[k]]; mass(nc + k, d.m, mdiag(d.J, d.J, d.J)); }
}

// Driver, assists and electronics: sensors in, pedal, steering and gear commands out.
void Vehicle::drive(const World&) {
  VehicleState& S = *s; const Model& M = *m; const Pose& C = wk.CP[0]; const int nw = M.wheels.n;
  const v3 spin = tmul(C.R, C.w), v = tmul(C.R, C.v), rear = v + cross(spin, v3{-M.wheelbase, 0, 0} - S.cl[0].ref);
  float radii[kMaxWheels]; int8_t corner[kMaxWheels], driven[kMaxWheels] = {};
  for (int i = 0; i < nw; ++i) { radii[i] = S.Re[i]; corner[i] = (int8_t)M.wheels[i].corner; }
  for (int i = 0; i < M.pt.axles; ++i) { driven[M.pt.axle[i].left] = 1; if (M.pt.axle[i].right >= 0) driven[M.pt.axle[i].right] = 1; }
  Sensors sn; sn.speed = v.x; sn.vy = v.y; sn.yawRate = spin.z; sn.ay = S.tel.ay; sn.ax = S.tel.ax;
  sn.rearSlip = fatan2(rear.y, maxf(absf(rear.x), 3.0f)); sn.wheelSpeed = S.pt.w; sn.wheelR = radii; sn.wheels = nw;
  sn.engineW = M.power.engine >= 0 ? S.pt.w[M.power.engine] : 0; sn.corner = corner; sn.driven = driven;
  driverStep(M.driver, assists, S.drv, controls, sn, wk.dt, wk.cmd);
}

// Triangles near the car are gathered in a box that is reused until the car leaves it.
void Vehicle::gatherWorld(const World& w) {
  VehicleState& S = *s; const Model& M = *m; const BodyState& B = S.chassis();
  const v3 half = (M.boundsHi - M.boundsLo) * 0.5f, c = B.p + rotate(B.q, (M.boundsHi + M.boundsLo) * 0.5f - S.cl[0].ref), f = wk.fwd, l = wk.left, u = wk.up;
  const v3 e{absf(f.x) * half.x + absf(l.x) * half.y + absf(u.x) * half.z, absf(f.y) * half.x + absf(l.y) * half.y + absf(u.y) * half.z,
             absf(f.z) * half.x + absf(l.z) * half.y + absf(u.z) * half.z};
  const v3 off = c - tof(soupC - S.origin);
  if (soupH.x >= 0 && absf(off.x) + e.x <= soupH.x && absf(off.y) + e.y <= soupH.y && absf(off.z) + e.z <= soupH.z && !w.bodies.n) return;
  const float pad = 0.35f + len(B.v) * 0.03f;
  soupC = S.origin + (c + B.v * 0.02f); soupH = e + v3{pad, pad, pad};
  soup->n = 0; w.gather(S.origin, soupC, soupH, *soup);
  if (w.bodies.n) w.gatherBodies(S.origin, soupC, soupH, *soup);
}

// Tires and driveline are solved together: the tires predict how their torque changes with wheel speed, the driveline finds
// the new speeds of everything that turns, and the tires give the forces that belong to those speeds.
void Vehicle::beginTires(const World& w) {
  VehicleState& S = *s; const Model& M = *m; const int nw = M.wheels.n; const float dt = wk.dt; const DriverOut& dr = wk.cmd; WheelLoad* wl = wk.wl;
  for (int i = 0; i < nw; ++i) {
    const WheelDef& W = M.wheels[i]; const Pose& C = wk.P[W.carrier]; const TireDef& td = M.tires[W.tire]; v3 ax = W.axis;
    if (W.steerRatio != 0) {                                                   // kinematic steering with Ackermann geometry about the kingpin
      const float t = ftan(dr.steer * M.driver.steerLock * W.steerRatio), y = W.r.y + M.carriers[W.carrier].x.y, den = 1 - t * y / M.wheelbase;
      ax = rotate(fromAxisAngle({0, 0, 1}, fatan(t / (absf(den) < 0.2f ? 0.2f : den)) - S.tel.Mz[i] * 2.0e-5f), ax);
    }
    S.steered[i] = ax; wk.axis[i] = C.R * ax;
    TireInput& t = wk.ti[i]; const v3 r = C.R * W.r; t.dt = dt; t.J = W.J; t.axis = wk.axis[i]; t.down = -wk.up; t.hub = C.p + r; t.vel = C.v + cross(C.w, r); t.angvel = C.w;
    tireContact(td, tire[i], t, w, *soup, S.origin, tw[i]);
    tirePredict(td, tire[i], t, S.pt.w[i], tw[i]);
    wl[i].T0 = tw[i].spinTorque; wl[i].dT = tw[i].dTdw; wl[i].roll = tw[i].rollRes; wl[i].J = W.J;
    wl[i].brake = dr.brake[i] * W.brakeMax + dr.handbrake * W.handbrakeMax; wk.w0[i] = S.pt.w[i];
  }

  PowerCommand pc; pc.throttle = dr.throttle; pc.clutchPedal = dr.clutchPedal; pc.gear = dr.gear; pc.ignition = controls.ignition != 0; pc.starter = dr.starter; pc.activeDiff = dr.activeDiff; pc.release = dr.release;
  float carT[kMaxWheels] = {}; v3 chT; double loss = 0; wk.power = 0;
  M.power.step(S.pt, pc, wl, dt, maxf(dot(wk.fwd, wk.CP[0].v), 0.0f), w.ambientC, carT, chT, wk.power, &loss);
  S.led.engine += (double)wk.power * dt; S.led.brake += loss;
  addWrench(M.engineNode >= 0 ? nodeBlk[M.engineNode] : clBlk[0], {0, 0, 0}, wk.CP[0].R * chT);

  for (int i = 0; i < nw; ++i) {
    const WheelDef& W = M.wheels[i]; const Pose& C = wk.P[W.carrier]; TireWork& t = tw[i];
    tireFinish(M.tires[W.tire], tire[i], wk.ti[i], S.pt.w[i], t);
    const v3 r = C.R * W.r, H = wk.axis[i] * (W.J * 0.5f * (wk.w0[i] + S.pt.w[i]));     // spin momentum: gyroscopic torque
    addWrench(W.carrier, t.force, t.moment + cross(r, t.force) + wk.axis[i] * carT[i] - cross(C.w, H));
    if (!t.contact) continue;
    const v3 rc = r + t.p, dir[3] = {t.n, t.fwd, t.lat}; const float vis[3] = {t.visN, t.visX, t.visY};
    for (int k = 0; k < 3; ++k) { Row row; row.end(W.carrier, rc, dir[k], 1); addStiffness(row, vis[k]); }
    for (int k = 0; k < 3; ++k) if (t.rib[k].on && t.rib[k].body >= 0 && nPush < kMaxPush) {   // push back on moving bodies
      const RibContact& c = t.rib[k]; const Body& B = w.bodies[c.body]; const v3 f = (c.n * c.load + t.fwd * (t.Fx / 3) + t.lat * (t.Fy / 3)) * -dt;
      push[nPush++] = {c.body, f, cross(wk.ti[i].hub + c.p - tof(B.pos - S.origin), f)};
    }
  }
}

void Vehicle::beginSuspension() {
  VehicleState& S = *s; const Model& M = *m; const float h = wk.h;
  float rackCmd[4]; for (int i = 0; i < M.steerAxles; ++i) rackCmd[i] = wk.cmd.steer * M.steer[i].lockTravel;
  struct Tie { Row r; float e, rate, g; int id; } tie[4][2]; int nTie[4] = {};
  for (int i = 0; i < M.links.n; ++i) {
    const LinkDef& L = M.links[i]; if (link[i].broken) continue;
    Joint a = jointAt(L.a), b = jointAt(L.b); v3 rd{0, 0, 0};
    if (L.rack >= 0) { rd = axesAt(L.a) * M.steer[L.rack].dir; const v3 out = rd * rackCmd[L.rack]; a.r += out; a.p += out; }
    v3 d = b.p - a.p; const float l = len(d); if (l < 1e-4f) continue; d = d * (1 / l);
    const float e = l - link[i].L0, rate = dot(d, b.v - a.v);
    Row r; r.end(a.blk, a.r, d, -1); r.end(b.blk, b.r, d, 1);
    if (L.rack >= 0 && nTie[L.rack] < 2) { Tie& t = tie[L.rack][nTie[L.rack]++]; t.r = r; t.e = e; t.rate = rate; t.g = -dot(d, rd); t.id = i; continue; }
    applyRow(r, -L.k * e, -L.c * rate, rate, L.c + L.k * h, kRowElastic, i);
  }
  // Tie rods share a rack that is held by the steering column through a spring. The massless rack is condensed exactly:
  // the pair behaves as one row moving together (tie rods in series with the column) and one moving in opposition.
  for (int a = 0; a < M.steerAxles; ++a) {
    S.rackForce[a] = 0; S.rack[a] = rackCmd[a];
    if (nTie[a] == 0) continue;
    if (nTie[a] == 1) {
      const Tie& t = tie[a][0]; const LinkDef& L = M.links[t.id]; const float k = 1 / (1 / L.k + sq(t.g) / M.steer[a].ks);
      applyRow(t.r, -k * t.e, -L.c * t.rate, t.rate, L.c + k * h, kRowElastic, t.id); S.rackForce[a] = -k * t.e * t.g; continue;
    }
    const Tie &A = tie[a][0], &B = tie[a][1]; const LinkDef& L = M.links[A.id]; const float gg = std::sqrt(sq(A.g) + sq(B.g)) + 1e-6f, ca = A.g / gg, cb = B.g / gg;
    auto combine = [&](float x, float y) {
      Row r = A.r; for (int i = 0; i < r.n; ++i) for (int k = 0; k < 8; ++k) r.J[i].v[k] *= x;
      for (int i = 0; i < B.r.n; ++i) {
        int j = 0; while (j < r.n && r.blk[j] != B.r.blk[i]) ++j;
        if (j == r.n) { r.blk[j] = B.r.blk[i]; r.J[j].zero(); ++r.n; }
        for (int k = 0; k < 8; ++k) r.J[j].v[k] += B.r.J[i].v[k] * y;
      }
      return r;
    };
    const float ks = 1 / (1 / L.k + sq(gg) / M.steer[a].ks), cs = L.c * ks / L.k + 2 * std::sqrt(ks * 4.0f) * 0.4f;
    const float es = ca * A.e + cb * B.e, rs = ca * A.rate + cb * B.rate, eo = -cb * A.e + ca * B.e, ro = -cb * A.rate + ca * B.rate;
    applyRow(combine(ca, cb), -ks * es, -cs * rs, rs, cs + ks * h, kRowElastic, A.id);
    applyRow(combine(-cb, ca), -L.k * eo, -L.c * ro, ro, L.c + L.k * h, kRowElastic, B.id);
    const float F = -(ks * es + cs * rs) * gg;                                // of the tie rods on the rack along its travel
    S.rackForce[a] = -F; S.rack[a] = rackCmd[a] - F / M.steer[a].ks;
  }
  for (int i = 0; i < M.sliders.n; ++i) {
    const SliderDef& L = M.sliders[i]; if (sliderBroken[i]) continue;
    const Joint a = jointAt(L.a); const Pose& C = L.body < 0 ? wk.CP[0] : wk.P[L.body]; const int blk = L.body < 0 ? clBlk[0] : L.body;
    const v3 ax = C.R * L.axis, u = C.R * perp(L.axis), t = cross(ax, u), rel = a.p - (C.p + C.R * L.p), rb = a.p - C.p, dv = a.v - (C.v + cross(C.w, rb));
    for (v3 d : {u, t}) {
      const float e = dot(rel, d), rate = dot(dv, d); Row r; r.end(a.blk, a.r, d, 1); r.end(blk, rb, d, -1);
      applyRow(r, -L.k * e, -L.c * rate, rate, L.c + L.k * h, kRowElastic, -1);
    }
  }
  for (int i = 0; i < M.bushes.n; ++i) {
    const BushDef& L = M.bushes[i]; if (bushBroken[i]) continue;
    const Joint a = jointAt(L.a), b = jointAt(L.b); const m3 ax = axesAt(L.a); const v3 dx = b.p - a.p, dv = b.v - a.v, axis[3] = {ax.c0, ax.c1, ax.c2};
    for (int k = 0; k < 3; ++k) if (L.k[k] > 0) {
      const v3 d = axis[k]; const float e = dot(dx, d), rate = dot(dv, d); Row r; r.end(a.blk, a.r, d, -1); r.end(b.blk, b.r, d, 1);
      applyRow(r, -L.k[k] * e, -L.c[k] * rate, rate, L.c[k] + L.k[k] * h, kRowElastic, -1);
    }
    if (L.kr.x > 0 || L.kr.y > 0 || L.kr.z > 0) {
      quat qa, qb; v3 wa, wb; spinAt(L.a, qa, wa); spinAt(L.b, qb, wb); const v3 th = rotvec(qb * conj(qa)), dw = wb - wa;
      for (int k = 0; k < 3; ++k) if (L.kr[k] > 0) {
        const v3 d = axis[k]; const float e = dot(th, d), rate = dot(dw, d);
        Row r; r.n = 2; r.blk[0] = a.blk; r.J[0].set({0, 0, 0}, -d); r.blk[1] = b.blk; r.J[1].set({0, 0, 0}, d);
        applyRow(r, -L.kr[k] * e, -L.cr[k] * rate, rate, L.cr[k] + L.kr[k] * h, kRowElastic, -1);
      }
    }
  }
  for (int i = 0; i < M.struts.n; ++i) {
    const StrutDef& L = M.struts[i]; if (strut[i].broken) continue;
    const Joint a = jointAt(L.a), b = jointAt(L.b); v3 d = b.p - a.p; const float l = len(d); if (l < 1e-3f) continue; d = d * (1 / l);
    const float rate = dot(d, b.v - a.v), x = l - L.rest;                     // x > 0: extended
    float k = L.k, el = L.k * (strut[i].free - l), stop = 0;
    if (x < 0) { el += 0.5f * L.k2 * x * x; k += L.k2 * -x; }
    if (el < 0) { el = 0; k = 0; }                                             // springs do not pull
    if (x < -L.bumpGap) { const float q = -L.bumpGap - x; el += L.kStop * q * (1 + 12 * q); k += L.kStop * (1 + 24 * q); stop = 900; }
    if (x > L.droopGap) { const float q = x - L.droopGap; el -= L.kStop * 2 * q; k += L.kStop * 2; stop = 900; }
    float sl, fd = damperForce(L, rate, sl); fd += stop * rate; sl += stop;
    Row r; r.end(a.blk, a.r, d, -1); r.end(b.blk, b.r, d, 1);
    applyRow(r, el, -fd, rate, sl + k * h, kRowDamper, i);
  }
  for (int i = 0; i < M.arbs.n; ++i) {
    const ArbDef& L = M.arbs[i]; const v3 up = wk.up; const Joint aL = jointAt(L.aL), aR = jointAt(L.aR), bL = jointAt(L.bL), bR = jointAt(L.bR);
    const float e = dot((bL.p - aL.p) - (bR.p - aR.p), up), rate = dot((bL.v - aL.v) - (bR.v - aR.v), up);
    Row r; r.end(bL.blk, bL.r, up, 1); r.end(aL.blk, aL.r, up, -1); r.end(bR.blk, bR.r, up, -1); r.end(aR.blk, aR.r, up, 1);
    applyRow(r, -0.5f * L.k * e, 0, rate, 0.5f * L.k * h, kRowElastic, -1);
  }
}

void Vehicle::beginAero(const World& w) {
  const Model& M = *m; const Pose& C = wk.CP[0]; const v3 ref = s->cl[0].ref, va = tmul(C.R, w.wind - C.v); const float q = 0.5f * w.airDensity * len(va), qx = 0.5f * w.airDensity * va.x * va.x;
  const v3 F = C.R * v3{q * M.aero.cdA * va.x, q * M.aero.csA * va.y, 0}, front = wk.up * (qx * M.aero.clFront), rear = wk.up * (qx * M.aero.clRear);
  addWrench(clBlk[0], F, cross(C.R * (M.aero.cop - ref), F));
  addWrench(clBlk[0], front, cross(C.R * (v3{M.aero.xF, 0, 0.3f} - ref), front));
  addWrench(clBlk[0], rear, cross(C.R * (v3{M.aero.xR, 0, 0.5f} - ref), rear));
  s->led.aero -= (double)dot(F + front + rear, C.v) * wk.dt;
}

// ---- second half ---------------------------------------------------------------------------------------------

void Vehicle::finish(const World& w) {
  VehicleState& S = *s; const Model& M = *m; const float dt = wk.dt; BodyState& B0 = S.chassis(); const v3 before = B0.v;
  finishRows(); finishContacts(w);
  auto advance = [&](BodyState& b, const Vec6& y, const m3& Imid, const m3& I) {
    const v3 wm = b.w + y.ang(); const m3 R0 = tomat(b.q);
    const v3 L = R0 * (I * tmul(R0, b.w)) + Imid * (y.ang() * 2.0f);          // angular momentum at the end of the step
    b.p += (b.v + y.lin()) * dt; b.v += y.lin() * 2.0f; b.q = integrate(b.q, wm * dt);
    const m3 R1 = tomat(b.q); b.w = R1 * (inverse(I) * tmul(R1, L));
  };
  for (int c = 0; c < kMaxClusters; ++c) if (S.cl[c].alive) advance(S.cl[c].b, sys.x[clBlk[c]], wk.IC[c], S.cl[c].I);
  nodesAdvance(dt); if (nLive) beamFinish(dt);
  for (int i = 0; i < M.carriers.n; ++i) { const CarrierDef& c = M.carriers[i]; advance(carrier[i], sys.x[i], wk.IK[i], mdiag(c.inertia.x, c.inertia.y, c.inertia.z)); }
  finishTires(w);

  Telemetry& T = S.tel; S.accel = (B0.v - before) * (1 / dt);
  const v3 g = tmul(wk.CP[0].R, S.accel - w.gravity); const float lp = minf(dt * 60, 1.0f);
  T.ax += (g.x - T.ax) * lp; T.ay += (g.y - T.ay) * lp; T.az += (g.z - T.az) * lp; T.power = wk.power;
  float rack = 0; for (int a = 0; a < M.steerAxles; ++a) rack += S.rackForce[a];
  T.steerTorque = rack * M.steer[0].lockTravel / (M.driver.steerLock * M.driver.steerRatio);
  S.time += dt;

  // Keep the float coordinates small: move the origin in whole metres.
  if (len2(B0.p) > 32 * 32) {
    const v3 d{std::floor(B0.p.x), std::floor(B0.p.y), std::floor(B0.p.z)};
    S.origin += d; for (ClusterState& c : S.cl) c.b.p -= d;
    for (int i = 0; i < M.carriers.n; ++i) carrier[i].p -= d;
    for (int k = 0; k < nAwake; ++k) node[awake[k]].b.p -= d;
    for (int i = 0; i < M.wheels.n; ++i) T.patch[i] -= d;
    T.contactPoint -= d; soupH = {-1, -1, -1};
  }
}

void Vehicle::finishRows() {
  const Model& M = *m; Ledger& led = s->led; const float dt = wk.dt;
  for (const Applied& a : ap) {
    const float dy = dotRow(a.r, sys.x), f = a.f - a.k * dy, rate = a.rate + dy;
    (a.kind == kRowDamper ? led.damper : led.bushing) -= (double)(f - a.el) * rate * dt;
    if (a.kind == kRowElastic && a.id >= 0 && a.r.n <= 2) {                    // bent suspension arms
      const LinkDef& L = M.links[a.id]; const float over = absf(f) - L.yield;
      if (over > 0) { const float dl = over / L.k; link[a.id].L0 += f < 0 ? dl : -dl; led.plastic += dl * L.yield; }
    }
  }
}

void Vehicle::finishTires(const World& w) {
  VehicleState& S = *s; const Model& M = *m; Telemetry& T = S.tel; const float dt = wk.dt;
  for (int i = 0; i < M.wheels.n; ++i) {
    const WheelDef& W = M.wheels[i]; const Pose& C = wk.P[W.carrier]; TireWork& t = tw[i]; const TireInput& in = wk.ti[i]; const Vec6& y = sys.x[W.carrier];
    const v3 rh = C.R * W.r, dv = y.lin() + cross(y.ang(), rh + t.p); const float held = tire[i].E;
    tireCommit(M.tires[W.tire], tire[i], in, w, dv, t);
    // Work done by the ground on the wheel this step, minus what the casing and tread stored.
    double work = 0.5 * (wk.w0[i] + S.pt.w[i]) * (wk.wl[i].T0 - wk.wl[i].dT * (S.pt.w[i] - wk.w0[i]));
    if (t.contact) {
      const v3 vm = C.v + y.lin(), wm = C.w + y.ang(), vc = vm + cross(wm, rh + t.p);
      work += dot(t.force, vm + cross(wm, rh)) + dot(t.moment, wm) - t.visN * dot(dv, t.n) * dot(vc, t.n) - t.visX * dot(dv, t.fwd) * dot(vc, t.fwd) - t.visY * dot(dv, t.lat) * dot(vc, t.lat);
      S.Re[i] = t.R_e;
    }
    S.led.tireSlip -= work * dt + (tire[i].E - held);
    S.spin[i] += 0.5f * (wk.w0[i] + S.pt.w[i]) * dt; if (absf(S.spin[i]) > kPi) S.spin[i] -= signf(S.spin[i]) * 2 * kPi;

    T.Fz[i] = t.contact ? t.Fz : 0; T.Fx[i] = t.contact ? t.Fx : 0; T.Fy[i] = t.contact ? t.Fy : 0; T.Mz[i] = t.contact ? t.Mz : 0;
    T.slipX[i] = t.contact ? t.slip[0] : 0; T.slipY[i] = t.contact ? t.slip[1] : 0; T.slidePower[i] = t.contact ? t.slideW : 0;
    const float vx = t.contact ? dot(in.vel, t.fwd) : 0, vy = t.contact ? dot(in.vel, t.lat) : 0;
    T.slipAngle[i] = absf(vx) > 0.5f ? fatan2(vy, absf(vx)) : 0; T.slipRatio[i] = t.contact ? -t.slip[0] / maxf(absf(vx), 0.5f) : 0;
    T.onGround[i] = t.contact; T.surface[i] = t.contact ? (uint8_t)t.rib[t.rib[1].on ? 1 : (t.rib[0].on ? 0 : 2)].surface : 0;
    T.patch[i] = in.hub + (t.contact ? t.p : wk.up * -M.tires[W.tire].R0); T.patchN[i] = t.contact ? t.n : wk.up;
    T.compression[i] = dot(carrier[W.carrier].p + rotate(carrier[W.carrier].q, W.r) - S.chassis().p, wk.up) - (M.carriers[W.carrier].x.z + W.r.z - S.cl[0].ref.z);
  }
}

}  // namespace sh
