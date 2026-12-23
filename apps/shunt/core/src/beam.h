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
  float y0, y1, z0, z1;  // bending: own end and far end [N m/rad]
};
SH_INLINE BeamStiffness beamStiffness(const BeamSection& s, float L) {
  float py = s.GAz > 0 ? 12 * s.EIy / (s.GAz * L * L) : 0, pz = s.GAy > 0 ? 12 * s.EIz / (s.GAy * L * L) : 0;
  return {s.EA / L, s.GJ / L, s.EIy / L * (4 + py) / (1 + py), s.EIy / L * (2 - py) / (1 + py), s.EIz / L * (4 + pz) / (1 + pz), s.EIz / L * (2 - pz) / (1 + pz)};
}
SH_INLINE void beamStress(const BeamStiffness& k, const float d[6], float s[6]) {
  s[0] = k.a * d[0]; s[1] = k.t * d[1];
  s[2] = k.y0 * d[2] + k.y1 * d[4]; s[4] = k.y1 * d[2] + k.y0 * d[4];
  s[3] = k.z0 * d[3] + k.z1 * d[5]; s[5] = k.z1 * d[3] + k.z0 * d[5];
}

struct BeamFrame { v3 x, y, z; };     // section axes in world space

// Derivatives of the deformations: linear part (at b; a has the opposite sign) and the
// angular parts at both ends.
struct BeamB { v3 p[6]; v3 ta[6]; v3 tb[6]; };

// `c` is the vector from a to b; callers form it in double so that a stiff bar far from the
// origin does not see rounding noise as strain.
SH_INLINE void beamDeform(v3 c, const BeamFrame& A, const BeamFrame& B, float L0, float d[6], BeamB& J, v3& e, float& L) {
  L = maxf(len(c), 1e-6f); e = c * (1 / L); const float iL = 1 / L; const v3 o{0, 0, 0};
  d[0] = L - L0;                                                      J.p[0] = e; J.ta[0] = o; J.tb[0] = o;
  d[1] = 0.5f * (dot(A.z, B.y) - dot(A.y, B.z));                      { v3 t = (cross(B.y, A.z) - cross(B.z, A.y)) * 0.5f; J.p[1] = o; J.ta[1] = -t; J.tb[1] = t; }
  float ay = dot(e, A.y), az = dot(e, A.z), by = dot(e, B.y), bz = dot(e, B.z);
  d[2] = az;                                                          J.p[2] = (A.z - e * az) * iL; J.ta[2] = cross(A.z, e); J.tb[2] = o;
  d[3] = -ay;                                                         J.p[3] = (e * ay - A.y) * iL; J.ta[3] = cross(e, A.y); J.tb[3] = o;
  d[4] = bz;                                                          J.p[4] = (B.z - e * bz) * iL; J.ta[4] = o; J.tb[4] = cross(B.z, e);
  d[5] = -by;                                                         J.p[5] = (e * by - B.y) * iL; J.ta[5] = o; J.tb[5] = cross(e, B.y);
}

}  // namespace sh
