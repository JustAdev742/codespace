// Contacts of a car with the world, with itself and with other cars.
//
// Every contact is a penalty spring with a damper and Coulomb friction. The spring's force is the change of its energy over
// the step divided by the distance moved (a discrete gradient; Gonzalez, J. Nonlinear Sci. 6, 1996), so it gives back
// exactly what went in, however short the touch. Beyond the force Fy the surface gives way for good, by up to `room`.
//
// Contacts are part of the Newton iteration in solve.cpp: force and motion always belong together. In an impact (impact.cpp)
// the same springs are evaluated at every substep instead.
#pragma once
#include "blocksolver.h"

namespace sh {

// What carries one side of a contact: up to six equation blocks with shares that add up to one.
struct ContactSide {
  static constexpr int kMax = 6;
  int32_t n = 0; int16_t blk[kMax]; float w[kMax]; v3 r[kMax];     // r: from the block's reference point to the contact, world axes
  void add(int b, v3 arm, float share) {
    for (int i = 0; i < n; ++i) if (blk[i] == b) { w[i] += share; return; }
    more(b, arm, share);
  }
  void more(int b, v3 arm, float share) { if (n < kMax) { blk[n] = (int16_t)b; w[n] = share; r[n++] = arm; } }      // the same block may come again with another arm
  v3 velocity(const Vec6* y) const {
    v3 v{0, 0, 0}; for (int i = 0; i < n; ++i) v += (y[blk[i]].lin() + cross(y[blk[i]].ang(), r[i])) * w[i];
    return v;
  }
};

enum ContactKind : int8_t { kSkinWorld, kNodeWorld, kBarWorld, kWheelWorld, kLegWorld, kOwnParts, kSkinCar, kFrameCar };

// Stiffness of a lump of steel pressed flat, of a node or member before that, and the force that crushes its section, for a car of 1300 kg [N/m, N/m, N].
constexpr float kSolid = 6e7f, kNodeSpring = 2.5e6f, kNodeCrush = 1.6e5f;
// What is pressed on harder than kFirm [N], about three times the weight of the car, yields there for good: on the way out its load falls kSpring times as fast as it came.
constexpr float kFirm = 0.25f * kNodeCrush, kSpring = 10;
constexpr float kThinCrush = 8e4f;              // and the force that folds a bulkhead or a radiator (estimate) [N]
constexpr float kWakeSpeed = 1.2f;              // structure behind a surface that will be hit within kWakeSteps at more than this speed wakes up [m/s]

struct Contact {
  ContactSide a;                // the side that is pushed along n
  v3 n, at;                     // normal; point of contact
  v3 v0;                        // velocity of this side relative to the other when the step starts
  float x0 = 0;                 // distance at the start of the step, negative inside [m]
  float k = 0, damp = 0;        // [N/m], [N s/m]
  float Fy = 1e30f, room = 0;   // force at which the surface gives way [N], and how far it can [m]
  float hard = 0, from = 1e30f; // metal pressed flat: extra stiffness [N/m] beyond this depth [m]
  float firm = 1e30f;           // what is pressed on harder than this gives for good, and springs back over a short way only [N]
  float mu = 0;
  int8_t kind = kSkinWorld; bool asleep = false; int16_t id = 0, tri = -1;   // skin point, node, member, wheel or pair; triangle it touches (of the world or of the other car's skin)

  // At the present iterate:
  v3 F;                         // force on side a [N]
  float fn = 0, el = 0;         // normal force and its elastic part
  float give = 0;               // permanent indentation this step [m]
  float set = 0;                // energy that the pressed metal keeps instead of springing back [J]
  float kn = 0, vis = 0;        // -dF/dv along the normal and across it [N s/m]
  v3 slip;                      // unit direction of sliding, zero when the surfaces stick
  float held = 0;               // normal force that sets the friction limit; follows fn from one iteration to the next
  v3 Fa;                        // force the linear solution assumed
  float* pressed = nullptr;     // where the depth of the spring is kept from step to step
  bool second = false;          // of two surfaces that one point may touch in this step, the one further ahead
  bool light = false;           // that body has a finite mass: such contacts are left to the impact solver, which moves the body along
  int16_t body = -1, host = -1; // moving body of the world that this side touches, if any; its place in the list of the impact solver
  v3 arm;                       // from the centre of that body to the contact

  // For the impact solver, over all its substeps:
  v3 other, rel, sum;           // velocity of the world's surface; relative velocity at the last evaluation; impulse on side a [N s]
  float moved = 0;              // time since the last evaluation [s]
  float push = 0, all = 0;      // normal impulse [N s], permanent indentation [m]
  // Stiffness that held the present depth. A substep may need a softer spring than k, all the more the more contacts share a body.
  // The depth then follows, so that the spring holds what it held before. 0: nothing yet.
  float was = 0, wasHard = 0;
  static float energyAt(float e, float k, float hard, float from) { return 0.5f * k * e * e + (e > from ? 0.5f * hard * (e - from) * (e - from) : 0.0f); }
  static float depthOf(float E, float k, float hard, float from) {
    const float e = std::sqrt(2 * E / k); if (e <= from || hard <= 0) return e;
    const float all = k + hard, b = hard * from; return (b + std::sqrt(maxf(b * b - all * (b * from - 2 * E), 0.0f))) / all;
  }
  float nominal(float e) const { return was > 0 && e > 0 ? depthOf(energyAt(e, was, wasHard, from), k, hard, from) : e; }      // that depth for the spring k

  void evaluate(v3 dv, float dt, bool freshen);
  // Sliding friction turns with the direction of sliding but does not grow with its speed, so its derivative along `slip` is zero.
  m3 stiffness() const {
    const v3 m = n * (kn - vis), t = slip * (0.95f * vis); m3 K; K.c0 = m * n.x - t * slip.x; K.c1 = m * n.y - t * slip.y; K.c2 = m * n.z - t * slip.z;
    K.c0.x += vis; K.c1.y += vis; K.c2.z += vis; return K;
  }
};

// A contact between two cars; the bodies of car `b` in `other` take the opposite force. Two kinds share the work:
//   skin    a skin point of `a` against a triangle of b's skin, found once per step. It dents at the strength of the panel
//           and never pushes harder, because a crumpled skin has no reliable inside.
//   frame   members of both frames as capsules, found again in every substep (impact.cpp). They carry the crash; the
//           direction of the push is the line between them.
struct Vehicle;
struct CarContact { Vehicle *a = nullptr, *b = nullptr; Contact c; ContactSide other; };

// Velocity of the surface at p, and its friction for bodywork.
struct VehicleState; struct World; struct Tri;
v3 surfaceVelocity(const World& w, const VehicleState& S, const Tri& T, v3 p);
float rubbing(const World& w, const Tri& T);
// Closest points of two segments, as shares of their lengths.
void closestOf(v3 a0, v3 a1, v3 b0, v3 b1, float& s, float& t);

// Adds the stiffness and force of one side to a car's equation system. v: relative velocity at the present iterate that is
// due to the solution y (the linearisation point).
void addContact(BlockSys& sys, const ContactSide& s, const m3& K, v3 force);

// Whether two cars could touch within the next steps, and the contacts of a's skin points with triangles of b (added to `store.bumps`).
bool carsNear(const Vehicle& a, const Vehicle& b);
struct Pin;
void touchSkins(Vehicle& a, Vehicle& b, Vehicle& store, const Pin* pin = nullptr);      // pin: where no contacts are wanted, see hitch.h

}  // namespace sh
