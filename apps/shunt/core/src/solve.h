// The joint solve of a step for one car, or for several cars that touch each other.
#pragma once
#include "vehicle.h"

namespace sh {

// Finds the mid-step velocity change y of every body of the given cars (left in sys.x of each). The contacts between them
// are in Vehicle::bumps of any of them.
void solveCars(Vehicle* const* car, int n, float dt);

// Second part of a step for `n` cars that are close to each other: finds the contacts between them, solves the cars that
// touch together and the others on their own, and finishes the step. `car` is reordered.
void stepGroup(const World& w, Vehicle** car, int n, float dt);

}  // namespace sh
