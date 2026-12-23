// Render bodies of trucks, buses, trailers, buggies and motorcycles, generated from the vehicle file.
//
// Cabs, bus bodies and boxes are cut out of one wall W(t, z) that runs around the vehicle: t = 0 is the middle of the front, 0..1
// the front, 1..2 the corner, 2..3 the left side, 3..4 the rear corner, 4..5 the rear; negative t is the right-hand half.
#include "bodykit.h"

namespace sh {
namespace {

struct Heavy {
  const Spec& s; const Model& m; Out& o; float W, H, xf, xr, c;
  Heavy(const Spec& s_, const Model& m_, Out& o_) : s(s_), m(m_), o(o_), W(s_.width * 0.5f), H(s_.height), xf(s_.frontOverhang), xr(s_.frontOverhang - s_.length), c(s_.clearance) {}

  // ---- the wall
  float back = 0, rcF = 0.2f, rcR = 0.05f, bow = 0.05f, zLean = 1e9f, lean = 0, tuckIn = 0, zTop = 0, roundTop = 0.12f;
  float frontAt(float z) const { const float q = maxf(z - zLean, 0.0f), e = clampf((z - (zTop - roundTop)) / roundTop, 0, 1); return xf - lean * q - roundTop * (1 - std::sqrt(maxf(1 - e * e, 0.0f))); }
  float sideAt(float z) const { const float q = maxf(z - zLean, 0.0f), e = clampf((z - (zTop - roundTop)) / roundTop, 0, 1); return W - tuckIn * q - 0.8f * roundTop * (1 - std::sqrt(maxf(1 - e * e, 0.0f))); }
  v3 wall(float t, float z) const {
    const float sg = t < 0 ? -1.0f : 1.0f, X = frontAt(z), w = sideAt(z); t = absf(t); v3 p;
    if (t <= 1) { const float y = t * (w - rcF); p = {X - bow * sq(y / w), y, z}; }
    else if (t <= 2) { const float a = (t - 1) * kPi / 2, x0 = X - bow * sq((w - rcF) / w) - rcF; p = {x0 + rcF * fcos(a), w - rcF + rcF * fsin(a), z}; }
    else if (t <= 3) { const float x0 = X - bow * sq((w - rcF) / w) - rcF; p = {mix(x0, back + rcR, t - 2), w, z}; }
    else if (t <= 4) { const float a = (t - 3) * kPi / 2; p = {back + rcR - rcR * fsin(a), w - rcR + rcR * fcos(a), z}; }
    else p = {back, (5 - t) * (w - rcR), z};
    p.y *= sg; return p;
  }
  float tAt(float x, float z) const { const float w = sideAt(z), x0 = frontAt(z) - bow * sq((w - rcF) / w) - rcF; return 2 + clampf((x - x0) / (back + rcR - x0), 0, 1); }     // on the left side
  // A piece of the wall; `out` moves it away from the wall.
  void piece(const char* name, int panel, int mat, float t0, float t1, float z0, float z1, int nu, int nv, float out = 0, float hem = 0.004f, float depth = 0.02f) {
    o.begin(name, panel, mat); o.grid(nu, nv, [&](int i, int j) { const float t = mix(t0, t1, (float)i / nu), z = mix(z0, z1, (float)j / nv); v3 p = wall(t, z); if (out != 0) { const v3 a = wall(t - 0.01f, z), b = wall(t + 0.01f, z); p += norm(cross(b - a, v3{0, 0, 1})) * out; } return p; });
    if (o.end() && hem > 0) o.hem(hem, depth);
  }
  void both(const char* left, const char* right, int panelL, int panelR, int mat, float t0, float t1, float z0, float z1, int nu, int nv, float out = 0, float hem = 0.004f) { piece(left, panelL, mat, t0, t1, z0, z1, nu, nv, out, hem); piece(right, panelR, mat, -t1, -t0, z0, z1, nu, nv, out, hem); }
  // Side sheet above a wheel: its lower edge follows the arch.
  void arch(const char* name, int mat, float x0, float x1, float xw, float zw, float r, float z0, float z1, int nu, int nv) {
    for (int sd = 0; sd < 2; ++sd) {
      o.begin(name, kShell, mat); o.grid(nu, nv, [&](int i, int j) { const float u = (float)(sd ? nu - i : i) / nu, x = mix(x0, x1, u), d = absf(x - xw), low = d < r ? maxf(z0, zw + std::sqrt(sq(r) - sq(d))) : z0, z = mix(low, z1, (float)j / nv); return v3{x, (sd ? -1.0f : 1.0f) * sideAt(z), z}; });
      if (o.end()) o.hem(0.003f, 0.02f);
      o.begin("arch_liner", kShell, kUnderbody); o.grid(14, 2, [&](int i, int j) { const float a = kPi * (sd ? 14 - i : i) / 14, y = (sd ? -1.0f : 1.0f) * mix(W - 0.02f, W - 0.62f, j / 2.0f); return v3{xw + r * fcos(a), y, zw + r * fsin(a)}; }); if (o.end()) o.twoSided();
    }
  }
  void roof(const char* name, int mat, float bulge) {
    o.begin(name, kRoof, mat); const float zr = zTop; o.grid(14, 10, [&](int i, int j) { const float t = i / 14.0f; const v3 a = wall(0, zr), b = wall(5, zr); const float x = mix(a.x, b.x, t), y = (-1 + 0.2f * j) * (sideAt(zr) - (i == 0 ? rcF * 0.6f : i == 14 ? rcR * 0.6f : 0.0f)); return v3{x - (i == 0 ? bow * sq(y / W) : 0), -y, zr + bulge * (1 - sq(2 * t - 1)) * (1 - sq(y / W))}; });
    o.end(); BodyPart& p = o.m.part[o.m.part.n - 1]; v3 up{0, 0, 0}; for (int i = p.i0; i < p.i0 + p.ni; i += 3) up += cross(o.m.pos[o.m.idx[i + 1]] - o.m.pos[o.m.idx[i]], o.m.pos[o.m.idx[i + 2]] - o.m.pos[o.m.idx[i]]); if (up.z < 0) for (int i = p.i0; i < p.i0 + p.ni; i += 3) std::swap(o.m.idx[i + 1], o.m.idx[i + 2]);
  }
  void boxes(const char* name, int panel, int mat, std::initializer_list<std::pair<v3, v3>> b) { o.begin(name, panel, mat); for (auto& q : b) o.box(q.first, q.second); o.end(); }
  void ball(v3 p, v3 r, const m3& R = m3{}) { o.grid(16, 10, [&](int i, int j) { const float a = 2 * kPi * i / 16, b = kPi * (j / 10.0f - 0.5f); return p + R * v3{r.x * fcos(b) * fcos(a), r.y * fcos(b) * fsin(a), r.z * fsin(b)}; }); }
  void limb(v3 a, v3 b, float ra, float rb) { const v3 d = b - a, e = norm(cross(norm(d), absf(d.z) < 0.9f * len(d) ? v3{0, 0, 1} : v3{1, 0, 0})), f = cross(norm(d), e); o.grid(10, 8, [&](int i, int j) { const float t = 2 * kPi * i / 10, u = j / 8.0f, r = mix(ra, rb, u) * (1 + 0.25f * fsin(kPi * u)) * (j == 0 || j == 8 ? 0.55f : 1.0f); return a + d * u + e * (r * fcos(t)) + f * (r * fsin(t)); }); }
  int nodeNear(v3 p) const { int best = 0; float bd = 1e30f; for (int i = 0; i < m.frame.nodes.n; ++i) { const float d = len2(m.frame.nodes[i].x - p); if (d < bd) { bd = d; best = i; } } return best; }
  void lamps(const char* l, const char* r, int pl, int pr, int mat, float x, float y, float z, v3 h) { o.begin(l, pl, mat); o.box({x, y, z}, h); o.end(); o.begin(r, pr, mat); o.box({x, -y, z}, h); o.end(); }
  // Full-face helmet; the shell is flattened at the sides and pulled forward at the chin.
  void helmet(v3 p, float nod) {
    const m3 T = tomat(fromAxisAngle({0, 1, 0}, nod)); const auto at = [&](float a, float b, float k) { const float cb = fcos(b); v3 q{0.138f * cb * fcos(a), 0.113f * cb * fsin(a), 0.128f * fsin(b)}; if (q.z < 0) q.x += 0.03f * minf(-q.z / 0.1f, 1.0f) * maxf(fcos(a), 0.0f); return p + T * (q * k); };
    o.grid(20, 12, [&](int i, int j) { return at(2 * kPi * i / 20, kPi * (j / 12.0f - 0.5f), 1); }); o.end();
    o.begin("helmet_visor", kCabin, kChrome); o.grid(12, 5, [&](int i, int j) { return at(-1.12f + 2.24f * i / 12, mix(-0.17f, 0.37f, j / 5.0f) * (1 - 0.35f * sq(i / 6.0f - 1)), 1.022f); }); if (o.end()) o.twoSided();
    o.begin("helmet_seal", kCabin, kInterior); o.grid(12, 5, [&](int i, int j) { return at(-1.24f + 2.48f * i / 12, mix(-0.26f, 0.46f, j / 5.0f) * (1 - 0.30f * sq(i / 6.0f - 1)), 1.010f); }); if (o.end()) o.twoSided();
  }
  // Someone at the wheel: hip point, hands and feet.
  void driver(v3 hip, v3 hands, v3 feet, float apart) {
    const v3 chest = hip + v3{-0.14f, 0, 0.40f}, d = chest - hip; o.begin("driver", kCabin, kSuit); o.grid(14, 9, [&](int i, int j) { const float a = 2 * kPi * i / 14, v = j / 9.0f, w = mix(0.155f, 0.205f, fsin(v * kPi * 0.62f)) * (j == 9 ? 0.6f : 1.0f); return hip + d * (v * 1.10f) + v3{0, w * fcos(a), 0} + norm(v3{-d.z, 0, d.x}) * (0.12f * (j == 9 ? 0.6f : 1.0f) * fsin(a)); }); ball(hip, {0.16f, 0.17f, 0.11f}); limb(chest, chest + v3{0.0f, 0, 0.17f}, 0.07f, 0.06f);
    for (int sd = -1; sd <= 1; sd += 2) { const v3 sh_ = chest + v3{0.01f, sd * 0.19f, 0.02f}, ha = hands + v3{0, sd * apart, 0.03f}, el = lerp(sh_, ha, 0.52f) + v3{-0.03f, sd * 0.07f, -0.10f}, h = hip + v3{0.02f, sd * 0.09f, 0}, an = feet + v3{0, sd * 0.10f, 0.06f}, kn = lerp(h, an, 0.50f) + v3{0, sd * 0.04f, 0.16f}; limb(sh_, el, 0.052f, 0.042f); limb(el, ha, 0.042f, 0.032f); ball(ha, {0.045f, 0.04f, 0.045f}); limb(h, kn, 0.082f, 0.060f); limb(kn, an, 0.060f, 0.045f); o.box(an + v3{0.05f, 0, 0.02f}, {0.035f, 0.045f, 0.12f}); } o.end();
    o.begin("helmet", kCabin, kPaint); helmet(chest + v3{0.03f, 0, 0.27f}, 0.05f);
  }
  void members() { o.begin("members", kShell, kStructure); const Structure& F = m.frame;
    for (const BeamDef& d : F.beams) if (d.high > 0.1f && F.nodes[d.a].kind != kNodePanel && F.nodes[d.b].kind != kNodePanel && maxf(F.nodes[d.a].x.z, F.nodes[d.b].x.z) < 1.24f) {
      bool through = false; for (int j = 0; j <= 8; ++j) { const v3 p = lerp(F.nodes[d.a].x, F.nodes[d.b].x, j / 8.0f); for (int i = 0; i < s.axles; ++i) through |= absf(p.y) > 0.5f * s.axle[i].track - (s.axle[i].dual ? 0.45f : 0.22f) && sq(p.x - s.axle[i].x) + sq(p.z - m.tires[i].R0) < sq(m.tires[i].R0 + 0.03f); }
      if (through) continue;                                                // the visible sill ends at the wheel arch
      const v3 a = F.nodes[d.a].x, q = F.nodes[d.b].x, e = norm(q - a), y = norm(cross(d.up, e)), z = cross(e, y); const int base = o.m.pos.n; for (int j = 0; j <= 4; ++j) for (int k = 0; k < 8; ++k) { const int g = (k + 1) / 2 % 4; const float t = j / 4.0f, sy = g == 0 || g == 3 ? 1.0f : -1.0f, sz = g < 2 ? 1.0f : -1.0f; o.bone = {d.a, d.b, t}; o.v(lerp(a, q, t) + y * (sy * 0.5f * d.wide) + z * (sz * 0.5f * d.high), (float)(k & 1), t); }
      for (int j = 0; j < 4; ++j) for (int k = 0; k < 8; k += 2) { const int p = base + j * 8 + k; o.quad(p, p + 8, p + 9, p + 1); }
    }
    o.end(); o.bone = {-1, -1, 0};
    if (m.engineNode >= 0) { const int n = m.engineNode; const v3 p = F.nodes[n].x; o.bone = {(int16_t)n, (int16_t)n, 0}; boxes("engine", kCabin, kEngineBlock, {{p + v3{0, 0, -0.10f}, {0.55f, 0.26f, 0.26f}}, {p + v3{0, 0, 0.22f}, {0.50f, 0.16f, 0.09f}}, {p + v3{-0.75f, 0, -0.15f}, {0.25f, 0.20f, 0.20f}}, {p + v3{0.05f, 0.33f, 0.05f}, {0.13f, 0.09f, 0.13f}}}); o.bone = {-1, -1, 0}; }
    if (m.radiatorNode >= 0) { const int n = m.radiatorNode; o.bone = {(int16_t)n, (int16_t)n, 0}; boxes("radiator", kCabin, kInterior, {{F.nodes[n].x, s.style == kBus ? v3{0.35f, 0.04f, 0.30f} : v3{0.05f, 0.42f, 0.36f}}}); o.bone = {-1, -1, 0}; }
  }
  void mudguard(float x, float y, float R, float w) { o.begin("mudguard", kShell, kTrim); o.grid(12, 1, [&](int i, int j) { const float a = kPi * (0.12f + 0.76f * i / 12.0f), r = R + 0.09f; return v3{x + r * fcos(a), y + (j ? w : -w), R + r * fsin(a)}; }); if (o.end()) o.twoSided(); }

  // ---- cab-over tractor unit
  void truck() {
    back = xf - 2.27f; zLean = 2.05f; lean = 0.13f; tuckIn = 0.055f; zTop = H - 0.10f; roundTop = 0.30f; rcF = 0.24f; rcR = 0.05f; bow = 0.07f; const float zb = 1.02f, R = m.tires[0].R0, xd = xf - 1.38f, tc = 1.55f;
    piece("bumper_front", kBumperF, kPaint, -1.92f, 1.92f, 0.36f, 0.92f, 26, 5, 0.035f, 0.004f, 0.06f); piece("bumper_lip", kBumperF, kTrim, -1.92f, 1.92f, 0.28f, 0.36f, 26, 1, 0.02f, 0, 0);
    piece("front", kShell, kPaint, -tc, tc, 0.96f, 2.02f, 22, 9); piece("grille", kShell, kGrille, -0.80f, 0.80f, 1.02f, 1.72f, 12, 8, 0.012f, 0.002f, 0.012f);
    o.begin("grille_bars", kShell, kChrome); for (int i = 0; i < 6; ++i) { const float z = 1.09f + 0.105f * i; o.box({frontAt(z) + 0.012f, 0, z}, {0.010f, 0.80f * (W - rcF) - 0.02f, 0.018f}); } o.box({frontAt(1.84f) + 0.004f, 0, 1.84f}, {0.008f, 0.16f, 0.045f}); o.end();
    piece("windscreen", kWindscreen, kGlass, -1.45f, 1.45f, 2.06f, 3.02f, 20, 9, -0.004f, 0.004f, 0.012f); both("pillar_l", "pillar_r", kShell, kShell, kPaint, 1.45f, 1.98f, 2.02f, 3.05f, 3, 8);
    piece("brow", kShell, kPaint, -1.98f, 1.98f, 3.05f, zTop, 22, 8); both("corner_l", "corner_r", kShell, kShell, kPaint, tc, 1.98f, 0.96f, 2.02f, 3, 9);
    o.begin("visor", kShell, kTrim); o.grid(20, 3, [&](int i, int j) { const v3 p = wall(-1.35f + 2.7f * i / 20, 3.06f); return p + v3{0.03f + 0.15f * j / 3, 0, 0.03f - 0.07f * j / 3}; }); if (o.end()) o.twoSided();
    const float t0 = 2.0f, t1 = tAt(xd, 1.5f), t2 = tAt(xf - 0.62f, 2.4f); (void)t2;
    both("door_fl", "door_fr", kDoorFL, kDoorFR, kPaint, t0, t1, zb, 2.04f, 9, 9, 0, 0.005f); both("glass_fl", "glass_fr", kGlassFL, kGlassFR, kGlass, t0 + 0.02f, t1 - 0.02f, 2.08f, 2.90f, 8, 7, -0.004f, 0.004f); both("door_top_l", "door_top_r", kDoorFL, kDoorFR, kPaint, t0, t1, 2.94f, 3.05f, 9, 1, 0, 0.003f);
    both("cab_side_l", "cab_side_r", kShell, kShell, kPaint, t1, 3.0f, zb, 3.05f, 8, 14); both("cab_upper_l", "cab_upper_r", kShell, kShell, kPaint, 1.98f, 3.0f, 3.05f, zTop, 12, 6); both("cab_rear_l", "cab_rear_r", kShell, kShell, kPaint, 3.0f, 5.0f, zb, zTop, 9, 16);
    roof("roof", kPaint, 0.04f); o.begin("deflector", kShell, kPaint); o.grid(14, 8, [&](int i, int j) { const float u = -1 + i / 7.0f, v = j / 8.0f; return v3{xf - 0.95f - 1.05f * v, u * (W - 0.25f) * (1 - 0.06f * v), zTop + 0.03f + 0.42f * fsin(v * kPi * 0.5f) * (1 - 0.35f * fpow(absf(u), 4))}; }); if (o.end()) o.twoSided();
    boxes("floor", kShell, kUnderbody, {{{xf - 1.25f, 0, zb + 0.03f}, {1.0f, W - 0.08f, 0.03f}}});
    // steps, arches, lamps, mirrors
    arch("fender", kPaint, 0.66f, -0.72f, 0, R, R + 0.13f, 0.55f, zb - 0.02f, 16, 4);
    o.begin("steps", kShell, kTrim); for (int sd = -1; sd <= 1; sd += 2) { o.box({xf - 0.42f, sd * (W - 0.14f), 0.62f}, {0.20f, 0.13f, 0.30f}); o.box({xf - 0.42f, sd * (W - 0.05f), 0.52f}, {0.17f, 0.05f, 0.015f}); o.box({xf - 0.42f, sd * (W - 0.05f), 0.80f}, {0.17f, 0.05f, 0.015f}); } o.end();
    lamps("headlight_l", "headlight_r", kHeadlightL, kHeadlightR, kHeadlight, xf - 0.045f, 0.90f, 0.70f, {0.055f, 0.19f, 0.09f}); lamps("indicator_l", "indicator_r", kHeadlightL, kHeadlightR, kIndicator, xf - 0.12f, 1.12f, 0.70f, {0.05f, 0.05f, 0.07f});
    o.begin("marker_lights", kRoof, kIndicator); for (int i = -2; i <= 2; ++i) o.box({frontAt(zTop - 0.20f) + 0.012f, 0.42f * i, zTop - 0.20f}, {0.02f, 0.05f, 0.018f}); o.end();
    for (int sd = 0; sd < 2; ++sd) { const float g = sd ? -1.0f : 1.0f; o.begin(sd ? "mirror_r" : "mirror_l", sd ? kMirrorR : kMirrorL, kTrim); o.box({xf - 0.22f, g * (W + 0.17f), 2.45f}, {0.045f, 0.12f, 0.27f}); o.tube({xf - 0.28f, g * (W - 0.05f), 2.72f}, {xf - 0.22f, g * (W + 0.10f), 2.70f}, 0.014f); o.tube({xf - 0.28f, g * (W - 0.05f), 2.20f}, {xf - 0.22f, g * (W + 0.10f), 2.20f}, 0.014f); o.end(); }
    boxes("seats", kCabin, kInterior, {{{xf - 1.05f, 0.58f, 1.62f}, {0.25f, 0.26f, 0.09f}}, {{xf - 1.30f, 0.58f, 2.05f}, {0.07f, 0.25f, 0.42f}}, {{xf - 1.05f, -0.58f, 1.62f}, {0.25f, 0.26f, 0.09f}}, {{xf - 1.30f, -0.58f, 2.05f}, {0.07f, 0.25f, 0.42f}}, {{xf - 0.40f, 0, 1.86f}, {0.16f, W - 0.16f, 0.14f}}, {{xf - 1.95f, 0, 1.75f}, {0.25f, W - 0.12f, 0.10f}}});
    // ---- behind the cab
    boxes("tanks", kShell, kChrome, {{{-1.35f, 0.93f, 0.66f}, {0.58f, 0.27f, 0.29f}}, {{-1.20f, -0.93f, 0.66f}, {0.42f, 0.27f, 0.29f}}}); boxes("battery_box", kShell, kTrim, {{{-1.95f, -0.93f, 0.66f}, {0.22f, 0.24f, 0.25f}}});
    o.begin("exhaust", kShell, kChrome); o.tube({back - 0.16f, W - 0.35f, 0.95f}, {back - 0.16f, W - 0.35f, zTop + 0.10f}, 0.075f, 14); o.end();
    if (s.hitch.type == 2) { o.begin("fifth_wheel", kShell, kFrameTube); o.disc({s.hitch.x, 0, s.hitch.z - 0.02f}, {0, 0, 1}, 0.46f, 0.07f, 28); o.box({s.hitch.x, 0, s.hitch.z - 0.07f}, {0.40f, 0.42f, 0.045f}); o.box({s.hitch.x - 0.42f, 0.18f, s.hitch.z - 0.08f}, {0.16f, 0.07f, 0.03f}); o.box({s.hitch.x - 0.42f, -0.18f, s.hitch.z - 0.08f}, {0.16f, 0.07f, 0.03f}); o.end(); }
    for (int i = 1; i < s.axles; ++i) for (int sd = -1; sd <= 1; sd += 2) mudguard(s.axle[i].x, sd * (s.axle[i].track * 0.5f - 0.17f), m.tires[i].R0, 0.33f);
    lamps("taillight_l", "taillight_r", kTaillightL, kTaillightR, kTaillight, xr + 0.03f, 0.72f, 0.80f, {0.03f, 0.18f, 0.065f}); boxes("rear_beam", kBumperR, kTrim, {{{xr + 0.07f, 0, 0.62f}, {0.04f, W - 0.25f, 0.06f}}}); boxes("plate_front", kBumperF, kPlate, {{{xf + 0.045f, 0, 0.55f}, {0.006f, 0.26f, 0.057f}}});
    members();
  }

  // ---- city bus
  void bus() {
    back = xr; zTop = H - 0.05f; roundTop = 0.22f; rcF = 0.22f; rcR = 0.18f; bow = 0.10f; zLean = 1.0f; lean = 0.05f; tuckIn = 0.028f; const float z0 = c + 0.02f, zs = 1.04f, zw = 2.36f, R = m.tires[0].R0;
    const float xw[2] = {0, s.axle[1].x}; float cut[6] = {frontAt(zs) - bow - rcF, 0.74f, -0.74f, xw[1] + 0.74f, xw[1] - 0.74f, back + rcR};
    auto tx = [&](float x, float z) { return tAt(x, z); };
    piece("bumper_front", kBumperF, kPaint, -2.0f, 2.0f, z0, 0.72f, 28, 4, 0.012f, 0.004f, 0.05f); piece("front", kShell, kPaint, -2.0f, 2.0f, 0.74f, 0.98f, 28, 3); piece("windscreen", kWindscreen, kGlass, -1.70f, 1.70f, 1.0f, 2.42f, 22, 12, -0.003f, 0.004f, 0.012f); both("pillar_l", "pillar_r", kShell, kShell, kTrim, 1.70f, 2.0f, 1.0f, 2.44f, 2, 12); piece("sign", kShell, kGrille, -1.35f, 1.35f, 2.46f, 2.74f, 16, 3, 0.0f, 0.003f, 0.01f); both("sign_side_l", "sign_side_r", kShell, kShell, kPaint, 1.35f, 2.0f, 2.44f, 2.76f, 5, 3); piece("brow", kShell, kPaint, -2.0f, 2.0f, 2.76f, zTop, 24, 5);
    for (int q = 0; q < 2; ++q) arch("wheel_side", kPaint, xw[q] + 0.74f, xw[q] - 0.74f, xw[q], R, R + 0.12f, z0, zs, 16, 4);
    const int seg[3][2] = {{0, 1}, {2, 3}, {4, 5}}; for (int g = 0; g < 3; ++g) { const float a = cut[seg[g][0]], b = cut[seg[g][1]]; const int nu = maxi(3, (int)((a - b) / 0.30f)); both("side_l", "side_r", kShell, kShell, kPaint, tx(a, 0.7f), tx(b, 0.7f), z0, zs, nu, 5); }
    // Windows in a dark band; the doors are glass down to the floor on the right-hand side.
    const float a = cut[0], b = cut[5]; const int panes = maxi(5, (int)((a - b) / 1.45f)); piece("band_l", kShell, kTrim, 2.0f, 3.0f, zs + 0.01f, zw + 0.06f, 40, 6, -0.010f, 0, 0); piece("band_r", kShell, kTrim, -3.0f, -2.0f, zs + 0.01f, zw + 0.06f, 40, 6, -0.010f, 0, 0);
    for (int i = 0; i < panes; ++i) { const float p = mix(a, b, (i + 0.03f) / panes), q = mix(a, b, (i + 0.97f) / panes); both("window_l", "window_r", i ? kGlassRL : kGlassFL, i ? kGlassRR : kGlassFR, kGlass, tx(p, 1.7f), tx(q, 1.7f), zs + 0.05f, zw, 5, 6, 0.002f, 0.004f); }
    for (float x : {cut[0] - 0.08f, mix(cut[2], cut[3], 0.42f)}) for (int k = 0; k < 2; ++k) piece("bus_door", kShell, kGlass, -tx(x - 0.62f * (k + 1) + 0.02f, 1.2f), -tx(x - 0.62f * k, 1.2f), z0 + 0.04f, zw, 4, 9, 0.012f, 0.012f, 0.02f);
    both("cove_l", "cove_r", kShell, kShell, kPaint, 2.0f, 3.0f, zw + 0.06f, zTop, 40, 6); piece("rear_l", kShell, kPaint, 3.0f, 5.0f, z0, zTop, 12, 18); piece("rear_r", kShell, kPaint, -5.0f, -3.0f, z0, zTop, 12, 18);
    boxes("rear_window", kRearGlass, kGlass, {{{back - 0.004f, 0, 2.02f}, {0.006f, 0.88f, 0.34f}}}); o.begin("engine_grille", kBumperR, kGrille); for (int i = 0; i < 7; ++i) o.box({back - 0.008f, 0, 0.78f + 0.085f * i}, {0.010f, 0.80f, 0.026f}); o.end(); roof("roof", kPaint, 0.03f);
    boxes("roof_units", kRoof, kCargo, {{{xw[1] + 1.4f, 0, H + 0.06f}, {1.1f, 0.80f, 0.12f}}, {{xf - 1.7f, 0, H + 0.03f}, {0.6f, 0.60f, 0.09f}}}); boxes("floor", kShell, kUnderbody, {{{0.5f * (xf + back), 0, c + 0.05f}, {0.5f * s.length - 0.25f, W - 0.06f, 0.03f}}});
    lamps("headlight_l", "headlight_r", kHeadlightL, kHeadlightR, kHeadlight, xf - 0.10f, 0.86f, 0.62f, {0.075f, 0.17f, 0.075f}); lamps("indicator_l", "indicator_r", kHeadlightL, kHeadlightR, kIndicator, xf - 0.16f, 1.08f, 0.62f, {0.06f, 0.04f, 0.06f}); lamps("taillight_l", "taillight_r", kTaillightL, kTaillightR, kTaillight, back - 0.002f, 1.05f, 0.86f, {0.012f, 0.06f, 0.24f});
    o.begin("seats", kCabin, kInterior); for (float x = cut[0] - 2.0f; x > back + 1.9f; x -= 0.80f) for (int sd = -1; sd <= 1; sd += 2) { if (sd < 0 && absf(x - mix(cut[2], cut[3], 0.42f) + 0.6f) < 1.0f) continue; o.box({x, sd * 0.76f, 0.86f}, {0.20f, 0.40f, 0.04f}); o.box({x - 0.22f, sd * 0.76f, 1.20f}, {0.03f, 0.40f, 0.34f}); } o.box({cut[0] - 0.75f, 0.70f, 1.05f}, {0.22f, 0.24f, 0.06f}); o.box({cut[0] - 1.0f, 0.70f, 1.45f}, {0.05f, 0.23f, 0.38f}); o.box({cut[0] - 0.05f, 0.35f, 1.0f}, {0.14f, 0.75f, 0.10f}); o.end();
    for (int sd = 0; sd < 2; ++sd) { const float g = sd ? -1.0f : 1.0f; o.begin(sd ? "mirror_r" : "mirror_l", sd ? kMirrorR : kMirrorL, kTrim); o.box({xf + 0.10f, g * (W - 0.02f), 2.12f}, {0.05f, 0.10f, 0.20f}); o.tube({xf - 0.12f, g * (W - 0.20f), 2.50f}, {xf + 0.10f, g * (W - 0.02f), 2.32f}, 0.018f); o.end(); }
    boxes("plate_front", kBumperF, kPlate, {{{xf + 0.014f, 0, 0.50f}, {0.006f, 0.26f, 0.057f}}}); members();
  }

  // ---- box trailer; the floor lies on top of the fifth wheel
  void trailer() {
    const float zf = maxf(c + 0.14f, s.drawbar.z - 0.06f), z0 = zf - 0.10f; back = xr; zTop = H; roundTop = 0.02f; rcF = 0.09f; rcR = 0.03f; bow = 0.0f; const int nu = maxi(8, (int)((xf - xr) / 0.32f));
    both("side_l", "side_r", kShell, kShell, kCargo, 2.0f, 3.0f, z0 + 0.12f, H - 0.08f, nu, 9, 0, 0.002f); piece("nose", kShell, kCargo, -2.0f, 2.0f, z0 + 0.12f, H - 0.08f, 16, 9, 0, 0.002f); both("rail_low_l", "rail_low_r", kShell, kShell, kFrameTube, 2.0f, 3.0f, z0, z0 + 0.12f, nu, 1, 0.012f, 0); both("rail_top_l", "rail_top_r", kShell, kShell, kFrameTube, 2.0f, 3.0f, H - 0.08f, H - 0.005f, nu, 1, 0.010f, 0); piece("rail_nose", kShell, kFrameTube, -2.0f, 2.0f, z0, z0 + 0.12f, 14, 1, 0.012f, 0);
    // A band in the colour of the vehicle, so a tractor and its trailer can match.
    both("stripe_l", "stripe_r", kShell, kShell, kPaint, 2.02f, 2.985f, mix(zf, H, 0.30f), mix(zf, H, 0.42f), nu, 2, 0.004f, 0); both("stripe2_l", "stripe2_r", kShell, kShell, kPaint, 2.02f, 2.985f, mix(zf, H, 0.45f), mix(zf, H, 0.47f), nu, 1, 0.004f, 0);
    for (int sd = 0; sd < 2; ++sd) piece(sd ? "door_r" : "door_l", kBoot, kCargo, sd ? -5.0f : 3.1f, sd ? -3.1f : 5.0f, z0 + 0.10f, H - 0.06f, 7, 10, 0.004f, 0.006f, 0.02f);
    o.begin("door_bars", kBoot, kChrome); for (float y : {0.22f, 0.62f}) for (int sd = -1; sd <= 1; sd += 2) o.tube({xr - 0.035f, sd * y, z0 + 0.12f}, {xr - 0.035f, sd * y, H - 0.09f}, 0.016f); o.end(); o.begin("roof", kRoof, kCargo); o.grid(nu, 4, [&](int i, int j) { return v3{mix(xr + 0.02f, xf - 0.02f, (float)i / nu), mix(-W + 0.02f, W - 0.02f, j / 4.0f), H - 0.005f}; }); o.end();
    boxes("floor", kShell, kUnderbody, {{{0.5f * (xf + xr), 0, z0 + 0.03f}, {0.5f * s.length - 0.03f, W - 0.03f, 0.03f}}});
    lamps("taillight_l", "taillight_r", kTaillightL, kTaillightR, kTaillight, xr - 0.01f, W - 0.28f, 0.92f, {0.03f, 0.20f, 0.065f}); boxes("underrun", kBumperR, kTrim, {{{xr + 0.05f, 0, 0.58f}, {0.045f, W - 0.18f, 0.06f}}, {{xr + 0.05f, 0, 0.92f}, {0.03f, W - 0.06f, 0.09f}}});
    o.begin("side_markers", kShell, kIndicator); for (float x = xf - 0.8f; x > xr + 0.5f; x -= 2.4f) for (int sd = -1; sd <= 1; sd += 2) o.box({x, sd * (W + 0.008f), z0 + 0.06f}, {0.05f, 0.012f, 0.02f}); o.end();
    const float R = m.tires[0].R0; for (int i = 0; i < s.axles; ++i) for (int sd = -1; sd <= 1; sd += 2) mudguard(s.axle[i].x, sd * (s.axle[i].track * 0.5f - (s.axle[i].dual ? 0.17f : 0.0f)), m.tires[i].R0, s.axle[i].dual ? 0.33f : 0.20f);
    if (s.drawbar.x < xf) {
      const float xl = s.drawbar.x - 2.6f, xa = R + 0.35f; if (xl > xa + 0.8f) { boxes("legs", kShell, kFrameTube, {{{xl, 0.62f, 0.5f * (z0 + 0.42f)}, {0.06f, 0.06f, 0.5f * (z0 - 0.42f)}}, {{xl, -0.62f, 0.5f * (z0 + 0.42f)}, {0.06f, 0.06f, 0.5f * (z0 - 0.42f)}}, {{xl, 0, 0.80f}, {0.03f, 0.60f, 0.03f}}, {{xl, 0.62f, 0.40f}, {0.11f, 0.11f, 0.015f}}, {{xl, -0.62f, 0.40f}, {0.11f, 0.11f, 0.015f}}});
        o.begin("skirts", kShell, kCargo); for (int sd = -1; sd <= 1; sd += 2) { const int n = maxi(2, (int)((xl - 0.35f - xa) / 0.4f)); o.grid(n, 2, [&](int i, int j) { return v3{mix(xl - 0.35f, xa, (float)i / n), sd * (W - 0.03f), mix(0.42f, z0 - 0.02f, j / 2.0f)}; }); } if (o.end()) o.twoSided(); }
      o.begin("kingpin", kShell, kFrameTube); o.disc({s.drawbar.x, 0, z0 - 0.005f}, {0, 0, -1}, 0.55f, 0.03f, 24); o.end();
    } else { o.begin("drawbar", kShell, kFrameTube); for (int sd = -1; sd <= 1; sd += 2) o.tube({xf - 0.3f, sd * 0.62f, s.drawbar.z + 0.02f}, {s.drawbar.x + 0.05f, sd * 0.03f, s.drawbar.z}, 0.035f, 10); o.end();
      const float xl = s.drawbar.x - 0.35f; o.begin("legs", kShell, kChrome); o.tube({xl, 0, s.drawbar.z + 0.18f}, {xl, 0, 0.33f}, 0.024f, 10); o.disc({xl, 0.03f, 0.35f}, {0, 1, 0}, 0.10f, 0.06f, 18); o.end(); }
    members();
  }

  // ---- off-road buggy
  void buggy() {
    const float wb = s.wheelbase; memberTubes(m, o, "cage", 0.02f); const float z0 = c + 0.05f;
    o.begin("nose", kBumperF, kPaint); o.grid(14, 10, [&](int i, int j) { const float u = -1 + i / 7.0f, v = j / 10.0f, x = mix(xf - 0.02f, -0.62f, v), w = mix(0.20f, 0.43f, v), e = std::sqrt(maxf(1 - sq(u) * 0.75f, 0.0f)); return v3{x + 0.05f * (1 - sq(u)) * (1 - v), -u * w, mix(c + 0.30f, c + 0.74f, std::sqrt(v)) * 1.0f + 0.20f * (e - 1) * (0.25f + 0.75f * std::sqrt(v))}; }); if (o.end()) { BodyPart& p = o.m.part[o.m.part.n - 1]; v3 up{0, 0, 0}; for (int i = p.i0; i < p.i0 + p.ni; i += 3) up += cross(o.m.pos[o.m.idx[i + 1]] - o.m.pos[o.m.idx[i]], o.m.pos[o.m.idx[i + 2]] - o.m.pos[o.m.idx[i]]); if (up.z < 0) for (int i = p.i0; i < p.i0 + p.ni; i += 3) std::swap(o.m.idx[i + 1], o.m.idx[i + 2]); o.twoSided(); }
    for (int sd = 0; sd < 2; ++sd) { const float g = sd ? -1.0f : 1.0f; o.begin(sd ? "panel_r" : "panel_l", sd ? kDoorFR : kDoorFL, kPaint); o.grid(10, 5, [&](int i, int j) { const float u = (sd ? 10 - i : i) / 10.0f, v = j / 5.0f; return v3{mix(-0.27f * wb, -0.63f * wb, u), g * (0.485f + 0.03f * fsin(kPi * v) * fsin(kPi * u)), mix(c + 0.10f, mix(c + 0.58f, c + 0.46f, u), v)}; }); if (o.end()) o.twoSided(); }
    boxes("floor", kShell, kUnderbody, {{{-0.38f * wb, 0, z0}, {0.42f * wb, 0.36f, 0.004f}}}); boxes("dash", kShell, kInterior, {{{-0.27f * wb, 0, c + 0.60f}, {0.06f, 0.36f, 0.07f}}}); boxes("seats", kCabin, kInterior, {{{-0.50f * wb, 0.22f, c + 0.22f}, {0.22f, 0.19f, 0.06f}}, {{-0.60f * wb, 0.22f, c + 0.52f}, {0.06f, 0.18f, 0.32f}}, {{-0.50f * wb, -0.22f, c + 0.22f}, {0.22f, 0.19f, 0.06f}}, {{-0.60f * wb, -0.22f, c + 0.52f}, {0.06f, 0.18f, 0.32f}}});
    o.begin("roof", kRoof, kPaint); o.grid(6, 8, [&](int i, int j) { return v3{mix(-0.64f * wb, -0.38f * wb, i / 6.0f), mix(-0.44f, 0.44f, j / 8.0f), H - 0.015f + 0.02f * (1 - sq(j / 4.0f - 1))}; }); if (o.end()) o.twoSided();
    o.begin("light_bar", kRoof, kChrome); for (int i = -2; i <= 2; ++i) o.disc({-0.37f * wb + 0.052f, 0.17f * i, H - 0.02f}, {1, 0, 0}, 0.042f, 0, 16); o.end(); o.begin("light_pods", kRoof, kTrim); for (int i = -2; i <= 2; ++i) o.box({-0.37f * wb + 0.015f, 0.17f * i, H - 0.02f}, {0.03f, 0.05f, 0.05f}); o.end();
    lamps("headlight_l", "headlight_r", kHeadlightL, kHeadlightR, kHeadlight, xf - 0.10f, 0.17f, c + 0.36f, {0.03f, 0.05f, 0.04f}); lamps("taillight_l", "taillight_r", kTaillightL, kTaillightR, kTaillight, xr + 0.05f, 0.24f, c + 0.42f, {0.012f, 0.05f, 0.03f});
    if (m.engineNode >= 0) { const int n = m.engineNode; const v3 p = m.frame.nodes[n].x; o.bone = {(int16_t)n, (int16_t)n, 0}; boxes("engine", kCabin, kEngineBlock, {{p, {0.17f, 0.20f, 0.14f}}, {p + v3{0, 0, 0.19f}, {0.13f, 0.17f, 0.06f}}, {p + v3{-0.02f, 0, 0.30f}, {0.10f, 0.10f, 0.05f}}}); o.begin("exhaust", kCabin, kChrome); o.tube(p + v3{-0.10f, 0.10f, 0.02f}, p + v3{-0.42f, 0.12f, 0.16f}, 0.035f, 12); o.tube(p + v3{-0.10f, -0.10f, 0.02f}, p + v3{-0.42f, -0.12f, 0.16f}, 0.035f, 12); if (o.end()) o.twoSided(); o.bone = {-1, -1, 0}; }
    driver({-0.50f * wb, 0.22f, c + 0.31f}, {-0.27f * wb - 0.17f, 0.22f, c + 0.62f}, {-0.16f * wb, 0.22f, c + 0.18f}, 0.13f); o.begin("steering_wheel", kShell, kInterior); { const v3 at{-0.27f * wb - 0.15f, 0.22f, c + 0.62f}, ax = norm(v3{-1, 0, 0.45f}), e{0, 1, 0}, f = cross(ax, e); o.grid(20, 6, [&](int i, int j) { const float a = 2 * kPi * i / 20, b = 2 * kPi * j / 6; const v3 d = e * fcos(a) + f * fsin(a); return at + d * (0.15f + 0.014f * fcos(b)) + ax * (0.014f * fsin(b)); }); o.tube(at + v3{0.10f, 0, -0.05f}, at, 0.012f, 8); o.box(at, {0.012f, 0.14f, 0.014f}); } o.end();
    o.begin("spare_wheel", kShell, kTrim); o.grid(24, 10, [&](int i, int j) { const float a = 2 * kPi * i / 24, b = 2 * kPi * j / 10; const float r = 0.25f + 0.085f * fcos(b); return v3{-0.80f * wb + r * fcos(a), r * fsin(a), c + 0.86f + 0.09f * fsin(b)}; }); o.end();
  }

  // ---- sports motorcycle and its rider
  void bike() {
    const float wb = s.wheelbase, R = m.tires[0].R0, tilt = s.rake * kPi / 180; const v3 ax{-fsin(tilt), 0, fcos(tilt)}, head = v3{0, 0, R} + ax * 0.60f; memberTubes(m, o, "frame_tubes", 0.02f);
    auto shell = [&](const char* name, int panel, int mat, int nu, int nv, auto f) { o.begin(name, panel, mat); o.grid(nu, nv, f); if (!o.end()) return; BodyPart& p = o.m.part[o.m.part.n - 1]; v3 mid{0, 0, 0}; for (int i = p.v0; i < p.v0 + p.nv; ++i) mid += o.m.pos[i] * (1.0f / p.nv); float w = 0; for (int i = p.i0; i < p.i0 + p.ni; i += 3) { const v3 a = o.m.pos[o.m.idx[i]], b = o.m.pos[o.m.idx[i + 1]], q = o.m.pos[o.m.idx[i + 2]]; w += dot(cross(b - a, q - a), a - mid); } if (w < 0) for (int i = p.i0; i < p.i0 + p.ni; i += 3) std::swap(o.m.idx[i + 1], o.m.idx[i + 2]); };
    // A closed tube along x with a cross-section that changes: nose, tank, seat and tail are all made of it.
    struct Ring { float x, zc, w, h, p; }; auto loft = [&](const char* name, int panel, int mat, std::initializer_list<Ring> list) { const Ring* q = list.begin(); const int n = (int)list.size(); Curve cz, cw, ch_, cp; for (int i = 0; i < n; ++i) { cz.add(q[i].x, q[i].zc); cw.add(q[i].x, q[i].w); ch_.add(q[i].x, q[i].h); cp.add(q[i].x, q[i].p); }
      shell(name, panel, mat, 20, 14, [&](int i, int j) { const float a = 2 * kPi * i / 20, x = mix(q[0].x, q[n - 1].x, j / 14.0f), e = cp(x), ca = fcos(a), sa = fsin(a); return v3{x, cw(x) * signf(ca) * fpow(maxf(absf(ca), 1e-5f), e), cz(x) + ch_(x) * signf(sa) * fpow(maxf(absf(sa), 1e-5f), e)}; }); };
    loft("tank", kShell, kPaint, {{-0.27f, 0.88f, 0.09f, 0.07f, 0.9f}, {-0.38f, 0.91f, 0.165f, 0.115f, 0.8f}, {-0.55f, 0.89f, 0.16f, 0.12f, 0.8f}, {-0.70f, 0.83f, 0.095f, 0.07f, 0.9f}, {-0.76f, 0.81f, 0.06f, 0.03f, 1.0f}});
    loft("seat", kShell, kInterior, {{-0.68f, 0.83f, 0.10f, 0.035f, 0.8f}, {-0.85f, 0.82f, 0.135f, 0.045f, 0.7f}, {-1.05f, 0.85f, 0.12f, 0.045f, 0.7f}, {-1.12f, 0.88f, 0.10f, 0.03f, 0.8f}});
    loft("tail", kBumperR, kPaint, {{-0.98f, 0.86f, 0.115f, 0.06f, 0.8f}, {-1.15f, 0.91f, 0.115f, 0.075f, 0.7f}, {-1.38f, 0.98f, 0.075f, 0.05f, 0.8f}, {xr + 0.16f, 1.02f, 0.02f, 0.015f, 1.0f}});
    loft("cowl", kBumperF, kPaint, {{0.21f, 0.85f, 0.03f, 0.03f, 1.0f}, {0.14f, 0.88f, 0.12f, 0.10f, 0.85f}, {0.0f, 0.93f, 0.185f, 0.15f, 0.8f}, {-0.14f, 0.96f, 0.20f, 0.13f, 0.8f}});
    // Side fairing: u from its front edge to the rear one, v from the belly up. A shoulder runs back from the cowl.
    const auto side = [](float g, float u, float v) {
      const float front = mix(-0.40f, 0.02f, fpow(maxf(v, 1e-4f), 0.8f)), rear = -0.60f - 0.30f * fpow(maxf(1 - v, 1e-4f), 1.6f) + 0.13f * v, step = 1 / (1 + fexp(-(v - 0.60f + 0.12f * u) * 26));
      return v3{mix(front, rear, u), g * (0.105f + 0.135f * fsin(kPi * (0.12f + 0.66f * v)) + 0.035f * fsin(kPi * minf(u * 1.15f, 1.0f)) - 0.040f * step * u), mix(0.22f + 0.05f * u, 0.93f - 0.03f * u, v)};
    };
    for (int sd = 0; sd < 2; ++sd) { const float g = sd ? -1.0f : 1.0f; o.begin(sd ? "fairing_r" : "fairing_l", kShell, kPaint); o.grid(14, 22, [&](int i, int j) { const float u = (sd ? 14 - i : i) / 14.0f, v = j / 22.0f; return side(g, u, v); }); if (o.end()) o.twoSided();
      o.begin(sd ? "vent_r" : "vent_l", kShell, kGrille); for (int k = 0; k < 3; ++k) o.grid(6, 2, [&](int i, int j) { const float u = 0.30f + 0.085f * (sd ? 6 - i : i), v = 0.56f - 0.115f * k - 0.05f * (u - 0.3f) + 0.026f * (j - 1); return side(g, u, v) + v3{0, g * 0.004f, 0}; }); if (o.end()) o.twoSided(); }
    shell("windscreen", kWindscreen, kGlass, 10, 8, [&](int i, int j) { const float u = -1 + i / 5.0f, v = j / 8.0f; return v3{0.10f - 0.24f * v - 0.10f * sq(u), u * mix(0.135f, 0.11f, v), 0.985f + 0.19f * v - 0.05f * sq(u)}; }); o.twoSided();
    o.begin("headlight_l", kHeadlightL, kHeadlight); ball({0.135f, 0.062f, 0.875f}, {0.05f, 0.045f, 0.028f}); o.end(); o.begin("headlight_r", kHeadlightR, kHeadlight); ball({0.135f, -0.062f, 0.875f}, {0.05f, 0.045f, 0.028f}); o.end(); o.begin("taillight_l", kTaillightL, kTaillight); o.box({xr + 0.19f, 0, 0.985f}, {0.012f, 0.045f, 0.012f}); o.end();
    boxes("plate_holder", kBumperR, kTrim, {{{xr + 0.13f, 0, 0.80f}, {0.012f, 0.09f, 0.075f}}, {{xr + 0.20f, 0, 0.90f}, {0.06f, 0.012f, 0.05f}}});
    const int en = m.engineNode; if (en >= 0) { const v3 p = m.frame.nodes[en].x; o.bone = {(int16_t)en, (int16_t)en, 0}; boxes("engine", kShell, kEngineBlock, {{p + v3{0, 0, -0.02f}, {0.19f, 0.17f, 0.11f}}, {p + v3{0.11f, 0, 0.14f}, {0.10f, 0.19f, 0.11f}}, {p + v3{-0.16f, 0, 0.03f}, {0.11f, 0.13f, 0.12f}}}); o.begin("covers", kShell, kChrome); o.tube(p + v3{-0.06f, -0.215f, -0.03f}, p + v3{-0.06f, 0.215f, -0.03f}, 0.085f, 20); o.disc(p + v3{-0.06f, 0.215f, -0.03f}, {0, 1, 0}, 0.085f, 0, 20); o.disc(p + v3{-0.06f, -0.215f, -0.03f}, {0, -1, 0}, 0.085f, 0, 20); o.end(); o.bone = {-1, -1, 0}; }
    o.begin("exhaust", kShell, kChrome); const v3 e0{-0.38f * wb, -0.10f, 0.26f}, e1{-0.80f * wb, -0.16f, 0.30f}, e2{-1.02f * wb, -0.20f, 0.52f}; o.tube(e0, e1, 0.03f, 12); o.tube(e1, e1 + (e2 - e1) * 0.25f, 0.035f, 12); o.tube(e1 + (e2 - e1) * 0.2f, e2, 0.055f, 16); o.disc(e2, norm(e2 - e1), 0.055f, 0.03f, 16); o.end();
    // ---- the rider sits on nodes of their own and comes off in a crash
    const int body = nodeNear({-0.60f * wb, 0, 1.12f}), feet = nodeNear({-0.63f * wb, 0, 0.62f}), hand[2] = {nodeNear({head.x - 0.03f, 0.33f, head.z + 0.12f}), nodeNear({head.x - 0.03f, -0.33f, head.z + 0.12f})}; auto on = [&](int a) { o.bone = {(int16_t)a, (int16_t)a, 0}; };
    const v3 hip{-0.68f * wb, 0, 0.93f}, chest{-0.48f * wb, 0, 1.24f}, crown{-0.36f * wb, 0, 1.405f}; on(body);
    o.begin("rider", kCabin, kSuit); { const v3 d = chest - hip; o.grid(14, 9, [&](int i, int j) { const float a = 2 * kPi * i / 14, v = j / 9.0f, w = mix(0.155f, 0.205f, fsin(v * kPi * 0.62f)), t = mix(0.115f, 0.13f, v) * (j == 9 ? 0.6f : 1.0f); const v3 q = hip + d * (v * 1.12f), n = norm(v3{-d.z, 0, d.x}); return q + v3{0, 1, 0} * (w * fcos(a) * (j == 9 ? 0.7f : 1.0f)) + n * (t * fsin(a)); }); } ball(hip, {0.15f, 0.16f, 0.12f}); limb(chest + v3{0.01f, 0, 0.02f}, crown, 0.072f, 0.060f);
    for (int sd = -1; sd <= 1; sd += 2) { const v3 sh_ = chest + v3{0.02f, sd * 0.19f, 0.04f}, el{-0.26f * wb - 0.02f, sd * 0.335f, 1.08f}, ha{head.x - 0.05f, sd * 0.29f, head.z + 0.125f}; o.bone = {(int16_t)body, (int16_t)body, 0}; limb(sh_, el, 0.052f, 0.042f); o.bone = {(int16_t)body, (int16_t)hand[sd > 0 ? 0 : 1], 0.7f}; limb(el, ha, 0.042f, 0.032f); ball(ha, {0.05f, 0.045f, 0.035f}); }
    on(feet); for (int sd = -1; sd <= 1; sd += 2) { const v3 h{hip.x, sd * 0.09f, hip.z - 0.02f}, kn{-0.37f * wb, sd * 0.215f, 0.80f}, an{-wb + 0.45f, sd * 0.20f, 0.40f}; limb(h, kn, 0.082f, 0.062f); limb(kn, an, 0.062f, 0.045f); o.box({an.x + 0.07f, an.y, 0.365f}, {0.13f, 0.045f, 0.035f}); } o.end(); on(body);
    o.begin("helmet", kCabin, kPaint); helmet(crown + v3{0.01f, 0, 0.03f}, 0.22f); o.bone = {-1, -1, 0};
    o.begin("bars", kShell, kTrim); for (int sd = 0; sd < 2; ++sd) { const float g = sd ? -1.0f : 1.0f; o.tube({head.x - 0.02f, g * 0.13f, head.z + 0.10f}, {head.x - 0.06f, g * 0.35f, head.z + 0.125f}, 0.015f, 10); } o.end();
    for (int sd = 0; sd < 2; ++sd) { const float g = sd ? -1.0f : 1.0f; o.begin(sd ? "mirror_r" : "mirror_l", sd ? kMirrorR : kMirrorL, kTrim); o.tube({-0.02f, g * 0.17f, 1.04f}, {-0.05f, g * 0.31f, 1.13f}, 0.008f, 6); o.box({-0.055f, g * 0.34f, 1.145f}, {0.018f, 0.055f, 0.03f}); o.end(); }
  }
};
}  // namespace

void memberTubes(const Model& m, Out& o, const char* name, float least) {
  const Structure& F = m.frame; o.begin(name, kShell, kFrameTube);
  for (const BeamDef& d : F.beams) {
    if (d.high < least || d.joint || F.nodes[d.a].kind == kNodePanel || F.nodes[d.b].kind == kNodePanel) continue;
    const v3 a = F.nodes[d.a].x, c = F.nodes[d.b].x, e = norm(c - a), y = norm(cross(d.up, e)), z = cross(e, y); const int base = o.m.pos.n, rings = 5; const float r = 0.5f * minf(d.high, d.wide * 1.3f);
    for (int j = 0; j <= rings; ++j) for (int k = 0; k <= 8; ++k) { const float t = (float)j / rings, q = 2 * kPi * k / 8; o.bone = {d.a, d.b, t}; o.v(lerp(a, c, t) + y * (r * fcos(q)) + z * (r * fsin(q)), k / 8.0f, t); }
    for (int j = 0; j < rings; ++j) for (int k = 0; k < 8; ++k) { const int p = base + j * 9 + k; o.quad(p, p + 9, p + 10, p + 1); }
  }
  o.end(); o.bone = {-1, -1, 0};
}

void someoneAtTheWheel(const Spec& s, const Model& m, Out& o, v3 hip, v3 hands, v3 feet, float apart) { Heavy(s, m, o).driver(hip, hands, feet, apart); }

void heavyBody(const Spec& s, const Model& m, Out& o) {
  Heavy h(s, m, o);
  switch (s.style) { case kTruck: h.truck(); break; case kBus: h.bus(); break; case kTrailer: h.trailer(); break; case kBuggy: h.buggy(); break; default: h.bike(); }
}

}  // namespace sh
