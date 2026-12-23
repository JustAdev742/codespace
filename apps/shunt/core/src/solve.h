// The joint solve of a step for one car, or for several cars that touch each other.
#pragma once
#include "vehicle.h"

namespace sh {

// Finds the mid-step velocity change y of every body of the given cars (left in sys.x of each). `touch` lists the contacts
// between them; CarContact::a and b index `car`.
void solveCars(Vehicle* const* car, int n, CarContact* touch, int touches, float dt);

}  // namespace sh
