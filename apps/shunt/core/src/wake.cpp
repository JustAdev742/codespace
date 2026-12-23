// Slipstream: a moving vehicle drags air along behind it, and whoever drives in that air has less to push aside.
//
// Model: the self-similar Gaussian wake of Bastankhah & Porte-Agel ("A new analytical model for wind-turbine wakes", Renewable
// Energy 70, 2014), which follows from conservation of mass and momentum: the wake carries exactly the momentum that the drag took
// out of the air. A vehicle with drag coefficient Cd and frontal area A counts as a disc of diameter d = sqrt(4 A / pi). At a distance
// x behind it the air follows it with the share
//     C = 1 - sqrt(1 - Cd / (8 (s/d)^2)),   s/d = k x/d + 0.2 sqrt(b),   b = (1 + sqrt(1 - Cd)) / (2 sqrt(1 - Cd))
// of its speed, falling off sideways as a Gaussian of width s. k = 0.06 is the growth they give for strong turbulence. The vehicle
// behind feels the mean over its own front. Several wakes add up as the root of the sum of squares (Katic et al., EWEC 1986).
//
// Not covered: the vehicle in front is also pushed a little when somebody drives close behind it.
#include "hitch.h"
#include "sim.h"

namespace sh {

namespace {
constexpr float kGrowth = 0.06f, kReach = 150, kSlowest = 5;      // growth of the width per metre; furthest [m] and slowest [m/s] wake worth following

struct Extent { v3 mid, half; };
Extent extent(const VehicleState& s) { return {(s.boxLo + s.boxHi) * 0.5f, (s.boxHi - s.boxLo) * 0.5f}; }
float along(const Extent& e, v3 d) { return absf(e.half.x * d.x) + absf(e.half.y * d.y) + absf(e.half.z * d.z); }

// The motion of the air around b caused by a. `air`: how fast a moves through the air around it.
v3 wakeOf(const Vehicle& a, const Vehicle& b, v3 air) {
  const float U = len(air); const v3 back = air * (-1 / U); const Extent A = extent(*a.s), B = extent(*b.s);
  const v3 apart = tof(b.s->origin - a.s->origin) + B.mid - A.mid; const float x = dot(apart, back) - along(A, back) - along(B, back);
  if (x < -2 || x > kReach) return {0, 0, 0};
  const v3 size = a.m->boundsHi - a.m->boundsLo, own = b.m->boundsHi - b.m->boundsLo; const float area = 0.82f * size.y * size.z, cd = minf(a.s->air.drag / area, 0.95f), d = std::sqrt(area * (4 / kPi));
  const float r = std::sqrt(1 - cd), w = kGrowth * maxf(x, 0.0f) / d + 0.2f * std::sqrt((1 + r) / (2 * r)), C = 1 - std::sqrt(1 - minf(cd / (8 * w * w), 0.98f));
  const float s2 = sq(w * d), sy = s2 + sq(own.y) / 12, sz = s2 + sq(own.z) / 12; const v3 off = apart - back * dot(apart, back); const float y2 = sq(off.x) + sq(off.y), z2 = sq(off.z);
  const float mean = C * s2 / std::sqrt(sy * sz) * fexp(-0.5f * (y2 / sy + z2 / sz)) * minf(1.0f, 1 + 0.5f * x);      // beside each other: neither is in the wake
  return mean > 0.003f ? back * (-mean * U) : v3{0, 0, 0};
}
}  // namespace

// Works out anew how the air around every vehicle moves. Done ten times a second at fixed times; in between beginAero() follows smoothly.
void Sim::blow() {
  for (Slot& f : slots) if (Vehicle* b = f.v; b && !b->s->asleep) {
    v3 sum{0, 0, 0}; float all = 0, squares = 0;
    for (const Slot& g : slots) if (const Vehicle* a = g.v; a && a != b && !a->s->asleep) {
      const v3 air = a->s->chassis().v - world.wind - a->s->stream; if (len2(air) < sq(kSlowest) || isHitched(*a, *b)) continue;      // the drag of a trailer is meant behind its tractor
      const v3 u = wakeOf(*a, *b, air); sum += u; all += len(u); squares += len2(u);
    }
    b->s->streamAim = all > 0 ? sum * (std::sqrt(squares) / all) : sum;
  }
}

}  // namespace sh
