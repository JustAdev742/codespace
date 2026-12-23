// A virtual tire test rig: one tire on a flat or profiled road at prescribed
// load, slip angle, camber and slip ratio.
#pragma once
#include "../core/src/tire.h"
#include <cstdlib>
using namespace sh;

inline Allocator heapAlloc() {
  Allocator a;
  a.alloc = [](size_t n, size_t al, void*) -> void* { void* p = nullptr; return posix_memalign(&p, al < 16 ? 16 : al, n) ? nullptr : p; };
  a.free = [](void* p, void*) { std::free(p); };
  return a;
}
inline void addPlane(World& w, float half, int surf, float slopeX = 0) {
  float v[12] = {-half, -half, -half * slopeX, half, -half, half * slopeX, half, half, half * slopeX, -half, half, -half * slopeX};
  int32_t t[6] = {0, 1, 2, 0, 2, 3};
  w.addMesh({0, 0, 0}, v, 4, t, 2, nullptr, surf);
}

struct TireRig {
  World w; TireDef d; TireState s; TireWork o; SoupOf<TriSoup::kMax> soup;
  float z, x = 0, y = 0, Vx = 0, Vy = 0, camber = 0, yaw = 0, omega = 0, dt = 1.0f / 400;
  explicit TireRig(int surf = kAsphalt) : w(heapAlloc()) { addPlane(w, 500, surf); tireInit(d, s, 20); for (float& t : s.Tsurf) t = 70; s.Tcore = 60; s.Tgas = 20; z = d.R0 - 0.02f; }
  TireInput input() {
    TireInput in; in.hub = {x, y, z}; in.dt = dt; in.vel = {Vx, Vy, 0};
    quat q = fromAxisAngle({0, 0, 1}, yaw) * fromAxisAngle({1, 0, 0}, camber);
    in.axis = rotate(q, {0, 1, 0}); in.down = {0, 0, -1};
    return in;
  }
  void step(bool heat = false) {
    soup.n = 0; w.gather({0, 0, 0}, {x, y, z}, {0.5f, 0.5f, 0.5f}, soup);
    TireInput in = input();
    tireContact(d, s, in, w, soup, {0, 0, 0}, o);
    tirePredict(d, s, in, omega, o);
    tireFinish(d, s, in, omega, o);
    TireState keep = s; tireCommit(d, s, in, w, {0, 0, 0}, o);
    if (!heat) { for (int r = 0; r < 3; ++r) { s.Tsurf[r] = keep.Tsurf[r]; s.wear[r] = keep.wear[r]; } s.Tcore = keep.Tcore; s.Tgas = keep.Tgas; }
    x += Vx * dt; y += Vy * dt; if (absf(x) > 400) x = 0;
  }
  // The rig moves the hub without passing through the heights between; the tire is then put down anew, as in tireInit().
  void putDown() { for (int r = 0; r < 3; ++r) { s.deep[r] = 1; s.skip[r] = 0; } }
  // Find the hub height that carries load Fz.
  void setLoad(float Fz) {
    float lo = d.R0 - 0.09f, hi = d.R0;
    for (int i = 0; i < 40; ++i) {
      z = 0.5f * (lo + hi); putDown(); soup.n = 0; w.gather({0, 0, 0}, {x, y, z}, {0.5f, 0.5f, 0.5f}, soup);
      tireContact(d, s, input(), w, soup, {0, 0, 0}, o);
      if (o.Fz > Fz) lo = z; else hi = z;
    }
  }
  // Steady-state forces at slip angle alpha and slip ratio kappa, V along +x.
  void steady(float Fz, float V, float alpha, float kappa, float gamma = 0) {
    camber = gamma; Vx = V * fcos(alpha); Vy = V * fsin(alpha); setLoad(Fz);
    omega = (1 + kappa) * Vx / o.R_e;
    for (float& e : s.u[0][0]) e = 0;
    int n = 60 + (int)(3.0f / V / dt); for (int i = 0; i < n; ++i) step();
  }
};
