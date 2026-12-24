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
#include "contact.h"
#include "impact.h"
#include "driver.h"
#include "flex.h"
#include "powertrain.h"
#include "structure.h"
#include "tire.h"

namespace sh {

// A point fixed to a body: -1 is the main chassis, 0.. are wheel carriers.
struct Attach { int32_t body = -1; v3 r; int32_t node = -1; };   // r: model coordinates for the chassis, carrier-relative otherwise; node: structure node that holds a chassis point

struct PartName { const char* name = ""; int16_t axle = 0, side = 0; };   // as in the "overrides" of a vehicle file; side: 1 left, -1 right, 0 middle
struct LinkDef {            // rod with a bushing at each end; carries axial load only
  Attach a, b;
  float k = 2e7f, c = 2e4f;
  float yield = 6e4f;       // buckles or stretches permanently above this [N]
  float breakStrain = 0.12f;// relative length change at which it snaps
  int32_t rack = -1;        // steered axle whose rack moves end a, -1 none
  int32_t corner = -1; PartName part;
};
struct SliderDef {          // point `a` must stay on an axis fixed in body b (strut, fork)
  Attach a; int32_t body; v3 p, axis; // axis point and direction, carrier-relative
  float k = 1.2e7f, c = 1.5e4f; int32_t corner = -1;
  float yield = 5e4f, room = 0.09f;   // sideways force that bends the strut [N], and how far it can bend before it breaks [m]
  PartName part;
};
struct BushDef {            // elastic joint: three translational springs, optional rotational
  Attach a, b; v3 k, c;     // chassis axes [N/m], [N s/m]
  v3 kr, cr;                // [N m/rad], [N m s/rad]
  int32_t corner = -1;
  float yield = 6e4f, yieldTurn = 6e3f, room = 0.05f, roomTurn = 0.45f;   // force [N] and moment [N m] at which its bracket gives way; displacement [m] and angle that tear it
  PartName part;
};
struct StrutDef {           // spring, damper and stops on one axis
  Attach a, b;
  float k = 25e3f, k2 = 0;  // spring rate and its growth per metre of bump
  float free = 0;           // length at which the spring carries nothing [m]
  float rest = 0;           // design length
  float bumpLow = 1500, bumpHigh = 700, rebLow = 2600, rebHigh = 1500, knee = 0.12f;  // damper slopes [N s/m] below/above knee speed [m/s]
  float bumpGap = 0.07f, droopGap = 0.09f, kStop = 150e3f;  // travel to the stops [m], stop stiffness
  float breakForce = 9e4f;  // [N]
  float laden = 0;          // an air spring raises its seat by this much for the full load on the hitch [m]
  int32_t corner = -1;
  int32_t air = -1;         // axle whose air springs keep the ride height, -1 for steel springs
  PartName part;
};
struct ArbDef { Attach aL, aR, bL, bR; float k = 20e3f; int32_t axle = 0; PartName part; };  // anti-roll bar, rate at the wheel links [N/m]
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
  v3 pin{0, 0, 1};          // axis it steers about with steerRatio, in the carrier frame
  float steerRatio = 0;     // steering without a rack (solid axle, fork, kart, trailer): fraction of lock, 0 none
  float steerMost = 0;      // moment about the pin that the steering can hold or push with [N m]
};
struct SteerAxle { float lockTravel = 0.08f; float ks = 9e5f; float armRatio = 0.14f; v3 dir{0, 1, 0}; int32_t axle = 0; };  // rack

struct HitchDef {           // half of a coupling between two vehicles: see hitch.h
  int32_t type = 0; Attach at;                 // 0 none, 1 ball, 2 fifth wheel
  float strength = 2e5f, load = 0;             // force that breaks it [N]; weight it is built to carry, or that rests on it [N]
};
struct LegDef { Attach at[2]; int32_t n = 0; float k = 0, travel = 0.385f; };      // what an unhitched trailer stands on: feet on the ground, stiffness [N/m], how far they fold up [m]
struct AeroDef { float cdA = 0.65f, clFront = 0.02f, clRear = 0.02f; v3 cop{-1.3f, 0, 0.6f}; float csA = 2.2f; float xF = 0, xR = -2.7f; };

struct AirLoad { float drag, front, rear, side; };         // drag area, lift areas of the front and rear half, side area [m^2]

struct BeltDef { int shoes = 0, teeth = 0, sprocket = 0; float pitch = 0, width = 0, thick = 0, R = 0; };      // each belt of a tracked vehicle, as it looks: `sprocket`: axle that drives; R: of the middle of the shoes on a wheel [m]
struct Model {
  BeltDef belt;
  Allocator al;
  char name[48] = "vehicle";
  float mass = 1400; v3 com{-1.2f, 0, 0.5f}; m3 inertia;   // chassis (sprung) body, about its centre of mass
  Array<CarrierDef> carriers; Array<WheelDef> wheels; Array<TireDef> tires;
  Array<LinkDef> links; Array<SliderDef> sliders; Array<BushDef> bushes; Array<StrutDef> struts; Array<ArbDef> arbs;
  Structure frame;                                         // crash structure and skin
  FlexDef flex;                                            // how it flexes while it is undamaged
  int engineNode = -1, engineSide = -1, radiatorNode = -1;
  int diffNode[8] = {-1, -1, -1, -1, -1, -1, -1, -1}; v3 diffAt[8];   // which node holds the differential of each driven axle, -1 on the axle itself
  AirLoad air{};                                           // of the undamaged skin, see Vehicle::airLoad()
  int steerAxles = 0; SteerAxle steer[4];
  HitchDef hitch, drawbar; LegDef legs;                    // for towing, for being towed, and to stand on without a towing vehicle
  AeroDef aero; DriverDef driver; PowertrainDef pt; Powertrain power;
  v3 boundsLo{-4, -1, 0}, boundsHi{1, 1, 1.5f};
  float totalMass = 0, wheelbase = 2.7f; bool levels = false;   // some struts are air springs that level themselves
  explicit Model(const Allocator& a) : al(a), carriers(&al), wheels(&al), tires(&al), links(&al), sliders(&al), bushes(&al), struts(&al), arbs(&al), frame(&al), flex(&al) {}
};

struct Ledger {                                            // cumulative energy bookkeeping [J]
  double engine = 0, tireSlip = 0, brake = 0, damper = 0, bushing = 0, aero = 0, contactFriction = 0, contactDamping = 0, plastic = 0, fracture = 0, projection = 0, material = 0, contactSpring = 0, host = 0, steer = 0, numerical = 0;
  // contactSpring: held by contacts that are pressed in right now. host: work done on moving bodies of the world.
  // steer: work the driver has done on the rack. numerical (audit only): work done on the frame elements that
  // neither the material law nor the elastic energy accounts for, because a step has a finite length. It shrinks with the step.

};

struct Telemetry {                                         // refreshed every step
  float Fz[kMaxWheels], Fx[kMaxWheels], Fy[kMaxWheels], Mz[kMaxWheels];
  float slipX[kMaxWheels], slipY[kMaxWheels];              // patch sliding speeds [m/s]
  float slipAngle[kMaxWheels], slipRatio[kMaxWheels];
  float compression[kMaxWheels];                           // suspension travel from design height [m]
  float slidePower[kMaxWheels];
  uint8_t surface[kMaxWheels], onGround[kMaxWheels];
  v3 patch[kMaxWheels], patchN[kMaxWheels];
  float steerTorque;                                       // what the driver has to hold at the steering wheel, to the left [N m]
  float power, ax, ay, az;                                 // crank power [W]; body-frame proper acceleration [m/s^2]
  float contactForce;                                      // body contact force this step [N]
  int32_t contacts;
  v3 contactPoint, hitchForce;                             // hitchForce: of the towing vehicle on this one [N]
};

constexpr int kMaxPresses = 192, kMaxOwnPresses = 128;
constexpr float kSkinTears = 0.5f;             // a panel is torn when what holds it has moved this far apart [m]
struct MemberPress { uint64_t key; float depth; };         // a member of this car pressed into one of another car: who, and how far [m]

struct PairPress { float depth, k; };                      // the same in the course of a step, with the spring that held them last [N/m], 0: the full one
struct PartPress { int32_t pair; float depth; };            // two parts of this car pressed into each other: index in Structure::pairs, and how far [m]

struct VehicleState {                                      // one memcpy-able block
  d3 origin;
  double time;
  ClusterState cl[kMaxClusters];                           // 0 is the chassis, the others are parts that came off
  float omegaSteer; int32_t wanting;                       // nodes ask to be woken (NodeState::want)
  float rack[4], rackForce[4];
  PowertrainState pt;
  DriverState drv;
  Ledger led;
  Telemetry tel;
  v3 accel;
  float spin[kMaxWheels], Re[kMaxWheels];                  // wheel rotation angle; rolling radius last step
  v3 steered[kMaxWheels];                                  // axle direction in the carrier frame, with steering that has no rack
  float knuckle[kMaxWheels], twist[kMaxWheels];            // how far such a wheel has turned about its pin; moment of the ground about it
  uint32_t tick, shape;                                    // steps taken; counts every change of shape
  uint32_t glass;                                          // bit per PanelId of glass and lamps that are broken
  float hole; AirLoad air; uint32_t seen, seenAir;                  // hole in the radiator, 0 to 1; present drag and lift areas; the shape they belong to
  uint32_t loose, slack;                                   // bit per wheel carrier that has come off, and per anti-roll bar that has lost a drop link
  int32_t presses; MemberPress press[kMaxPresses];         // see carsForce() in impact.cpp, and edges.cpp
  int32_t ownPresses; PartPress ownPress[kMaxOwnPresses];  // see impactForces()
  double crashEnergy;                                      // energy absorbed by bending and breaking so far [J]
  double budget[kMaxWheels];                               // most energy a carrier that has come off may leave the ground with [J], from world height 0
  v3 boxLo, boxHi;                                         // bounds of the whole car in the last step
  uint8_t skinMarks, beside;                               // whether any point of the skin touched something; whether anything was close enough for a contact
  int32_t tows, towedBy; float legs; int32_t release; v3 seat;      // slot + 1 of the vehicle behind and in front, 0 for none; landing legs of a trailer: 0 raised, 1 down; whether to let go once they are down; how far the halves still are apart, in the axes of the front vehicle
  v3 lateF, lateT; int32_t ahead;                          // pushes that came while it was skipping steps; how many steps its state is ahead of the world
  Vec6 fq, fv; int32_t flexing;                            // amplitudes of the frame's vibrations and their speed; whether they are in use, see flex.h
  v3 stream, streamAim;                                    // how the air moves around it in the wake of others, on top of the wind, and where that is heading; see wake.cpp
  float quiet; Controls held; int32_t asleep;              // how long nothing has moved [s]; the controls meanwhile; whether the car sleeps
  WheelLoad ground[kMaxWheels];                            // what the tires asked of the driveline when it was last awake
  BodyState& chassis() { return cl[0].b; }
  const BodyState& chassis() const { return cl[0].b; }
};
// A node in a cluster keeps its place in the cluster's model axes; an awake one is a body of its own (cluster -1).
// u, o: mean velocity and spin over the last step.
struct NodeState { BodyState b; v3 u, o; struct { v3 p; quat q; } tmp; int32_t cluster; float crush, pressed, calm; uint8_t want, still; uint32_t touch; float pressed2; v3 side; };
// crush: how much smaller blows have made it [m]; pressed: how far it is pressed into the world [m]; pressed2: into a second surface, which faces towards `side`; calm: time since anything next to it yielded, broke or woke up [s];
// still: checks in a row that found it moving with the rest of the car
struct BodyPush { int32_t body; v3 f, t; };                // impulse and angular impulse on a host body, world axes
constexpr float kWakeSteps = 3;                            // structure behind a surface that will be hit within so many steps wakes up
// What is left of the suspension. broken: 1 when the part is gone.
struct LinkState { float L0, made; int32_t broken; };      // length now and when it was made
struct SliderState { float off[2]; int32_t broken; };      // how far the strut is bent [m]
struct BushState { v3 off, turn; int32_t broken; };        // permanent displacement [m] and rotation
struct StrutState { int32_t broken; float free, set, low; };    // set: permanent change of length [m]; low: how much an air spring has sagged lately [m]

// One scalar spring-damper row acting on up to five bodies.
// The part of a turning rate or torque that is not about the axle. A wheel turns freely on its carrier, so its contact patch neither
// feels the carrier turn about the axle nor passes it a torque there.
SH_INLINE v3 across(v3 a, v3 axle) { return a - axle * dot(a, axle); }

struct Row {
  int n = 0; int blk[5]; Vec6 J[5];                        // an anti-roll bar may join four bodies, one of which flexes
  void end(int b, v3 r, v3 dir, float sgn) { v3 d = dir * sgn; put(b, d, cross(r, d)); }      // r: lever arm from the body's reference point, world axes
  void patch(int b, v3 hub, v3 p, v3 dir, v3 axle) { put(b, dir, cross(hub, dir) + across(cross(p, dir), axle)); }      // p: contact patch from the hub
  // The same where a belt spreads the load: to the wheel at `next` from its own body, and by the bulge of the belt to the hull.
  void belt(int b, v3 hub, int other, v3 next, int hull, const TireWork& t, v3 dir, v3 axle) {
    const v3 d = dir * (1 - t.share), e = dir * t.share; put(b, d, cross(hub, d) + across(cross(t.arm, dir), axle)); if (t.share > 0) put(other, e, cross(next, e)); put(hull, {0, 0, 0}, axle * dot(axle, cross(t.shift, dir)));
  }
  void put(int b, v3 d, v3 t) {
    for (int i = 0; i < n; ++i) if (blk[i] == b) {
      J[i].v[0] += d.x; J[i].v[1] += d.y; J[i].v[2] += d.z; J[i].v[3] += t.x; J[i].v[4] += t.y; J[i].v[5] += t.z; return;
    }
    blk[n] = b; J[n].set(d, t); ++n;
  }
};
// One suspension row in one step. Its force is el + d - (c + kh) q, with q the velocity change along it, up to `cap`.
enum Detail { kFull, kStandard, kTraffic }; constexpr int kStride[3] = {1, 2, 4};      // steps taken at once while nothing is near, see Sim::pace()
enum RowKind : int8_t { kRowLink, kRowSlider, kRowBush, kRowStrut, kRowArb };
struct SuspRow {
  Row r; float el, d, rate;                                // elastic and damping force and rate of stretch at the predicted velocity
  float c, kh, cap;                                        // damping [N s/m], stiffness times half a step, strength [N]
  RowKind kind; int8_t axis, pair; int16_t id;             // pair: 1 or -1 when the next or previous row shares a steering rack
  float cx, kx;                                            // damping and stiffness between the two of a pair
  float q, lin, f, give, kt, kxt;                          // at the present iterate: force without and with giving way, rate of giving way, tangents
  float dq, kd, kxd, assumed;                              // for Newton's method: step, tangent minus (c + kh), extra force the linear solution assumed
  float x, x0, bent, flow, soft, fd, plastic, damped;      // for the impact solver: stretch now and when the row was set up, yielding since then and in this substep [m], share of the damping it can use, damping force, energies [J]
};

struct Vehicle {
  Allocator al;
  const Model* m = nullptr;
  char* blob = nullptr; size_t blobSize = 0;               // everything that a snapshot copies
  VehicleState* s = nullptr;
  BodyState* carrier = nullptr;
  TireState* tire = nullptr;
  LinkState* link = nullptr;
  StrutState* strut = nullptr;
  SliderState* slider = nullptr; BushState* bush = nullptr;
  NodeState* node = nullptr; BeamState* beam = nullptr;
  v3* dent = nullptr;                                      // skin points pushed in, in the axes of their first node
  uint8_t* skinTorn = nullptr;                             // which of the nodes behind a skin point it has torn away from, bit per node
  // The nodes that still carry a skin point, and their shares. The first is the strongest and never lets go.
  struct Hold { int n = 0; int16_t node[3]; float w[3]; };
  Hold holdOf(int i) const {
    const SkinPoint& q = m->frame.skin[i]; Hold h; float all = 0;
    for (int k = 0; k < 3; ++k) if (q.w[k] > 0 && !(skinTorn[i] >> k & 1)) { h.node[h.n] = q.node[k]; h.w[h.n++] = q.w[k]; all += q.w[k]; }
    if (skinTorn[i]) for (int k = 0; k < h.n; ++k) h.w[k] /= all;
    return h;
  }
  uint8_t* skinIn = nullptr;                               // skin point was touching last step (bit 0: world, bit 1: another car)
  uint32_t* skinWay = nullptr;                             // which way the surfaces of the world face that it has come in through, see contact.cpp
  float *pressed = nullptr, *pressedCar = nullptr;         // how far skin points are pressed into the world and into other cars [m]

  // Scratch, rebuilt every step or cached (never affects results).
  BlockSys sys;
  Array<int16_t> nodeBlk, awake, bare, live, byRank, skinLive; int nAwake = 0, nBare = 0, nLive = 0, nSkinLive = 0; int clBlk[kMaxClusters];      // bare: nodes that may touch the ground themselves, the awake ones first
  struct Stress { float s[6], rate[6]; };
  Array<NodeMid> mid; Array<int16_t> touched; int nTouched = 0; Array<BeamEval> evals; Array<Stress> assumed;
  Array<Block6> A0; Array<Vec6> b0, y0, dy; int newton = 0;   // Newton iterations in the last step
  Array<float> sk[3], sp[4], skBest, skGap, skGap2, beamLength, beamWant; Array<int16_t> skTri, skTri2; Array<uint32_t> skWay; v3 liveLo, liveHi;   // bounds of awake structure
  v3 skinLo, skinHi; bool skinPlaced = false;              // bounds of the skin in model axes; whether sp[] holds the points of this step
  Array<SuspRow> ap; Array<Contact> con; Array<CarContact> bumps;   // bumps: contacts with cars that come later in the group
  struct Pose { v3 p; quat q; m3 R; v3 v, w; };            // a body in the middle of the step
  struct Body3 { v3 p, v, w; int blk; };                   // the equation block that carries something
  struct Joint { int blk; v3 r, p, v; const FlexNode* flex = nullptr; v3 at; };   // a point of the car: its block, lever arm, position and velocity; the node that flexes with it and where that is in the chassis
  struct StepWork {                                        // from begin() to finish()
    struct Held { Block6 own, mix; bool any = false; } held[kMaxWheels];      // stiffness of what holds each carrier to the chassis: carrier with itself, flex modes with carrier
    float dt, h, strong;                                   // step, half of it, contact strength of this size of car
    float fling;                                           // how far a part may be thrown within the step [m]
    float ahead; v3 v0;                                    // from the stored bodies to the poses below [s]; velocity of the chassis at the start
    Pose P[kMaxWheels], CP[kMaxClusters]; m3 IK[kMaxWheels], IC[kMaxClusters];   // carriers and clusters
    v3 fwd, left, up, below, axis[kMaxWheels], turning[kMaxWheels];      // axes of the chassis, the way things fall, axles, pace of steering without a rack
    TireInput ti[kMaxWheels]; WheelLoad wl[kMaxWheels]; float w0[kMaxWheels], power, twist[kMaxWheels];
    v3 nextHub[kMaxWheels];                                // of the next wheel on the belt, from the centre of its carrier
    v3 L0[kMaxWheels]; uint32_t shoved;                    // angular momentum of loose carriers when the step began; bit per carrier that another car pushed
    DriverOut cmd; bool impact; float sub;                 // whether the step goes through impact.cpp, and its substep
    Vec6 fq;                                               // amplitudes of the frame's vibrations at the time of the poses
    struct Reaction { v3 T, ahead; int blk; m3 R; bool axle; } react[1 + 8]; Housings house; v3 balance;      // what the powertrain does to the parts that hold it; the moment with which a rider steadies the machine
    float along;                                           // 2: the force along a tire belongs to the end of the step, 1: to its middle
  } wk;
  // Impact solver (impact.cpp).
  Array<ImpactBody> ib; Array<Vec6> ext, iu, iu0, ig, im; Array<Pull> pull; Array<NodeRow> rows; Array<BeamBatch> batch; Array<int16_t> rowIx, pairNear, pairOpen; Array<PairPress> pairDepth; Array<Contact> own;
  Array<Capsule> caps; Array<int16_t> capUsed; Array<FramePair> near_; float wheelWork[kMaxWheels]; BrakeEase brakeEase[kMaxWheels]; v3 wheelPush[kMaxWheels], tireF[kMaxWheels], tireV[kMaxWheels], hubArm[kMaxWheels]; float tireW[kMaxWheels], tireR[kMaxWheels], tireS[kMaxWheels]; int kicks = 0; float swung = 0;
  Array<MemberPress> pressOld; int slot = 0;               // slot: index in the simulation
  int group = 0, first = 0;                                        // used by stepGroup()
  bool topoDirty = true, topoWanted = false, skinDirty = true, audit = false;
  Array<TireWork> tw;
  // Triangles near the car, and near each part that has come off: clusters from 1 up, then wheel carriers. A triangle's number
  // is kMax + kStrayMax * part + index for those.
  struct Around { TriSoup soup; d3 c; v3 h{-1, -1, -1}; bool dense = false, tooMany = false, fresh = true; int fixed = 0; uint32_t version = 0; };      // dense: see gatherWorld(); fixed: how many are ground
  static constexpr int kStrayMax = 48, kFarMax = 256;
  // Members against edges (edges.cpp). An edge: its triangle, the one on the other side if there is one, and which of three. A member that meets one: where on
  // it (0 to 1), distance in the middle and at the start of the step, that of its axis, how far it was pressed in, normal, point and velocity.
  struct RidgeRef { int16_t tri, other; int8_t edge; }; struct Bar { int16_t beam, tri; float u, gap, before, d, depth; v3 n, at, v; int16_t contact = -1; };
  static constexpr uint64_t kBarKey = 1ull << 40; Array<RidgeRef> ridges; Array<Bar> bars; Array<v3> barAt; int fixedRidges = 0;
  Around around; Array<Around> stray; Array<int16_t> strayPt, farPt; Array<uint8_t> farOut; Array<v3> farAt; Array<uint8_t> skinOff; float strayR[kMaxClusters], strayArea[kMaxClusters]; Tri* tris = nullptr; int nTris = 0;
  // Pieces of one or two nodes that have come off, by equation block: mass, 0 for everything else; and what the ground pressed on them in this step [N s].
  struct Lump { float mass, load, area; }; Array<Lump> lump; void scrape(); v3 momentum(int carrier) const; void calmLoose(const World& w);     // strayPt: nodes, and skin points as -1 - i, that belong to such clusters
  Controls controls; Assists assists;
  v3 pushF{0, 0, 0}, pushT{0, 0, 0};                       // force and torque the host applies to the chassis at its centre of mass [N], [N m]
  bool sleepless = false;                                  // never sleeps (tests)
  int detail = 0, stride = 1;                              // kFull, kStandard or kTraffic; how many steps the current one covers, 0: it is ahead and waits
  bool crashSolver = false;                                // always steps like a car in a crash (tests)
  static constexpr int kMaxPush = 96;
  Array<SoilMark> soil; int nSoil = 0;                     // what its wheels did to soft ground in this step, for the world to carry out
  BodyPush push[kMaxPush]; int nPush = 0;                  // reactions on moving bodies, merged by the world after the step

  Vehicle(const Allocator& a) : al(a), nodeBlk(&al), awake(&al), bare(&al), live(&al), byRank(&al), skinLive(&al), mid(&al), touched(&al), evals(&al), assumed(&al), A0(&al), b0(&al), y0(&al), dy(&al), skBest(&al), skGap(&al), skGap2(&al), beamLength(&al), beamWant(&al), skTri(&al), skTri2(&al), skWay(&al), ap(&al), con(&al), bumps(&al), ib(&al), ext(&al), iu(&al), iu0(&al), ig(&al), im(&al), pull(&al), rows(&al), batch(&al), rowIx(&al), pairNear(&al), pairOpen(&al), pairDepth(&al), own(&al), caps(&al), capUsed(&al), near_(&al), pressOld(&al), tw(&al), ridges(&al), bars(&al), barAt(&al), stray(&al), strayPt(&al), farPt(&al), farOut(&al), farAt(&al), skinOff(&al), lump(&al), soil(&al) { for (auto& a : sk) a.al = &al; for (auto& a : sp) a.al = &al; }
  ~Vehicle();
  void init(const Model* model);
  void place(d3 pos, quat rot, v3 vel);                    // pos: model origin (ground point under the front axle)
  void step(const World& w, float dt);                     // begin, solve and finish for a car on its own
  void lost() { around.h = {-1, -1, -1}; for (Around& a : stray) a.h = {-1, -1, -1}; }   // forget cached triangles
  bool knows(const Around& a, v3 c, v3 e) const; void look(const World& w, Around& a, v3 c, v3 e, v3 v, bool bodies); const Tri& triAt(int i) const { return i < TriSoup::kMax ? around.soup.t[i] : tris[i]; }
  int partOf(int wheel) const { return around.dense || carrierLoose(m->wheels[wheel].carrier) ? kMaxClusters - 1 + wheel : -1; } const TriSoup& soupOf(int wheel) const { const int p = partOf(wheel); return p < 0 ? around.soup : stray[p].soup; }
  void restored();                                        // call after the blob was overwritten
  v3 wheelAxis(int i) const { return s->steered[i]; }
  void bodyPose(int b, v3& p, quat& q) const;              // b = -1 chassis (p = centre of mass)
  v3 modelPoint(v3 X) const { return s->chassis().p + rotate(s->chassis().q, X - s->cl[0].ref); }
  v3 attachPoint(const Attach& a) const;                   // current position of a chassis or carrier point
  d3 worldPoint(v3 X) const { return s->origin + modelPoint(X); }
  // Structure (crash.cpp).
  BodyState nodeWorld(int i, bool flexed = true) const; void nodePlace(int i, v3& p, quat& q) const;      // the second gives place and orientation alone
  void nodeSettled(int i, v3& x, quat& q) const;             // where a node is in a car as built that stands on its wheels; body and doors fit that shape
  void refreshCluster(int c); void wakeNode(int i); void rouse(int i) { node[i].want = 1; s->wanting = 1; } void wakeWanted(); void splitClusters(); void settle(float dt); void joinCluster(int id, const uint8_t* member);
  // Flexing of the undamaged frame (flex.cpp).
  int flexBlk = -1; Vec6 fnow; void beginFlex(); void finishFlex(); void freezeFlex(float dt); double flexEnergy() const; double flexFold(); void flexShare(double before); void flexTake();
  void hold(Row& r, const Joint& j, v3 arm, v3 d, float sgn) const; void holdTurn(Row& r, const Joint& j, v3 t) const;
  int layout(); void couplings(int nb, uint64_t (*adj)[BlockSys::kWords]) const; void rebuild();
  v3 skinModel(int i) const; void refreshSkin(); double beamNow(int i, float st[6], bool flexed = true) const; double beamStored(int i) const; void beamRest(int i);
  void nodesBegin(); void nodesMove(const Vec6* y); void beamEvaluate(const Vec6* y, float hd); void beamAssemble(const Vec6* y, float hd);
  void beamCommit(); void beamFinish(float dt); void yielded(const BeamDef& D, float work); void nodesAdvance(float dt);
  // The two halves of a step (step.cpp).
  void begin(const World& w, float dt); void finish(const World& w);
  void beginMasses(const World& w); void drive(const World& w); void gatherWorld(const World& w); void beginTires(const World& w); void beginAero(const World& w); void finishTires(const World& w);
  void addWrench(int b, v3 f, v3 t);
  Body3 bodyOf(int node) const; v3 nodeAt(int node) const; Joint onNode(int node, v3 X, bool flexed = true) const; Joint jointAt(const Attach& a, bool flexed = true) const; void spinAt(const Attach& a, quat& q, v3& w) const; m3 axesAt(const Attach& a) const;
  // Suspension (suspension.cpp).
  // How the ground feels wheel i move, from velocities `u` of the bodies: the point that its force acts on, the patch, and under a belt how
  // fast the hull turns about the axle. Under a belt between two wheels that point moves with both, see TireWork::share.
  struct PatchMotion { v3 hub, patch; float pitch; };
  int nextOnBelt(int i) const { return i < 2 ? i + 2 : i >= m->wheels.n - 2 ? i - 2 : -1; }
  PatchMotion patchMotion(int i, v3 hub, const Vec6* u) const {
    const TireWork& t = tw[i]; const v3 ax = wk.axis[i]; const Vec6& a = u[m->wheels[i].carrier]; PatchMotion o{a.lin() + cross(a.ang(), hub), {}, 0};
    if (t.share > 0) { const Vec6& b = u[m->wheels[nextOnBelt(i)].carrier]; o.hub = o.hub * (1 - t.share) + (b.lin() + cross(b.ang(), wk.nextHub[i])) * t.share; }
    o.patch = o.hub + cross(across(a.ang(), ax), t.arm); if (t.spread) { o.pitch = dot(u[clBlk[0]].ang(), ax); o.patch += cross(ax, t.shift) * o.pitch; } return o;
  }
  void beginSuspension(); void finishSuspension(); void levelAir(); void giveWay(SuspRow& a, float by, double work); double relaxSuspension(); void trimSuspension(); void tearSuspension(); void rubJoints(); double tieEnergy() const, suspensionEnergy() const; float arbTwist(int i) const; bool carrierLoose(int c) const { return s->loose >> c & 1; }
  void addForce(const Row& r, float f); void addStiffness(const Row& a, const Row& b, float k); bool holdsWheel(const SuspRow& a); void spreadWheels(); SuspRow& applyRow(const Row& r, float el, float d, float rate, float c, float k, float cap, RowKind kind, int id, int axis);
  bool evaluateRows(const Vec6* y); void assembleRows(); void modelRows(const Vec6* step, double& before, double& model); void mismatchRows(float& worst, double& power) const;
  // Consequences (damage.cpp).
  // Rest (rest.cpp).
  float fastest() const;                                    // speed of its fastest part [m/s]
  void watchRest(); bool mayRest(); void fallAsleep(); void doze(const World& w, float dt);
  bool coasts(int wheel) const; bool coasts() const;             // turning in the air while the car sleeps
  void damage(float dt); int panelState(int panel) const; AirLoad airLoad(bool now) const; v3 hungPoint(const int16_t* node, const float* w, v3 X) const;
  // Contacts (contact.cpp).
  void placeBox(v3 lo, v3 hi); void placeSkin(); void touchWorld(const World& w); void touchStrays(const World& w); void findRidges(int first, int last); void touchBars(const World& w); void keepBars(); bool touchAlone(const World& w, int id);
  v3 nearest(const World& w, int id, const TriSoup& soup, float r, int& hit, float& gap, int& next, float& gap2, uint32_t& way) const; bool touchAt(const World& w, int id, v3 p, float r, int first, int hit, float gap, int next, float gap2, uint32_t way);
  void sortMemory(NodeState& N, const Tri* hit, const Tri* next) const; bool skinHit(const World& w, int i, v3 p, int tri, float gap, bool second = false); bool nodeHit(const World& w, int n, v3 p, float r, int tri, float gap, bool second = false); void touchWheels(const World& w); void touchLegs(const World& w); void finishContacts(const World& w); void applyContact(const Contact& c, float fn, float give, v3 impulse, float vn, const World* w); void shiftSkinMarks();
  void onBody(Contact& c, const World& w, const Tri& T) const; void pushBody(int id, v3 f, v3 t);
  Contact* newContact(ContactKind kind, int id, v3 n, v3 at); void rest(Contact& c, float distance, float* pressed) const; v3 holdSkin(int i, v3 p, ContactSide& side, bool& asleep) const; v3 holdTriangle(const SkinTri& t, const float w[3], v3 p, ContactSide& side) const;
  float crushRoom(int i) const { const NodeDef& d = m->frame.nodes[i]; return maxf((d.kind == kNodeRadiator ? 0.7f : 0.4f) * d.r - node[i].crush, 0.0f); }      // how far a lump or a section can still be flattened
  float nodeYield(int i) const { return m->frame.nodes[i].kind == kNodeRadiator ? kThinCrush : kNodeCrush; }
  float paneLeft(int i) const { const int p = m->frame.skin[i].panel; return isPane(p) && s->glass >> p & 1 ? 0.15f : 1.0f; }   // what a broken pane still resists
  void cutTire(int wheel, bool knife = false) {              // knife: not by an accident, but because the host says so. That is also how a track comes off without one
    if (m->tires[m->wheels[wheel].tire].solid) { if (knife && !m->power.cutOff(s->pt, wheel & 1)) { s->pt.cut |= 1u << wheel; s->asleep = 0; s->quiet = 0; ++s->shape; } return; }
    TireState& t = tire[wheel]; if (!(t.flags & kPuncture)) { t.flags |= kPuncture; t.leak = 2.5f; s->asleep = 0; s->quiet = 0; }
  }
  void wakeSkin(int i) { const SkinPoint& p = m->frame.skin[i]; for (int k = 0; k < 3; ++k) if (p.w[k] > 0) rouse(p.node[k]); }
  // One car's share of a step cut into substeps (impact.cpp).
  void bookDrive(); void strainFlex();
  void impactBegin(float h); void impactMove(float h); void impactForces(float h, struct HostBody* hosts); void impactKick(float h); void impactBook(float h, const struct HostBody* hosts); void impactEnd(float h);
  v3 impactAt(int blk, v3 local) const { const ImpactBody& b = ib[blk]; return b.round ? b.p : b.p + b.R * local; }
  void beamsLoad(); void beamsStore(); void rowsBegin(float h); void rowsForce(float h, bool last); void rowsEnd(); void relink(float h); float swing() const; void bodiesBack(); void tiresForce(float h, bool last); void brakesForce(float h, bool last);
  // Newton's method for one car on its own (solve.cpp).
  bool rough() const; bool solve(); bool newtonSolve(); void keepSystem(); void solveBegin(); void solveEvaluate(const Vec6* y, bool freshen); void solveAssemble(); void solveModel(double& before, double& model); double solveSlope() const;
  void solveMismatch(float& worst, double& power) const; double solveCurvature() const;

  uint64_t hash() const;
  double kinetic() const;
  double potential(v3 gravity) const;                      // gravity (from world height 0) plus springs, bushings, shafts and tires
};

// Rate of deformation of an element when its ends move at y, and the stress rate that causes.
void beamRate(const BeamEval& ev, const Vec6* y, float rate[6]);
void beamTangent(const BeamEval& ev, const float* rate, float* out);
float contactMismatch(const Contact& c, float strong, v3 v, double& power);

// Tunes spring free lengths so the car sits at its design height on flat ground.
void settleModel(Model& m);

}  // namespace sh
