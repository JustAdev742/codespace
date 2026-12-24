// Soft ground: how deep a wheel sinks and what that costs, ruts, digging in, soil that builds up in front, and the bookkeeping around it.
#include "test.h"
#include "car_rig.h"
#include "../core/src/sim.h"
#include <thread>
using namespace sh;

namespace {
// One wheel under a given load that may move up and down, on soft ground. It rolls freely, or is turned at a given speed, or is held.
struct SoilRig : TireRig {
  float load, vz = 0, J = 1.2f; int turn = 0; SoilMark mark[1024]; uint64_t n = 0; double pull = 0, side = 0, up = 0, sunk = 0; int count = 0;      // sums of the forces on the hub [N] and of its depth [m]
  explicit SoilRig(int surf, float load) : TireRig(surf), load(load) { w.soil.reserve(4096); z = d.R0; for (float& x : s.deep) x = 0; }
  void go(int k, bool measure = false) {
    while (k--) {
      soup.n = 0; w.gather({0, 0, 0}, {x, y, z}, {0.8f, 0.8f, 0.8f}, soup); TireInput in = input(); in.vel.z = vz; in.J = J;
      tireContact(d, s, in, w, soup, {0, 0, 0}, o); tirePredict(d, s, in, omega, o);
      if (turn == 0) omega += o.spinTorque / (J / dt + o.dTdw);
      tireFinish(d, s, in, omega, o); tireCommit(d, s, in, w, {0, 0, 0}, o); w.soil.apply(mark, tireMark(d, s, in, w, {0, 0, 0}, o, mark, 1024), ++n);
      const float m = load / kGravity; vz = (vz + dt * (o.force.z - load) / m) / (1 + dt * 25); z += vz * dt; x += Vx * dt; y += Vy * dt;      // damped as by a suspension
      if (measure) { pull += o.force.x; side += o.force.y; up += o.force.z; sunk += d.R0 - z; ++count; }
    }
  }
  void roll(float v, float metres) { Vx = v; if (turn == 0) omega = v / d.R0; go((int)(metres / v / dt)); }
  void measure(float metres) { pull = side = up = sunk = 0; count = 0; go((int)(metres / absf(Vx) / dt), true); pull /= count; side /= count; up /= count; sunk /= count; }
  void again(float x0) { x = x0; z = d.R0 + 0.02f; vz = 0; tireInit(d, s, 20); for (float& q : s.deep) q = 0; }
};
// Wong, "Theory of Ground Vehicles", 2.4: a rigid wheel stands on the normal stress k z^n along its arc, and the work of pressing the rut is
// the resistance to its motion. Solved here by summing along the arc.
void bekkerWheel(const Surface& g, float R, float b, float load, float& sink, float& drag) {
  const double k = g.kc / b + g.kphi; double lo = 0, hi = R;
  for (int it = 0; it < 60; ++it) { const double z0 = 0.5 * (lo + hi), end = std::acos(1 - z0 / R); double W = 0; const int N = 2000;
    for (int i = 0; i < N; ++i) { const double a = end * (i + 0.5) / N; W += b * R * k * std::pow(R * (std::cos(a) - std::cos(end)), g.n) * std::cos(a) * end / N; } (W < load ? lo : hi) = z0; }
  sink = (float)lo; drag = (float)(b * k * std::pow(lo, g.n + 1) / (g.n + 1));
}
}  // namespace

// Without tread and casing to flatten, the tire has to become the rigid wheel of the textbook.
TEST(soil, a_hard_wheel_sinks_as_bekker_says) {
  for (const int surf : {kSand, kMud, kSnow}) {
    const char* name = surf == kSand ? "sand" : surf == kMud ? "mud" : "snow"; const float load = surf == kSand ? 2500 : surf == kMud ? 3500 : 800; char s[64];
    SoilRig r(surf, load); r.w.surfaces[surf].depth = 0; r.d.k1 = 6e6f; r.d.k2 = 0; r.d.cz = 3000; r.d.crr = 0; r.d.crown = 30; r.roll(2, 3); r.measure(3); float sink, drag; bekkerWheel(r.w.surfaces[surf], r.d.R0, r.d.width, load, sink, drag);
    std::snprintf(s, sizeof s, "sinkage in %s / theory", name); METRIC(s, r.sunk / sink, 0.9, 1.1, ""); std::snprintf(s, sizeof s, "resistance in %s / theory", name); METRIC(s, -r.pull / drag, 0.75, 1.15, "");      // cells of 6 cm blur the steep front of a shallow rut
    
    std::snprintf(s, sizeof s, "sinkage in %s", name); INFO(s, r.sunk * 1000, "mm"); CHECK_NEAR(r.up, load, 0.01 * load);
  }
}

// Wong gives 0.30 as the average rolling resistance of car tires in sand, and Bosch 0.10 to 0.35 for a field.
TEST(soil, rolling_resistance_and_ruts) {
  SoilRig r(kSand, 3700); r.roll(3, 2); r.measure(3); const double first = -r.pull / r.load, rut = r.w.soil.depth(r.x - 1, r.y); METRIC("car tire in sand, resistance / load", first, 0.12, 0.35, ""); METRIC("rut", rut * 1000, 20, 140, "mm");
  // The rut stays. Rolling through it again costs less and hardly deepens it.
  r.again(-0.5f); r.roll(3, 2); r.measure(2.5f); METRIC("second time / first time", -r.pull / r.load / first, 0.0, 0.5, ""); METRIC("second rut / first rut", r.w.soil.depth(r.x - 0.5, r.y) / rut, 1.0, 1.35, "");
  // Soil that is pressed aside stands as a wall along the rut.
  METRIC("wall beside the rut", -r.w.soil.depth(r.x - 1, r.y + 0.5 * r.d.width + 0.07) * 1000, 2, 60, "mm"); CHECK(r.w.soil.depth(r.x - 1, r.y + 0.6) == 0);
}

// Letting air out makes the patch longer, and the wheel stays on top: what every driver in sand knows.
TEST(soil, less_air_sinks_less) {
  double pull[2], sunk[2]; for (int k = 0; k < 2; ++k) { SoilRig r(kSand, 3700); if (k) r.s.air = (101.3f + 80) / (101.3f + 230); r.roll(3, 2); r.measure(3); pull[k] = -r.pull; sunk[k] = r.w.soil.depth(r.x - 1, r.y); }
  METRIC("rut at 0.8 bar / at 2.3 bar", sunk[1] / sunk[0], 0.2, 0.9, ""); METRIC("resistance at 0.8 bar / at 2.3 bar", pull[1] / pull[0], 0.2, 0.9, "");
}

// Janosi and Hanamoto: soil that has been sheared by j carries (c + p tan(phi))(1 - exp(-j/K)). j grows along the patch with the slip i, so the
// whole patch of length L carries (c + p tan(phi))(1 - K/(iL) (1 - exp(-iL/K))): soft ground needs far more slip than a road.
TEST(soil, traction_follows_the_shear_strength) {
  const auto thrust = [](float slip) {
    SoilRig r(kSand, 3700); r.turn = 1; r.Vx = 3; r.omega = 3 / (1 - slip) / r.o.R_e; r.go(400); r.omega = 3 / (1 - slip) / r.o.R_e; double F = 0; for (int i = 0; i < 400; ++i) { r.go(1); F += r.o.Fx / r.o.Fz; }
    const RibContact& c = r.o.rib[1]; const Surface& g = r.w.surfaces[kSand]; const double L = 2 * c.a, p = c.load / (L * r.d.width / 3), x = slip * L / g.shearK; return std::pair{F / 400, (g.cohesion / p + g.tanPhi) * (1 - (1 - std::exp(-x)) / x)}; };
  for (float i : {0.1f, 0.3f, 0.6f, 0.9f}) { const auto [F, want] = thrust(i); char s[64]; std::snprintf(s, sizeof s, "thrust in sand at %.0f %% slip / theory", 100 * i); METRIC(s, F / want, 0.85, 1.1, ""); }
}

TEST(soil, a_spinning_wheel_digs_in_and_a_locked_one_pushes_a_heap) {
  SoilRig r(kSand, 3700); r.go(400); const double rest = r.w.soil.depth(0, 0); r.turn = 1; r.omega = 20; r.go(800); const double dug = r.w.soil.depth(0, 0); METRIC("deeper after 2 s of spinning", (dug - rest) * 1000, 30, 200, "mm");
  double behind = 0, ahead = 0; for (double x = 0.1; x < 0.7; x += 0.05) { behind = maxf(behind, -r.w.soil.depth(-x, 0)); ahead = maxf(ahead, -r.w.soil.depth(x, 0)); } METRIC("heap behind it", behind * 1000, 10, 250, "mm"); CHECK(behind > ahead);
  const auto brake = [](int turn) { SoilRig q(kSand, 3700); q.roll(4, 2); q.turn = turn; if (turn) q.omega = 0; q.go(100); q.measure(1); double heap = 0; for (double x = 0; x < 0.8; x += 0.05) heap = maxf(heap, -q.w.soil.depth(q.x + x, 0)); return std::pair{-q.pull / q.load, heap}; };
  const auto [drag, heap] = brake(1); METRIC("heap in front of a locked wheel", heap * 1000, 10, 250, "mm"); METRIC("drag of a locked wheel / load", drag, 0.6, 1.4, ""); CHECK(heap > 2 * brake(0).second);
}

namespace {
struct Pit { Allocator al = heapAlloc(); Sim S; CarRig rig; int id;
  Pit(const char* car, int surface, float hz = 400) : S(al, hz), rig(car) {
    const float q[12] = {-900, -900, 0, 900, -900, 0, 900, 900, 0, -900, 900, 0}; const int32_t t[6] = {0, 1, 2, 0, 2, 3}; S.world.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, surface); id = put(0, 0, 0); }
  int put(double x, double y, float v) { const int i = S.add(&rig.m, {x, y, 0}, {}); S.place(i, {x, y, 0}, {}, {v, 0, 0}); S.get(i)->controls = Controls{}; S.get(i)->controls.device = kWheel; return i; }
  Vehicle& car() { return *S.get(id); } };
}

TEST(soil, a_car_stands_in_it_and_falls_asleep) {
  for (const int surf : {kMud, kSand, kSnow}) {
    Pit p("sedan", surf); p.car().controls.handbrake = 1; p.S.run(3200); const d3 a = p.car().worldPoint({0, 0, 0}); double F = 0; for (int i = 0; i < p.rig.m.wheels.n; ++i) F += p.car().tw[i].force.z;
    CHECK_NEAR(F / (p.rig.m.totalMass * kGravity), 1, 0.001); p.S.run(4000); const d3 b = p.car().worldPoint({0, 0, 0}); METRIC("moved in 10 s", len(tof(b - a)) * 1000, 0, 0.5, "mm"); METRIC("sunk", -a.z * 1000, 5, 250, "mm"); CHECK(p.car().s->asleep);
  }
}

// Levels are built from slabs that lie on or in each other. Soft ground wins where it lies level with hard ground, whichever was there first.
TEST(soil, a_slab_of_mud_may_lie_on_a_road_or_level_with_it) {
  float went[2][3]; for (int first = 0; first < 2; ++first) for (int k = 0; k < 3; ++k) {
    Allocator al = heapAlloc(); Sim S(al, 400); CarRig r("sedan", 400, -1); const float z = k == 0 ? 0.0f : k == 1 ? 0.002f : 0.05f;
    const auto slab = [&](float x0, float x1, float y, float top, int surface) { const float q[12] = {x0, -y, top, x1, -y, top, x1, y, top, x0, y, top}; const int32_t t[6] = {0, 1, 2, 0, 2, 3}; S.world.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, surface); };
    if (first) slab(5, 60, 4, z, kMud); slab(-100, 100, 50, 0, kAsphalt); if (!first) slab(5, 60, 4, z, kMud);
    const int id = S.add(&r.m, {-1, 0, 0}, {}); S.place(id, {-1, 0, 0}, {}, {10, 0, 0}); S.get(id)->controls.device = kWheel; S.run(1600); went[first][k] = (float)S.get(id)->worldPoint({0, 0, 0}).x;
    double deep = 0; for (double x = 8; x < 20; x += 0.1) for (double y = -1.1; y < 1.1; y += 0.1) deep = std::max(deep, (double)S.world.soil.depth(x, y)); METRIC("deepest rut", deep * 1000, 20, 160, "mm");
  }
  METRIC("way it rolls, level / 2 mm up", went[0][0] / went[0][1], 0.97, 1.03, ""); METRIC("way it rolls, level / 5 cm up", went[0][0] / went[0][2], 0.8, 1.2, ""); METRIC("the other order", went[1][0] / went[0][0], 0.999, 1.001, "");
}

// A car that rolls into soft ground loses its energy to the soil, and the books show where it went.
TEST(soil, the_energy_goes_into_the_ground) {
  Pit p("pickup", kSand); p.S.place(p.id, {0, 0, 0}, {}, {15, 0, 0}); p.car().controls.gear = 0; p.car().controls.clutch = 1; p.S.run(40); 
  const auto total = [&] { const Vehicle& v = p.car(); const Ledger& L = v.s->led; return v.kinetic() + v.potential(p.S.world.gravity) - L.engine + L.tireSlip + L.brake + L.damper + L.bushing + L.aero + L.contactFriction + L.contactDamping + L.plastic + L.fracture; };
  const double a = total(), k = p.car().kinetic(), slip = p.car().s->led.tireSlip; p.S.run(1600); const double lost = k - p.car().kinetic();
  INFO("speed after 4 s", len(p.car().s->chassis().v), "m/s"); METRIC("kinetic energy lost that is not accounted for", std::fabs(total() - a) / lost, 0, 0.02, ""); METRIC("share that went into the ground", (p.car().s->led.tireSlip - slip) / lost, 0.6, 1.0, "");
}

// Halving the step must not change how far a car gets.
TEST(soil, the_step_does_not_matter) {
  double x[2]; for (int k = 0; k < 2; ++k) { Pit p("sedan", kSand, k ? 800.0f : 400.0f); p.S.place(p.id, {0, 0, 0}, {}, {12, 0, 0}); p.car().controls.gear = 0; p.car().controls.clutch = 1; p.S.run(k ? 4800 : 2400); x[k] = p.car().worldPoint({0, 0, 0}).x; }
  INFO("rolls into sand at 43 km/h and stops after", x[1], "m"); METRIC("change of the way at half the step", std::fabs(x[0] / x[1] - 1), 0, 0.03, "");
}

namespace {
uint64_t ruts(int batch, int threads, std::vector<char>* keep, const std::vector<char>* from) {
  Pit p("pickup", kMud); p.S.setDetail(p.put(0, 6, 10), 2); p.put(-9, 0.4, 12); p.put(30, 80, 8); p.car().controls.throttle = 0.8f;
  if (threads > 1) p.S.jobs.run = [](void (*job)(void*, int), void* c, int k, void*) { std::vector<std::thread> t; for (int i = k - 1; i >= 0; --i) t.emplace_back(job, c, i); for (auto& x : t) x.join(); };
  const auto go = [&](int k) { while (k > 0) { if (batch == 1) p.S.stepOnce(); else p.S.run(mini(batch, k)); k -= batch; } };
  if (from) { CHECK(!p.S.restore(from->data(), from->size() - 1)); CHECK(p.S.restore(from->data(), from->size())); } else { go(600); if (keep) { keep->resize(p.S.snapshotSize()); p.S.save(keep->data()); } }
  CHECK(p.S.world.soil.used > 10); go(600); return p.S.hash();
}
}
TEST(soil, ruts_are_part_of_the_state) {
  std::vector<char> at; const uint64_t want = ruts(1, 1, &at, nullptr); CHECK(ruts(1, 1, nullptr, &at) == want); CHECK(ruts(40, 1, nullptr, nullptr) == want); CHECK(ruts(8, 4, nullptr, nullptr) == want); INFO("snapshot with ruts", at.size() / 1024.0, "KB");
}

// A small store of ruts forgets the oldest ones, but never those under a car.
TEST(soil, old_ruts_make_room) {
  Pit p("sedan", kMud); p.S.world.soil.resize(40); p.S.run(800); const d3 a = p.car().worldPoint({0, 0, 0}); const int far = p.put(0, 20, 9); p.S.get(far)->controls.throttle = 1; p.S.run(1600); const d3 b = p.car().worldPoint({0, 0, 0});
  CHECK(p.S.world.soil.used == 40); METRIC("a parked car moved", len(tof(b - a)) * 1000, 0, 1, "mm"); p.S.world.soil.clear(); CHECK(p.S.world.soil.used == 0 && p.S.world.soil.depth(0, 20) == 0);
}
