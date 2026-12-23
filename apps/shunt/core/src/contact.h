// Contacts of a car with the world, with itself and with other cars.
//
// Every contact is a penalty spring with a damper and Coulomb friction. The spring's force is the change of its energy over
// the step divided by the distance moved (a discrete gradient; Gonzalez, J. Nonlinear Sci. 6, 1996), so it gives back
// exactly what went in, however short the touch. Beyond the force Fy the surface gives way for good, by up to `room`.
//
// Contacts are part of the Newton iteration in solve.cpp: force and motion always belong together.
#pragma once
#include "blocksolver.h"

namespace sh {

// What carries one side of a contact: up to six equation blocks with shares that add up to one.
struct ContactSide {
  static constexpr int kMax = 6;
  int32_t n = 0; int16_t blk[kMax]; float w[kMax]; v3 r[kMax];     // r: from the block's reference point to the contact, world axes
  void add(int b, v3 arm, float share) {
    for (int i = 0; i < n; ++i) if (blk[i] == b) { w[i] += share; return; }
    if (n < kMax) { blk[n] = (int16_t)b; w[n] = share; r[n++] = arm; }
  }
  v3 velocity(const Vec6* y) const {
    v3 v{0, 0, 0}; for (int i = 0; i < n; ++i) v += (y[blk[i]].lin() + cross(y[blk[i]].ang(), r[i])) * w[i];
    return v;
  }
};

enum ContactKind : int8_t { kSkinWorld, kNodeWorld, kWheelWorld, kOwnParts, kCarCar };

struct Contact {
  ContactSide a;                // the side that is pushed along n
  v3 n, at;                     // normal; point of contact
  v3 v0;                        // velocity of this side relative to the other when the step starts
  float x0 = 0;                 // distance at the start of the step, negative inside [m]
  float k = 0, damp = 0;        // [N/m], [N s/m]
  float Fy = 1e30f, room = 0;   // force at which the surface gives way [N], and how far it can [m]
  float mu = 0;
  int8_t kind = kSkinWorld; bool asleep = false; int16_t id = 0, tri = -1;   // skin point, node, wheel or pair; triangle it touches

  // At the present iterate:
  v3 F;                         // force on side a [N]
  float fn = 0, el = 0;         // normal force and its elastic part
  float give = 0;               // permanent indentation this step [m]
  float kn = 0, vis = 0;        // -dF/dv along the normal and across it [N s/m]
  float held = 0;               // normal force that sets the friction limit; follows fn from one iteration to the next
  v3 Fa;                        // force the linear solution assumed

  void evaluate(v3 dv, float dt, bool freshen);
  m3 stiffness() const { m3 K; v3 m = n * (kn - vis); K.c0 = m * n.x; K.c1 = m * n.y; K.c2 = m * n.z; K.c0.x += vis; K.c1.y += vis; K.c2.z += vis; return K; }
};

// A contact between two cars: `c` is seen from car `a`, side `b` of the other car takes the opposite force.
struct CarContact { int16_t a = 0, b = 0; Contact c; ContactSide b_; };

// Adds the stiffness and force of one side to a car's equation system. v: relative velocity at the present iterate that is
// due to the solution y (the linearisation point).
void addContact(BlockSys& sys, const ContactSide& s, const m3& K, v3 force);

}  // namespace sh
