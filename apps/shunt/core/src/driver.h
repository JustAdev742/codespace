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
// How to steer a motorcycle at one speed: steady cornering per tan(lean) (sideways speed, yaw rate, steer angle) and the gains on
// what differs from it (sideways speed, yaw rate, lean, lean rate). See rider.cpp.
struct RiderGain { float v, k[4], steady[3]; };
constexpr int kRiderSpeeds = 10;
struct RiderBike { double m, h, a, b, Ix, Iz, spin; };        // mass, height of its centre, distance to the front and rear axle, inertia about the centre, angular momentum of the wheels per m/s
struct DriverDef {
  float steerLock = 0.6f;        // road-wheel angle at full lock [rad]
  float wheelbase = 2.7f;
  float steerRatio = 15;
  float understeer = 0.0025f;    // rad per (m/s^2)
  float muSteer = 1.0f;          // tire friction assumed for the steering limit
  int gears = 6, startGear = 1, skipGears = 0;                   // skipGears: changes up by more than one gear when the engine can take it (trucks)
  float ratio[kMaxGears] = {}, final = 4;
  int gearboxKind = 0;
  float idle = 85, redline = 680, shiftUp = 640, launch = 250;  // [rad/s]
  int wheels = 4;
  float wheelR = 0.3f;
  float slipPeak = 0.10f;        // slip ratio ABS and TC aim for
  int32_t tracked = 0; float gauge = 2, turnMost = 1;             // steers by driving its tracks at different speeds; turnMost: yaw rate that the steering unit asks for with the engine at the redline [rad/s]
  int32_t rider = 0;             // single-track vehicle: somebody has to keep it upright
  float cgHeight = 0.6f, mass = 275, rake = 0.42f, front = 0.5f, torque = 100, clutchCap = 175; RiderGain ride[kRiderSpeeds] = {};
  float launchGrip = 0.5f;       // share of what the clutch can carry that just keeps the front wheel down when pulling away in first gear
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
  float lean, leanRate, liftCut; // rider: lean asked for [rad] and its rate; throttle taken away to keep the front wheel down (its integral part)
  int32_t down;                  // the rider has come off
  int32_t pivot;                 // a tracked vehicle turns on the spot, out of gear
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
  float roll = 0, rollRate = 0;  // lean to the left against gravity [rad], [rad/s]
  float frontLoad = 1;           // suspension sensor: load on the front wheel over its load at rest
  float pitchRate = 0;           // nose up [rad/s]
};
struct DriverOut {
  float steer = 0;               // -1..1 of rack travel
  float throttle = 0, clutchPedal = 0; int gear = 0; bool starter = false;
  float brake[kMaxWheels] = {};  // fraction of full pressure per wheel
  float handbrake = 0, activeDiff = 0;
  float turn = 0;                // stroke of the steering unit of a tracked vehicle, -1..1
  float balance = 0;             // moment with which a rider steadies the machine at walking pace, towards the left [N m]
  bool release = false;          // ask the driveline to open its clutches (ABS working)
};

void trainRider(DriverDef& d, const RiderBike& q);
RiderGain riderAt(const DriverDef& d, float v);
void ride(const DriverDef& d, DriverState& s, const Controls& c, const Sensors& in, float dt, DriverOut& o);
void driverStep(const DriverDef&, const Assists&, DriverState&, const Controls&, const Sensors&, float dt, DriverOut&);

}  // namespace sh
