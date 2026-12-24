// Tracked vehicles. The figures to compare with are those published for the M113A3 carrier, which has the mass, power and track of the
// "crawler" file (docs/VALIDATION.md has the sources).
#include <shunt/shunt.h>
#include <array>
#include <cstring>
#include "crash_rig.h"
#include "test.h"

namespace {
const char* const kFile = "crawler";
constexpr float kMph = 0.44704f;

// Ground from a profile along x, 12 m wide.
void profile(World& w, const std::vector<std::array<float, 2>>& p, int surface) {
  std::vector<float> v; std::vector<int32_t> t; for (auto& q : p) for (float y : {-6.0f, 6.0f}) { v.push_back(q[0]); v.push_back(y); v.push_back(q[1]); }
  for (int i = 0; i + 1 < (int)p.size(); ++i) { const int a = 2 * i; for (int k : {a, a + 2, a + 3, a, a + 3, a + 1}) t.push_back(k); } w.addMesh({0, 0, 0}, v.data(), (int)v.size() / 3, t.data(), (int)t.size() / 3, nullptr, surface);
}
struct Terrain : CarRig { Terrain(const std::vector<std::array<float, 2>>& p, int surface = kConcrete) : CarRig(kFile, 400, -1) { profile(w, p, surface); car.init(&m); car.assists.autoReverse = 0; } };
// A slope that rises by `up` along x and by `side` along y, and the carrier standing on it.
struct Slope : CarRig {
  Slope(float up, float side, int surface = kConcrete) : CarRig(kFile, 400, -1) {
    const float L = 100; float v[12] = {-L, -L, 0, L, -L, 0, L, L, 0, -L, L, 0}; for (int i = 0; i < 4; ++i) v[3 * i + 2] = v[3 * i] * up + v[3 * i + 1] * side; const int32_t t[6] = {0, 1, 2, 0, 2, 3}; w.addMesh({0, 0, 0}, v, 4, t, 2, nullptr, surface); car.init(&m);
    car.place({0, 0, 0}, fromAxisAngle({0, 1, 0}, -std::atan(up)) * fromAxisAngle({1, 0, 0}, std::atan(side)), {0, 0, 0}); car.controls = Controls{}; car.assists.autoReverse = 0; car.controls.ignition = 1; car.controls.brake = 1;
  }
};
// Holds a speed, and turns.
void cruise(CarRig& r, float v, float steer, float seconds, float& I) { for (float t = 0; t < seconds; t += r.dt) { const float e = v - r.vel().x; I = clampf(I + e * r.dt * 0.3f, 0, 1); r.car.controls.throttle = clampf(I + e * 0.5f, 0, 1); r.car.controls.steer = steer; r.step(); } }
// The moment that the ground holds against turning, as Merritt's coefficient of lateral resistance: 4 M / (W L).
float turning(CarRig& r) { double M = 0; for (int i = 2; i + 2 < r.m.wheels.n; ++i) M -= unrotate(r.car.s->chassis().q, r.car.tw[i].force).y * (r.m.carriers[r.m.wheels[i].carrier].x.x - r.m.com.x); return (float)(4 * M / (r.m.totalMass * kGravity * r.spec.tracks.contact)); }
}  // namespace

TEST(tracks, stands_on_its_road_wheels) {
  CarRig r(kFile); CHECK(r.ok); if (!r.ok) return; r.car.place({0, 0, 0}, {}, {0, 0, 0}); r.car.controls.brake = 1; r.car.assists.autoReverse = 0; r.run(4); double W = 0, ends = 0, most = 0, least = 1e9; const int n = r.m.wheels.n;
  for (int i = 0; i < n; ++i) { const double f = r.car.s->tel.Fz[i] * (double)r.car.s->tel.patchN[i].z; W += f; if (i < 2 || i >= n - 2) ends += f; else { most = std::max(most, f); least = std::min(least, f); } }
  METRIC("tracks/load_over_weight", W / (r.m.totalMass * kGravity), 0.999, 1.001, ""); METRIC("tracks/load_on_sprockets_and_idlers", ends, 0, 1, "N"); METRIC("tracks/least_over_most_loaded_wheel", least / most, 0.7, 1, "");
}
TEST(tracks, parks_on_a_30_percent_grade) {
  for (const auto& [up, side, name] : {std::tuple{0.3f, 0.0f, "uphill"}, {-0.3f, 0.0f, "downhill"}, {0.0f, 0.3f, "across"}}) {
    Slope r(up, side); r.car.controls.brake = 0; r.car.controls.handbrake = 1; r.car.controls.ignition = 0; r.run(12); const d3 p0 = r.pos(); double far = 0; for (int i = 0; i < 60; ++i) { r.run(1); far = std::max(far, (double)len(tof(r.pos() - p0))); }
    char n[64]; std::snprintf(n, sizeof n, "tracks/creep_%s", name); METRIC(n, far * 1000, 0, 1, "mm in 60 s");
  }
}

// Published for the M113A3: 0-20 mph in 7.8 s, 0-35 mph in 27 s, 66 km/h, stops from 20 mph in 8.2 to 12.2 m, climbs 60 %.
TEST(tracks, road_test) {
  CarRig r(kFile); r.reset(); auto& c = r.car; c.controls.throttle = 1; float t20 = 0, t35 = 0; for (float t = 0; t < 70; t += r.dt) { r.step(); const float v = r.vel().x; if (!t20 && v > 20 * kMph) t20 = t; if (!t35 && v > 35 * kMph) t35 = t; }
  METRIC("tracks/0-20 mph", t20, 6, 10.5, "s"); METRIC("tracks/0-35 mph", t35, 20, 36, "s"); METRIC("tracks/top_speed", r.vel().x * 3.6f, 61, 71, "km/h");
  METRIC("tracks/sideways_after_70_s", std::fabs(r.pos().y) / r.pos().x, 0, 0.005, "m per m"); METRIC("tracks/20-0 mph", r.brake(20 * kMph * 3.6f), 7.5, 12.5, "m");
}
TEST(tracks, climbs_60_percent) {
  Slope r(0.6f, 0); r.run(4); const double at = r.pos().x; r.run(6); METRIC("tracks/creep_on_the_foot_brake_at_60_percent", 1000 * std::fabs(r.pos().x - at), 0, 20, "mm in 6 s"); r.car.controls.brake = 0; r.car.controls.throttle = 1; r.run(8); METRIC("tracks/speed_up_60_percent", r.vel().x * 3.6f, 2, 12, "km/h");
  Slope s(0, 0.3f); s.car.controls.brake = 0; s.car.controls.throttle = 0.4f; s.run(10); METRIC("tracks/slip_down_a_30_percent_side_slope", -s.pos().y / s.pos().x, 0, 0.1, "m per m"); CHECK(s.pos().x > 30); CHECK(!s.car.s->shape);
}
// Published: a wall of 0.61 m and a trench of 1.68 m. Nothing may break on the way.
TEST(tracks, climbs_a_wall_and_crosses_a_trench) {
  { Terrain r({{-30, 0}, {4, 0}, {4.001f, 0.61f}, {60, 0.61f}}); r.reset(); r.car.assists.autoReverse = 0; float t = 0; for (; t < 30 && r.pos().x < 14; t += r.dt) { const float v = r.vel().x; const bool there = t > 9; r.car.controls.throttle = there ? 0.7f : clampf((0.5f - v) * 1.5f, 0, 1); r.car.controls.brake = there ? 0 : clampf((v - 0.6f) * 0.8f, 0, 1); r.step(); }
    METRIC("tracks/time_over_a_wall_of_0.61 m", t, 5, 25, "s"); METRIC("tracks/energy_taken_by_the_wall", r.car.s->crashEnergy, 0, 10e3, "J"); CHECK(!r.car.s->pt.cut); }
  { Terrain r({{-30, 0}, {4, 0}, {4.001f, -1.5f}, {5.679f, -1.5f}, {5.68f, 0}, {60, 0}}); r.reset(2); r.car.controls.throttle = 0.35f; float low = 1; for (float t = 0; t < 12; t += r.dt) { r.step(); low = minf(low, (float)r.pos().z); }
    CHECK(r.pos().x > 16); METRIC("tracks/nose_into_a_trench_of_1.68 m", -low, 0, 0.45, "m"); METRIC("tracks/energy_taken_by_the_trench", r.car.s->crashEnergy, 0, 1e3, "J"); }
}

// A track turns by dragging its shoes sideways. Measured on hard ground, and formula: Milicevic et al., FME Transactions 51 (2023), 451:
// mu = mu_max / (a + (1 - a) (R / B + 1/2)), a = 0.85 to 0.925 for hard to soft ground, 0.65 for rubber pads on concrete.
TEST(tracks, resist_turning_as_measured) {
  for (const float R : {36.5f, 73.0f}) {
    CarRig r(kFile); r.reset(2.5f); float I = 0; const float steer = 2.5f / R / r.spec.tracks.turnRate * 57.3f; cruise(r, 2.5f, 0, 1, I); cruise(r, 2.5f, steer, 4, I); double mu = 0, yaw = 0, v = 0; for (int i = 0; i < 800; ++i) { cruise(r, 2.5f, steer, r.dt * 0.5f, I); mu += turning(r); yaw += r.rate().z; v += r.vel().x; }
    const double Q = v / yaw / r.spec.tracks.gauge + 0.5; char n[64]; std::snprintf(n, sizeof n, "tracks/turning_resistance_at_%.0f m", v / yaw); METRIC(n, mu / 800, 0.65 / (0.85 + 0.15 * Q) * 0.85, 0.65 / (0.925 + 0.075 * Q) * 1.15, "");
  }
}
// The steering unit drives one track against the other. The same at any step size.
TEST(tracks, pivot_on_the_spot) {
  double yaw[2]; for (int k = 0; k < 2; ++k) { CarRig r(kFile, k ? 800.0f : 400.0f); r.car.place({0, 0, 0}, {}, {0, 0, 0}); r.car.controls.steer = 1; r.run(4); yaw[k] = r.rate().z; if (k) continue; METRIC("tracks/pivot_turn", yaw[0], 0.35, 0.8, "rad/s"); METRIC("tracks/drift_while_turning", len(r.vel()), 0, 0.4, "m/s"); r.car.controls.steer = 0; r.run(2); METRIC("tracks/turning_after_letting_go", std::fabs(r.rate().z), 0, 0.03, "rad/s"); }
  METRIC("tracks/pivot_with_half_the_step", 100 * (yaw[1] / yaw[0] - 1), -3, 3, "%");
}
// Weight on five wheels a side and the belt between them: it goes where a truck digs itself in.
TEST(tracks, sink_less_than_wheels) {
  float deep[2]; int k = 0; for (const char* c : {kFile, "truck"}) { CarRig r(c, 400, kMud); r.reset(3); r.car.controls.throttle = 0.4f; r.run(4); deep[k++] = (float)r.pos().z; }
  METRIC("tracks/sinks_in_mud", -deep[0], 0.0, 0.12, "m"); METRIC("tracks/truck_over_carrier", deep[1] / deep[0], 1.5, 20, "");
}

// Without its belt a side is not driven: the vehicle turns towards it, however the driver steers against it.
TEST(tracks, a_thrown_track_leaves_one_side_dead) {
  CarRig r(kFile); r.reset(); r.car.controls.throttle = 0.5f; r.run(2); r.car.cutTire(0, true); CHECK(r.m.power.cutOff(r.car.s->pt, 0)); CHECK(!r.m.power.cutOff(r.car.s->pt, 1)); r.run(3); METRIC("tracks/turns_to_the_side_without_a_track", r.rate().z, 0.05, 2, "rad/s"); CHECK(!r.car.s->shape || r.car.s->crashEnergy < 100);
}

TEST(tracks, crash_books_balance) {
  { CarRig r(kFile); const Barrier b(r, 40, 0.4f); METRIC("tracks/barrier_40 km/h_crush", b.crush, 0.1, 0.6, "m"); METRIC("tracks/barrier_energy_unaccounted_for", 100 * b.error, -2, 2, "%"); }
  { Pair p(kFile, "sedan"); p.headOn(30, 50, 0.3f); p.run(0.35f); METRIC("tracks/carrier_and_sedan_energy", 100 * p.error(), -2, 2, "%"); METRIC("tracks/sedan_takes_the_damage", p.B->s->crashEnergy / (p.A->s->crashEnergy + p.B->s->crashEnergy), 0.7, 1, ""); }
}

// What a renderer gets: shoes at even distances all around the wheels, whose lower run lies still on the ground while the vehicle rolls over it.
TEST(tracks, shoes_for_the_host) {
  std::ifstream f(std::string(SHUNT_ROOT) + "/vehicles/crawler.json"); std::stringstream ss; ss << f.rdbuf(); const std::string js = ss.str(); char err[1024]; sh_world_desc d{}; sh_world* w = sh_world_create(&d);
  const float v[] = {-500, -500, 0, 500, -500, 0, 500, 500, 0, -500, 500, 0}; const int32_t t[] = {0, 1, 2, 0, 2, 3}; sh_world_add_mesh(w, nullptr, v, 4, t, 2, nullptr, SH_CONCRETE); sh_vehicle_type* type = sh_vehicle_type_create(w, js.data(), js.size(), err, sizeof err); CHECK(type != nullptr); if (!type) return;
  sh_mesh m; sh_vehicle_type_shoe_mesh(type, &m); CHECK(m.index_count > 30); const double p[3] = {0, 0, 0}; const float u[3] = {5, 0, 0}; const int id = sh_vehicle_create(w, type, p, nullptr); sh_vehicle_place(w, id, p, nullptr, u); sh_controls c{}; c.gear = 1; c.ignition = 1; c.throttle = 0.4f; sh_vehicle_set_controls(w, id, &c);
  const int n = sh_vehicle_get_shoes(w, id, 0, -1, nullptr, 0); CHECK(n > 55 && n < 75); std::vector<sh_shoe> a((size_t)n), b((size_t)n); double slip = 0, gapLo = 1e9, gapHi = 0; int still = 0; const auto dist = [](const sh_shoe& x, const sh_shoe& y) { return std::hypot(std::hypot(x.position[0] - y.position[0], x.position[1] - y.position[1]), x.position[2] - y.position[2]); };
  for (int k = 0; k < 120; ++k) {
    sh_vehicle_state s0, s1; sh_vehicle_get_state(w, id, &s0); CHECK(sh_vehicle_get_shoes(w, id, 0, -1, a.data(), n) == n); sh_world_step(w, 1 / 60.0f); sh_vehicle_get_state(w, id, &s1); sh_vehicle_get_shoes(w, id, 0, -1, b.data(), n); if (k < 60) continue;
    for (int i = 0; i < n; ++i) { const double g = dist(b[(size_t)i], b[(size_t)((i + 1) % n)]); gapLo = std::min(gapLo, g); gapHi = std::max(gapHi, g); }
    // The shoes are counted from the sprocket, so the one that lay here may have got the next number.
    for (const sh_shoe& x : a) if (x.position[2] < 0.05f && x.position[0] < -0.9f && x.position[0] > -2.9f) { const double X = x.position[0] + s0.pose.position[0]; double best = 1; for (const sh_shoe& y : b) if (y.position[2] < 0.05f) best = std::min(best, std::fabs(y.position[0] + s1.pose.position[0] - X)); slip = std::max(slip, best); ++still; }
  }
  INFO("shoes a side", n, ""); CHECK(still > 300); METRIC("tracks/shoes_slide_over_the_ground", 1000 * slip, 0, 8, "mm per frame"); METRIC("tracks/closest_shoes", gapLo, 0.10, 0.16, "m"); METRIC("tracks/farthest_shoes", gapHi, 0.14, 0.18, "m");
  sh_vehicle_cut_tire(w, id, 1); CHECK(sh_vehicle_get_shoes(w, id, 0, -1, nullptr, 0) == n); CHECK(sh_vehicle_get_shoes(w, id, 1, -1, nullptr, 0) == 0);
  sh_vehicle_destroy(w, id); sh_vehicle_type_destroy(w, type); sh_world_destroy(w);
}
