// Data of the impact solver (impact.cpp): one step of a car that is hitting something, cut into short explicit substeps.
#pragma once
#include "blocksolver.h"

namespace sh {

// A body during an impact: awake node, cluster of nodes or wheel carrier. Its velocity is kept apart, in Vehicle::iu.
struct ImpactBody {
  v3 p; quat q; m3 R;                          // centre of mass, orientation
  m3 iI, W;                                    // inverse inertia in body axes and in world axes
  v3 L, spin;                                  // angular momentum with the wheels on it; that of the wheels alone in body axes
  float im, ij;                                // inverse mass, largest inverse inertia
  bool round;                                  // same inertia about every axis: L, R and W are not used
  int32_t busy, now;                           // contacts that pushed it in the last substep and in this one
};
// A node as the frame elements see it. Rows of four so that four nodes transpose into vectors.
struct alignas(16) NodeRow { float p[4], q[4], v[4], w[4], f[4], t[4]; };

struct f4q { f4 x, y, z, w; };
// Four frame elements side by side.
struct BeamBatch {
  int16_t a[4], b[4], id[4]; int32_t n;        // rows in the node table; elements; how many are real
  f4q qa, qb; f4v3 c; f4 side, L0, fold, soft, room, turnA, turnB;     // state, see BeamState; c: chord at the last evaluation
  f4 ka, kt, ya, yb, yc, za, zb, zc;           // stiffness
  f4 k0, beta;                                 // axial stiffness of the member before it folded shut; axial damping over stiffness [s]
  f4 Nt, Nc, wT, wYa, wYb, wZa, wZb;           // axial strength in tension and while folding; for the rest 1 / capacity^2
  f4 jA, jB;                                   // inverse inertia of the bodies at its ends
  f4 stop;                                     // force that takes 1 m/s off the closing speed of its ends in one substep [N s/m]
  f4 work, heat; f4v3 f; f4 s[6], damp[6], rate[6], flow[6];    // energy taken by flow and by damping, sum of forces; last stress and its damping part, last rate and flow
};
// Members of two cars that may touch: an end is a point fixed to a body.
struct Capsule { v3 l0, l1, p0, p1, lo, hi; float r0, r1; int16_t b0, b1, n0, n1, id; bool used; };   // n0, n1: end nodes, -1 for a wheel
struct FramePair { int16_t i, j; float pressed, push; v3 at; };      // how far the two are pressed together now [m]; impulse [N s] and place

}  // namespace sh
