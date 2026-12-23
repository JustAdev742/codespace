// Levels of detail: the same car with longer steps and a stiff frame while nothing is near it.
#include "crash_rig.h"
#include "test.h"
using namespace sh;

namespace {
struct Alone {
  CarRig a, b; Allocator al = heapAlloc(); Sim S; Vehicle *v, *tow = nullptr;
  explicit Alone(const char* name, const char* trailer = nullptr, float hz = 400) : a(name, hz), b(trailer ? trailer : "caravan", hz), S(al, hz) {
    addPlane(S.world, 4000, kAsphalt, 0); v = S.get(S.add(&a.m, {0, 0, 0}, {})); if (trailer) tow = S.get(S.add(&b.m, {-30, 0, 0}, {}));
  }
  void start(float speed, int level) { S.place(v->slot, {0, 0, 0}, {}, {speed, 0, 0}); if (tow) { S.hitch(v->slot, tow->slot, true); S.setDetail(tow->slot, level); } S.setDetail(v->slot, level); v->controls = Controls{}; v->controls.device = kWheel; v->controls.gear = 1; v->controls.ignition = 1; S.run(1); }
  void slalom(float t) { v->controls.throttle = 0.35f; v->controls.steer = 0.12f * fsin(1.7f * t); }
};
const char* const kLevel[3] = {"full", "standard", "traffic"};
}  // namespace

// The levels are told apart by their cost, not by how the car drives.
TEST(detail, levels_drive_alike) {
  for (auto [name, trailer] : {std::pair<const char*, const char*>{"sedan", nullptr}, {"pickup", "caravan"}}) {
    v3 at[3]; float yaw[3];
    for (int k = 0; k < 3; ++k) { Alone r(name, trailer); r.start(20, k); int own = 0; for (int i = 0; i < 1600; ++i) { r.slalom(i / 400.0f); r.S.run(1); own += r.v->stride > 0; } const PoseSample& p = r.S.slots[0].cur; at[k] = tof(p.body); yaw[k] = fatan2(rotate(p.q, {1, 0, 0}).y, rotate(p.q, {1, 0, 0}).x); if (own * kStride[k] < 1500 || own * kStride[k] > 1700) { std::printf("    %s took %d steps\n", kLevel[k], own); CHECK(false); } }
    for (int k = 1; k < 3; ++k) {
      char n[96]; const float yk = 57.3f * (yaw[k] - yaw[0]); const v3 d = at[k] - at[0]; std::snprintf(n, sizeof n, "%s, %s: off after 4 s", name, kLevel[k]); METRIC(n, len(d), 0, 0.5, "m of 85"); std::snprintf(n, sizeof n, "%s, %s: heading", name, kLevel[k]); METRIC(n, yk, -0.5, 0.5, "deg");
    }
  }
}

// What the host draws while levels change twice a second: from one step to the next the body and the wheels go where their speed takes them.
TEST(detail, switching_shows_no_jump) {
  float most[2] = {}, wheel[2] = {};
  for (int with = 0; with < 2; ++with) {
    Alone r("sedan"); r.start(20, 0); PoseSample p[3]; for (int i = 0; i < 2400; ++i) {
      if (with && i % 200 == 0) r.S.setDetail(0, (i / 200) % 3 == 0 ? 2 : (i / 200) % 3 == 1 ? 0 : 1); r.slalom(i / 400.0f); r.S.run(1); p[0] = p[1]; p[1] = p[2]; p[2] = r.S.slots[0].cur; if (i < 40) continue;
      const auto bend = [](d3 a, d3 b, d3 c) { return len(tof(a - b) + tof(c - b)) * 1000; }; most[with] = maxf(most[with], bend(p[0].body, p[1].body, p[2].body)); for (int k = 0; k < 4; ++k) wheel[with] = maxf(wheel[with], bend(p[0].wheel[k], p[1].wheel[k], p[2].wheel[k]));
    }
  }
  METRIC("body, always in full", most[0], 0, 0.5, "mm"); METRIC("body, while switching", most[1], 0, 1, "mm"); METRIC("wheels, always in full", wheel[0], 0, 0.5, "mm"); METRIC("wheels, while switching", wheel[1], 0, 1, "mm");
}

// Traffic crashes like everybody else: near a wall or another car it takes the same steps.
TEST(detail, traffic_crashes_in_full) {
  float in[2]; double lost[2];
  for (int k = 0; k < 2; ++k) {
    Alone r("sedan"); const float X = 30, q[12] = {X, -20, -1, X, 20, -1, X, 20, 6, X, -20, 6}; const int32_t t[6] = {0, 2, 1, 0, 3, 2}; r.S.world.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, kConcrete);
    r.start(15.6f, 2 * k); r.v->controls.gear = 0; r.v->controls.ignition = 0; const double E0 = booked(*r.v, r.S.world), K0 = r.v->kinetic(); in[k] = 0; for (int i = 0; i < 1200; ++i) { r.S.run(1); in[k] = maxf(in[k], (float)r.v->worldPoint({0, 0, 0}).x); } lost[k] = (booked(*r.v, r.S.world) - E0) / K0;
  }
  METRIC("difference in crush", (in[1] - in[0]) * 1000, -30, 30, "mm"); METRIC("energy unaccounted for", lost[1] * 100, -2, 2, "%");
}

// Pushes that come while a car waits for the world are not lost.
TEST(detail, pushes_reach_a_car_that_is_ahead) {
  for (int k = 0; k < 3; ++k) { Alone r("sedan"); r.S.world.gravity = {0, 0, 0}; r.start(0, k); r.S.place(0, {0, 0, 5}, {}, {0, 0, 0}); for (int i = 0; i < 400; ++i) { r.v->pushF = i % 5 == 0 ? v3{0, 5000, 0} : v3{0, 0, 0}; r.S.run(1); } r.v->pushF = {0, 0, 0}; r.S.run(8);
    char n[64]; std::snprintf(n, sizeof n, "%s: speed / (F t / m)", kLevel[k]); METRIC(n, r.v->s->chassis().v.y * r.a.m.totalMass / 1000, 0.98, 1.02, ""); }
}
