// What stands between the player's hands and the car: shaping of keys and sticks, help with catching a slide, the brake that turns
// into reverse, and the rider of a motorcycle.
#include "car_rig.h"
#include "test.h"
using namespace sh;

namespace {
float slipAngle(const CarRig& r) { const v3 v = r.vel(); return fatan2(v.y - r.rate().z * r.m.wheelbase * 0.5f, maxf(v.x, 1.0f)) * 57.29578f; }      // at the middle of the car [deg]
float lean(const CarRig& r) { return -fasin(clampf(rotate(r.car.s->chassis().q, {0, 1, 0}).z, -1, 1)); }                   // to the right [rad]
}  // namespace

// A key is either down or not. Held down at speed it must give a corner near the limit, quickly, and neither plough on nor spin.
TEST(input, a_held_key_corners_near_the_limit) {
  for (const float kmh : {50.0f, 100.0f, 160.0f}) for (const int device : {(int)kKeyboard, (int)kGamepad}) {
    CarRig r("sedan"); CHECK(r.ok); r.reset(kmh / 3.6f); r.car.assists.steerAssist = 1; Controls& c = r.car.controls; c.device = device; c.throttle = 0.25f; r.run(0.5f); c.steer = 1;
    float reach = -1, most = 0, side = 0, ay = 0; for (int i = 0; i < 1600; ++i) { r.step(); const float g = r.car.s->tel.ay / kGravity; most = maxf(most, g); side = maxf(side, absf(slipAngle(r))); if (reach < 0 && g > 0.6f) reach = i * r.dt; if (i >= 1200) ay += g / 400; }
    char n[80]; const char* by = device == kKeyboard ? "key" : "stick"; std::snprintf(n, sizeof n, "%s at %.0f km/h: cornering", by, kmh); METRIC(n, ay, 0.70, 1.0, "g");
    std::snprintf(n, sizeof n, "%s at %.0f km/h: time to 0.6 g", by, kmh); METRIC(n, reach, 0.05, 0.75, "s"); std::snprintf(n, sizeof n, "%s at %.0f km/h: largest slip angle", by, kmh); METRIC(n, side, 0, 9, "deg");
  }
}
// A steering wheel goes straight through.
TEST(input, a_wheel_is_taken_at_its_word) {
  CarRig r("sedan"); r.reset(30); Controls& c = r.car.controls; c.device = kWheel; c.steer = 0.12f; r.run(0.1f); CHECK_NEAR(r.car.s->drv.steer, 0.12f, 1e-6f); c.steer = -0.12f; r.run(0.1f); CHECK_NEAR(r.car.s->drv.steer, -0.12f, 1e-6f);
}
// Power oversteer with every electronic aid off. The player lets go of everything; with help the front wheels follow the slide and the
// car straightens itself, without it the same car goes on turning.
TEST(input, a_slide_can_be_caught) {
  float worst[2], left[2];
  for (int help = 0; help < 2; ++help) {
    CarRig r("coupe"); CHECK(r.ok); r.reset(16); r.car.assists.esc = r.car.assists.tc = 0; r.car.assists.counterSteer = help ? 1.0f : 0.0f; Controls& c = r.car.controls; c.throttle = 0.4f; r.run(0.4f); c.steer = 1; c.throttle = 1; int i = 0;
    while (absf(slipAngle(r)) < 12 && i++ < 2000) r.step();
    c.steer = 0; c.throttle = 0; worst[help] = 0; for (int k = 0; k < 1600; ++k) { r.step(); const v3 v = r.vel(); worst[help] = maxf(worst[help], absf(fatan2(v.y, v.x)) * 57.29578f); } left[help] = absf(slipAngle(r)); CHECK(i < 2000);
  }
  METRIC("largest slide with help", worst[1], 10, 35, "deg"); METRIC("slide left after 4 s with help", left[1], 0, 2, "deg"); INFO("largest slide without", worst[0], "deg"); CHECK(worst[1] < worst[0]);
}
// Holding the brake at a standstill backs up, pressing the throttle stops and goes forward again. Without that aid the brake is a brake.
TEST(input, the_brake_turns_into_reverse_and_back) {
  for (const char* car : {"sedan", "pickup"}) {
    CarRig r(car); r.reset(5); Controls& c = r.car.controls; c.brake = 1; r.run(3.5f); METRIC("backing up", -r.vel().x * 3.6f, 5, 70, "km/h"); CHECK(r.car.s->drv.reversing);
    c.brake = 0; c.throttle = 1; r.run(3.5f); METRIC("going forward again", r.vel().x * 3.6f, 5, 80, "km/h"); CHECK(!r.car.s->drv.reversing);
    r.reset(5); r.car.assists.autoReverse = 0; c.brake = 1; r.run(8); METRIC("speed with the aid off", absf(r.vel().x) * 1000, 0, 1, "mm/s");
  }
}

// A motorcycle in a steady corner leans until weight and centrifugal force pass through the tires: tan(lean) = v * yaw rate / g, and a
// little more because the contact moves round the width of the tires.
TEST(input, a_rider_leans_as_far_as_the_corner_asks) {
  for (const float kmh : {40.0f, 80.0f, 130.0f}) for (const float side : {0.6f, -0.6f}) {
    CarRig r("bike"); CHECK(r.ok); r.reset(kmh / 3.6f); Controls& c = r.car.controls; c.throttle = 0.12f; c.device = kGamepad; r.run(1); c.steer = side; r.run(3); float a = 0, by = 0; for (int i = 0; i < 400; ++i) { r.step(); a += absf(lean(r)) / 400; const v3 v = r.car.s->chassis().v, w = r.car.s->chassis().w; by += fatan(absf(w.z) * std::sqrt(v.x * v.x + v.y * v.y) / kGravity) / 400; }
    char n[80]; std::snprintf(n, sizeof n, "%.0f km/h, %s: lean", kmh, side > 0 ? "left" : "right"); METRIC(n, a * 57.29578f, 15, 55, "deg"); std::snprintf(n, sizeof n, "%.0f km/h, %s: lean over what the corner asks", kmh, side > 0 ? "left" : "right"); METRIC(n, a / by, 1.0, 1.25, "");
    CHECK((r.rate().z > 0) == (side > 0)); c.steer = 0; r.run(3); METRIC("upright again", absf(lean(r)) * 57.29578f, 0, 1, "deg"); CHECK(!r.car.s->drv.down);
  }
}
// Laid flat, the rider is off: nobody balances the machine, holds the throttle or steers. It lies there until it is set up again.
TEST(input, a_fallen_bike_stays_down) {
  CarRig r("bike"); CHECK(r.ok); r.reset(15); Controls& c = r.car.controls; c.throttle = 1; r.run(0.5f); BodyState& b = r.car.s->cl[0].b; b.w = b.w + rotate(b.q, {6, 0, 0});
  for (int i = 0; i < r.m.carriers.n; ++i) { BodyState& k = r.car.carrier[i]; k.w = b.w; k.v = b.v + cross(b.w, k.p - b.p); }
  float fast = 0; for (int i = 0; i < 400 * 8; ++i) { r.step(); if (i > 400) fast = maxf(fast, r.vel().x); } CHECK(r.car.s->drv.down); METRIC("lies at", absf(lean(r)) * 57.29578f, 50, 100, "deg"); METRIC("speed after 8 s of full throttle", len(r.car.s->chassis().v), 0, 1, "m/s"); CHECK(r.car.s->drv.throttle == 0);
  r.reset(15); r.run(1); METRIC("set up again, lean", absf(lean(r)) * 57.29578f, 0, 2, "deg"); CHECK(!r.car.s->drv.down);
}
