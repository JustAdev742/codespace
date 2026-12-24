#include "nodebeam.h"
#include <algorithm>
#include <numeric>

namespace nb {

int NodeBeam::addNode(v3 p, float mass, bool collide, float mu) {
  pos.insert(pos.end(), {p.x, p.y, p.z, 1.0f / mass});
  vel.insert(vel.end(), {0, 0, 0, 0});
  m.push_back(mass);
  nodeMu.push_back(collide ? mu : -1.0f);
  return (int)m.size() - 1;
}

int NodeBeam::addBeam(int a, int b, float k, float c, float Fy, float H, float brk) {
  auth.push_back({a, b, k, c, Fy > 0 ? Fy : 1e30f, H, brk});
  return (int)auth.size() - 1;
}

void NodeBeam::fix(int i) { pos[4 * i + 3] = 0; }

void NodeBeam::finalize(bool renumber) {
  int n = numNodes();
  map.resize(n);
  std::iota(map.begin(), map.end(), 0);
  if (renumber) {  // breadth-first numbering keeps neighbours close in memory
    std::vector<std::vector<int>> adj(n);
    for (auto& e : auth) { adj[e.a].push_back(e.b); adj[e.b].push_back(e.a); }
    std::vector<int> order;
    std::vector<char> seen(n, 0);
    for (int s = 0; s < n; ++s) {
      if (seen[s]) continue;
      seen[s] = 1; order.push_back(s);
      for (size_t h = order.size() - 1; h < order.size(); ++h)
        for (int u : adj[order[h]]) if (!seen[u]) { seen[u] = 1; order.push_back(u); }
    }
    for (int i = 0; i < n; ++i) map[order[i]] = i;
    auto p0 = pos, v0 = vel; auto m0 = m, mu0 = nodeMu;
    for (int i = 0; i < n; ++i) {
      int j = map[i];
      for (int k = 0; k < 4; ++k) { pos[4 * j + k] = p0[4 * i + k]; vel[4 * j + k] = v0[4 * i + k]; }
      m[j] = m0[i]; nodeMu[j] = mu0[i];
    }
  }
  std::vector<AuthBeam> s = auth; for (size_t i = 0; i < s.size(); ++i) s[i].id = (int)i;
  for (auto& e : s) { e.a = map[e.a]; e.b = map[e.b]; if (e.a > e.b) std::swap(e.a, e.b); }
  std::sort(s.begin(), s.end(), [](auto& x, auto& y) { return x.a != y.a ? x.a < y.a : x.b < y.b; });
  slot.assign(s.size(), 0); for (size_t i = 0; i < s.size(); ++i) slot[s[i].id] = (int)i;
  while (s.size() % 4) s.push_back({0, 0, 0, 0, 1e30f, 0, 0});
  blocks.resize(s.size() / 4);
  for (size_t i = 0; i < s.size(); ++i) {
    BeamBlock& b = blocks[i / 4]; int l = i % 4; auto& e = s[i];
    b.a[l] = e.a; b.b[l] = e.b;
    float L = e.a == e.b ? 1.0f : len(p(e.b) - p(e.a));
    b.L0[l] = L; b.k[l] = e.k; b.c[l] = e.c; b.Fy[l] = e.Fy; b.H[l] = e.H;
    b.Lmin[l] = e.brk > 0 ? L * (1 - 2 * e.brk) : -1.0f;  // compression breaks later than tension
    b.Lmax[l] = e.brk > 0 ? L * (1 + e.brk) : 1e30f;
  }
  force.assign(4 * n, 0); ext.assign(4 * n, 0);
  collideNodes.clear();
  for (int i = 0; i < n; ++i) if (nodeMu[i] >= 0) collideNodes.push_back(i);
}

template <bool LED>
void NodeBeam::stepT(float dt) {
  const int n = numNodes();
  float* P = pos.data(); float* V = vel.data(); float* F = force.data(); float* E = ext.data();
  // Start the force accumulator from external loads.
  for (int i = 0; i < n; ++i) { store4(F + 4 * i, load4(E + 4 * i)); store4(E + 4 * i, zero4()); }

  const f4 eps = splat(1e-12f);
  for (BeamBlock& b : blocks) {
    f4 ax = load4(P + 4 * b.a[0]), ay = load4(P + 4 * b.a[1]), az = load4(P + 4 * b.a[2]), aw = load4(P + 4 * b.a[3]);
    f4 bx = load4(P + 4 * b.b[0]), by = load4(P + 4 * b.b[1]), bz = load4(P + 4 * b.b[2]), bw = load4(P + 4 * b.b[3]);
    f4 dx = bx - ax, dy = by - ay, dz = bz - az, dw = bw - aw;
    transpose4(dx, dy, dz, dw);
    f4 ux = load4(V + 4 * b.b[0]) - load4(V + 4 * b.a[0]), uy = load4(V + 4 * b.b[1]) - load4(V + 4 * b.a[1]);
    f4 uz = load4(V + 4 * b.b[2]) - load4(V + 4 * b.a[2]), uw = load4(V + 4 * b.b[3]) - load4(V + 4 * b.a[3]);
    transpose4(ux, uy, uz, uw);
    f4 L = sqrt4(dx * dx + dy * dy + dz * dz + eps);
    f4 iL = splat(1.0f) / L;
    f4 L0 = load4(b.L0), k = load4(b.k), Fy = load4(b.Fy);
    f4 fe = k * (L - L0);
    f4 rate = (dx * ux + dy * uy + dz * uz) * iL;
    f4 fd = load4(b.c) * rate;
    f4 over = abs4(fe) - Fy;
    f4 yielding = gt(over, zero4());
    if (any(yielding)) {
      // Radial return for one axial spring with linear hardening H*k.
      f4 H = load4(b.H);
      f4 dl = and4(yielding, over / (k * (splat(1.0f) + H) + eps));  // plastic elongation
      f4 sg = and4(fe, splat(-0.0f));
      L0 = L0 + xor4(dl, sg);
      f4 fe2 = k * (L - L0);
      f4 Fy2 = Fy + H * k * dl;
      f4 brk = or4(lt(L0, load4(b.Lmin)), gt(L0, load4(b.Lmax)));
      brk = and4(brk, gt(k, zero4()));
      if (LED) {
        float w[4], f1[4], kk[4]; store4(w, dl * splat(0.5f) * (abs4(fe2) + Fy)); store4(f1, fe2); store4(kk, k);
        int mb = movemask(brk);
        for (int i = 0; i < 4; ++i) {
          led.plastic += w[i];
          if (mb >> i & 1) led.fracture += 0.5 * (double)f1[i] * f1[i] / kk[i];
        }
      }
      if (any(brk)) {
        int mb = movemask(brk); broken += __builtin_popcount(mb);
        f4 z = zero4();
        k = select4(brk, z, k); fe2 = select4(brk, z, fe2); fd = select4(brk, z, fd);
        store4(b.k, k); store4(b.c, select4(brk, z, load4(b.c)));
      }
      fe = fe2;
      store4(b.L0, L0); store4(b.Fy, Fy2);
    }
    if (LED) led.damping += (double)hsum(fd * rate) * dt;
    f4 s = (fe + fd) * iL;
    f4 fx = dx * s, fy = dy * s, fz = dz * s, fw = zero4();
    transpose4(fx, fy, fz, fw);
    float *fa0 = F + 4 * b.a[0], *fb0 = F + 4 * b.b[0];
    store4(fa0, load4(fa0) + fx); store4(fb0, load4(fb0) - fx);
    float *fa1 = F + 4 * b.a[1], *fb1 = F + 4 * b.b[1];
    store4(fa1, load4(fa1) + fy); store4(fb1, load4(fb1) - fy);
    float *fa2 = F + 4 * b.a[2], *fb2 = F + 4 * b.b[2];
    store4(fa2, load4(fa2) + fz); store4(fb2, load4(fb2) - fz);
    float *fa3 = F + 4 * b.a[3], *fb3 = F + 4 * b.b[3];
    store4(fa3, load4(fa3) + fw); store4(fb3, load4(fb3) - fw);
  }

  // Penalty contact with regularised Coulomb friction, four nodes at a time.
  if (!planes.empty()) {
    const int nc = (int)collideNodes.size();
    for (const Plane& pl : planes) {
      f4 nx = splat(pl.n.x), ny = splat(pl.n.y), nz = splat(pl.n.z), d = splat(pl.d);
      int i = 0;
      for (; i + 4 <= nc; i += 4) {
        const int* id = &collideNodes[i];
        f4 x = load4(P + 4 * id[0]), y = load4(P + 4 * id[1]), z = load4(P + 4 * id[2]), w = load4(P + 4 * id[3]);
        transpose4(x, y, z, w);
        f4 depth = d - (x * nx + y * ny + z * nz);
        f4 hit = gt(depth, zero4());
        if (!any(hit)) continue;
        f4 vx = load4(V + 4 * id[0]), vy = load4(V + 4 * id[1]), vz = load4(V + 4 * id[2]), vw = load4(V + 4 * id[3]);
        transpose4(vx, vy, vz, vw);
        f4 vn = vx * nx + vy * ny + vz * nz;
        f4 fel = splat(kContact) * depth;
        f4 fn = max4(fel - splat(cContact) * vn, zero4());
        fn = and4(hit, fn);
        f4 tx = vx - nx * vn, ty = vy - ny * vn, tz = vz - nz * vn;
        f4 vt = sqrt4(tx * tx + ty * ty + tz * tz + eps);
        f4 mu = splat(pl.mu) * set4(nodeMu[id[0]], nodeMu[id[1]], nodeMu[id[2]], nodeMu[id[3]]);
        f4 ft = fn * mu / max4(vt, splat(slipRef));
        f4 fx = nx * fn - tx * ft, fy = ny * fn - ty * ft, fz = nz * fn - tz * ft, fw = zero4();
        if (LED) {
          led.friction += (double)hsum(ft * vt * vt) * dt;
          led.contact += (double)hsum(and4(hit, (fel - fn) * vn)) * dt;
        }
        transpose4(fx, fy, fz, fw);
        store4(F + 4 * id[0], load4(F + 4 * id[0]) + fx); store4(F + 4 * id[1], load4(F + 4 * id[1]) + fy);
        store4(F + 4 * id[2], load4(F + 4 * id[2]) + fz); store4(F + 4 * id[3], load4(F + 4 * id[3]) + fw);
      }
      for (; i < nc; ++i) {
        int j = collideNodes[i];
        v3 u = v(j); float depth = pl.d - dot(p(j), pl.n);
        if (depth <= 0) continue;
        float vn = dot(u, pl.n), fel = kContact * depth, fn = maxf(fel - cContact * vn, 0);
        v3 t = u - pl.n * vn; float vt = len(t), ft = fn * pl.mu * nodeMu[j] / maxf(vt, slipRef);
        v3 f = pl.n * fn - t * ft;
        F[4 * j] += f.x; F[4 * j + 1] += f.y; F[4 * j + 2] += f.z;
        if (LED) { led.friction += (double)ft * vt * vt * dt; led.contact += (double)(fel - fn) * vn * dt; }
      }
    }
  }

  // Symplectic Euler.
  const f4 DT = splat(dt), G = set4(gravity.x, gravity.y, gravity.z, 0);
  const f4 xyz = set4(1, 1, 1, 0);
  for (int i = 0; i < n; ++i) {
    f4 x = load4(P + 4 * i);
    f4 im = shuffle4<3, 3, 3, 3>(x, x);
    f4 moving = gt(im, zero4());
    f4 u = load4(V + 4 * i) + and4(moving, (load4(F + 4 * i) * im + G) * DT);
    store4(V + 4 * i, u);
    store4(P + 4 * i, x + u * DT * xyz);
  }
}
template void NodeBeam::stepT<true>(float);
template void NodeBeam::stepT<false>(float);

double NodeBeam::kinetic() const {
  double e = 0;
  for (int i = 0; i < numNodes(); ++i) if (pos[4 * i + 3] > 0) e += 0.5 * m[i] * (double)len2(v(i));
  return e;
}
double NodeBeam::potential(v3 g) const {
  double e = 0;
  for (int i = 0; i < numNodes(); ++i) e -= (double)m[i] * dot(p(i), g);
  return e;
}
double NodeBeam::elastic() const {
  double e = 0;
  for (auto& b : blocks) for (int l = 0; l < 4; ++l) {
    if (b.a[l] == b.b[l]) continue;
    double x = (double)len(p(b.b[l]) - p(b.a[l])) - b.L0[l];
    e += 0.5 * b.k[l] * x * x;
  }
  return e;
}

}  // namespace nb
