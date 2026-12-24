// Tire model: flexible carcass + brush tread on a contact patch that is found by
// probing the ground, so kerbs, edges, ruts, combined slip, relaxation length,
// camber thrust, aligning torque and standstill all come from one mechanism.
//
// Structure (per tire):
//   ground contact  three ribs across the tread, each with its own ground plane,
//                   deflection and pressure distribution. On anything that is not
//                   one plane, a fan of radial probes gives the enveloping
//                   behaviour of a rolling tire over an edge.
//   tread           per rib, 8 tread cells along the patch. Each holds a 2-D shear
//                   deflection that is carried rearward with the tread (method of
//                   characteristics, exact at any speed) and capped by friction.
//   soft ground     sinks under the pressure of the patch, so ruts, rolling resistance and
//                   wheels that dig themselves in come from the same contact (soil.h).
//   carcass         spring-mounted belt (longitudinal, lateral, yaw), which gives
//                   relaxation length and the curvature of the cornering stiffness.
//
// Sources: H. B. Pacejka, "Tire and Vehicle Dynamics" 3rd ed., ch. 3 (brush model,
// camber/turn slip) and ch. 9 (transient, enveloping); M. Guiggiani, "The Science
// of Vehicle Dynamics", ch. 11 (brush with flexible carcass).
#pragma once
#include "world.h"

namespace sh {

struct TireDef {
  float R0 = 0.32f, width = 0.225f, rimR = 0.216f;  // unloaded radius, section width, rim radius [m]
  float crown = 0.9f;        // radius of the tread profile across the width [m]
  float k1 = 190e3f;         // radial stiffness at zero deflection, nominal pressure [N/m]
  float k2 = 1.2e6f;         // growth of radial stiffness [N/m^2]
  float carcassShare = 0.14f;// part of the radial stiffness that remains with no air
  float cz = 350;            // radial damping [N s/m]
  float pNom = 230e3f;       // nominal gauge pressure, cold [Pa]
  float patch = 0.60f;       // half patch length = patch * sqrt(2 R delta)
  float cp = 13e6f;          // tread shear stiffness per length of patch, all ribs [N/m^2]
  float kcx = 480e3f, kcy = 170e3f, kcz = 9000;  // carcass: longitudinal, lateral [N/m], yaw [N m/rad]
  float ccx = 700, ccy = 500;   // carcass damping [N s/m]
  float mu = 1.05f;          // peak friction on dry asphalt at the reference pressure
  float slide = 0.68f;       // friction ratio at high sliding speed
  float vSlide = 5.0f;       // sliding speed over which friction falls [m/s]
  float loadSens = 0.16f;    // friction ~ (contact pressure / reference)^-loadSens
  float pcRef = 250e3f;      // reference contact pressure [Pa]
  float camberFactor = 0.6f; // part of spin camber the belt actually follows
  float crr = 0.0105f;       // rolling resistance coefficient, warm, nominal pressure
  float tread = 0.0075f;     // tread depth when new [m]
  float wearRate = 6e-12f;   // rubber lost per joule of sliding [m^3/J]: 1.0 to 2.5 mg/m at 250 N on concrete (Persson et al., arXiv:2411.07332)
  float Topt = 75, Trange = 110;     // surface temperature for best grip, and tolerance [C]
  float mass = 10.5f;        // tire only [kg]
  float mudGrip = 0.0f;      // 0 road tread .. 1 aggressive off-road tread
  int32_t solid = 0;         // holds no air: the belt of a tracked vehicle under one of its wheels
  float shoe = 0;            // thickness of that belt [m]
  float belt = 0, beltReach = 0;   // on soft ground a belt spreads the load like a wheel with a radius larger by this much, up to this far from below the wheel [m]
};

// One point of a wheel (0 to 2) that is pressed into a surface with this normal: how far [m]. Between kerb and road it meets two at once.
struct Sunk { float depth; int32_t point; v3 n; };

// Persistent state (part of vehicle snapshots).
struct alignas(16) TireState {
  float u[3][2][8];          // tread deflection [rib][x,y][cell], cell 0 at the leading edge of forward motion
  float ex, ey, psi;         // carcass deflection [m], [rad]
  float dex, dey;            // its rate in the last step [m/s], where the next solution starts
  float Tsurf[3], Tcore, Tgas;  // temperatures [C]
  float wear[3];             // tread depth lost [m]
  float air;                 // fraction of nominal gas mass left (0 = flat)
  float leak;                // fraction of gas lost per second
  float a[3], Vr;            // last half patch lengths and transport speed
  int32_t flags;             // kPuncture | kDebeaded | kRimContact
  float rimDamage;           // accumulated rim bending energy [J]
  float E;                   // elastic energy held by casing, carcass and tread [J]
  float firm[3];             // stiffness of the balance between tread and soft ground, where the next solution starts, see soilBalance()
  float bank;                // how far soil beside the tire is pushed aside before it gives way [m]
  Sunk sunk[2][4];           // tread and rim against walls, or on the ground when the wheel lies on its side
  float deep[3];             // how far each rib reached into the ground in the last step [m]
  float press[3];            // speed at which the wheel pressed each rib into the ground then [m/s]
  float taut[3];             // how stiff the rib was then, as a share of its full stiffness
  float skip[3];             // the part of it that no motion has pressed in, and which therefore pushes nobody [m]
};
enum { kPuncture = 1, kDebeaded = 2, kRimContact = 4, kBare = 8 };      // kBare: a road wheel whose belt has come off

struct RibContact {
  bool on = false;
  v3 p;                      // contact point relative to the hub centre
  v3 n, fwd, lat;            // contact frame
  float delta = 0, a = 0, kz = 0, load = 0;
  float side = 0;            // how far beside p, along lat, the load acts [m]
  float spring = 0;          // elastic energy of this rib's casing [J]
  float cap = 0;             // friction coefficient at zero sliding speed
  float slideRatio = 1;      // high-speed sliding friction ratio
  float cp = 0;              // shear stiffness per length of patch, all ribs [N/m^2]
  int surface = 0, body = -1;
  v3 vg;                     // velocity of the ground (moving bodies)
  v3 shift{0, 0, 0};         // under a belt: how far the contact lies from where the wheel alone would touch, see TireWork::share
  bool between = false;      // on the belt between two wheels: `shift` points along it to the other one
};

// The tread under load in one step: groups of four cells, two per rib that touches.
struct TireBrush {
  f4 tau[6], cx[6], lim0[6], slide[6], ux[6], uy[6];   // time under load [s], stiffness [N/m], friction limit [N], its share at speed, deflection [m]
  f4 vx[6], vy[6], turn[6], fx[6], fy[6];              // sliding velocity [m/s], what 1 rad/s of wheel spin adds to vy [m], force [N]
  int n; float omega, kcx, kcy, kcz, gx, gy;           // carcass stiffness, and with damping over one step [N s/m]
  float dex, dey, Fx, Fy, stX, stY, stXY, slideW;      // rate of carcass deflection; sums and slopes
};

// What one rib does to soft ground: the depth to which the ground is pressed along 16 rays, from the rear to the front;
// a bit for each ray that touches it, and for each where it gives way.
struct SoilRib { bool on = false; int32_t first, last; uint32_t touch, gives; float R, dphi; v3 q, down, ahead; float to[SoilArc::kN]; };

// Everything recomputed each step.
struct TireWork {
  TireBrush brush;
  RibContact rib[3];
  bool contact = false, soft = false;   // soft: on ground that gives way
  SoilRib soil[3]; float bank[2] = {0, 0};       // resistance of the soil on either side of the tire (left, right) against being pushed aside [N]
  v3 n, fwd, lat, p;         // load-weighted averages
  // A belt that touches the ground beside its wheel does not push on that wheel alone. Between two wheels each takes a share of the
  // force by the lever rule: `share` is that of the other wheel. On soft ground the belt bulges away from the wheels, away from the hull
  // too, and the moment about the axle that comes from it, `lever`, is the hull's. `shift` is that offset, `arm` the lever arm of the
  // wheel's own part. Without a belt, share, shift and lever are zero and arm is p.
  bool spread = false; float share = 0, lever = 0; v3 shift{0, 0, 0}, arm{0, 0, 0};
  float Fz = 0, Fx = 0, Fy = 0, Mz = 0;
  float R_l = 0.3f, R_e = 0.3f;
  float rollRes = 0;         // rolling resistance torque capacity [N m]
  float visX = 0, visY = 0;  // d(force)/d(velocity) for the implicit solver [N s/m]
  float visN = 0;            // normal damping + stiffness*dt/2 [N s/m]
  float visRock = 0;         // the same about fwd, for a wide belt that rocks from edge to edge [N m s/rad]
  float omega = 0;           // spin used for the final force
  v3 force, moment;          // on the wheel at the hub centre, world axes (moment excludes spin part)
  float spinTorque = 0;      // about the axle, from the ground
  float dTdw = 0;            // -d(spinTorque)/d(omega) [N m s/rad]
  float slideW = 0;          // sliding power [W]
  float strain = 0;          // energy in the tread before this step [J]
  float rubW = 0;            // all that slip loses [W]: sliding in the patch, and strained tread that rubs back into shape as it leaves
  float raised = 0;          // energy given by making good what a rib had skipped [J], see TireState::skip
  float slip[2] = {0, 0};    // patch slip velocity
};

constexpr float kRamp = 0.65f;      // beyond that the road wheel itself is there first
struct TireInput {
  float J = 1.2f;            // spin inertia of the wheel [kg m^2]
  v3 hub;                    // hub centre relative to the vehicle origin, at mid-step
  v3 axis;                   // spin axis, pointing to the vehicle's left
  v3 down;                   // direction to look for ground, roughly the chassis' down
  v3 vel, angvel;            // of the wheel carrier; its turning about the axle is left out, as the wheel turns there by itself
  v3 lead{0, 0, 0};          // part of vel that is only expected by the end of the step
  v3 ramp{0, 0, 0}, rampVel{0, 0, 0};      // tracked vehicles: from the hub of a sprocket or an idler along the belt that comes down to the next road wheel, kRamp of the way [m], and how fast that grows
  v3 pitch{0, 0, 0};         // how fast the hull, and the belt under it, turns about the axis
  float dt;
};

void tireInit(const TireDef&, TireState&, float ambient);
float tireSinks(const TireDef&, float load);                              // how far the hub of a new, upright tire comes down on flat ground under `load` [N], [m]
float tirePressure(const TireDef&, const TireState&, float ambient);  // gauge [Pa]
// Phase 1: ground contact, loads, friction limits.
void tireContact(const TireDef&, TireState&, const TireInput&, const World&, const TriSoup&, d3 origin, TireWork&);
// Phase 2: carry the tread through the patch and predict the spin torque and its slope.
void tirePredict(const TireDef&, TireState&, const TireInput&, float omega, TireWork&);
// Phase 3: final forces with the wheel speed found by the driveline.
void tireFinish(const TireDef&, TireState&, const TireInput&, float omega, TireWork&);
// Phase 4: after the vehicle solve. dv is (solved mid-step velocity - predicted) at the hub;
// folds that extra motion into the tread, then updates heat, wear and pressure.
void tireCommit(const TireDef&, TireState&, const TireInput&, const World&, v3 dv, TireWork&);
// What the wheel did to soft ground in this step. Returns the number of marks, for Soil::apply().
int tireMark(const TireDef&, const TireState&, const TireInput&, const World&, d3 origin, const TireWork&, SoilMark* out, int room);
void tireRest(const TireDef&, TireState&, const World&, float dt, bool onGround);

}  // namespace sh
