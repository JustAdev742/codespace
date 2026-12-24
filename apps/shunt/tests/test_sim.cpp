// Many cars in one world: however the steps are divided into frames and shared among threads, the result is the same to the bit.
#include "test.h"
#include "crash_rig.h"
#include "../core/src/sim.h"
#include <atomic>
#include <thread>
using namespace sh;

namespace {
void spread(void (*job)(void*, int), void* ctx, int n, void* user) {      // starts threads for every round: slow, but it shuffles the order
  std::atomic<int> next{0}; std::vector<std::thread> t; auto work = [&] { for (int i; (i = next.fetch_add(1)) < n;) job(ctx, i); };
  for (int i = 1; i < *(int*)user; ++i) t.emplace_back(work); work(); for (auto& x : t) x.join();
}

// Cars that meet head-on, a pile-up, cars far from everybody, a parked one that is hit after it fell asleep, and a crate that is pushed.
uint64_t scene(int batch, int threads, float seconds, int* crashed, bool mixed = false) {
  Allocator al = heapAlloc(); Sim S(al, 400); static const char* kind[4] = {"sedan", "hatch", "pickup", "coupe"}; static CarRig* rig[4] = {}; for (int i = 0; i < 4; ++i) if (!rig[i]) rig[i] = new CarRig(kind[i]);
  const float q[12] = {-900, -900, 0, 900, -900, 0, 900, 900, 0, -900, 900, 0}; const int32_t t[6] = {0, 1, 2, 0, 2, 3}; S.world.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, kAsphalt); S.maxVehicles = 64;
  if (threads > 1) { S.jobs.run = spread; S.jobs.user = &threads; }
  auto car = [&](int k, double x, double y, float yaw, float v) { const int id = S.add(&rig[k]->m, {x, y, 0}, {}); const quat a = fromAxisAngle({0, 0, 1}, yaw); S.place(id, {x, y, 0}, a, rotate(a, {v, 0, 0})); S.get(id)->controls.device = kWheel; return id; };
  car(0, 0, 0, 0, 14); car(1, 22, 0.5, kPi, 12); car(2, 0, 30, 0, 18); car(3, 14, 30, 0, 0); car(0, 21, 30.6, 0, 0); car(1, 27.5, 30, 0.3f, 0); car(3, 0, 60, 0, 20); car(2, 60, 60, 0, 16); car(1, 0, 90, 0, 0); car(0, -32, 90.4, 0, 13); car(3, 0, 120, 0, 9);
  Body b; b.pos = {12, 120, 0.5}; b.half = {0.5f, 0.8f, 0.5f}; b.vel = {-1, 0, 0}; S.world.addBody(b);
  if (mixed) for (int i = 0; i < S.slots.n; ++i) S.setDetail(i, i % 3);
  const int n = (int)(seconds * 400); for (int i = 0; i < n;) { const int k = mini(batch, n - i); if (batch == 1) S.stepOnce(); else S.run(k); i += k; }
  *crashed = 0; for (Slot& s : S.slots) *crashed += s.v->s->shape != 0; return S.hash();
}
}  // namespace

// The same with cars at every level of detail, which take steps of their own length while they are alone.
TEST(sim, mixed_levels_in_any_portions_on_any_threads) {
  int crashed; const float T = 3.0f; const uint64_t want = scene(1, 1, T, &crashed, true); METRIC("cars damaged", crashed, 6, 11, "");
  for (auto [batch, threads] : {std::pair{3, 4}, {7, 1}, {40, 4}}) { int c; const bool same = scene(batch, threads, T, &c, true) == want; if (!same) std::printf("    portions of %d on %d threads differ\n", batch, threads); CHECK(same); }
}
TEST(sim, steps_in_any_portions_on_any_threads) {
  int crashed; const float T = 3.5f; const uint64_t want = scene(1, 1, T, &crashed); METRIC("cars damaged", crashed, 6, 11, "");
  for (auto [batch, threads] : {std::pair{3, 4}, {7, 1}, {40, 4}, {1, 3}}) { int c; const bool same = scene(batch, threads, T, &c) == want; if (!same) std::printf("    portions of %d on %d threads differ\n", batch, threads); CHECK(same); }
}

// A car that follows another meets air that already moves. Wind tunnel tests of two vans found up to 30 % less drag on the second one at half a
// length of gap (Zabat et al., California PATH 1995, as cited in arXiv 2001.00560); every number of the model comes from a paper on wakes.
TEST(sim, slipstream) {
  Allocator al = heapAlloc(); CarRig car("sedan"), lorry("truck"), trailer("semitrailer"); const float q[12] = {-9000, -900, 0, 9000, -900, 0, 9000, 900, 0, -9000, 900, 0}; const int32_t t[6] = {0, 1, 2, 0, 2, 3};
  // Air drag on the car behind over that on a car alone, at 100 km/h. gap: from bumper to bumper [m]. shift: sideways [m].
  const auto drag = [&](const Model& ahead, float gap, float shift) {
    Sim S(al, 400); S.world.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, kAsphalt); const Model& B = car.m; const float v = 100 / 3.6f; int id[3];
    const auto put = [&](const Model& M, double x, double y) { const int i = S.add(&M, {x, y, 0}, {}); S.place(i, {x, y, 0}, {}, {v, 0, 0}); S.get(i)->controls = Controls{}; return i; };
    id[0] = put(ahead, 0, 0); id[1] = put(B, ahead.boundsLo.x - gap - B.boundsHi.x, shift); id[2] = put(B, 0, 200);
    S.run(200); double w[2]; for (int i = 0; i < 2; ++i) w[i] = -S.get(id[1 + i])->s->led.aero; S.run(200); for (int i = 0; i < 2; ++i) w[i] = -S.get(id[1 + i])->s->led.aero - w[i]; return w[0] / w[1];
  };
  const float L = car.m.boundsHi.x - car.m.boundsLo.x;
  METRIC("half a length behind", 1 - drag(car.m, 0.5f * L, 0), 0.20, 0.35, "less drag"); METRIC("one length behind", 1 - drag(car.m, L, 0), 0.12, 0.28, "less drag");
  METRIC("ten lengths behind", 1 - drag(car.m, 10 * L, 0), 0.002, 0.08, "less drag"); METRIC("beside its lane", 1 - drag(car.m, 0.5f * L, 3.5f), -0.01, 0.01, "less drag");
  METRIC("half a length behind a truck", 1 - drag(lorry.m, 0.5f * L, 0), 0.4, 0.9, "less drag");
}

// Rollback: a snapshot from any moment, before, in and after a crash, goes on in another copy of the world exactly as the first one did.
static void restoreAnywhere(bool fine) {
  const Allocator al = heapAlloc(); CarRig a("sedan"), b("hatch"), c("pickup"); constexpr int kSteps = 1200, kLook = 60; const int every = fine ? 120 : 40;
  const auto fill = [&](Sim& S) {
    const float q[12] = {-900, -900, 0, 900, -900, 0, 900, 900, 0, -900, 900, 0}, u[12] = {20, -20, -1, 20, 20, -1, 20, 20, 6, 20, -20, 6}; const int32_t t[6] = {0, 1, 2, 0, 2, 3}, tu[6] = {0, 2, 1, 0, 3, 2};
    if (fine) {                                                                 // so many triangles that each wheel, and in places each point, has to look for its own
      constexpr int N = 401; static float at[N * N * 3]; static int32_t tri[(N - 1) * (N - 1) * 6]; int n = 0; for (int j = 0; j < N; ++j) for (int i = 0; i < N; ++i) { float* o = at + 3 * (j * N + i); o[0] = -65 + 0.25f * i; o[1] = -60 + 0.25f * j; o[2] = 0.015f * (float)((i * 7 + j * 13) % 5); }
      for (int j = 0; j < N - 1; ++j) for (int i = 0; i < N - 1; ++i) { const int k = j * N + i; for (int x : {k, k + 1, k + N + 1, k, k + N + 1, k + N}) tri[n++] = x; }
      S.world.addMesh({0, 0, 0}, at, N * N, tri, n / 3, nullptr, kAsphalt);
    } else S.world.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, kAsphalt);
    S.world.addMesh({0, 0, 0}, u, 4, tu, 2, nullptr, kConcrete);
    const auto put = [&](const Model& m, d3 at, float yaw, float v, int detail) { const int id = S.add(&m, at, {}); const quat q = fromAxisAngle({0, 0, 1}, yaw); S.place(id, at, q, rotate(q, {v, 0, 0})); S.setDetail(id, detail); S.get(id)->controls.throttle = 0.3f; };
    put(a.m, {5, 0, 0}, 0, 17, 0); put(b.m, {10, 14, 0}, -kPi / 2, 11, 1); put(c.m, {-20, -30, 0}, 0, 20, 2); put(c.m, {-60, 1, 0}, 0, 25, 1);
    Body box; box.alive = 1; box.half = {0.5f, 0.5f, 0.5f}; box.pos = {-10, -30, 0.5}; S.world.addBody(box);
  };
  Sim one(al, 400), two(al, 400); fill(one); fill(two); std::vector<std::vector<char>> kept; std::vector<uint64_t> want; double sum = 0;
  for (int i = 0; i < kSteps + kLook; ++i) { if (i < kSteps && i % every == 13) { kept.emplace_back(one.snapshotSize()); one.save(kept.back().data()); } one.stepOnce(); want.push_back(one.hash()); }
  int wrong = 0; for (size_t k = 0; k < kept.size(); ++k) {
    CHECK(two.restore(kept[k].data(), kept[k].size())); const int from = (int)k * every + 13; for (int i = 0; i < kLook; ++i) { two.stepOnce(); if (two.hash() != want[(size_t)(from + i)]) { if (!wrong++) INFO("first difference: snapshot at step", from, ""), INFO("steps later", i, ""); break; } }
  }
  for (int i = 0; i < 4; ++i) sum += one.get(i)->s->crashEnergy; CHECK(wrong == 0); METRIC("energy of the crash", sum / 1000, 50, 5000, "kJ");
}
TEST(sim, a_snapshot_restores_at_any_moment) { restoreAnywhere(false); }
TEST(sim, a_snapshot_restores_on_a_fine_mesh) { restoreAnywhere(true); }
