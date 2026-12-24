#include "driver.h"

namespace sh {

static float approach(float x, float target, float up, float down) {
  float d = target - x;
  float r = absf(target) > absf(x) && target * x >= 0 ? up : down;
  return x + clampf(d, -r, r);
}

void driverStep(const DriverDef& d, const Assists& as, DriverState& s, const Controls& c, const Sensors& in, float dt, DriverOut& o) {
  const float v = absf(in.speed);
  // ---- reverse logic -------------------------------------------------------------
  float thr = clampf(c.throttle, 0, 1), brk = clampf(c.brake, 0, 1);
  int want = c.gear;
  if (as.autoReverse && as.autoGears && c.gear > 0) {
    if (!s.reversing && brk > 0.1f && thr < 0.05f && in.speed < 0.6f) s.reversing = 1;
    if (s.reversing && thr > 0.1f && in.speed > -0.6f) s.reversing = 0;
    if (s.reversing) { want = -1; float t = thr; thr = brk; brk = t; }
  }
  // ---- pedals ----------------------------------------------------------------------
  if (c.device == kKeyboard) {
    s.throttle = approach(s.throttle, thr, 5.5f * dt, 9 * dt);
    s.brake = approach(s.brake, brk, 4.5f * dt, 10 * dt);
  } else { s.throttle = approach(s.throttle, thr, 25 * dt, 25 * dt); s.brake = approach(s.brake, brk, 25 * dt, 25 * dt); }
  s.handbrake = approach(s.handbrake, clampf(c.handbrake, 0, 1), 8 * dt, 12 * dt);

  // ---- steering ----------------------------------------------------------------------
  float target = clampf(c.steer, -1, 1);
  if (d.rider) { ride(d, s, c, in, dt, o); if (s.down) s.throttle = s.brake = s.handbrake = 0; }      // nobody holds the grips of a machine that lies on its side
  else if (d.tracked) {
    // The controls ask for a yaw rate: as much as the unit has, and at speed no more than the friction of the shoes can follow.
    // On the spot the gearbox goes to neutral and the engine to the speed that the turn needs.
    const float shaped = c.device == kGamepad ? target * (0.4f + 0.6f * absf(target)) : target, on = c.device == kKeyboard ? 3.0f : 8.0f, off = c.device == kKeyboard ? 6.0f : 12.0f; s.steer = approach(s.steer, shaped, on * dt, off * dt);
    if (as.autoGears && thr < 0.05f && brk < 0.05f && c.handbrake < 0.05f && absf(s.steer) > 0.05f && v < (s.pivot ? 2.2f : 1.5f)) s.pivot = 1; else s.pivot = 0;
    const float have = maxf(d.turnMost * in.engineW / d.redline, 1e-3f), grip = lerpf(1e3f, 0.4f * d.muSteer * kGravity / maxf(v, 0.5f), as.steerAssist), back = s.gear < 0 && !s.pivot ? -1.0f : 1.0f;
    // Stability control has the unit alone to work with: it asks for more or less than that by what the yaw rate is off.
    const float want = s.steer * back * minf(d.turnMost, grip); o.turn = clampf((want + (v > 2 ? 3 * as.esc * (want - in.yawRate) : 0.0f)) / have, -1, 1);
  }
  else if (c.device == kWheel) {
    // Direct: the driver is the filter. Nobody turns a steering wheel faster than this [rad/s], only a reset or a dropped packet does.
    constexpr float kHands = 25; const float most = kHands / maxf(d.steerLock * d.steerRatio, 0.1f) * dt; s.steer = approach(s.steer, target, most, most);
  } else {
    // Road-wheel angle that puts the front tires near peak grip at this speed:
    // geometric angle for the tightest corner grip allows plus the slip angle.
    float vv = maxf(v, 3.0f);
    float ayMax = d.muSteer * kGravity;
    float ang = d.wheelbase * ayMax / (vv * vv) + 0.115f + d.understeer * ayMax;
    float limit = minf(ang / d.steerLock, 1.0f);
    limit = lerpf(1.0f, limit, as.steerAssist);
    float shaped = c.device == kGamepad ? target * (0.35f + 0.65f * absf(target)) : target;
    float cmd = shaped * limit;
    // Counter-steer help: point the front wheels along the direction of travel.
    if (v > 4 && in.speed > 0) {
      float beta = fatan2(in.vy, in.speed);                  // body slip angle
      float help = clampf(beta - signf(beta) * minf(absf(beta), 0.035f), -0.7f, 0.7f) - 0.10f * clampf(in.yawRate - in.ay / vv, -1.5f, 1.5f) * clampf(absf(beta) * 8, 0, 1);
      cmd = clampf(cmd + as.counterSteer * help / d.steerLock * (1 - 0.35f * absf(shaped)), -1, 1);
    }
    // Hand speed: quick to unwind, slower to wind on, slower still at speed.
    float rate = (c.device == kKeyboard ? 3.6f : 7.0f) / (1 + v * 0.035f);
    float back = (c.device == kKeyboard ? 6.5f : 10.0f) / (1 + v * 0.012f);
    s.steer = approach(s.steer, cmd, rate * dt, back * dt);
  }
  o.steer = s.steer;
  // Wheelie control, as on current sports motorcycles: the throttle follows the load on the front wheel and the pitch rate, so
  // that a little weight stays on the wheel.
  float lift = 0;
  if (d.rider && as.tc > 0) {
    const float light = 0.13f - in.frontLoad + 0.45f * in.pitchRate; s.liftCut = clampf(s.liftCut + 2.5f * light * dt, 0, 0.9f); lift = clampf(s.liftCut + 1.2f * light, 0, 1) * minf(2 * as.tc, 1.0f);
  } else s.liftCut = 0;

  // ---- speed estimate ----------------------------------------------------------------
  // Slowest wheel while driving, fastest while braking; it can only change as fast as
  // the accelerometer says the car does, so locked or spinning wheels do not fool it.
  float wMax = 0, wMin = 1e9f;
  for (int i = 0; i < in.wheels; ++i) { float u = absf(in.wheelSpeed[i]) * in.wheelR[i]; wMax = maxf(wMax, u); wMin = minf(wMin, u); }
  float est = s.brake > 0.02f ? wMax : wMin;
  float dv = in.ax * signf(in.speed) * dt;
  s.vRef = maxf(s.vRef + clampf(est - s.vRef, minf(dv, 0.0f) - 0.4f * dt, maxf(dv, 0.0f) + (s.brake > 0.02f ? 8.0f : 0.6f) * dt), 0.0f);
  if (s.brake <= 0.02f && s.throttle < 0.02f) s.vRef = lerpf(s.vRef, est, minf(10 * dt, 1.0f));

  // ---- ABS -----------------------------------------------------------------------------
  s.absActive = 0;
  for (int i = 0; i < in.wheels; ++i) {
    float slip = 1 - absf(in.wheelSpeed[i]) * in.wheelR[i] / maxf(s.vRef, 0.5f);
    float tgt = 1;
    if (as.abs > 0 && s.brake > 0.05f && s.vRef > 1.8f) {
      float e = (slip - d.slipPeak) / d.slipPeak;            // slip control with a wheel-deceleration lead term
      float lead = 0.015f * ((s.wPrev[i] - absf(in.wheelSpeed[i])) / dt * in.wheelR[i] - absf(in.ax)) / maxf(s.vRef, 6.0f) / d.slipPeak;
      tgt = clampf(1 - 0.9f * (e + clampf(lead, -0.5f, 2.0f)), 0.0f, 1.0f);
      if (slip > d.slipPeak) s.absActive = 1;
      tgt = lerpf(1.0f, tgt, as.abs);
    }
    float up = 6.5f * dt, down = 45 * dt;                    // valve and pump rates
    s.absP[i] += clampf(tgt - s.absP[i], -down, up);
    s.wPrev[i] = absf(in.wheelSpeed[i]);
  }

  s.absHold = s.absActive ? 0.25f : maxf(s.absHold - dt, 0.0f);

  // ---- traction control -------------------------------------------------------------------
  float slipD = 0;
  if (d.tracked) slipD = (0.5f * absf(in.wheelSpeed[0] * in.wheelR[0] + in.wheelSpeed[1] * in.wheelR[1]) - v) / maxf(v, 2.5f);      // a turn makes one track faster than the vehicle
  else for (int i = 0; i < in.wheels; ++i) if (in.driven[i]) slipD = maxf(slipD, (absf(in.wheelSpeed[i]) * in.wheelR[i] - v) / maxf(v, 2.5f));
  // A PI controller on the slip of the fastest driven wheel: it holds the slip instead of chopping the power once it is too high.
  float cut = 0;
  if (as.tc > 0) {
    const float bend = d.rider ? maxf(1 - sq(in.roll / 0.85f), 0.15f) : 1.0f, over = slipD - bend * (d.slipPeak * lerpf(2.4f, 1.0f, as.tc) + 0.6f / maxf(v, 1.5f));
    s.tcHold = clampf(s.tcHold + 6.0f * clampf(over, -0.15f, 0.5f) * dt, 0, 0.95f); cut = clampf(s.tcHold + 3.0f * over, 0, 0.95f);
  } else s.tcHold = 0;
  s.tcCut += clampf(cut - s.tcCut, -12.0f * dt, 30 * dt); s.tcActive = s.tcCut > 0.05f;

  // ---- stability control ---------------------------------------------------------------------
  for (float& b : s.escBrake) b = 0;
  s.escCut = maxf(s.escCut - 3 * dt, 0.0f); s.escActive = 0;
  if (as.esc > 0 && in.speed > 6 && !d.rider && !d.tracked) {
    float delta = s.steer * d.steerLock;
    float ref = in.speed * delta / (d.wheelbase + d.understeer * in.speed * in.speed);
    float cap = 0.95f * d.muSteer * kGravity / in.speed; ref = clampf(ref, -cap, cap);
    float err = in.yawRate - ref, dead = lerpf(0.30f, 0.09f, as.esc);
    float over = 0;                                          // > 0: rotating too much
    if (absf(err) > dead) over = (absf(err) - dead) * (err * in.yawRate > 0 ? 1.0f : -1.0f);
    float slide = absf(in.rearSlip) - lerpf(0.30f, 0.14f, as.esc);
    if (slide > 0 && in.rearSlip * in.yawRate < 0) over = maxf(over, slide * 2);
    float sgn = in.yawRate > 0 ? 1.0f : -1.0f;               // +1 turning left
    if (over > 0) { int outerFront = sgn > 0 ? 1 : 0; s.escBrake[outerFront] = clampf(over * 2.2f * as.esc, 0, 0.8f); s.escCut = maxf(s.escCut, clampf(over * 2.5f, 0, 0.8f)); s.escActive = 1; }
    else if (over < 0 && absf(ref) > absf(in.yawRate)) { int innerRear = ref > 0 ? 2 : 3; s.escBrake[innerRear] = clampf(-over * 1.2f * as.esc, 0, 0.5f); s.escCut = maxf(s.escCut, clampf(-over * 1.2f, 0, 0.5f)); s.escActive = 1; }
  }

  // ---- gears and clutch -------------------------------------------------------------------------
  o.starter = c.ignition && in.engineW < d.idle * 0.6f;
  s.gearHold = maxf(s.gearHold - dt, 0.0f);
  if (!as.autoGears) s.gear = (c.gear < -1) ? -1 : mini(c.gear, d.gears);
  else if (want <= 0) s.gear = want;
  else {
    if (s.gear <= 0) { s.gear = d.startGear; s.gearHold = 0.3f; }
    float up = lerpf(0.42f, 0.95f, clampf(s.throttle * 1.15f, 0, 1)) * d.shiftUp;
    float dn = lerpf(0.20f, 0.58f, clampf(maxf(s.throttle, s.brake * 0.6f), 0, 1)) * d.shiftUp;
    bool sliding = s.tcActive || slipD > 0.25f || (d.rider && absf(in.roll) > 0.35f && in.engineW < 0.97f * d.redline);      // no rider changes up in the middle of a corner
    float turns = in.engineW; if (d.rider) turns = minf(turns, 1.06f * v / d.wheelR * d.ratio[s.gear - 1] * d.final + 8);      // not while the clutch slips
    if (s.gearHold <= 0 && d.gearboxKind != 3 && d.gearboxKind != 4) {
      if (turns > up && s.gear < d.gears && !sliding && s.brake < 0.1f) {
        ++s.gear; s.gearHold = 0.7f; if (d.skipGears) { const float w = in.engineW / d.ratio[s.gear - 2]; while (s.gear < d.gears && w * d.ratio[s.gear] > 1.12f * dn) ++s.gear; }
      }
      else if (in.engineW > d.redline * 0.985f && s.gear < d.gears && sliding && v > 12) { ++s.gear; s.gearHold = 0.7f; }
      // Down only if the engine then stays clear of the next change up: with widely spaced gears it would hunt between two of them.
      else if (in.engineW < dn && s.gear > d.startGear && s.absHold <= 0 && in.engineW * d.ratio[s.gear - 2] < 0.9f * (s.brake > 0.1f ? 0.95f * d.shiftUp : up) * d.ratio[s.gear - 1]) { --s.gear; s.gearHold = 0.45f; }
    }
  }
  if (s.pivot) s.gear = 0;
  o.gear = s.gear;
  float pedal = clampf(c.clutch, 0, 1);
  if (as.autoClutch && d.gearboxKind != 1) {
    // Feed the clutch in as the engine climbs above idle; dip it before stalling.
    float launch = lerpf(d.idle * 1.15f, d.launch, clampf(s.throttle, 0, 1));
    float bite = clampf((in.engineW - d.idle * 0.92f) / maxf(launch - d.idle * 0.92f, 1.0f), 0, 1);
    float roll = clampf((v - 1.5f) * 0.4f, 0, 1);
    float auto_ = 1 - maxf(bite * bite * 0.9f, in.engineW > d.idle * 0.85f ? roll : 0.0f);
    if (d.rider && s.gear == d.startGear) {                             // a rider lets the clutch slip until the wheel has caught up with the engine
      const float wheel = v / d.wheelR * d.ratio[s.gear - 1] * d.final; const bool slips = in.engineW > 1.06f * wheel + 8;
      auto_ = 1 - (slips ? std::sqrt(minf(1.6f * bite, 1.0f) * minf(d.launchGrip * d.ratio[0] / d.ratio[s.gear - 1], 1.0f) * (1 - lift)) : in.engineW > d.idle * 0.85f ? 1.0f : 0.0f);
    }
    if (s.throttle < 0.03f && v < 2.2f) auto_ = 1;
    s.clutch += clampf(auto_ - s.clutch, -4.0f * dt, 14 * dt);
    pedal = maxf(pedal, s.clutch);
  } else s.clutch = 0;
  if (c.handbrake > 0.5f && as.autoClutch && d.gearboxKind != 1 && v > 1) pedal = 1;
  if (s.absHold > 0 && as.autoClutch && d.gearboxKind != 1) pedal = 1;
  o.release = s.absHold > 0;
  o.clutchPedal = pedal;
  o.throttle = s.throttle * (1 - s.tcCut) * (1 - s.escCut) * (1 - lift);
  if (s.pivot) o.throttle = clampf((lerpf(d.idle, 0.8f * d.redline, absf(s.steer)) - in.engineW) * 0.03f, 0, 1);
  o.handbrake = s.handbrake;
  // Tires that hold a leaning machine up have less left for driving and braking. Current motorcycles measure the lean and keep the
  // engine and the brakes within the rest.
  if (d.rider) {
    const float left = std::sqrt(maxf(1 - sq(ftan(minf(maxf(absf(in.roll), absf(s.lean)), 1.2f)) / (0.92f * d.muSteer)), 0.03f)), most = 0.85f * left * d.muSteer * d.mass * kGravity * (1 - 0.8f * d.front) * d.wheelR / maxf(d.torque * d.ratio[maxi(s.gear, 1) - 1] * d.final, 1.0f) + 9 * clampf((left - 0.93f) * 14, 0, 1);
    if (as.tc > 0 && v > 2 && most < 1.4f && as.autoClutch) o.clutchPedal = maxf(o.clutchPedal, 1 - std::sqrt(1.2f * most * d.torque / d.clutchCap));      // and the clutch slips before the tire does
    if (as.tc > 0 && v > 2) o.throttle = minf(o.throttle, lerpf(1, most, minf(2 * as.tc, 1.0f))); if (as.abs > 0 && v > 2) s.brake = minf(s.brake, lerpf(1, 0.9f * left, as.abs) + (left > 0.95f ? 1.0f : 0.0f));
  }
  s.activeDiff = lerpf(s.activeDiff, clampf(slipD * 2 + s.throttle * 0.4f, 0, 1), minf(12 * dt, 1.0f));
  o.activeDiff = s.activeDiff;
  for (int i = 0; i < in.wheels; ++i) {
    float b = s.brake * s.absP[i];
    if (in.corner[i] >= 0) b = maxf(b, s.escBrake[in.corner[i]]);
    o.brake[i] = b;
  }
}

}  // namespace sh
