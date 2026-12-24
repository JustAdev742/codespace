#include "tire.h"

namespace sh {

// Pressure along the patch ~ 1 - xi^4: flat in the middle, falling at both ends,
// as measured on radial tires. Weights at cell centres xi = +-1/8, 3/8, 5/8, 7/8.
static const float kXi[8] = {0.875f, 0.625f, 0.375f, 0.125f, -0.125f, -0.375f, -0.625f, -0.875f};
static const float gShape[8] = {0.0638372f, 0.1307246f, 0.1512126f, 0.1542256f, 0.1542256f, 0.1512126f, 0.1307246f, 0.0638372f};

static constexpr float kMakeGood = 0.1f;                     // [m/s], see TireState::skip
static constexpr float kBank = 0.02f;                        // how far the wall of a rut gives before it is pushed over [m]

float tireSinks(const TireDef& d, float load) {
  const float y = d.width * 0.31f, drop = d.crown - std::sqrt(maxf(sq(d.crown) - sq(y), 0.0f)), rim = d.R0 - d.rimR - 0.022f;      // the outer ribs meet the ground later
  const auto rib = [&](float z) { return z <= 0 ? 0.0f : z * (d.k1 + d.k2 * z) / 3 + maxf(z - rim, 0.0f) * 1.0e6f; };
  float lo = 0, hi = d.R0 - d.rimR; for (int i = 0; i < 30; ++i) { const float z = 0.5f * (lo + hi); (rib(z) + 2 * rib(z - drop) < load ? lo : hi) = z; }
  return 0.5f * (lo + hi);
}

void tireInit(const TireDef& d, TireState& s, float ambient) {
  s = TireState{};
  for (int r = 0; r < 3; ++r) s.Tsurf[r] = ambient + 25;   // rolled out of a garage, not stone cold
  s.Tcore = ambient + 25; s.Tgas = ambient + 15;
  s.air = 1; for (float& x : s.deep) x = 1;                 // a car may be put down anywhere
}

float tirePressure(const TireDef& d, const TireState& s, float ambient) {
  // Gauge pressure of a fixed gas mass at gas temperature (ideal gas).
  const float pa = 101325.0f;
  float abs = (d.pNom + pa) * s.air * (s.Tgas + 273.15f) / (20 + 273.15f);
  return maxf(abs - pa, 0.0f);
}

// Smooth deterministic value noise in [-1, 1].
static float noise2(float x, float y) {
  auto h = [](int i, int j) {
    uint32_t n = (uint32_t)i * 374761393u + (uint32_t)j * 668265263u;
    n = (n ^ (n >> 13)) * 1274126177u; n ^= n >> 16;
    return (float)(n & 0xffffff) * (2.0f / 16777215.0f) - 1.0f;
  };
  float fx = std::floor(x), fy = std::floor(y);
  int i = (int)fx, j = (int)fy; float u = smooth01(x - fx), v = smooth01(y - fy);
  return lerpf(lerpf(h(i, j), h(i + 1, j), u), lerpf(h(i, j + 1), h(i + 1, j + 1), u), v);
}

// Casts four rays from o along d[] against every triangle; returns nearest t and triangle. Any but the first `before` in the list have to
// be nearer by more than rounding to be taken instead of one of those.
static void rays4(const f4v3& o, const f4v3& d, const TriSoup& s, const int* list, int n, int before, float tmax, float* tOut, int* triOut) {
  f4 best = splat(tmax), id = splat(-1);
  const f4 eps = splat(-1e-4f), one = splat(1.0001f);
  for (int k = 0; k < n; ++k) {
    const Tri& t = s.t[list[k]]; const f4 nearest = before && k >= before ? best - splat(2e-3f) : best;
    f4v3 e1{splat(t.e1.x), splat(t.e1.y), splat(t.e1.z)}, e2{splat(t.e2.x), splat(t.e2.y), splat(t.e2.z)};
    f4v3 nn = cross(e1, e2);
    f4 det = -dot(d, nn);                       // > 0 when the ray meets the front face
    f4v3 ao{o.x - splat(t.a.x), o.y - splat(t.a.y), o.z - splat(t.a.z)};
    f4 front = gt(det, splat(1e-12f));
    f4 inv = splat(1.0f) / select4(front, det, splat(1.0f));
    f4v3 dao = cross(ao, d);
    f4 u = dot(e2, dao) * inv, v = -(dot(e1, dao) * inv), tt = dot(ao, nn) * inv;
    f4 ok = and4(and4(front, ge(tt, zero4())), and4(lt(tt, nearest), and4(and4(ge(u, eps), ge(v, eps)), le(u + v, one))));
    best = select4(ok, tt, best);
    id = select4(ok, splat((float)list[k]), id);
  }
  store4(tOut, best);
  float f[4]; store4(f, id);
  for (int i = 0; i < 4; ++i) triOut[i] = (int)f[i];
}

// Presses the tread of one rib and soft ground against each other along its 16 rays. at: centre of the rib in the world; pen: what the
// undeformed tread reaches below the level of the ground along each ray, afterwards what the tread itself has to give [m].
static uint32_t soilUnder(const TireDef& d, const World& w, const TriSoup& soup, d3 at, v3 down, v3 ahead, float R, float dphi, float pr, float rim, const int* tri, const float* cs, const float* sn, SoilArc& a, float& firm, float* pen) {
  SoilLook look{w.soil};
  for (int i = 0; i < SoilArc::kN; ++i) {
    a.c[i] = -9; a.up[i] = 1; a.w[i] = a.s[i] = a.soft[i] = 0; a.end[i] = Soil::kDeep; if (tri[i] < 0) continue;
    const Tri& T = soup.t[tri[i]]; const v3 ray = down * cs[i] + ahead * sn[i]; const float c = maxf(-dot(T.n, ray), 0.2f); a.c[i] = pen[i] * c; a.up[i] = 1 / c;
    const Surface& g = w.surfaces[T.surface]; if (!(g.kphi > 0) || T.body >= 0) continue;
    const d3 p = at + ray * R; const SoilCell now = look.mid(p.x, p.y); a.w[i] = now.w; a.s[i] = maxf(now.w - now.top, 0.0f); a.soft[i] = 1 / (g.kc / d.width + g.kphi); a.n = g.n;
    if (g.depth > 0) a.end[i] = maxf(now.top, 0.0f) + g.depth;
  }
  return soilBalance(a, R, dphi, R * dphi * d.width / 3, d.k1 * pr / 3, d.k2 * pr / 3, rim, firm, pen);
}
// Angle between the rays, so that they just cover the arc that can be in contact: up to where the tread leaves the ground, or a heap on it.
static float soilSpan(const World& w, const TriSoup& soup, const int* list, int nl, d3 origin, v3 q, v3 down, v3 ahead, float R, float reach) {
  float gap = R, heap = 0; SoilLook look{w.soil};
  for (int i = 0; i < nl; ++i) { const Tri& T = soup.t[list[i]]; if (const float c = -dot(T.n, down); c > 0.3f) gap = minf(gap, dot(T.n, q - T.a) / c); }
  for (int i = 0; i < 8; ++i) { const v3 p = q + ahead * (R * 0.2f * (i < 4 ? i - 4 : i - 3)); const d3 x = origin + p; heap = minf(heap, look.mid(x.x, x.y).w); }
  const float most = reach > 0 ? minf(fasin(reach / R), 1.31f) : 1.31f; return clampf(0.5f * kPi - fasin(clampf((gap + heap) / R, 0.25f, 1.0f)) + 0.06f, minf(0.25f, most), most) / 7.5f;
}
// Soil beside a wheel that stands in a rut resists being pushed aside. It gives way as is easier: it is pressed down to the bottom of the
// rut, or a wedge of it slides up (passive earth pressure after Rankine, as in Wong's bulldozing resistance).
static void soilBeside(const TireDef& d, const World& w, const Surface& g, d3 at, v3 left, float length, float bottom, float bank[2]) {
  SoilLook look{w.soil}; const float k = g.kc / d.width + g.kphi, sinPhi = g.tanPhi / std::sqrt(1 + sq(g.tanPhi)), Kp = (1 + sinPhi) / (1 - sinPhi), reach = d.width * 0.5f + 1.5f * Soil::kCell;
  const auto work = [&](SoilCell c) { const float s = maxf(c.w - c.top, 0.0f); return s > 0 ? k * fpow(s, g.n + 1) / (g.n + 1) : 0.0f; };
  for (int i = 0; i < 2; ++i) {
    const d3 p = at + left * (i ? -reach : reach); const SoilCell c = look.mid(p.x, p.y); const float h = maxf(bottom - c.w, 0.0f); if (!(h > 0)) { bank[i] = 0; continue; }
    bank[i] = length * minf(maxf(work({bottom, c.top}) - work(c), 0.0f), 0.5f * g.density * kGravity * h * h * Kp + 2 * g.cohesion * h * std::sqrt(Kp));
  }
}

void tireContact(const TireDef& d, TireState& s, const TireInput& in, const World& w, const TriSoup& soup, d3 origin, TireWork& o) {
  for (auto& r : o.rib) r = RibContact{};
  o.contact = o.soft = o.spread = false; o.share = o.lever = 0; o.shift = {0, 0, 0}; o.Fz = 0; o.R_l = o.R_e = d.R0; o.raised = 0;
  float before[3], skipped[3], press[3], stiff[3]; for (int r = 0; r < 3; ++r) { stiff[r] = s.taut[r]; s.taut[r] = 0; before[r] = s.deep[r]; skipped[r] = s.skip[r]; press[r] = s.press[r]; s.deep[r] = s.skip[r] = s.press[r] = 0; }

  // Triangles near this wheel.
  int list[TriSoup::kMax], nl = 0, nSoft = 0;
  float reach = d.R0 + 0.02f; const v3 rp = s.flags & kBare ? v3{0, 0, 0} : in.ramp - in.axis * dot(in.ramp, in.axis); const bool slant = len2(rp) > 0;
  const v3 near_ = vmin(in.hub, in.hub + rp) - v3{reach, reach, reach}, far_ = vmax(in.hub, in.hub + rp) + v3{reach, reach, reach};
  for (int i = 0; i < soup.n; ++i) {
    const Tri& t = soup.t[i];
    float dist = dot(t.n, in.hub - t.a); const float on = slant ? dot(t.n, rp) : 0.0f;
    if (dist + maxf(on, 0.0f) < -0.05f) continue;
    dist += minf(on, 0.0f);
    const bool gives = w.surfaces[t.surface].kphi > 0 && t.body < 0; if (dist > reach + (gives ? Soil::kHeap : 0.0f)) continue;
    v3 lo = vmin(t.a, vmin(t.a + t.e1, t.a + t.e2)), hi = vmax(t.a, vmax(t.a + t.e1, t.a + t.e2));
    if (lo.x > far_.x || hi.x < near_.x || lo.y > far_.y || hi.y < near_.y || lo.z > far_.z || hi.z < near_.z) continue;
    if (gives) { list[nl++] = list[nSoft]; list[nSoft++] = i; } else list[nl++] = i;      // soft ground first: it wins where both lie in one plane
  }
  if (!nl) return;
  const bool soft = nSoft > 0; bool flat = !soft;
  const Tri& t0 = soup.t[list[0]];
  for (int i = 1; i < nl && flat; ++i) {
    const Tri& t = soup.t[list[i]];
    if (t.surface != t0.surface || t.body != t0.body || dot(t.n, t0.n) < 0.9999995f || absf(dot(t.a - t0.a, t0.n)) > 2e-4f) flat = false;
  }

  v3 a = in.axis;
  // Wheel-plane down: straight to the ground where it is one plane, otherwise away from the chassis.
  const v3 to = flat ? -t0.n : in.down; v3 dn = to - a * dot(to, a); if (const float l = len(dn); l > 0.1f) dn *= 1 / l; else dn = norm(in.down - a * dot(in.down, a), {0, 0, -1});
  v3 fw = cross(dn, a);                                      // wheel-plane forward: y x z = x
  float p = tirePressure(d, s, w.ambientC);
  float pr = d.carcassShare + (1 - d.carcassShare) * p / d.pNom;
  float sidewall = d.R0 - d.rimR;
  float deltaRim = sidewall - 0.022f;                        // rim flange reaches the ground
  if (s.flags & kDebeaded) pr *= 0.5f;

  // Lateral position of the ribs. On a round (motorcycle) crown they follow the lean.
  float hw = d.width * 0.5f;
  float lean = 0;
  {
    v3 n0 = t0.n; float best = 1e30f;                        // ground directly below
    for (int i = 0; i < nl; ++i) { float q = dot(soup.t[list[i]].n, dn); if (q < best) { best = q; n0 = soup.t[list[i]].n; } }
    lean = -d.crown * dot(a, n0);
  }
  float spread = hw * 0.62f, reach_[3] = {0, 0, 0};         // reach_: length of ground that carries, where it is soft [m]
  float centre = clampf(lean, -(hw - spread * 0.35f), hw - spread * 0.35f); const bool follows = centre == lean;
  float yr[3], Rr[3]; const bool bare = s.flags & kBare;
  for (int r = 0; r < 3; ++r) {
    yr[r] = clampf(centre + (r - 1) * spread, -hw * 0.94f, hw * 0.94f);
    Rr[r] = (d.R0 - d.crown) + std::sqrt(maxf(sq(d.crown) - sq(yr[r]), 0));
    Rr[r] -= s.wear[r] + (bare ? d.shoe : 0.0f);
  }

  if (flat) {  // make sure the single plane really covers the footprint
    float t[4]; int id[4]; float c = 0.94f, q = 0.341f;
    v3 d0 = (dn * c + fw * q) * d.R0, d1 = (dn * c - fw * q) * d.R0;
    v3 oL = in.hub + a * yr[2], oR = in.hub + a * yr[0];
    f4v3 O{set4(oL.x, oL.x, oR.x, oR.x), set4(oL.y, oL.y, oR.y, oR.y), set4(oL.z, oL.z, oR.z, oR.z)};
    f4v3 D{set4(d0.x, d1.x, d0.x, d1.x), set4(d0.y, d1.y, d0.y, d1.y), set4(d0.z, d1.z, d0.z, d1.z)};
    rays4(O, D, soup, list, nl, 0, 2.0f, t, id);
    for (int i = 0; i < 4; ++i) if (id[i] < 0) flat = false;
  }

  // The deflection is how deep the round, undeformed crown reaches below the ground, measured along the ground's normal, and
  // the load acts along that normal through the deepest point. So the load and its moment about the hub are exactly the slope
  // of the stored energy at any camber. Taking the deflection in the plane of the wheel instead makes energy at large camber.
  // A rib that follows the lean moves along the crown as the wheel leans, which adds a couple: `side` is how far beside the
  // rib its load acts because of it (next to the deepest point of the crown). At the face of a kerb that would be far beside the
  // tire, so it is kept within the tread.
  for (int r = 0; r < 3; ++r) {
    RibContact& c = o.rib[r];
    v3 q = in.hub + a * yr[r];
    v3 n, radial, side{0, 0, 0}; float delta, bulge = 0; v3 up{0, 0, 0}; float taut = 1; int tri = list[0];      // up: from the hub to the centre of the arc that meets the ground; side: the part of it along the ramp
    const auto loose = [](float s) { return lerpf(1, 0.25f, minf(4 * s, 1.0f)); };      // between two wheels only the pull of the belt holds against the ground: 4 T / L with some 80 kN over 0.6 m
    if (flat) {
      n = t0.n; if (slant && dot(n, rp) < 0) { up = side = rp; q += up; taut = loose(1); }
      v3 np = n - a * dot(a, n); float l = len(np);
      if (l < 0.2f) continue;                                // lying on its side: handled as body contact
      radial = np * (-1.0f / l);
      delta = Rr[r] * l - dot(n, q - t0.a);
      if (delta <= 0) continue;
    } else {
      // Fan of 16 radial probes over +-75 degrees. Weights of squared penetration
      // keep the result smooth as probes enter and leave contact.
      static const float dphi = 0.17453293f;                // 10 degrees apart
      float S = 0, C = 0, Z = 0, Q = 0, dp = dphi; v3 ns{0, 0, 0}; float bestPen = 0;
      v3 to = dn, on = fw; SoilArc arc; float firm = s.firm[r], fine[2][16]; uint32_t yields = 0;
      if (soft && d.belt > 0 && !bare) { bulge = d.belt; up = to * -bulge; q += up; Rr[r] += bulge; }
      if (soft) dp = soilSpan(w, soup, list, nl, origin, q, to, on, Rr[r], d.beltReach);
      f4v3 O{splat(q.x), splat(q.y), splat(q.z)};
      static const float phiC[4][4] = {
        {0.2588190f, 0.4226183f, 0.5735764f, 0.7071068f}, {0.8191520f, 0.9063078f, 0.9659258f, 0.9961947f},
        {0.9961947f, 0.9659258f, 0.9063078f, 0.8191520f}, {0.7071068f, 0.5735764f, 0.4226183f, 0.2588190f}};
      const auto fan = [&] {
        S = C = Z = Q = bestPen = 0; ns = {0, 0, 0}; float pens[16], all[2][16]; int ids[16];
        if (soft) {                                          // the same rays closer together, by turning a pair of them on and on
          const float ct = fcos(dp), st = fsin(dp); float x = fcos(0.5f * dp), y = fsin(0.5f * dp);
          for (int i = 0; i < 8; ++i) { fine[0][8 + i] = fine[0][7 - i] = x; fine[1][8 + i] = y; fine[1][7 - i] = -y; const float z = x * ct - y * st; y = x * st + y * ct; x = z; }
        }
        for (int b = 0; b < 4; ++b) {
          float cs[4], sn[4];
          for (int k = 0; k < 4; ++k) {
            int i = b * 4 + k; if (soft) { cs[k] = fine[0][i]; sn[k] = fine[1][i]; continue; } cs[k] = phiC[b][k];
            float m = std::sqrt(1 - cs[k] * cs[k]); sn[k] = i < 8 ? -m : m;
          }
          f4 cc = load4(cs), ss = load4(sn), RR = splat(Rr[r]);
          f4v3 D{(splat(to.x) * cc + splat(on.x) * ss) * RR, (splat(to.y) * cc + splat(on.y) * ss) * RR, (splat(to.z) * cc + splat(on.z) * ss) * RR};
          float t[4]; int id[4];
          rays4(O, D, soup, list, nl, nSoft, soft ? 1.6f : 1.0f, t, id);
          for (int k = 0; k < 4; ++k) { const int i = b * 4 + k; ids[i] = id[k]; pens[i] = (1 - t[k]) * Rr[r]; all[0][i] = cs[k]; all[1][i] = sn[k]; }
        }
        if (soft) { firm = s.firm[r]; yields = soilUnder(d, w, soup, origin + q, to, on, Rr[r], dp, pr, deltaRim, ids, all[0], all[1], arc, firm, pens); }
        for (int i = 0; i < 16; ++i) if (const float pen = pens[i], ww = pen * pen; ids[i] >= 0 && pen > 0) {
          S += ww; Q += ww * ww; C += ww * all[0][i]; Z += ww * all[1][i]; ns += soup.t[ids[i]].n * ww;
          if (pen > bestPen) { bestPen = pen; tri = ids[i]; }
        }
        if (S > 0) radial = norm(to * C + on * Z, to);
      };
      // A contact far to one side of the fan is looked at again with the fan turned towards it, so that none of it is cut off.
      fan(); v3 aim = radial; bool again = S > 0 && dot(radial, to) < 0.9f;
      // A belt that lies along the ground carries as described. At more than 15 degrees to it only the wheel is there to meet the ground.
      if (bulge > 0 && S > 0) { const v3 g = norm(ns, up), u = norm(a * dot(g, a) - g, to); if (dot(u, to) < 0.966f) { aim = u; again = true; } }
      if (again) { to = aim; on = cross(to, a); if (bulge > 0) { q -= up; up = {0, 0, 0}; Rr[r] -= bulge; bulge = 0; O = {splat(q.x), splat(q.y), splat(q.z)}; } if (soft) dp = soilSpan(w, soup, list, nl, origin, q, to, on, Rr[r], d.beltReach); fan(); }
      if (slant) {                                             // eight more rays, square to the belt on its way down to the next wheel; where they reach deepest is where the wheel would have to be
        const v3 below = norm(cross(a, rp) * (dot(cross(a, rp), in.down) < 0 ? -1.0f : 1.0f)), off = below * -bulge, from = q - up + off; float most = 0, sum = 0, at = 0;
        const f4v3 D{splat(below.x * Rr[r]), splat(below.y * Rr[r]), splat(below.z * Rr[r])};
        for (int b = 0; b < 2; ++b) {
          const f4 u = set4(b * 0.5f + 0.0625f, b * 0.5f + 0.1875f, b * 0.5f + 0.3125f, b * 0.5f + 0.4375f); float t[4]; int id[4];
          rays4({splat(from.x) + splat(rp.x) * u, splat(from.y) + splat(rp.y) * u, splat(from.z) + splat(rp.z) * u}, D, soup, list, nl, nSoft, 1.0f, t, id);
          for (int k = 0; k < 4; ++k) if (const float pen = (1 - t[k]) * Rr[r]; id[k] >= 0 && pen > 0) { most = maxf(most, pen); sum += pen * pen; at += pen * pen * (b * 0.5f + 0.0625f + 0.125f * k); }
        }
        if (most > bestPen) { taut = loose(at / sum); side = rp * (at / sum); up = off + side; q = from + side; O = {splat(q.x), splat(q.y), splat(q.z)}; to = below; on = cross(to, a); if (soft) dp = soilSpan(w, soup, list, nl, origin, q, to, on, Rr[r], d.beltReach); fan(); }
      }
      s.firm[r] = soft ? firm : 0.0f; o.soil[r].on = false;
      if (S <= 0) continue;
      if (soft) {
        SoilRib& b = o.soil[r]; b.on = true; b.q = q; b.down = to; b.ahead = on; b.R = Rr[r]; b.dphi = dp; b.gives = yields; b.touch = 0; b.first = 15; b.last = 0;
        for (int i = 0; i < 16; ++i) { const bool in = arc.c[i] > arc.w[i], gives = arc.soft[i] > 0; b.to[i] = !gives ? -9.0f : in ? arc.w[i] : arc.c[i]; if (in) { b.touch |= 1u << i; b.first = mini(b.first, i); b.last = i; } }
      }
      // Equivalent flat-ground deflection: the probe sum on a plane is
      // (16/15) sqrt(2) delta^2.5 / sqrt(R) (small-angle integral).
      float I = S * dp;
      if (soft && Q > 0) reach_[r] = S * S / Q * Rr[r] * dp;
      delta = fpow(I * std::sqrt(Rr[r]) * 0.662913f, 0.4f);
      if (!soft) delta = minf(delta, bestPen * 1.05f);       // soft ground wraps around the wheel, so more of the casing carries than on a plane
      v3 nt = norm(ns, dn * -1.0f);
      const float tilt = dot(nt, a), l = std::sqrt(maxf(1 - tilt * tilt, 0.0f)); if (l < 0.2f) continue;
      n = a * tilt - radial * l; delta *= l;                 // lateral tilt from the surface, pitch from the probes
    }
    const Tri& T = soup.t[tri];
    const Surface& sf = w.surfaces[T.surface]; const bool gives = sf.kphi > 0 && T.body < 0;
    c.surface = T.surface; c.body = T.body;
    if (sf.rough > 0 && !gives) {
      d3 g = origin + (q + radial * Rr[r]); float il = 1.0f / sf.roughLen;
      delta += sf.rough * (0.7f * noise2((float)g.x * il, (float)g.y * il) + 0.3f * noise2((float)g.x * il * 3.1f, (float)g.y * il * 3.1f));
      if (delta <= 0) continue;
    }
    if (T.body >= 0) { const Body& B = w.bodies[T.body]; c.vg = B.vel + cross(B.ang, in.hub + up + radial * Rr[r] - tof(B.pos - origin)); } else c.vg = v3{0, 0, 0};
    c.between = len2(side) > 0; c.shift = up + radial * bulge;
    if (c.between) {
      // Along the ramp the point of contact moves with both wheels.
      const float s = clampf(dot(c.shift, rp) / len2(rp), 0, 1); c.shift = rp * s; c.vg -= in.rampVel * s - cross(in.angvel, c.shift);
    } else if (bulge > 0) c.vg -= cross(in.pitch, c.shift);
    // A tire holds what was pressed into it. A rib that turns up deep in the ground, because the wheel lay on its side before or
    // because something else let go of it, starts from there, and so does one that meets the edge of a kerb between two steps; what it
    // skips is made good slowly.
    s.press[r] = maxf(-dot(in.vel + cross(in.angvel, a * yr[r] + up + radial * Rr[r] + n * delta) - c.vg, n), 0.0f);
    s.deep[r] = delta; const float good = minf(skipped[r], kMakeGood * in.dt), more = maxf(delta - before[r] - 1.2f * maxf(press[r], s.press[r]) * in.dt - 0.003f, 0.0f)
      // Nor does it give more because the ground has moved along the belt to where that is stiffer. The energy grows as the square of the depth or faster.
      + (taut > stiff[r] && stiff[r] > 0 ? maxf(before[r] - skipped[r], 0.0f) * (1 - std::sqrt(stiff[r] / taut)) : 0.0f);
    s.taut[r] = taut;
    s.skip[r] = minf(skipped[r] - good + more, delta); delta -= s.skip[r]; if (delta <= 0) continue;
    c.on = true; c.delta = delta; c.n = n;
    c.p = a * yr[r] + up + radial * Rr[r] + n * delta;
    c.fwd = norm(cross(a, n), fw); c.lat = cross(n, c.fwd);
    const float an = dot(a, n), ln = std::sqrt(maxf(1 - an * an, 0.0f));
    c.side = follows && absf(yr[r]) < hw * 0.94f ? clampf(d.crown * ln * (-yr[r] * ln / std::sqrt(maxf(sq(d.crown) - sq(yr[r]), 1e-6f)) - an), -hw - yr[r], hw - yr[r]) : 0.0f;
    float k1 = d.k1 * pr / 3 * taut, k2 = d.k2 * pr / 3 * taut;
    float F = delta * (k1 + k2 * delta); c.kz = k1 + 2 * k2 * delta;
    if (delta > deltaRim) {                                  // tire crushed against the rim
      const float kr = 1.0e6f * taut; F += kr * (delta - deltaRim); c.kz += kr;
      s.flags |= kRimContact;
    }
    o.raised += F * good;
    c.spring = delta * delta * (0.5f * k1 + k2 * delta * (1.0f / 3)) + (delta > deltaRim ? 0.5e6f * taut * sq(delta - deltaRim) : 0.0f);
    v3 vp = in.vel + cross(in.angvel, c.p) - c.vg;
    float vn = dot(vp, n) + dot(in.angvel, c.fwd) * c.side;
    if (gives) vn = clampf((before[r] - s.deep[r]) / in.dt, minf(vn, 0.0f), maxf(vn, 0.0f));      // the ground moves as well: what counts is how fast the casing gives
    c.load = maxf(F - d.cz / 3 * vn, 0.0f);
    c.a = gives && reach_[r] > 0 ? reach_[r] / 1.8f : (bare ? 0.6f : d.patch) * std::sqrt(2 * d.R0 * delta);      // 1.8 a of evenly loaded ground is as good as 2 a under the tread's pressure, which falls at the ends
    float pc = c.load / maxf(2 * c.a * d.width * 0.333f, 1e-5f);
    float dT = (s.Tsurf[r] - d.Topt) / d.Trange;
    float fT = clampf(1.0f - 0.35f * dT * dT, 0.62f, 1.0f);
    float mu = d.mu * fpow(maxf(pc, 2e4f) / d.pcRef, -d.loadSens) * fT;
    if (!gives && d.mudGrip > 0 && T.surface != kAsphalt && T.surface != kConcrete) mu *= 1 + 0.25f * d.mudGrip;
    mu *= sf.mu; c.cp = d.cp;
    if (gives) {
      // The tread takes hold of the soil until the soil shears. Lugs reach deeper: Bekker's factors for a plate with teeth of height h.
      const float h = maxf(d.tread - s.wear[r], 0.0f) * d.mudGrip, hb = h / d.width, hold = sf.cohesion * (1 + 2 * hb) / maxf(pc, 5e3f) + sf.tanPhi * (1 + (hb > 1e-4f ? 0.64f * hb * fatan(1 / hb) : 0.0f));
      mu = minf(mu, hold);
      // Shear grows as 1 - exp(-j/K). A straight line up to 1.5 K stays closest to that over the slips that matter, and joins the tread's own give in series.
      const float per = maxf(hold * c.load / (2 * c.a) * 3, 1.0f); c.cp = 1 / (1 / d.cp + 1.5f * sf.shearK / per); o.soft = true;
    }
    if (s.wear[r] > d.tread) mu *= 0.75f;                    // down to the cords
    if (s.flags & (kDebeaded | kRimContact) && delta > deltaRim) mu = minf(mu, 0.45f);
    if (sf.wet > 0) {
      // Aquaplaning: NASA critical speed (Horne, TN D-2056), v = 6.35 sqrt(p[kPa]) km/h,
      // reached sooner on worn tread and deeper water.
      float vc = 1.764f * std::sqrt(maxf(p, 2e4f) * 1e-3f);
      float left = maxf(d.tread - s.wear[r], 0.0005f);
      float x = absf(dot(vp, c.fwd)) / vc * std::sqrt(minf(sf.wet / left, 4.0f));
      mu *= maxf(1 - x * x, 0.08f);
    }
    c.cap = mu; c.slideRatio = lerpf(d.slide, 1.0f, 0) * sf.muSlide / 0.75f;
    if (gives) c.slideRatio = sf.muSlide;                    // soil slides on soil
    if (c.slideRatio > 0.98f) c.slideRatio = 0.98f;
    o.contact = true;
  }
  if (!o.contact) return;
  float sum = 0, dl = 0; v3 n{0, 0, 0}, pp{0, 0, 0}, along{0, 0, 0}, bulged{0, 0, 0};
  o.visN = 0; o.rollRes = 0;
  // Rolling resistance grows as pressure drops and falls as the carcass warms.
  const float crr0 = d.crr * minf(fpow(maxf(p, 2e4f) / d.pNom, -0.45f), 4.0f) * clampf(1.25f - 0.0045f * s.Tcore, 0.75f, 1.35f);
  for (auto& c : o.rib) if (c.on) {
    sum += c.load; float ww = c.load + 1e-3f; n += c.n * ww; pp += c.p * ww; dl += c.delta * ww; if (c.between) along += c.shift * ww; else bulged += c.shift * ww;
    o.visN += d.cz / 3 + c.kz * in.dt * 0.5f;
    float crr = crr0 + w.surfaces[c.surface].rolling;
    if (c.delta > deltaRim) crr += 0.05f;
    o.rollRes += crr * c.load * d.R0;
  }
  if (o.soft) {
    int r = 1; for (int i = 0; i < 3; ++i) if (o.rib[i].on && o.soil[i].on && !(o.rib[r].on && o.soil[r].on)) r = i;
    o.bank[0] = o.bank[1] = 0;
    if (const SoilRib& b = o.soil[r]; o.rib[r].on && b.on) { const float bottom = maxf(b.to[7], b.to[8]); if (bottom > 0) soilBeside(d, w, w.surfaces[o.rib[r].surface], origin + b.q + b.down * b.R, a, b.R * b.dphi * (float)(b.last - b.first + 1), bottom, o.bank); }
  }
  float tot = sum + 3e-3f;
  o.Fz = sum; o.n = norm(n); o.p = o.arm = pp / tot;
  if (d.belt > 0 && len2(along) + len2(bulged) > 0) { o.spread = true; along *= 1 / tot; o.shift = bulged / tot; o.arm = o.p - along; if (slant) o.share = kRamp * dot(along, rp) / len2(rp); }
  dl /= tot;
  o.R_l = d.R0 - dl; o.R_e = d.R0 - dl * 0.333f;
  o.fwd = norm(cross(a, o.n), fw); o.lat = cross(o.n, o.fwd); o.visRock = 0;
  if (d.belt > 0) for (auto& c : o.rib) if (c.on) o.visRock += (d.cz / 3 + c.kz * in.dt * 0.5f) * sq(dot(c.p - o.p, o.lat));
}

// Time each cell's tread has been under load during this step, and the motion of
// the tread through the patch (method of characteristics).
static SH_INLINE void cellAge(float a, float Vr, float dt, f4 tau[2]) {
  if (absf(Vr) < 1e-4f) { tau[0] = tau[1] = splat(dt); return; }
  f4 s = splat(Vr > 0 ? 1.0f : -1.0f), iv = splat(1.0f / absf(Vr));
  for (int b = 0; b < 2; ++b) tau[b] = min4(splat(dt), (splat(a) - load4(kXi + 4 * b) * s * splat(a)) * iv);
}

// The tread cells in groups of four, two groups per rib, for the ribs that touch.
static void brushBegin(const TireDef& d, const TireState& s, const TireInput& in, float omega, const TireWork& o, TireBrush& B) {
  const float dt = in.dt, Vr = s.Vr, airK = 0.35f + 0.65f * minf(tirePressure(d, s, 20) / d.pNom, 1.3f);      // the carcass is held up by air
  B.n = 0; B.omega = omega; B.kcx = d.kcx * airK; B.kcy = d.kcy * airK; B.kcz = d.kcz * airK; B.gx = dt * B.kcx + d.ccx; B.gy = dt * B.kcy + d.ccy;
  B.dex = s.dex; B.dey = s.dey;
  for (int r = 0; r < 3; ++r) {
    const RibContact& c = o.rib[r]; if (!c.on) continue;
    f4 tau[2]; cellAge(c.a, Vr, dt, tau); const v3 vp = in.vel + cross(in.angvel, c.p) - c.vg;
    // Rotation of the belt about the contact normal: steering and yaw rate, plus the part of the wheel's own spin that
    // camber turns towards the normal.
    const float roll = dot(in.axis, c.n) * d.camberFactor, wz = dot(in.angvel, c.n) + omega * roll, vsx = dot(vp, c.fwd) - omega * o.R_e, vsy = dot(vp, c.lat) - Vr * s.psi;
    for (int b = 0; b < 2; ++b) {
      const int k = B.n++; const f4 xm = load4(kXi + 4 * b) * splat(c.a) + splat(0.5f * Vr) * tau[b];
      B.tau[k] = tau[b]; B.cx[k] = splat(c.cp * (0.25f * c.a) / 3); B.lim0[k] = load4(gShape + 4 * b) * splat(c.load * c.cap); B.slide[k] = splat(c.slideRatio);
      B.ux[k] = load4(s.u[r][0] + 4 * b); B.uy[k] = load4(s.u[r][1] + 4 * b); B.vx[k] = splat(vsx); B.vy[k] = splat(vsy) + splat(wz) * xm; B.turn[k] = splat(roll) * xm;
    }
  }
}

// Massless carcass in equilibrium with the tread: Newton on the two belt velocities, from the last solution. A sliding cell
// keeps its force magnitude but turns with the sliding direction, which is stiff across the direction of travel. The balance
// is the lowest point of a convex function, but its slope turns over sharply where the sliding reverses: a step that runs past
// the lowest point along its way is cut back.
static void brushBalance(const TireDef& d, const TireState& s, TireBrush& B, float Fz) {
  const float enough = 0.5f + 2e-4f * Fz; const f4 one = splat(1.0f), iv = splat(1.0f / d.vSlide); float dex = B.dex, dey = B.dey, stepX = 0, stepY = 0, before = 0;
  for (int it = 0; it < 12; ++it) {
    f4 sX = zero4(), sY = zero4(), sK = zero4(), sL = zero4(), sM = zero4(), sW = zero4(); const f4 ex = splat(dex), ey = splat(dey);
    for (int k = 0; k < B.n; ++k) {
      const f4 vx = B.vx[k] + ex, vy = B.vy[k] + ey, px = B.cx[k] * (B.ux[k] - vx * B.tau[k]), py = B.cx[k] * (B.uy[k] - vy * B.tau[k]), vs = sqrt4(vx * vx + vy * vy);
      // Friction falls with sliding speed: mu(v) = mu [r + (1-r) / (1 + v/v0)^2].
      const f4 g = one / (one + vs * iv), lim = B.lim0[k] * (B.slide[k] + (one - B.slide[k]) * g * g), mag = sqrt4(px * px + py * py + splat(1e-9f)), slip = gt(mag, lim);
      const f4 inv = one / (mag * lim + splat(1e-9f)), sc = select4(slip, lim * lim * inv, one), kt = B.cx[k] * B.tau[k], qx = px * sc, qy = py * sc, im = and4(slip, kt * inv), ks = kt * sc;
      B.fx[k] = qx; B.fy[k] = qy; sX += qx; sY += qy; sK += ks - im * qx * qx; sL += ks - im * qy * qy; sM += im * qx * qy; sW += and4(slip, lim * vs);
    }
    transpose4(sX, sY, sK, sL); float f[4]; store4(f, (sX + sK) + (sY + sL)); B.Fx = f[0]; B.Fy = f[1]; B.stX = f[2]; B.stY = f[3]; B.stXY = -hsum(sM); B.slideW = hsum(sW);
    const float rx = B.Fx - B.kcx * s.ex - B.gx * dex, ry = B.Fy - B.kcy * s.ey - B.gy * dey;
    if (const float now = rx * stepX + ry * stepY; now < -0.3f * before) {
      const float keep = before / (before - now); dex -= (1 - keep) * stepX; dey -= (1 - keep) * stepY; stepX *= keep; stepY *= keep; before *= keep; continue;
    }
    const float a = B.gx + B.stX, c = B.gy + B.stY, det = 1 / (a * c - B.stXY * B.stXY);
    stepX = (rx * c - ry * B.stXY) * det; stepY = (ry * a - rx * B.stXY) * det; before = rx * stepX + ry * stepY; dex += stepX; dey += stepY;
    if (absf(rx) + absf(ry) < enough) break;
  }
  B.dex = dex; B.dey = dey;
}

void tirePredict(const TireDef& d, TireState& s, const TireInput& in, float omega, TireWork& o) {
  o.strain = 0;
  if (!o.contact) {
    // Free tread relaxes at once; the carcass springs back.
    for (int r = 0; r < 3; ++r) for (int k = 0; k < 2; ++k) for (int b = 0; b < 8; ++b) s.u[r][k][b] = 0;
    s.ex = s.ey = s.psi = s.dex = s.dey = 0; s.Vr = 0; o.spinTorque = 0; o.dTdw = 0; o.rollRes = 0; return;
  }
  const float Vr = omega * o.R_e;
  for (int r = 0; r < 3; ++r) {
    RibContact& c = o.rib[r];
    if (!c.on) { for (int k = 0; k < 2; ++k) for (int b = 0; b < 8; ++b) s.u[r][k][b] = 0; s.a[r] = 0; continue; }
    const float shift = Vr * in.dt / (0.25f * c.a), as = absf(shift);        // cells moved this step (cell = 2a/8)
    f4 e = zero4(); for (int k = 0; k < 2; ++k) for (int b = 0; b < 8; b += 4) { const f4 u = load4(s.u[r][k] + b); e += u * u; } o.strain += 0.5f * c.cp * (0.25f * c.a) / 3 * hsum(e);
    if (as >= 8) { for (int k = 0; k < 2; ++k) for (int b = 0; b < 8; ++b) s.u[r][k][b] = 0; }
    else if (shift != 0) {                                     // cell 0 leads when rolling forward; fresh tread enters unstrained
      const int is = (int)as; const float f = as - is;
      for (int k = 0; k < 2; ++k) {
        float t[25] = {}; for (int j = 0; j < 8; ++j) t[8 + j] = s.u[r][k][j];
        const float *near = t + 8 + (shift > 0 ? -is : is), *far = near + (shift > 0 ? -1 : 1);
        for (int b = 0; b < 8; b += 4) { const f4 u = load4(near + b); store4(s.u[r][k] + b, u + (load4(far + b) - u) * splat(f)); }
        const int lead = shift > 0 ? is : 7 - is; s.u[r][k][lead] = t[shift > 0 ? 8 : 15] * maxf(1 - 2 * f, 0.0f);      // its tread comes from between the first cell and the edge, half a cell ahead
      }
    }
    s.a[r] = c.a;
  }
  s.Vr = Vr;
  // Trial force at the old wheel speed gives the torque and slope for the driveline.
  TireBrush& B = o.brush; brushBegin(d, s, in, omega, o, B); brushBalance(d, s, B, o.Fz); o.spinTorque = -B.Fx * o.R_e;
  float slip = 0; for (int r = 0, k = 0; r < 3; ++r) if (o.rib[r].on) { float v[4]; store4(v, B.vx[k]); k += 2; slip += v[0] * o.rib[r].load / maxf(o.Fz, 1e-3f); }
  // Tangent slope, raised near zero sliding speed so the wheel cannot overshoot
  // free rolling within one step.
  const float near0 = absf(B.Fx) / maxf(absf(slip), 1e-3f) - in.J / (in.dt * o.R_e * o.R_e);
  o.dTdw = maxf(B.stX * B.gx / (B.stX + B.gx + 1e-3f), minf(near0, B.gx)) * o.R_e * o.R_e;
}

void tireFinish(const TireDef& d, TireState& s, const TireInput& in, float omega, TireWork& o) {
  o.force = o.moment = v3{0, 0, 0}; o.Fx = o.Fy = o.Mz = 0; o.visX = o.visY = 0; o.spinTorque = 0; o.slideW = o.rubW = 0; o.omega = omega;
  if (!o.soft) s.bank = 0;
  if (!o.contact) return;
  const float dt = in.dt, Vr = s.Vr; TireBrush& B = o.brush;
  const f4 dvx = splat((B.omega - omega) * o.R_e), dw = splat(omega - B.omega); for (int k = 0; k < B.n; ++k) { B.vx[k] += dvx; B.vy[k] += dw * B.turn[k]; } B.omega = omega;
  brushBalance(d, s, B, o.Fz);
  s.dex = B.dex; s.dey = B.dey; s.ex = clampf(s.ex + B.dex * dt, -0.05f, 0.05f); s.ey = clampf(s.ey + B.dey * dt, -0.07f, 0.07f);
  // Series stiffness of tread and carcass seen by the hub over one step.
  const float tx = B.stX * B.gx / (B.stX + B.gx + 1e-3f), ty = B.stY * B.gy / (B.stY + B.gy + 1e-3f);
  o.slip[0] = o.slip[1] = 0;                                 // load-weighted over the ribs that touch
  o.lever = 0; v3 F{0, 0, 0}, M{0, 0, 0}; float Mz = 0, vsl = 0, held = 0; f4 lost = zero4(); int k = 0; const f4 cx = splat(B.dex), cy = splat(B.dey + Vr * s.psi);      // slip as the hub sees it
  for (int r = 0; r < 3; ++r) {
    RibContact& c = o.rib[r]; if (!c.on) continue;
    f4 sums = B.fx[k] + B.fx[k + 1], sy = B.fy[k] + B.fy[k + 1], arm = B.fy[k] * load4(kXi) + B.fy[k + 1] * load4(kXi + 4), vy = B.vy[k] + B.vy[k + 1]; transpose4(sums, sy, arm, vy);
    float q[4], vx[4]; store4(q, (sums + arm) + (sy + vy)); store4(vx, B.vx[k]); const float mz = q[2] * c.a; const f4 ik = splat(1.0f / (c.cp * (0.25f * c.a) / 3));
    f4 e = zero4(); for (int b = 0; b < 2; ++b) {
      const f4 fx = B.fx[k + b], fy = B.fy[k + b], ux = fx * ik, uy = fy * ik; store4(s.u[r][0] + 4 * b, ux); store4(s.u[r][1] + 4 * b, uy);
      e += fx * ux + fy * uy; lost -= fx * (B.vx[k + b] + cx) + fy * (B.vy[k + b] + cy);
    }
    held += 0.5f * hsum(e);
    const v3 f = c.n * c.load + c.fwd * q[0] + c.lat * q[1]; F += f; M += cross(c.p + c.lat * s.ey, f) + c.fwd * (c.load * c.side) + c.n * mz; Mz += mz;
    if (o.spread) { const v3 m = cross(c.shift, f); if (c.between) M -= m; else { const float l = dot(m, in.axis); o.lever += l; M -= in.axis * l; } }
    const float share = c.load / maxf(o.Fz, 1e-3f), side = q[3] * 0.125f; o.slip[0] += vx[0] * share; o.slip[1] += side * share; vsl += std::sqrt(sq(vx[0]) + sq(side)); k += 2;
  }
  vsl /= maxi(k / 2, 1); o.rubW = maxf(hsum(lost) - (held - o.strain) / dt, 0.0f);
  // A saturated patch still resists faster sliding through its direction change. Never let one step carry the contact past
  // zero sliding speed.
  const float sat = std::sqrt(B.Fx * B.Fx + B.Fy * B.Fy) / maxf(vsl, 1e-3f) - 0.12f * o.Fz * (1 / kGravity) / dt;
  o.visX = maxf(tx, minf(sat, B.gx)); o.visY = maxf(ty, minf(sat, B.gy));
  // Belt yaw follows the aligning moment as fresh tread enters the patch.
  const float am = maxf(o.rib[1].on ? o.rib[1].a : 0.05f, 0.02f), rate = minf((absf(Vr) + 0.5f * vsl) * dt / (2 * am), 1.0f);
  s.psi += (clampf(Mz / B.kcz, -0.12f, 0.12f) - s.psi) * rate * 0.7f;
  if (o.soft) {                                              // the wall of the rut on the side that the wheel moves to
    s.bank = clampf(s.bank + dot(in.vel + cross(in.angvel, o.p), o.lat) * dt, -kBank, kBank); const float cap = o.bank[s.bank < 0], push = -cap * s.bank * (1 / kBank); F += o.lat * push; M += cross(o.arm, o.lat * push);
    if (absf(s.bank) < kBank) o.visY += cap * (1 / kBank) * dt;
  }
  o.Fx = B.Fx; o.Fy = B.Fy; o.Mz = Mz; o.force = F; o.spinTorque = -B.Fx * o.R_e; o.moment = M - in.axis * o.spinTorque; o.slideW = B.slideW;
}

// Three nodes: tread surface (per rib), carcass, gas. Sliding heats the surface,
// hysteresis heats the carcass, air and road cool the surface.
static void tireHeat(const TireDef& d, TireState& s, const World& w, float speed, float hyst, float dt, const TireWork& o) {
  float cool = 8 + 3.2f * std::sqrt(speed) + 0.35f * speed;
  const float amb = w.ambientC, area = 2 * kPi * d.R0 * d.width / 3, rub = o.rubW;
  for (int r = 0; r < 3; ++r) {
    const RibContact& c = o.rib[r];
    float share = c.on && o.Fz > 1 ? c.load / o.Fz : 0;
    float road = c.on ? 180.0f * 2 * c.a * d.width / 3 * 6 : 0;
    float wetCool = c.on ? w.surfaces[c.surface].wet * 6e5f * minf(speed * 0.1f, 1.0f) * area : 0;
    float q = 0.55f * rub * share + 0.25f * hyst * share
            - (cool * area + wetCool) * (s.Tsurf[r] - amb) - road * (s.Tsurf[r] - (amb + 8)) - 38.0f * (s.Tsurf[r] - s.Tcore);
    s.Tsurf[r] += q * dt / (d.mass * 45.0f);                 // thin outer layer of rubber
    // The blocks of the tread fill about 0.7 of its area. Above 100 C rubber softens and smears; the factor is an estimate that
    // lets a burnout strip a tire in a few minutes.
    s.wear[r] += rub * share * dt * d.wearRate / (0.7f * area) * (1 + sq(maxf(s.Tsurf[r] - 100, 0.0f) * (1 / 18.0f)));
  }
  float Tm = (s.Tsurf[0] + s.Tsurf[1] + s.Tsurf[2]) * (1.0f / 3);
  float qc = 0.75f * hyst + 114.0f * (Tm - s.Tcore) - (2 + 0.3f * speed) * 0.35f * (s.Tcore - amb) - 9.0f * (s.Tcore - s.Tgas);
  s.Tcore += qc * dt / (d.mass * 1100.0f);
  s.Tgas += 9.0f * (s.Tcore - s.Tgas) * dt / 320.0f;
}

void tireCommit(const TireDef& d, TireState& s, const TireInput& in, const World& w, v3 dv, TireWork& o) {
  const float dt = in.dt;
  if (o.contact) {
    for (int r = 0; r < 3; ++r) {
      RibContact& c = o.rib[r]; if (!c.on) continue;
      f4 tau[2]; cellAge(c.a, s.Vr, dt, tau);
      f4 dx = splat(dot(dv, c.fwd)), dy = splat(dot(dv, c.lat));
      for (int b = 0; b < 2; ++b) {
        store4(s.u[r][0] + 4 * b, load4(s.u[r][0] + 4 * b) - dx * tau[b]);
        store4(s.u[r][1] + 4 * b, load4(s.u[r][1] + 4 * b) - dy * tau[b]);
      }
    }
  }
  s.E = 0; if (o.soft) { s.bank = clampf(s.bank + dot(dv, o.lat) * dt, -kBank, kBank); s.E = 0.5f * o.bank[s.bank < 0] * sq(s.bank) * (1 / kBank); }
  if (o.contact) {
    float airK = 0.35f + 0.65f * minf(tirePressure(d, s, w.ambientC) / d.pNom, 1.3f);
    s.E += 0.5f * airK * (d.kcx * s.ex * s.ex + d.kcy * s.ey * s.ey);
    for (int r = 0; r < 3; ++r) if (o.rib[r].on) {
      const RibContact& c = o.rib[r]; f4 u2 = zero4();
      for (int k = 0; k < 2; ++k) for (int b = 0; b < 2; ++b) { f4 u = load4(s.u[r][k] + 4 * b); u2 += u * u; }
      s.E += 0.5f * c.cp * (0.25f * c.a) / 3 * hsum(u2) + c.spring;
    }
  }
  const float speed = len(in.vel); tireHeat(d, s, w, speed, o.rollRes * absf(o.omega), dt, o);
  // ---- air, rim, bead -------------------------------------------------------------
  if (d.solid) { s.flags &= kBare; return; }
  if (s.leak > 0) s.air = maxf(s.air - s.leak * dt * s.air - s.leak * dt * 0.02f, 0.0f);
  if (s.flags & kRimContact) {
    float over = 0; for (auto& c : o.rib) if (c.on) over = maxf(over, c.load);
    s.flags &= ~kRimContact;
    if (over * 3 > 2.2f * 9000 && s.air > 0.3f) {            // pinch: sidewall cut between rim and edge
      s.rimDamage += (over * 3 - 19800) * maxf(speed, 1.0f) * dt * 0.05f;
      if (s.rimDamage > 90 && !(s.flags & kPuncture)) { s.flags |= kPuncture; s.leak = 1.2f; }
    }
  }
  for (int r = 0; r < 3; ++r) if (s.wear[r] > d.tread + 0.002f && !(s.flags & kPuncture)) { s.flags |= kPuncture; s.leak = 3.0f; }
  // A flat tire pushed sideways hard rolls off its bead.
  if (s.air < 0.25f && absf(o.Fy) > 0.55f * o.Fz && o.Fz > 1500 && speed > 4) s.flags |= kDebeaded;
}

// What this step leaves in the ground. Soil under the tread goes down to where soilBalance() put it. Part of dense soil moves aside and
// stands as a wall along the rut; snow is only pressed together. Tread that slides takes a layer of soil with it, so a spinning wheel digs
// itself in and throws a heap behind it, and a locked one pushes a heap ahead. The thickness of that layer is an estimate: a share of the
// depth of the tread that brings a car on road tires down to its floor after some seconds of wheelspin in sand.
int tireMark(const TireDef& d, const TireState& s, const TireInput& in, const World& w, d3 origin, const TireWork& o, SoilMark* out, int room) {
  if (!o.soft) return 0;
  int n = 0; SoilLook look{w.soil}; constexpr float cell = Soil::kCell; const float hw = d.width * 0.5f, dt = in.dt;
  const auto put = [&](int32_t i, int32_t j, float to, float by) { if (n < room) out[n++] = {i, j, to, by}; };
  float limit = 0, wear = 0; for (int r = 0; r < 3; ++r) if (o.rib[r].on) { limit += o.rib[r].load * o.rib[r].cap; wear += s.wear[r] / 3; }
  const float v = limit > 1 ? o.slideW / limit : 0.0f, flow = 0.25f * v * (0.002f + maxf(d.tread - wear, 0.0f) * (0.4f + 0.6f * d.mudGrip));      // soil moved per second and metre of width [m^2/s]
  const float along = absf(o.slip[0]) / (absf(o.slip[0]) + absf(o.slip[1]) + 1e-3f), keep = 1 / (1 + 0.15f * v);      // the faster, the more of it flies off
  for (int r = 0; r < 3; ++r) {
    const SoilRib& b = o.soil[r]; const RibContact& c = o.rib[r]; if (!c.on || !b.on || b.last < b.first) continue;
    const Surface& g = w.surfaces[c.surface]; if (!(g.kphi > 0) || c.body >= 0) continue;
    v3 ux{b.ahead.x, b.ahead.y, 0}; if (const float l = len(ux); l > 0.3f) ux *= 1 / l; else continue;
    const v3 uy{-ux.y, ux.x, 0}; const float side = dot(b.down, uy) * b.R, inner = 0.31f * hw, outer = 0.38f * hw + 0.5f * cell, lo = r == 0 ? -outer : -inner, hi = r == 2 ? outer : inner;
    const d3 mid = origin + (b.q + uy * side); float x[16];                      // the middle of the rib on the ground, and how far along it each ray ends
    for (int i = 0; i < 16; ++i) { const float phi = (i - 7.5f) * b.dphi, sn = fsin(phi), cs = fcos(phi); x[i] = b.R * (sn * dot(b.ahead, ux) + cs * dot(b.down, ux)); }
    const float xa = x[maxi(b.first - 1, 0)], xb = x[mini(b.last + 1, 15)], heave = 0.5f * clampf((g.density - 350) * 1e-3f, 0.0f, 1.0f);
    const float gone = flow * dt / (2 * c.a), xc = dot(c.p, ux) - dot(b.q - in.hub, ux), end = o.slip[0] > 0 ? xb : xa - 2 * cell;      // the heap lies on two cells beyond the patch
    const float aside = r == 1 || o.slip[1] * (r - 1) < 0 ? 0.0f : flow * (1 - along) * keep * dt * d.width / (2 * c.a * 2 * cell);
    float heap = flow * along * keep * dt * (hi - lo); int32_t beyond[24][2]; int nb = 0;                                                    // [m^3]
    const float drags = o.slip[0] * dot(in.vel, o.fwd) > 0 ? along * absf(o.slip[0]) / (absf(o.slip[0]) + absf(s.Vr) + 1e-3f) : 0.0f;                // how much of the soil in its way a braked wheel pushes on instead of rolling over it
    const auto over = [&](int sg, float px, float h) {                           // on the wall beside the rut, at px along it
      for (int k = 0; k < 2; ++k) { const v3 q = ux * px + uy * (sg * (outer + (k + 0.4f) * cell)); put((int32_t)std::floor((mid.x + q.x) * Soil::kSide), (int32_t)std::floor((mid.y + q.y) * Soil::kSide), -9, -h * (k ? 0.4f : 0.6f)); }
    };
    const float x0 = minf(xa, end), x1 = maxf(xb, end + 2 * cell), ex = absf(ux.x) * (x1 - x0) * 0.5f + absf(uy.x) * (hi - lo) * 0.5f, ey = absf(ux.y) * (x1 - x0) * 0.5f + absf(uy.y) * (hi - lo) * 0.5f;
    const v3 m = ux * (0.5f * (x0 + x1)) + uy * (0.5f * (lo + hi)); const double cx = mid.x + m.x, cy = mid.y + m.y;
    for (int32_t j = (int32_t)std::floor((cy - ey) * Soil::kSide), j1 = (int32_t)std::floor((cy + ey) * Soil::kSide); j <= j1; ++j)
      for (int32_t i = (int32_t)std::floor((cx - ex) * Soil::kSide), i1 = (int32_t)std::floor((cx + ex) * Soil::kSide); i <= i1; ++i) {
        const float dx = (float)((i + 0.5) * cell - mid.x), dy = (float)((j + 0.5) * cell - mid.y), px = dx * ux.x + dy * ux.y, py = dx * uy.x + dy * uy.y; if (py < lo || py >= hi) continue;
        if (px >= end && px < end + 2 * cell) { if (nb < 24) { beyond[nb][0] = i; beyond[nb++][1] = j; } continue; }
        if (px < xa || px >= xb) continue;
        int k = maxi(b.first - 1, 0); while (k < 14 && px >= x[k + 1]) ++k; const bool gives = b.gives >> k & 3;                                 // only where a ray next to it found that the soil gives way
        const float to = b.to[k] + (b.to[k + 1] - b.to[k]) * (px - x[k]) / (x[k + 1] - x[k]) + (px - x[k]) * (x[k + 1] - px) / (2 * b.R), now = look.at(i, j).w, down = gives ? maxf(to - now, 0.0f) : 0.0f, dig = (b.touch >> k & 3) && absf(px - xc) < c.a && !(g.depth > 0 && now >= g.depth) ? gone : 0.0f;
        if (down > 2e-5f || dig > 1e-7f) put(i, j, gives ? to : -9.0f, dig);
        if (down > 2e-5f) {
          const float loose = now < 0 ? (minf(to, 0.0f) - now) * drags : 0.0f, ahead = loose + (down - loose) * heave * drags, h = (down - loose) * heave * (1 - drags); heap += ahead * cell * cell;
          if (r != 1) over(r - 1, px, h); else { over(-1, px, 0.5f * h); over(1, px, 0.5f * h); }
        }
        if (dig > 0 && aside > 1e-7f) over(r - 1, px, aside);
      }
    if (const float h = heap / (cell * cell * (float)maxi(nb, 1)); h > 1e-7f) for (int k = 0; k < nb; ++k) put(beyond[k][0], beyond[k][1], -9, -h);
  }
  return n;
}

// A wheel that stands still: it only cools, on a patch of the usual length.
void tireRest(const TireDef& d, TireState& s, const World& w, float dt, bool onGround) {
  TireWork o{}; for (RibContact& c : o.rib) { c.on = onGround; c.a = 0.06f; c.load = 1; } o.Fz = 3; tireHeat(d, s, w, 0, 0, dt, o);
}

}  // namespace sh
