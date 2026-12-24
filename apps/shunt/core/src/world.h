// The core's own copy of the collision world: static triangle meshes,
// heightfields and host-owned moving bodies. Positions are double; each mesh is
// stored in float relative to its own origin so precision does not depend on how
// far from the world origin a track is built.
#pragma once
#include "soil.h"
#include "mem.h"

namespace sh {

// Ground materials. Friction values are multipliers of tire/metal friction on
// dry asphalt; soil fields follow Bekker-Wong (see soil.h).
struct Surface {
  float mu = 1.0f;        // peak friction relative to dry asphalt
  float muSlide = 0.75f;  // sliding/peak ratio on this surface
  float rolling = 0.0f;   // extra rolling resistance coefficient
  float rough = 0.0f;     // random height amplitude [m] felt by tires
  float roughLen = 0.3f;  // wavelength of that roughness [m]
  float wet = 0.0f;       // water film depth [m] (aquaplaning)
  // Soft soil (0 stiffness = rigid)
  float kc = 0, kphi = 0, n = 1;   // Bekker pressure-sinkage p = (kc/b + kphi) z^n  [N/m^(n+1)], [N/m^(n+2)]
  float cohesion = 0, tanPhi = 0;  // Mohr-Coulomb shear strength [Pa], [-]
  float shearK = 0.02f;            // Janosi-Hanamoto shear modulus [m]
  float density = 1600;            // [kg/m^3]
  float depth = 0;                 // of the soft layer, with hard ground below it [m]; 0: no bottom
};
enum SurfaceId : uint8_t {
  kAsphalt, kAsphaltWet, kConcrete, kGravel, kDirt, kMud, kSand, kGrass, kSnow, kIce, kMetal, kRumble, kSurfaceCount = 32
};
void defaultSurfaces(Surface* s);

struct Tri {              // contact candidate, relative to the caller's origin
  v3 a, e1, e2, n;        // vertex, edges, unit normal
  int32_t body;           // -1 for static
  int32_t surface;
};
// Triangles near something. When there are more than fit, `full` says so; with `keep` the ones nearest to `focus` stay.
struct TriSoup {
  static constexpr int kMax = 512;
  int n = 0, cap = 0; Tri* t = nullptr; v3 focus{0, 0, 0}; bool keep = false, full = false;
  void reset(v3 f = {0, 0, 0}) { n = 0; full = false; focus = f; }
  void add(const Tri& x) { if (n < cap) t[n++] = x; else squeeze(x); }
  void squeeze(const Tri& x);
};
template <int N> struct SoupOf : TriSoup { Tri store[N]; SoupOf() { cap = N; t = store; } SoupOf(const SoupOf&) = delete; };

struct BvhNode { v3 lo; int32_t left; v3 hi; int32_t count; };  // count > 0: leaf, left = first triangle

struct Mesh {
  d3 origin;
  Array<v3> verts;
  Array<int32_t> idx;       // 3 per triangle, reordered to leaf order
  Array<uint8_t> surf;      // per triangle
  Array<BvhNode> nodes;
  bool soft = false;        // any soil surface
};
struct Heightfield {
  d3 origin;                // corner of cell (0,0); z of height 0
  int nx = 0, ny = 0;       // samples
  float cell = 1;
  Array<float> h;           // nx*ny
  Array<uint8_t> surf;      // per cell (nx-1)*(ny-1)
  bool soft = false;        // any soil surface
  float hmin = 0, hmax = 0;
};

enum BodyShape : int32_t { kBox, kSphere, kCylinder };
struct Body {
  int32_t alive = 0, shape = kBox;
  v3 half;                  // box half extents; sphere radius in x; cylinder radius x, half height z
  float invMass = 0;        // 0: immovable by the core
  v3 invInertia;            // principal, body frame
  float mu = 0;             // of bodywork on it; 0: as its surface has it
  int32_t surface = kConcrete;
  // pose set by the host, advanced within a frame by its velocity
  d3 pos; quat rot; v3 vel, ang;
  v3 impulse, angImpulse;   // accumulated reaction since last read, world frame
  int32_t stirred = 1;      // the host moved it since the last step
};

struct RayHit { float t; v3 n; int surface; int body; };

struct World {
  Allocator al;
  Array<Mesh*> meshes;
  Array<Heightfield*> fields;
  Array<Body> bodies;
  Soil soil{&al}; int soilTiles = 4096;                     // ruts, on any ground of a soft surface; square metres that it keeps
  uint32_t version = 1;     // of the ground: counts what is added and taken away
  bool changed = true;      // ground, gravity or surfaces are not what they were in the last step
  Surface surfaces[kSurfaceCount];
  v3 gravity{0, 0, -kGravity};
  v3 wind{0, 0, 0};
  float airDensity = 1.204f, ambientC = 20;
  explicit World(const Allocator& a) : al(a), meshes(&al), fields(&al), bodies(&al) { defaultSurfaces(surfaces); }
  ~World();
  void findSoft(); bool isSoft(const Array<uint8_t>& surf);          // which ground is soft, after a surface was changed; whether this one is
  bool softIn(double x0, double x1, double y0, double y1) const;      // whether there may be soft ground

  int addMesh(d3 origin, const float* verts, int nv, const int32_t* idx, int nt, const uint8_t* surf, int defaultSurf);
  int addField(d3 origin, int nx, int ny, float cell, const float* h, const uint8_t* surf, int defaultSurf);
  int addBody(const Body& b);
  bool removeMesh(int id); bool removeField(int id);      // their numbers are given out again

  // Collect triangles overlapping the box centre+-half, relative to ref.
  void gather(d3 ref, d3 centre, v3 half, TriSoup& out) const;
  void gatherBodies(d3 ref, d3 centre, v3 half, TriSoup& out) const;
  // Segment cast against static geometry and bodies; direction = to-from, t in [0,1].
  bool raycast(d3 from, v3 dir, RayHit& hit) const;
  // Height of the first heightfield/mesh below (x,y,zTop); -1e30 if none.
  double groundHeight(double x, double y, double zTop) const;
};

}  // namespace sh
