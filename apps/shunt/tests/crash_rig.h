// Crash tests: a car against a rigid wall, and two cars against each other.
#pragma once
#include "car_rig.h"
#include "../core/src/sim.h"
#include <cmath>
#include <vector>

// Everything the energy books of a car hold: what it has, what it lost, and what the engine put in.
inline double booked(const Vehicle& v, const World& w) {
  const Ledger& L = v.s->led;
  return v.kinetic() + v.potential(w.gravity) + L.plastic + L.fracture + L.projection + L.contactDamping + L.contactFriction + L.contactSpring + L.damper + L.bushing + L.tireSlip + L.aero + L.brake + L.material + L.host - L.engine - L.steer;
}

// SAE J211-1 appendix C, channel class 60: a two-pole Butterworth filter run forwards and backwards.
inline std::vector<double> cfc60(std::vector<double> x, double dt) {
  const double wa = std::tan(2 * 3.14159265358979 * 60 * 2.0775 * dt / 2), r = std::sqrt(2.0), n = 1 + r * wa + wa * wa, a0 = wa * wa / n, b1 = -2 * (wa * wa - 1) / n, b2 = (-1 + r * wa - wa * wa) / n;
  for (int pass = 0; pass < 2; ++pass) {
    double x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (double& q : x) { const double y = a0 * q + 2 * a0 * x1 + a0 * x2 + b1 * y1 + b2 * y2; x2 = x1; x1 = q; y2 = y1; y1 = y; q = y; }
    for (size_t i = 0, j = x.size() - 1; i < j; ++i, --j) std::swap(x[i], x[j]);
  }
  return x;
}

struct Barrier {
  float crush = 0, crushTime = 0, nearly = 0, stopped = 0, peak = 0, peakTime = 0, rebound = 0; double error = 0, lost = 0;       // m, s, g, s, share of the speed; energy books against what was there [share], [J]
  // `stopped` is when 2 % of the speed are left, which is where laboratories read the time of zero velocity.
  // Rolls `car` straight into a rigid wall. Decelerations are those of the passenger cell. `nearly` is when it has crushed by 98 % of
  // the most: the cell creeps over that flat crest, so that the time of the crest itself is a matter of millimetres.
  Barrier() = default;
  Barrier(CarRig& r, float kmh, float seconds = 0.25f) {
    float nose = 0; for (const SkinPoint& p : r.m.frame.skin) nose = maxf(nose, p.x.x); const float X = nose + 0.4f;
    const float q[12] = {X, -20, -1, X, 20, -1, X, 20, 6, X, -20, 6}; const int32_t t[6] = {0, 2, 1, 0, 3, 2}; r.w.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, kConcrete);
    r.reset(kmh / 3.6f); r.car.controls.gear = 0; r.car.controls.ignition = 0;
    const double E0 = booked(r.car, r.w); std::vector<double> a; std::vector<float> way; const float dt = r.dt; float v = r.car.s->chassis().v.x, slowest = v; double hit = -1;
    const double K0 = r.car.kinetic();
    for (int i = 0; i < (int)((seconds + 0.03f) / dt); ++i) {
      r.step(); const float now = r.car.s->chassis().v.x; a.push_back((v - now) / dt / kGravity); v = now; slowest = minf(slowest, v); if (!stopped && hit >= 0 && v < 0.02f * kmh / 3.6f) stopped = (float)(i * dt - hit); const float in = (float)r.pos().x + nose - X; if (in > 0 && hit < 0) hit = i * dt;
      way.push_back(in); if (in > crush) { crush = in; crushTime = (float)(i * dt - hit); }
    }
    for (size_t i = 0; i < way.size(); ++i) if (way[i] > 0.98f * crush) { nearly = (float)(i * dt - hit); break; }
    a = cfc60(a, dt); for (size_t i = 0; i < a.size(); ++i) if (a[i] > peak) { peak = (float)a[i]; peakTime = (float)(i * dt - hit); }
    rebound = -slowest / (kmh / 3.6f); error = (booked(r.car, r.w) - E0) / K0; lost = K0 - r.car.kinetic();
  }
};

struct Pair {
  CarRig a, b; Allocator al = heapAlloc(); Sim S; Vehicle *A, *B; double E0 = 0, K0 = 0;
  // Two cars on a wide plane; `space` takes away ground, gravity and air, so that nothing but the collision acts.
  Pair(const char* na, const char* nb, float hz = 400, bool space = false) : a(na, hz), b(nb, hz), S(al, hz) {
    addPlane(S.world, 6000, kAsphalt, 0); if (space) { S.world.meshes[0]->origin.z = -1000; S.world.gravity = {0, 0, 0}; S.world.airDensity = 0; }
    const int i = S.add(&a.m, {0, 0, 0}, {}), j = S.add(&b.m, {50, 0, 0}, {}); A = S.get(i); B = S.get(j); for (Vehicle* v : {A, B}) { v->controls.gear = 0; v->controls.ignition = 0; v->controls.device = kWheel; }
  }
  void start(d3 pa, quat qa, v3 va, d3 pb, quat qb, v3 vb) { S.place(A->slot, pa, qa, va); S.place(B->slot, pb, qb, vb); E0 = booked(*A, S.world) + booked(*B, S.world); K0 = A->kinetic() + B->kinetic(); }
  void headOn(float kmhA, float kmhB, float offset) { start({-2.5, 0, 0}, {}, {kmhA / 3.6f, 0, 0}, {3.2, offset, 0}, fromAxisAngle({0, 0, 1}, kPi), {-kmhB / 3.6f, 0, 0}); }
  void side(float kmhA, float kmhB) { start({-3.2, 0, 0}, {}, {kmhA / 3.6f, 0, 0}, {0, 1.4, 0}, fromAxisAngle({0, 0, 1}, kPi / 2), {0, kmhB / 3.6f, 0}); }
  void rear(float kmhA, float kmhB) { start({-7, 0.2, 0}, {}, {kmhA / 3.6f, 0, 0}, {0, 0, 0}, {}, {kmhB / 3.6f, 0, 0}); }
  void run(float t) { for (int i = 0; i < (int)(t / S.dt + 0.5); ++i) S.stepOnce(); }
  double error() const { return (booked(*A, S.world) + booked(*B, S.world) - E0) / maxf((float)K0, 1.0f); }
  static void momentum(const Vehicle& v, double* p) {
    const Structure& F = v.m->frame; auto add = [&](float m, v3 u) { p[0] += (double)m * u.x; p[1] += (double)m * u.y; p[2] += (double)m * u.z; };
    for (int i = 0; i < F.nodes.n; ++i) add(F.nodes[i].m, v.nodeWorld(i).v); for (int i = 0; i < v.m->carriers.n; ++i) add(v.m->carriers[i].mass, v.carrier[i].v);
  }
};
