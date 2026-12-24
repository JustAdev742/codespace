// Engine, motors, gearboxes and differentials, each looked at by itself in a car on the road.
#include "car_rig.h"
#include "test.h"

static std::string car(const char* engine, const char* gearbox = R"({ "type": "manual" })", const char* more = "") {
  return std::string(R"({ "name": "Test car", "mass": 1400, "dimensions": { "wheelbase": 2.7, "length": 4.5, "width": 1.8, "height": 1.45 }, "drive": "rwd", "engine": )") + engine + ", \"gearbox\": " + gearbox + more + " }";
}
static const char* kPlain = R"({ "type": "petrol", "power": 120, "torque": 210, "redline": 6500, "idle": 800 })";
static const float kRpm = 30 / kPi;
struct Drive : CarRig {
  explicit Drive(const std::string& json, int surface = kAsphalt) : CarRig(json, 400, surface) { if (!ok) { std::printf("    %s\n", error.c_str()); std::abort(); } reset(); car.controls.ignition = 1; }
  float engine() const { return car.s->pt.w[m.power.engine]; }
};

TEST(powertrain, engine_idles_stalls_restarts_and_meets_its_limiter) {
  Drive d(car(kPlain)); d.car.controls.gear = 0; d.run(6); METRIC("idle", d.engine() * kRpm, 760, 840, "rpm");
  d.car.controls.throttle = 1; float top = 0, low = 1e9f; d.run(3); for (int i = 0; i < 800; ++i) { d.step(); top = maxf(top, d.engine()); low = minf(low, d.engine()); }
  METRIC("fastest on the limiter / redline", top * kRpm / 6500, 1.0, 1.05, ""); METRIC("slowest on the limiter / redline", low * kRpm / 6500, 0.90, 1.02, ""); CHECK(d.car.s->pt.eng.health == 1);
  // The clutch let go with the brakes on, by a driver who has to work it alone: it stalls, and starts again in neutral.
  d.car.controls.throttle = 0; d.run(3); d.car.assists.autoClutch = 0; d.car.assists.autoGears = 0; d.car.controls.brake = 1; d.car.controls.clutch = 1; d.car.controls.gear = 1; d.run(1); CHECK(d.car.s->pt.eng.running > 0);
  d.car.controls.clutch = 0; d.run(0.5f); CHECK(d.car.s->pt.eng.running == 0); d.car.controls.clutch = 1; d.run(2); CHECK(d.car.s->pt.eng.running > 0); METRIC("idle after the restart", d.engine() * kRpm, 600, 1100, "rpm");
}

// Second gear by mistake at 180 km/h: the wheels drive the engine far past its red line, the limiter cannot help, and it breaks.
TEST(powertrain, a_missed_shift_ruins_the_engine) {
  Drive d(car(kPlain)); d.car.assists.autoGears = 0; d.car.controls.gear = 5; d.car.place({0, 0, 0}, {}, {50, 0, 0}); d.run(1); const float ok = d.car.s->pt.eng.health;
  d.car.controls.gear = 2; float top = 0; for (int i = 0; i < 800; ++i) { d.step(); top = maxf(top, d.engine()); } CHECK(ok == 1);
  METRIC("engine speed / redline", top * kRpm / 6500, 1.2, 1.9, ""); METRIC("health left", d.car.s->pt.eng.health, 0, 0.95, "");
}

TEST(powertrain, a_turbo_keeps_its_driver_waiting) {
  // From trailing throttle in top gear at 1900 rpm: with the same peak torque, the naturally aspirated engine is there at once.
  const auto pull = [](const char* turbo, float& late, float& full) {
    Drive d(car((std::string(R"({ "type": "petrol", "power": 120, "torque": 230, "redline": 6000, "idle": 800, "turbo": )") + turbo + " }").c_str())); d.car.assists.autoGears = 0; d.car.controls.gear = 4;
    d.car.place({0, 0, 0}, {}, {20, 0, 0}); d.run(3); d.car.controls.throttle = 1; std::vector<float> T; for (int i = 0; i < 400 * 3; ++i) { d.step(); T.push_back(d.car.s->pt.eng.crankTorque); }
    full = T.back(); late = -1; for (size_t i = 0; i < T.size() && late < 0; ++i) if (T[i] > 0.9f * full) late = i / 400.0f;
  };
  float with, without, a, b; pull("true", with, a); pull("false", without, b); METRIC("90 % of the torque after, with turbo", with, 0.3, 2.0, "s"); METRIC("without", without, 0, 0.3, "s"); INFO("torque after 3 s", a, "Nm");
}

// Rear wheels on dry asphalt and on ice. What each kind of differential gets across, against theory: an open one can put down twice what
// the ice holds, a locked one whatever both sides hold, the others something in between.
TEST(powertrain, differentials_share_the_torque_as_they_should) {
  const auto start = [](const char* kind, float& left, float& right, float& spin) {
    CarRig r(car(R"({ "type": "petrol", "power": 60, "torque": 130, "redline": 6500 })", R"({ "type": "manual" })", (std::string(R"(, "differentials": { "rear": ")") + kind + "\" }").c_str()), 400, -1);
    for (int s = 0; s < 2; ++s) { const float y0 = s ? 0.0f : -50.0f, y1 = s ? 50.0f : 0.0f, v[12] = {-50, y0, 0, 500, y0, 0, 500, y1, 0, -50, y1, 0}; const int32_t t[6] = {0, 1, 2, 0, 2, 3}; r.w.addMesh({0, 0, 0}, v, 4, t, 2, nullptr, s ? kAsphalt : kIce); }
    r.reset(); r.car.assists.tc = r.car.assists.esc = 0; r.car.controls.throttle = 0.5f; r.run(1.5f); left = right = spin = 0; const int n = 200;
    for (int i = 0; i < n; ++i) { r.step(); for (int k = 0; k < r.m.wheels.n; ++k) if (r.m.wheels[k].axle == 1) { const TireWork& o = r.car.tw[k]; (r.m.wheels[k].side >= 0 ? left : right) += o.Fx / n; spin = maxf(spin, absf(r.car.s->pt.w[k]) * 0.31f - r.vel().x); } }
    return r.vel().x;
  };
  const char* kinds[] = {"open", "clutch", "helical", "viscous", "locked"}; float L[5], R[5], S[5], v[5];
  for (int i = 0; i < 5; ++i) { v[i] = start(kinds[i], L[i], R[i], S[i]); char name[64]; std::snprintf(name, sizeof name, "%s: dry / icy side", kinds[i]); INFO(name, L[i] / R[i], ""); std::snprintf(name, sizeof name, "%s: speed after 2 s", kinds[i]); INFO(name, v[i], "m/s"); }
  METRIC("open: dry / icy side", L[0] / R[0], 0.9, 1.35, ""); METRIC("helical: dry / icy side", L[2] / R[2], 1.5, 3.2, ""); METRIC("locked: dry / icy side", L[4] / R[4], 4, 30, "");
  CHECK(v[1] > 1.1f * v[0] && v[2] > 1.1f * v[0] && v[3] > 1.1f * v[0] && v[4] > v[1] && v[4] > v[2]); METRIC("spin of the icy wheel, locked / open", S[4] / S[0], 0, 0.7, "");
}

// The converter multiplies torque while the car stands, and its clutch closes on the move.
TEST(powertrain, a_torque_converter_stalls_and_locks_up) {
  Drive d(car(kPlain, R"({ "type": "automatic", "gears": [3.6, 2.1, 1.4, 1.0, 0.8] })")); const Powertrain& P = d.m.power; PowertrainState& S = d.car.s->pt; d.car.assists.tc = 0;
  d.run(2); d.car.controls.brake = 0; d.run(8); METRIC("creeps at idle", d.vel().x, 0.5, 3.5, "m/s");
  d.reset(); d.car.controls.handbrake = 1; d.car.controls.brake = 1; d.run(1); d.car.controls.throttle = 1; d.car.assists.autoReverse = 0; d.run(1.5f); METRIC("stall speed", d.engine() * kRpm, 1900, 2900, "rpm"); METRIC("output / engine torque at stall", S.outTorque / S.eng.crankTorque / 3.6f, 1.6, 2.1, "");
  d.car.controls.handbrake = d.car.controls.brake = 0; d.run(8); d.car.controls.throttle = 0.35f; d.run(6); CHECK(S.gear > 1); METRIC("slip at a steady speed", (S.w[P.engine] / S.w[P.input] - 1) * 100, -0.5, 0.5, "%");
}

// A motor with a battery: constant torque, then constant power, and most of the energy of a lift-off back in the battery.
TEST(powertrain, electric_drive_gives_back_what_it_can) {
  Drive d(car(R"({ "type": "electric", "power": 150, "torque": 310, "redline": 16000, "battery": 60 })", R"({ "type": "direct", "final": 9 })")); const PowertrainState& S = d.car.s->pt; const float J = 60 * 3.6e6f, kg = d.m.mass;
  d.car.controls.throttle = 1; d.run(1); const float T0 = S.eng.crankTorque; float P = 0; while (d.vel().x < 40) { d.step(); P = maxf(P, S.eng.crankTorque * d.engine()); } METRIC("torque at low speed", T0, 290, 312, "Nm"); METRIC("most power", P / 1000, 140, 152, "kW"); METRIC("power at 144 km/h", S.eng.crankTorque * d.engine() / 1000, 140, 152, "kW");
  const float soc = S.soc, v0 = d.vel().x; d.car.controls.throttle = 0; float hard = 0; while (d.vel().x > 5) { d.step(); hard = maxf(hard, -d.car.s->tel.ax); } const float back = (S.soc - soc) * J, had = 0.5f * kg * (v0 * v0 - 25);
  METRIC("energy back in the battery", back / had * 100, 45, 85, "%"); METRIC("deceleration on lifting off", hard / 9.81f, 0.08, 0.35, "g"); d.car.controls.throttle = 0; d.run(12); METRIC("stands still in the end", d.vel().x, -0.02, 0.05, "m/s");
  // An empty battery gives nothing.
  d.car.s->pt.soc = 0.002f; d.car.controls.throttle = 1; d.run(2); METRIC("speed on an empty battery", d.vel().x, -0.05, 0.05, "m/s");
}

TEST(powertrain, a_hybrid_helps_and_recovers) {
  const auto run = [](const char* motor, float& soc0, float& soc1, float& soc2) {
    Drive d(car((std::string(R"({ "type": "petrol", "power": 80, "torque": 140, "redline": 6000)") + motor + " }").c_str(), R"({ "type": "dual-clutch" })")); const PowertrainState& S = d.car.s->pt; soc0 = S.soc; const float t = d.accelerate(100); soc1 = S.soc;
    d.car.controls.throttle = 0; d.run(12); soc2 = S.soc; return t;
  };
  float a, b, c, x; const float plain = run("", x, x, x), with = run(R"(, "hybridPower": 60)", a, b, c); INFO("0-100 km/h without the motor", plain, "s"); METRIC("time with / without the motor", with / plain, 0.5, 0.85, ""); CHECK(b < a - 0.03f); CHECK(c > b + 0.02f);
}

// Stepping on the gas winds up the shafts, and the car surges on them: a few times a second in second gear.
TEST(powertrain, shafts_wind_up_and_the_car_surges) {
  Drive d(car(kPlain)); d.car.assists.autoGears = 0; d.car.assists.tc = 0; d.car.controls.gear = 2; d.car.controls.device = kWheel; d.car.place({0, 0, 0}, {}, {10, 0, 0}); d.run(3); const int c = d.m.power.cDiff[0]; const float slack = d.car.s->pt.cs[c].th;
  d.car.controls.throttle = 0.8f; std::vector<float> th; for (int i = 0; i < 400; ++i) { d.step(); th.push_back(d.car.s->pt.cs[c].th); } float end = 0; for (int i = 300; i < 400; ++i) end += th[i] / 100;
  std::vector<int> peak; for (int i = 1; i < 300; ++i) if (th[i] > th[i - 1] && th[i] >= th[i + 1] && th[i] > end * 1.005f) peak.push_back(i);
  METRIC("twist of the half shafts", (end - slack) * 57.3f, 0.5, 12, "deg"); CHECK(peak.size() >= 2); if (peak.size() >= 2) METRIC("surging", 400.0f / (peak[1] - peak[0]), 2, 14, "Hz"); if (!peak.empty()) METRIC("overshoot", th[peak[0]] / end, 1.02, 1.9, "");
}

// Drive on demand: on ice at one end, the clutch in the middle sends the torque to the other.
TEST(powertrain, a_centre_clutch_finds_the_grip) {
  const auto go = [](const char* drive) { CarRig r(car(kPlain, R"({ "type": "manual" }, "differentials": { "centre": "clutch" })", "").replace(car(kPlain, R"({ "type": "manual" }, "differentials": { "centre": "clutch" })", "").find("\"rwd\""), 5, drive), 400, -1); if (!r.ok) std::printf("    %s\n", r.error.c_str());
    const float v[12] = {-50, -50, 0, -1.2f, -50, 0, -1.2f, 50, 0, -50, 50, 0}, u[12] = {-1.2f, -50, 0, 50, -50, 0, 50, 50, 0, -1.2f, 50, 0}; const int32_t t[6] = {0, 1, 2, 0, 2, 3}; r.w.addMesh({0, 0, 0}, v, 4, t, 2, nullptr, kAsphalt); r.w.addMesh({0, 0, 0}, u, 4, t, 2, nullptr, kIce);
    r.reset(); r.car.controls.throttle = 0.6f; r.run(1); return r.vel().x; };
  const float front = go("\"fwd\""), all = go("\"awd\""); INFO("front-wheel drive with its front wheels on ice", front, "m/s after 1 s"); METRIC("four-wheel / front-wheel drive", all / front, 2, 30, "");
}

// Taken out of drive at speed, a CVT lets go at the ratio its belt has, and reverse stays out until the car has all but stopped.
TEST(powertrain, a_gearbox_taken_out_of_drive_at_speed_lets_go_gently) {
  for (const char* box : {"cvt", "automatic", "dual-clutch", "manual"}) for (const int to : {0, -1}) {
    Drive d(car(kPlain, (std::string(R"({ "type": ")") + box + "\" }").c_str())); d.car.assists.autoGears = 0; d.car.controls.gear = 4; d.car.place({0, 0, 0}, {}, {35, 0, 0}); d.car.controls.throttle = 0.3f; d.run(1);
    d.car.controls.throttle = 0; d.car.controls.gear = to; const int rear = d.m.wheels.n - 1; float slowest = 1, most = 0; for (int i = 0; i < 400; ++i) { const float v = d.vel().x; d.step(); slowest = minf(slowest, d.car.s->pt.w[rear] * d.car.s->Re[rear] / v); most = maxf(most, absf(d.vel().x - v) / d.dt / kGravity); }
    char s[96]; std::snprintf(s, sizeof s, "%s, into %s: slowest driven wheel / road", box, to ? "reverse" : "neutral"); METRIC(s, slowest, 0.97, 1.01, ""); std::snprintf(s, sizeof s, "%s, into %s: strongest braking", box, to ? "reverse" : "neutral"); METRIC(s, most, 0, 0.15, "g"); CHECK(d.car.s->pt.gear == 0);
  }
}
