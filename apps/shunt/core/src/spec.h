// The vehicle file: what a developer writes. Everything has a default; the
// generator (generate.cpp) turns this into a physical Model.
#pragma once
#include "vehicle.h"

namespace sh {

enum SuspType { kMacPherson, kDoubleWishbone, kMultilink, kTrailingArm, kTorsionBeam, kSolidLinks, kLeaf, kRigid, kFork };
enum BodyStyle { kSedan, kHatch, kCoupe, kSuv, kPickup, kVan, kBus, kTruck, kBuggy, kKartBody, kMotorcycle, kTrailer };

struct AxleSpec {
  float x = 0, track = 1.55f;
  int susp = kMacPherson;
  float frequency = 1.35f, damping = 0.32f, bump = 0.075f, droop = 0.085f, antiRoll = -1;   // Hz, ratio, m, m, N/m at the wheel (-1 auto)
  float camber = -1.0f, toe = 0.05f;           // degrees; toe-in positive
  char tire[24] = "225/45R17"; char compound[16] = "touring"; float pressure = 230;           // kPa gauge
  int steer = 0; float steerRatio = 1; int brakes = 1, handbrake = 0, dual = 0;
  float load = -1;                             // share of weight, -1 auto
  int air = 0;                                 // air springs that keep the ride height whatever the load
};
struct HitchSpec {                             // where a trailer couples on, or its drawbar
  int type = 0;                                // 0 none, 1 ball, 2 fifth wheel
  float x = 0, z = 0.45f;                      // [m]
  float load = 0;                              // rests on it: kg it is built for on the towing vehicle, share of its own weight on the trailer
  float strength = 0;                          // force that breaks it [N], 0 auto
};
struct Spec {
  char name[48] = "vehicle";
  int style = kSedan;
  float mass = 1450, length = 4.6f, width = 1.82f, height = 1.45f, wheelbase = 2.7f, frontOverhang = 0.9f, clearance = 0.14f;
  float front = 0.55f, cgHeight = 0.54f;
  float inertiaScale[3] = {1, 1, 1};
  int axles = 2; AxleSpec axle[8];
  // engine
  int engineKind = 1; int diesel = 0, turbo = 0; float power = 130e3f, torque = 250, redline = 6500, idle = 800; int transverse = 1;
  float engineX = 0; int position = 0;         // 0 front 1 mid 2 rear
  // gearbox and drive
  int box = 0; int gears = 6; float ratio[kMaxGears] = {3.62f, 2.05f, 1.38f, 1.03f, 0.84f, 0.70f}; float reverse = 3.4f, final = 0, shiftTime = 0;
  int drive = 0;                               // 0 fwd 1 rwd 2 awd
  int diffF = 0, diffR = 0, centre = 1; float centreSplit = 0.4f;
  float battery = 0; float hybridPower = 0;    // [J], [W]
  // brakes
  float decel = 1.35f, bias = -1;              // capacity in g; front share, -1 auto
  // aero
  float cd = 0.29f, area = 0, liftF = 0.03f, liftR = 0.03f;
  // steering
  float steerLock = 35, steerRatio = 15;       // degrees at the road wheel, overall ratio
  float rake = 24;                             // of a motorcycle fork [degrees]
  HitchSpec hitch, drawbar;
};

struct ErrorList {
  char* buf; int cap, len = 0, count = 0;
  void add(const char* fmt, ...);
};

bool parseSpec(const Allocator&, const char* json, size_t len, Spec& out, ErrorList& err);
bool generateModel(const Spec&, Model& out, ErrorList& err);   // includes settleModel
void generateFrame(const Spec&, Model& out);                     // crash structure and skin (frame.cpp)
bool tireFromSize(const char* size, const char* compound, float pressureKPa, TireDef& out);

}  // namespace sh
