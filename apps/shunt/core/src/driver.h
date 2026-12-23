// Everything between the player's hands and the car's controls. Two separate
// layers, neither of which ever touches tire or body forces:
//   * input shaping - turns keys, sticks or a wheel into steering, throttle and
//     brake that a real driver could produce;
//   * electronic aids - ABS, traction control, stability control, automatic
//     gearbox and clutch. They read sensors and command actuators.
#pragma once
#include "powertrain.h"

namespace sh {

enum InputDevice : int32_t { kKeyboard = 0, kGamepad = 1, kWheel = 2 };
struct Controls {                // raw player input
  float steer = 0;               // -1 right .. +1 left
  float throttle = 0, brake = 0, handbrake = 0, clutch = 0;   // 0..1
  int32_t gear = 1;              // manual: requested gear; automatic: 1 drive, 0 neutral, -1 reverse
  int32_t device = kKeyboard;
  int32_t ignition = 1;
};
struct Assists {                 // 0 = off, 1 = full
  float abs = 1, tc = 0.5f, esc = 0.5f;
  float steerAssist = 0.7f;      // how strongly key/stick steering is limited to what the front tires can use
  float counterSteer = 0.5f;     // adds steering into a slide for keyboard/gamepad
  int32_t autoGears = 1, autoClutch = 1, autoReverse = 1;     // autoReverse: brake at standstill selects reverse
};
struct DriverDef {
  float steerLock = 0.6f;        // road-wheel angle at full lock [rad]
  float wheelbase = 2.7f;
  float steerRatio = 15;
  float understeer = 0.0025f;    // rad per (m/s^2)
  float muSteer = 1.0f;          // tire friction assumed for the steering limit
  int gears = 6;
  int gearboxKind = 0;
  float idle = 85, redline = 680, shiftUp = 640, launch = 250;  // [rad/s]
  int wheels = 4;
  float wheelR = 0.3f;
  float slipPeak = 0.10f;        // slip ratio ABS and TC aim for
};
struct DriverState {
  float steer;                   // shaped steering, -1..1 of full lock
  float throttle, brake, handbrake, clutch;
  int32_t gear; float gearHold;
  float absP[kMaxWheels];        // ABS pressure modulation 0..1
  float wPrev[kMaxWheels];       // wheel speeds one step ago [rad/s]
  float tcCut, tcHold, escCut;   // throttle taken away 0..1; tcHold: its integral part
  float escBrake[4];             // extra brake request per corner 0..1
  float activeDiff, absHold;
  float vRef;                    // speed estimate from wheel sensors and accelerometer
  int32_t absActive, tcActive, escActive, reversing;
};
struct Sensors {
  float speed;                   // longitudinal speed [m/s]
  float vy, yawRate, ay, ax;     // body-frame lateral velocity, yaw rate, accelerations
  float rearSlip;                // rear axle slip angle [rad]
  const float* wheelSpeed;       // [rad/s]
  const float* wheelR;           // rolling radii [m]
  float engineW;
  int wheels;
  const int8_t* corner;          // 0 FL 1 FR 2 RL 3 RR for stability control
  const int8_t* driven;
};
struct DriverOut {
  float steer = 0;               // -1..1 of rack travel
  float throttle = 0, clutchPedal = 0; int gear = 0; bool starter = false;
  float brake[kMaxWheels] = {};  // fraction of full pressure per wheel
  float handbrake = 0, activeDiff = 0;
  bool release = false;          // ask the driveline to open its clutches (ABS working)
};

void driverStep(const DriverDef&, const Assists&, DriverState&, const Controls&, const Sensors&, float dt, DriverOut&);

}  // namespace sh
