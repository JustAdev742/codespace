// Cars at rest sleep. Parked cars and settled wrecks then cost next to nothing: only what the engine turns, heats and leaks goes on.
// Sim::rouse() decides who sleeps through a step.
#include "vehicle.h"

namespace sh {

namespace { constexpr float kStillV = 0.003f, kStillW = 0.01f, kDrowsy = 1.0f, kLoose = 0.07f; }      // [m/s], [rad/s]; that slow for this long [s]. Parts that lie about may creep 14 times as fast; at 0.05 m/s Box2D 3 lets a body sleep too

// How long has nothing moved? Called at the end of every step.
void Vehicle::watchRest() {
  VehicleState& S = *s; float v = 0, w = 0; const auto see = [&](const BodyState& b, float part) { v = maxf(v, sq(part) * len2(b.v)); w = maxf(w, sq(part) * len2(b.w)); };
  for (const ClusterState& c : S.cl) if (c.alive) see(c.b, &c == S.cl ? 1.0f : kLoose);
  for (int i = 0; i < m->carriers.n; ++i) see(carrier[i], 1);
  for (int k = 0; k < nAwake; ++k) see(node[awake[k]].b, S.cl[0].alive ? kLoose : 1.0f);
  if (S.flexing) v = maxf(v, 0.04f * (len2(S.fv.lin()) + len2(S.fv.ang())));                                       // a node moves by about a tenth per unit of a mode; it counts double, since a vibration goes on
  bool still = v < sq(kStillV) && w < sq(kStillW) && nPush == 0 && len2(pushF) + len2(pushT) == 0;       // a host body that is pushed on needs the push in every step
  for (int i = 0; i < m->wheels.n; ++i) S.ground[i] = wk.wl[i];
  for (int i = 0; i < m->wheels.n; ++i) still &= absf(S.pt.w[i]) < 4 * kStillW && !(tire[i].leak > 0 && tire[i].air > 0.01f);
  S.quiet = still ? S.quiet + wk.dt : 0;
}

bool Vehicle::mayRest() {
  VehicleState& S = *s; const Controls &a = controls, &b = S.held;
  if (a.steer != b.steer || a.throttle != b.throttle || a.brake != b.brake || a.handbrake != b.handbrake || a.clutch != b.clutch || a.gear != b.gear || a.ignition != b.ignition) { S.held = a; S.quiet = 0; }
  if (len2(pushF) + len2(pushT) > 0) S.quiet = 0;
  return !sleepless && S.quiet >= kDrowsy && a.throttle == 0;
}

void Vehicle::fallAsleep() {
  VehicleState& S = *s; const double was = kinetic(); const v3 none{0, 0, 0}; auto stop = [&](BodyState& b) { b.v = b.w = none; };
  for (ClusterState& c : S.cl) if (c.alive) stop(c.b);
  for (int i = 0; i < m->carriers.n; ++i) stop(carrier[i]);
  for (int i = 0; i < m->frame.nodes.n; ++i) if (node[i].cluster < 0) { stop(node[i].b); node[i].u = node[i].o = none; }
  for (int i = 0; i < m->wheels.n; ++i) S.pt.w[i] = 0;
  S.fv.zero(); S.accel = none; S.led.projection += was - kinetic();
}

// One step of a sleeping car. The tires go on holding the wheels as they did when it fell asleep.
void Vehicle::doze(const World& w, float dt) {
  VehicleState& S = *s; const Model& M = *m; wk.dt = dt; wk.impact = false; ++S.tick; S.time += dt;
  Pose& C = wk.CP[0]; const BodyState& B = S.chassis(); C.p = B.p; C.q = B.q; C.R = tomat(B.q); C.v = C.w = {0, 0, 0}; drive(w);
  const DriverOut& d = wk.cmd; PowerCommand pc; pc.throttle = d.throttle; pc.clutchPedal = d.clutchPedal; pc.gear = d.gear; pc.ignition = controls.ignition != 0; pc.starter = d.starter; pc.activeDiff = d.activeDiff; pc.release = d.release;
  Housings H{}; double loss = 0; M.power.step(S.pt, pc, S.ground, dt, 0, w.ambientC, H, wk.power, &loss);
  S.led.engine += (double)wk.power * dt; S.led.brake += loss; S.tel.power = wk.power;
  for (int i = 0; i < M.wheels.n; ++i) { S.pt.w[i] = 0; tireRest(M.tires[M.wheels[i].tire], tire[i], w, dt, S.tel.onGround[i]); }
  damage(dt);
}

float Vehicle::fastest() const {
  float v = 0; const BodyState& B = s->chassis(); auto see = [&](const BodyState& b) { v = maxf(v, len2(b.v)); };
  for (const ClusterState& c : s->cl) if (c.alive) see(c.b);
  for (int i = 0; i < m->carriers.n; ++i) see(carrier[i]);
  for (int k = 0; k < nAwake; ++k) see(node[awake[k]].b);
  return std::sqrt(v) + 2.5f * len(B.w);
}

}  // namespace sh
