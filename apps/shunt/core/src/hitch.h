// Couplings between vehicles: a ball, or the fifth wheel of a tractor with the kingpin of its trailer.
//
// The coupling is a stiff spring with a damper that holds two points together. A fifth wheel also keeps the trailer from rolling
// about the tractor (its plate tips fore and aft only) and rubs as it turns. While both vehicles are intact each of them is
// solved on its own; the forces in the coupling then follow from a small system for the coupling alone, with the answers of both
// vehicles to a unit force (a Schur complement). That is exact, so a loaded coupling is as stable at 400 Hz as the vehicles are.
// In an impact the same springs act in every substep.
#pragma once
#include "vehicle.h"

namespace sh {

struct HitchEnd { Vehicle* v; int blk; v3 local; quat turn; const FlexNode* flex = nullptr; v3 arm; };       // where a half sits: block, place and turn of the vehicle's axes in the frame of that block
struct HitchRow { Row a, b; float x, v0, k, c, f; };                 // one direction: stretch and its rate at the predicted middle of the step; force on b
struct Hitched {
  HitchEnd front, rear; v3 shift; float strength, k, c, kRoll, cRoll, grip;      // shift: from the origin of the rear vehicle to that of the front one
  int n = 0; HitchRow row[5];
  float used = 1; v3 f, t; double impulse[3];                        // in an impact: share of the stiffness a substep can follow; force and torque on the rear one; sum over the substeps
  float worst = 0;                                                   // force that it would take to hold on, before the coupling's strength cuts it off [N; in an impact N s, summed]
};

constexpr int kMaxTrain = 8;                                         // couplings among cars that are solved together
bool isHitched(const Vehicle& a, const Vehicle& b);                  // whether one tows the other
int findHitches(Vehicle* const* car, int n, Hitched* out);           // couplings among these cars, set up for this step
// Takes intact vehicles that hang together through the step. False if that is not possible (something bends or touches): use impact().
bool solveTrain(Vehicle* const* car, int n, Hitched* h, int hitches);
void hitchForce(Hitched& h, float dt); void hitchBook(Hitched& h, float dt);     // one substep of an impact: before and after the velocities change
void hitchEnd(Hitched& h, float dt, bool impact);                    // breaks it if it was overloaded, and wakes the structure around it

// Contacts between a vehicle and its trailer: none near the coupling, and none at all while both are intact and nearly in line.
// The same goes for a trailer that stands free with its half of the coupling at or behind the other half, so a tractor can back
// under it and pull out again.
struct Pin { v3 at; float r2 = 0; bool holds(v3 p) const { return len2(p - at) < r2; } };
enum Fits { kStrangers, kPinned, kFree }; Fits fits(const Vehicle& a, const Vehicle& b, Pin& pin);     // pin: seen from a's origin

}  // namespace sh
