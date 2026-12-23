// Powertrain: a network of rotating inertias joined by torsional couplings.
//
// Every connection - clutch, gear mesh, shaft, differential, brake, rolling
// resistance - is the same primitive: a torsional spring-damper acting on a
// weighted sum of node speeds, with an optional torque capacity. Below capacity
// it holds like a shaft; at capacity it slips like a clutch. All nodes and
// couplings are solved together, implicitly, with an active-set loop deciding
// which couplings slip, so a locked differential, a grabbing clutch or a brake
// holding a car on a hill are all stable at large time steps.
#pragma once
#include "mem.h"

namespace sh {

constexpr int kMaxWheels = 18;
constexpr int kMaxDriveNodes = 28;      // wheels + engine, gearbox, propshafts, cages, motors
constexpr int kMaxCouplings = 64;
constexpr int kMaxGears = 18;

enum CouplingKind : int16_t {
  kShaft, kClutch, kGearMesh, kDiff, kLsd, kBrake, kRolling, kParking, kConverterLock, kMotorMesh
};
struct Coupling {
  int16_t n[3] = {-1, -1, -1};          // node indices, -1 unused
  int16_t kind = kShaft;
  float g[3] = {0, 0, 0};               // weights: rate = sum g_i w_i
  float k = 0, c = 0;                   // stiffness [N m/rad], damping [N m s/rad]
  float cap = 1e30f;                    // torque capacity [N m]
  float breakTorque = 1e30f;            // fails permanently above this
  int16_t wheel = -1;                   // brakes: the wheel whose carrier takes the reaction
  int16_t at[3] = {0, 0, 0};            // housing in which each node reacts,
  v3 ax[3];                             // about this axis (see Housings)
  int16_t axle = -1;
};
struct CouplingState { float th; float tau; int32_t flags; };  // twist, last torque; bit0 slipping, bit1 broken

struct DriveNode {
  float J = 1;                          // inertia [kg m^2]
  v3 axis{0, 1, 0};                     // spin axis in the axes of the housing
  float bearing = 0;                    // viscous drag [N m s/rad]
};

// Torque tables are sampled at equal speed intervals.
struct EngineDef {
  static constexpr int kN = 16;
  int kind = 0;                         // 0 none, 1 combustion, 2 electric
  float J = 0.16f;
  float idle = 85, redline = 680, limiter = 690;       // [rad/s]
  float torque[kN] = {};                // full load, from 0 to redline*1.1 [N m]
  float fric0 = 14, fric1 = 0.03f, fric2 = 5e-5f;       // pumping+friction torque a+bw+cw^2
  // Forced induction: torque[] is with full boost; without boost it falls by boostShare.
  float boostShare = 0, spool = 0.45f, boostFrom = 190; // fraction, time constant [s], speed for full boost [rad/s]
  // Electric
  float power = 0, maxTorque = 0, regen = 0.35f;        // [W], [N m], fraction
  float heat = 1.0f, mass = 150;
};
struct GearboxDef {
  int kind = 0;                         // 0 manual, 1 automatic (converter), 2 dual clutch, 3 cvt, 4 direct
  int gears = 6;
  float ratio[kMaxGears] = {3.6f, 2.1f, 1.45f, 1.1f, 0.9f, 0.75f};
  float reverse = -3.4f;
  float shiftTime = 0.25f;
  float J = 0.02f;
  float clutchCap = 420;                // clutch capacity [N m]
  float converterK = 0;                 // converter capacity factor: pump torque = K w^2 at stall
  float stallRatio = 1.9f;              // converter torque ratio at stall
  float cvtMin = 0.42f, cvtMax = 2.6f;
  float eff = 0.97f;
};
struct AxleDrive {                      // one driven axle
  int left = -1, right = -1;            // wheel indices (right = -1: single wheel)
  float ratio = 3.9f;                   // final drive
  int diff = 0;                         // 0 open, 1 clutch LSD, 2 helical, 3 viscous, 4 locked, 5 active
  float preload = 40, lock = 0.3f, visc = 60, bias = 2.5f;
  float shaftK = 9000, shaftC = 45, shaftBreak = 6000;
  int ownMotor = 0;                     // driven by its own electric motor instead of the gearbox
  EngineDef motor;
};
struct PowertrainDef {
  EngineDef engine;
  GearboxDef box;
  int axles = 0; AxleDrive axle[8];
  int centre = 0;                       // 0 rigid, 1 open/planetary, 2 clutch (on demand), 3 viscous, 4 locked
  float centreSplit = 0.5f;             // front share for an open centre differential
  float centreCap = 800, centreVisc = 90;
  v3 crankAxis{1, 0, 0};                // longitudinal or transverse engine
  float battery = 0;                    // capacity [J], 0 = none
  int hybridMotor = 0; EngineDef hybrid;// motor on the gearbox input
  float coolerUA = 900;                 // radiator conductance per sqrt(m/s) [W/K]
  float fuelTank = 50;                  // [kg]
};

struct EngineState {
  float throttle, boost, limiterCut, coolant, oil, health, coolantMass, crankTorque, running, idleI;
  float overRev;
};
struct PowertrainState {
  float w[kMaxDriveNodes];
  CouplingState cs[kMaxCouplings];
  EngineState eng;
  int32_t gear, target, gearPrev;       // current, requested; -1 reverse, 0 neutral
  float shiftT, clutch;                 // shift timer; clutch engagement 0 open .. 1 closed
  float cvt, soc, motorTemp, fuel;
  float brakeTemp[kMaxWheels];
  float lastShift, stallT;
  float outTorque;                      // at the gearbox output, for telemetry
  float centreLock;                     // commanded by a controller, 0..1
  uint32_t cut;                         // bit per wheel whose driveshaft is broken
};

struct WheelLoad {                      // what the tires hand to the driveline each step
  float T0 = 0;                         // ground torque on the wheel at its current speed
  float dT = 0;                         // -dT/dw
  float roll = 0;                       // rolling resistance capacity
  float brake = 0;                      // brake capacity commanded [N m]
  float J = 1;
};
struct PowerCommand {
  float throttle = 0, clutchPedal = 0;  // 0..1
  int gear = 0;                         // requested gear
  bool ignition = true, starter = false;
  float activeDiff = 0;                 // 0..1 for active differentials
  bool release = false;                 // ABS is working: open lock-up and centre clutches so wheels can recover
};

// What carries the driveline: housing 0 is engine and gearbox, 1 + i the differential (and motor) of axle i, and each brake sits
// on a wheel carrier. Shaft speeds count from the world, so gears, clutches and brakes see them relative to their housing, and
// the torque they pass on pushes back on it. In: how fast the housings turn; out: the torque on them, both in their own axes.
struct Housings { v3 rate[1 + 8]; float hub[kMaxWheels] = {}; v3 torque[1 + 8]; float brake[kMaxWheels] = {}; };

struct Powertrain {
  PowertrainDef def;
  int nWheels = 0, nNodes = 0, nCoup = 0;
  int engine = -1, input = -1, output = -1; // node ids
  int cage[8], motorNode[8], hybridNode = -1;
  int cClutch = -1, cGearA = -1, cGearB = -1, cLock = -1; // couplings
  int cHybrid = -1, cCentre = -1;
  int cDiff[8], cLsd[8], cProp[8], cBrake[kMaxWheels], cRoll[kMaxWheels];
  DriveNode node[kMaxDriveNodes];
  Coupling coup[kMaxCouplings];
  int driven[kMaxDriveNodes], nDriven = 0;  // nodes solved as one coupled system
  int freeWheel[kMaxWheels], nFree = 0;     // undriven wheels, solved one by one
  int coupList[kMaxCouplings], nCoupList = 0;
  float disc[kMaxWheels];               // heat capacity of each brake [J/K]
  int8_t twin[kMaxWheels];              // the wheel that this one is bolted to (dual tires), -1: turns on its own

  void build(const PowertrainDef& d, int wheels, const float* wheelJ, const int8_t* twins = nullptr);
  void init(PowertrainState& s, float ambient) const;
  // Matches every shaft and the engine to wheels already turning (a rolling start). Returns the gear.
  int rolling(PowertrainState& s) const;
  // Advances all rotating parts by dt.
  void step(PowertrainState& s, const PowerCommand& cmd, const WheelLoad* wl, float dt, float airSpeed, float ambient,
            Housings& housings, float& power, double* heatLoss) const;
  float engineTorque(const PowertrainState& s, float w, float throttle, float& slope) const;
  // Weight of node k in a coupling, and the coupling's stiffness and damping. With one driveshaft of an axle broken, its
  // differential hands the other wheel only what its clutches or its lock can carry.
  int cutWheel(const PowertrainState& s, const Coupling& c) const { if (c.kind != kDiff || !s.cut) return 0; for (int k = 1; k < 3; ++k) if (c.n[k] >= 0 && s.cut >> c.n[k] & 1) return k; return 0; }
  float weight(const PowertrainState& s, const Coupling& c, int k) const { const int gone = cutWheel(s, c); return !gone || !k ? c.g[k] : k == gone ? 0.0f : 2 * c.g[k]; }
  float stiffness(const PowertrainState& s, int c) const { return cutWheel(s, coup[c]) ? 0.5f * coup[c].k : coup[c].k; }
  float ratioOf(int gear) const { return gear == 0 ? 0 : (gear < 0 ? def.box.reverse : def.box.ratio[gear - 1]); }
};

float engineCurve(const EngineDef& e, float w);   // full-load torque at speed w

}  // namespace sh
