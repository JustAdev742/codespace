// How stiffly members and suspension joints hold a part of a car, and the fastest that could make it swing.
//
// No frequency of a whole structure is above that of its worst member, given its share of the mass at either end (in proportion to
// stiffness): w^2 <= k_a + k_b, with k the largest eigenvalue of M^-1 K at a node and K the stiffness of all that ends there.
// For springs K is at most twice its diagonal blocks, or (1 + s) and (1 + 1/s) times them for any s > 0; s = k_b / k_a gives the bound.
#pragma once
#include "structure.h"

namespace sh {

// An explicit step with damping beta K is stable up to (w h)^2 (1 + 2 beta / h) = 4. Here beta = 60 us and h = 0.5 ms.
constexpr float kStable = 1.65f;                                // [rad per substep]

// Stiffness of all that holds a body: moving {xx, yy, zz, xy, xz, yz}, turning, and the torque of a move: c x move.
struct Pull { float t[6], r[6]; v3 c; };

// Adds a member to both of its ends as if it bent alike about both axes. soft: share of its bending stiffness, e: chord, iR: 1 / length for bending.
SH_INLINE void addPulls(Pull& pa, Pull& pb, const BeamStiffness& k, float soft, v3 e, float iR) {
  const bool y = k.ya + k.yb > k.za + k.zb; const float a = (y ? k.ya : k.za) * soft, b = (y ? k.yb : k.zb) * soft, x = (y ? k.yc : k.zc) * soft, side = (a + b + 2 * x) * iR * iR, along = k.a - side;
  const float d[6] = {e.x * e.x, e.y * e.y, e.z * e.z, e.x * e.y, e.x * e.z, e.y * e.z};
  const auto add = [&](Pull& p, float turn, float both) {
    for (int i = 0; i < 6; ++i) { p.t[i] += along * d[i] + (i < 3 ? side : 0.0f); p.r[i] += (k.t - turn) * d[i] + (i < 3 ? turn : 0.0f); }
    p.c += e * (both * iR);
  };
  add(pa, a, a + x); add(pb, b, -(b + x));
}

// Adds a spring of stiffness k that pulls on a body along l with the torque a. im: inverse mass, ij: the inverse inertia that topOf()
// gets, turn: a . I^-1 a. The square of (l u + a w) is at most (1 + s) (l u)^2 + (1 + 1/s) (a w)^2, and the s that makes both sides
// swing alike keeps the frequency of a single spring exact.
SH_INLINE void addSpring(Pull& p, v3 l, v3 a, float k, float im, float ij, float turn) {
  const float l2 = len2(l), a2 = len2(a), w = k * (l2 * im + turn), t = l2 > 1e-9f ? w / (im * l2) : 0.0f, r = a2 > 1e-9f ? w / (ij * a2) : 0.0f;
  const float L[6] = {l.x * l.x, l.y * l.y, l.z * l.z, l.x * l.y, l.x * l.z, l.y * l.z}, A[6] = {a.x * a.x, a.y * a.y, a.z * a.z, a.x * a.y, a.x * a.z, a.y * a.z};
  for (int i = 0; i < 6; ++i) { p.t[i] += t * L[i]; p.r[i] += r * A[i]; }
}

// Largest eigenvalue of the symmetric matrix {xx, yy, zz, xy, xz, yz}, up to 30 % over: the fourth root of the sum of all to the fourth.
struct Sym3 { float xx, yy, zz, xy, xz, yz; };
SH_INLINE Sym3 square(const Sym3& k) {
  return {sq(k.xx) + sq(k.xy) + sq(k.xz), sq(k.xy) + sq(k.yy) + sq(k.yz), sq(k.xz) + sq(k.yz) + sq(k.zz), k.xx * k.xy + k.xy * k.yy + k.xz * k.yz, k.xx * k.xz + k.xy * k.yz + k.xz * k.zz, k.xy * k.xz + k.yy * k.yz + k.yz * k.zz};
}
SH_INLINE float sizeOf(const Sym3& k) { return sq(k.xx) + sq(k.yy) + sq(k.zz) + 2 * (sq(k.xy) + sq(k.xz) + sq(k.yz)); }
SH_INLINE float topOf(const Pull& p, float im) {
  const float sum = (p.t[0] + p.t[1] + p.t[2]) * im; if (!(sum > 0)) return 0;
  const float g = im / sum; return sum * std::sqrt(std::sqrt(sizeOf(square({p.t[0] * g, p.t[1] * g, p.t[2] * g, p.t[3] * g, p.t[4] * g, p.t[5] * g}))));
}
// The same for all six directions of a node of its own, over its mass and inertia: the matrix [t, [c]x; -[c]x, r].
SH_INLINE float topOf(const Pull& p, float im, float ij) {
  const float sum = (p.t[0] + p.t[1] + p.t[2]) * im + (p.r[0] + p.r[1] + p.r[2]) * ij; if (!(sum > 0)) return 0;
  const float g = im / sum, k = ij / sum; const v3 c = p.c * (std::sqrt(im * ij) / sum); const float cc = len2(c);
  const Sym3 T{p.t[0] * g, p.t[1] * g, p.t[2] * g, p.t[3] * g, p.t[4] * g, p.t[5] * g}, R{p.r[0] * k, p.r[1] * k, p.r[2] * k, p.r[3] * k, p.r[4] * k, p.r[5] * k};
  Sym3 A = square(T), D = square(R); const Sym3 q{cc - c.x * c.x, cc - c.y * c.y, cc - c.z * c.z, -c.x * c.y, -c.x * c.z, -c.y * c.z};
  A = {A.xx + q.xx, A.yy + q.yy, A.zz + q.zz, A.xy + q.xy, A.xz + q.xz, A.yz + q.yz}; D = {D.xx + q.xx, D.yy + q.yy, D.zz + q.zz, D.xy + q.xy, D.xz + q.xz, D.yz + q.yz};
  // T [c]x + [c]x R, by rows of T against c and columns of R
  const auto row = [](v3 u, v3 v) { return cross(u, v); };
  const v3 t0 = row({T.xx, T.xy, T.xz}, c), t1 = row({T.xy, T.yy, T.yz}, c), t2 = row({T.xz, T.yz, T.zz}, c), r0 = cross(c, {R.xx, R.xy, R.xz}), r1 = cross(c, {R.xy, R.yy, R.yz}), r2 = cross(c, {R.xz, R.yz, R.zz});
  const float B = len2(t0 + v3{r0.x, r1.x, r2.x}) + len2(t1 + v3{r0.y, r1.y, r2.y}) + len2(t2 + v3{r0.z, r1.z, r2.z});
  return sum * std::sqrt(std::sqrt(sizeOf(A) + sizeOf(D) + 2 * B));
}

}  // namespace sh
