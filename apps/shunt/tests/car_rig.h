// Loads a vehicle file and drives it through standard road tests.
#pragma once
#include "tire_rig.h"
#include "../core/src/reader.h"
#include <cstdio>
#include <fstream>
#include <sstream>
#include <string>
#ifndef SHUNT_ROOT
#define SHUNT_ROOT "."
#endif

struct CarRig {
  Allocator al = heapAlloc();
  World w{al}; Model m{al}; Vehicle car{al}; Spec spec; float dt = 1.0f / 400; std::string error; bool ok = false;

  explicit CarRig(const std::string& name, float hz = 400, int surface = kAsphalt, float grade = 0, bool bicycleSetup = false) : dt(1 / hz) {
    std::ifstream f(name.find('{') == std::string::npos ? std::string(SHUNT_ROOT) + "/vehicles/" + name + ".json" : ""); std::stringstream ss; ss << f.rdbuf();
    std::string js = name.find('{') == std::string::npos ? ss.str() : name; char buf[4096] = ""; ErrorList e{buf, sizeof buf};
    Doc doc(al); ok = parseSpec(al, js.c_str(), js.size(), spec, e, &doc);
    // The bicycle model has no toe, camber or limited-slip differential, so a car that is
    // compared with it is built without them.
    if (bicycleSetup) { spec.diffF = spec.diffR = 0; for (AxleSpec& a : spec.axle) a.toe = a.camber = 0; }
    ok = ok && generateModel(spec, m, e); error = buf; spec.doc = nullptr;
    if (!ok) { std::fprintf(stderr, "%s: %s\n", name.c_str(), buf); return; }
    if (surface >= 0) addPlane(w, 6000, surface, grade);
    car.init(&m);
  }
  v3 vel() const { return unrotate(car.s->chassis().q, car.s->chassis().v); }        // body frame: forward, left, up
  v3 rate() const { return unrotate(car.s->chassis().q, car.s->chassis().w); }
  d3 pos() const { return car.worldPoint({0, 0, 0}); }
  void step(int n = 1) { while (n--) car.step(w, dt); }
  void run(float t) { step((int)(t / dt + 0.5f)); }
  void reset(float v = 0) { car.place({0, 0, 0}, {}, {v, 0, 0}); car.controls = Controls{}; car.assists = Assists{}; if (v == 0) run(0.5f); }

  // 0 to `kmh` from rest, full throttle, with launch traction control. Timed with the
  // usual 1-foot rollout. Returns seconds, or -1.
  float accelerate(float kmh, float limit = 40) {
    reset(); car.controls.throttle = 1; double x0 = pos().x; float t = 0, roll = -1;
    while (t < limit) { step(); t += dt; if (roll < 0 && pos().x - x0 > 0.305) roll = t; if (vel().x > kmh / 3.6f) return t - roll; }
    return -1;
  }
  // Full braking with ABS from `kmh`; returns metres.
  float brake(float kmh) {
    reset(kmh / 3.6f + 1.0f); car.controls.device = kWheel; car.assists.autoReverse = 0; run(0.3f);
    car.controls.throttle = 0; car.controls.brake = 1; float v0 = kmh / 3.6f; double x0 = 0; bool on = false;
    for (int i = 0; i < 20 / dt; ++i) { step(); float v = vel().x; if (!on && v <= v0) { on = true; x0 = pos().x; } if (v < 0.05f) break; }
    return (float)(pos().x - x0);
  }
  // Largest steady lateral acceleration on a circle of radius R [g]. Speed creeps up while a
  // steering controller holds the radius; stops when the car no longer can.
  float skidpad(float R = 30.5f) {
    reset(8); car.controls.device = kWheel; car.assists.esc = 0; car.assists.tc = 0.3f;
    auto cg = [&] { return car.s->origin + car.s->chassis().p; };   // everything is measured at the centre of mass
    float best = 0, steer = 0, integ = 0, tgt = 8, avg = 0; double cx = cg().x, cy = R;
    for (float t = 0; t < 60; t += dt) {
      tgt += 0.25f * dt * (tgt < 14 ? 3 : 1);
      d3 p = cg(); double dx = p.x - cx, dy = p.y - cy; float r = (float)std::sqrt(dx * dx + dy * dy), v = len(car.s->chassis().v);
      float vr = (float)((dx * car.s->chassis().v.x + dy * car.s->chassis().v.y) / r), e = r - R;
      integ = clampf(integ + (e * 0.05f + vr * 0.03f) * dt, -1, 1);
      steer = clampf(m.wheelbase / R / m.driver.steerLock + integ + e * 0.12f + vr * 0.16f, -0.2f, 1);
      car.controls.steer = steer; float ev = tgt - v; car.controls.throttle = clampf(0.12f + ev * 0.6f, 0, 1); car.controls.brake = 0;
      step(); avg += (v * v / r / kGravity - avg) * dt / 1.0f;
      if (absf(e) < 1.0f && absf(vr) < 0.4f && t > 4) best = maxf(best, avg);
      if (e > 4 || e < -4) break;
    }
    return best;
  }

  // ISO 3888-1 double lane change, driven by a preview steering model with stability control
  // off and the throttle holding speed. Gates are 1.1 w + 0.25, 1.2 w + 0.25 and 1.3 w + 0.25
  // wide, 3.5 m apart. `clearance` is the smallest distance from a corner of the car to a
  // cone line (negative: cones hit).
  struct LaneChange { float clearance = 1e9f, slip = 0, ay = 0, exitSpeed = 0; };
  LaneChange laneChange(float kmh) {
    reset(kmh / 3.6f); car.controls.device = kWheel; car.assists.esc = 0; LaneChange r;
    const float w = spec.width, w1 = 1.1f * w + 0.25f, w2 = 1.2f * w + 0.25f, w3 = 1.3f * w + 0.25f, y2 = w1 * 0.5f + 1.0f + w2 * 0.5f + (3.5f - 1.0f - w1 * 0.5f - w2 * 0.5f);
    struct Gate { float a, b, y, half; } gate[3] = {{0, 15, 0, w1 / 2}, {45, 70, y2, w2 / 2}, {95, 110, 0, w3 / 2}};
    auto s01 = [](float x) { x = clampf(x, 0, 1); return x * x * x * (10 + x * (-15 + 6 * x)); };
    auto path = [&](float x) { return y2 * (s01((x - 13) / 32) - s01((x - 69) / 27)); };
    const float x0 = 25; float v0 = kmh / 3.6f;
    for (float t = 0; t < 14; t += dt) {
      d3 p = car.worldPoint({m.wheelbase * -0.4f, 0, 0}); float x = (float)p.x - x0, v = vel().x; v3 f = rotate(car.s->chassis().q, {1, 0, 0});
      float L = 3 + 0.45f * v, dy = path(x + L) - (float)p.y, dx = L, left = -f.y * dx + f.x * dy, k = 2 * left / (dx * dx + dy * dy);
      car.controls.steer = clampf((m.wheelbase + m.driver.understeer * v * v) * k * 1.12f / m.driver.steerLock, -1, 1);
      car.controls.throttle = clampf(0.15f + (v0 - v) * 0.5f, 0, 1);
      step(); if (x > 120) break;
      float slip = fatan2(vel().y - rate().z * m.wheelbase * 0.5f, maxf(vel().x, 1)); r.slip = maxf(r.slip, absf(slip)); r.ay = maxf(r.ay, absf(rate().z * v) / kGravity); r.exitSpeed = v * 3.6f;
      for (int i = 0; i < 4; ++i) {
        d3 c = car.worldPoint({i & 1 ? spec.frontOverhang : spec.frontOverhang - spec.length, (i & 2 ? 0.5f : -0.5f) * w, 0}); float cx = (float)c.x - x0;
        for (const Gate& g : gate) if (cx > g.a && cx < g.b) r.clearance = minf(r.clearance, g.half - absf((float)c.y - g.y));
      }
    }
    return r;
  }
};
