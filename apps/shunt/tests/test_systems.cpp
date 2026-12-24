// Heat, wear and the electronic assists: what changes over minutes of driving, and what steps in before a wheel lets go.
#include "car_rig.h"
#include "test.h"

// Rubbing heats the surface of the tread at once, flexing and conduction the carcass slowly; what is rubbed off is gone.
TEST(tire, a_burnout_heats_the_tread_first_and_wears_it) {
  TireRig r; for (float& t : r.s.Tsurf) t = 25; r.s.Tcore = r.s.Tgas = 25; r.Vx = 0; r.omega = 80; const float p0 = tirePressure(r.d, r.s, 20);
  for (int i = 0; i < 2000; ++i) r.step(true); const float tread = (r.s.Tsurf[0] + r.s.Tsurf[1] + r.s.Tsurf[2]) / 3, core = r.s.Tcore;
  // Honda S2000, FLIR camera: 19 to over 160 C in under 5 s (Engineering Explained, 2017). Our layer is 1.6 mm deep, so it lags behind its skin.
  METRIC("tread after 5 s of burnout at 25 m/s", tread, 110, 200, "C"); METRIC("carcass after 5 s", core, 25.05, 45, "C"); METRIC("rubber lost", r.s.wear[1] * 1000, 0.005, 0.3, "mm");
  // Then a long fast drive: the carcass and the air warm through, and the pressure follows the gas law.
  r.Vx = 40; r.omega = 40 / r.o.R_e; r.yaw = 0.02f; const float w = r.s.wear[1]; for (int i = 0; i < 400 * 600; ++i) r.step(true); const float p1 = tirePressure(r.d, r.s, 20);
  METRIC("carcass after 10 min at 144 km/h", r.s.Tcore, 45, 110, "C"); METRIC("pressure hot / cold (absolute)", (p1 + 101325) / (p0 + 101325) / ((r.s.Tgas + 273.15f) / 298.15f), 0.98, 1.02, "");
  // Fast, with the slip angle of 0.35 g: ten times harder than ordinary driving, which costs a tire 8 mm in 30,000 to 50,000 km.
  METRIC("wear of that drive", (r.s.wear[1] - w) * 1000 / 24 * 1000, 0.2, 10, "mm per 1000 km");
}

// Ten stops from 180 km/h, one after the other. The first stop's energy is in the discs, tires, air and engine; the last one takes more pedal.
TEST(brakes, repeated_stops_heat_the_discs_until_they_fade) {
  CarRig r("sedan"); auto stop = [&](float pedal) { r.car.controls.throttle = 0; r.car.controls.brake = pedal; r.car.controls.clutch = 1; const float v0 = r.vel().x; float t = 0; while (r.vel().x > 14 && t < 60) { r.step(); t += r.dt; } r.car.controls.brake = 0; return (v0 - r.vel().x) / t; };
  r.reset(50); r.car.controls.device = kWheel; r.car.assists.autoReverse = 0; const PowertrainState& pt = r.car.s->pt; float cold = 0; for (int i = 0; i < 4; ++i) cold += pt.brakeTemp[i] / 4;
  double heat = 0; const float v0 = r.vel().x; const float first = stop(0.45f); for (int i = 0; i < 4; ++i) heat += (pt.brakeTemp[i] - cold) * r.m.power.disc[i]; const double lost = 0.5 * r.m.totalMass * (v0 * v0 - 14.0 * 14.0);
  METRIC("share of the first stop's energy in the discs", heat / lost, 0.6, 0.97, ""); METRIC("front discs after one stop", pt.brakeTemp[0], 130, 420, "C"); 
  float last = 0; for (int k = 0; k < 9; ++k) { r.car.s->origin.x = 0; r.car.controls.clutch = 0; r.car.controls.throttle = 1; float t = 0; while (r.vel().x < 50 && t < 40) { r.step(); t += r.dt; } last = stop(0.45f); }
  METRIC("front discs after ten stops", pt.brakeTemp[0], 450, 900, "C"); METRIC("deceleration of the tenth stop / of the first", last / first, 0.4, 0.93, ""); const float hot = pt.brakeTemp[0];
  r.car.controls.throttle = 0.35f; r.run(120); METRIC("cooled by two minutes of driving", pt.brakeTemp[0] / hot, 0.3, 0.8, "");
}

namespace {
// Full braking from 100 km/h with the wheel turned after 0.6 s: how far the car came to the side by the time it is slow, and how long any wheel stood still.
struct Stop { float aside, locked, slowest; };
Stop panic(float abs, int surface) {
  CarRig r("hatch", 400, surface); r.reset(27.8f); r.car.controls.device = kWheel; r.car.assists = {abs, 0, 0, 0, 0, 1, 1, 0}; r.run(0.3f); r.car.controls.brake = 1; Stop o{0, 0, 1}; float t = 0;
  while (r.vel().x > 4 && t < 20) { r.car.controls.steer = t > 0.6f ? 0.25f : 0; r.step(); t += r.dt; for (int i = 0; i < 4; ++i) { const float u = r.car.tw[i].omega * r.car.tw[i].R_e / maxf(r.vel().x, 1); if (t > 0.3f) { o.slowest = minf(o.slowest, u); o.locked += u < 0.1f ? r.dt / 4 : 0; } } }
  o.aside = (float)r.pos().y; return o;
}
}
TEST(assists, abs_keeps_the_wheels_turning_and_the_car_steerable) {
  for (const int s : {(int)kAsphalt, (int)kAsphaltWet}) {
    const Stop on = panic(1, s), off = panic(0, s); INFO(s == kAsphalt ? "dry" : "wet", 0, "");
    METRIC("time the wheels stood still with ABS", on.locked, 0, 0.05, "s"); METRIC("time they stood still without", off.locked, 0.5, 20, "s"); METRIC("moved aside with ABS", on.aside, 2, 40, "m"); METRIC("moved aside without / with", absf(off.aside) / on.aside, 0, 0.5, "");
  }
}

TEST(assists, traction_control_limits_the_spin_and_stability_control_the_slide) {
  float slip[2], way[2]; for (int k = 0; k < 2; ++k) { CarRig r("coupe", 400, kAsphaltWet); r.reset(); r.car.controls.device = kWheel; r.car.assists = {1, (float)k, 0, 0, 0, 1, 1, 0}; r.car.controls.throttle = 1; slip[k] = 0; for (int i = 0; i < 1600; ++i) { r.step(); if (i > 400) slip[k] += (r.car.tw[2].omega * r.car.tw[2].R_e - r.vel().x) / 1200; } way[k] = (float)r.pos().x; }
  METRIC("mean wheelspin in the wet without", slip[0], 3, 40, "m/s"); METRIC("with / without", slip[1] / slip[0], 0, 0.35, ""); METRIC("distance after 4 s with / without", way[1] / way[0], 1.0, 2.5, "");
  // A flick at 100 km/h that spins the car without help.
  float most[2]; for (int k = 0; k < 2; ++k) { CarRig r("coupe", 400, kAsphaltWet); r.reset(27.8f); r.car.controls.device = kWheel; r.car.assists = {1, 0, (float)k, 0, 0, 1, 1, 0}; r.run(0.5f); most[k] = 0;
    for (float t = 0; t < 5; t += r.dt) { r.car.controls.steer = t < 0.5f ? 0.16f : t < 1.1f ? -0.22f : 0; r.car.controls.throttle = t > 0.4f && t < 1.6f ? 0.6f : 0; r.step(); const v3 v = r.vel(); if (v.x * v.x + v.y * v.y > 25) most[k] = maxf(most[k], absf(std::atan2(v.y, v.x)) * 57.2958f); } }
  METRIC("largest slide without stability control", most[0], 25, 180, "deg"); METRIC("with", most[1], 0, 12, "deg");
}

// Air lets go, the tire runs on its carcass and rim, a hard corner pulls it off the rim, and rubber that has been worn to the cords bursts.
TEST(tire, puncture_debeading_and_worn_through) {
  TireRig r; r.Vx = 20; r.omega = 20 / r.d.R0; for (int i = 0; i < 400; ++i) r.step(true); r.s.flags |= kPuncture; r.s.leak = 1; float t = 0; while (r.s.air > 0.05f && t < 60) { r.step(true); t += r.dt; } METRIC("time to go flat", t, 0.5, 30, "s"); CHECK(!(r.s.flags & kDebeaded));
  r.z = r.d.R0 - 0.06f; r.yaw = 0.15f; for (int i = 0; i < 400; ++i) r.step(true); CHECK(r.s.flags & kDebeaded); CHECK(r.o.Fz > 100);
  TireRig q; q.Vx = 0; q.omega = 60; float worn = 0; while (!(q.s.flags & kPuncture) && worn < 300) { q.step(true); worn += q.dt; } CHECK(q.s.flags & kPuncture); METRIC("burnout until the tire bursts", worn, 10, 300, "s");
}
