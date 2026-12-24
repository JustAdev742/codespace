// The public C interface as a host engine uses it.
#include <shunt/shunt.h>
#include <atomic>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <sstream>
#include <thread>
#include "test.h"

static std::string file(const char* name) { std::ifstream f(std::string(SHUNT_ROOT) + "/vehicles/" + name + ".json"); std::stringstream s; s << f.rdbuf(); return s.str(); }
static std::atomic<long> gAllocs{0};
// Hands out memory full of rubbish, different every time: whoever reads what nobody has written gets different results in two worlds.
static void* countAlloc(size_t n, size_t a, void*) { const long k = ++gAllocs; void* p = nullptr; if (posix_memalign(&p, a < 16 ? 16 : a, n)) return nullptr; std::memset(p, (int)(k * 37 & 255), n); return p; }
static void countFree(void* p, void*) { std::free(p); }
static void threads(void (*job)(void*, int), void* ctx, int n, void*) {   // worst-case scheduler: a new thread per job, started backwards
  std::vector<std::thread> t; for (int i = n - 1; i >= 0; --i) t.emplace_back(job, ctx, i); for (auto& x : t) x.join();
}

struct Host {
  sh_world* w; std::vector<sh_vehicle_type*> types; std::vector<int> cars;
  void ground(int surface) { const float v[] = {-500, -500, 0, 500, -500, 0, 500, 500, 0, -500, 500, 0}; const int32_t t[] = {0, 1, 2, 0, 2, 3}; sh_world_add_mesh(w, nullptr, v, 4, t, 2, nullptr, surface); }
  explicit Host(bool jobs = false, int n = 1, const char* car = "sedan", int surface = SH_ASPHALT) {
    sh_world_desc d{}; d.allocator = {countAlloc, countFree, nullptr}; if (jobs) d.jobs.run = threads;
    w = sh_world_create(&d); ground(surface);
    std::string js = file(car); char err[1024]; types.push_back(sh_vehicle_type_create(w, js.data(), js.size(), err, sizeof err)); if (!types[0]) std::printf("    %s\n", err);
    for (int i = 0; i < n; ++i) { double p[3] = {0, 4.0 * i, 0}; cars.push_back(sh_vehicle_create(w, types[0], p, nullptr)); }
  }
  ~Host() { for (int c : cars) sh_vehicle_destroy(w, c); for (auto* t : types) sh_vehicle_type_destroy(w, t); sh_world_destroy(w); }
  void drive(int i, float steer, float thr, float brake = 0) { sh_controls c{}; c.steer = steer; c.throttle = thr; c.brake = brake; c.gear = 1; c.ignition = 1; sh_vehicle_set_controls(w, cars[i], &c); }
};

TEST(capi, steps_any_frame_time_without_allocating) {
  Host h; h.drive(0, 0.1f, 0.6f); sh_world_step(h.w, 0.1f); long before = gAllocs; int steps = 0; float frames[] = {1 / 60.f, 1 / 144.f, 1 / 30.f, 0.0003f, 1 / 75.f};
  double t = 0; for (int i = 0; i < 600; ++i) { float f = frames[i % 5]; t += f; steps += sh_world_step(h.w, f); }
  CHECK(gAllocs == before); CHECK_NEAR(steps, t * 400, 1.5);
  // Interpolated motion is smooth: position advances by speed * frame time every frame.
  sh_vehicle_state a, b; sh_vehicle_get_state(h.w, h.cars[0], &a); double worst = 0;
  for (int i = 0; i < 300; ++i) { float f = frames[i % 5]; sh_world_step(h.w, f); sh_vehicle_get_state(h.w, h.cars[0], &b); double dx = b.pose.position[0] - a.pose.position[0], dy = b.pose.position[1] - a.pose.position[1]; double sp = std::hypot(b.velocity[0], b.velocity[1]); worst = std::max(worst, std::fabs(std::hypot(dx, dy) - sp * f)); a = b; }
  METRIC("capi/interpolation_error", worst * 1000, 0, 8, "mm");
}

// Nor does a crash: everything that a wreck needs was set aside when the vehicle was made.
TEST(capi, a_crash_allocates_nothing) {
  Host h(false, 3); const float X = 6, q[12] = {X, -20, -1, X, 20, -1, X, 20, 6, X, -20, 6}; const int32_t t[6] = {0, 2, 1, 0, 3, 2}; sh_world_add_mesh(h.w, nullptr, q, 4, t, 2, nullptr, SH_CONCRETE); sh_world_step(h.w, 0.1f);
  const double at[3][3] = {{0, 0, 0}, {-8, 0.5, 0}, {-16, -3, 0}}; const float v[3][3] = {{30, 0, 0}, {40, 0, 0}, {45, 5, 0}}; for (int i = 0; i < 3; ++i) sh_vehicle_place(h.w, h.cars[i], at[i], nullptr, v[i]);
  const long before = gAllocs; for (int i = 0; i < 120; ++i) sh_world_step(h.w, 1 / 60.f); CHECK(gAllocs == before);
  for (int c : h.cars) { sh_damage d; sh_vehicle_get_damage(h.w, c, &d); CHECK(d.energy > 2e5f); }
}

TEST(capi, rollback_reproduces_the_same_future) {
  Host h(false, 2); h.drive(0, 0.2f, 1); h.drive(1, -0.3f, 0.7f); sh_world_step_fixed(h.w, 500);
  std::vector<char> snap(sh_world_snapshot_size(h.w)); sh_world_save(h.w, snap.data()); INFO("capi/snapshot_bytes_per_car", snap.size() / 2.0, "B");
  sh_world_step_fixed(h.w, 800); uint64_t a = sh_world_hash(h.w);
  CHECK(sh_world_restore(h.w, snap.data(), snap.size())); CHECK(a != sh_world_hash(h.w)); sh_world_step_fixed(h.w, 800); CHECK(a == sh_world_hash(h.w));
  Host g(false, 2); g.drive(0, 0.2f, 1); g.drive(1, -0.3f, 0.7f); sh_world_step_fixed(g.w, 1300); CHECK(a == sh_world_hash(g.w));   // and a fresh world agrees
}

TEST(capi, results_do_not_depend_on_threads) {
  Host a(false, 6), b(true, 6); for (Host* h : {&a, &b}) for (int i = 0; i < 6; ++i) h->drive(i, 0.1f * i - 0.2f, 1);
  sh_world_step_fixed(a.w, 400); sh_world_step_fixed(b.w, 400); CHECK(sh_world_hash(a.w) == sh_world_hash(b.w));
}

// A host draws the ruts: from the tiles that have changed, or from a rectangle that it puts into a texture.
TEST(capi, ruts_reach_the_host_without_allocating) {
  Host h(false, 1, "sedan", SH_MUD); sh_surface mud; CHECK(sh_world_get_surface(h.w, SH_MUD, &mud) == 1); sh_vehicle_state s; const double at[3] = {0.3, 0.2, 0}; const float v0[3] = {15, 0, 0}; sh_vehicle_place(h.w, h.cars[0], at, nullptr, v0);
  h.drive(0, 0.05f, 0.5f); sh_world_step(h.w, 0.1f); const long before = gAllocs; for (int i = 0; i < 300; ++i) sh_world_step(h.w, 1 / 60.f); CHECK(gAllocs == before);
  const int all = sh_world_get_ruts(h.w, 0, nullptr, nullptr, 1 << 30); INFO("capi/rutted_tiles_after_5_s", all, ""); CHECK(all > 40);
  // Nothing is lost when the tiles come in pieces, and both ways to read them agree.
  std::vector<sh_rut_tile> tile(all); int n = 0; for (int next = 0; next >= 0;) n += sh_world_get_ruts(h.w, 0, &next, tile.data() + n, std::min(7, all - n + 1)); CHECK(n == all);
  const int i0 = -40, j0 = -56, nx = 1900, ny = 400; std::vector<float> map((size_t)nx * ny, 9.0f); const int inside = sh_world_read_ruts(h.w, i0, j0, nx, ny, map.data()); int wrong = 0, seen = 0; float deepest = 0, highest = 0;
  for (const auto& t : tile) { bool in = false; for (int j = 0; j < 16; ++j) for (int i = 0; i < 16; ++i) { const int x = 16 * t.x + i - i0, y = 16 * t.y + j - j0; if (x < 0 || y < 0 || x >= nx || y >= ny) continue; in = true; const float d = t.depth[16 * j + i]; wrong += map[(size_t)y * nx + x] != d; deepest = std::max(deepest, d); highest = std::min(highest, d); } seen += in; }
  CHECK(wrong == 0); CHECK(seen == inside); double sum = 0; for (float x : map) sum += std::fabs(x); double sum2 = 0; for (const auto& t : tile) for (float x : t.depth) sum2 += std::fabs(x); if (seen == all) CHECK_NEAR(sum, sum2, 1e-3 * sum2);
  METRIC("capi/deepest_rut", deepest * 1000, 8, 350, "mm"); METRIC("capi/highest_wall", -highest * 1000, 2, 160, "mm");
  sh_vehicle_get_state(h.w, h.cars[0], &s); CHECK(s.wheel[3].surface == SH_MUD); CHECK(sh_world_rut_depth(h.w, s.wheel[3].pose.position[0], s.wheel[3].pose.position[1]) > 0.003f);
  // Only what has been marked since then comes again.
  const uint64_t now = sh_world_steps(h.w); CHECK(sh_world_get_ruts(h.w, now, nullptr, nullptr, 1 << 30) == 0); sh_world_step(h.w, 1 / 60.f); const int fresh = sh_world_get_ruts(h.w, now, nullptr, nullptr, 1 << 30); CHECK(fresh > 0 && fresh < 20);
  sh_world_clear_ruts(h.w); CHECK(sh_world_get_ruts(h.w, 0, nullptr, nullptr, 1 << 30) == 0); CHECK(sh_world_rut_depth(h.w, 5, 0) == 0);
  // Your own surface: the same mud over hard ground 5 cm down.
  mud.depth = 0.05f; mud.kphi *= 0.1f; CHECK(sh_world_set_surface(h.w, SH_USER_SURFACE, &mud) == 1); CHECK(sh_world_set_surface(h.w, 32, &mud) == 0);
  for (float sh_surface::*x : {&sh_surface::grip, &sh_surface::kphi, &sh_surface::depth, &sh_surface::n}) for (float bad : {-1.0f, NAN}) { sh_surface no = mud; no.*x = bad; CHECK(sh_world_set_surface(h.w, SH_USER_SURFACE, &no) == 0); }
  CHECK(sh_world_remove_mesh(h.w, 0) == 1); h.ground(SH_USER_SURFACE);
  sh_vehicle_place(h.w, h.cars[0], at, nullptr, v0); for (int i = 0; i < 60; ++i) sh_world_step(h.w, 1 / 60.f); sh_vehicle_get_state(h.w, h.cars[0], &s); CHECK(s.wheel[3].surface == SH_USER_SURFACE); double most = 0; for (int i = 0; i < 160; ++i) for (int j = -16; j < 32; ++j) most = std::max(most, (double)sh_world_rut_depth(h.w, i / 16.0, j / 16.0));
  METRIC("capi/rut_down_to_hard_ground", most * 1000, 40, 51, "mm");
}

// A part of the level is unloaded and another one takes its place, while cars are asleep on the ground.
TEST(capi, ground_can_be_taken_away) {
  Host h; for (int i = 0; i < 1600; ++i) sh_world_step_fixed(h.w, 1); sh_vehicle_state s; sh_vehicle_get_state(h.w, h.cars[0], &s); CHECK(s.asleep); const double z = s.pose.position[2];
  CHECK(sh_world_remove_mesh(h.w, 0) == 1); CHECK(sh_world_remove_mesh(h.w, 0) == 0); CHECK(sh_world_remove_mesh(h.w, 7) == 0); CHECK(sh_world_remove_heightfield(h.w, 0) == 0);
  for (int i = 0; i < 80; ++i) sh_world_step_fixed(h.w, 1);
  sh_vehicle_get_state(h.w, h.cars[0], &s); METRIC("capi/fall_without_ground", z - s.pose.position[2], 0.12, 0.21, "m");      // 0.2 m in 0.2 s, less for the origin, which moves with the nose
  std::vector<float> flat(21 * 21, 0.0f); const double o[3] = {-100, -100, z - 1.5}; const int id = sh_world_add_heightfield(h.w, o, 21, 21, 10, flat.data(), nullptr, SH_GRASS); CHECK(id == 0);
  const float v[] = {-500, -500, 0, 500, -500, 0, 500, 500, 0, -500, 500, 0}; const int32_t t[] = {0, 1, 2, 0, 2, 3}; const double low[3] = {0, 0, -50}; CHECK(sh_world_add_mesh(h.w, low, v, 4, t, 2, nullptr, SH_ASPHALT) == 0);
  for (int i = 0; i < 1600; ++i) sh_world_step_fixed(h.w, 1);
  sh_vehicle_get_state(h.w, h.cars[0], &s); METRIC("capi/stands_on_the_new_ground", s.pose.position[2] - z, -1.6, -1.45, "m"); CHECK(s.wheel[0].surface == SH_GRASS);
}

TEST(capi, a_car_and_a_host_crate_push_each_other) {
  // The host integrates its own 400 kg crate from the impulses the core reports.
  Host h; double p[3] = {0, 0, 0}; float v[3] = {8, 0, 0}; sh_vehicle_place(h.w, h.cars[0], p, nullptr, v); h.drive(0, 0, 0);
  sh_body_desc d{}; d.shape = SH_BOX; d.half[0] = d.half[1] = d.half[2] = 0.6f; d.mass = 400; d.friction = 0.6f; d.surface = SH_METAL; int b = sh_world_add_body(h.w, &d);
  double bp[3] = {4, 0, 0.6}; float bv[3] = {0, 0, 0}, bw[3] = {0, 0, 0}, bq[4] = {0, 0, 0, 1}; sh_world_set_body(h.w, b, bp, bq, bv, bw);
  sh_vehicle_info info; sh_vehicle_type_info(h.types[0], &info); double got = 0; sh_vehicle_state s;
  for (int i = 0; i < 400; ++i) {
    sh_world_step_fixed(h.w, 1); float J[3], A[3]; sh_world_take_body_impulse(h.w, b, J, A); got += J[0]; bv[0] += J[0] / d.mass; bp[0] += bv[0] / 400; sh_world_set_body(h.w, b, bp, bq, bv, bw);
  }
  sh_vehicle_get_state(h.w, h.cars[0], &s); METRIC("capi/crate_speed", bv[0], 3, 12, "m/s"); CHECK(s.velocity[0] < 7.5f);
  METRIC("capi/momentum_after_push", (info.mass * s.velocity[0] + d.mass * bv[0]) / (info.mass * 8), 0.90, 1.08, "of start");   // rolling drag takes some; the slowing wheels and engine give some back
  CHECK(got > 0);
}

TEST(capi, energy_books_balance_while_driving) {
  Host h; h.drive(0, 0, 0); sh_world_step_fixed(h.w, 800); sh_energy a, b; sh_vehicle_get_energy(h.w, h.cars[0], &a);
  auto total = [](const sh_energy& e) { return e.kinetic + e.potential - e.engine + e.tire_slip + e.brakes + e.dampers + e.bushings + e.aero + e.contact_friction + e.contact_damping + e.plastic + e.fracture; };
  h.drive(0, 0, 1); sh_world_step_fixed(h.w, 2400); h.drive(0, 0.25f, 0.4f); sh_world_step_fixed(h.w, 1200); h.drive(0, 0, 0, 1); sh_world_step_fixed(h.w, 700); sh_vehicle_get_energy(h.w, h.cars[0], &b);
  METRIC("energy/driving_balance", std::fabs(total(b) - total(a)) / (b.engine - a.engine), 0, 0.02, "of engine work");
}

static float dist(const float* a, const float* b) { return std::sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) + (a[2] - b[2]) * (a[2] - b[2])); }

// Members are for drawing: every arm has to end at its own wheel, nothing may be overloaded in a car at rest, and a crash has
// to show up in them.
TEST(capi, members_show_the_suspension_and_its_loads) {
  for (const char* name : {"sedan", "pickup", "buggy", "truck", "bike", "kart"}) {
    Host h(false, 1, name); sh_world_step_fixed(h.w, 800); sh_vehicle_state s; sh_vehicle_get_state(h.w, h.cars[0], &s); std::vector<sh_member> m(sh_vehicle_get_members(h.w, h.cars[0], nullptr, 0));
    CHECK((int)m.size() == sh_vehicle_get_members(h.w, h.cars[0], m.data(), (int)m.size())); float most = 0, far = 0; std::vector<int> held(s.wheels);
    for (const sh_member& k : m) {
      most = std::max(most, k.load); CHECK(!k.broken && k.width > 0.005f && k.height > 0.005f && k.width < 0.6f && k.height < 0.6f); if (k.wheel < 0 || k.kind == SH_MEMBER_BAR) continue;
      ++held[k.wheel]; float hub[3]; const double* p = s.wheel[k.wheel].pose.position; const float d[3] = {(float)(p[0] - s.pose.position[0]), (float)(p[1] - s.pose.position[1]), (float)(p[2] - s.pose.position[2])};
      const float *q = s.pose.rotation, t[3] = {2 * (d[1] * q[2] - d[2] * q[1]), 2 * (d[2] * q[0] - d[0] * q[2]), 2 * (d[0] * q[1] - d[1] * q[0])};      // by the inverse of q
      hub[0] = d[0] + q[3] * t[0] + (t[1] * q[2] - t[2] * q[1]); hub[1] = d[1] + q[3] * t[1] + (t[2] * q[0] - t[0] * q[2]); hub[2] = d[2] + q[3] * t[2] + (t[0] * q[1] - t[1] * q[0]);
      far = std::max(far, std::min(dist(k.from, hub), dist(k.to, hub)));
    }
    char n[96]; std::snprintf(n, sizeof n, "%s: largest load at rest", name); METRIC(n, most, 0.01, 0.7, "of yield"); std::snprintf(n, sizeof n, "%s: farthest arm from its hub", name); METRIC(n, far, 0, 0.6, "m");
    for (int i = 0; i < s.wheels; ++i) CHECK(held[i] > 0 || name[0] == 't' || name[0] == 'p');      // the second wheel of a solid axle hangs on the first
  }
}

// A spike strip on a car that sleeps: it wakes, sinks onto the rim, and leans to that side. The wrong wheel number does nothing.
TEST(capi, a_host_cuts_a_tire) {
  Host h(false, 1, "sedan"); sh_vehicle_state s; sh_world_step_fixed(h.w, 2400); sh_vehicle_get_state(h.w, h.cars[0], &s); CHECK(s.asleep && !s.wheel[1].flat); const double z = s.pose.position[2];
  sh_vehicle_cut_tire(h.w, h.cars[0], 4); sh_vehicle_cut_tire(h.w, h.cars[0], -1); sh_vehicle_cut_tire(h.w, 7, 0); sh_world_step_fixed(h.w, 400); sh_vehicle_get_state(h.w, h.cars[0], &s); CHECK(s.asleep);
  sh_vehicle_cut_tire(h.w, h.cars[0], 1); sh_world_step_fixed(h.w, 1600); sh_vehicle_get_state(h.w, h.cars[0], &s); sh_damage d; sh_vehicle_get_damage(h.w, h.cars[0], &d);
  CHECK(s.wheel[1].flat && !s.wheel[0].flat && d.tires == 2); const float *q = s.pose.rotation, lean = 2 * (q[1] * q[2] + q[3] * q[0]);      // height of the car's left
  METRIC("lean onto the flat tire", lean, 0.004, 0.05, "rad"); METRIC("the middle of the front axle sinks by", z - s.pose.position[2], 0.005, 0.06, "m");
}

// What a host reads after a crash: the mesh follows, triangles stay valid, damage is reported, and placing the car repairs it.
TEST(capi, a_crash_reaches_the_host) {
  Host h; const float X = 20, v[] = {X, -20, -1, X, 20, -1, X, 20, 6, X, -20, 6}; const int32_t t[] = {0, 2, 1, 0, 3, 2}; sh_world_add_mesh(h.w, nullptr, v, 4, t, 2, nullptr, SH_CONCRETE); const int car = h.cars[0];
  sh_mesh body; sh_vehicle_type_body_mesh(h.types[0], &body); const int n = body.vertex_count; std::vector<float> before(3 * n), after(3 * n), normals(3 * n); std::vector<int32_t> idx(body.index_count); sh_fit* f = sh_fit_body(h.w, h.types[0], SH_AXES_Z_UP);
  CHECK(sh_vehicle_deform(h.w, car, f, 1, before.data(), nullptr, nullptr) >= 0); double p[3] = {8, 0, 0}; const float fast[3] = {18, 0, 0}; sh_vehicle_place(h.w, car, p, nullptr, fast); sh_world_step_fixed(h.w, 500);
  sh_vehicle_deform(h.w, car, f, 1, after.data(), normals.data(), idx.data()); float moved = 0, unit = 0; for (int i = 0; i < n; ++i) { moved = std::max(moved, dist(&before[3 * i], &after[3 * i])); const float o[3] = {0, 0, 0}; unit = std::max(unit, std::fabs(dist(&normals[3 * i], o) - 1)); }
  METRIC("largest shift of a vertex", moved, 0.3, 4, "m"); METRIC("normals off unit length", unit, 0, 1e-3, ""); for (int32_t i : idx) CHECK(i >= 0 && i < n);
  sh_damage d; sh_vehicle_get_damage(h.w, car, &d); METRIC("energy absorbed", d.energy / 1000, 100, 300, "kJ"); METRIC("hole in the radiator", d.radiator, 0.05, 1, ""); int broken = 0; std::vector<sh_member> m(sh_vehicle_get_members(h.w, car, nullptr, 0)); sh_vehicle_get_members(h.w, car, m.data(), (int)m.size()); for (const sh_member& k : m) broken += k.broken; CHECK(broken > 0);
  sh_vehicle_state s; sh_vehicle_get_state(h.w, car, &s); CHECK(s.shape != 0); const double home[3] = {0, 0, 0}; sh_vehicle_place(h.w, car, home, nullptr, nullptr); sh_vehicle_get_state(h.w, car, &s); CHECK(s.shape == 0); sh_vehicle_get_damage(h.w, car, &d); CHECK(d.energy == 0 && d.radiator == 0 && d.wheels == 0);
  sh_vehicle_deform(h.w, car, f, 1, after.data(), nullptr, idx.data()); moved = 0; for (int i = 0; i < n; ++i) moved = std::max(moved, dist(&before[3 * i], &after[3 * i])); METRIC("shift left after the repair", moved * 1000, 0, 3, "mm"); sh_fit_destroy(h.w, f);
}

// A mesh in the axes of each engine comes back as it went in, its fronts are where that engine looks for them, and a crash shortens it along that engine's forward axis.
TEST(capi, meshes_in_every_engines_axes) {
  struct { int axes; const char* name; int at[3]; float sign[3]; float scale; bool turn; float front; int forward; } const all[] = {      // engine axis i = sign * core axis at[i]; front: sign of ((b - a) x (c - a)) . n for a visible face
      {SH_AXES_Z_UP, "core", {0, 1, 2}, {1, 1, 1}, 1, false, 1, 0}, {SH_AXES_Y_UP, "three.js", {0, 2, 1}, {1, 1, -1}, 1, false, 1, 0}, {SH_AXES_Y_UP_LEFT, "Babylon.js", {0, 2, 1}, {1, 1, 1}, 1, false, -1, 0},
      {SH_AXES_UNREAL, "Unreal", {0, 1, 2}, {1, -1, 1}, 100, false, -1, 0}, {SH_AXES_UNITY, "Unity", {1, 2, 0}, {-1, 1, 1}, 1, true, 1, 2}, {SH_AXES_GODOT, "Godot", {1, 2, 0}, {1, 1, 1}, 1, true, -1, 2}};
  Host h; const float X = 20, v[] = {X, -20, -1, X, 20, -1, X, 20, 6, X, -20, 6}; const int32_t t[] = {0, 2, 1, 0, 3, 2}; sh_world_add_mesh(h.w, nullptr, v, 4, t, 2, nullptr, SH_CONCRETE); const int car = h.cars[0];
  sh_mesh b; sh_vehicle_type_body_mesh(h.types[0], &b); const int n = b.vertex_count; struct Try { sh_fit* f; std::vector<float> p; std::vector<int32_t> i; float nose; }; std::vector<Try> tries;
  for (const auto& e : all) {
    Try r{nullptr, std::vector<float>(3 * n), std::vector<int32_t>(b.indices, b.indices + b.index_count), -1e9f}; for (int i = 0; i < n; ++i) for (int k = 0; k < 3; ++k) r.p[3 * i + k] = e.sign[k] * e.scale * b.positions[3 * i + e.at[k]];
    if (e.turn) for (size_t i = 0; i < r.i.size(); i += 3) std::swap(r.i[i + 1], r.i[i + 2]);
    r.f = sh_fit_mesh(h.w, h.types[0], e.axes, r.p.data(), n, r.i.data(), b.index_count / 3, nullptr); CHECK(r.f != nullptr); std::vector<float> out(3 * n), nrm(3 * n); std::vector<int32_t> idx(b.index_count);
    sh_vehicle_deform(h.w, car, r.f, 1, out.data(), nrm.data(), idx.data()); CHECK(idx == r.i); float off = 0; int good = 0, faces = 0;
    for (int i = 0; i < 3 * n; ++i) off = std::max(off, std::fabs(out[i] - r.p[i]) / e.scale); for (int i = 0; i < n; ++i) r.nose = std::max(r.nose, out[3 * i + e.forward] / e.scale);
    for (size_t i = 0; i < idx.size(); i += 3) { const float *A = &out[3 * idx[i]], *B = &out[3 * idx[i + 1]], *C = &out[3 * idx[i + 2]], *N = &nrm[3 * idx[i]], u[3] = {B[0] - A[0], B[1] - A[1], B[2] - A[2]}, w[3] = {C[0] - A[0], C[1] - A[1], C[2] - A[2]};
      const float s = N[0] * (u[1] * w[2] - u[2] * w[1]) + N[1] * (u[2] * w[0] - u[0] * w[2]) + N[2] * (u[0] * w[1] - u[1] * w[0]); if (std::fabs(s) > 1e-9f * e.scale * e.scale) { ++faces; good += s * e.front > 0; } }
    char m[64]; std::snprintf(m, sizeof m, "%s: farthest vertex at rest", e.name); METRIC(m, off * 1000, 0, 3, "mm"); std::snprintf(m, sizeof m, "%s: fronts seen", e.name); METRIC(m, 100.0 * good / faces, 97, 100, "%"); tries.push_back(std::move(r));
  }
  double p[3] = {8, 0, 0}; const float fast[3] = {18, 0, 0}; sh_vehicle_place(h.w, car, p, nullptr, fast); sh_world_step_fixed(h.w, 500);
  for (size_t j = 0; j < tries.size(); ++j) {
    std::vector<float> out(3 * n); sh_vehicle_deform(h.w, car, tries[j].f, 1, out.data(), nullptr, nullptr); float nose = -1e9f; for (int i = 0; i < n; ++i) nose = std::max(nose, out[3 * i + all[j].forward] / all[j].scale); char m[64];
    std::snprintf(m, sizeof m, "%s: nose shorter by", all[j].name); METRIC(m, tries[j].nose - nose, 0.2, 1.2, "m"); sh_fit_destroy(h.w, tries[j].f); }
}

// A push at the centre of mass moves the car by F t / m, and nothing else pushes it.
TEST(capi, add_force_is_a_force) {
  Host h; const int car = h.cars[0]; sh_world_set_gravity(h.w, 0, 0, 0); double p[3] = {0, 0, 5}; sh_vehicle_place(h.w, car, p, nullptr, nullptr); sh_world_step_fixed(h.w, 1); sh_vehicle_info I; sh_vehicle_type_info(h.types[0], &I);
  for (int i = 0; i < 400; ++i) { sh_vehicle_state s; sh_vehicle_get_state(h.w, car, &s); const double at[3] = {s.pose.position[0] + I.centre_of_mass[0], s.pose.position[1] + I.centre_of_mass[1], s.pose.position[2] + I.centre_of_mass[2]}; const float F[3] = {0, 3000, 0}; sh_vehicle_add_force(h.w, car, F, at); sh_world_step_fixed(h.w, 1); }
  sh_vehicle_state s; sh_vehicle_get_state(h.w, car, &s); METRIC("speed / (F t / m)", s.velocity[1] / (3000 / I.mass), 0.98, 1.02, "");
}
