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
