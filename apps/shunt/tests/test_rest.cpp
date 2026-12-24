// Cars at rest sleep: they must not move, must cost nothing, and must wake for everything that could move them.
#include "crash_rig.h"
#include "test.h"

namespace {
struct Lot {                                               // a sloping car park
  CarRig rig; Allocator al = heapAlloc(); Sim S; int id;
  explicit Lot(float grade, const char* name = "sedan") : rig(name), S(al, 400) {
    addPlane(S.world, 3000, kAsphalt, grade); id = S.add(&rig.m, {0, 0, 0}, fromTo({0, 0, 1}, norm(v3{-grade, 0, 1}))); Vehicle& v = car(); v.controls.gear = 0; v.controls.ignition = 0; v.controls.handbrake = 1; v.controls.brake = 1;
  }
  Vehicle& car(int i = 0) { return *S.get(i); }
  void run(float t) { for (int i = 0; i < (int)(t / S.dt + 0.5); ++i) S.stepOnce(); }
};
}  // namespace

TEST(rest, parked_car_sleeps_and_stays) {
  Lot l(0.15f); float t = 0; while (!l.car().s->asleep && t < 20) { l.S.stepOnce(); t += 0.0025f; } METRIC("asleep after", t, 1, 8, "s");
  const d3 at = l.car().worldPoint({0, 0, 0}); const auto moved = [&] { return len(tof(l.car().worldPoint({0, 0, 0}) - at)) * 1000; }; l.run(1);
  l.S.world.changed = true; l.run(0.5f); CHECK(!l.car().s->asleep); METRIC("moved by waking up", moved(), 0, 0.1, "mm");
  l.run(5); CHECK(l.car().s->asleep); const float then = moved(); l.run(60); METRIC("moved in 60 s asleep", std::fabs(moved() - then), 0, 1e-6, "mm"); CHECK(l.car().s->asleep);
}

TEST(rest, wakes_when_it_matters) {
  Lot l(0); Vehicle& v = l.car(); const auto sleep = [&] { l.run(8); CHECK(v.s->asleep); };
  sleep(); v.controls.steer = 0.3f; l.run(0.0025f); CHECK(!v.s->asleep); v.controls.steer = 0;
  sleep(); v.pushF = {0, 0, 2000}; l.run(0.0025f); CHECK(!v.s->asleep); v.pushF = {0, 0, 0};
  sleep(); Body b; b.half = {0.3f, 0.3f, 0.3f}; b.pos = {30, 0, 0.3}; const int id = l.S.world.addBody(b); l.run(0.01f); CHECK(v.s->asleep);      // too far away to matter
  l.S.world.bodies[id].vel = {-10, 0, 0}; l.run(2.0f); CHECK(v.s->asleep); l.run(0.9f); CHECK(!v.s->asleep); l.S.world.bodies[id].vel = {0, 0, 0}; l.S.world.bodies[id].pos = {60, 0, 0.3};
  sleep(); v.controls.ignition = 1; v.controls.gear = 1; v.controls.handbrake = v.controls.brake = 0; v.controls.throttle = 0.5f; l.run(4); METRIC("speed after driving off", len(v.s->chassis().v), 5, 40, "m/s");
}

// A parked car hit by another one behaves as if it had never slept. Which parts break is sensitive to a millimetre of offset
// (the speed of the struck car then varies by 5%), so means over several offsets are compared; momentum is compared as it is.
TEST(rest, hit_while_asleep) {
  double p[2][3] = {}; float speed[2] = {}; const float offsets[] = {0.198f, 0.199f, 0.2f, 0.201f, 0.202f};
  for (int k = 0; k < 2; ++k) for (float y : offsets) {
    Pair q("sedan", "hatch"); q.A->sleepless = q.B->sleepless = k == 0; q.start({-40, y, 0}, {}, {0, 0, 0}, {0, 0, 0}, {}, {0, 0, 0}); q.A->controls.brake = q.B->controls.brake = 1; q.run(4); if (k) CHECK(q.B->s->asleep);
    q.S.place(q.A->slot, {-12, y, 0}, {}, {15, 0, 0}); q.A->controls.brake = 0; q.B->controls.brake = 0; q.run(1.0f); Pair::momentum(*q.A, p[k]); Pair::momentum(*q.B, p[k]); speed[k] += len(q.B->s->chassis().v);
  }
  METRIC("speed of the struck car, slept over not", speed[1] / speed[0], 0.96, 1.04, ""); METRIC("momentum, slept over not", p[1][0] / p[0][0], 0.99, 1.01, "");
}

TEST(rest, snapshot_while_asleep) {
  Pair q("sedan", "hatch"); q.start({-12, 0.2, 0}, {}, {0, 0, 0}, {0, 0, 0}, {}, {0, 0, 0}); q.A->assists.autoReverse = 0; q.A->controls.ignition = 1; q.A->controls.gear = 1; q.A->controls.brake = q.B->controls.brake = 1; q.run(6); CHECK(q.B->s->asleep);
  std::vector<char> blob(q.S.snapshotSize()); q.S.save(blob.data()); auto go = [&] { q.A->controls.brake = 0; q.A->controls.throttle = 1; q.run(6); return q.S.hash(); };
  const uint64_t a = go(); CHECK(q.S.restore(blob.data(), blob.size())); const uint64_t b = go(); CHECK(a == b); CHECK(!q.B->s->asleep); METRIC("struck car has moved by", len(tof(q.B->worldPoint({0, 0, 0}))), 0.2, 50, "m");
}

// Two wrecks that lean on each other come to rest together.
TEST(rest, wrecks_sleep) {
  Pair p("sedan", "sedan"); p.headOn(56, 56, 0); float t = 0; while (!(p.A->s->asleep && p.B->s->asleep) && t < 20) { p.run(0.1f); t += 0.1f; } METRIC("both asleep after", t, 1, 12, "s");
  METRIC("energy books", 100 * p.error(), -2, 2, "%");
}
