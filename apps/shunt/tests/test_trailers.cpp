// Vehicles that tow others: the coupling itself, driving with it, letting go of it, and crashing with it.
#include "crash_rig.h"
#include "test.h"
#include "../core/src/hitch.h"
using namespace sh;

namespace {
struct Train {
  CarRig a, b; Allocator al = heapAlloc(); Sim S; Vehicle *A, *B; bool ok;
  Train(const char* front, const char* rear, float hz = 400, bool space = false) : a(front, hz), b(rear, hz), S(al, hz) {
    addPlane(S.world, 6000, kAsphalt, 0); if (space) { S.world.meshes[0]->origin.z = -1000; S.world.gravity = {0, 0, 0}; S.world.airDensity = 0; }
    const int i = S.add(&a.m, {0, 0, 0}, {}), j = S.add(&b.m, {-40, 0, 0}, {}); A = S.get(i); B = S.get(j); A->controls.device = kWheel; ok = S.hitch(i, j, true); neutral();
  }
  void neutral() { A->controls.gear = 0; A->controls.ignition = 0; }
  void run(float t) { for (int i = 0; i < (int)(t / S.dt + 0.5); ++i) S.stepOnce(); }
  float gap() const { return len(tof(B->s->origin - A->s->origin) + B->attachPoint(B->m->drawbar.at) - A->attachPoint(A->m->hitch.at)); }
  double weight() const { return (A->m->totalMass + B->m->totalMass) * 9.80665; }
  double load() const { double F = 0; for (const Vehicle* v : {A, B}) for (int i = 0; i < v->m->wheels.n; ++i) F += v->s->tel.Fz[i]; return F; }
  double energy() const { return booked(*A, S.world) + booked(*B, S.world); }
  float bend() const { const v3 p = rotate(A->s->chassis().q, {1, 0, 0}), q = rotate(B->s->chassis().q, {1, 0, 0}); return fatan2(p.x * q.y - p.y * q.x, p.x * q.x + p.y * q.y) * 57.29578f; }      // angle between the two [deg]
};

void statics(const char* front, const char* rear, float share, float tolerance) {
  Train t(front, rear); CHECK(t.ok); t.A->controls.handbrake = 1; t.run(12); double F = 0, H = 0; const int n = 400; for (int i = 0; i < n; ++i) { t.S.stepOnce(); F += t.load() / n; H += t.B->s->tel.hitchForce.z / n; }
  METRIC("wheel loads over weight", 100 * F / t.weight(), 99.9, 100.1, "%"); METRIC("share of the trailer on the hitch", H / (t.B->m->totalMass * 9.80665), share - tolerance, share + tolerance, ""); METRIC("stretch of the coupling", t.gap() * 1000, 0, 5, "mm");
}
}  // namespace

TEST(trailer, statics_semi) { statics("truck", "semitrailer", 0.365f, 0.03f); }
TEST(trailer, statics_caravan) { statics("sedan", "caravan", 0.07f, 0.012f); }

// Without ground, gravity and air, a tractor that turns under its trailer may pass momentum on, but not make any.
TEST(trailer, coupling_keeps_momentum) {
  static const char* const pair[2][2] = {{"truck", "semitrailer"}, {"pickup", "caravan"}};
  for (auto& c : pair) {
    Train t(c[0], c[1], 400, true); CHECK(t.ok); BodyState& C = t.A->s->cl[0].b; C.w = {0, 0, 0.5f}; for (int i = 0; i < t.A->m->carriers.n; ++i) { BodyState& k = t.A->carrier[i]; k.w = C.w; k.v = C.v + cross(C.w, k.p - C.p); }
    double m0[3] = {}, m1[3] = {}; Pair::momentum(*t.A, m0); const double scale = t.A->m->totalMass * 1.0, E0 = t.energy(), K0 = t.A->kinetic(); Pair::momentum(*t.B, m0); t.run(2); Pair::momentum(*t.A, m1); Pair::momentum(*t.B, m1);
    double d = 0; for (int k = 0; k < 3; ++k) d += (m1[k] - m0[k]) * (m1[k] - m0[k]); METRIC("momentum gained", 100 * std::sqrt(d) / scale, 0, 0.1, "%"); METRIC("energy unaccounted for", 100 * (t.energy() - E0) / K0, -1, 1, "%"); CHECK(len(t.B->s->chassis().w) > 0.01f);
  }
}

// Pulling away, a lane change and a stop from motorway speed: the train stays straight, coupled and whole.
static void drive(const char* front, const char* rear, float kmh, float steer, float stop) {
  Train t(front, rear); CHECK(t.ok); Controls& c = t.A->controls; c.gear = 1; c.ignition = 1; c.throttle = 1; float T = 0; while (t.A->s->chassis().v.x < kmh / 3.6f && T < 90) { t.S.stepOnce(); T += (float)t.S.dt; } INFO("time to speed", T, "s");
  c.throttle = 0.3f; c.steer = steer; t.run(1); c.steer = -steer; t.run(1); c.steer = 0; t.run(0.3f);
  // Sway dies out: damping ratio from successive swings, as in ISO 9815.
  float peak[2] = {}, was = t.bend(), side = 0; int swings = 0; for (int i = 0; i < 2400 && swings < 3; ++i) { t.S.stepOnce(); const float now = t.bend(); if (now * was <= 0) { if (swings) peak[swings - 1] = side; ++swings; side = 0; if (swings == 3) break; } side = maxf(side, absf(now)); was = now; }
  if (swings == 3) { const double d = std::log(peak[0] / peak[1]) / kPi; METRIC("damping ratio of the sway", d / std::sqrt(1 + d * d), 0.05, 1, ""); } else INFO("sway", swings, "swings"); t.run(3); METRIC("angle left after a lane change", absf(t.bend()), 0, 1, "deg");
  c.throttle = 0; c.brake = 1; const double x = t.A->s->origin.x + t.A->s->chassis().p.x; const float v = t.A->s->chassis().v.x; float jack = 0, stretch = 0; while (t.A->s->chassis().v.x > 0.2f) { t.S.stepOnce(); jack = maxf(jack, absf(t.bend())); stretch = maxf(stretch, t.gap()); }
  const double D = t.A->s->origin.x + t.A->s->chassis().p.x - x; METRIC("deceleration", v * v / (2 * D) / 9.80665, stop, 1.0, "g"); METRIC("angle while braking", jack, 0, 3, "deg"); METRIC("stretch of the coupling", stretch * 1000, 0, 12, "mm"); CHECK(t.A->s->tows && !t.A->s->shape && !t.B->s->shape);
}
TEST(trailer, drive_semi) { drive("truck", "semitrailer", 80, 0.06f, 0.40f); }
TEST(trailer, drive_caravan) { drive("sedan", "caravan", 90, 0.03f, 0.55f); }

// Letting go: the legs come down, the trailer stands on them, the tractor pulls out from under it, backs in again and couples up.
TEST(trailer, uncouple_and_couple) {
  Train t("truck", "semitrailer"); CHECK(t.ok); Controls& c = t.A->controls; c.handbrake = 1; t.run(4); const float z = (float)t.B->s->origin.z + t.B->attachPoint(t.B->m->drawbar.at).z;
  t.S.unhitch(t.A->slot, false); t.run(1); CHECK(t.A->s->tows); t.run(4); CHECK(!t.A->s->tows && !t.B->s->towedBy && t.B->s->legs == 1); const d3 stood = t.B->s->origin; const v3 at = t.B->s->chassis().p;
  c.handbrake = 0; c.gear = 1; c.ignition = 1; c.throttle = 0.3f; t.run(4); c.throttle = 0; c.brake = 0.4f; while (t.A->s->chassis().v.x > 0.02f) t.S.stepOnce(); c.brake = 0; c.gear = 0; c.handbrake = 1; t.run(2);
  const float out = (float)(t.A->s->origin.x - stood.x); METRIC("height it stands at", ((float)t.B->s->origin.z + t.B->attachPoint(t.B->m->drawbar.at).z - z) * 1000, -40, 20, "mm"); METRIC("how far the trailer moved", len(tof(t.B->s->origin - stood) + t.B->s->chassis().p - at) * 1000, 0, 20, "mm"); INFO("tractor pulled out by", out, "m"); CHECK(!t.S.hitch(t.A->slot, t.B->slot, false));
  c.handbrake = 0; c.gear = -1; bool back = false; for (int i = 0; i < 400 * 40 && !back; ++i) { const float off = dot(tof(t.B->s->origin - t.A->s->origin) + t.B->attachPoint(t.B->m->drawbar.at) - t.A->attachPoint(t.A->m->hitch.at), {-1, 0, 0}), v = -t.A->s->chassis().v.x, want = clampf(0.4f * off, 0.15f, 1.0f); c.throttle = clampf(0.6f * (want - v), 0, 0.5f); c.brake = clampf(0.8f * (v - want), 0, 0.6f); t.S.stepOnce(); back = off < 0.1f && t.S.hitch(t.A->slot, t.B->slot, false); }
  CHECK(back); c.throttle = 0; c.brake = 1; t.run(6); CHECK(t.B->s->legs == 0 && !t.A->s->shape && !t.B->s->shape); METRIC("stretch of the coupling", t.gap() * 1000, 0, 12, "mm");
}

// Pulled harder than it is built for, the coupling lets go: at the force that it is given, and with no momentum or energy out of nowhere.
TEST(trailer, an_overloaded_coupling_tears) {
  Train t("pickup", "caravan", 400, true); CHECK(t.ok); const float strength = minf(t.A->m->hitch.strength, t.B->m->drawbar.strength); BodyState& C = t.A->s->cl[0].b; C.v = {12, 0, 0}; for (int i = 0; i < t.A->m->carriers.n; ++i) t.A->carrier[i].v = C.v;
  double m0[3] = {}, m1[3] = {}; Pair::momentum(*t.A, m0); Pair::momentum(*t.B, m0); const double E0 = t.energy(), K0 = t.A->kinetic(); float F = 0; for (int i = 0; i < 200; ++i) { t.S.stepOnce(); F = maxf(F, len(t.B->s->tel.hitchForce)); } Pair::momentum(*t.A, m1); Pair::momentum(*t.B, m1);
  CHECK(!t.A->s->tows && !t.B->s->towedBy); METRIC("force at which it tore, over its strength", F / strength, 0.9, 1.15, ""); METRIC("momentum gained", 100 * std::fabs(m1[0] - m0[0]) / m0[0], 0, 0.1, "%"); METRIC("energy unaccounted for", 100 * (t.energy() - E0) / K0, -1, 1, "%");
}

// Into a wall with a trailer behind: the energy books close, whether the coupling holds or not.
static void crash(const char* front, const char* rear, float kmh) {
  Train t(front, rear); CHECK(t.ok); float nose = 0; for (const SkinPoint& p : t.a.m.frame.skin) nose = maxf(nose, p.x.x); const float X = nose + 0.5f, q[12] = {X, -20, -1, X, 20, -1, X, 20, 6, X, -20, 6}; const int32_t i[6] = {0, 2, 1, 0, 3, 2}; t.S.world.addMesh({0, 0, 0}, q, 4, i, 2, nullptr, kConcrete);
  t.S.place(t.A->slot, {0, 0, 0}, {}, {kmh / 3.6f, 0, 0}); CHECK(t.S.hitch(t.A->slot, t.B->slot, true)); const double E0 = t.energy(), K0 = t.A->kinetic() + t.B->kinetic(); float F = 0; for (int k = 0; k < 400; ++k) { t.S.stepOnce(); F = maxf(F, len(t.B->s->tel.hitchForce)); }
  METRIC("energy unaccounted for", 100 * (t.energy() - E0) / K0, -2, 2, "%"); INFO("peak force in the coupling", F / 1000, "kN"); INFO("still coupled", t.A->s->tows != 0, ""); INFO("speed left", len(t.A->s->chassis().v) * 3.6, "km/h"); CHECK(t.A->s->shape != 0);
}
TEST(trailer, crash_caravan) { crash("sedan", "caravan", 64); }
TEST(trailer, crash_semi) { crash("truck", "semitrailer", 64); }

// A train goes through snapshots like any vehicle, also in the middle of letting go.
TEST(trailer, snapshot) {
  Train t("truck", "semitrailer"); t.A->controls.handbrake = 1; t.run(1); t.S.unhitch(t.B->slot, false); t.run(1); std::vector<uint8_t> shot(t.S.snapshotSize()); t.S.save(shot.data()); t.run(3); const uint64_t h = t.S.hash(); CHECK(!t.B->s->towedBy); CHECK(t.S.restore(shot.data(), shot.size())); CHECK(t.B->s->towedBy != 0); t.run(3); CHECK(t.S.hash() == h);
}
