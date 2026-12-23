#include "tire.h"

namespace sh {

// Pressure along the patch ~ 1 - xi^4: flat in the middle, falling at both ends,
// as measured on radial tires. Weights at cell centres xi = +-1/8, 3/8, 5/8, 7/8.
static const float kXi[8] = {0.875f, 0.625f, 0.375f, 0.125f, -0.125f, -0.375f, -0.625f, -0.875f};
static const float gShape[8] = {0.0638372f, 0.1307246f, 0.1512126f, 0.1542256f, 0.1542256f, 0.1512126f, 0.1307246f, 0.0638372f};

void tireInit(const TireDef& d, TireState& s, float ambient) {
  s = TireState{};
  for (int r = 0; r < 3; ++r) s.Tsurf[r] = ambient + 25;   // rolled out of a garage, not stone cold
  s.Tcore = ambient + 25; s.Tgas = ambient + 15;
  s.air = 1;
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

// Casts four rays from o along d[] against every triangle; returns nearest t and triangle.
static void rays4(const f4v3& o, const f4v3& d, const TriSoup& s, const int* list, int n, float tmax, float* tOut, int* triOut) {
  f4 best = splat(tmax), id = splat(-1);
  const f4 eps = splat(-1e-4f), one = splat(1.0001f);
  for (int k = 0; k < n; ++k) {
    const Tri& t = s.t[list[k]];
    f4v3 e1{splat(t.e1.x), splat(t.e1.y), splat(t.e1.z)}, e2{splat(t.e2.x), splat(t.e2.y), splat(t.e2.z)};
    f4v3 nn = cross(e1, e2);
    f4 det = -dot(d, nn);                       // > 0 when the ray meets the front face
    f4v3 ao{o.x - splat(t.a.x), o.y - splat(t.a.y), o.z - splat(t.a.z)};
    f4 front = gt(det, splat(1e-12f));
    f4 inv = splat(1.0f) / select4(front, det, splat(1.0f));
    f4v3 dao = cross(ao, d);
    f4 u = dot(e2, dao) * inv, v = -(dot(e1, dao) * inv), tt = dot(ao, nn) * inv;
    f4 ok = and4(and4(front, ge(tt, zero4())), and4(lt(tt, best), and4(and4(ge(u, eps), ge(v, eps)), le(u + v, one))));
    best = select4(ok, tt, best);
    id = select4(ok, splat((float)list[k]), id);
  }
  store4(tOut, best);
  float f[4]; store4(f, id);
  for (int i = 0; i < 4; ++i) triOut[i] = (int)f[i];
}

void tireContact(const TireDef& d, TireState& s, const TireInput& in, const World& w, const TriSoup& soup, d3 origin, TireWork& o) {
  for (auto& r : o.rib) r = RibContact{};
  o.contact = false; o.Fz = 0; o.R_l = o.R_e = d.R0;
  if (s.flags & kTireGone) return;

  // Triangles near this wheel.
  int list[TriSoup::kMax], nl = 0;
  float reach = d.R0 + 0.02f;
  for (int i = 0; i < soup.n; ++i) {
    const Tri& t = soup.t[i];
    float dist = dot(t.n, in.hub - t.a);
    if (dist > reach || dist < -0.05f) continue;
    v3 lo = vmin(t.a, vmin(t.a + t.e1, t.a + t.e2)), hi = vmax(t.a, vmax(t.a + t.e1, t.a + t.e2));
    if (lo.x > in.hub.x + reach || hi.x < in.hub.x - reach || lo.y > in.hub.y + reach || hi.y < in.hub.y - reach ||
        lo.z > in.hub.z + reach || hi.z < in.hub.z - reach) continue;
    list[nl++] = i;
  }
  if (!nl) return;
  bool flat = true;
  const Tri& t0 = soup.t[list[0]];
  for (int i = 1; i < nl && flat; ++i) {
    const Tri& t = soup.t[list[i]];
    if (t.surface != t0.surface || t.body != t0.body || dot(t.n, t0.n) < 0.9999995f || absf(dot(t.a - t0.a, t0.n)) > 2e-4f) flat = false;
  }

  v3 a = in.axis;
  v3 dn = norm(in.down - a * dot(in.down, a), {0, 0, -1});   // wheel-plane down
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
  float spread = hw * 0.62f;
  float centre = clampf(lean, -(hw - spread * 0.35f), hw - spread * 0.35f);
  float yr[3], Rr[3];
  for (int r = 0; r < 3; ++r) {
    yr[r] = clampf(centre + (r - 1) * spread, -hw * 0.94f, hw * 0.94f);
    Rr[r] = (d.R0 - d.crown) + std::sqrt(maxf(sq(d.crown) - sq(yr[r]), 0));
    Rr[r] -= s.wear[r];
  }

  if (flat) {  // make sure the single plane really covers the footprint
    float t[4]; int id[4]; float c = 0.94f, q = 0.341f;
    v3 d0 = (dn * c + fw * q) * d.R0, d1 = (dn * c - fw * q) * d.R0;
    v3 oL = in.hub + a * yr[2], oR = in.hub + a * yr[0];
    f4v3 O{set4(oL.x, oL.x, oR.x, oR.x), set4(oL.y, oL.y, oR.y, oR.y), set4(oL.z, oL.z, oR.z, oR.z)};
    f4v3 D{set4(d0.x, d1.x, d0.x, d1.x), set4(d0.y, d1.y, d0.y, d1.y), set4(d0.z, d1.z, d0.z, d1.z)};
    rays4(O, D, soup, list, nl, 2.0f, t, id);
    for (int i = 0; i < 4; ++i) if (id[i] < 0) flat = false;
  }

  for (int r = 0; r < 3; ++r) {
    RibContact& c = o.rib[r];
    v3 q = in.hub + a * yr[r];
    v3 n, radial; float delta; int tri = list[0];
    if (flat) {
      n = t0.n;
      v3 np = n - a * dot(a, n); float l = len(np);
      if (l < 0.2f) continue;                                // lying on its side: handled as body contact
      radial = np * (-1.0f / l);
      delta = Rr[r] - dot(n, q - t0.a) / l;
      if (delta <= 0) continue;
    } else {
      // Fan of 16 radial probes over +-75 degrees. Weights of squared penetration
      // keep the result smooth as probes enter and leave contact.
      static const float dphi = 0.17453293f;                // 10 degrees apart
      float S = 0, C = 0, Z = 0; v3 ns{0, 0, 0}; float bestPen = 0;
      f4v3 O{splat(q.x), splat(q.y), splat(q.z)};
      static const float phiC[4][4] = {
        {0.2588190f, 0.4226183f, 0.5735764f, 0.7071068f}, {0.8191520f, 0.9063078f, 0.9659258f, 0.9961947f},
        {0.9961947f, 0.9659258f, 0.9063078f, 0.8191520f}, {0.7071068f, 0.5735764f, 0.4226183f, 0.2588190f}};
      for (int b = 0; b < 4; ++b) {
        float cs[4], sn[4];
        for (int k = 0; k < 4; ++k) {
          int i = b * 4 + k; cs[k] = phiC[b][k];
          float m = std::sqrt(1 - cs[k] * cs[k]); sn[k] = i < 8 ? -m : m;
        }
        f4 cc = load4(cs), ss = load4(sn), RR = splat(Rr[r]);
        f4v3 D{(splat(dn.x) * cc + splat(fw.x) * ss) * RR, (splat(dn.y) * cc + splat(fw.y) * ss) * RR, (splat(dn.z) * cc + splat(fw.z) * ss) * RR};
        float t[4]; int id[4];
        rays4(O, D, soup, list, nl, 1.0f, t, id);
        for (int k = 0; k < 4; ++k) if (id[k] >= 0) {
          float pen = (1 - t[k]) * Rr[r], ww = pen * pen;
          S += ww; C += ww * cs[k]; Z += ww * sn[k]; ns += soup.t[id[k]].n * ww;
          if (pen > bestPen) { bestPen = pen; tri = id[k]; }
        }
      }
      if (S <= 0) continue;
      radial = norm(dn * C + fw * Z, dn);
      // Equivalent flat-ground deflection: the probe sum on a plane is
      // (16/15) sqrt(2) delta^2.5 / sqrt(R) (small-angle integral).
      float I = S * dphi;
      delta = fpow(I * std::sqrt(Rr[r]) * 0.662913f, 0.4f);
      delta = minf(delta, bestPen * 1.05f);
      v3 nt = norm(ns, dn * -1.0f);
      n = norm(radial * -1.0f + a * dot(nt, a));             // lateral tilt from the surface, pitch from the probes
    }
    const Tri& T = soup.t[tri];
    const Surface& sf = w.surfaces[T.surface];
    c.surface = T.surface; c.body = T.body;
    if (sf.rough > 0) {
      d3 g = origin + (q + radial * Rr[r]); float il = 1.0f / sf.roughLen;
      delta += sf.rough * (0.7f * noise2((float)g.x * il, (float)g.y * il) + 0.3f * noise2((float)g.x * il * 3.1f, (float)g.y * il * 3.1f));
      if (delta <= 0) continue;
    }
    c.on = true; c.delta = delta; c.n = n;
    c.p = a * yr[r] + radial * (Rr[r] - delta);
    c.fwd = norm(cross(a, n), fw); c.lat = cross(n, c.fwd);
    float k1 = d.k1 * pr / 3, k2 = d.k2 * pr / 3;
    float F = delta * (k1 + k2 * delta); c.kz = k1 + 2 * k2 * delta;
    if (delta > deltaRim) {                                  // tire crushed against the rim
      const float kr = 1.0e6f; F += kr * (delta - deltaRim); c.kz += kr;
      s.flags |= kRimContact;
    }
    c.spring = delta * delta * (0.5f * k1 + k2 * delta * (1.0f / 3)) + (delta > deltaRim ? 0.5e6f * sq(delta - deltaRim) : 0.0f);
    c.vg = v3{0, 0, 0};
    if (T.body >= 0) { const Body& B = w.bodies[T.body]; v3 rb = in.hub + c.p - tof(B.pos - origin); c.vg = B.vel + cross(B.ang, rb); }
    v3 vp = in.vel + cross(in.angvel, c.p) - c.vg;
    float vn = dot(vp, n);
    c.load = maxf(F - d.cz / 3 * vn, 0.0f);
    c.a = d.patch * std::sqrt(2 * d.R0 * delta);
    float pc = c.load / maxf(2 * c.a * d.width * 0.333f, 1e-5f);
    float dT = (s.Tsurf[r] - d.Topt) / d.Trange;
    float fT = clampf(1.0f - 0.35f * dT * dT, 0.62f, 1.0f);
    float mu = d.mu * fpow(maxf(pc, 2e4f) / d.pcRef, -d.loadSens) * fT;
    if (!(sf.kphi > 0) && d.mudGrip > 0 && T.surface != kAsphalt && T.surface != kConcrete) mu *= 1 + 0.25f * d.mudGrip;
    mu *= sf.mu;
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
    if (c.slideRatio > 0.98f) c.slideRatio = 0.98f;
    o.contact = true;
  }
  if (!o.contact) return;
  float sum = 0, dl = 0; v3 n{0, 0, 0}, pp{0, 0, 0};
  o.visN = 0; o.rollRes = 0;
  for (auto& c : o.rib) if (c.on) {
    sum += c.load; float ww = c.load + 1e-3f; n += c.n * ww; pp += c.p * ww; dl += c.delta * ww;
    o.visN += d.cz / 3 + c.kz * in.dt * 0.5f;
    const Surface& sf = w.surfaces[c.surface];
    // Rolling resistance grows as pressure drops and falls as the carcass warms.
    float crr = d.crr * minf(fpow(maxf(p, 2e4f) / d.pNom, -0.45f), 4.0f) * clampf(1.25f - 0.0045f * s.Tcore, 0.75f, 1.35f) + sf.rolling;
    if (c.delta > deltaRim) crr += 0.05f;
    o.rollRes += crr * c.load * d.R0;
  }
  float tot = sum + 3e-3f;
  o.Fz = sum; o.n = norm(n); o.p = pp / tot; dl /= tot;
  o.R_l = d.R0 - dl; o.R_e = d.R0 - dl * 0.333f;
  o.fwd = norm(cross(a, o.n), fw); o.lat = cross(o.n, o.fwd);
}

// Time each cell's tread has been under load during this step, and the motion of
// the tread through the patch (method of characteristics).
static SH_INLINE void cellAge(float a, float Vr, float dt, f4 tau[2]) {
  if (absf(Vr) < 1e-4f) { tau[0] = tau[1] = splat(dt); return; }
  f4 s = splat(Vr > 0 ? 1.0f : -1.0f), iv = splat(1.0f / absf(Vr));
  for (int b = 0; b < 2; ++b) tau[b] = min4(splat(dt), (splat(a) - load4(kXi + 4 * b) * s * splat(a)) * iv);
}

void tirePredict(const TireDef& d, TireState& s, const TireInput& in, float omega, TireWork& o) {
  if (!o.contact) {
    // Free tread relaxes at once; the carcass springs back.
    for (int r = 0; r < 3; ++r) for (int k = 0; k < 2; ++k) for (int b = 0; b < 8; ++b) s.u[r][k][b] = 0;
    s.ex = s.ey = s.psi = 0; s.Vr = 0; o.spinTorque = 0; o.dTdw = 0; o.rollRes = 0; return;
  }
  float Vr = omega * o.R_e;
  for (int r = 0; r < 3; ++r) {
    RibContact& c = o.rib[r];
    if (!c.on) { for (int k = 0; k < 2; ++k) for (int b = 0; b < 8; ++b) s.u[r][k][b] = 0; s.a[r] = 0; continue; }
    float shift = Vr * in.dt / (0.25f * c.a);                // cells moved this step (cell = 2a/8)
    if (absf(shift) >= 8) { for (int k = 0; k < 2; ++k) for (int b = 0; b < 8; ++b) s.u[r][k][b] = 0; }
    else if (shift != 0) {
      float as = absf(shift); int is = (int)as; float f = as - is;
      for (int k = 0; k < 2; ++k) {
        float t[8];
        for (int j = 0; j < 8; ++j) {                        // cell 0 leads when rolling forward
          int j0 = shift > 0 ? j - is : j + is, j1 = shift > 0 ? j0 - 1 : j0 + 1;
          float u0 = (j0 >= 0 && j0 < 8) ? s.u[r][k][j0] : 0, u1 = (j1 >= 0 && j1 < 8) ? s.u[r][k][j1] : 0;
          t[j] = u0 + (u1 - u0) * f;
        }
        for (int j = 0; j < 8; ++j) s.u[r][k][j] = t[j];
      }
    }
    s.a[r] = c.a;
  }
  s.Vr = Vr;
  // Trial force at the old wheel speed gives the torque and slope for the driveline.
  TireState tmp = s; TireWork w2 = o;
  tireFinish(d, tmp, in, omega, w2);
  o.spinTorque = w2.spinTorque;
  // Tangent slope, raised near zero sliding speed so the wheel cannot overshoot
  // free rolling within one step.
  float near0 = absf(w2.Fx) / maxf(absf(w2.slip[0]), 1e-3f) - in.J / (in.dt * o.R_e * o.R_e);
  o.dTdw = maxf(w2.tanX, minf(near0, w2.capX)) * o.R_e * o.R_e;
}

void tireFinish(const TireDef& d, TireState& s, const TireInput& in, float omega, TireWork& o) {
  o.force = o.moment = v3{0, 0, 0}; o.Fx = o.Fy = o.Mz = 0; o.visX = o.visY = 0; o.spinTorque = 0; o.slideW = 0; o.omega = omega;
  if (!o.contact) return;
  const float dt = in.dt, Vr = s.Vr;
  const f4 X0 = load4(kXi), X1 = load4(kXi + 4);
  float airK = 0.35f + 0.65f * minf(tirePressure(d, s, 20) / d.pNom, 1.3f);   // carcass is held up by air
  float kcx = d.kcx * airK, kcy = d.kcy * airK, kcz = d.kcz * airK;

  struct Rib { f4 tau[2], cx, lim0[2], ux[2], uy[2], vy[2]; float vsx, slide; };
  Rib R[3];
  v3 wTot = in.angvel;
  for (int r = 0; r < 3; ++r) {
    RibContact& c = o.rib[r]; if (!c.on) continue;
    Rib& q = R[r];
    cellAge(c.a, Vr, dt, q.tau);
    float k = d.cp * (0.25f * c.a) / 3; q.cx = splat(k);
    v3 vp = in.vel + cross(in.angvel, c.p) - c.vg;
    q.vsx = dot(vp, c.fwd) - omega * o.R_e;
    // Rotation of the belt about the contact normal: steering/yaw rate plus the
    // part of the wheel's own spin that camber turns towards the normal.
    float wz = dot(wTot, c.n) + omega * dot(in.axis, c.n) * d.camberFactor;
    float vsy = dot(vp, c.lat) - Vr * s.psi;
    f4 xm0 = X0 * splat(c.a) + splat(0.5f * Vr) * q.tau[0], xm1 = X1 * splat(c.a) + splat(0.5f * Vr) * q.tau[1];
    q.vy[0] = splat(vsy) + splat(wz) * xm0; q.vy[1] = splat(vsy) + splat(wz) * xm1;
    for (int b = 0; b < 2; ++b) {
      q.ux[b] = load4(s.u[r][0] + 4 * b); q.uy[b] = load4(s.u[r][1] + 4 * b);
      q.lim0[b] = load4(gShape + 4 * b) * splat(c.load * c.cap);
    }
    q.slide = c.slideRatio;
  }

  // Massless carcass in equilibrium with the tread: Newton on the two belt
  // velocities. A sliding cell keeps its force magnitude but turns with the sliding
  // direction, which is stiff across the direction of travel. The balance is the lowest point of a convex function, but its
  // slope turns over sharply where the sliding reverses: a step that runs past the lowest point along its way is cut back.
  float dex = 0, dey = 0, Fx = 0, Fy = 0, stX = 0, stY = 0, stXY = 0;
  float gx = dt * kcx + d.ccx, gy = dt * kcy + d.ccy;
  f4 fx[3][2], fy[3][2];
  float slideW = 0, stepX = 0, stepY = 0, before = 0;
  for (int it = 0; it < 12; ++it) {
    Fx = Fy = 0; stX = stY = stXY = 0; slideW = 0;
    for (int r = 0; r < 3; ++r) {
      if (!o.rib[r].on) continue;
      Rib& q = R[r]; f4 sumX = zero4(), sumY = zero4(), sumK = zero4(), sumL = zero4(), sumM = zero4(), sumW = zero4();
      f4 vx = splat(q.vsx + dex);
      for (int b = 0; b < 2; ++b) {
        f4 vy = q.vy[b] + splat(dey);
        f4 px = q.cx * (q.ux[b] - vx * q.tau[b]), py = q.cx * (q.uy[b] - vy * q.tau[b]);
        f4 vs2 = vx * vx + vy * vy, vs = sqrt4(vs2);
        // Friction falls with sliding speed: mu(v) = mu [r + (1-r) / (1 + v/v0)^2].
        f4 g = splat(1.0f) / (splat(1.0f) + vs * splat(1.0f / d.vSlide));
        f4 lim = q.lim0[b] * (splat(q.slide) + splat(1 - q.slide) * g * g);
        f4 mag = sqrt4(px * px + py * py + splat(1e-9f));
        f4 slip = gt(mag, lim);
        f4 sc = select4(slip, lim / mag, splat(1.0f));
        px = px * sc; py = py * sc;
        fx[r][b] = px; fy[r][b] = py;
        sumX += px; sumY += py;
        f4 kt = q.cx * q.tau[b] * sc, im = and4(slip, kt / (lim * lim + splat(1e-6f)));
        sumK += kt - im * px * px; sumL += kt - im * py * py; sumM += im * px * py;
        sumW += and4(slip, lim * vs);
      }
      Fx += hsum(sumX); Fy += hsum(sumY); stX += hsum(sumK); stY += hsum(sumL); stXY -= hsum(sumM); slideW += hsum(sumW);
    }
    float rx = Fx - kcx * s.ex - gx * dex, ry = Fy - kcy * s.ey - gy * dey;
    if (const float now = rx * stepX + ry * stepY; now < -0.3f * before) {
      const float keep = before / (before - now); dex -= (1 - keep) * stepX; dey -= (1 - keep) * stepY; stepX *= keep; stepY *= keep; before *= keep; continue;
    }
    float a = gx + stX, c = gy + stY, det = 1 / (a * c - stXY * stXY);
    stepX = (rx * c - ry * stXY) * det; stepY = (ry * a - rx * stXY) * det; before = rx * stepX + ry * stepY;
    dex += stepX; dey += stepY;
    if (absf(rx) + absf(ry) < 1.0f) break;
  }
  s.ex += dex * dt; s.ey += dey * dt;
  float exMax = 0.05f, eyMax = 0.07f;
  s.ex = clampf(s.ex, -exMax, exMax); s.ey = clampf(s.ey, -eyMax, eyMax);
  // Series stiffness of tread and carcass seen by the hub over one step.
  float tx = stX * gx / (stX + gx + 1e-3f), ty = stY * gy / (stY + gy + 1e-3f);
  // A saturated patch still resists faster sliding through its direction change.
  float vsl = 0; int on = 0;
  for (int r = 0; r < 3; ++r) if (o.rib[r].on) { vsl += std::sqrt(sq(R[r].vsx) + sq(hsum(R[r].vy[1]) * 0.25f)); ++on; }
  vsl = vsl / maxi(on, 1);
  // Never let one step carry the contact past zero sliding speed.
  float sat = std::sqrt(Fx * Fx + Fy * Fy) / maxf(vsl, 1e-3f) - 0.12f * o.Fz * (1 / kGravity) / dt;
  o.tanX = tx; o.capX = gx;
  o.visX = maxf(tx, minf(sat, gx)); o.visY = maxf(ty, minf(sat, gy));
  o.slip[0] = o.slip[1] = 0;                                 // load-weighted over the ribs that touch

  v3 F{0, 0, 0}, M{0, 0, 0}; float Mz = 0, spin = 0;
  for (int r = 0; r < 3; ++r) {
    RibContact& c = o.rib[r]; if (!c.on) continue;
    float X = hsum(fx[r][0]) + hsum(fx[r][1]), Y = hsum(fy[r][0]) + hsum(fy[r][1]);
    float mz = (hsum(fy[r][0] * X0) + hsum(fy[r][1] * X1)) * c.a;
    float ik = 1.0f / (d.cp * (0.25f * c.a) / 3);
    for (int b = 0; b < 2; ++b) { store4(s.u[r][0] + 4 * b, fx[r][b] * splat(ik)); store4(s.u[r][1] + 4 * b, fy[r][b] * splat(ik)); }
    v3 f = c.n * c.load + c.fwd * X + c.lat * Y;
    v3 rr = c.p + c.lat * s.ey + c.fwd * s.ex * 0.0f;
    F += f; M += cross(rr, f) + c.n * mz; Mz += mz; spin -= X * o.R_e;
    float share = c.load / maxf(o.Fz, 1e-3f);
    o.slip[0] += R[r].vsx * share; o.slip[1] += hsum(R[r].vy[0] + R[r].vy[1]) * 0.125f * share;
  }
  // Belt yaw follows the aligning moment as fresh tread enters the patch.
  float am = maxf(o.rib[1].on ? o.rib[1].a : 0.05f, 0.02f);
  float rate = minf((absf(Vr) + 0.5f * vsl) * dt / (2 * am), 1.0f);
  s.psi += (clampf(Mz / kcz, -0.12f, 0.12f) - s.psi) * rate * 0.7f;
  o.Fx = Fx; o.Fy = Fy; o.Mz = Mz; o.force = F; o.spinTorque = spin;
  o.moment = M - in.axis * spin;
  o.slideW = slideW;
}

// Three nodes: tread surface (per rib), carcass, gas. Sliding heats the surface,
// hysteresis heats the carcass, air and road cool the surface.
static void tireHeat(const TireDef& d, TireState& s, const World& w, float speed, float hyst, float dt, const TireWork& o) {
  float cool = 8 + 3.2f * std::sqrt(speed) + 0.35f * speed;
  float amb = w.ambientC, area = 2 * kPi * d.R0 * d.width / 3;
  for (int r = 0; r < 3; ++r) {
    const RibContact& c = o.rib[r];
    float share = c.on && o.Fz > 1 ? c.load / o.Fz : 0;
    float road = c.on ? 180.0f * 2 * c.a * d.width / 3 * 6 : 0;
    float wetCool = c.on ? w.surfaces[c.surface].wet * 6e5f * minf(speed * 0.1f, 1.0f) * area : 0;
    float q = 0.55f * o.slideW * share + 0.25f * hyst * share
            - (cool * area + wetCool) * (s.Tsurf[r] - amb) - road * (s.Tsurf[r] - (amb + 8)) - 38.0f * (s.Tsurf[r] - s.Tcore);
    s.Tsurf[r] += q * dt / (d.mass * 45.0f);                 // thin outer layer of rubber
    s.wear[r] += o.slideW * share * dt * d.wearRate * (1 + maxf(s.Tsurf[r] - 120, 0.0f) * 0.02f);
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
  s.slidePower = o.slideW;
  s.E = 0;
  if (o.contact) {
    float airK = 0.35f + 0.65f * minf(tirePressure(d, s, w.ambientC) / d.pNom, 1.3f);
    s.E = 0.5f * airK * (d.kcx * s.ex * s.ex + d.kcy * s.ey * s.ey);
    for (int r = 0; r < 3; ++r) if (o.rib[r].on) {
      const RibContact& c = o.rib[r]; f4 u2 = zero4();
      for (int k = 0; k < 2; ++k) for (int b = 0; b < 2; ++b) { f4 u = load4(s.u[r][k] + 4 * b); u2 += u * u; }
      s.E += 0.5f * d.cp * (0.25f * c.a) / 3 * hsum(u2) + c.spring;
    }
  }
  s.slipSpeed = std::sqrt(sq(o.slip[0]) + sq(o.slip[1]));
  const float speed = len(in.vel); tireHeat(d, s, w, speed, o.rollRes * absf(o.omega), dt, o);
  // ---- air, rim, bead -------------------------------------------------------------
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

// A wheel that stands still: it only cools, on a patch of the usual length.
void tireRest(const TireDef& d, TireState& s, const World& w, float dt, bool onGround) {
  TireWork o{}; for (RibContact& c : o.rib) { c.on = onGround; c.a = 0.06f; c.load = 1; } o.Fz = 3; tireHeat(d, s, w, 0, 0, dt, o);
}

}  // namespace sh
