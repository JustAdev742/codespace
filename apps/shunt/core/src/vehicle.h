// Vehicle model (immutable, shared by every instance of a car) and vehicle
// instance (state plus the step function).
//
// Frames: x forward, y left, z up, right-handed. Model coordinates have their
// origin on the ground below the middle of the front axle. World positions are
// float relative to a per-vehicle double origin that follows the car.
//
// One linearly implicit midpoint step solves everything that is stiff together:
//     (2M/dt + D + K dt/2) y = F(x + v dt/2, v),   v' = v + 2y,  x' = x + (v+y) dt
// where y is the mid-step velocity change of the chassis and the wheel carriers.
// For linear forces this is the implicit midpoint rule: unconditionally stable
// and without numerical damping.
#pragma once
#include "blocksolver.h"
#include "driver.h"
#include "powertrain.h"
#include "tire.h"

namespace sh {

// A point fixed to a body: -1 is the main chassis, 0.. are wheel carriers.
struct Attach { int32_t body = -1; v3 r; };   // r: model coordinates for the chassis, carrier-relative otherwise

struct LinkDef {            // rod with a bushing at each end; carries axial load only
  Attach a, b;
  float k = 2e7f, c = 2e4f;
  float yield = 6e4f;       // buckles or stretches permanently above this [N]
  float breakStrain = 0.12f;// relative length change at which it snaps
  int32_t rack = -1;        // steered axle whose rack moves end a, -1 none
  int32_t corner = -1;
};
struct SliderDef {          // point `a` must stay on an axis fixed in body b (strut, fork)
  Attach a; int32_t body; v3 p, axis; // axis point and direction, carrier-relative
  float k = 1.2e7f, c = 1.5e4f; int32_t corner = -1;
};
struct BushDef {            // elastic joint: three translational springs, optional rotational
  Attach a, b; v3 k, c;     // chassis axes [N/m], [N s/m]
  v3 kr, cr;                // [N m/rad], [N m s/rad]
  int32_t corner = -1;
};
struct StrutDef {           // spring, damper and stops on one axis
  Attach a, b;
  float k = 25e3f, k2 = 0;  // spring rate and its growth per metre of bump
  float free = 0;           // length at which the spring carries nothing [m]
  float rest = 0;           // design length
  float bumpLow = 1500, bumpHigh = 700, rebLow = 2600, rebHigh = 1500, knee = 0.12f;  // damper slopes [N s/m] below/above knee speed [m/s]
  float bumpGap = 0.07f, droopGap = 0.09f, kStop = 150e3f;  // travel to the stops [m], stop stiffness
  int32_t corner = -1;
};
struct ArbDef { Attach aL, aR, bL, bR; float k = 20e3f; int32_t axle = 0; };  // anti-roll bar, rate at the wheel links [N/m]
struct CarrierDef {
  v3 x; float mass = 45; v3 inertia{1, 1, 1};   // includes wheel (inertia about the axle: non-rotating parts only)
};
struct WheelDef {
  int32_t carrier = 0, corner = -1, axle = 0;
  v3 r;                     // hub centre relative to the carrier
  v3 axis{0, 1, 0};         // spin axis in the carrier frame at rest (static toe and camber)
  float side = 1;           // +1 left, -1 right, 0 centre
  int32_t tire = 0;
  float J = 1.1f;           // spin inertia of wheel, tire and disc
  float brakeMax = 2500, handbrakeMax = 0;     // [N m]
  float steerRatio = 0;     // kinematic steering (solid axle, kart, trailer): fraction of lock, 0 none
};
struct SteerAxle { float lockTravel = 0.08f; float ks = 9e5f; float armRatio = 0.14f; v3 dir{0, 1, 0}; };  // rack

struct AeroDef { float cdA = 0.65f, clFront = 0.02f, clRear = 0.02f; v3 cop{-1.3f, 0, 0.6f}; float csA = 2.2f; float xF = 0, xR = -2.7f; };

struct Model {
  Allocator al;
  char name[48] = "vehicle";
  float mass = 1400; v3 com{-1.2f, 0, 0.5f}; m3 inertia;   // chassis (sprung) body, about its centre of mass
  Array<CarrierDef> carriers; Array<WheelDef> wheels; Array<TireDef> tires;
  Array<LinkDef> links; Array<SliderDef> sliders; Array<BushDef> bushes; Array<StrutDef> struts; Array<ArbDef> arbs;
  Array<v3> hull;                                          // chassis contact points
  int steerAxles = 0; SteerAxle steer[4];
  AeroDef aero; DriverDef driver; PowertrainDef pt; Powertrain power;
  v3 boundsLo{-4, -1, 0}, boundsHi{1, 1, 1.5f};
  float totalMass = 0, wheelbase = 2.7f;
  explicit Model(const Allocator& a) : al(a), carriers(&al), wheels(&al), tires(&al), links(&al), sliders(&al), bushes(&al), struts(&al), arbs(&al), hull(&al) {}
};

struct BodyState { v3 p; quat q; v3 v, w; };               // position relative to the vehicle origin

struct Ledger {                                            // cumulative energy bookkeeping [J]
  double engine = 0, tireSlip = 0, brake = 0, damper = 0, bushing = 0, aero = 0, contactFriction = 0, contactDamping = 0, plastic = 0, fracture = 0, projection = 0;
};

struct Telemetry {                                         // refreshed every step
  float Fz[kMaxWheels], Fx[kMaxWheels], Fy[kMaxWheels], Mz[kMaxWheels];
  float slipX[kMaxWheels], slipY[kMaxWheels];              // patch sliding speeds [m/s]
  float slipAngle[kMaxWheels], slipRatio[kMaxWheels];
  float compression[kMaxWheels];                           // suspension travel from design height [m]
  float slidePower[kMaxWheels];
  uint8_t surface[kMaxWheels], onGround[kMaxWheels];
  v3 patch[kMaxWheels], patchN[kMaxWheels];
  float steerTorque;                                       // at the steering wheel [N m]
  float power, ax, ay, az;                                 // crank power [W]; body-frame proper acceleration [m/s^2]
  float contactForce;                                      // body contact force this step [N]
  int32_t contacts;
  v3 contactPoint;
};

struct VehicleState {                                      // one memcpy-able block
  d3 origin;
  double time;
  BodyState body;                                          // chassis: p is its centre of mass
  float omegaSteer;
  float rack[4], rackForce[4];
  PowertrainState pt;
  DriverState drv;
  Ledger led;
  Telemetry tel;
  v3 accel;
  float spin[kMaxWheels], Re[kMaxWheels];                  // wheel rotation angle; rolling radius last step
  v3 steered[kMaxWheels];                                  // axle direction in the carrier frame, with kinematic steering
  int32_t asleepSteps;
};
struct BodyPush { int32_t body; v3 f, t; };                // impulse and angular impulse on a host body, world axes
struct LinkState { float L0; int32_t broken; };
struct StrutState { int32_t broken; float free; };

struct Vehicle {
  Allocator al;
  const Model* m = nullptr;
  char* blob = nullptr; size_t blobSize = 0;               // everything that a snapshot copies
  VehicleState* s = nullptr;
  BodyState* carrier = nullptr;
  TireState* tire = nullptr;
  LinkState* link = nullptr;
  StrutState* strut = nullptr;
  int32_t* sliderBroken = nullptr; int32_t* bushBroken = nullptr;
  uint8_t* hullIn = nullptr;                               // contact point was touching last step

  // Scratch, rebuilt every step or cached (never affects results).
  BlockSys sys;
  Array<TireWork> tw;
  TriSoup* soup = nullptr;                                 // triangles around the car
  d3 soupC; v3 soupH{-1, -1, -1};
  Controls controls; Assists assists;
  static constexpr int kMaxPush = 96;
  BodyPush push[kMaxPush]; int nPush = 0;                  // reactions on moving bodies, merged by the world after the step

  Vehicle(const Allocator& a) : al(a), tw(&al) {}
  ~Vehicle();
  void init(const Model* model);
  void place(d3 pos, quat rot, v3 vel);                    // pos: model origin (ground point under the front axle)
  void step(const World& w, float dt);
  void restored() { soupH = {-1, -1, -1}; nPush = 0; }     // call after the blob was overwritten
  v3 wheelAxis(int i) const { return s->steered[i]; }
  void bodyPose(int b, v3& p, quat& q) const;              // b = -1 chassis (p = centre of mass)
  v3 modelPoint(v3 X) const { return s->body.p + rotate(s->body.q, X - m->com); }
  d3 worldPoint(v3 X) const { return s->origin + modelPoint(X); }
  uint64_t hash() const;
  double kinetic() const;
  double potential(v3 gravity) const;                      // gravity (from world height 0) plus springs, bushings, shafts and tires
};

// Tunes spring free lengths so the car sits at its design height on flat ground.
void settleModel(Model& m);

}  // namespace sh
