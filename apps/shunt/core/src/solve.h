// The solve in the middle of a step, for all cars that are close to each other.
#pragma once
#include "vehicle.h"

namespace sh {

// Second part of a step for `n` cars that are close to each other: finds the contacts between them, takes every car or
// group of touching cars through the step with Newton's method (solve.cpp) or in short substeps (impact.cpp), and finishes
// it. `car` is reordered.
void stepGroup(const World& w, Vehicle** car, int n, float dt);

}  // namespace sh
