// One frame element: a straight beam between two nodes that carries axial force, shear,
// bending about both axes and torsion. A single element replaces a braced cluster of
// springs.
//
// Kinematics are co-rotational (Crisfield 1990; Felippa & Haugen 2005): rigid motion is
// removed exactly and six natural deformations remain,
//   d = [ elongation, twist, bending at a about y, about z, bending at b about y, about z ].
// The bending angles are measured between each end's own section frame and the chord, so
// every deformation is a scalar product of vectors that turn with the element. Forces are
// the exact gradient, B^T s, which conserves linear and angular momentum by construction.
//
// Stiffness is Timoshenko's: Euler-Bernoulli bending softened by the shear parameter phi.
#pragma once
#include "blocksolver.h"

namespace sh {

struct BeamSection {
  float EA, GJ;          // axial and torsional stiffness [N], [N m^2]
  float EIy, EIz;        // bending stiffness about the local y and z axes [N m^2]
  float GAy, GAz;        // shear stiffness along y and z [N]; 0 means rigid in shear
};

// Elastic law s = C d. Only the two bending pairs are coupled.
struct BeamStiffness {
  float a, t;            // axial [N/m], torsion [N m/rad]
  float ya, yb, yc;      // bending about y: end a, end b, coupling [N m/rad]
  float za, zb, zc;      // bending about z
};
SH_INLINE BeamStiffness beamStiffness(const BeamSection& s, float L) {
  float py = s.GAz > 0 ? 12 * s.EIy / (s.GAz * L * L) : 0, pz = s.GAy > 0 ? 12 * s.EIz / (s.GAy * L * L) : 0;
  float y = s.EIy / (L * (1 + py)), z = s.EIz / (L * (1 + pz));
  return {s.EA / L, s.GJ / L, y * (4 + py), y * (4 + py), y * (2 - py), z * (4 + pz), z * (4 + pz), z * (2 - pz)};
}
// Hinge: end a turns freely about the local z axis (doors, bonnets, boot lids).
SH_INLINE void releaseA_z(BeamStiffness& k) { k.zb -= k.zc * k.zc / k.za; k.za = k.zc = 0; }
SH_INLINE void releaseA_y(BeamStiffness& k) { k.yb -= k.yc * k.yc / k.ya; k.ya = k.yc = 0; }

SH_INLINE void beamStress(const BeamStiffness& k, const float d[6], float s[6]) {
  s[0] = k.a * d[0]; s[1] = k.t * d[1];
  s[2] = k.ya * d[2] + k.yc * d[4]; s[4] = k.yc * d[2] + k.yb * d[4];
  s[3] = k.za * d[3] + k.zc * d[5]; s[5] = k.zc * d[3] + k.zb * d[5];
}
SH_INLINE float beamEnergy(const float d[6], const float s[6]) { return 0.5f * (d[0] * s[0] + d[1] * s[1] + d[2] * s[2] + d[3] * s[3] + d[4] * s[4] + d[5] * s[5]); }

struct BeamFrame { v3 y, z; };        // section axes in world space (x follows from them)

// Derivatives of the deformations: linear part (at b; a has the opposite sign) and the
// angular parts at both ends.
struct BeamB { v3 p[6]; v3 ta[6]; v3 tb[6]; };

// `c` is the vector from a to b. `side` is +1, or -1 once the ends have moved past each other: the length then counts as
// negative, so that a member pushed through itself is under extreme compression instead of looking unloaded.
// `stub`: a member crushed to a short lump holds its ends sideways by its thickness, not by its length. Bending and shear are
// measured against sqrt(length^2 + stub^2); otherwise the shear force, moment / length, would grow without bound.
SH_INLINE void beamDeform(v3 c, const BeamFrame& A, const BeamFrame& B, float L0, float d[6], BeamB& J, v3& along, float& L, float side = 1, float stub = 0) {
  L = side * maxf(len(c), 1e-6f); along = c * (1 / L); const float iL = stub > 0 ? side / std::sqrt(L * L + stub * stub) : 1 / L; const v3 o{0, 0, 0}, e = c * iL;
  float ay = dot(e, A.y), az = dot(e, A.z), by = dot(e, B.y), bz = dot(e, B.z);
  v3 t = (cross(B.y, A.z) - cross(B.z, A.y)) * 0.5f;
  d[0] = L - L0;                              J.p[0] = along;                   J.ta[0] = o;              J.tb[0] = o;
  d[1] = 0.5f * (dot(A.z, B.y) - dot(A.y, B.z)); J.p[1] = o;                    J.ta[1] = -t;             J.tb[1] = t;
  d[2] = az;                                  J.p[2] = (A.z - e * az) * iL;     J.ta[2] = cross(A.z, e);  J.tb[2] = o;
  d[3] = -ay;                                 J.p[3] = (e * ay - A.y) * iL;     J.ta[3] = cross(e, A.y);  J.tb[3] = o;
  d[4] = bz;                                  J.p[4] = (B.z - e * bz) * iL;     J.ta[4] = o;              J.tb[4] = cross(B.z, e);
  d[5] = -by;                                 J.p[5] = (e * by - B.y) * iL;     J.ta[5] = o;              J.tb[5] = cross(e, B.y);
}

}  // namespace sh
