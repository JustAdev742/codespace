// One step of a vehicle, in two halves around the solve:
//   begin()   predicts the middle of the step and assembles everything that acts on the car
//   (solve.cpp finds the velocities, or impact.cpp takes the car through the step when something is being crushed)
//   finish()  moves the car, wears and heats its parts, and books where the energy went
// Suspension and steering are in suspension.cpp, contacts in contact.cpp.
#include "vehicle.h"

namespace sh {

namespace {
// Hub bearings and pads that rub on the disc: 1 to 5 N m on a car's wheel whose brakes hold 1500 to 3000 N m.
constexpr float kSwing = 0.06f;                // a wheel carrier that turns by more than this against the car in one step needs shorter ones [rad]
constexpr float kHubDrag = 0.0012f;
// Arms, drag link and tie rod between the steering and a wheel without a rack, together: 1 kN m at the wheel turns it by about a
// degree. The pace is quicker than any driver steers, and only bounds what a kerb can do in one step. Both are our estimates.
constexpr float kPinStiff = 6e4f, kPinPace = 4.0f;             // [N m/rad], [rad/s]
v3 diagonal(const m3& I) { return {I.c0.x, I.c1.y, I.c2.z}; }
v3 inverse(v3 I) { return {1 / maxf(I.x, 1e-6f), 1 / maxf(I.y, 1e-6f), 1 / maxf(I.z, 1e-6f)}; }
m3 worldInertia(const m3& R, const m3& I) { return R * I * transpose(R); }
}  // namespace

// ---- forces and stiffness on the equation blocks ----------------------------------------------------

void Vehicle::addWrench(int b, v3 f, v3 t) { float* x = sys.x[b].v; x[0] += f.x; x[1] += f.y; x[2] += f.z; x[3] += t.x; x[4] += t.y; x[5] += t.z; }

// ---- points of the car in the middle of the step ------------------------------------------------------

Vehicle::Body3 Vehicle::bodyOf(int n) const {
  const NodeState& N = node[n]; if (N.cluster < 0) return {N.b.p + N.b.v * wk.ahead, N.b.v, N.b.w, nodeBlk[n]};
  const Pose& C = wk.CP[N.cluster]; return {C.p, C.v, C.w, nodeBlk[n]};
}
v3 Vehicle::nodeAt(int n) const {
  const NodeState& N = node[n]; if (N.cluster < 0) return N.b.p + N.b.v * wk.ahead;
  const Pose& C = wk.CP[N.cluster]; return C.p + C.R * (N.b.p - s->cl[N.cluster].ref);
}
// flexed = false: of the chassis taken as rigid, for what does not push on its vibrations.
Vehicle::Joint Vehicle::onNode(int n, v3 X, bool flexed) const {
  const NodeState& N = node[n]; const v3 rn = X - m->frame.nodes[n].x; Joint o; o.blk = nodeBlk[n];
  if (N.cluster < 0) { const quat q = integrate(N.b.q, N.b.w * wk.ahead); o.r = rotate(q, rn); o.p = N.b.p + N.b.v * wk.ahead + o.r; o.v = N.b.v + cross(N.b.w, o.r); }
  else {
    const Pose& C = wk.CP[N.cluster]; const v3 arm = N.b.q.w == 1 ? rn : rotate(N.b.q, rn), at = N.b.p - s->cl[N.cluster].ref;
    if (flexed && s->flexing && N.cluster == 0) {                              // the most frequent of all, so four numbers at a time
      const FlexNode& f = m->flex.node[n]; const f4 a = wide(arm), c0 = wide(C.R.c0), c1 = wide(C.R.c1), c2 = wide(C.R.c2);
      const auto turned = [&](f4 u) { return c0 * shuffle4<0, 0, 0, 0>(u, u) + c1 * shuffle4<1, 1, 1, 1>(u, u) + c2 * shuffle4<2, 2, 2, 2>(u, u); };
      const f4 bent = wide(at) + f.sums(f.d, wk.fq) + cross(f.sums(f.t, wk.fq), a), r = turned(bent + a), v = wide(C.v) + cross(wide(C.w), r) + turned(f.sums(f.d, s->fv) + cross(f.sums(f.t, s->fv), a));
      o.r = xyz(r); o.at = xyz(bent); o.v = xyz(v); o.flex = flexBlk < 0 ? nullptr : &f;
    } else { o.r = C.R * (at + arm); o.v = C.v + cross(C.w, o.r); }
    o.p = C.p + o.r;
  }
  return o;
}
Vehicle::Joint Vehicle::jointAt(const Attach& a, bool flexed) const {
  if (a.body < 0 && a.node >= 0) return onNode(a.node, a.r, flexed);
  const Pose& C = a.body < 0 ? wk.CP[0] : wk.P[a.body]; Joint o; o.blk = a.body < 0 ? clBlk[0] : a.body;
  o.r = C.R * (a.body < 0 ? a.r - s->cl[0].ref : a.r); o.p = C.p + o.r; o.v = C.v + cross(C.w, o.r); return o;
}
// Orientation and spin of the part that holds an attachment (steering rack, bushings).
void Vehicle::spinAt(const Attach& a, quat& q, v3& w) const {
  if (a.body >= 0) { q = wk.P[a.body].q; w = wk.P[a.body].w; return; }
  if (a.node < 0) { q = wk.CP[0].q; w = wk.CP[0].w; return; }
  const NodeState& N = node[a.node];
  if (N.cluster < 0) { q = integrate(N.b.q, N.b.w * wk.ahead); w = N.b.w; }
  else if (s->flexing && N.cluster == 0) { const Pose& C = wk.CP[0]; const FlexNode& f = m->flex.node[a.node]; q = C.q * integrate(N.b.q, f.turn(wk.fq)); w = C.w + C.R * f.turn(s->fv); }
  else { q = wk.CP[N.cluster].q * N.b.q; w = wk.CP[N.cluster].w; }
}
m3 Vehicle::axesAt(const Attach& a) const {
  if (a.body >= 0) return wk.P[a.body].R; if (a.node < 0) return wk.CP[0].R; if (const NodeState& N = node[a.node]; N.cluster >= 0 && N.b.q.w == 1 && !(s->flexing && N.cluster == 0)) return wk.CP[N.cluster].R;
  quat q; v3 w; spinAt(a, q, w); return tomat(q);
}

// ---- first half of the step ------------------------------------------------------------------------------

void Vehicle::begin(const World& w, float dt) {
  VehicleState& S = *s; const Model& M = *m;
  wk.dt = dt; wk.h = wk.ahead = 0.5f * dt; wk.strong = clampf(M.mass / 1300, 0.12f, 8.0f); wk.impact = false; con.n = 0; nSoil = 0;
  ++S.tick; if (topoWanted) { topoDirty = true; topoWanted = false; }
  wakeWanted(); if (topoDirty) splitClusters(); settle(dt); if (topoDirty) rebuild();
  // Awake structure always moves in short substeps. So does a car with a torn wheel carrier that swings about: joints this
  // stiff follow a long step only as long as what they hold turns little in it.
  bool swings = false; for (int i = 0; i < M.carriers.n; ++i) swings |= !carrierLoose(i) && len2(carrier[i].w - S.chassis().w) > sq(kSwing / dt);
  wk.impact = (nLive > 0 || swings) && M.frame.substep > 0; wk.along = wk.impact ? 1.0f : 2.0f;
  S.tel.contactForce = 0; S.tel.contacts = 0;

  const float h = wk.h;
  auto middle = [&](const BodyState& b) { Pose o; o.p = b.p + b.v * h; o.q = integrate(b.q, b.w * h); o.R = tomat(o.q); o.v = b.v; o.w = b.w; return o; };
  for (int i = 0; i < M.carriers.n; ++i) { wk.P[i] = middle(carrier[i]); if (carrierLoose(i)) wk.L0[i] = momentum(i); }
  wk.shoved = 0;
  for (int c = 0; c < kMaxClusters; ++c) if (S.cl[c].alive) wk.CP[c] = middle(S.cl[c].b);
  if (S.flexing && flexBlk < 0) freezeFlex(dt);
  if (S.flexing) for (int k = 0; k < 8; k += 4) store4(wk.fq.v + k, load4(S.fq.v + k) + load4(S.fv.v + k) * splat(h));
  wk.v0 = S.chassis().v; wk.fwd = wk.CP[0].R.c0; wk.left = wk.CP[0].R.c1; wk.up = wk.CP[0].R.c2; wk.below = norm(w.gravity, {0, 0, -1});

  if (wk.impact) for (int b = 0; b < sys.n; ++b) sys.x[b].zero(); else sys.clear();
  beginMasses(w); addWrench(clBlk[0], (pushF + S.lateF) * (1.0f / stride), (pushT + S.lateT) * (1.0f / stride)); S.lateF = S.lateT = {0, 0, 0};
  drive(w); if (skinDirty) refreshSkin(); gatherWorld(w); beginTires(w); beginAero(w);
  ext.n = sys.n; std::memcpy((void*)ext.d, sys.x.d, sizeof(Vec6) * (size_t)sys.n);
  beginFlex(); beginSuspension();
  skinPlaced = false; if (nSkinLive || nBare || strayPt.n) placeSkin(); else placeBox({1e30f, 1e30f, 1e30f}, {-1e30f, -1e30f, -1e30f});
  nTris = TriSoup::kMax + kStrayMax * stray.n; touchWorld(w); touchStrays(w); touchBars(w); touchWheels(w); touchLegs(w);
}

void Vehicle::beginMasses(const World& w) {
  const Model& M = *m; const Structure& F = M.frame; const float i2 = 2 / wk.dt; const int nc = M.carriers.n;
  auto mass = [&](int b, float kg, const m3& I) {
    addWrench(b, w.gravity * kg, {0, 0, 0}); if (wk.impact) return;
    Block6& B = sys.A[sys.slot(b, b)];
    for (int k = 0; k < 3; ++k) B.at(k, k) += kg * i2;
    for (int c = 0; c < 3; ++c) for (int r = 0; r < 3; ++r) B.at(3 + r, 3 + c) += I.at(r, c) * i2;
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
  if (M.driver.rider) {
    sn.roll = fasin(clampf(-C.R.c1.z, -1.0f, 1.0f)); if (C.R.c2.z < 0) sn.roll = signf(sn.roll) * kPi - sn.roll; sn.rollRate = -spin.x; sn.pitchRate = -spin.y;
    float now = 0, usual = 1; for (int i = 0; i < nw; ++i) if (corner[i] < 2) { now += S.tel.Fz[i]; usual += M.totalMass * kGravity * 0.5f; } sn.frontLoad = now / usual;
  }
  const float was = S.drv.steer; driverStep(M.driver, assists, S.drv, controls, sn, wk.dt, wk.cmd);
  if (M.steerAxles && S.drv.steer != was) { const float now = S.drv.steer; const double after = tieEnergy(); S.drv.steer = was; S.led.steer += after - tieEnergy(); S.drv.steer = now; }      // the rack moves first, then the wheels follow
  // A rider steadies a whole machine. While its frame is being crushed there is little left to hold on to.
  if (wk.cmd.balance != 0) { const v3 T = C.R.c0 * (-wk.cmd.balance * minf(sq(S.cl[0].mass / M.mass), 1.0f)); addWrench(clBlk[0], {0, 0, 0}, T); wk.balance = T; } else wk.balance = {0, 0, 0};
}

// Triangles are gathered in a box that is reused until its owner leaves it or the ground changes. Those of moving bodies come after them, anew in every step.
bool Vehicle::knows(const Around& a, v3 c, v3 e) const {
  const v3 off = c - tof(a.c - s->origin); return a.h.x >= 0 && absf(off.x) + e.x <= a.h.x && absf(off.y) + e.y <= a.h.y && absf(off.z) + e.z <= a.h.z;
}
void Vehicle::look(const World& w, Around& a, v3 c, v3 e, v3 v, bool bodies) {
  if (!knows(a, c, e) || a.version != w.version) {
    const float pad = 0.35f + len(v) * 0.03f; a.c = s->origin + (c + v * 0.02f); a.h = e + v3{pad, pad, pad};
    a.fresh = true; a.soup.reset(c); w.gather(s->origin, a.c, a.h, a.soup); a.version = w.version; a.fixed = a.soup.n; a.tooMany = a.soup.full;
  }
  a.soup.n = a.fixed; a.soup.full = a.tooMany;
  if (bodies) { w.gatherBodies(s->origin, a.c, a.h, a.soup); if (a.soup.full && a.soup.keep) a.h = {-1, -1, -1}; }      // they have pushed some ground out of the list
}
void Vehicle::gatherWorld(const World& w) {
  const Model& M = *m; const BodyState& B = s->chassis(); const bool bodies = w.bodies.n > 0;
  const v3 half = (M.boundsHi - M.boundsLo) * 0.5f, c = B.p + rotate(B.q, (M.boundsHi + M.boundsLo) * 0.5f - s->cl[0].ref), f = wk.fwd, l = wk.left, u = wk.up;
  const v3 e{absf(f.x) * half.x + absf(l.x) * half.y + absf(u.x) * half.z, absf(f.y) * half.x + absf(l.y) * half.y + absf(u.y) * half.z, absf(f.z) * half.x + absf(l.z) * half.y + absf(u.z) * half.z};
  // Within a step, a blow from behind can throw a light part as fast as the fastest part of the car moves now. Surfaces within
  // that reach are watched too.
  float top = 0; if (wk.impact) { for (int k = 0; k < nAwake; ++k) top = maxf(top, len2(node[awake[k]].b.v)); for (const ClusterState& q : s->cl) if (q.alive) top = maxf(top, len2(q.b.v)); }
  wk.fling = std::sqrt(top) * wk.dt;
  // Contacts are looked for this far ahead of the car, see touchWorld().
  const float ahead = maxf((len(B.v) + len(B.w) * len(half)) * kWakeSteps * wk.dt, wk.fling) + 0.01f;
  v3 lo = c - e, hi = c + e; const v3 far{1, 1, 1}, r{0.1f, 0.1f, 0.1f}, more{ahead, ahead, ahead};
  for (int k = 0; k < nAwake; ++k) { const v3 p = node[awake[k]].b.p; lo = vmin(lo, vmax(p - r, c - e - far)); hi = vmax(hi, vmin(p + r, c + e + far)); }       // structure that is on its way out
  // Usually one box for the whole car will do. Where the ground is made of so many triangles that they do not fit, each wheel
  // looks for its own and the body only asks what reaches up to it; and if that is still too much, each point looks for itself.
  lo -= more; hi += more; const v3 g = (skinHi - skinLo) * 0.5f + r + more, mid = B.p + rotate(B.q, (skinHi + skinLo) * 0.5f - s->cl[0].ref);
  const v3 b{absf(f.x) * g.x + absf(l.x) * g.y + absf(u.x) * g.z, absf(f.y) * g.x + absf(l.y) * g.y + absf(u.y) * g.z, absf(f.z) * g.x + absf(l.z) * g.y + absf(u.z) * g.z};
  // A car that has been folded or crushed reaches elsewhere than one from the factory.
  lo = vmin(lo, mid - b); hi = vmax(hi, mid + b);
  for (int i = 0; i < M.wheels.n; ++i) if (partOf(i) < 0) { const float R = M.tires[M.wheels[i].tire].R0; const BodyState& k = carrier[M.wheels[i].carrier]; const v3 p = k.p + rotate(k.q, M.wheels[i].r), a = v3{R, R, R} + more; lo = vmin(lo, p - a); hi = vmax(hi, p + a); }
  if (!around.dense || bodies || !knows(around, mid, b)) {
    if (around.dense) { around.dense = false; around.h = {-1, -1, -1}; }
    look(w, around, (lo + hi) * 0.5f, (hi - lo) * 0.5f, B.v, bodies);
    if (around.soup.full) { around.dense = true; around.h = {-1, -1, -1}; look(w, around, mid, b, B.v, bodies); if (around.soup.full) around.soup.n = 0; }
  }
  for (int k = 1; k < kMaxClusters; ++k) if (s->cl[k].alive) look(w, stray[k - 1], s->cl[k].b.p, {strayR[k], strayR[k], strayR[k]}, s->cl[k].b.v, bodies);
  for (int i = 0; i < M.wheels.n; ++i) if (partOf(i) >= 0) { const float R = M.tires[M.wheels[i].tire].R0 + 0.2f; const BodyState& c = carrier[M.wheels[i].carrier]; look(w, stray[partOf(i)], c.p + rotate(c.q, M.wheels[i].r), {R, R, R}, c.v, bodies); }
}

// Tires and driveline are solved together: the tires predict how their torque changes with wheel speed, the driveline finds
// the new speeds of everything that turns, and the tires give the forces that belong to those speeds.
void Vehicle::beginTires(const World& w) {
  VehicleState& S = *s; const Model& M = *m; const int nw = M.wheels.n; const float dt = wk.dt; const DriverOut& dr = wk.cmd; WheelLoad* wl = wk.wl;
  // The driveline is solved before the car, for the speeds at the end of the step. So the tires see the car at the speed it
  // will have then if it goes on speeding up as in the last step, and the car gets a correction for the difference. With the
  // speed at the start instead, a car under steady power loses part of the force that its wheels push with (first order in dt).
  const float surge = wk.impact ? 0.0f : clampf(dot(S.accel, wk.fwd), -15.0f, 15.0f) * dt;
  for (int i = 0; i < nw; ++i) {
    const WheelDef& W = M.wheels[i]; const Pose& C = wk.P[W.carrier]; const TireDef& td = M.tires[W.tire]; v3 ax = W.axis, turning{0, 0, 0};
    if (W.steerRatio != 0) {
      // Steering without a rack: the wheel turns about its pin to where Ackermann geometry wants it, less what the arms and rods
      // give, and at a pace that the tread feels. It stays put where the ground resists more than the steering can push.
      const float t = ftan(dr.steer * M.driver.steerLock * W.steerRatio), y = W.r.y + M.carriers[W.carrier].x.y, den = 1 - t * y / M.wheelbase, hard = clampf(S.twist[i], -W.steerMost, W.steerMost);
      float by = 0.5f * (fatan(t / (absf(den) < 0.2f ? 0.2f : den)) + hard / kPinStiff - S.knuckle[i]); if (absf(S.twist[i]) > W.steerMost && by * S.twist[i] < 0) by = 0;
      by = clampf(by, -kPinPace * dt, kPinPace * dt); ax = rotate(fromAxisAngle(W.pin, S.knuckle[i] + by * wk.ahead / dt), ax); S.knuckle[i] += by; turning = C.R * W.pin * (by / dt);
    }
    wk.turning[i] = turning;
    S.steered[i] = ax; wk.axis[i] = C.R * ax;
    TireInput& t = wk.ti[i]; const v3 r = C.R * W.r; t.dt = dt; t.J = W.J; t.axis = wk.axis[i]; t.down = carrierLoose(W.carrier) ? wk.below : -wk.up; t.hub = C.p + r; t.vel = C.v + cross(C.w, r); t.angvel = across(C.w + turning, t.axis);
    t.lead = carrierLoose(W.carrier) ? v3{0, 0, 0} : wk.fwd * surge; t.vel += t.lead;
    if (M.pt.belts) {
      if (M.power.cutOff(S.pt, i & 1)) tire[i].flags |= kBare;
      const int next = nextOnBelt(i); if (!carrierLoose(W.carrier)) t.pitch = t.axis * dot(wk.CP[0].w, t.axis);
      if (next >= 0) { const WheelDef& N = M.wheels[next]; const Pose& P = wk.P[N.carrier]; wk.nextHub[i] = P.R * N.r; if (!carrierLoose(W.carrier) && !carrierLoose(N.carrier)) { t.ramp = (P.p + wk.nextHub[i] - t.hub) * kRamp; t.rampVel = (P.v + cross(P.w, wk.nextHub[i]) - C.v - cross(C.w, r)) * kRamp; } }
    }
    tireContact(td, tire[i], t, w, soupOf(i), S.origin, tw[i]);
    tirePredict(td, tire[i], t, S.pt.w[i], tw[i]);
    wl[i].T0 = tw[i].spinTorque; wl[i].dT = tw[i].dTdw; wl[i].roll = tw[i].rollRes; wl[i].J = W.J;
    wl[i].brake = kHubDrag * W.brakeMax + (carrierLoose(W.carrier) ? 0.0f : dr.brake[i] * W.brakeMax + dr.handbrake * W.handbrakeMax);   // a corner that is torn out has lost its hose too
    wk.w0[i] = S.pt.w[i];
  }

  PowerCommand pc; pc.throttle = dr.throttle; pc.clutchPedal = dr.clutchPedal; pc.gear = dr.gear; pc.ignition = controls.ignition != 0; pc.starter = dr.starter; pc.activeDiff = dr.activeDiff; pc.release = dr.release; pc.turn = dr.turn;
  // Housings: the engine on its mounts, each differential on the structure it is bolted to or on its solid axle, brakes on the carriers.
  // A solid axle winds up under its own torque, far quicker than one step can follow. The shaft goes by the turning of the chassis then.
  Housings& H = wk.house; H = Housings{}; double loss = 0; wk.power = 0; int seat[1 + 8]; m3 frame[1 + 8]; const int seats = 1 + M.pt.axles;
  for (int i = 0; i < seats; ++i) {
    Attach a; a.node = i ? M.diffNode[i - 1] : M.engineNode; if (i && a.node < 0) a.body = M.wheels[M.pt.axle[i - 1].left].carrier;
    const bool axle = a.body >= 0 && !carrierLoose(a.body); quat q; v3 own; spinAt(a, q, own); const v3 spin = axle ? wk.CP[0].w : own; frame[i] = tomat(q); H.rate[i] = tmul(frame[i], spin); seat[i] = a.body >= 0 ? a.body : a.node >= 0 ? nodeBlk[a.node] : clBlk[0]; wk.react[i] = {{0, 0, 0}, spin - own, seat[i], frame[i], axle};
    const bool alone = a.body < 0 && a.node >= 0 && node[a.node].cluster < 0; const float J = alone ? M.frame.nodes[a.node].J : 0; H.give[i] = inverse(alone ? v3{J, J, J} : a.body >= 0 && !axle ? M.carriers[a.body].inertia : diagonal(S.cl[a.node >= 0 ? node[a.node].cluster : 0].I)); H.on[i] = 0; while (seat[H.on[i]] != seat[i]) ++H.on[i];
    if (flexBlk >= 0 && a.node >= 0 && node[a.node].cluster == 0) {
      const FlexDef& X = M.flex; H.bends = true;
      for (int k = 0; k < kModes; ++k) { const float soft = std::sqrt(1 / (1 + 0.5f * dt * (X.c[k] + 0.5f * dt * X.k[k]))); for (int j = 0; j < 3; ++j) H.bend[i][j][k] = X.node[a.node].t[j][k] * soft; }
    }
  }
  for (int i = 0; i < nw; ++i) H.hub[i] = dot(wk.P[M.wheels[i].carrier].w, wk.axis[i]);
  M.power.step(S.pt, pc, wl, dt, maxf(dot(wk.fwd, wk.CP[0].v - w.wind - s->stream), 0.0f), w.ambientC, H, wk.power, &loss);
  S.led.engine += (double)wk.power * dt; S.led.brake += loss;
  for (int i = 0; i < seats; ++i) {
    const v3 T = frame[i] * H.torque[i]; const int nd = i ? M.diffNode[i - 1] : M.engineNode; addWrench(seat[i], {0, 0, 0}, T); wk.react[i].T = T;
    if (flexBlk >= 0 && nd >= 0 && node[nd].cluster == 0) { const Vec6 e = M.flex.node[nd].load({0, 0, 0}, tmul(wk.CP[0].R, T)); addWrench(flexBlk, e.lin(), e.ang()); }
  }

  for (int i = 0; i < nw; ++i) {
    const WheelDef& W = M.wheels[i]; const Pose& C = wk.P[W.carrier]; TireWork& t = tw[i];
    tireFinish(M.tires[W.tire], tire[i], wk.ti[i], S.pt.w[i], t);
    // The ground's moment about the axle that does not turn the wheel goes to what holds the axle. When nothing does, it would only make
    // the stub of the axle spin, faster and faster.
    if (carrierLoose(W.carrier)) t.moment = across(t.moment, wk.axis[i]);
    const v3 r = C.R * W.r, spin = wk.axis[i] * (W.J * 0.5f * (wk.w0[i] + S.pt.w[i])), dir[3] = {t.n, t.fwd, t.lat}; const float vis[3] = {t.visN, t.visX * wk.along, t.visY};     // spin momentum: gyroscopic torque
    if (t.contact) { v3 f{0, 0, 0}; for (int k = 1; k < 3; ++k) f += dir[k] * ((k == 1 ? t.visX : t.visY) * dot(dir[k], wk.ti[i].lead)); t.force += f; t.moment += across(cross(t.arm, f), wk.axis[i]); if (t.spread) t.lever += dot(wk.axis[i], cross(t.shift, f)); }
    const int next = t.share > 0 ? M.wheels[nextOnBelt(i)].carrier : W.carrier; const v3 own = t.force * (1 - t.share);
    addWrench(W.carrier, own, t.moment + cross(r, own) + wk.axis[i] * H.brake[i] - cross(C.w, spin));
    if (t.contact && t.spread) { const v3 other = t.force * t.share; addWrench(next, other, cross(wk.nextHub[i], other)); addWrench(clBlk[0], {0, 0, 0}, wk.axis[i] * t.lever); }
    if (H.hold[i] > 0) { Row row; row.put(W.carrier, {0, 0, 0}, wk.axis[i]); addStiffness(row, row, H.grip(i)); }      // see Housings
    if (!t.contact) continue;
    for (int k = 0; k < 3; ++k) { Row row; if (t.spread) row.belt(W.carrier, r, next, wk.nextHub[i], clBlk[0], t, dir[k], wk.axis[i]); else row.patch(W.carrier, r, t.p, dir[k], wk.axis[i]); addStiffness(row, row, vis[k]); }
    if (t.visRock > 0) { Row row; row.put(W.carrier, {0, 0, 0}, t.fwd); addStiffness(row, row, t.visRock); }
  }
}

void Vehicle::beginAero(const World& w) {
  const Model& M = *m; const Pose& C = wk.CP[0]; const v3 ref = s->cl[0].ref; s->stream += (s->streamAim - s->stream) * minf(1.0f, 10 * wk.dt); const v3 va = tmul(C.R, w.wind + s->stream - C.v); const float q = 0.5f * w.airDensity * len(va), qx = 0.5f * w.airDensity * va.x * va.x;
  const AirLoad& A = s->air; const v3 F = C.R * v3{q * A.drag * va.x, q * A.side * va.y, 0}, front = wk.up * (qx * A.front), rear = wk.up * (qx * A.rear);
  addWrench(clBlk[0], F, cross(C.R * (M.aero.cop - ref), F));
  addWrench(clBlk[0], front, cross(C.R * (v3{M.aero.xF, 0, 0.3f} - ref), front));
  addWrench(clBlk[0], rear, cross(C.R * (v3{M.aero.xR, 0, 0.5f} - ref), rear));
  s->led.aero -= (double)dot(F + front + rear, C.v) * wk.dt;
  // Parts that fly off are light for their size, and the air stops them soon: drag on the mean area a tumbling body shows,
  // which is a quarter of its surface (Cauchy), with the coefficient of a plate, 1.1.
  const auto brake = [&](int block, float area, float mass, v3 vel) {
    const v3 u = w.wind - vel; const float by = minf(0.5f * w.airDensity * 1.1f * area * len(u), 0.25f * mass / wk.dt); addWrench(block, u * by, {0, 0, 0}); s->led.aero -= (double)dot(u * by, vel) * wk.dt;
  };
  if (strayPt.n) for (int c = 1; c < kMaxClusters; ++c) if (s->cl[c].alive) brake(clBlk[c], strayArea[c], s->cl[c].mass, wk.CP[c].v);
  for (int k = 0; k < nAwake; ++k) if (const Lump& l = lump[nodeBlk[awake[k]]]; l.area > 0) brake(nodeBlk[awake[k]], l.area, l.mass, node[awake[k]].b.v);
}

// The powertrain counts its work against housings that turn as it assumed. How they did turn is known now.
void Vehicle::bookDrive() {
  Housings& H = wk.house; v3 turned[1 + 8]; float hub[kMaxWheels];
  for (int i = 0; i < 1 + m->pt.axles; ++i) {
    const StepWork::Reaction& r = wk.react[i]; const int nd = i ? m->diffNode[i - 1] : m->engineNode; v3 more = sys.x[r.blk].ang() - r.ahead;
    if (flexBlk >= 0 && nd >= 0 && node[nd].cluster == 0) more += wk.CP[0].R * m->flex.node[nd].turn(sys.x[flexBlk]);      // the frame twists under it
    s->led.brake -= (double)dot(r.T, more) * wk.dt; turned[i] = tmul(r.R, r.axle ? sys.x[clBlk[0]].ang() : more);
  }
  H.followed = wk.impact;
  for (int i = 0; i < m->wheels.n; ++i) {
    hub[i] = dot(sys.x[m->wheels[i].carrier].ang(), wk.axis[i]); H.eased[i] = -H.grip(i) * hub[i];
    if (wk.impact) { const int k = m->power.rotor(s->pt, i); WheelLoad& l = wk.wl[i]; l.T0 -= l.dT * (H.hold[k] > 0 ? brakeEase[k].faster : s->pt.w[k] - wk.w0[k]); l.dT = 0; }      // the mean torque of the tire
    if (wk.impact && H.hold[i] > 0) { const BrakeEase& e = brakeEase[i]; H.eased[i] = -e.sum / wk.dt; H.spin[i] = e.spin; H.end[i] = e.twist; H.slips[i] = e.slips; s->led.brake += (double)e.work - (double)(e.sum * (H.hub[i] + hub[i])); }
  }
  s->led.brake -= m->power.follow(s->pt, H, wk.w0, turned, hub, wk.dt);
  s->led.engine += (double)dot(wk.balance, wk.CP[0].w + sys.x[clBlk[0]].ang()) * wk.dt;      // what the rider does to stay upright
}

// ---- second half ---------------------------------------------------------------------------------------------

void Vehicle::finish(const World& w) {
  VehicleState& S = *s; const Model& M = *m; const float dt = wk.dt; BodyState& B0 = S.chassis(); const v3 before = wk.v0; bookDrive();
  if (!wk.impact) { finishSuspension(); finishContacts(w); shiftSkinMarks(); }
  keepBars();
  // Angular momentum is carried along exactly. For a wheel carrier (c >= 0) it includes the spin of its wheels: the solver has
  // seen their gyroscopic torque at the predicted spin, which is replaced here by the real change. A part that tumbles (more than
  // a hundredth of a radian per step) turns freely between two half kicks, in steps of at most a tenth of a radian. A carrier on its
  // suspension does not: that holds it against the pull of its spinning wheel, which alone would swing it round many times faster.
  auto advance = [&](BodyState& b, const Vec6& y, const m3& Imid, const m3& I, int c) {
    const m3 R0 = tomat(b.q), J = inverse(I); v3 spin{0, 0, 0}, kick = Imid * (y.ang() * 2.0f), w = b.w + y.ang(); const bool slow = len2(w) * dt * dt < sq(0.01f), held = c >= 0 && !carrierLoose(c);
    for (int i = 0; c >= 0 && (slow || !held) && i < M.wheels.n; ++i) if (M.wheels[i].carrier == c) {
      const float H = M.wheels[i].J * 0.5f * (wk.w0[i] + S.pt.w[i]); spin += S.steered[i] * H; kick += cross(wk.P[c].w, wk.axis[i]) * (H * dt);
    }
    const v3 L = R0 * (I * tmul(R0, b.w) + spin); b.p += (b.v + y.lin()) * dt; b.v += y.lin() * 2.0f;
    const auto rate = [&](const quat& q, v3 all) { return rotate(q, J * (unrotate(q, all) - spin)); };
    if (slow || held) b.q = integrate(b.q, w * dt);
    else {
      const v3 half = L + kick * 0.5f; const int n = mini(1 + (int)(len(rate(b.q, half)) * dt / 0.1f), 64);
      for (int i = 0; i < n; ++i) turnFree(b.q, half, spin, J, dt / n);
    }
    b.w = rate(b.q, L + kick);
  };
  if (!wk.impact) {
    for (int c = 0; c < kMaxClusters; ++c) if (S.cl[c].alive) advance(S.cl[c].b, sys.x[clBlk[c]], wk.IC[c], S.cl[c].I, -1);
    finishFlex(); nodesAdvance(dt); if (nLive) beamFinish(dt);
    for (int i = 0; i < M.carriers.n; ++i) { const CarrierDef& c = M.carriers[i]; advance(carrier[i], sys.x[i], wk.IK[i], mdiag(c.inertia.x, c.inertia.y, c.inertia.z), i); }
  }
  strainFlex(); finishTires(w); if (S.loose) calmLoose(w); scrape(); rubJoints(); tearSuspension(); levelAir(); damage(dt);

  Telemetry& T = S.tel; S.accel = (B0.v - before) * (1 / dt);
  const v3 g = tmul(wk.CP[0].R, S.accel - w.gravity); const float lp = minf(dt * 60, 1.0f);
  T.ax += (g.x - T.ax) * lp; T.ay += (g.y - T.ay) * lp; T.az += (g.z - T.az) * lp; T.power = wk.power;
  float rack = 0; for (int a = 0; a < M.steerAxles; ++a) rack += S.rackForce[a];
  T.steerTorque = rack * M.steer[0].lockTravel / (M.driver.steerLock * M.driver.steerRatio);
  for (int i = 0; i < M.wheels.n; ++i) if (const WheelDef& W = M.wheels[i]; W.steerRatio != 0) T.steerTorque -= clampf(S.twist[i], -W.steerMost, W.steerMost) * W.steerRatio / M.driver.steerRatio;
  S.time += dt; watchRest();

  // Keep the float coordinates small: move the origin in whole metres.
  if (len2(B0.p) > 32 * 32) {
    const v3 d{std::floor(B0.p.x), std::floor(B0.p.y), std::floor(B0.p.z)};
    S.origin += d; for (ClusterState& c : S.cl) c.b.p -= d;
    for (int i = 0; i < M.carriers.n; ++i) carrier[i].p -= d;
    for (int k = 0; k < nAwake; ++k) node[awake[k]].b.p -= d;
    for (int i = 0; i < M.wheels.n; ++i) T.patch[i] -= d;
    T.contactPoint -= d; S.boxLo -= d; S.boxHi -= d; liveLo -= d; liveHi -= d; lost();
  }
}

void Vehicle::finishTires(const World& w) {
  VehicleState& S = *s; const Model& M = *m; Telemetry& T = S.tel; const float dt = wk.dt;
  for (int i = 0; i < M.wheels.n; ++i) {
    const WheelDef& W = M.wheels[i]; const Pose& C = wk.P[W.carrier]; TireWork& t = tw[i]; const TireInput& in = wk.ti[i]; const Vec6& y = sys.x[W.carrier];
    const v3 rh = C.R * W.r; const PatchMotion by = patchMotion(i, rh, sys.x.d); const v3 dv = by.patch; const float held = tire[i].E;
    tireCommit(M.tires[W.tire], tire[i], in, w, dv + t.fwd * ((wk.along - 1) * dot(dv, t.fwd)) - in.lead, t);
    if (t.soft) nSoil += tireMark(M.tires[W.tire], tire[i], in, w, S.origin, t, soil.d + nSoil, soil.n - nSoil);
    // Work done by the ground on the wheel this step, minus what the casing and tread stored.
    double work = 0.5 * (wk.w0[i] + S.pt.w[i]) * (wk.wl[i].T0 - wk.wl[i].dT * (S.pt.w[i] - wk.w0[i]));
    if (t.contact) {
      const v3 wm = C.w + y.ang(); v3 hub = C.v + cross(C.w, rh); if (t.share > 0) { const Pose& P = wk.P[M.wheels[nextOnBelt(i)].carrier]; hub = hub * (1 - t.share) + (P.v + cross(P.w, wk.nextHub[i])) * t.share; }
      hub += by.hub; const float pitch = t.spread ? dot(wk.CP[0].w, wk.axis[i]) + by.pitch : 0.0f; const v3 vc = hub + cross(across(wm, wk.axis[i]), t.arm) + cross(wk.axis[i], t.shift) * pitch;
      work += wk.impact ? wheelWork[i] / dt : dot(t.force, hub) + dot(t.moment, wm) + t.lever * pitch - t.visN * dot(dv, t.n) * dot(vc, t.n) - t.visX * wk.along * dot(dv, t.fwd) * dot(vc, t.fwd) - t.visY * dot(dv, t.lat) * dot(vc, t.lat);
      if (t.visRock > 0 && !wk.impact) work -= t.visRock * dot(y.ang(), t.fwd) * dot(wm, t.fwd);
      S.Re[i] = t.R_e;
    }
    v3 felt = t.force;                                                         // mean force that the car has felt
    if (!t.contact) felt = {0, 0, 0}; else if (wk.impact) felt += wheelPush[i] * (1 / dt); else felt -= t.n * (t.visN * dot(dv, t.n)) + t.fwd * (t.visX * wk.along * dot(dv, t.fwd)) + t.lat * (t.visY * dot(dv, t.lat));
    if (W.steerRatio != 0) {                                                   // the ground against the steering
      const v3 twist = t.contact ? t.moment + across(cross(t.p, felt - t.force), wk.axis[i]) : v3{0, 0, 0}; const double against = dot(twist, wk.turning[i]); work += against; S.led.steer -= against * dt; S.twist[i] = dot(twist, C.R * W.pin);
    }
    if (t.contact) for (int k = 0; k < 3; ++k) if (t.rib[k].on && t.rib[k].body >= 0) {   // push back on moving bodies
      const RibContact& c = t.rib[k]; const Body& B = w.bodies[c.body];
      const v3 f = felt * (-dt * c.load / maxf(t.Fz, 1e-3f)), arm = in.hub + c.p - tof(B.pos - S.origin); pushBody(c.body, f, cross(arm, f)); const double given = dot(f, B.vel + cross(B.ang, arm)); S.led.host += given; S.led.tireSlip -= given;
    }
    S.led.tireSlip -= work * dt + (tire[i].E - held) - t.raised; S.led.projection -= t.raised;
    S.spin[i] += 0.5f * (wk.w0[i] + S.pt.w[i]) * dt; if (absf(S.spin[i]) > kPi) S.spin[i] -= signf(S.spin[i]) * 2 * kPi;

    T.Fz[i] = t.contact ? t.Fz : 0; T.Fx[i] = t.contact ? t.Fx : 0; T.Fy[i] = t.contact ? t.Fy : 0; T.Mz[i] = t.contact ? t.Mz : 0;
    T.slipX[i] = t.contact ? t.slip[0] : 0; T.slipY[i] = t.contact ? t.slip[1] : 0; T.slidePower[i] = t.contact ? t.slideW : 0;
    const float vx = t.contact ? dot(in.vel, t.fwd) : 0, vy = t.contact ? dot(in.vel, t.lat) : 0;
    T.slipAngle[i] = absf(vx) > 0.5f ? fatan2(vy, absf(vx)) : 0; T.slipRatio[i] = t.contact ? -t.slip[0] / maxf(absf(vx), 0.5f) : 0;
    T.onGround[i] = t.contact; T.surface[i] = t.contact ? (uint8_t)t.rib[t.rib[1].on ? 1 : (t.rib[0].on ? 0 : 2)].surface : 0;
    T.patch[i] = in.hub + (t.contact ? t.p : in.down * M.tires[W.tire].R0); T.patchN[i] = t.contact ? t.n : wk.up;
    T.compression[i] = dot(carrier[W.carrier].p + rotate(carrier[W.carrier].q, W.r) - S.chassis().p, wk.up) - (M.carriers[W.carrier].x.z + W.r.z - S.cl[0].ref.z);
  }
}

}  // namespace sh
