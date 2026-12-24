// Turns a vehicle spec into a physical model: hardpoints, bushings, springs,
// dampers, tires, driveline, brakes. All dimensions in metres; the origin is on
// the ground under the front axle.
#include "reader.h"
#include "tracks.h"
#include <cstdio>
#include <cstdlib>

namespace sh {

static float rpm(float r) { return r * (2 * kPi / 60); }

bool tireFromSize(const char* z, const char* comp, float kPa, TireDef& t) {
  // "225/45R17", "11R22.5" (aspect 90), "120/70-17"
  char* e; float w = (float)std::strtol(z, &e, 10), ar = 90; if (e == z) return false;
  if (*e == '/') { ar = (float)std::strtol(e + 1, &e, 10); }
  else if (*e == 'R' && w < 30) w = std::floor(w * 25.4f + 0.5f);
  else return false;
  if (*e != 'R' && *e != '-') return false;
  float rim = 0, frac = 0; const char* q = e + 1; if (*q < '0' || *q > '9') return false;
  while (*q >= '0' && *q <= '9') rim = rim * 10 + (float)(*q++ - '0');
  if (*q == '.') { ++q; float s = 0.1f; while (*q >= '0' && *q <= '9') { frac += s * (float)(*q++ - '0'); s *= 0.1f; } }
  if (*q) return false;
  rim += frac;
  if (w < 60 || w > 700 || ar < 20 || ar > 110 || rim < 4 || rim > 30) return false;
  t = TireDef{};
  float side = w * ar * 1e-5f;
  t.width = w * 1e-3f; t.rimR = rim * 0.0127f; t.R0 = t.rimR + side;
  t.pNom = kPa * 1000;
  // Vertical stiffness: Rhyne, "Development of a vertical stiffness relationship
  // for belted radial tires", Tire Sci. Technol. 33(3), 2005 (kg/mm, kPa, mm).
  float K = 0.00028f * kPa * std::sqrt(maxf((-0.004f * ar + 1.03f) * w * (w * ar / 50 + rim * 25.4f), 1.0f)) + 3.45f;
  float kz = K * 9806.65f;
  t.k1 = 0.82f * kz; t.k2 = 0.18f * kz / 0.05f * (0.1f / side);
  t.cz = 0.0018f * kz;
  t.pcRef = 1.09f * t.pNom;                      // footprint pressure sits slightly above inflation pressure
  float ws = w / 225, ss = 0.10125f / side;
  t.cp = 11.5e6f * ws; t.kcy = 165e3f * fpow(ss, 0.6f) * fpow(ws, 0.5f) * kPa / 230; t.kcx = 2.9f * t.kcy;
  t.kcz = 9200 * ws * ws * fpow(ss, 0.3f); t.ccy = 0.004f * t.kcy; t.ccx = 0.005f * t.kcx;   // rubber loss factor ~0.12 at a few Hz
  t.mass = 0.21f * t.R0 * 2 * w * (0.42f + side * 2.4f) * 0.42f;
  t.crown = t.width * 4;
  auto is = [&](const char* s) { return !std::strcmp(comp, s); };
  if (is("eco")) { t.mu = 1.02f; t.crr = 0.0075f; }
  else if (is("sport")) { t.mu = 1.21f; t.cp *= 1.18f; t.crr = 0.012f; t.wearRate *= 1.8f; }
  else if (is("semi-slick")) { t.mu = 1.44f; t.cp *= 1.35f; t.crr = 0.013f; t.Topt = 85; t.wearRate *= 4; t.tread = 0.005f; }
  else if (is("slick")) { t.mu = 1.68f; t.cp *= 1.5f; t.crr = 0.014f; t.Topt = 95; t.Trange = 90; t.wearRate *= 7; t.tread = 0.004f; }
  else if (is("off-road")) { t.mu = 0.95f; t.cp *= 0.62f; t.crr = 0.016f; t.mudGrip = 1; t.tread = 0.013f; t.slide = 0.78f; }
  else if (is("all-terrain")) { t.mu = 1.01f; t.cp *= 0.80f; t.crr = 0.0125f; t.mudGrip = 0.6f; t.tread = 0.011f; }
  else if (is("winter")) { t.mu = 0.98f; t.cp *= 0.72f; t.crr = 0.0125f; t.mudGrip = 0.6f; t.Topt = 40; }
  else if (is("truck")) { t.mu = 0.86f; t.cp = 14e6f * w / 295; t.crr = 0.0065f; t.tread = 0.016f; t.loadSens = 0.10f; t.kcy = 260e3f * w / 295; t.kcx = 2.5f * t.kcy; t.kcz = 26000; t.slide = 0.70f; t.wearRate *= 0.5f; }
  else if (is("motorcycle")) { t.mu = 1.36f; t.crown = t.width * 0.52f; t.cp *= 1.5f; t.kcy = 125e3f; t.kcx = 300e3f; t.kcz = 2500; t.crr = 0.014f; t.camberFactor = 0.85f; t.patch = 0.55f; t.pcRef = 2.0e5f; }
  else if (is("kart")) { t.mu = 1.50f; t.cp = 9e6f * w / 200; t.kcy = 60e3f; t.kcx = 140e3f; t.kcz = 1500; t.crr = 0.018f; t.k1 = 110e3f; t.k2 = 3e5f; t.pcRef = 0.9e5f; t.tread = 0.004f; t.Topt = 70; }
  else t.mu = 1.12f;                             // touring
  return true;
}

namespace {

struct Builder {
  const Spec& s; Model& m; ErrorList& e;
  float sprung = 0, unsprung = 0;
  int axleNow = 0, sideNow = 0; PartName part(const char* n) const { return {n, (int16_t)axleNow, (int16_t)sideNow}; }
  float axleLoad[8] = {}, gross[8] = {}, wheelMass[8] = {};             // [N] standing alone, and with the load it is built to tow

  static Attach ch(v3 p) { return {-1, p}; }
  Attach at(int c, v3 p) { return {c, p - m.carriers[c].x}; }

  void link(const char* name, v3 in, int c, v3 out, float k, float yield, int corner, int rack = -1) {
    LinkDef L; L.a = ch(in); L.b = at(c, out); L.k = k; L.c = 1.1e-3f * k; L.yield = yield; L.corner = corner; L.rack = rack; L.part = part(name); m.links.push(L);
  }
  // In front view, the point at lateral position y on the line from p toward the
  // instantaneous centre of the two arms (a1-b1) and (a2-b2). A tie rod on that
  // line gives almost no bump steer.
  static float zToward(v3 p, float y, v3 in1, v3 out1, v3 in2, v3 out2) {
    float m1 = (out1.z - in1.z) / (out1.y - in1.y), m2 = (out2.z - in2.z) / (out2.y - in2.y);
    float d = m1 - m2;
    if (absf(d) < 1e-4f) return p.z + m1 * (y - p.y);
    float yi = (out2.z - out1.z + m1 * out1.y - m2 * out2.y) / d, zi = out1.z + m1 * (yi - out1.y);
    if (absf(yi - p.y) < 0.05f) return p.z;
    return p.z + (zi - p.z) / (yi - p.y) * (y - p.y);
  }

  // How far the point `at` of a carrier goes along `dir` when its hub goes up, one unit, on the links, bushes and struts that guide it: they are springs,
  // and a small push at the hub finds the way they leave open.
  float follows(int c, v3 hub, v3 at, v3 dir) const {
    double K[6][7] = {}; const v3 o = m.carriers[c].x; const auto add = [&](v3 p, v3 d, double k, bool turn) { const v3 t = turn ? d : cross(p - o, d); const float J[6] = {turn ? 0 : d.x, turn ? 0 : d.y, turn ? 0 : d.z, t.x, t.y, t.z}; for (int i = 0; i < 6; ++i) for (int j = 0; j < 6; ++j) K[i][j] += k * J[i] * J[j]; };
    const v3 e[3] = {{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}; const auto place = [&](const Attach& a) { return a.body < 0 ? a.r : m.carriers[a.body].x + a.r; };
    for (const LinkDef& L : m.links) if (L.a.body == c || L.b.body == c) { const v3 a = place(L.a), b = place(L.b); add(L.a.body == c ? a : b, norm(b - a), L.k, false); }
    for (const SliderDef& L : m.sliders) if (L.body == c || L.a.body == c) { const v3 u = perp(L.axis); add(place(L.a), u, L.k, false); add(place(L.a), cross(L.axis, u), L.k, false); }
    for (const BushDef& L : m.bushes) if (L.a.body == c || L.b.body == c) for (int k = 0; k < 3; ++k) { add(place(L.a), e[k], L.k[k], false); add(place(L.a), e[k], L.kr[k], true); }
    for (int k = 0; k < 6; ++k) K[k][k] += 10;
    const v3 t = cross(hub - o, e[2]); K[2][6] = 1; K[3][6] = t.x; K[4][6] = t.y; K[5][6] = t.z;
    for (int p = 0; p < 6; ++p) for (int q = 0; q < 6; ++q) if (q != p) { const double f = K[q][p] / K[p][p]; for (int j = p; j < 7; ++j) K[q][j] -= f * K[p][j]; }      // positive definite: no exchange of rows
    double u[6]; for (int p = 0; p < 6; ++p) u[p] = K[p][6] / K[p][p]; const auto way = [&](v3 p, v3 d) { const v3 r = cross(p - o, d); return u[0] * d.x + u[1] * d.y + u[2] * d.z + u[3] * r.x + u[4] * r.y + u[5] * r.z; };
    return (float)(way(at, dir) / way(hub, e[2]));
  }
  void strut(int c, v3 top, v3 low, float kw, float cw, const AxleSpec& a, int corner, float mr) {
    StrutDef S; S.a = ch(top); S.b = at(c, low); S.rest = len(top - low);
    float i2 = 1 / (mr * mr);
    S.k = kw * i2; S.k2 = S.k * 1.2f; S.free = S.rest + 0.2f;
    S.bumpLow = 0.72f * cw * i2; S.rebLow = 1.28f * cw * i2; S.bumpHigh = 0.42f * S.bumpLow; S.rebHigh = 0.5f * S.rebLow; S.knee = 0.13f;
    S.bumpGap = a.bump * mr; S.droopGap = a.droop * mr; S.kStop = 5 * S.k + 60e3f; S.corner = corner; S.breakForce = maxf(S.breakForce, 18 * S.k * (a.bump + a.droop) * 0.5f); if (a.air) { S.air = int(&a - s.axle); m.levels = true; S.laden = (gross[S.air] - axleLoad[S.air]) * (a.track > 0.01f ? 0.5f : 1.0f) / kw * mr; }
    S.part = part("spring"); m.struts.push(S);
  }

  void axle(int i) {
    const AxleSpec& a = s.axle[i]; axleNow = i;
    const TireDef t = m.tires[i]; const int ti = i; const int bushes = m.bushes.n;
    bool single = a.track <= 0.01f;                                     // motorcycle wheel
    int perSide = a.dual ? 2 : 1, wheels = single ? 1 : 2 * perSide;
    float scale = t.R0 / 0.316f, Fz = axleLoad[i] / (wheels);
    const float R = a.raise > 0 ? a.raise : t.R0 - tireSinks(t, Fz);    // hub height at which the tires carry the vehicle
    const float carries = a.raise > 0 ? 0.5f * s.mass * kGravity : gross[i];      // what its bearings are built for; a sprocket takes the brakes, and the weight on the edge of a ditch
    float rimMass = 9.5f * fpow(t.rimR / 0.216f, 2) * (0.5f + 0.5f * t.width / 0.225f), hub = 15 * fpow(scale, 2) * (a.brakes ? 1.0f : 0.7f);
    if (s.style == kMotorcycle) { rimMass = 4.5f; hub = 7; }
    if (s.style == kKartBody) { rimMass = 1.2f; hub = 1.5f; }
    if (a.belt) { rimMass = 50 * sq(s.tracks.wheelSize / 0.61f) * s.tracks.width / 0.38f; hub = 0.6f * rimMass; }
    float wm = (t.mass + rimMass) , cm = wm * perSide + hub;
    float J = t.mass * sq(0.88f * t.R0) + rimMass * 0.62f * sq(t.rimR) + (s.style == kMotorcycle || s.style == kKartBody ? 0.01f : 0.09f * fpow(scale, 4));
    if (a.belt) J = t.mass * sq(t.R0) + 0.6f * rimMass * sq(t.rimR);      // the belt runs around the hull as fast as the hull runs over the ground
    float Jd = 0.5f * J + 0.01f;
    bool solid = a.susp == kSolidLinks || a.susp == kLeaf;
    const float beam = solid ? 55 * scale * scale * scale * (perSide > 1 ? 1.6f : 1.0f) : 0;      // of a solid axle, without wheels [kg]
    float msc = maxf(carries / kGravity / (single ? 1 : 2) - cm - 0.5f * beam, 10.0f);           // sprung mass per side
    float kw = sq(2 * kPi * a.frequency) * msc, cw = 2 * a.damping * std::sqrt(kw * msc);
    bool driven = s.drive == 2 || (s.drive == 0 && i == 0) || (s.drive == 1 && i > 0);
    (void)driven;
    int cL = -1, cR = -1, corner0 = i == 0 ? 0 : 2;
    if (i > 0 && i < s.axles - 1) corner0 = 2;
    float x = a.x, h = a.track * 0.5f, W = s.width * 0.5f;
    int rack = -1;
    bool rackSteer = a.steer && !solid && !single && a.susp != kRigid;
    if (rackSteer && m.steerAxles < 4) { rack = m.steerAxles++; }

    if (solid || a.susp == kRigid) {
      if (a.susp == kRigid) {
        for (int sd = 0; sd < (single ? 1 : 2); ++sd) {
          float sg = single ? 0.f : (sd ? -1.f : 1.f);
          CarrierDef c; c.x = {x, sg * h, R}; c.mass = cm; c.inertia = {Jd * perSide + 0.05f * hub * 0.1f, 0.02f + 0.004f * hub, Jd * perSide + 0.05f * hub * 0.1f};
          m.carriers.push(c); int id = m.carriers.n - 1; (sd ? cR : cL) = id;
          BushDef b; v3 p{x, sg * (h - 0.12f), R}; b.a = ch(p); b.b = at(id, p);
          float k = 55 * msc * kGravity / 0.01f; k = maxf(k, 1.2e5f); b.k = {4 * k, 4 * k, k}; b.c = b.k * 0.004f; b.kr = {9e3f, 2.5e4f, 2.5e4f}; b.kr *= maxf(msc / 45, 1.0f); b.cr = b.kr * 0.003f; b.part = {"axleMount", (int16_t)i, (int16_t)sg}; m.bushes.push(b);
        }
      } else {
        CarrierDef c; c.x = {x, 0, R}; c.mass = 2 * cm + beam;
        float It = 2 * cm * sq(h) + 2 * Jd * perSide + (c.mass - 2 * cm) * sq(h) * 0.33f;
        c.inertia = {It, 0.6f * scale * scale * scale, It};
        m.carriers.push(c); cL = cR = m.carriers.n - 1;
        float ks = 9e6f * maxf(1.0f, msc / 500), ys = minf(h - t.width * perSide * 0.5f - 0.12f, W * 0.62f);
        // Springs stand inboard of the wheels: same wheel rate in heave, less in roll.
        for (int sd = 0; sd < 2; ++sd) {
          float sg = sd ? -1.f : 1.f; sideNow = (int)sg; v3 seat{x, sg * ys, R + t.rimR * 0.1f};
          strut(cL, {x + 0.02f, sg * (ys - 0.03f), R + 0.10f + a.bump + 0.28f}, seat, kw, cw, a, corner0 + sd, 0.99f);
          if (a.susp == kLeaf) {
            BushDef b; b.a = ch({x, sg * ys, R}); b.b = at(cL, {x, sg * ys, R});
            b.k = {3.5e6f, 1.6e6f, 0}; b.k *= maxf(1.0f, msc / 500); b.c = b.k * 0.0025f; b.kr = {0, 28e3f * maxf(1.0f, msc / 500), 0}; b.cr = b.kr * 0.01f; b.corner = corner0 + sd; b.part = part("leaf"); m.bushes.push(b);
          } else {
            link("lowerArm", {x + 0.72f * scale, sg * (ys - 0.06f), R + 0.01f}, cL, {x, sg * ys, R - 0.09f * scale}, ks, 9e4f * scale * scale, corner0 + sd);
            link("upperArm", {x + 0.52f * scale, sg * 0.34f * scale, R + 0.15f * scale}, cL, {x, sg * 0.16f * scale, R + 0.17f * scale}, ks, 9e4f * scale * scale, corner0 + sd);
          }
        }
        sideNow = 0; if (a.susp == kSolidLinks) link("panhardRod", {x - 0.10f, -ys, R + 0.05f}, cL, {x - 0.10f, ys, R + 0.03f}, ks * 0.8f, 8e4f * scale * scale, corner0);
      }
    } else {
      for (int sd = 0; sd < (single ? 1 : 2); ++sd) {
        float sg = sd ? -1.f : 1.f; int corner = corner0 + sd; sideNow = single ? 0 : (int)sg;
        v3 H{x, sg * h, R};
        CarrierDef c; c.x = H; c.mass = cm; c.inertia = {Jd + 0.12f * scale, 0.10f * scale * scale + 0.02f, Jd + 0.12f * scale};
          if (a.belt) { const float arm = hub * sq(0.42f * scale) / 3; c.inertia = {Jd + 0.25f * arm, arm + 0.1f, Jd + arm}; }      // a steel arm, which weighs as much as the wheel
        m.carriers.push(c); int id = m.carriers.n - 1; (sd ? cR : cL) = id;
        float kb = 1.6e7f * maxf(1.0f, msc / 420), yl = 4.2e4f * maxf(1.0f, msc / 400);
        float yIn = maxf(W * 0.40f, 0.30f), off = 0.075f + t.width * 0.10f;
        auto P = [&](float dx, float in, float dz) { return v3{H.x + dx, H.y - sg * in, H.z + dz * scale}; };   // relative to the wheel centre, `in` = inboard
        if (a.susp == kFork) {
          // Telescopic fork: two clamps on the steering head slide on the axis of the fork, a stiff bushing holds the turn about
          // it. The wheel steers about the same axis.
          const float tilt = s.rake * kPi / 180; const v3 ax{-fsin(tilt), 0, fcos(tilt)}, lo = H + ax * (0.36f + a.bump), hi = lo + ax * 0.20f;
          for (int q2 = 0; q2 < 2; ++q2) { SliderDef sl; sl.a = ch(q2 ? hi : lo); sl.body = id; sl.p = {0, 0, 0}; sl.axis = ax; sl.k = 5e6f; sl.c = 5e3f; sl.yield = 1.6e4f; sl.corner = corner; sl.part = part(q2 ? "forkUpper" : "forkLower"); m.sliders.push(sl); }
          BushDef b; b.a = ch(lo); b.b = at(id, lo); b.k = b.c = {0, 0, 0}; b.kr = {0, 0, 2.5e4f}; b.cr = {0, 0, 40}; b.corner = corner; b.part = part("steeringHead"); m.bushes.push(b);
          strut(id, hi, H, kw, cw, a, corner, follows(id, H, H, ax));
        } else if (a.susp == kMacPherson) {
          v3 L = P(0.004f, off, -0.115f), top = P(-0.048f, 0.185f, 0.0f); top.z = H.z + 0.52f + a.bump * 0.4f;
          v3 f{x + 0.03f, sg * yIn, L.z + 0.012f}, r{x - 0.29f, sg * yIn, L.z + 0.020f};
          link("lowerArmFront", f, id, L, kb, yl, corner); link("lowerArmRear", r, id, L, kb * 0.45f, yl, corner);  // the rear bush is the soft one
          v3 low = P(-0.006f, 0.115f, 0.06f), ax = norm(top - low);
          SliderDef sl; sl.a = ch(top); sl.body = id; sl.p = low - H; sl.axis = ax; sl.corner = corner; sl.part = part("strut"); m.sliders.push(sl);
          v3 to = P(-0.135f, off + 0.025f, -0.045f), perpUp{top.x, top.y + ax.z, top.z - ax.y};
          float yr = sg * (yIn + 0.02f); v3 ti2{x - 0.140f, yr, zToward(to, yr, f, L, top, perpUp)};
          link(rack >= 0 ? "tieRod" : "toeLink", ti2, id, to, kb, yl * 0.75f, corner, rack);
          strut(id, top, low, kw, cw, a, corner, follows(id, H, low, ax));
        } else if (a.susp == kDoubleWishbone || a.susp == kMultilink) {
          bool ml = a.susp == kMultilink; float dx = ml ? 0.045f : 0.0f;
          float zu = minf(0.17f * scale, 0.24f) / scale;
          v3 Lo = P(ml ? 0 : 0.012f, off, -0.120f), Up = P(ml ? 0 : -0.030f, off + 0.025f, zu);
          float yLi = sg * yIn, yUi = sg * maxf(yIn + 0.07f, absf(Up.y) - 0.30f);
          v3 lf{x + 0.17f, yLi, Lo.z + 0.004f}, lr{x - 0.20f, yLi, Lo.z + 0.004f}, uf{x + 0.11f, yUi, Up.z - 0.028f}, ur{x - 0.16f, yUi, Up.z - 0.028f};
          link("lowerArmFront", lf, id, Lo + v3{dx, 0, 0}, kb, yl, corner); link("lowerArmRear", lr, id, Lo - v3{dx, 0, 0}, kb, yl, corner);
          link("upperArmFront", uf, id, Up + v3{dx, 0, 0}, kb * 0.8f, yl * 0.8f, corner); link("upperArmRear", ur, id, Up - v3{dx, 0, 0}, kb * 0.8f, yl * 0.8f, corner);
          v3 to = P(-0.135f, off + (rack >= 0 ? 0.025f : 0.005f), -0.02f);
          float f = (to.z - Lo.z) / (Up.z - Lo.z), yr = lerpf(yLi, yUi, f);
          v3 ti2{x - 0.138f, yr, zToward(to, yr, lf, Lo, uf, Up)};
          link(rack >= 0 ? "tieRod" : "toeLink", ti2, id, to, kb, yl * 0.75f, corner, rack);
          v3 low = Lo + v3{0, -sg * 0.05f, 0.05f}, top{x - 0.015f, sg * (absf(low.y) - 0.10f), low.z + 0.42f * scale + a.bump * 0.5f};
          strut(id, top, low, kw, cw, a, corner, follows(id, H, low, norm(top - low)));
        } else {                                                           // trailing arm or torsion beam
          float arm_ = 0.42f * scale; v3 pivot{};
          if (a.susp == kTrailingArm || single) {
            float yb = single ? 0.09f : 0.13f;
            for (int k = 0; k < 2; ++k) { BushDef b; v3 p{x + arm_, H.y + (single ? (k ? yb : -yb) : -sg * (0.10f + (k ? 2 * yb : 0.0f))), R + 0.02f}; b.a = ch(p); b.b = at(id, p); b.k = v3{9e6f, 7e6f, 9e6f} * (a.belt ? 4.0f : 1.0f); b.c = b.k * 0.0016f; b.corner = corner; b.part = part(k ? "armPivot2" : "armPivot1"); m.bushes.push(b); }
          } else {
            BushDef b; v3 p{x + arm_, sg * (h - 0.20f), R + 0.03f}; pivot = p; b.a = ch(p); b.b = at(id, p); b.k = {5e6f, 4.0e6f, 6e6f}; b.c = b.k * 0.0016f; b.corner = corner; b.part = part("armPivot"); m.bushes.push(b);
          }
          v3 low = P(-0.04f, single ? 0.0f : 0.13f, -0.02f), top = low + v3{0.03f, single ? 0.0f : -sg * 0.02f, 0.36f + a.bump * 0.6f};
          const v3 y{0, 1, 0};                                              // with both wheels a torsion beam swings about the line through its two pivots
          strut(id, top, low, kw, cw, a, corner, a.susp == kTorsionBeam && !single ? dot(cross(y, low - pivot), norm(top - low)) / cross(y, H - pivot).z : follows(id, H, low, norm(top - low)));
        }
      }
      if (a.susp == kTorsionBeam && !single) {
        v3 p{x + 0.42f * scale * 0.55f, 0, R + 0.02f};
        BushDef b; b.a = at(cL, p); b.b = at(cR, p); b.k = {3e6f, 5e6f, 3e6f}; b.c = b.k * 0.0012f; b.kr = {2.6e5f, 7.0e3f, 3.2e5f}; b.cr = b.kr * 0.0012f; b.corner = corner0; sideNow = 0; b.part = part("twistBeam"); m.bushes.push(b);
      }
      if (rack >= 0) {
        SteerAxle& st = m.steer[rack]; st.axle = i; float lock = s.steerLock * absf(a.steerRatio) * kPi / 180;
        st.armRatio = 0.139f; st.dir = {0, -1, 0};                // the rack sits behind the axle, so it moves right to steer left
         st.lockTravel = (a.steerRatio < 0 ? -1.f : 1.f) * 0.139f * fsin(lock) * 1.02f; st.ks = 1.4e6f * maxf(1.0f, msc / 420);
      }
    }
    // Anti-roll bar.
    if (!single && a.susp != kRigid) {
      float kr = a.antiRoll >= 0 ? a.antiRoll : (i == 0 ? 0.95f : (a.susp == kTorsionBeam ? 0.0f : 0.45f)) * kw;
      if (kr > 0) {
        ArbDef r; sideNow = 0; r.part = part("antiRollBar"); float yb = h - t.width * perSide * 0.5f - 0.05f; r.axle = i; v3 l{x - 0.05f, yb, R}, q{x - 0.05f, -yb, R}; r.k = kr / sq(cL == cR ? yb / h : follows(cL, {x, h, R}, l, {0, 0, 1}));
        r.aL = ch(l); r.aR = ch(q); r.bL = at(cL, l); r.bR = at(cR, q); m.arbs.push(r);
      }
    }
    // Wheels, left first.
    for (int sd = 0; sd < (single ? 1 : 2); ++sd) for (int d = 0; d < perSide; ++d) {
      float sg = single ? 0.f : (sd ? -1.f : 1.f); WheelDef w; w.carrier = sd ? cR : cL; w.axle = i; w.side = sg; w.tire = ti; w.J = J;
      w.corner = corner0 + sd; if (single) w.corner = i == 0 ? 0 : 2;
      float y = sg * (h - d * (t.width + 0.06f)); w.r = v3{x, single ? 0 : y, R} - m.carriers[w.carrier].x;
      float cam = a.camber * kPi / 180, toe = a.toe * kPi / 180;            // negative camber: top leans inward
      if (solid || single) cam = 0; if (solid) toe = 0;
      w.axis = norm({sg * toe, 1, -sg * cam * 1.0f});
      if (sg != 0) w.axis = norm({sg * fsin(toe), 1, -sg * -fsin(-cam)});
      if (a.steer && rack < 0) w.steerRatio = a.steerRatio;
      if (a.susp == kFork) w.pin = {-fsin(s.rake * kPi / 180), 0, fcos(s.rake * kPi / 180)};
      m.wheels.push(w);
    }
    // Brackets are built for the wheel load: nine times that as a force, and full braking torque with a margin of two.
    const float load = carries * (single ? 1.0f : 0.5f); for (WheelDef& w : m.wheels) if (w.axle == i) w.steerMost = 0.25f * load;      // turns the wheels at a standstill, where the tread needs about 0.15 m times the load
    for (int q = bushes; q < m.bushes.n; ++q) { BushDef& b = m.bushes[q]; b.yield = maxf(b.yield, 9 * load); b.yieldTurn = maxf(b.yieldTurn, 2.2f * load * t.R0); if (a.raise > 0) { b.yield = 5 * s.mass * kGravity; b.yieldTurn = b.yield * t.R0; } }      // a final drive is bolted to the hull with a ring of a dozen large bolts, and all of the vehicle may hang on it
    wheelMass[i] = cm;
  }

  void masses() {
    float L = s.wheelbase;
    if (s.axles == 2) { axleLoad[0] = s.mass * s.front * kGravity; axleLoad[1] = s.mass * (1 - s.front) * kGravity; }
    else {
      float given = 0; int free = 0; for (int i = 0; i < s.axles; ++i) if (s.axle[i].load >= 0) given += s.axle[i].load; else ++free;
      for (int i = 0; i < s.axles; ++i) axleLoad[i] = s.mass * kGravity * (s.axle[i].load >= 0 ? s.axle[i].load : (1 - given) / maxi(free, 1));
    }
    // A trailer rests on its drawbar with part of its weight. A towing vehicle is built for the weight on its hitch.
    if (s.drawbar.type) for (int i = 0; i < s.axles; ++i) axleLoad[i] = (1 - s.drawbar.load) * s.mass * kGravity * (s.axle[i].load >= 0 ? s.axle[i].load : 1.0f / s.axles);
    for (int i = 0; i < s.axles; ++i) gross[i] = axleLoad[i];
    if (s.hitch.type && s.hitch.load > 0 && s.axles > 1) {
      float xr = 0; for (int i = 1; i < s.axles; ++i) xr += s.axle[i].x / (s.axles - 1); const float back = s.hitch.x / xr, W = s.hitch.load * kGravity;
      if (s.style != kTruck) return;                                       // others squat a little under a small trailer
      gross[0] += W * (1 - back); for (int i = 1; i < s.axles; ++i) gross[i] += W * back / (s.axles - 1);
    }
    (void)L;
  }

  void chassis() {
    // Remove the carriers from the kerb totals to get the sprung body.
    float cx = 0; for (int i = 0; i < s.axles; ++i) cx += s.axle[i].x * axleLoad[i] / kGravity; cx /= s.mass; if (s.drawbar.type) cx += s.drawbar.load * s.drawbar.x;
    v3 com{cx, 0, s.cgHeight}, mom = com * s.mass; float mu = 0;
    for (auto& c : m.carriers) { mom -= c.x * c.mass; mu += c.mass; }
    m.mass = s.mass - mu; m.com = mom / m.mass; m.com.y = 0; m.totalMass = s.mass;
    float a = -cx, b = s.axle[s.axles - 1].x * -1 - a; if (b < 0.2f) b = 0.2f;
    float T = maxf(0.5f * (s.axle[0].track + s.axle[1].track), 0.5f);
    float Ixx = 0.155f * s.mass * T * T * s.inertiaScale[0], Izz = 0.96f * s.mass * a * b * s.inertiaScale[2], Iyy = 0.92f * s.mass * a * b * s.inertiaScale[1];
    if (s.style == kMotorcycle) { Ixx = 0.075f * s.mass; Izz = 0.13f * s.mass; Iyy = 0.18f * s.mass; }      // with a rider on it
    if (s.style == kTrailer || s.style == kBus || s.style == kTracked) {                           // a box with its load spread out
      const float q = s.mass / 12, W = sq(s.width), H = sq(s.height - s.clearance), l = sq(0.92f * s.length); Ixx = q * (W + H) * s.inertiaScale[0]; Iyy = q * (l + H) * s.inertiaScale[1]; Izz = q * (l + W) * s.inertiaScale[2];
    }
    for (auto& c : m.carriers) {                                            // parallel axes: the wheels carry their own share
      v3 d = c.x - com;
      Ixx -= c.mass * (d.y * d.y + d.z * d.z) + c.inertia.x; Iyy -= c.mass * (d.x * d.x + d.z * d.z) + c.inertia.y; Izz -= c.mass * (d.x * d.x + d.y * d.y) + c.inertia.z;
    }
    float r = 0.05f * s.mass; m.inertia = mdiag(maxf(Ixx, r), maxf(Iyy, r), maxf(Izz, r));
    float f = s.frontOverhang, rr = -(s.length - f), w = s.width * 0.5f;
    m.boundsLo = {rr, -w, 0.0f}; m.boundsHi = {f, w, s.height};
    if (s.style == kTracked) m.wheelbase = s.wheelbase; else { m.wheelbase = 0; for (int i = 1; i < s.axles; ++i) m.wheelbase -= s.axle[i].x / (s.axles - 1); if (m.wheelbase < 0.5f) m.wheelbase = 1.3f; }     // to the middle of the rear axles
    auto half = [&](const HitchSpec& h, HitchDef& d, float load) {
      if (!h.type) return;
      d.type = h.type; d.at = ch({h.x, 0, h.z}); d.load = load * kGravity; d.strength = h.strength > 0 ? h.strength : h.type == 2 ? 4.5e5f : 1.2e5f;
    };
    half(s.hitch, m.hitch, s.hitch.load); half(s.drawbar, m.drawbar, s.drawbar.load * s.mass);
    if (s.drawbar.type) {                                                   // legs behind the kingpin, or a jockey wheel behind the ball
      LegDef& L = m.legs; const bool plate = s.drawbar.type == 2; const float x = s.drawbar.x - (plate ? 2.6f : 0.35f); L.n = plate ? 2 : 1; L.k = s.drawbar.load * s.mass * kGravity / (0.004f * L.n);
      L.at[0] = ch({x, plate ? 0.62f : 0.0f, 0}); L.at[1] = ch({x, -0.62f, 0}); L.travel = plate ? 0.385f : 0.25f;
    }
  }

  void drivetrain() {
    PowertrainDef& p = m.pt; p = PowertrainDef{};
    EngineDef& g = p.engine; g.kind = s.engineKind;
    float wr = rpm(s.redline), wi = rpm(s.idle); g.redline = wr; g.limiter = wr * 1.012f; g.idle = maxf(wi, s.engineKind == 2 ? 0.0f : 30.0f); g.power = s.power;
    float disp = s.torque / (s.turbo ? 165.f : 98.f) * 1.0f;                // litres, from typical specific torque
    // A flywheel has to carry the engine over its compression strokes at idle, so an engine that idles faster gets by with less, as the square of the speed.
    // Cars idle near 800 rpm; a 125 cc kart engine at 2500 rpm comes out at 0.007 kg m^2, a litre motorcycle at 0.045.
    const float light = minf(1, sq(rpm(800) / maxf(wi, 1.0f)));
    g.J = (0.055f + 0.055f * disp) * (s.engineKind == 1 ? light : 1); g.fric0 = 5.5f * disp + 4; g.fric1 = 0.006f * disp; g.fric2 = 2.2e-5f * disp;
    // The rotor of an electric car's motor: solid steel, 130 mm across and 150 mm long, for 280 Nm (Nissan Leaf); torque grows with its length.
    if (s.engineKind == 2) { g.J = 1.2e-4f * s.torque; g.fric0 = g.fric1 = g.fric2 = 0; }
    if (s.turbo) { g.boostShare = 0.45f; g.boostFrom = minf(rpm(s.diesel ? 1400.f : 1700.f), 0.45f * wr); g.spool = 0.35f + 0.05f * disp; }
    float wt = wr * (s.turbo ? 0.28f : 0.62f), wp = wr * (s.diesel ? 0.88f : 0.90f);
    float Tp = minf(s.power / wp, s.torque);                                // torque where peak power is made
    float wflat = minf(maxf(s.power / s.torque, wt), wp);
    for (int i = 0; i < EngineDef::kN; ++i) {
      float w = wr * 1.1f * i / (EngineDef::kN - 1), T;
      if (w < wt) { float q = w / wt; T = s.torque * (s.turbo ? 0.42f + 0.58f * smooth01(q) : 0.62f + 0.38f * (1 - sq(1 - q))); }
      else if (s.turbo && w <= wflat) T = s.torque;
      else if (w <= wp) { float x0 = s.turbo ? wflat : wt, q = clampf((w - x0) / maxf(wp - x0, 1.0f), 0, 1); T = s.turbo ? minf(s.torque, s.power / w) : lerpf(s.torque, Tp, q * q * (2 - q)); }
      else { float q = (w - wp) / (wr * 1.1f - wp); T = Tp * wp / w * (1 - 0.35f * q * q) - 0.0f; }
      if (s.curveN) { const float n = w * (30 / kPi); int q = 0; while (q < s.curveN - 2 && n > s.curve[q + 1][0]) ++q; const float* a = s.curve[q]; const float* c = s.curve[q + 1]; T = lerpf(a[1], c[1], clampf((n - a[0]) / (c[0] - a[0]), 0, 1)); }
      g.torque[i] = T;
    }
    g.maxTorque = s.torque; g.mass = s.engineKind == 2 ? 80.f : 70 + 38 * disp;
    p.crankAxis = s.transverse ? v3{0, 1, 0} : v3{1, 0, 0};
    p.battery = s.battery; p.coolerUA = 0.85f * s.power / 1000 * 6.0f / 8.0f + 120;
    if (s.hybridPower > 0) { p.hybridMotor = 1; p.hybrid.kind = 2; p.hybrid.power = s.hybridPower; p.hybrid.maxTorque = s.hybridPower / 160; p.hybrid.redline = wr * 1.2f; p.hybrid.J = 0.03f; p.hybrid.mass = 30; if (p.battery <= 0) p.battery = 1.5f * 3.6e6f; }
    GearboxDef& b = p.box; b.kind = s.engineKind == 2 ? 4 : s.box; b.gears = s.gears; for (int i = 0; i < s.gears; ++i) b.ratio[i] = s.ratio[i]; b.reverse = -s.reverse;
    b.shiftTime = s.shiftTime > 0 ? s.shiftTime : (b.kind == 0 ? 0.42f : b.kind == 1 ? 0.32f : 0.14f);
    b.eff = (b.kind == 0 ? 0.965f : b.kind == 1 ? 0.925f : b.kind == 2 ? 0.95f : b.kind == 3 ? 0.87f : 0.98f) * (s.transverse ? 0.98f : 0.955f);  // gears, pumps, hypoid axle
    b.clutchCap = 1.75f * s.torque; b.J = (0.004f + 0.012f * disp) * (s.engineKind == 1 ? light : 1);
    if (b.kind == 1) b.converterK = 1.05f * s.torque / sq(minf(rpm(s.diesel ? 1900.f : 2400.f), 0.6f * wr));
    if (b.kind == 3) { b.gears = 1; }
    // Final drive: engine at peak power at top speed, one gear below the overdrive.
    float R = m.tires[m.wheels[m.wheels.n - 1].tire].R0 * 0.985f, area = s.area > 0 ? s.area : 0.82f * s.width * (s.height - s.clearance * 0.6f), cda = s.cd * area;
    const float rolls = s.style == kTracked ? 0.06f : 0.012f;
    float v = 30; for (int i = 0; i < 40; ++i) { float f = 0.6f * cda * v * v * v + rolls * s.mass * kGravity * v - 0.87f * (s.power + s.hybridPower * 0.5f), df = 1.8f * cda * v * v + rolls * s.mass * kGravity; v -= f / df; }
    float top = b.kind == 3 ? 0.55f : b.ratio[maxi(0, s.gears >= 6 ? s.gears - 2 : s.gears - 1)];
    float fin = s.final > 0 ? s.final : wp * R / (minf(v, s.engineKind == 2 ? 48.f : 75.f) * top);
    p.axles = 0; p.centre = 0;
    auto driveAxle = [&](int i, int diff) {
      AxleDrive a; int l = -1, r = -1; for (int k = 0; k < m.wheels.n; ++k) if (m.wheels[k].axle == i) { if (m.wheels[k].side >= 0 && l < 0) l = k; else if (m.wheels[k].side < 0 && r < 0) r = k; }
      a.left = l; a.right = r; a.ratio = fin; a.diff = diff; float tq = s.torque * b.ratio[0] * fin; a.shaftK = maxf(3.2f * tq, 4000.0f); a.shaftC = a.shaftK * 0.0035f; a.shaftBreak = maxf(1.9f * tq, 2.2f * axleLoad[i] * 0.5f * 0.33f); a.preload = 0.012f * tq; a.lock = 0.35f; a.bias = 2.6f; a.visc = 0.05f * tq;
      p.axle[p.axles++] = a;
    };
    if (s.engineKind) {
      if (s.style == kTracked) {
        driveAxle(0, 0); p.belts = 1; const float B = s.tracks.gauge, turn = s.tracks.turnRate * kPi / 180, W = s.mass * kGravity;      // both sprockets, wherever they are: the belts make one of all wheels
        p.steerRatio = turn * B / (R * wr); p.steerCap = 1.4f * m.tires[0].mu * W * s.tracks.contact * 0.3f / B * R;      // turning on the spot against the friction of all shoes: mu W times their mean distance from the middle
        p.beltDrag = 0.001f * 0.5f * W * R * R;                               // rolling resistance grows by 0.001 per m/s
        AxleDrive& a = p.axle[0]; a.shaftBreak = maxf(a.shaftBreak, 1.6f * W * 0.5f * m.tires[0].mu * R); a.shaftK = maxf(a.shaftK, a.shaftBreak / 0.05f); a.shaftC = 0.0035f * a.shaftK;
      }
      else if (s.drive == 0) driveAxle(0, s.diffF);
      else if (s.drive == 1) { for (int i = 1; i < s.axles; ++i) if (!s.axle[i].steer && p.axles < 8 && (s.axles <= 2 || i <= 2 || s.style != kTruck)) driveAxle(i, s.diffR); }
      else { driveAxle(0, s.diffF); for (int i = 1; i < s.axles; ++i) driveAxle(i, s.diffR); p.centre = s.centre; p.centreSplit = s.centreSplit; p.centreCap = 1.1f * s.torque * b.ratio[0] * 0.5f; }
    }
    float J[kMaxWheels]; for (int i = 0; i < m.wheels.n; ++i) J[i] = m.wheels[i].J;
    int8_t twin[kMaxWheels]; for (int i = 0; i < m.wheels.n; ++i) twin[i] = p.belts ? (int8_t)(i < 2 ? -1 : i & 1) : i > 0 && s.axle[m.wheels[i].axle].dual && m.wheels[i - 1].axle == m.wheels[i].axle && m.wheels[i - 1].side == m.wheels[i].side ? (int8_t)(i - 1) : (int8_t)-1;      // the inner of two tires turns with the outer
    { Overrides o(s, m); o.drive(p); }
    m.power.build(p, m.wheels.n, J, twin);
    // Aerodynamics.
    AeroDef& ae = m.aero; ae.cdA = cda; ae.csA = 0.85f * s.length * s.height; ae.clFront = s.liftF * area; ae.clRear = s.liftR * area; ae.xF = 0; ae.xR = -m.wheelbase; ae.cop = {-m.wheelbase * 0.47f, 0, s.height * 0.42f}; { Overrides o(s, m); o.aero(); }
    // Driver layer.
    DriverDef& d = m.driver; d.steerLock = s.steerLock * kPi / 180; d.wheelbase = m.wheelbase; d.steerRatio = s.steerRatio; d.gears = b.gears; d.gearboxKind = b.kind; d.idle = g.idle; d.redline = g.redline; d.shiftUp = wp * 1.03f; d.launch = clampf(wt * 0.8f, g.idle * 2.0f, wr * 0.5f); d.wheels = m.wheels.n; d.wheelR = R; d.muSteer = m.tires[0].mu * 0.92f; d.slipPeak = 0.085f + 0.02f * (1.2f - minf(m.tires[0].cp / 11.5e6f, 1.2f));
    if (s.style == kPickup || s.style == kSuv) d.slipPeak += 0.01f;
    for (int i = 0; i < b.gears; ++i) d.ratio[i] = b.ratio[i];
    if (s.style == kTruck) {                                 // pulls away in the highest gear that still moves a full load with a quarter of its weight
      const float load = (s.mass + 2.5f * s.hitch.load) * kGravity; d.skipGears = 1; for (int i = 1; i < b.gears && s.torque * b.ratio[i] * fin / R > 0.25f * load; ++i) d.startGear = i + 1;
    }
    if (s.style == kTracked) { m.belt = beltDef(s); d.tracked = 1; d.gauge = s.tracks.gauge; d.turnMost = s.tracks.turnRate * kPi / 180; d.slipPeak = 0.12f; }
    d.rider = s.style == kMotorcycle; d.cgHeight = s.cgHeight; d.mass = s.mass; d.final = fin; d.rake = s.rake * kPi / 180; d.front = s.front; d.torque = s.torque; d.clutchCap = b.clutchCap;
    if (d.rider) { const double L = s.wheelbase; double spin = 0; for (const WheelDef& w : m.wheels) spin += w.J / m.tires[w.tire].R0; trainRider(d, {s.mass, s.cgHeight, (1 - s.front) * L, s.front * L, m.inertia.c0.x + 4.0, m.inertia.c2.z + 0.25 * L * L * 40, spin}); }
    if (d.rider) d.launchGrip = clampf(1.0f * s.mass * kGravity * minf(s.front * s.wheelbase / s.cgHeight, 1.1f) * R / (fin * b.ratio[0] * b.clutchCap), 0.1f, 0.9f);
  }

  void brakes() {
    // Capacity: enough torque for `decel` g with ideal load transfer at 0.9 g.
    float L = m.wheelbase, h = s.cgHeight, f = 0;
    for (int i = 0; i < s.axles; ++i) f += i == 0 ? axleLoad[i] : 0; f /= s.mass * kGravity;
    float bias = s.bias > 0 ? s.bias : clampf(f + (s.style == kMotorcycle ? 0.6f : 0.9f) * h / L + 0.03f, 0.5f, 0.9f);
    float all = 0; for (int i = 0; i < s.axles; ++i) all += gross[i];
    int nr = 0; for (auto& w : m.wheels) if (w.axle > 0) ++nr;
    int nf = m.wheels.n - nr;
    for (auto& w : m.wheels) {
      if (!s.axle[w.axle].brakes) { w.brakeMax = 0; continue; }
      if (s.style == kTracked) { w.brakeMax = 0.5f * s.decel * s.mass * kGravity * m.tires[w.tire].R0; w.handbrakeMax = maxf(w.brakeMax, 0.35f * s.mass * kGravity * m.tires[w.tire].R0); continue; }      // on the sprockets
      float R = m.tires[w.tire].R0; const bool many = s.axles != 2 || s.drawbar.type || s.style == kTruck; float share = many ? gross[w.axle] / all / (2 * (s.axle[w.axle].dual ? 2 : 1)) : (w.axle == 0 ? bias / nf : (1 - bias) / nr);
      w.brakeMax = s.decel * (many ? all : s.mass * kGravity) * R * share;
      w.handbrakeMax = s.axle[w.axle].handbrake ? 1.5f * gross[w.axle] / (s.axle[w.axle].dual ? 4 : 2) * R : 0;
    }
  }
  // Discs and drums weigh about 1.5 % of a car and 1 % of a loaded truck, shared out by torque; iron takes 500 J/(kg K).
  float heatPerKg() const { float all = 0; for (int i = 0; i < s.axles; ++i) all += gross[i]; return 500 * 0.015f * fpow(maxf(all / kGravity, 50.0f) / 1500, -0.15f); }      // [J/(kg K)]
};
}  // namespace

bool generateModel(const Spec& s, Model& m, ErrorList& e) {
  std::snprintf(m.name, sizeof m.name, "%s", s.name);
  Builder b{s, m, e};
  Overrides o(s, m); o.begin();
  for (int i = 0; i < s.axles; ++i) { TireDef t; if (s.axle[i].belt) t = trackTire(s, i); else if (!tireFromSize(s.axle[i].tire, s.axle[i].compound, s.axle[i].pressure, t)) { e.add("no wheels could be built; check the tire sizes"); return false; }
    // A kart has no dampers. What stops it from hopping on its tires is mostly its driver: a seated body takes up energy like a mass of 45 kg on a
    // spring of 5 Hz with 40 % of critical damping (ISO 5982, seated apparent mass), which at the 8 Hz of a kart on its tires is about 1800 N s/m.
    if (s.style == kKartBody) t.cz += 1800.0f / 4;
    m.tires.push(t); }
  o.tires(); b.masses(); for (int i = 0; i < s.axles; ++i) b.axle(i);
  o.suspension(); o.steering();
  b.chassis();
  if (m.mass < 0.25f * s.mass) e.add("mass: %g kg leaves only %g kg for the body after wheels and axles; raise mass or use smaller tires", s.mass, m.mass);
  if (e.count) return false;
  b.drivetrain(); b.brakes(); float heat[kMaxWheels] = {}; o.brakes(b.heatPerKg(), heat); m.power.setBrakes(heat);
  if (!generateFrame(s, m, e)) return false;
  o.end(); if (e.count) return false;
  findModes(m);
  settleModel(m);
  return true;
}

}  // namespace sh
