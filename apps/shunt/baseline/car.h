// Baseline: a whole car as nodes and beams, built from the same vehicle file as the engine's car: same mass, dimensions,
// weight distribution and wheel size. The body is a lattice in which every pair of neighbouring nodes is joined, wheels are
// rings of nodes, suspension arms and springs are beams. Engine and brakes act as torques on the rim with the reaction on the
// wheel carrier. The wheels follow the public description of BeamNG's (documentation.beamng.com, vehicle/sections/wheels): a
// ring of hub nodes and a ring of tire nodes with 16 rays per side, which "most vanilla wheels have". `light` leaves out the
// hub ring, half of the wheel's nodes, to show how much the result depends on it.
//
// What it leaves out makes it cheaper, never dearer: no tire pressure, no drivetrain, no driver aids, no aerodynamics, no
// collision between its own parts, no skin.
#pragma once
#include "nodebeam.h"
#include "../core/src/spec.h"

namespace nb {

struct Wheel {
  std::vector<int> rim; int axle[2] = {0, 0}, carrier[4] = {0, 0, 0, 0}, tie = -1; float r = 0, L0 = 0, J = 0, omega = 0, rimR = 0;
};

struct Car {
  NodeBeam body; Wheel wheel[4]; float throttle = 0, brake = 0, steer = 0;           // 0..1, 0..1, -1..1
  float power = 0, driveTorque = 0, brakeTorque[4] = {}, lock = 0; int driven[2] = {0, 1};
  std::vector<int> wheelNode;                    // 1 for the nodes that turn with a wheel
  int cell[4] = {};                              // nodes of the passenger cell that give its motion
  int nose = 0; float noseX = 0;

  explicit Car(const Spec& s, bool light = false);
  void place(v3 at, float speed);
  void step(float dt);                           // one explicit step, ground and walls are body.planes
  v3 at() const, velocity() const; float yaw() const, yawRate() const;
  // Numbers a person would have to write down for this car if the left half is mirrored from the right one: three
  // coordinates per node, two node names per beam, and four material values per group. Wheels count as four values each.
  int authored = 0, nodes = 0, beams = 0;
};

}  // namespace nb
