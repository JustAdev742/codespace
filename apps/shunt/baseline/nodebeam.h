// Baseline: a classic explicit node-beam solver, the method Shunt is measured
// against. Point masses joined by massless axial springs with damping, yield,
// hardening and breaking, advanced by symplectic Euler at (nominally) 2000 Hz.
//
// It is written to be fast: the same compiler flags, the same 4-wide SIMD layer
// and the same care over data layout as the engine itself. Beams are stored in
// structure-of-arrays blocks of four, node data is 16 bytes per attribute so a
// load/transposition feeds the lanes directly, and nodes are renumbered so that
// connected nodes are close in memory.
//
// Written from the public description of the method; it contains no BeamNG code
// or data.
#pragma once
#include <cstdint>
#include <vector>
#include "../core/src/mathx.h"

namespace nb {
using namespace sh;

struct alignas(16) BeamBlock {
  int32_t a[4], b[4];
  float L0[4];      // current rest length [m]
  float k[4];       // stiffness [N/m]
  float c[4];       // damping [N s/m]
  float Fy[4];      // yield force [N]
  float H[4];       // fraction of plastic elongation added to Fy, times k [-]
  float Lmin[4];    // rest-length limits; outside them the beam breaks [m]
  float Lmax[4];
};

struct Plane {      // half-space n.x >= d is free
  v3 n; float d; float mu;
};

struct Ledger { double plastic = 0, damping = 0, friction = 0, contact = 0, fracture = 0; };

struct NodeBeam {
  // Authoring -----------------------------------------------------------------
  int addNode(v3 p, float mass, bool collide = true, float mu = 1.0f);
  // Fy <= 0 means elastic only; breakStrain <= 0 means unbreakable.
  int addBeam(int a, int b, float k, float c, float Fy = 0, float H = 0, float breakStrain = 0);
  void fix(int node);                   // clamp a node in space
  void finalize(bool renumber = true);  // builds blocks; call once
  int nodeOf(int authored) const { return map.empty() ? authored : map[authored]; }
  float& restLength(int beam) { return blocks[slot[beam] / 4].L0[slot[beam] % 4]; }   // of a beam as numbered by addBeam()

  // Stepping --------------------------------------------------------------------
  void step(float dt) { stepT<false>(dt); }
  void stepLedger(float dt) { stepT<true>(dt); }  // same physics plus energy bookkeeping
  template <bool L> void stepT(float dt);

  double kinetic() const;
  double potential(v3 g) const;
  double elastic() const;
  int numNodes() const { return (int)(pos.size() / 4); }
  v3 p(int i) const { return {pos[4 * i], pos[4 * i + 1], pos[4 * i + 2]}; }
  v3 v(int i) const { return {vel[4 * i], vel[4 * i + 1], vel[4 * i + 2]}; }
  float mass(int i) const { return m[i]; }
  void setVel(int i, v3 u) { vel[4 * i] = u.x; vel[4 * i + 1] = u.y; vel[4 * i + 2] = u.z; }
  void addForce(int i, v3 f) { ext[4 * i] += f.x; ext[4 * i + 1] += f.y; ext[4 * i + 2] += f.z; }

  struct AuthBeam { int a, b; float k, c, Fy, H, brk; int id = 0; };
  std::vector<AuthBeam> auth;
  std::vector<float> pos, vel, force, ext;  // xyzw; pos.w = inverse mass
  std::vector<float> m;
  std::vector<float> nodeMu;                // friction scale; < 0 means no collision
  std::vector<BeamBlock> blocks;
  std::vector<int> map, slot;               // authored index -> stored index, of nodes and of beams
  std::vector<Plane> planes;
  std::vector<int> collideNodes;            // padded to a multiple of 4
  v3 gravity{0, 0, 0};
  float kContact = 2e5f, cContact = 200.0f; // penalty contact [N/m], [N s/m]
  float slipRef = 0.05f;                    // friction regularisation speed [m/s]
  int broken = 0;
  Ledger led;
};

}  // namespace nb
