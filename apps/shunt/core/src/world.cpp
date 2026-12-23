#include "world.h"

namespace sh {

void defaultSurfaces(Surface* s) {
  // Friction multipliers relative to dry asphalt; sources in docs/VALIDATION.md.
  for (int i = 0; i < kSurfaceCount; ++i) s[i] = Surface{};
  s[kAsphaltWet] = {.mu = 0.70f, .muSlide = 0.68f, .wet = 0.001f};
  s[kConcrete] = {.mu = 0.95f, .muSlide = 0.78f};
  s[kGravel] = {.mu = 0.60f, .muSlide = 0.92f, .rolling = 0.012f, .rough = 0.006f, .roughLen = 0.22f};
  s[kDirt] = {.mu = 0.65f, .muSlide = 0.90f, .rolling = 0.015f, .rough = 0.008f, .roughLen = 0.5f};
  s[kGrass] = {.mu = 0.42f, .muSlide = 0.80f, .rolling = 0.035f, .rough = 0.010f, .roughLen = 0.6f};
  s[kMud] = {.mu = 0.45f, .muSlide = 0.95f, .rolling = 0.01f,
             .kc = 13.2e3f, .kphi = 692.2e3f, .n = 0.5f, .cohesion = 4140, .tanPhi = 0.2309f, .shearK = 0.01f, .density = 1350, .depth = 0.35f};
  s[kSand] = {.mu = 0.55f, .muSlide = 0.95f, .rolling = 0.01f,
              .kc = 0.99e3f, .kphi = 1528.4e3f, .n = 1.1f, .cohesion = 1040, .tanPhi = 0.5317f, .shearK = 0.025f, .density = 1650};
  s[kSnow] = {.mu = 0.28f, .muSlide = 0.80f, .rolling = 0.012f,
              .kc = 4.37e3f, .kphi = 196.7e3f, .n = 1.6f, .cohesion = 1030, .tanPhi = 0.3541f, .shearK = 0.04f, .density = 350, .depth = 0.12f};
  s[kIce] = {.mu = 0.10f, .muSlide = 0.70f};
  s[kMetal] = {.mu = 0.60f, .muSlide = 0.80f};
  s[kRumble] = {.mu = 0.92f, .muSlide = 0.8f, .rough = 0.012f, .roughLen = 0.35f};
}

World::~World() {
  for (Mesh* m : meshes) if (m) destroy(al, m);
  for (Heightfield* f : fields) if (f) destroy(al, f);
}
template <class T> static int place(Array<T*>& list, T* x) { for (int i = 0; i < list.n; ++i) if (!list[i]) { list[i] = x; return i; } list.push(x); return list.n - 1; }
template <class T> static bool takeOut(Allocator& al, Array<T*>& list, int id) { if (id < 0 || id >= list.n || !list[id]) return false; destroy(al, list[id]); list[id] = nullptr; return true; }
void World::findSoft() {
  for (Mesh* m : meshes) if (m) m->soft = isSoft(m->surf);
  for (Heightfield* f : fields) if (f) f->soft = isSoft(f->surf);
}
bool World::isSoft(const Array<uint8_t>& surf) { for (uint8_t s : surf) if (surfaces[s].kphi > 0) { soil.reserve(soilTiles); return true; } return false; }
bool World::softIn(double x0, double x1, double y0, double y1) const {
  for (const Mesh* m : meshes) if (m && m->soft) { const BvhNode& b = m->nodes[0]; if (m->origin.x + b.lo.x < x1 && m->origin.x + b.hi.x > x0 && m->origin.y + b.lo.y < y1 && m->origin.y + b.hi.y > y0) return true; }
  for (const Heightfield* f : fields) if (f && f->soft) {
    const double c = f->cell; const int nx = f->nx - 1, ny = f->ny - 1; const auto cell = [&](double p, double at, int n) { return (int)std::floor(minf((float)n, maxf(-1.0f, (float)((p - at) / c)))); };
    const int i0 = maxi(cell(x0, f->origin.x, nx), 0), i1 = mini(cell(x1, f->origin.x, nx), nx - 1), j0 = maxi(cell(y0, f->origin.y, ny), 0), j1 = mini(cell(y1, f->origin.y, ny), ny - 1);
    for (int j = j0; j <= j1; ++j) for (int i = i0; i <= i1; ++i) if (surfaces[f->surf[j * nx + i]].kphi > 0) return true;
  }
  return false;
}
bool World::removeMesh(int id) { return takeOut(al, meshes, id) && (changed = true, ++version); }
bool World::removeField(int id) { return takeOut(al, fields, id) && (changed = true, ++version); }

// ---- triangle meshes -----------------------------------------------------------

static void triBounds(const Mesh& m, int t, v3& lo, v3& hi) {
  v3 a = m.verts[m.idx[3 * t]], b = m.verts[m.idx[3 * t + 1]], c = m.verts[m.idx[3 * t + 2]];
  lo = vmin(a, vmin(b, c)); hi = vmax(a, vmax(b, c));
}
static void swapTri(Mesh& m, int a, int b) {
  for (int k = 0; k < 3; ++k) std::swap(m.idx[3 * a + k], m.idx[3 * b + k]);
  std::swap(m.surf[a], m.surf[b]);
}
static void buildBvh(Mesh& m, int node, int first, int count, int depth) {
  v3 lo{1e30f, 1e30f, 1e30f}, hi{-1e30f, -1e30f, -1e30f}, clo = lo, chi = hi;
  for (int i = first; i < first + count; ++i) {
    v3 a, b; triBounds(m, i, a, b);
    lo = vmin(lo, a); hi = vmax(hi, b);
    v3 c = (a + b) * 0.5f; clo = vmin(clo, c); chi = vmax(chi, c);
  }
  m.nodes[node] = {lo, first, hi, count};
  v3 ext = chi - clo;
  int ax = ext.x > ext.y ? (ext.x > ext.z ? 0 : 2) : (ext.y > ext.z ? 1 : 2);
  if (count <= 4 || depth > 40 || !(ext[ax] > 0)) return;
  float mid = 0.5f * (clo[ax] + chi[ax]);
  int i = first, j = first + count - 1;
  while (i <= j) {
    v3 a, b; triBounds(m, i, a, b);
    if ((a[ax] + b[ax]) * 0.5f < mid) ++i; else swapTri(m, i, j--);
  }
  int nl = i - first;
  if (nl == 0 || nl == count) return;
  int left = m.nodes.n; m.nodes.resize(left + 2);
  m.nodes[node].left = left; m.nodes[node].count = 0;
  buildBvh(m, left, first, nl, depth + 1);
  buildBvh(m, left + 1, i, count - nl, depth + 1);
}

int World::addMesh(d3 origin, const float* v, int nv, const int32_t* ix, int nt, const uint8_t* sf, int def) { changed = true; ++version;
  Mesh* m = create<Mesh>(al);
  m->origin = origin; m->verts.al = &al; m->idx.al = &al; m->surf.al = &al; m->nodes.al = &al;
  m->verts.resize(nv); for (int i = 0; i < nv; ++i) m->verts[i] = {v[3 * i], v[3 * i + 1], v[3 * i + 2]};
  m->idx.resize(3 * nt); for (int i = 0; i < 3 * nt; ++i) m->idx[i] = ix[i];
  m->surf.resize(nt); for (int i = 0; i < nt; ++i) m->surf[i] = sf ? sf[i] : (uint8_t)def;
  m->nodes.resize(1);
  if (nt > 0) buildBvh(*m, 0, 0, nt, 0); else m->nodes[0] = {{0, 0, 0}, 0, {0, 0, 0}, 0};
  m->soft = isSoft(m->surf);
  return place(meshes, m);
}

int World::addField(d3 origin, int nx, int ny, float cell, const float* h, const uint8_t* sf, int def) { changed = true; ++version;
  Heightfield* f = create<Heightfield>(al);
  f->origin = origin; f->nx = nx; f->ny = ny; f->cell = cell; f->h.al = &al; f->surf.al = &al;
  f->h.resize(nx * ny); f->hmin = 1e30f; f->hmax = -1e30f;
  for (int i = 0; i < nx * ny; ++i) { f->h[i] = h[i]; f->hmin = minf(f->hmin, h[i]); f->hmax = maxf(f->hmax, h[i]); }
  f->surf.resize((nx - 1) * (ny - 1));
  for (int i = 0; i < f->surf.n; ++i) f->surf[i] = sf ? sf[i] : (uint8_t)def;
  f->soft = isSoft(f->surf);
  return place(fields, f);
}

int World::addBody(const Body& b) {
  for (int i = 0; i < bodies.n; ++i) if (!bodies[i].alive) { bodies[i] = b; bodies[i].alive = 1; return i; }
  bodies.push(b).alive = 1;
  return bodies.n - 1;
}

static SH_INLINE bool overlap(v3 alo, v3 ahi, v3 blo, v3 bhi) {
  return alo.x <= bhi.x && ahi.x >= blo.x && alo.y <= bhi.y && ahi.y >= blo.y && alo.z <= bhi.z && ahi.z >= blo.z;
}
void TriSoup::squeeze(const Tri& x) {
  full = true; if (!keep) return;
  const auto away = [&](const Tri& q) {                                        // squared distance from the focus to the box around the triangle
    const v3 b = q.a + q.e1, c = q.a + q.e2, lo = vmin(q.a, vmin(b, c)), hi = vmax(q.a, vmax(b, c)); return len2(vmax(vmax(lo - focus, focus - hi), {0, 0, 0}));
  };
  float most = away(x); int worst = -1; for (int i = 0; i < n; ++i) if (const float d = away(t[i]); d > most) { most = d; worst = i; }
  if (worst >= 0) t[worst] = x;
}
static void addTri(TriSoup& o, v3 a, v3 b, v3 c, int body, int surface) {
  v3 e1 = b - a, e2 = c - a, n = cross(e1, e2);
  float l = len(n);
  if (!(l > 1e-4f * std::sqrt(maxf(len2(e1), maxf(len2(e2), len2(e2 - e1)))))) return;      // a sliver less than 0.1 mm wide has no direction to speak of
  o.add({a, e1, e2, n * (1.0f / l), body, surface});
}

static void fieldCells(const Heightfield& f, v3 lo, v3 hi, int& i0, int& i1, int& j0, int& j1) {
  float ic = 1.0f / f.cell;
  i0 = maxi(0, (int)std::floor(clampf(lo.x * ic, -1.f, (float)f.nx))); i1 = mini(f.nx - 2, (int)std::floor(clampf(hi.x * ic, -1.f, (float)f.nx)));
  j0 = maxi(0, (int)std::floor(clampf(lo.y * ic, -1.f, (float)f.ny))); j1 = mini(f.ny - 2, (int)std::floor(clampf(hi.y * ic, -1.f, (float)f.ny)));
}

void World::gather(d3 ref, d3 centre, v3 half, TriSoup& out) const {
  for (const Heightfield* f : fields) if (f) {
    v3 c = tof(centre - f->origin), lo = c - half, hi = c + half, off = tof(f->origin - ref);
    if (lo.z > f->hmax || hi.z < f->hmin) continue;
    int i0, i1, j0, j1; fieldCells(*f, lo, hi, i0, i1, j0, j1);
    for (int j = j0; j <= j1; ++j) for (int i = i0; i <= i1; ++i) {
      float x0 = i * f->cell, y0 = j * f->cell, x1 = x0 + f->cell, y1 = y0 + f->cell;
      const float* h = &f->h[j * f->nx + i];
      float h00 = h[0], h10 = h[1], h01 = h[f->nx], h11 = h[f->nx + 1];
      if (maxf(maxf(h00, h10), maxf(h01, h11)) < lo.z) continue;
      int s = f->surf[j * (f->nx - 1) + i];
      v3 a = off + v3{x0, y0, h00}, b = off + v3{x1, y0, h10}, d = off + v3{x1, y1, h11}, e = off + v3{x0, y1, h01};
      addTri(out, a, b, d, -1, s); addTri(out, a, d, e, -1, s);
    }
  }
  for (const Mesh* m : meshes) {
    if (!m || !m->idx.n) continue;
    v3 c = tof(centre - m->origin), lo = c - half, hi = c + half, off = tof(m->origin - ref);
    int stack[64], sp = 0; stack[sp++] = 0;
    while (sp) {
      const BvhNode& nd = m->nodes[stack[--sp]];
      if (!overlap(nd.lo, nd.hi, lo, hi)) continue;
      if (nd.count == 0) { if (sp < 62) { stack[sp++] = nd.left + 1; stack[sp++] = nd.left; } continue; }
      for (int t = nd.left; t < nd.left + nd.count; ++t) {
        v3 tl, th; triBounds(*m, t, tl, th);
        if (overlap(tl, th, lo, hi))
          addTri(out, off + m->verts[m->idx[3 * t]], off + m->verts[m->idx[3 * t + 1]], off + m->verts[m->idx[3 * t + 2]], -1, m->surf[t]);
      }
    }
  }
}

void World::gatherBodies(d3 ref, d3 centre, v3 half, TriSoup& out) const {
  for (int i = 0; i < bodies.n; ++i) {
    const Body& b = bodies[i];
    if (!b.alive) continue;
    float r = b.shape == kSphere ? b.half.x : (b.shape == kCylinder ? std::sqrt(sq(b.half.x) + sq(b.half.z)) : len(b.half));
    v3 d = vabs(tof(b.pos - centre));
    if (d.x > half.x + r || d.y > half.y + r || d.z > half.z + r) continue;
    v3 o = tof(b.pos - ref); m3 R = tomat(b.rot);
    auto P = [&](float x, float y, float z) { return o + R * v3{x, y, z}; };
    if (b.shape == kBox) {
      v3 h = b.half;
      for (int ax = 0; ax < 3; ++ax) for (int s = -1; s <= 1; s += 2) {
        int u = (ax + 1) % 3, w = (ax + 2) % 3;
        v3 q[4];
        for (int k = 0; k < 4; ++k) {
          v3 p; p[ax] = s * h[ax];
          p[u] = ((k == 1 || k == 2) ? 1.f : -1.f) * h[u] * (float)s; p[w] = ((k >= 2) ? 1.f : -1.f) * h[w];
          q[k] = P(p.x, p.y, p.z);
        }
        addTri(out, q[0], q[1], q[2], i, b.surface); addTri(out, q[0], q[2], q[3], i, b.surface);
      }
    } else {  // cylinder or sphere as a 12-sided prism / stacked rings
      const int N = 12, rings = b.shape == kCylinder ? 1 : 6;
      for (int k = 0; k < N; ++k) {
        float a0 = 2 * kPi * k / N, a1 = 2 * kPi * (k + 1) / N;
        float c0 = fcos(a0), s0 = fsin(a0), c1 = fcos(a1), s1 = fsin(a1);
        for (int g = 0; g < rings; ++g) {
          float z0, z1, r0, r1;
          if (b.shape == kCylinder) { z0 = -b.half.z; z1 = b.half.z; r0 = r1 = b.half.x; }
          else { float p0 = kPi * (g / (float)rings - 0.5f), p1 = kPi * ((g + 1) / (float)rings - 0.5f); z0 = b.half.x * fsin(p0); z1 = b.half.x * fsin(p1); r0 = b.half.x * fcos(p0); r1 = b.half.x * fcos(p1); }
          addTri(out, P(r0 * c0, r0 * s0, z0), P(r0 * c1, r0 * s1, z0), P(r1 * c1, r1 * s1, z1), i, b.surface);
          addTri(out, P(r0 * c0, r0 * s0, z0), P(r1 * c1, r1 * s1, z1), P(r1 * c0, r1 * s0, z1), i, b.surface);
        }
        if (b.shape == kCylinder) {
          float r = b.half.x, h = b.half.z;
          addTri(out, P(0, 0, h), P(r * c0, r * s0, h), P(r * c1, r * s1, h), i, b.surface);
          addTri(out, P(0, 0, -h), P(r * c1, r * s1, -h), P(r * c0, r * s0, -h), i, b.surface);
        }
      }
    }
  }
}

static bool rayTri(v3 o, v3 d, v3 a, v3 e1, v3 e2, float& t) {
  v3 p = cross(d, e2); float det = dot(e1, p);
  if (absf(det) < 1e-12f) return false;
  float inv = 1.0f / det; v3 s = o - a;
  float u = dot(s, p) * inv; if (u < -1e-5f || u > 1.00001f) return false;
  v3 q = cross(s, e1); float v = dot(d, q) * inv; if (v < -1e-5f || u + v > 1.00001f) return false;
  float tt = dot(e2, q) * inv;
  if (tt < 0 || tt >= t) return false;
  t = tt; return true;
}

bool World::raycast(d3 from, v3 dir, RayHit& hit) const {
  hit = {1.0f, {0, 0, 1}, 0, -1};
  bool any = false;
  for (const Heightfield* f : fields) if (f) {
    v3 o = tof(from - f->origin), e = o + dir;
    // Walk cells along the ray in steps no longer than half a cell.
    float L = std::sqrt(dir.x * dir.x + dir.y * dir.y);
    int steps = mini(4096, 1 + (int)(L * hit.t / (f->cell * 0.5f)));
    int li = -99, lj = -99;
    if (minf(o.z, e.z) > f->hmax || maxf(o.z, e.z) < f->hmin) continue;
    for (int s = 0; s <= steps; ++s) {
      float t = (float)s / steps; if (t > hit.t) break;
      int i = (int)std::floor((o.x + dir.x * t) / f->cell), j = (int)std::floor((o.y + dir.y * t) / f->cell);
      if (i == li && j == lj) continue;
      li = i; lj = j;
      for (int jj = j - 1; jj <= j + 1; ++jj) for (int ii = i - 1; ii <= i + 1; ++ii) {
        if (ii < 0 || jj < 0 || ii >= f->nx - 1 || jj >= f->ny - 1) continue;
        const float* h = &f->h[jj * f->nx + ii]; float x0 = ii * f->cell, y0 = jj * f->cell, c = f->cell;
        v3 a{x0, y0, h[0]}, b{x0 + c, y0, h[1]}, d{x0 + c, y0 + c, h[f->nx + 1]}, g{x0, y0 + c, h[f->nx]};
        if (rayTri(o, dir, a, b - a, d - a, hit.t)) { any = true; hit.n = norm(cross(b - a, d - a)); hit.surface = f->surf[jj * (f->nx - 1) + ii]; hit.body = -1; }
        if (rayTri(o, dir, a, d - a, g - a, hit.t)) { any = true; hit.n = norm(cross(d - a, g - a)); hit.surface = f->surf[jj * (f->nx - 1) + ii]; hit.body = -1; }
      }
    }
  }
  for (const Mesh* m : meshes) {
    if (!m || !m->idx.n) continue;
    v3 o = tof(from - m->origin);
    int stack[64], sp = 0; stack[sp++] = 0;
    while (sp) {
      const BvhNode& nd = m->nodes[stack[--sp]];
      v3 e = o + dir * hit.t;
      if (!overlap(nd.lo, nd.hi, vmin(o, e), vmax(o, e))) continue;
      if (nd.count == 0) { if (sp < 62) { stack[sp++] = nd.left + 1; stack[sp++] = nd.left; } continue; }
      for (int t = nd.left; t < nd.left + nd.count; ++t) {
        v3 a = m->verts[m->idx[3 * t]], b = m->verts[m->idx[3 * t + 1]], c = m->verts[m->idx[3 * t + 2]];
        if (rayTri(o, dir, a, b - a, c - a, hit.t)) { any = true; hit.n = norm(cross(b - a, c - a)); hit.surface = m->surf[t]; hit.body = -1; }
      }
    }
  }
  SoupOf<TriSoup::kMax> soup;
  v3 mid = dir * 0.5f;
  gatherBodies(from, from + mid, vabs(mid) + v3{0.01f, 0.01f, 0.01f}, soup);
  for (int i = 0; i < soup.n; ++i) {
    const Tri& t = soup.t[i];
    if (rayTri({0, 0, 0}, dir, t.a, t.e1, t.e2, hit.t)) { any = true; hit.n = t.n; hit.surface = t.surface; hit.body = t.body; }
  }
  if (any && dot(hit.n, dir) > 0) hit.n = -hit.n;
  return any;
}

double World::groundHeight(double x, double y, double zTop) const {
  RayHit h;
  if (raycast({x, y, zTop}, {0, 0, -2000}, h)) return zTop - 2000.0 * h.t;
  return -1e30;
}

}  // namespace sh
