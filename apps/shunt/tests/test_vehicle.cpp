// Whole-car checks: statics, parking, handling against the bicycle model, road tests.
#include "test.h"
#include "crash_rig.h"
#include <cstring>

static const char* kCars[] = {"sedan", "hatch", "coupe", "pickup"};

TEST(statics, wheel_loads_sum_to_weight) {
  for (const char* c : {"sedan", "hatch", "coupe", "pickup", "kart"}) {
    CarRig r(c); CHECK(r.ok); if (!r.ok) continue; r.reset(); r.run(4);
    double W = 0; for (int i = 0; i < r.m.wheels.n; ++i) W += r.car.s->tel.Fz[i] * (double)r.car.s->tel.patchN[i].z;
    char n[64]; std::snprintf(n, sizeof n, "statics/%s_load_over_weight", c); METRIC(n, W / (r.m.totalMass * kGravity), 0.999, 1.001, "");
  }
}

TEST(statics, parked_on_a_30_percent_grade) {
  for (const char* c : {"sedan", "pickup"}) for (int dir : {1, -1}) {
    CarRig r(c, 400, kAsphalt, 0.30f * dir); float th = std::atan(0.30f * dir);
    r.car.place({0, 0, 0}, fromAxisAngle({0, 1, 0}, -th), {0, 0, 0}); r.car.controls = Controls{}; r.car.controls.handbrake = 1; r.car.controls.gear = 0; r.car.assists.autoReverse = 0;
    r.run(4); d3 p0 = r.pos(); float vmax = 0; double far = 0;
    for (int i = 0; i < 60; ++i) { r.run(1); far = std::max(far, (double)len(tof(r.pos() - p0))); vmax = maxf(vmax, len(r.car.s->chassis().v)); }
    char n[64]; std::snprintf(n, sizeof n, "statics/%s_creep_%s", c, dir > 0 ? "uphill" : "downhill"); METRIC(n, far * 1000, 0, 1, "mm in 60 s");
    std::snprintf(n, sizeof n, "statics/%s_jitter_%s", c, dir > 0 ? "uphill" : "downhill"); METRIC(n, vmax * 1000, 0, 0.5, "mm/s");
  }
}

// Linear single-track model (Milliken & Milliken, Race Car Vehicle Dynamics, ch. 5) with first-order
// tire relaxation. Side force acts behind the wheel centre by the pneumatic trail. Inputs are the steer and
// camber angles the suspension gives the wheels (its kinematics and compliance are not part of that model).
// Every parameter comes from the vehicle's masses and the tire rig, none from a fit.
struct Bicycle {
  double m, I, a, b, Cf, Cr, G, sig, trail, V, v = 0, r = 0, Ff = 0, Fr = 0;
  void step(double df, double dr, double cf, double cr, double dt) {
    double af = (v + a * r) / V - df, ar = (v - b * r) / V - dr;
    Ff += (-Cf * af - G * cf - Ff) * V / sig * dt; Fr += (-Cr * ar - G * cr - Fr) * V / sig * dt;
    v += ((Ff + Fr) / m - V * r) * dt; r += ((a - trail) * Ff - (b + trail) * Fr) / I * dt;
  }
};
static float axleStiffness(const TireDef& d, float Fz, float& relax, float& trail) {
  TireRig r; r.d = d; tireInit(d, r.s, 20); r.steady(Fz, 25, 0.4f * kPi / 180, 0); float f = -r.o.Fy; trail = std::fabs(r.o.Mz / r.o.Fy);
  r.steady(Fz, 25, 0, 0); r.Vx = 25; r.Vy = 25 * 0.4f * kPi / 180; float x = 0; while (-r.o.Fy < 0.632f * f && x < 4) { r.step(); x += 25 * r.dt; } relax = x;
  return f / (0.4f * kPi / 180);
}
static float camberStiffness(const TireDef& d, float Fz) { TireRig r; r.d = d; tireInit(d, r.s, 20); r.steady(Fz, 25, 0, 0, 0.02f); return std::fabs(r.o.Fy) / 0.02f; }
static float wheelCamber(const CarRig& r, int axle) {  // mean lean of the wheels towards the right
  float s = 0; int n = 0; for (auto& w : r.m.wheels) if (w.axle == axle) { s += std::asin(rotate(r.car.carrier[w.carrier].q, {0, 1, 0}).z); ++n; } return s / n;
}
static float wheelAngle(const CarRig& r, int axle) {   // mean road-wheel steer angle relative to the body
  float s = 0; int n = 0; for (auto& w : r.m.wheels) if (w.axle == axle) { v3 a = unrotate(r.car.s->chassis().q, rotate(r.car.carrier[w.carrier].q, {0, 1, 0})); s += std::atan2(-a.x, a.y); ++n; } return s / n;
}

TEST(handling, yaw_response_matches_the_bicycle_model) {
  for (const char* c : kCars) {
    CarRig r(c, 400, kAsphalt, 0, true); r.reset(25); r.car.controls.device = kWheel; r.car.controls.throttle = 0.12f; r.car.assists = Assists{0, 0, 0, 0, 0}; r.run(2);
    Bicycle B; const Model& m = r.m; B.m = m.totalMass; v3 com = m.com * m.mass; for (auto& k : m.carriers) com += k.x * k.mass; com *= 1 / m.totalMass;
    B.I = m.inertia.c2.z + m.mass * sq(m.com.x - com.x); for (auto& k : m.carriers) B.I += k.inertia.z + k.mass * (sq(k.x.x - com.x) + sq(k.x.y));
    B.a = -com.x; B.b = m.wheelbase + com.x; float s1, s2, t1, t2; auto& T = r.car.s->tel;
    B.Cf = 2 * axleStiffness(m.tires[m.wheels[0].tire], 0.5f * (T.Fz[0] + T.Fz[1]), s1, t1); B.Cr = 2 * axleStiffness(m.tires[m.wheels[2].tire], 0.5f * (T.Fz[2] + T.Fz[3]), s2, t2); B.trail = 0.5 * (t1 + t2); B.sig = 0.5 * (s1 + s2); B.V = r.vel().x; B.G = 2 * camberStiffness(m.tires[m.wheels[0].tire], T.Fz[0]);
    float df0 = wheelAngle(r, 0), dr0 = wheelAngle(r, 1); double e2 = 0, n2 = 0, peakC = 0, peakB = 0;
    r.car.controls.steer = 0.7f * kPi / 180 / m.driver.steerLock;       // about 1.5 m/s^2 of cornering
    for (int i = 0; i < 1000; ++i) { r.step(); B.V = r.vel().x; B.step(wheelAngle(r, 0) - df0, wheelAngle(r, 1) - dr0, wheelCamber(r, 0), wheelCamber(r, 1), r.dt); double w = r.rate().z; e2 += sq(w - B.r); n2 += sq(B.r); peakC = std::max(peakC, w); peakB = std::max(peakB, B.r); }
    char n[64]; std::snprintf(n, sizeof n, "handling/%s_yaw_steady_over_bicycle", c); METRIC(n, r.rate().z / B.r, 0.95, 1.05, "");
    std::snprintf(n, sizeof n, "handling/%s_yaw_peak_over_bicycle", c); METRIC(n, peakC / peakB, 0.95, 1.05, "");
    std::snprintf(n, sizeof n, "handling/%s_yaw_history_error", c); METRIC(n, std::sqrt(e2 / n2), 0, 0.05, "rms/rms");
  }
}

struct Band { const char* car; float t100lo, t100hi, brakeLo, brakeHi, gLo, gHi; };
static const Band kBands[] = {   // comparable road-tested cars, sources in docs/VALIDATION.md
    {"sedan", 6.2f, 8.2f, 35, 42, 0.80f, 0.94f}, {"hatch", 5.0f, 6.6f, 33, 39, 0.90f, 1.03f}, {"coupe", 4.8f, 6.2f, 33, 40, 0.83f, 1.00f}, {"pickup", 5.0f, 7.0f, 39, 47, 0.72f, 0.86f}};
static void roadTest(const Band& b) {
  CarRig r(b.car); char n[64];
  std::snprintf(n, sizeof n, "road/%s_0-100", b.car); METRIC(n, r.accelerate(100), b.t100lo, b.t100hi, "s");
  std::snprintf(n, sizeof n, "road/%s_100-0", b.car); METRIC(n, r.brake(100), b.brakeLo, b.brakeHi, "m");
  std::snprintf(n, sizeof n, "road/%s_skidpad", b.car); METRIC(n, r.skidpad(), b.gLo, b.gHi, "g");
}
TEST(road, test_sedan) { roadTest(kBands[0]); }
TEST(road, test_hatch) { roadTest(kBands[1]); }
TEST(road, test_coupe) { roadTest(kBands[2]); }
TEST(road, test_pickup) { roadTest(kBands[3]); }

// A double lane change at the 80 km/h of ISO 3888-1 must be driven cleanly without stability
// control: no cones, no spin, and the car settled again at the end.
static void laneChange(const char* car) {
  CarRig r(car); auto c = r.laneChange(80); char n[64];
  std::snprintf(n, sizeof n, "lane_change/%s_clearance", car); METRIC(n, c.clearance, 0, 0.6, "m");
  std::snprintf(n, sizeof n, "lane_change/%s_rear_slip", car); METRIC(n, c.slip * 57.3f, 0.2, 9, "deg");
  std::snprintf(n, sizeof n, "lane_change/%s_lateral", car); METRIC(n, c.ay, 0.3, 1.05, "g");
}
TEST(handling, double_lane_change_sedan) { laneChange("sedan"); }
TEST(handling, double_lane_change_hatch) { laneChange("hatch"); }
TEST(handling, double_lane_change_coupe) { laneChange("coupe"); }
TEST(handling, double_lane_change_pickup) { laneChange("pickup"); }

TEST(convergence, halving_the_timestep) {
  struct R { float t, b, g, yaw; }; auto run = [](float hz) { CarRig r("sedan", hz); R o; o.t = r.accelerate(100); o.b = r.brake(100); o.g = r.skidpad(); r.reset(22); r.car.controls.device = kWheel; r.car.controls.steer = 0.12f; r.car.controls.throttle = 0.2f; r.run(1.5f); o.yaw = r.rate().z; return o; };
  R a = run(400), b = run(800);
  METRIC("convergence/0-100", std::fabs(a.t / b.t - 1), 0, 0.03, "relative"); METRIC("convergence/100-0", std::fabs(a.b / b.b - 1), 0, 0.03, "relative");
  METRIC("convergence/skidpad", std::fabs(a.g / b.g - 1), 0, 0.03, "relative"); METRIC("convergence/yaw_rate", std::fabs(a.yaw / b.yaw - 1), 0, 0.03, "relative");
}

// What the driver feels: the wheel wants to go straight again, in a corner and more so at a standstill, with a rack or without
// one. Turning the wheels of a parked car takes work, which is on the books. 5 to 15 N m at 0.4 g and 30 to 60 N m when parking is
// what cars without power assistance ask for.
TEST(handling, steering_torque) {
  for (const char* c : {"sedan", "truck", "kart"}) {
    char k[80]; const auto name = [&](const char* what) { std::snprintf(k, sizeof k, "steering/%s_%s", c, what); return k; }; const bool heavy = std::strcmp(c, "truck") == 0;
    CarRig a(c); a.reset(12); a.car.controls.device = kWheel; a.run(0.5f); a.car.controls.steer = 0.15f; a.run(2); METRIC(name("corner"), a.car.s->tel.steerTorque, heavy ? 10 : 2, heavy ? 80 : 20, "N m");
    a.car.controls.steer = -0.15f; a.run(2); METRIC(name("other_corner"), a.car.s->tel.steerTorque, heavy ? -80 : -20, heavy ? -10 : -2, "N m");
    CarRig b(c); b.reset(); Vehicle& v = b.car; v.sleepless = true; b.run(1); const double E = booked(v, b.w), did = v.s->led.steer; v.controls.steer = 0.5f; float most = 0; for (int i = 0; i < 600; ++i) { b.step(); most = std::max(most, v.s->tel.steerTorque); }
    METRIC(name("parking"), most, heavy ? 80 : 20, heavy ? 400 : 80, "N m"); const double work = v.s->led.steer - did; METRIC(name("parking_work"), work, 5, 4000, "J"); METRIC(name("parking_books"), 100 * (booked(v, b.w) - E) / work, -1, 1, "%");
  }
}

TEST(vehicle, file_errors_name_the_field) {
  struct C { const char* js; const char* want; } cases[] = {
      {"{\"mass\": \"heavy\"}", "mass"}, {"{\"masss\": 1200}", "did you mean \"mass\""}, {"{\"front\": {\"suspension\": \"macphersen\"}}", "did you mean \"macpherson\""},
      {"{\"front\": {\"tire\": \"big\"}}", "not a tire size"}, {"{\"mass\": 1200", "line"}, {"{\"mass\": -5}", "outside the usable range"}, {"{\"gearbox\": {\"gears\": [1, 2, 3]}}", "smaller"}};
  for (auto& c : cases) { char buf[2048] = ""; ErrorList e{buf, sizeof buf}; Spec s; bool ok = parseSpec(heapAlloc(), c.js, strlen(c.js), s, e); CHECK(!ok); if (!strstr(buf, c.want)) { std::printf("    %s -> %s\n", c.js, buf); CHECK(false); } }
}
