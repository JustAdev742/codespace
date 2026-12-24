// Procedural car bodies.
//
// The lower body is a wall S(column, v) that runs from the middle of the nose around
// one side to the middle of the tail; v goes from the sill to the shoulder line. The
// other side is its mirror image. Bonnet, boot and roof are caps, the greenhouse joins
// two loops. Every surface is cut into panels along the same lines as a real car.
#include "bodykit.h"
#include "tracks.h"
#include <cstdio>

namespace sh {
namespace {

constexpr float kSheetMesh = 0.065f;          // longest edge of the triangles of a panel [m]: a crumple is 30 cm long

struct Shape {
  float xf, xr, W, H, c;                                     // nose, tail, half width, height, sill height
  float xCowl, xHeadF, xHeadR, xDeck;                        // windscreen base and top, rear glass top and base
  float bowF, bowR, bowW, cornF, cornR, wF, wR;              // plan curvature; half width at nose and tail relative to W
  float wBelt, wRoof, roofDrop;
  float riseF, riseR;                                        // bumper undersides above the sill
  int doors; float door[4];                                  // door cuts, front to back
  bool bed = false, tallTail = false, cladding = false;
  Curve shoulder;
};

Shape shapeFor(const Spec& s) {
  Shape h{}; float wb = s.wheelbase, c = s.clearance + 0.03f, D = s.height - c; h.xf = s.frontOverhang; h.xr = h.xf - s.length; h.W = s.width * 0.5f; h.H = s.height; h.c = c;
  h.bowF = 0.13f; h.bowR = 0.07f; h.bowW = 0.16f; h.cornF = 0.42f; h.cornR = 0.26f; h.wF = 0.94f; h.wR = 0.95f; h.wBelt = h.W * 0.865f; h.wRoof = h.W * 0.66f; h.roofDrop = 0.055f; h.riseF = 0.03f; h.riseR = 0.09f; h.doors = 4;
  auto z = [&](float k) { return c + D * k; };
  Curve& q = h.shoulder;
  switch (s.style) {
    case kHatch: h.xCowl = -0.14f * wb; h.xHeadF = -0.43f * wb; h.xHeadR = h.xr + 0.42f; h.xDeck = h.xr + 0.13f; h.tallTail = true; h.doors = 2; h.door[0] = -0.17f * wb; h.door[1] = -0.62f * wb;
      q.add(h.xf, z(0.44f)); q.add(h.xCowl, z(0.635f)); q.add(-0.6f * wb, z(0.67f)); q.add(h.xr, z(0.71f)); break;
    case kCoupe: h.xCowl = -0.235f * wb; h.xHeadF = -0.50f * wb; h.xHeadR = -0.80f * wb; h.xDeck = -1.10f * wb; h.doors = 2; h.door[0] = -0.225f * wb; h.door[1] = -0.70f * wb; h.wBelt = h.W * 0.84f; h.wRoof = h.W * 0.62f; h.cornF = 0.5f;
      q.add(h.xf, z(0.41f)); q.add(h.xCowl, z(0.635f)); q.add(-0.6f * wb, z(0.655f)); q.add(-1.0f * wb, z(0.70f)); q.add(h.xr, z(0.71f)); break;
    case kSuv: h.xCowl = -0.13f * wb; h.xHeadF = -0.36f * wb; h.xHeadR = h.xr + 0.34f; h.xDeck = h.xr + 0.10f; h.tallTail = true; h.cladding = true; h.door[0] = -0.17f * wb; h.door[1] = -0.50f * wb; h.door[2] = -0.80f * wb;
      q.add(h.xf, z(0.52f)); q.add(h.xCowl, z(0.625f)); q.add(-0.6f * wb, z(0.65f)); q.add(h.xr, z(0.67f)); h.wRoof = h.W * 0.70f; break;
    case kPickup: h.xCowl = -0.13f * wb; h.xHeadF = -0.27f * wb; h.xHeadR = -0.605f * wb; h.xDeck = -0.63f * wb; h.bed = true; h.cladding = true; h.door[0] = -0.15f * wb; h.door[1] = -0.385f * wb; h.door[2] = -0.605f * wb;
      q.add(h.xf, z(0.54f)); q.add(h.xCowl, z(0.60f)); q.add(-0.4f * wb, z(0.605f)); q.add(h.xr, z(0.605f)); h.cornF = 0.26f; h.cornR = 0.14f; h.bowF = 0.09f; h.bowR = 0.02f; h.wF = 0.96f; h.wR = 0.985f; h.wBelt = h.W * 0.875f; h.wRoof = h.W * 0.70f; h.riseF = 0.10f; h.riseR = 0.16f; break;
    case kVan: h.xCowl = 0.12f * wb; h.xHeadF = -0.10f * wb; h.xHeadR = h.xr + 0.10f; h.xDeck = h.xr + 0.05f; h.tallTail = true; h.doors = 2; h.door[0] = 0.02f * wb; h.door[1] = -0.30f * wb;
      q.add(h.xf, z(0.42f)); q.add(h.xCowl, z(0.53f)); q.add(-0.3f * wb, z(0.55f)); q.add(h.xr, z(0.55f)); h.wRoof = h.W * 0.84f; h.wBelt = h.W * 0.94f; h.cornR = 0.12f; break;
    default: h.xCowl = -0.17f * wb; h.xHeadF = -0.46f * wb; h.xHeadR = -0.86f * wb; h.xDeck = -1.12f * wb; h.door[0] = -0.17f * wb; h.door[1] = -0.505f * wb; h.door[2] = -0.825f * wb;
      q.add(h.xf, z(0.43f)); q.add(h.xCowl, z(0.63f)); q.add(-0.6f * wb, z(0.655f)); q.add(-1.05f * wb, z(0.69f)); q.add(h.xr, z(0.705f));
  }
  if (const BodySpec& b = s.body; b.set) {
    h.xCowl = b.cowl; h.xHeadF = b.roofFront; h.xHeadR = b.roofRear; h.xDeck = b.deck; h.wBelt = b.beltWidth; h.wRoof = b.roofWidth; h.doors = b.cuts > 2 ? 4 : 2; for (int i = 0; i < b.cuts; ++i) h.door[i] = b.door[i];
    q.n = 0; for (int i = 0; i < b.belts; ++i) q.add(b.belt[i][0], b.belt[i][1]);
  }
  return h;
}

struct Builder {
  const Spec& s; const Model& m; Out o; Shape h; bool electric;
  struct Arch { float x, z, r; } arch[8]; int nArch = 0;
  struct Col { float x, y, nx, ny; int zone; };              // zone: 0 nose, 1 front corner, 2 side, 3 rear corner, 4 tail
  Array<Col> col; float row[24]; int rows = 0;

  Builder(const Spec& s_, const Model& m_, BodyMesh& b) : s(s_), m(m_), o{b}, h(shapeFor(s_)), electric(s_.engineKind == 2), col(b.pos.al) {
    for (int i = 0; i < s.axles; ++i) { float R = 0.3f; for (auto& w : m.wheels) if (w.axle == i) R = m.tires[w.tire].R0; arch[nArch++] = {s.axle[i].x, R, R + (h.cladding ? 0.085f : 0.052f)}; }
  }

  float frontX(float y, float in) const { float w = h.W * h.wF - in, a = absf(y), ry = 0.30f; float e = clampf((a - (w - ry)) / ry, 0, 1); return h.xf - in - h.bowF * sq(a / h.W) - h.cornF * (1 - std::sqrt(maxf(1 - e * e, 0.0f))); }
  float sideY(float x) const {                               // half width along the side at the widest line
    float a = h.xf - h.bowF - h.cornF, b = h.xr + h.bowR + h.cornR, t0 = clampf((x + 0.15f * s.wheelbase) / (a + 0.15f * s.wheelbase), 0, 1), t1 = clampf((x + 0.85f * s.wheelbase) / (b + 0.85f * s.wheelbase), 0, 1);
    return h.W * (1 - (1 - h.wF) * t0 * t0 - (1 - h.wR) * t1 * t1);
  }
  // Inward offset of the wall by height: tucked sill, hollow door, crisp crease, shoulder.
  static float sideIn(float v) { static const float V[] = {0, .10f, .22f, .42f, .60f, .66f, .84f, 1}, D[] = {.060f, .022f, .014f, .018f, .004f, .0f, .014f, .050f}; int i = 0; while (i < 6 && v > V[i + 1]) ++i; float t = clampf((v - V[i]) / (V[i + 1] - V[i]), 0, 1); return mix(D[i], D[i + 1], t); }
  static float noseIn(float v) { static const float V[] = {0, .10f, .28f, .46f, .60f, .80f, .93f, 1}, D[] = {.090f, .030f, .005f, .0f, .016f, .050f, .100f, .160f}; int i = 0; while (i < 6 && v > V[i + 1]) ++i; float t = clampf((v - V[i]) / (V[i + 1] - V[i]), 0, 1); return mix(D[i], D[i + 1], t); }
  static float tailIn(float v) { static const float V[] = {0, .14f, .30f, .50f, .62f, .90f, .97f, 1}, D[] = {.120f, .020f, .0f, .004f, .030f, .040f, .030f, .040f}; int i = 0; while (i < 6 && v > V[i + 1]) ++i; float t = clampf((v - V[i]) / (V[i + 1] - V[i]), 0, 1); return mix(D[i], D[i + 1], t); }
  // The underside sweeps up behind the rear wheels, so that the tires show from behind.
  float bottomZ(const Col& c) const {
    float k = c.zone < 2 ? h.riseF * (1 - sq(c.ny)) : 0, axle = s.axle[s.axles - 1].x, t = clampf((axle - 0.36f - c.x) / maxf(axle - 0.36f - h.xr, 0.05f), 0, 1);
    return h.c + k + h.riseR * 1.45f * t + (c.x > 0 ? h.riseF * 0.4f * clampf(c.x / h.xf, 0, 1) : 0);
  }
  float topZ(float x) const { return h.shoulder(x); }
  v3 wall(const Col& c, float v) const {
    float side = sq(c.ny), in = sideIn(v) * side + (c.zone < 2 ? noseIn(v) : tailIn(v)) * (1 - side);
    float zb = bottomZ(c), zt = topZ(c.x), z = mix(zb, zt, v);
    v3 p{c.x - c.nx * in, c.y - c.ny * in, z};
    if (c.zone == 2) p.y += flare(p.x, p.z);
    return p;
  }
  float flare(float x, float z) const { float f = 0; for (int i = 0; i < nArch; ++i) { float d = std::sqrt(sq(x - arch[i].x) + sq(z - arch[i].z)) - arch[i].r; if (d > -0.2f) f = maxf(f, (h.cladding ? 0.030f : 0.018f) * std::sqrt(maxf(0.0f, 1 - clampf(absf(d) / 0.16f, 0, 1)))); } return f; }

  void columns() {
    float wIn = h.W * h.wF - 0.30f;
    const float yf[] = {0, .14f, .28f, .42f, .56f, .70f, .85f, 1};
    for (float t : yf) { float y = wIn * t, e = 2 * h.bowF * y / sq(h.W), l = std::sqrt(1 + e * e); col.push({frontX(y, 0), y, 1 / l, e / l, 0}); }
    for (int i = 1; i <= 9; ++i) { float a = 0.5f * kPi * i / 9, e = fsin(a), y = wIn + 0.30f * e; float dx = h.cornF * e / maxf(fcos(a), 1e-3f) / 0.30f + 2 * h.bowF * y / sq(h.W), l = std::sqrt(1 + dx * dx); float n = i == 9 ? 0 : 1 / l; col.push({frontX(y, 0), y, n, i == 9 ? 1 : dx / l, i == 9 ? 2 : 1}); }
    // Side: fine near the arches, with columns exactly on the door cuts.
    float x0 = col[col.n - 1].x, x1 = h.xr + h.bowR + h.cornR; float key[16]; int nk = 0; key[nk++] = x0;
    float cand[8]; int nc = 0; for (int i = 0; i < (h.doors == 4 ? 3 : 2); ++i) cand[nc++] = h.door[i]; if (h.bed) cand[nc++] = h.xDeck; cand[nc++] = x1;
    for (int i = 0; i < nc; ++i) if (cand[i] < key[nk - 1] - 0.02f && cand[i] >= x1) key[nk++] = cand[i];
    for (int k = 0; k + 1 < nk; ++k) {
      float x = key[k];
      while (x > key[k + 1] + 1e-4f) { float step = 0.12f; for (int i = 0; i < nArch; ++i) if (absf(x - 0.03f - arch[i].x) < arch[i].r + 0.10f) step = 0.05f; float left = x - key[k + 1]; int n = maxi(1, (int)(left / step + 0.5f)); x = n == 1 ? key[k + 1] : x - left / n; col.push({x, sideY(x), 0, 1, 2}); }
    }
    float wR = sideY(x1), in = wR - 0.16f;
    for (int i = 1; i <= 7; ++i) { float a = 0.5f * kPi * i / 7, y = in + 0.16f * fcos(a), xx = x1 - h.cornR * fsin(a) - (i == 7 ? 0 : 0); float nx = -fsin(a) * 0.16f, ny = fcos(a) * h.cornR, l = std::sqrt(nx * nx + ny * ny); col.push({xx, y, nx / l, ny / l, i == 7 ? 4 : 3}); }
    float xe = col[col.n - 1].x; for (int i = 1; i <= 6; ++i) { float t = 1 - i / 6.0f, y = in * t; col.push({xe - h.bowR * (1 - t * t), y, -1, 0.10f * t, 4}); }
    const float rv[] = {0, .05f, .10f, .18f, .28f, .38f, .46f, .54f, .60f, .66f, .74f, .82f, .90f, .95f, 1}; for (float v : rv) row[rows++] = v;
  }

  // One patch of the wall as a part. Triangles inside a wheel arch are dropped and the edge follows the arch circle.
  template <class F> void patch(const char* nameL, const char* nameR, int panelL, int panelR, int mat, F&& take, float hemGap = 0.0032f, float push = 0) {
    int nc = col.n; Array<int32_t> id(col.al); id.resize(nc * rows); for (auto& q : id) q = -1;
    float u0 = 1e9f, u1 = -1e9f, w0 = 1e9f, w1 = -1e9f;
    for (int i = 0; i + 1 < nc; ++i) for (int j = 0; j + 1 < rows; ++j) if (take(i, j)) { float s0 = run(i), s1 = run(i + 1); u0 = minf(u0, s0); u1 = maxf(u1, s1); w0 = minf(w0, row[j]); w1 = maxf(w1, row[j + 1]); }
    o.begin(nameL, panelL, mat);
    auto vert = [&](int i, int j) {
      int& q = id[j * nc + i]; if (q >= 0) return q;
      const Col& c = col[i]; v3 p = wall(c, row[j]) + v3{c.nx, c.ny, 0} * push;
      return q = o.v(p, (run(i) - u0) / maxf(u1 - u0, 1e-3f), (row[j] - w0) / maxf(w1 - w0, 1e-3f));
    };
    // Triangles that cross a wheel arch are cut exactly along its circle.
    struct Cut { int a, b, v; }; Array<Cut> cuts(col.al);
    auto dist = [&](int q) { v3 p = o.m.pos[q]; return archDist(p.x, p.z); };
    auto cut = [&](int a, int b) {
      if (a > b) { int t = a; a = b; b = t; } for (const Cut& c : cuts) if (c.a == a && c.b == b) return c.v;
      v3 A = o.m.pos[a], B = o.m.pos[b]; float lo = 0, hi = 1, da = dist(a); for (int k = 0; k < 14; ++k) { float m1 = 0.5f * (lo + hi); v3 q = lerp(A, B, m1); if ((archDist(q.x, q.z) > 0) == (da > 0)) lo = m1; else hi = m1; }
      float t = 0.5f * (lo + hi); int v = o.v(lerp(A, B, t), mix(o.m.uv[2 * a], o.m.uv[2 * b], t), mix(o.m.uv[2 * a + 1], o.m.uv[2 * b + 1], t)); cuts.push({a, b, v}); return v;
    };
    auto emit = [&](int a, int b, int c) {
      int q[3] = {a, b, c}, in = 0; for (int k : q) if (dist(k) < 0) ++in;
      if (in == 3) return; if (in == 0) { o.tri(a, b, c); return; }
      int poly[4], n = 0; for (int k = 0; k < 3; ++k) { int u = q[k], w = q[(k + 1) % 3]; bool iu = dist(u) < 0, iw = dist(w) < 0; if (!iu) poly[n++] = u; if (iu != iw) poly[n++] = cut(u, w); }
      for (int k = 1; k + 1 < n; ++k) o.tri(poly[0], poly[k], poly[k + 1]);
    };
    for (int i = 0; i + 1 < nc; ++i) for (int j = 0; j + 1 < rows; ++j) if (take(i, j)) {
      int q[4] = {vert(i, j), vert(i + 1, j), vert(i + 1, j + 1), vert(i, j + 1)};
      if (len2(o.m.pos[q[0]] - o.m.pos[q[2]]) <= len2(o.m.pos[q[1]] - o.m.pos[q[3]])) { emit(q[0], q[1], q[2]); emit(q[0], q[2], q[3]); } else { emit(q[0], q[1], q[3]); emit(q[1], q[2], q[3]); }
    }
    if (!o.end()) return; o.refine(kSheetMesh);
    if (hemGap > 0) { o.hem(hemGap, 0.022f); int n = o.m.part.n; BodyPart hemPart = o.m.part[n - 1]; (void)hemPart; mirrorTwo(nameR, panelR); }
    else o.mirror(nameR, panelR);
  }
  void mirrorTwo(const char* name, int panel) {              // panel and its hem
    int n = o.m.part.n; BodyPart a = o.m.part[n - 2], b = o.m.part[n - 1]; const int first = o.m.pos.n;
    for (const BodyPart& s_ : {a, b}) {
      o.begin(name, panel, s_.material);
      for (int i = 0; i < s_.nv; ++i) { v3 p = o.m.pos[s_.v0 + i]; float u = o.m.uv[2 * (s_.v0 + i)], w = o.m.uv[2 * (s_.v0 + i) + 1]; o.kin = o.kinOf(s_.v0 + i, first - a.v0); o.v({p.x, -p.y, p.z}, u, w); } o.kin = {};
      int off = o.m.pos.n - s_.nv - s_.v0; for (int i = 0; i < s_.ni; i += 3) { int A = o.m.idx[s_.i0 + i], B = o.m.idx[s_.i0 + i + 1], C = o.m.idx[s_.i0 + i + 2]; o.m.idx.push(A + off); o.m.idx.push(C + off); o.m.idx.push(B + off); }
      o.end();
    }
  }
  float run(int i) const { float d = 0; for (int k = 1; k <= i; ++k) d += std::sqrt(sq(col[k].x - col[k - 1].x) + sq(col[k].y - col[k - 1].y)); return d; }
  float archDist(float x, float z) const { float d = 1e9f; for (int i = 0; i < nArch; ++i) d = minf(d, std::sqrt(sq(x - arch[i].x) + sq(z - arch[i].z)) - arch[i].r); return d; }
  int rowAt(float v) const { for (int j = 0; j < rows; ++j) if (row[j] >= v - 1e-4f) return j; return rows - 1; }
  float yf(int i) const { return absf(col[i].y) / (h.W * h.wF); }

  void walls() {
    int side0 = 0, side1 = 0, tail0 = 0; for (int i = 0; i < col.n; ++i) { if (col[i].zone < 2) side0 = i + 1; if (col[i].zone <= 2) side1 = i; if (col[i].zone < 4) tail0 = i; }
    int sill = rowAt(h.cladding ? 0.18f : 0.05f), lamp0 = rowAt(0.66f), lamp1 = rowAt(0.90f), low0 = rowAt(0.10f), low1 = rowAt(0.38f), bumperTop = rowAt(0.60f), grille1 = rowAt(0.90f);
    int lampIn = 0; while (yf(lampIn) < 0.40f) ++lampIn; int lampOut = side0 - 2; int grilleOut = lampIn; int lowOut = 0; while (yf(lowOut) < 0.52f) ++lowOut;
    int tl0 = side1 + 1; int tl1 = tail0 + 1; for (int i = tail0; i < col.n && yf(i) > 0.52f; ++i) tl1 = i + 1;
    bool grille = !electric;
    auto isLamp = [=](int i, int j) { return i >= lampIn && i < lampOut && j >= lamp0 && j < lamp1; };
    auto isGrille = [=](int i, int j) { return grille && i < grilleOut && j >= lamp0 && j < grille1; };
    auto isLow = [=](int i, int j) { return i < lowOut && j >= low0 && j < low1; };
    auto isTail = [=](int i, int j) { return i >= tl0 && i < tl1 && j >= lamp0 && j < lamp1; };
    int d0 = colAt(h.door[0]), d1 = colAt(h.door[1]), d2 = h.doors == 4 ? colAt(h.door[2]) : d1; int fEnd = side0;
    patch("bumper_front", "bumper_front", kBumperF, kBumperF, kPaint, [&](int i, int j) { return i < fEnd && j < (i < side0 - 3 ? lamp0 : bumperTop) && j >= 1 && !isLow(i, j) && !isGrille(i, j); }, 0);
    patch("splitter", "splitter", kBumperF, kBumperF, kTrim, [&](int i, int j) { return i < fEnd && j < 1; }, 0);
    patch("intake", "intake", kBumperF, kBumperF, kGrille, [&](int i, int j) { return isLow(i, j); }, 0, -0.03f);
    patch("grille", "grille", kBumperF, kBumperF, kGrille, [&](int i, int j) { return isGrille(i, j); }, 0, -0.012f);
    patch("headlight_l", "headlight_r", kHeadlightL, kHeadlightR, kHeadlight, [&](int i, int j) { return isLamp(i, j); }, 0.002f, -0.004f);
    patch("nose", "nose", kBumperF, kBumperF, kPaint, [&](int i, int j) { return i < side0 - 3 && j >= lamp0 && !isLamp(i, j) && !isGrille(i, j); }, 0);
    patch("fender_l", "fender_r", kFenderL, kFenderR, kPaint, [&](int i, int j) { bool f = i >= side0 - 3 && i < d0 && j >= sill; if (i < fEnd) f = f && j >= bumperTop; return f && !isLamp(i, j); });
    patch("door_fl", "door_fr", kDoorFL, kDoorFR, kPaint, [&](int i, int j) { return i >= d0 && i < d1 && j >= sill; }, 0.0036f);
    if (h.doors == 4) patch("door_rl", "door_rr", kDoorRL, kDoorRR, kPaint, [&](int i, int j) { return i >= d1 && i < d2 && j >= sill; }, 0.0036f);
    int bedCol = h.bed ? colAt(h.xDeck) : d2;
    if (h.bed && bedCol > d2) patch("cab_l", "cab_r", kShell, kShell, kPaint, [&](int i, int j) { return i >= d2 && i < bedCol && j >= sill; });
    patch("quarter_l", "quarter_r", kQuarterL, kQuarterR, kPaint, [&](int i, int j) { return i >= bedCol && i < tail0 && j >= sill && !(i >= side1 && j < bumperTop) && !isTail(i, j); });
    patch("sill", "sill", kShell, kShell, h.cladding ? kTrim : kPaint, [&](int i, int j) { return i >= fEnd && i < side1 && j < sill; }, 0);
    patch("bumper_rear", "bumper_rear", kBumperR, kBumperR, h.bed ? kChrome : kPaint, [&](int i, int j) { return i >= side1 && j >= low0 && j < bumperTop; }, 0);
    patch("diffuser", "diffuser", kBumperR, kBumperR, kTrim, [&](int i, int j) { return i >= side1 && j < low0; }, 0);
    patch("taillight_l", "taillight_r", kTaillightL, kTaillightR, kTaillight, [&](int i, int j) { return isTail(i, j); }, 0.002f, 0.004f);
    patch("tailgate", "tailgate", kBoot, kBoot, kPaint, [&](int i, int j) { return i >= tail0 && j >= bumperTop && !isTail(i, j); }, 0);
    // Number plates.
    float zp = mix(h.c + h.riseF, topZ(h.xf), 0.49f), xp = h.xf + 0.012f;
    o.begin("plate_front", kBumperF, kPlate); plate(xp, zp, 1); o.end();
    float zr = mix(h.c + h.riseR * 1.45f, topZ(h.xr), h.tallTail || h.bed ? 0.45f : 0.74f), xq = h.xr - 0.012f + (h.tallTail || h.bed ? 0 : 0.036f);
    o.begin("plate_rear", kBumperR, kPlate); plate(xq, zr, -1); o.end();
  }
  void plate(float x, float z, float d) { float w = 0.26f, t = 0.056f; int a = o.v({x, w * d, z - t}, 1, 0), b = o.v({x, -w * d, z - t}, 0, 0), c = o.v({x, -w * d, z + t}, 0, 1), e = o.v({x, w * d, z + t}, 1, 1); o.quad(b, a, e, c); }
  int colAt(float x) const { for (int i = 0; i < col.n; ++i) if (col[i].zone >= 2 && col[i].x <= x + 1e-3f) return i; return col.n - 1; }

  // ---- caps: bonnet, boot, shoulder ledges ------------------------------------------------
  float yShoulder(float x) const { return sideY(x) - sideIn(1); }
  float capZ(float x, float y) const { float zs = topZ(x), w = maxf(yShoulder(x), 0.2f), t = clampf(absf(y) / w, 0, 1); float crown = 0.050f + 0.020f * smooth01((h.xf - x) / 0.6f); float z = zs + crown * (1 - t * t) - 0.0f; if (x > 0.0f) z -= 0.02f * sq(x / h.xf); z += 0.012f * bump(absf(y) / w, 0.55f, 0.22f) * smooth01((h.xf - 0.1f - x) / 0.4f) * (x > h.xCowl ? 1 : 0); return z; }
  float cowlX(float y) const { return h.xCowl + 0.06f - h.bowW * sq(y / h.wBelt); }
  float deckX(float y) const { return h.xDeck - 0.03f + 0.10f * sq(y / h.wBelt) * (h.bed ? 0 : 1); }
  void caps() {
    int n0 = 0, nSide = 0; for (int i = 0; i < col.n; ++i) { if (col[i].zone < 2) n0 = i + 1; if (col[i].zone <= 2) nSide = i; }
    int nc = colAt(h.xCowl + 0.05f);
    float yh = 0.80f;                                        // bonnet half width relative to the shoulder
    auto top = [&](int i) { return wall(col[i], 1.0f); };
    // Edge of the bonnet opening that belongs to wall column i.
    auto inner = [&](int i) { v3 p = top(i); if (i >= n0) return v3{p.x, yShoulder(p.x) * yh, 0}; float y = p.y * yh; return v3{p.x - 0.05f - 0.02f * (float)i / n0, y, 0}; };
    o.begin("nose_cap", kFenderL, kPaint);
    o.grid(nc, 1, [&](int i, int j) { v3 a = top(i); if (j == 0) return a; v3 b = inner(i); b.z = capZ(b.x, b.y); return b; }); o.end(); fixUp(); o.refine(kSheetMesh); o.mirror("nose_cap", kFenderR);
    // Bonnet: lines run from its front edge to the cowl.
    o.begin("bonnet", kBonnet, kPaint);
    auto frontEdge = [&](float y) { float a = absf(y); for (int i = 0; i + 1 <= n0; ++i) { v3 p = inner(i), q = inner(i + 1); if (a <= q.y + 1e-5f && q.y > p.y) return mix(p.x, q.x, clampf((a - p.y) / (q.y - p.y), 0, 1)); } return inner(n0).x; };
    o.grid(20, 14, [&](int i, int j) { float t = -1 + 2.0f * i / 20; float s1 = j / 14.0f; float yw = yShoulder(inner(n0).x) * yh * t; float x0 = frontEdge(yw), x1 = cowlX(yw) ; float x = mix(x0, x1, s1); float y = t * yh * yShoulder(minf(x, inner(n0).x)); return v3{x, y, capZ(x, y)}; }); o.end(); fixUp(); o.refine(kSheetMesh); o.hem(0.0035f, 0.03f);
    // Shoulder ledge beside the cabin.
    int nd = h.bed ? colAt(h.xDeck) : colAt(maxf(h.xDeck, col[nSide].x + 0.001f));
    o.begin("ledge_l", kShell, kPaint); o.grid(nd - nc, 1, [&](int i, int j) { v3 a = top(nc + i); if (j == 0) return a; return v3{a.x, h.wBelt * beltTaper(a.x), beltZ(a.x)}; }); o.end(); fixUp(); o.refine(kSheetMesh); o.mirror("ledge_r", kShell);
    if (h.bed) { bedBox(nd); return; }
    // Deck: from the rear glass to the tail, closing on the wall's top edge.
    int nt = col.n - 1 - nd;
    o.begin("deck_side", kQuarterL, kPaint); auto innerR = [&](int i) { v3 p = top(nd + i); return v3{maxf(p.x, h.xr + 0.11f), p.y * 0.86f, 0}; };
    o.grid(nt, 1, [&](int i, int j) { v3 a = top(nd + i); if (j == 0) return a; v3 b = innerR(i); b.z = deckZ(b.x, b.y); return b; }); o.end(); fixUp(); o.refine(kSheetMesh); o.mirror("deck_side", kQuarterR);
    // Its corners at the back are those of the strip behind it, as with the roof.
    o.begin("boot", kBoot, kPaint); float xe = h.xr + 0.11f; Array<float> line(o.m.pos.al); line.push(1.0f);
    for (int i = nd; i < col.n; ++i) if (const v3 p = top(i); p.x <= xe) if (const float t = p.y / yTop(xe); t > 0.02f && t < line[line.n - 1] - 0.02f) line.push(t);
    const int half = line.n;
    o.grid(2 * half, 6, [&](int i, int j) { float t = i == half ? 0.0f : i < half ? line[i] : -line[2 * half - i]; float s1 = j / 6.0f; float yb = 0.86f * yTop(mix(h.xDeck, xe, s1)); float y = yb * t; float x = mix(xe, deckX(y), 1 - s1); return v3{x, y, deckZ(x, y)}; }); o.end(); fixUp(); o.refine(kSheetMesh); if (!h.tallTail) o.hem(0.0035f, 0.03f);
  }
  float yTop(float x) const { for (int i = 0; i + 1 < col.n; ++i) if (col[i].zone >= 2 && col[i + 1].x < x) { v3 a = wall(col[i], 1), b = wall(col[i + 1], 1); return mix(a.y, b.y, clampf((x - a.x) / (b.x - a.x), 0, 1)); } return wall(col[col.n - 7], 1).y; }
  float deckZ(float x, float y) const { float zs = topZ(x), w = maxf(yTop(x), 0.2f), t = clampf(absf(y) / w, 0, 1); float lip = h.tallTail ? 0 : 0.022f * smooth01((x - h.xr < 0.35f ? (0.35f - (x - h.xr)) / 0.25f : 0)); return zs + (0.030f + lip) * (1 - t * t * t * t); }
  float beltTaper(float x) const { float t = clampf((x + 0.55f * s.wheelbase) / (h.xr + 0.55f * s.wheelbase), 0, 1), f = clampf((x + 0.45f * s.wheelbase) / (h.xCowl + 0.45f * s.wheelbase), 0, 1); return 1 - (h.bed ? 0 : 0.07f) * t * t - 0.05f * f * f; }
  float beltZ(float x) const { return topZ(x) + 0.018f; }
  void fixUp() {                                             // caps must face up; flip a part that does not
    BodyPart& p = o.m.part[o.m.part.n - 1]; float s1 = 0; for (int i = 0; i < p.ni; i += 3) { v3 a = o.m.pos[o.m.idx[p.i0 + i]], b = o.m.pos[o.m.idx[p.i0 + i + 1]], c = o.m.pos[o.m.idx[p.i0 + i + 2]]; s1 += cross(b - a, c - a).z; }
    if (s1 < 0) for (int i = 0; i < p.ni; i += 3) { int t = o.m.idx[p.i0 + i + 1]; o.m.idx[p.i0 + i + 1] = o.m.idx[p.i0 + i + 2]; o.m.idx[p.i0 + i + 2] = t; }
  }
  void bedBox(int nd) {
    float x0 = h.xDeck - 0.02f, x1 = h.xr + 0.07f, zf = h.c + 0.36f * (h.H - h.c); int n = col.n - 1 - nd; auto top = [&](int i) { return wall(col[nd + i], 1.0f); };
    auto in = [&](v3 p) { return v3{clampf(p.x, x1, x0), minf(p.y, h.W - 0.13f), p.z}; };
    o.begin("bed_rail", kQuarterL, kTrim); o.grid(n, 1, [&](int i, int j) { v3 a = top(i); return j ? in(a) + v3{0, 0, 0.012f} : a; }); o.end(); fixUp(); o.mirror("bed_rail", kQuarterR);
    o.begin("bed_wall", kBed, kUnderbody); o.grid(n, 1, [&](int i, int j) { v3 a = in(top(i)); if (j) a.z = zf; else a.z += 0.012f; return a; }); o.end(); o.mirror("bed_wall", kBed);
    float w = h.W - 0.13f; o.begin("bed_floor", kBed, kUnderbody); o.grid(1, 1, [&](int i, int j) { return v3{j ? x1 : x0, i ? -w : w, zf}; }); o.end(); fixUp();
    o.begin("bed_front", kBed, kPaint); float zt = topZ(x0) + 0.02f; int a = o.v({x0, w, zf}), b = o.v({x0, -w, zf}), c = o.v({x0, -w, zt}), d = o.v({x0, w, zt}); o.quad(b, a, d, c); o.end();
  }

  // ---- greenhouse ---------------------------------------------------------------------------
  // Half loop from the middle of the windscreen (0) over the A pillar (1) and the rear pillar (2) to the middle of the rear glass (3).
  v3 base(float q) const {
    if (q <= 1) { float y = h.wBelt * beltTaper(h.xCowl) * q; float x = h.xCowl - h.bowW * sq(y / h.wBelt); return {x, y, mix(capZ(x, y), beltZ(x), q * q) - 0.004f}; }
    float xa = base(1).x, yr = h.wBelt * beltTaper(h.xDeck), xb = h.xDeck + (h.bed ? 0.02f : 0.10f);
    if (q <= 2) { float x = mix(xa, xb, q - 1); return {x, h.wBelt * beltTaper(x), beltZ(x) - 0.004f}; }
    float t = 3 - q, y = yr * t, x = h.xDeck + (xb - h.xDeck) * sq(t); return {x, y, h.bed ? beltZ(x) - 0.004f : mix(deckZ(x, y), beltZ(x), t * t) - 0.004f};
  }
  float roofZ(float x, float y) const { float xm = mix(h.xHeadF, h.xHeadR, 0.42f), hl = 0.5f * absf(h.xHeadF - h.xHeadR) + 0.12f; float d = (x - xm) / hl; return h.H - (h.tallTail || h.bed ? 0.030f : 0.045f) * d * d - h.roofDrop * sq(y / h.wRoof); }
  v3 roofEdge(float q) const {
    float wr = h.wRoof;
    if (q <= 1) { float y = wr * q, x = h.xHeadF - 0.09f * sq(q); return {x, y, roofZ(x, y)}; }
    float xa = h.xHeadF - 0.09f, xb = h.xHeadR + 0.05f;
    if (q <= 2) { float x = mix(xa, xb, q - 1), y = wr * (1 + 0.035f * (1 - sq(2 * (q - 1) - 1))); return {x, y, roofZ(x, wr)}; }
    float t = 3 - q, y = wr * t, x = h.xHeadR + 0.05f * t * t; return {x, y, roofZ(x, y)};
  }
  v3 house(float q, float v) const {
    v3 a = base(q), b = roofEdge(q), p = lerp(a, b, v); v3 t = base(minf(q + 0.02f, 3)) - base(maxf(q - 0.02f, 0)); v3 out = norm(v3{t.y, -t.x, 0}); if (dot(out, a - v3{mix(h.xCowl, h.xDeck, 0.5f), 0, a.z}) < 0) out = -out;
    return p + out * (0.045f * 4 * v * (1 - v) * (q > 1 && q < 2 ? 1.0f : 0.7f));
  }
  void strip(const char* L, const char* R, int pL, int pR, int mat, float q0, float q1, float v0, float v1, int nu, int nv, bool mirror, float off = 0) {
    o.begin(L, pL, mat); o.grid(nu, nv, [&](int i, int j) { v3 p = house(mix(q0, q1, (float)i / nu), mix(v0, v1, (float)j / nv)); return p; }); o.end();
    // Loop runs nose -> left side, so outward is (up x along): flip to face out.
    BodyPart& p = o.m.part[o.m.part.n - 1]; v3 c{mix(h.xCowl, h.xDeck, 0.5f), 0, h.H * 0.6f}; float s1 = 0; for (int i = 0; i < p.ni; i += 3) { v3 a = o.m.pos[o.m.idx[p.i0 + i]], b = o.m.pos[o.m.idx[p.i0 + i + 1]], d = o.m.pos[o.m.idx[p.i0 + i + 2]]; s1 += dot(cross(b - a, d - a), a - c); }
    if (s1 < 0) for (int i = 0; i < p.ni; i += 3) { int t = o.m.idx[p.i0 + i + 1]; o.m.idx[p.i0 + i + 1] = o.m.idx[p.i0 + i + 2]; o.m.idx[p.i0 + i + 2] = t; }
    (void)off; if (mat == kPaint) o.refine(kSheetMesh); if (mirror) o.mirror(R, pR);
  }
  void sheet(const char* n, int panel, int mat, float q0, float q1, float v0, float v1, int nu, int nv) {   // spans both sides of the centre line
    o.begin(n, panel, mat); bool front = q0 < 1.5f; o.grid(nu, nv, [&](int i, int j) { float t = -1 + 2.0f * i / nu; float q = front ? q1 * absf(t) : 3 - (3 - q0) * absf(t); v3 p = house(q, mix(v0, v1, (float)j / nv)); if (t < 0) p.y = -p.y; return p; }); o.end();
    BodyPart& p = o.m.part[o.m.part.n - 1]; float s1 = 0; for (int i = 0; i < p.ni; i += 3) { v3 a = o.m.pos[o.m.idx[p.i0 + i]], b = o.m.pos[o.m.idx[p.i0 + i + 1]], d = o.m.pos[o.m.idx[p.i0 + i + 2]]; s1 += cross(b - a, d - a).x * (front ? 1 : -1); }
    if (s1 < 0) for (int i = 0; i < p.ni; i += 3) { int t = o.m.idx[p.i0 + i + 1]; o.m.idx[p.i0 + i + 1] = o.m.idx[p.i0 + i + 2]; o.m.idx[p.i0 + i + 2] = t; }
  }
  float qAt(float x) const { return 1 + clampf((x - base(1).x) / (base(2).x - base(1).x), 0, 1); }
  void greenhouse() {
    const float g0 = 0.055f, g1 = 0.94f, aw = 0.055f; bool van = s.style == kVan;
    float cw = h.bed ? 0.05f : h.tallTail ? (h.doors == 2 ? 0.20f : 0.10f) : 0.13f; float ca = h.bed ? 0.06f : 0.10f;    // rear pillar width on the side and round the back, in loop units
    float qB = qAt(h.door[1] + 0.02f), bw = 0.022f;
    sheet("windscreen", kWindscreen, kGlass, 0, 1 - aw, g0 * 0.4f, g1 + 0.02f, 18, 8);
    sheet("rear_glass", kRearGlass, kGlass, 2 + ca, 3, h.bed ? 0.25f : g0, g1, 14, 6);
    sheet("header_front", kShell, kPaint, 0, 1 - aw, g1 + 0.02f, 1, 18, 1); sheet("header_rear", kShell, kPaint, 2 + ca, 3, g1, 1, 18, 1); sheet("base_rear", kShell, h.bed ? kPaint : kTrim, 2 + ca, 3, 0, h.bed ? 0.25f : g0, 14, 1); sheet("wiper_cowl", kShell, kTrim, 0, 1 - aw, 0, g0 * 0.4f, 18, 1);
    strip("pillar_a_l", "pillar_a_r", kShell, kShell, kPaint, 1 - aw, 1 + aw * 0.55f, 0, 1, 5, 8, true);
    float q2 = 2 - cw;
    strip("belt_l", "belt_r", kShell, kShell, kTrim, 1 + aw * 0.55f, q2, 0, g0, 16, 1, true);
    strip("cant_l", "cant_r", kShell, kShell, kPaint, 1 + aw * 0.55f, q2, g1, 1, 16, 1, true);
    strip("glass_fl", "glass_fr", kGlassFL, kGlassFR, kGlass, 1 + aw * 0.55f, qB - bw, g0, g1, 10, 6, true);
    strip("pillar_b_l", "pillar_b_r", kShell, kShell, van ? kPaint : kTrim, qB - bw, qB + bw, g0, g1, 1, 6, true);
    if (q2 > qB + bw + 0.03f) strip("glass_rl", "glass_rr", kGlassRL, kGlassRR, van ? kPaint : kGlass, qB + bw, q2, g0, g1, 9, 6, true);
    strip("pillar_c_l", "pillar_c_r", kShell, kShell, kPaint, q2, 2 + ca, 0, 1, 8, 8, true);
    // Roof. Its corners are those of the pillars, the rails above the doors and the headers above the windows, so that the edges meet and shade as one.
    const float qa = 1 + aw * 0.55f; const auto along = [&](int j) { return j == 0 ? 0.0f : j == 18 ? 1.0f : mix(qa, q2, (j - 1) / 16.0f) - 1; }; const auto across = [&](int i, float back) { return i == 0 ? 1.0f : i == 20 ? -1.0f : (1 - mix(aw, ca, back)) * (1 - 2.0f * (i - 1) / 18); };
    o.begin("roof", kRoof, kPaint);
    o.grid(20, 18, [&](int i, int j) { float s1 = along(j), t = across(i, s1); v3 e = roofEdge(1 + s1), f = roofEdge(absf(t)), r = roofEdge(3 - absf(t)); float x = mix(f.x, r.x, s1); float y = t * e.y; float z = roofZ(x, y / maxf(e.y, 0.1f) * h.wRoof); if (i == 0 || i == 20) z = e.z; return v3{x, y, z}; }); o.end(); fixUp(); o.refine(kSheetMesh);
    // Mirrors.
    v3 a = house(1.02f, 0.10f); float mx = a.x - 0.05f, my = maxf(a.y, sideY(a.x) - 0.05f) + 0.11f, mz = a.z + 0.05f;
    o.begin("mirror_l", kMirrorL, kPaint); o.grid(10, 8, [&](int i, int j) { float u = 2 * kPi * i / 10, v = kPi * j / 8 - kPi / 2; float c = fcos(v); return v3{mx + 0.07f * c * fcos(u) * (fcos(u) < 0 ? 0.35f : 1), my + 0.11f * fsin(v), mz + 0.068f * c * fsin(u)}; }); o.end(); orient({mx, my, mz}); o.mirror("mirror_r", kMirrorR);
    o.begin("mirror_arm_l", kMirrorL, kTrim); o.tube({mx + 0.01f, a.y - 0.03f, mz - 0.05f}, {mx + 0.01f, my - 0.05f, mz - 0.03f}, 0.022f, 6); o.end(); o.mirror("mirror_arm_r", kMirrorR);
  }
  void orient(v3 c) { BodyPart& p = o.m.part[o.m.part.n - 1]; float s1 = 0; for (int i = 0; i < p.ni; i += 3) { v3 a = o.m.pos[o.m.idx[p.i0 + i]], b = o.m.pos[o.m.idx[p.i0 + i + 1]], d = o.m.pos[o.m.idx[p.i0 + i + 2]]; s1 += dot(cross(b - a, d - a), a - c); } if (s1 < 0) for (int i = 0; i < p.ni; i += 3) { int t = o.m.idx[p.i0 + i + 1]; o.m.idx[p.i0 + i + 1] = o.m.idx[p.i0 + i + 2]; o.m.idx[p.i0 + i + 2] = t; } }

  // ---- floor, arches, cabin -----------------------------------------------------------------
  void inside() {
    float zf = h.c + 0.015f, w = h.W - 0.07f, tw = 0; for (int i = 0; i < s.axles; ++i) tw = maxf(tw, 0.0f);
    o.begin("floor", kShell, kUnderbody); const int nx = maxi((int)((h.xf - h.xr) / 0.25f), 1); for (float side : {1.0f, -1.0f}) o.grid(8, nx, [&](int i, int j) { const float t = (float)j / nx; return v3{lerpf(h.xf - 0.35f, h.xr + 0.25f, t), side * (w - 0.1f + 0.05f * t) * (1 - 0.25f * i), zf + 0.02f + 0.04f * t}; }); o.end();
    o.begin("arch_liner", kShell, kUnderbody);
    for (int k = 0; k < nArch; ++k) {
      float width = 0.24f; for (auto& q : m.wheels) if (q.axle == k) width = m.tires[q.tire].width + 0.09f; float yo = sideY(arch[k].x) - 0.012f, yi = yo - width - 0.10f, r = arch[k].r + 0.002f;
      o.grid(18, 1, [&](int i, int j) { float t = kPi * (-0.12f + 1.24f * i / 18); return v3{arch[k].x + r * fcos(t), j ? yi : yo, arch[k].z + r * fsin(t)}; });
      int ctr = o.v({arch[k].x, yi, arch[k].z}); int prev = -1; for (int i = 0; i <= 18; ++i) { float t = kPi * (-0.12f + 1.24f * i / 18); int q = o.v({arch[k].x + r * fcos(t), yi, arch[k].z + r * fsin(t)}); if (prev >= 0) o.tri(ctr, q, prev); prev = q; }
    }
    o.end(); o.twoSided(); o.mirror("arch_liner", kShell);
    // Cabin: tub, dashboard, seats, steering wheel.
    float x0 = h.xCowl - 0.05f, x1 = h.bed ? h.xDeck + 0.04f : maxf(h.xDeck + 0.15f, h.xr + 0.25f), zi = zf + 0.10f, zb = topZ(h.door[0]) - 0.02f, wi = h.wBelt - 0.03f;
    o.begin("cabin", kCabin, kInterior);
    int q[8]; for (int k = 0; k < 8; ++k) q[k] = o.v({k & 1 ? x1 : x0, k & 2 ? -wi : wi, k & 4 ? zb : zi}); o.quad(q[0], q[1], q[3], q[2]); o.quad(q[0], q[4], q[5], q[1]); o.quad(q[2], q[3], q[7], q[6]); o.quad(q[1], q[5], q[7], q[3]); o.quad(q[0], q[2], q[6], q[4]);
    float xd = x0 - 0.18f; o.box({xd, 0, zb - 0.06f}, {0.20f, wi - 0.01f, 0.085f}, mrotY(-0.12f));
    if (!h.tallTail && !h.bed) o.box({(h.xDeck + h.xHeadR) * 0.5f - 0.1f, 0, zb - 0.02f}, {0.24f, wi - 0.02f, 0.012f});
    int rowsOfSeats = (h.doors == 4 || h.tallTail) ? 2 : 1; float seatX = -0.40f * s.wheelbase - (s.style == kCoupe ? 0.12f * s.wheelbase : 0); if (s.style == kPickup) seatX = -0.30f * s.wheelbase; if (s.style == kVan) { seatX = -0.10f * s.wheelbase; rowsOfSeats = 1; }
    for (int r = 0; r < rowsOfSeats; ++r) for (int sg = -1; sg <= 1; sg += 2) { v3 p{seatX - 0.80f * r, sg * 0.37f, zi + 0.16f}; o.box(p, {0.25f, 0.23f, 0.09f}, mrotY(0.10f)); o.box(p + v3{-0.27f, 0, 0.32f}, {0.06f, 0.22f, 0.30f}, mrotY(-0.28f)); o.box(p + v3{-0.38f, 0, 0.68f}, {0.045f, 0.12f, 0.075f}, mrotY(-0.2f)); }
    o.end();
    o.begin("steering_wheel", kCabin, kInterior); v3 sc{xd - 0.28f, 0.37f, zb + 0.02f}, ax = norm(v3{-0.9f, 0, 0.42f}); v3 e{0, 1, 0}, g = cross(ax, e); o.grid(20, 6, [&](int i, int j) { float t = 2 * kPi * i / 20, u = 2 * kPi * j / 6; v3 d2 = e * fcos(t) + g * fsin(t); return sc + d2 * (0.18f + 0.014f * fcos(u)) + ax * (0.014f * fsin(u)); }); o.box(sc, {0.02f, 0.16f, 0.02f}); o.end();
    if (s.hitch.type == 1) {
      const v3 b{s.hitch.x, 0, s.hitch.z}, low{b.x, 0, b.z - 0.09f}, in{h.xr + 0.16f, 0, h.c + h.riseR * 1.45f + 0.06f};
      o.begin("tow_ball", kShell, kChrome); o.tube(low, {b.x, 0, b.z - 0.015f}, 0.013f, 12); o.grid(14, 9, [&](int i, int k) { const float t = -2 * kPi * i / 14, p = kPi * (k / 9.0f - 0.5f); return b + v3{fcos(p) * fcos(t), fcos(p) * fsin(t), fsin(p)} * 0.025f; }); o.end(); o.begin("tow_bar", kShell, kTrim); o.tube(low + v3{0.02f, 0, 0}, {b.x + 0.12f, 0, low.z - 0.02f}, 0.018f, 10); o.tube({b.x + 0.11f, 0, low.z - 0.02f}, in, 0.020f, 10); o.end();
    }
    if (s.engineKind == 1) { o.begin("exhaust", kBumperR, kChrome); for (int k = 0; k < (s.power > 180e3f ? 2 : 1); ++k) { float y = (k ? -1.f : 1.f) * 0.52f * h.W; o.tube({h.xr + 0.20f, y, h.c + h.riseR * 1.45f + 0.03f}, {h.xr - 0.005f, y, h.c + h.riseR * 1.45f + 0.03f}, 0.038f, 12); o.tube({h.xr - 0.005f, y, h.c + h.riseR * 1.45f + 0.03f}, {h.xr + 0.20f, y, h.c + h.riseR * 1.45f + 0.03f}, 0.032f, 12); } o.end(); }
    // Door handles.
    for (int d2 = 0; d2 < (h.doors == 4 ? 2 : 1); ++d2) { float x = h.door[d2 + 1] + 0.16f, z = mix(h.c, topZ(x), 0.80f), y = sideY(x) - sideIn(0.80f) + 0.014f; o.begin("handle_l", d2 ? kDoorRL : kDoorFL, h.cladding ? kTrim : kPaint); o.box({x, y, z}, {0.085f, 0.010f, 0.012f}); o.end(); o.mirror("handle_r", d2 ? kDoorRR : kDoorFR); }
  }
  static m3 mrotY(float a) { return tomat(fromAxisAngle({0, 1, 0}, a)); }

  // ---- karts -------------------------------------------------------------------------------------
  void kart() {
    float wb = s.wheelbase, z = h.c + 0.05f, w = 0.30f, t = 0.015f; float yo = 0.5f * s.axle[0].track, r0 = arch[0].z, r1 = arch[1].z;
    o.begin("frame", kShell, kFrameTube);
    v3 p[] = {{0.12f, 0.20f, z}, {-0.15f, 0.33f, z}, {-0.62f, 0.34f, z}, {-wb - 0.10f, 0.30f, z}}; for (int sg = -1; sg <= 1; sg += 2) for (int k = 0; k < 3; ++k) o.tube({p[k].x, sg * p[k].y, p[k].z}, {p[k + 1].x, sg * p[k + 1].y, p[k + 1].z}, t);
    for (auto& k : p) o.tube({k.x, -k.y, k.z}, {k.x, k.y, k.z}, t); o.tube({-wb, -yo, r1}, {-wb, yo, r1}, 0.02f, 10); o.tube({0, -yo, r0}, {0, -0.24f, z}, t); o.tube({0, yo, r0}, {0, 0.24f, z}, t);
    o.tube({h.xf - 0.03f, -0.30f, z + 0.05f}, {h.xf - 0.03f, 0.30f, z + 0.05f}, t); o.tube({h.xf - 0.03f, 0.18f, z + 0.05f}, {0.12f, 0.18f, z}, t); o.tube({h.xf - 0.03f, -0.18f, z + 0.05f}, {0.12f, -0.18f, z}, t); o.tube({0.02f, 0, z}, {-0.28f, 0, z + 0.42f}, 0.012f); o.end();
    o.begin("floor", kShell, kUnderbody); o.box({-0.22f, 0, z - 0.012f}, {0.36f, w, 0.003f}); o.end();
    o.begin("nose", kBumperF, kPaint); o.grid(16, 8, [&](int i, int j) { float a = -1 + 2.0f * i / 16, b = kPi * j / 8; float x = h.xf - 0.16f * a * a; return v3{x - 0.11f + 0.11f * fsin(b), a * (0.5f * s.width - 0.06f) * 0.95f, z + 0.05f + 0.075f * fcos(b) * -1}; }); o.end(); orient({h.xf - 0.16f, 0, z + 0.05f});
    o.begin("nassau", kShell, kPaint); o.grid(6, 6, [&](int i, int j) { float a = -1 + i / 3.0f, b = j / 6.0f; return v3{mix(h.xf - 0.10f, -0.20f, b), a * mix(0.11f, 0.14f, b), mix(z + 0.12f, z + 0.46f, std::sqrt(b)) - 0.03f * a * a}; }); o.end(); fixUp();
    o.begin("pod_l", kDoorFL, kPaint); o.grid(12, 8, [&](int i, int j) { float a = mix(-0.17f, -wb + 0.21f, i / 12.0f), b = 2 * kPi * j / 8; float e = std::sqrt(maxf(0.0f, 1 - fpow(absf(2 * i / 12.0f - 1) + 1e-6f, 6.0f))); return v3{a, yo * 0.86f + (0.095f * fcos(b)) * e, z + 0.055f + 0.075f * fsin(b) * e}; }); o.end(); orient({-0.5f * wb, yo * 0.86f, z + 0.055f}); o.mirror("pod_r", kDoorFR);
    o.begin("seat", kCabin, kInterior); o.grid(10, 12, [&](int i, int j) { float a = -1 + i / 5.0f, b = j / 12.0f; float sx = mix(-0.34f, -0.70f, b < 0.4f ? b / 0.4f * 0.8f : 0.8f + (b - 0.4f) / 0.6f * 0.2f), sz = z + 0.03f + (b < 0.4f ? 0.02f * (1 - b / 0.4f) : 0.46f * sq((b - 0.4f) / 0.6f) + 0.02f); return v3{sx + 0.05f * a * a, kKartSeat + a * 0.19f * (1 - 0.25f * sq(sq(b))), sz + 0.10f * sq(a) * sq(a) * (1 - sq(sq(b)))}; }); o.end(); o.twoSided();
    someoneAtTheWheel(s, m, o, {-0.50f, kKartSeat, z + 0.12f}, {-0.31f, 0, z + 0.44f}, {0.10f, 0, z + 0.02f}, 0.145f);
    o.begin("engine", kShell, kChrome); o.box({-0.80f, -0.40f, z + 0.11f}, {0.09f, 0.07f, 0.10f}); for (int k = 0; k < 6; ++k) o.box({-0.80f, -0.40f, z + 0.22f + 0.014f * k}, {0.065f, 0.06f, 0.004f}); o.tube({-0.80f, -0.34f, z + 0.18f}, {-wb - 0.12f, -0.28f, z + 0.10f}, 0.03f, 10); o.end();
    o.begin("bumper_rear", kBumperR, kTrim); o.box({h.xr + 0.05f, 0, r1}, {0.04f, 0.5f * s.width - 0.1f, 0.07f}); o.end();
    o.begin("steering_wheel", kCabin, kInterior); v3 sc{-0.31f, 0, z + 0.46f}, ax = norm(v3{-0.55f, 0, 0.83f}), e{0, 1, 0}, g = cross(ax, e); o.grid(18, 6, [&](int i, int j) { float a = 2 * kPi * i / 18, u = 2 * kPi * j / 6; v3 d = e * fcos(a) + g * fsin(a); return sc + d * (0.145f + 0.013f * fcos(u)) + ax * (0.013f * fsin(u)); }); o.end();
  }

  // What shows when panels are gone: box-section members, engine and radiator, carried by the nodes they stand for.
  // The frame is laid out through the middle of pillars, sills and rails; its members are drawn just inside the skin.
  void tuck(int from) {
    BodyMesh& B = o.m; Array<v3> n(B.pos.al); n.resize(from); for (auto& q : n) q = {0, 0, 0}; constexpr int kBins = 96; const float cell = 0.1f, x0 = m.boundsLo.x - 0.2f;
    Array<int32_t> next(B.pos.al); next.resize(from); int head[kBins]; for (int& q : head) q = -1;
    for (const BodyPart& p : B.part) if (p.v0 < from && p.panel != kCabin && p.panel != kMirrorL && p.panel != kMirrorR && p.material != kInterior && p.material != kUnderbody) {
      for (int i = p.i0; i < p.i0 + p.ni; i += 3) { const int a = B.idx[i], b = B.idx[i + 1], c = B.idx[i + 2]; const v3 f = cross(B.pos[b] - B.pos[a], B.pos[c] - B.pos[a]); n[a] += f; n[b] += f; n[c] += f; }
      for (int i = p.v0; i < p.v0 + p.nv; ++i) { const int q = maxi(0, mini((int)((B.pos[i].x - x0) / cell), kBins - 1)); next[i] = head[q]; head[q] = i; }
    }
    for (int pass = 0; pass < 3; ++pass) for (int r = from; r + 8 <= B.pos.n; r += 8) {
      float most = 0; v3 way{0, 0, 0};
      for (int k = 0; k < 8; k += 2) {
        const v3 p = B.pos[r + k]; const int q = (int)((p.x - x0) / cell); float best = sq(0.16f); int s1 = -1;
        for (int b = maxi(q - 1, 0); b <= mini(q + 1, kBins - 1); ++b) for (int i = head[b]; i >= 0; i = next[i]) { const float d = len2(B.pos[i] - p); if (d < best) { best = d; s1 = i; } }
        if (s1 < 0) continue; const v3 u = norm(n[s1], {0, 0, 0}); const float over = dot(p - B.pos[s1], u) + 0.014f; if (over > most) { most = over; way = u; }
      }
      if (most > 0) for (int k = 0; k < 8; ++k) B.pos[r + k] -= way * most;
    }
  }
  void structure() {
    const Structure& F = m.frame; auto body = [&](int i) { return F.nodes[i].kind == kNodeBody || F.nodes[i].kind == kNodeBumper; };
    // The rails, towers and cross members around the engine and in a boot are part of the painted shell and a part of their own; what stands
    // around the cabin is trimmed. The bumper beams sit right behind their covers and move with them: they never show.
    const int from = o.m.pos.n; const auto inBay = [&](const BeamDef& d) { const float x = 0.5f * (F.nodes[d.a].x.x + F.nodes[d.b].x.x); return x > h.xCowl || (!h.tallTail && !h.bed && x < h.xDeck + 0.1f); };
    for (int bay = 1; bay >= 0; --bay) {
      o.begin(bay ? "bay" : "members", kShell, kStructure);
      for (const BeamDef& d : F.beams) {
        if (d.high <= 0 || !body(d.a) || !body(d.b) || inBay(d) != (bay == 1) || (F.nodes[d.a].kind == kNodeBumper && F.nodes[d.b].kind == kNodeBumper)) continue;
        const v3 a = F.nodes[d.a].x, c = F.nodes[d.b].x, e = norm(c - a), y = norm(cross(d.up, e)), z = cross(e, y); const int base = o.m.pos.n, rings = 6;
        for (int j = 0; j <= rings; ++j) for (int k = 0; k < 8; ++k) {
          const int q = (k + 1) / 2 % 4; const float t = (float)j / rings, sy = q == 0 || q == 3 ? 1.0f : -1.0f, sz = q < 2 ? 1.0f : -1.0f; o.bone = {d.a, d.b, t};
          o.v(lerp(a, c, t) + y * (sy * 0.5f * d.wide) + z * (sz * 0.5f * d.high), (float)(k & 1), t);
        }
        for (int j = 0; j < rings; ++j) for (int k = 0; k < 8; k += 2) { const int p = base + j * 8 + k, q = p + 1; o.quad(p, p + 8, q + 8, q); }
      }
      o.end();
    }
    tuck(from);
    if (m.engineNode >= 0 && s.engineKind != 2) {
      const bool across = s.transverse; const int n = m.engineNode, g = m.engineSide >= 0 ? m.engineSide : n; const float all = F.nodes[n].m + (g != n ? F.nodes[g].m : 0.0f), q = 0.9f * fpow(maxf(all, 60.0f) / 170, 1 / 3.0f); const v3 p = (F.nodes[n].x + F.nodes[g].x) * 0.5f; o.bone = {(int16_t)n, (int16_t)g, g != n ? 0.5f : 0.0f};
      auto put = [&](v3 c, v3 h) { if (across) { std::swap(c.x, c.y); std::swap(h.x, h.y); } o.box(p + c * q, h * q); };
      o.begin("engine", kCabin, kEngineBlock); put({0, 0, -0.06f}, {0.26f, 0.15f, 0.14f}); put({0, 0, 0.13f}, {0.24f, 0.10f, 0.05f}); put({0, 0, -0.23f}, {0.22f, 0.12f, 0.05f}); put({-0.36f, 0, -0.10f}, {0.12f, 0.12f, 0.12f});
      put({0.28f, 0.05f, 0.0f}, {0.025f, 0.06f, 0.06f}); put({0.28f, -0.06f, -0.12f}, {0.025f, 0.08f, 0.08f}); o.end();
      o.begin("engine_cover", kCabin, kInterior); put({0, 0, 0.20f}, {0.23f, 0.13f, 0.018f}); for (int k = 0; k < 4; ++k) put({-0.15f + 0.10f * k, 0.16f, 0.09f}, {0.022f, 0.05f, 0.022f}); o.end();
    }
    if (m.radiatorNode >= 0) {
      const int n = m.radiatorNode; const v3 p = F.nodes[n].x; o.bone = {(int16_t)n, (int16_t)n, 0};
      o.begin("radiator", kCabin, kInterior); o.box(p, {0.018f, 0.32f, 0.19f}); o.box(p + v3{0, 0.34f, 0}, {0.025f, 0.02f, 0.20f}); o.box(p + v3{0, -0.34f, 0}, {0.025f, 0.02f, 0.20f}); o.end();
    }
    o.bone = {-1, -1, 0};
  }
};

// Normals: every vertex averages the triangles around its original position whose
// orientation is within 48 degrees of its own part's surface there. Shading therefore
// runs on across shut lines but stays crisp at real edges.
void finish(BodyMesh& m) {
  int nv = m.pos.n, nt = m.idx.n / 3; m.nrm.resize(nv); m.adjStart.resize(nv + 1); m.adj.clear();
  Array<v3> own(m.pos.al), fn(m.pos.al); own.resize(nv); fn.resize(nt); for (auto& q : own) q = {0, 0, 0};
  for (int t = 0; t < nt; ++t) { int a = m.idx[3 * t], b = m.idx[3 * t + 1], c = m.idx[3 * t + 2]; fn[t] = cross(m.pos[b] - m.pos[a], m.pos[c] - m.pos[a]); own[a] += fn[t]; own[b] += fn[t]; own[c] += fn[t]; }
  int cap = 64; while (cap < nv * 2) cap *= 2; Array<int32_t> head(m.pos.al), nextV(m.pos.al), corner(m.pos.al), nextC(m.pos.al); head.resize(cap); nextV.resize(nv); corner.resize(nv); nextC.resize(nt * 3);
  for (auto& q : head) q = -1; for (auto& q : corner) q = -1;
  const float cell = 0.012f; auto key = [&](int x, int y, int z) { return ((uint32_t)x * 73856093u ^ (uint32_t)y * 19349663u ^ (uint32_t)z * 83492791u) & (uint32_t)(cap - 1); };
  auto q3 = [&](float x) { return (int)std::floor(x / cell); };
  for (int i = 0; i < nv; ++i) { uint32_t h = key(q3(m.pos[i].x), q3(m.pos[i].y), q3(m.pos[i].z)); nextV[i] = head[h]; head[h] = i; }
  for (int t = 0; t < nt; ++t) for (int k = 0; k < 3; ++k) { int v = m.idx[3 * t + k]; nextC[3 * t + k] = corner[v]; corner[v] = 3 * t + k; }
  for (int i = 0; i < nv; ++i) {
    m.adjStart[i] = m.adj.n; v3 n = len2(own[i]) > 0 ? norm(own[i]) : v3{0, 0, 1}, p = m.pos[i];
    int cx = q3(p.x), cy = q3(p.y), cz = q3(p.z);
    for (int dx = -1; dx <= 1; ++dx) for (int dy = -1; dy <= 1; ++dy) for (int dz = -1; dz <= 1; ++dz)
      for (int j = head[key(cx + dx, cy + dy, cz + dz)]; j >= 0; j = nextV[j]) {
        if (q3(m.pos[j].x) != cx + dx || q3(m.pos[j].y) != cy + dy || q3(m.pos[j].z) != cz + dz || len2(m.pos[j] - p) > sq(0.0095f)) continue;
        for (int c = corner[j]; c >= 0; c = nextC[c]) if (dot(norm(fn[c / 3]), n) > 0.67f) m.adj.push(c / 3);
      }
    if (m.adj.n == m.adjStart[i]) for (int c = corner[i]; c >= 0; c = nextC[c]) m.adj.push(c / 3);
  }
  m.adjStart[nv] = m.adj.n;
  // Mean of the faces around a vertex, weighted by the angle each takes up there, which does not change when a face is split.
  for (int i = 0; i < nv; ++i) {
    const Kin& q = m.kin[i]; if (q.a >= 0) { m.nrm[i] = norm(m.nrm[q.a] + m.nrm[q.b], m.nrm[q.a]); continue; }
    v3 s{0, 0, 0}; for (int k = m.adjStart[i]; k < m.adjStart[i + 1]; ++k) {
      const int32_t* t = m.idx.d + 3 * m.adj[k]; int c = 0; for (int j = 1; j < 3; ++j) if (len2(m.pos[t[j]] - m.pos[i]) < len2(m.pos[t[c]] - m.pos[i])) c = j;
      const v3 e = m.pos[t[(c + 1) % 3]] - m.pos[t[c]], g = m.pos[t[(c + 2) % 3]] - m.pos[t[c]], x = cross(e, g); s += norm(x) * fatan2(len(x), dot(e, g));
    }
    m.nrm[i] = norm(s, {0, 0, 1});
  }
}
}  // namespace

void BodyMesh::begin(const char* name, int panel, int mat) { BodyPart p{}; std::snprintf(p.name, sizeof p.name, "%s", name); p.panel = panel; p.material = mat; p.v0 = pos.n; p.i0 = idx.n; part.push(p); }
void finishBody(BodyMesh& m) { finish(m); }

void bodyDefaults(Spec& s) {
  s.body.set = 0; const Shape h = shapeFor(s); BodySpec& b = s.body; b = {1, h.xCowl, h.xHeadF, h.xHeadR, h.xDeck, h.wBelt, h.wRoof, {}, {}, h.doors == 4 ? 3 : 2, h.shoulder.n};
  for (int i = 0; i < 4; ++i) b.door[i] = h.door[i]; for (int i = 0; i < b.belts; ++i) { b.belt[i][0] = h.shoulder.x[i]; b.belt[i][1] = h.shoulder.y[i]; }
}
BodyLines bodyLines(const Spec& s) {
  Shape h = shapeFor(s); BodyLines b{}; b.xf = h.xf; b.xr = h.xr; b.W = h.W; b.H = h.H; b.c = h.c; b.xCowl = h.xCowl; b.xHeadF = h.xHeadF; b.xHeadR = h.xHeadR; b.xDeck = h.xDeck; b.wBelt = h.wBelt; b.wRoof = h.wRoof;
  for (int i = 0; i < 4; ++i) b.door[i] = h.door[i];
  b.doors = h.doors; b.bed = h.bed; b.tall = h.tallTail; for (int i = 0; i < 12; ++i) b.belt[i] = h.shoulder(mix(h.xf, h.xr, i / 11.0f)); return b;
}

void generateBody(const Spec& s, const Model& m, BodyMesh& out) {
  if (s.style == kTracked) { Out o{out}; hullBody(s, m, o); finish(out); return; }
  if (s.style == kTruck || s.style == kBus || s.style == kTrailer || s.style == kBuggy || s.style == kMotorcycle) { Out o{out}; heavyBody(s, m, o); finish(out); return; }
  Builder b(s, m, out);
  if (s.style == kKartBody) b.kart();
  else { b.columns(); b.walls(); b.caps(); b.greenhouse(); b.inside(); if (m.frame.beams.n) b.structure(); }
  finish(out);
}

void generateWheel(const Spec& s, const TireDef& t, int axle, BodyMesh& out) {
  Out o{out}; if (s.style == kTracked) { beltWheel(s, axle, o); finish(out); return; }
  const int N = 40; float R = t.R0, w = t.width * 0.5f, r = t.rimR, side = R - r;
  // Tire cross-section, outside bead to inside bead.
  struct P { float y, r; }; const P prof[] = {{w * 0.80f, r - 0.004f}, {w * 0.90f, r + 0.012f}, {w * 1.0f, r + side * 0.42f}, {w * 0.985f, r + side * 0.70f}, {w * 0.90f, R - side * 0.10f}, {w * 0.80f, R - 0.004f}, {w * 0.42f, R}, {w * 0.36f, R - 0.007f}, {w * 0.28f, R - 0.007f}, {w * 0.22f, R}, {-w * 0.22f, R}, {-w * 0.28f, R - 0.007f}, {-w * 0.36f, R - 0.007f}, {-w * 0.42f, R}, {-w * 0.80f, R - 0.004f}, {-w * 0.90f, R - side * 0.10f}, {-w * 0.985f, R - side * 0.30f}, {-w, r + side * 0.42f}, {-w * 0.90f, r + 0.012f}, {-w * 0.80f, r - 0.004f}};
  const int np = sizeof prof / sizeof prof[0];
  auto orientOut = [&]() { BodyPart& p = out.part[out.part.n - 1]; float s1 = 0; for (int i = 0; i < p.ni; i += 3) { v3 a = out.pos[out.idx[p.i0 + i]], b = out.pos[out.idx[p.i0 + i + 1]], d = out.pos[out.idx[p.i0 + i + 2]]; v3 q{a.x, 0, a.z}; s1 += dot(cross(b - a, d - a), q); } if (s1 < 0) for (int i = 0; i < p.ni; i += 3) { int x = out.idx[p.i0 + i + 1]; out.idx[p.i0 + i + 1] = out.idx[p.i0 + i + 2]; out.idx[p.i0 + i + 2] = x; } };
  o.begin("tire", 0, kTrim); o.grid(N, np - 1, [&](int i, int j) { float a = 2 * kPi * i / N; return v3{prof[j].r * fcos(a), prof[j].y, prof[j].r * fsin(a)}; }); o.end(); orientOut();
  o.begin("rim", 1, kChrome);
  o.grid(N, 3, [&](int i, int j) { static const float q[][2] = {{0.80f, 0.0f}, {0.74f, -0.018f}, {0.2f, -0.030f}, {-0.80f, -0.012f}}; float a = 2 * kPi * i / N, rr = r + q[j][1]; return v3{rr * fcos(a), q[j][0] * w, rr * fsin(a)}; });
  const bool heavy = s.style == kTruck || s.style == kBus || s.style == kTrailer; float rh = 0.075f < r * 0.45f ? 0.075f : r * 0.45f;
  if (heavy) {                                               // pressed steel disc with hand holes and a hub
    rh = 0.12f; const bool dished = axle > 0 || s.style == kTrailer; auto y = [&](float q) { return w * (dished ? mix(-0.05f, 0.62f, smooth01(clampf((q - 0.55f) / 0.4f, 0, 1))) : mix(0.62f, 0.10f, smooth01(clampf((q - 0.62f) / 0.35f, 0, 1)))); };
    o.grid(N, 8, [&](int i, int j) { const float a = -2 * kPi * i / N, q = mix(rh / r, 0.965f, 1 - j / 8.0f); return v3{q * r * fcos(a), y(q), q * r * fsin(a)}; });
    const float yh = y(rh / r); o.tube({0, yh - 0.01f, 0}, {0, yh + 0.07f, 0}, rh, 24); o.disc({0, yh + 0.07f, 0}, {0, 1, 0}, rh, 0, 24); for (int k = 0; k < 10; ++k) { const float a = 2 * kPi * k / 10; o.box({1.42f * rh * fcos(a), yh + 0.014f, 1.42f * rh * fsin(a)}, {0.015f, 0.020f, 0.015f}); } o.end(); orientOut(); o.twoSided();
    o.begin("holes", 1, kTrim); for (int k = 0; k < 10; ++k) { const float a = 2 * kPi * (k + 0.5f) / 10, q = 0.74f; o.disc({q * r * fcos(a), y(q) + 0.006f, q * r * fsin(a)}, {0, 1, 0}, 0.030f, 0, 14); } o.end();
  } else {
  // Spokes: tapered, dished blades.
  int spokes = s.style == kPickup || s.style == kSuv ? 6 : s.style == kKartBody ? 3 : s.style == kCoupe ? 10 : s.style == kHatch ? 5 : 8; bool pairs = spokes == 5 || spokes == 10; float rb = r - 0.020f;
  for (int k = 0; k < spokes; ++k) {
    float a = 2 * kPi * (k + (pairs && spokes == 10 ? (k & 1 ? -0.22f : 0.22f) : 0)) / spokes, wi = spokes >= 8 ? 0.020f : 0.038f, wo = spokes >= 8 ? 0.015f : 0.030f; v3 d{fcos(a), 0, fsin(a)}, e{-d.z, 0, d.x};
    float yh = w * 0.40f, yo = w * 0.68f; int q[4][4]; for (int j = 0; j < 4; ++j) { float u = j / 3.0f, rr = mix(rh * 0.7f, rb, u), y = mix(yh, yo, u * u), ww = mix(wi, wo, u); v3 c = d * rr; const float ox[4] = {-1, -0.62f, 0.62f, 1}, oy[4] = {-0.030f, 0, 0, -0.030f}; for (int g = 0; g < 4; ++g) q[j][g] = o.v(c + e * (ww * ox[g]) + v3{0, y + oy[g], 0}); }
    for (int j = 0; j < 3; ++j) for (int g = 0; g < 3; ++g) o.quad(q[j][g], q[j][g + 1], q[j + 1][g + 1], q[j + 1][g]);
  }
  o.disc({0, w * 0.41f, 0}, {0, 1, 0}, rh, 0, 20); o.end(); o.twoSided();
  }
  if (s.style != kKartBody) { float rd = minf(r - 0.035f, 0.17f); o.begin("disc", 2, kFrameTube); o.disc({0, w * 0.06f, 0}, {0, 1, 0}, rd, rd * 0.5f, 32); o.disc({0, w * 0.06f, 0}, {0, -1, 0}, rd, rd * 0.5f, 32); o.disc({0, w * 0.06f - 0.022f, 0}, {0, -1, 0}, rd, rd * 0.5f, 32); o.end(); }
  if (s.style == kMotorcycle && axle == 0) {
    const float a = s.rake * kPi / 180; const v3 ax{-fsin(a), 0, fcos(a)}, fw{fcos(a), 0, fsin(a)}; o.begin("fork", 0, kFrameTube);
    for (int sg = -1; sg <= 1; sg += 2) { const v3 y{0, sg * 0.105f, 0}; o.tube(y, y + ax * 0.34f, 0.029f, 12); o.tube(y + ax * 0.30f, y + ax * 0.66f, 0.022f, 12); o.box(y + ax * 0.02f + fw * 0.02f, {0.03f, 0.018f, 0.04f}); } o.box(ax * 0.47f, {0.035f, 0.13f, 0.016f}); o.box(ax * 0.64f, {0.035f, 0.13f, 0.013f}); o.end();
    o.begin("fork", 0, kPaint); o.grid(12, 6, [&](int i, int j) { const float q = 0.35f + 2.0f * i / 12, b = -1 + j / 3.0f, rr = R + 0.022f - 0.035f * b * b; return v3{rr * fcos(q), -b * (w + 0.012f), rr * fsin(q)}; }); if (o.end()) { orientOut(); o.twoSided(); }
  }
  if (s.style == kMotorcycle && axle == 1) {
    o.begin("arm", 0, kFrameTube); for (int sg = -1; sg <= 1; sg += 2) for (int k = 0; k < 4; ++k) o.box({0.07f + 0.105f * k, sg * (w + 0.045f), 0.006f * k}, {0.055f, 0.018f, 0.026f + 0.006f * k}); o.box({0.44f, 0, 0.03f}, {0.03f, w + 0.05f, 0.05f}); o.end();
    o.begin("arm", 0, kTrim); o.box({0.23f, w + 0.075f, 0.05f}, {0.22f, 0.006f, 0.008f}); o.box({0.23f, w + 0.075f, -0.05f}, {0.22f, 0.006f, 0.008f}); o.end();
  }
  finish(out);
}

}  // namespace sh
