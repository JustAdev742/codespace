// Soft ground. Two parts: a store that keeps what wheels have done to the ground (ruts, the walls beside them, heaps of loose soil),
// and the balance between a tire and the soil under it.
//
// Soil carries a wheel by Bekker's pressure-sinkage relation in Wong's form, p = (kc/b + kphi) z^n, and does not come back up: it is
// a plastic bed that is as strong everywhere as the deepest pressure has left it. Its resistance to shear follows Mohr-Coulomb,
// c + p tan(phi), built up over a displacement K (Janosi-Hanamoto).
//
// Sources: M. G. Bekker, "Introduction to Terrain-Vehicle Systems", 1969; J. Y. Wong, "Theory of Ground Vehicles", ch. 2.4 (rigid and
// elastic wheels on soil, bulldozing); Z. Janosi and B. Hanamoto, "The analytical determination of drawbar pull", 1961.
#pragma once
#include "mem.h"

namespace sh {

// One cell of ground: how far its surface lies below where the level was made, and the level from which the strength of the soil is
// counted, both [m], downwards. A heap has both below zero.
struct SoilCell { float w = 0, top = 0; };
// What a wheel does to one cell in a step: presses its surface down to `to`, then takes `by` away from it (below zero: heaps soil on it) [m].
struct SoilMark { int32_t i, j; float to, by; };
struct SoilTile { int32_t x, y, next, pad; uint64_t last; SoilCell c[256]; };

// Tiles of one square metre with 16 x 16 cells, taken from a fixed store when a wheel marks the ground there for the first time. When
// they are used up, the one that has not been marked for the longest time becomes even ground again.
struct Soil {
  static constexpr int kSide = 16; static constexpr float kCell = 1.0f / 16, kHeap = 0.15f, kDeep = 0.8f;      // cells per metre; highest heap and deepest hole [m]
  const Allocator* al; Array<SoilTile> tile; Array<int32_t> head; int used = 0;
  uint64_t sum = 0;                                         // of all cells, in any order: what they add to the state hash
  explicit Soil(const Allocator* a) : al(a), tile(a), head(a) {}
  void reserve(int tiles) { if (!tile.n) resize(tiles); }
  void resize(int tiles);                                   // makes a new store; the ground is even again
  void clear(); void relink();                              // relink: after `tile` and `used` were overwritten
  const SoilTile* find(int32_t x, int32_t y) const { if (!used) return nullptr; for (int t = head[bucket(x, y)]; t >= 0; t = tile[t].next) if (tile[t].x == x && tile[t].y == y) return &tile[t]; return nullptr; }
  double depth(double x, double y) const;                   // of the surface below where it was made [m]
  void apply(const SoilMark* m, int n, uint64_t step);
  void touch(double x0, double x1, double y0, double y1, uint64_t step);      // keeps what lies there from being forgotten in this step
 private:
  int bucket(int32_t x, int32_t y) const { return (int)(((uint32_t)x * 73856093u ^ (uint32_t)y * 19349663u) & (uint32_t)(head.n - 1)); }
  SoilTile* fresh(int32_t x, int32_t y, uint64_t step);
};

// Reads cells one after the other; remembers the last tile.
struct SoilLook {
  const Soil& s; const SoilTile* t = nullptr; int32_t x = INT32_MIN, y = 0;
  SoilCell at(int32_t i, int32_t j) {
    if (const int32_t tx = i >> 4, ty = j >> 4; tx != x || ty != y) { x = tx; y = ty; t = s.find(tx, ty); }
    return t ? t->c[(j & 15) * Soil::kSide + (i & 15)] : SoilCell{};
  }
  SoilCell mid(double x, double y);                         // between the four nearest cells; x, y [m]
};

// Where one rib of a tire may press on the ground: 16 rays from its centre, all the same angle apart.
struct SoilArc {
  static constexpr int kN = 16;
  float c[kN];                     // how far the undeformed tread reaches below the level of the ground at each ray [m]
  float up[kN];                    // 1 / cosine between the ray and the ground's normal
  float w[kN], s[kN];              // surface now, and how deep it lies below `top` [m]
  float soft[kN];                  // 1 / (kc/b + kphi) of the soil there, 0: hard
  float end[kN];                   // depth of hard ground below the soft [m]
  float n = 1;                     // exponent
};
// Presses the tread and the soil against each other until every point of the soil carries what lies on it. The casing pushes with
// F(d) = d (k1 + k2 d), and 1 MN/m more beyond `rim`; `area` is the ground that belongs to one ray [m^2]. pen: how far the tread is
// pressed in at each ray [m]; a.w: where the surface ends up. Returns a bit for every ray where the soil gives way. firm: pressure per pen^2 [Pa/m^2], the starting point, kept from step to step.
uint32_t soilBalance(SoilArc& a, float R, float dphi, float area, float k1, float k2, float rim, float& firm, float pen[SoilArc::kN]);

}  // namespace sh
