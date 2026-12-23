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
static void* countAlloc(size_t n, size_t a, void*) { ++gAllocs; void* p = nullptr; return posix_memalign(&p, a < 16 ? 16 : a, n) ? nullptr : p; }
static void countFree(void* p, void*) { std::free(p); }
static void threads(void (*job)(void*, int), void* ctx, int n, void*) {   // worst-case scheduler: a new thread per job, started backwards
  std::vector<std::thread> t; for (int i = n - 1; i >= 0; --i) t.emplace_back(job, ctx, i); for (auto& x : t) x.join();
}

struct Host {
  sh_world* w; std::vector<sh_vehicle_type*> types; std::vector<int> cars;
  explicit Host(bool jobs = false, int n = 1, const char* car = "sedan") {
    sh_world_desc d{}; d.allocator = {countAlloc, countFree, nullptr}; if (jobs) d.jobs.run = threads;
    w = sh_world_create(&d);
    const float v[] = {-500, -500, 0, 500, -500, 0, 500, 500, 0, -500, 500, 0}; const int32_t t[] = {0, 1, 2, 0, 2, 3}; sh_world_add_mesh(w, nullptr, v, 4, t, 2, nullptr, SH_ASPHALT);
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

TEST(capi, rollback_reproduces_the_same_future) {
  Host h(false, 2); h.drive(0, 0.2f, 1); h.drive(1, -0.3f, 0.7f); sh_world_step_fixed(h.w, 500);
  std::vector<char> snap(sh_world_snapshot_size(h.w)); sh_world_save(h.w, snap.data()); INFO("capi/snapshot_bytes_per_car", snap.size() / 2.0, "B");
  sh_world_step_fixed(h.w, 800); uint64_t a = sh_world_hash(h.w);
  CHECK(sh_world_restore(h.w, snap.data())); CHECK(a != sh_world_hash(h.w)); sh_world_step_fixed(h.w, 800); CHECK(a == sh_world_hash(h.w));
  Host g(false, 2); g.drive(0, 0.2f, 1); g.drive(1, -0.3f, 0.7f); sh_world_step_fixed(g.w, 1300); CHECK(a == sh_world_hash(g.w));   // and a fresh world agrees
}

TEST(capi, results_do_not_depend_on_threads) {
  Host a(false, 6), b(true, 6); for (Host* h : {&a, &b}) for (int i = 0; i < 6; ++i) h->drive(i, 0.1f * i - 0.2f, 1);
  sh_world_step_fixed(a.w, 400); sh_world_step_fixed(b.w, 400); CHECK(sh_world_hash(a.w) == sh_world_hash(b.w));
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
