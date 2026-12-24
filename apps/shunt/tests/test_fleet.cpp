// Every vehicle file, every kind of suspension and every kind of drivetrain, on the road and against the wall.
#include "crash_rig.h"
#include "test.h"
using namespace sh;

namespace {
float bob(CarRig& r, float kmh, float seconds) {              // rms of the vertical speed of the body on flat ground [mm/s]
  r.reset(kmh / 3.6f); r.car.controls.device = kWheel; double s = 0; int n = 0; const float v0 = kmh / 3.6f;
  for (float t = 0; t < seconds + 2; t += r.dt) { r.car.controls.throttle = clampf(0.1f + (v0 - r.vel().x) * 0.4f, 0, 1); r.step(); if (t > 2) { s += sq((double)r.car.s->chassis().v.z); ++n; } }
  return (float)std::sqrt(s / n) * 1000;
}
bool settles(CarRig& r, float& lean, float& loads) {          // lean [deg]; wheel loads over weight
  r.reset(); r.car.controls.handbrake = 1; r.run(6); float sum = 0; for (int i = 0; i < r.m.wheels.n; ++i) sum += r.car.s->tel.Fz[i];
  const v3 up = rotate(r.car.s->chassis().q, {0, 0, 1}); lean = absf(up.y) * 57.3f; loads = sum / (r.m.totalMass * kGravity); return len(r.car.s->chassis().v) < 0.01f;
}

// Published figures for the class; where there are none (kart, buggy) the band says what such a machine can do. Sources in docs/VALIDATION.md.
struct Band { const char* name; float to, tLo, tHi, from, dLo, dHi; };
const Band kFleet[] = {
  {"kart", 100, 3.0f, 5.5f, 100, 24, 40}, {"bike", 100, 2.8f, 4.0f, 100, 35, 47}, {"buggy", 100, 4.5f, 8.0f, 100, 36, 50},
  {"truck", 60, 4.0f, 9.0f, 96.6f, 40, 71.6f}, {"bus", 60, 9.0f, 20.0f, 96.6f, 40, 85.3f}};
void fleetTest(const Band& b) {
  CarRig r(b.name); CHECK(r.ok); if (!r.ok) return; float lean, loads; CHECK(settles(r, lean, loads));
  METRIC("wheel loads / weight", loads, 0.999, 1.001, ""); METRIC("lean at rest", lean, 0, 0.5, "deg"); METRIC("bobbing at 80 km/h on flat ground", bob(r, 80, 3), 0, 25, "mm/s");
  char n[64]; std::snprintf(n, sizeof n, "0-%.0f km/h", b.to); METRIC(n, r.accelerate(b.to), b.tLo, b.tHi, "s");
  std::snprintf(n, sizeof n, "%.0f-0 km/h", b.from); METRIC(n, r.brake(b.from), b.dLo, b.dHi, "m"); METRIC("lean after braking", absf(rotate(r.car.s->chassis().q, {0, 0, 1}).y) * 57.3f, 0, 5, "deg");
}

void barrierTest(const char* car, float crushLo, float crushHi, float gHi) {
  CarRig r(car); CHECK(r.ok); if (!r.ok) return; Barrier b(r, 56, 0.6f);
  METRIC("crush", b.crush, crushLo, crushHi, "m"); METRIC("peak deceleration, CFC60", b.peak, 10, gHi, "g"); METRIC("restitution", b.rebound, 0.0, 0.35, ""); METRIC("energy unaccounted for", b.error * 100, -2, 2, "%");
}

// A mid-size car in which one thing is replaced.
std::string carWith(const char* front, const char* rear, const char* engine, const char* box, const char* drive, const char* diff) {
  char b[900]; std::snprintf(b, sizeof b, R"({ "format": "shunt-vehicle/1", "name": "test car", "style": "sedan", "mass": 1500, "dimensions": { "length": 4.7, "width": 1.82, "height": 1.44, "wheelbase": 2.75 },
    "front": { "suspension": "%s", "tire": "225/50R17" }, "rear": { "suspension": "%s", "tire": "225/50R17" }, "engine": { "type": "%s", "power": 140 },
    "gearbox": { "type": "%s" }, "drive": "%s", "differentials": { "front": "%s", "rear": "%s" } })", front, rear, engine, box, drive, diff, diff);
  return b;
}
}  // namespace

TEST(fleet, road_kart) { fleetTest(kFleet[0]); }
TEST(fleet, road_bike) { fleetTest(kFleet[1]); }
TEST(fleet, road_buggy) { fleetTest(kFleet[2]); }
TEST(fleet, road_truck) { fleetTest(kFleet[3]); }
TEST(fleet, road_bus) { fleetTest(kFleet[4]); }

// Nothing published to compare with, except that a machine must fold and not bounce, and keep its energy books.
// Metal that folds or is pressed flat gives little back. Heavy and stiff vehicles used to leave the wall with up to three quarters of their speed, because the blow
// was stored in the springs of the contacts. Cars leave a rigid barrier with 0.1 to 0.2 of the speed at 56 km/h and with about 0.3 at 25 km/h.
TEST(fleet, no_vehicle_is_a_rubber_ball) {
  for (const char* car : {"truck", "bus", "crawler", "buggy", "kart", "sedan"}) for (const float kmh : {25.0f, 40.0f}) { float rest = 0; for (const float v : {-1.0f, 0.0f, 1.0f}) { CarRig r(car); rest += Barrier(r, kmh + v, 0.3f).rebound / 3; } char s[64]; std::snprintf(s, sizeof s, "%s at %.0f km/h: restitution", car, kmh); METRIC(s, rest, 0, 0.45, ""); }
}
TEST(fleet, barrier_truck) { barrierTest("truck", 0.4f, 1.1f, 60); }
TEST(fleet, barrier_bus) { barrierTest("bus", 0.6f, 1.8f, 60); }
TEST(fleet, barrier_buggy) { barrierTest("buggy", 0.3f, 0.8f, 80); }
TEST(fleet, barrier_kart) { barrierTest("kart", 0.15f, 0.6f, 130); }
TEST(fleet, barrier_bike) { barrierTest("bike", 0.3f, 1.0f, 130); }

// Every kind of suspension at each end: stands level, keeps its wheels where they belong, corners and stops in a straight line.
static void suspensions(const char* const* list, int n, bool front) {
  float lean = 0, off = 0, toe = 0, corner = 9, drift = 0, shake = 0;
  for (int k = 0; k < n; ++k) {
    CarRig r(front ? carWith(list[k], "multilink", "petrol", "automatic", "rwd", "open") : carWith("macpherson", list[k], "petrol", "automatic", "fwd", "open")); CHECK(r.ok); if (!r.ok) continue;
    float l, loads; if (!settles(r, l, loads)) std::printf("    %s does not come to rest\n", list[k]);
    lean = maxf(lean, l); off = maxf(off, absf(loads - 1)); shake = maxf(shake, bob(r, 80, 1.5f));
    r.reset(60 / 3.6f); r.car.controls.device = kWheel; r.car.controls.throttle = 0.2f; for (float s = 0; s < 1; s += r.dt) { r.car.controls.steer = 0.16f * s; r.step(); } r.run(2);     // into a bend and held there
    const float ay = r.vel().x * r.rate().z / kGravity; corner = minf(corner, ay); if (ay < 0.25f || l > 0.3f) std::printf("    %s: %.2f g in the bend, leans %.2f deg at rest\n", list[k], ay, l);
    r.brake(100); drift = maxf(drift, (float)std::fabs(r.pos().y)); const v3 f = rotate(r.car.s->chassis().q, {1, 0, 0}); toe = maxf(toe, absf(f.y) * 57.3f); CHECK(r.car.s->loose == 0);
  }
  METRIC("wheel loads off the weight by", off * 100, 0, 0.1, "%"); METRIC("lean at rest", lean, 0, 0.3, "deg"); METRIC("bobbing at 80 km/h", shake, 0, 25, "mm/s"); METRIC("least cornering", corner, 0.25, 1, "g");
  METRIC("sideways after 100-0 km/h", drift, 0, 0.6, "m"); METRIC("heading after 100-0 km/h", toe, 0, 3, "deg");
}
TEST(fleet, every_front_suspension) { const char* const l[] = {"macpherson", "double-wishbone", "multilink", "solid-links", "solid-leaf"}; suspensions(l, 5, true); }
TEST(fleet, every_rear_suspension) { const char* const l[] = {"macpherson", "double-wishbone", "multilink", "trailing-arm", "torsion-beam", "solid-links", "solid-leaf", "rigid"}; suspensions(l, 8, false); }

// Every engine, gearbox, drive and differential. The least possible time to 100 km/h is the kinetic energy over the power.
TEST(fleet, every_drivetrain) {
  const char* const engine[] = {"petrol", "diesel", "electric"}; const char* const box[] = {"manual", "automatic", "dual-clutch", "cvt"}; const char* const drive[] = {"fwd", "rwd", "awd"}; const char* const diff[] = {"open", "clutch", "helical", "viscous", "locked", "active"};
  float least = 1e9f, most = 0, books = 0; int k = 0;
  for (int e = 0; e < 3; ++e) for (int g = 0; g < (e == 2 ? 1 : 4); ++g) for (int d = 0; d < 3; ++d, ++k) {
    const char* const df = diff[k % 6]; CarRig r(carWith("macpherson", "multilink", engine[e], e == 2 ? "direct" : box[g], drive[d], df)); CHECK(r.ok); if (!r.ok) continue;
    r.reset(); const double E0 = booked(r.car, r.w), in = r.car.s->led.engine; const float t = r.accelerate(100), ideal = 0.5f * r.m.totalMass * sq(100 / 3.6f) / 140e3f, ratio = t / ideal; (void)in;
    if (t < 0 || ratio < 1.05f || ratio > 2.3f) std::printf("    %s %s %s %s: %.2f s, %.2f of the ideal\n", engine[e], e == 2 ? "direct" : box[g], drive[d], df, t, ratio);
    least = minf(least, ratio); most = maxf(most, t < 0 ? 1e3f : ratio);
    r.reset(); const double E1 = booked(r.car, r.w), work = r.car.s->led.engine; r.car.controls.throttle = 1; r.run(5); r.car.controls.throttle = 0; r.car.controls.brake = 1; r.run(3); (void)E0;
    books = maxf(books, (float)(std::fabs(booked(r.car, r.w) - E1) / maxf((float)(r.car.s->led.engine - work), 1.0f)));
  }
  METRIC("combinations", k, 27, 27, ""); METRIC("quickest to 100 km/h against energy / power", least, 1.05, 2.3, ""); METRIC("slowest", most, 1.05, 2.3, ""); METRIC("energy unaccounted for", books * 100, 0, 2, "% of the engine's work");
}

// Putting a car somewhere, at rest or moving, must not make it lurch.
TEST(fleet, a_placed_car_does_not_lurch) {
  float up = 0, rock = 0; const char* const files[] = {"sedan", "pickup", "truck", "bus", "buggy", "kart", "bike"};
  for (const char* f : files) for (float v : {0.0f, 25.0f}) {
    CarRig r(f); CHECK(r.ok); r.car.place({3, 2, 0}, fromAxisAngle({0, 0, 1}, 0.7f), rotate(fromAxisAngle({0, 0, 1}, 0.7f), {v, 0, 0})); const double z0 = r.pos().z; float a = 0, b = 0; r.car.controls.device = kWheel;
    for (int i = 0; i < 400; ++i) { if (v > 0) r.car.controls.throttle = clampf(0.1f + (v - r.vel().x) * 0.4f, 0, 1); r.step(); a = maxf(a, (float)std::fabs(r.pos().z - z0)); b = maxf(b, absf(r.rate().x)); } if (a > 0.02f || b > 0.1f) std::printf("    %s at %.0f m/s: moves %.1f mm, rolls %.3f rad/s\n", f, v, a * 1e3f, b);
    up = maxf(up, a); rock = maxf(rock, b);
  }
  METRIC("moves up or down by", up * 1000, 0, 25, "mm"); METRIC("rolls with", rock, 0, 0.12, "rad/s");
}
