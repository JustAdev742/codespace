// Everything the generator works out, by name. Any of it can be set in the "overrides" of the vehicle file, in SI units, and
// sh_vehicle_describe() writes all of it, so that there is something to copy from. Parts on the right side mirror those on the left;
// "name:right" and "name:left" address one side.
#include "framekit.h"
#include "reader.h"
#include <cstdio>

namespace sh {

void Overrides::begin() { if (d && d->write) d->open("overrides"); }
void Overrides::end() {
  if (!d) return; if (d->write) { d->close(); d->put("\n}\n"); } if (d->over < 0) return;
  Json& j = d->j; static const char* const kGroup[] = {"tires", "suspension", "steering", "engine", "gearbox", "hybridMotor", "driveline", "aero", "brakes", "frame"};
  for (int c = j.n[d->over].child; c >= 0; c = j.n[c].next) {
    const char* k = j.str(j.n[c].key); int best = 0, bd = 99; for (int i = 0; i < 10; ++i) { const int q = editDistance(k, kGroup[i]); if (q < bd) { bd = q; best = i; } }
    if (bd > 0 && k[0] != '$') d->e->add("overrides.%s: unknown group, did you mean \"%s\"? (line %d)", k, kGroup[best], j.n[c].line);
  }
}
const char* Overrides::axle(int i, char out[8]) const { if (s.axles == 2) return i ? "rear" : "front"; std::snprintf(out, 8, "axle%d", i + 1); return out; }

namespace {
// One part: what the file says for both sides, then what it says for this side only.
template <class F> void part(Doc& d, Reader& group, const char* name, int side, F f) {
  Reader r(d, group.object(name), group.path, name, side < 0); f(r, side < 0); r.finish();
  if (!side) return; char one[48]; std::snprintf(one, sizeof one, "%s:%s", name, side > 0 ? "left" : "right"); const int o = d.j.find(group.obj, one); if (o < 0) return;
  d.j.n[o].used = true; Reader q(d, o, group.path, one); f(q, false); q.finish();
}
// A place in vehicle coordinates. `mirror`: the file gives the one on the other side.
bool place(Reader& r, const char* k, v3& p, v3 origin, bool mirror) {
  v3 q = p + origin; if (mirror) q.y = -q.y; if (!r.vec(k, q, -30, 30, "m")) return false; if (mirror) q.y = -q.y; p = q - origin; return true;
}
}  // namespace

void Overrides::tires() {
  if (!d) return; Reader g(*d, at("tires"), "overrides", "tires"); char b[8];
  for (int i = 0; i < s.axles; ++i) {
    TireDef& t = m.tires[i]; const char* nm = axle(i, b); Reader r(*d, g.object(nm), g.path, nm);
    r.num("radius", t.R0, 0.05f, 1.2f, "m"); r.num("width", t.width, 0.03f, 0.8f, "m"); r.num("rimRadius", t.rimR, 0.03f, 0.8f, "m"); r.num("crownRadius", t.crown, 0.02f, 10, "m"); r.num("mass", t.mass, 0.3f, 200, "kg");
    r.num("stiffness", t.k1, 1e4f, 5e6f, "N/m"); r.num("stiffnessGrowth", t.k2, 0, 1e8f, "N/m^2"); r.num("carcassShare", t.carcassShare, 0.01f, 0.9f, "share"); r.num("damping", t.cz, 0, 1e4f, "N s/m"); r.num("pressure", t.pNom, 2e4f, 1.2e6f, "Pa");
    r.num("grip", t.mu, 0.1f, 4, "friction"); r.num("slidingGrip", t.slide, 0.2f, 1, "share of grip"); r.num("slidingSpeed", t.vSlide, 0.1f, 50, "m/s"); r.num("loadSensitivity", t.loadSens, 0, 0.6f, "exponent"); r.num("referencePressure", t.pcRef, 2e4f, 2e6f, "Pa");
    r.num("treadStiffness", t.cp, 5e5f, 1e8f, "N/m^2"); r.num("patchLength", t.patch, 0.2f, 1.2f, "x sqrt(2 radius deflection)"); r.num("carcassLongitudinal", t.kcx, 2e4f, 1e7f, "N/m"); r.num("carcassLateral", t.kcy, 1e4f, 5e6f, "N/m"); r.num("carcassYaw", t.kcz, 100, 1e6f, "N m/rad");
    r.num("dampingLongitudinal", t.ccx, 0, 1e5f, "N s/m"); r.num("dampingLateral", t.ccy, 0, 1e5f, "N s/m"); r.num("camberThrust", t.camberFactor, 0, 1, "share"); r.num("rollingResistance", t.crr, 0, 0.1f, "coefficient");
    r.num("treadDepth", t.tread, 0.0005f, 0.05f, "m"); r.num("wearRate", t.wearRate, 0, 1e-8f, "m^3/J"); r.num("bestTemperature", t.Topt, 0, 200, "C"); r.num("temperatureRange", t.Trange, 10, 500, "C"); r.num("offRoadTread", t.mudGrip, 0, 1, "0 road to 1 mud"); r.finish();
    if (t.rimR >= t.R0) r.e.add("overrides.tires.%s.rimRadius: has to be smaller than the radius (%g m)", nm, t.R0);
  }
  g.finish();
}

void Overrides::suspension() {
  if (!d) return; Reader g(*d, at("suspension"), "overrides", "suspension"); char b[8];
  const auto origin = [&](const Attach& a) { return a.body < 0 ? v3{0, 0, 0} : m.carriers[a.body].x; };
  for (int i = 0; i < s.axles; ++i) {
    const char* nm = axle(i, b); Reader ax(*d, g.object(nm), g.path, nm); int hub[2] = {-1, -1}; const auto mine = [&](const PartName& p) { return p.axle == i; };
    for (auto& w : m.wheels) if (w.axle == i) hub[w.side < 0] = w.carrier;
    for (int sd = 0; sd < 2; ++sd) if (hub[sd] >= 0 && (sd == 0 || hub[0] != hub[1])) part(*d, ax, "hub", hub[0] == hub[1] || hub[1] < 0 ? 0 : sd ? -1 : 1, [&](Reader& r, bool) {
      CarrierDef& c = m.carriers[hub[sd]]; r.num("mass", c.mass, 0.5f, 5000, "kg"); r.vec("inertia", c.inertia, 1e-3f, 5000, "kg m^2");
    });
    for (auto& l : m.links) if (mine(l.part)) part(*d, ax, l.part.name, l.part.side, [&](Reader& r, bool mirror) {
      place(r, "inner", l.a.r, origin(l.a), mirror); place(r, "outer", l.b.r, origin(l.b), mirror); r.num("stiffness", l.k, 1e4f, 1e9f, "N/m"); r.num("damping", l.c, 0, 1e6f, "N s/m"); r.num("strength", l.yield, 100, 1e7f, "N"); r.num("breakStretch", l.breakStrain, 0.01f, 1, "share of the length");
    });
    for (auto& l : m.sliders) if (mine(l.part)) part(*d, ax, l.part.name, l.part.side, [&](Reader& r, bool mirror) {
      place(r, "top", l.a.r, origin(l.a), mirror); place(r, "bottom", l.p, m.carriers[l.body].x, mirror); v3 q = l.axis; if (mirror) q.y = -q.y; if (r.vec("axis", q, -1, 1, "direction")) { if (mirror) q.y = -q.y; l.axis = norm(q); }
      r.num("stiffness", l.k, 1e4f, 1e9f, "N/m"); r.num("damping", l.c, 0, 1e6f, "N s/m"); r.num("strength", l.yield, 100, 1e7f, "N"); r.num("breakBend", l.room, 0.005f, 1, "m");
    });
    for (auto& l : m.bushes) if (mine(l.part)) part(*d, ax, l.part.name, l.part.side, [&](Reader& r, bool mirror) {
      v3 a = l.a.r; if (place(r, "at", a, origin(l.a), mirror)) { const v3 p = a + origin(l.a); l.a.r = a; l.b.r = p - origin(l.b); }
      r.vec("stiffness", l.k, 0, 1e9f, "N/m"); r.vec("damping", l.c, 0, 1e6f, "N s/m"); r.vec("turnStiffness", l.kr, 0, 1e8f, "N m/rad"); r.vec("turnDamping", l.cr, 0, 1e6f, "N m s/rad");
      r.num("strength", l.yield, 100, 1e8f, "N"); r.num("turnStrength", l.yieldTurn, 10, 1e7f, "N m"); r.num("breakShift", l.room, 0.005f, 1, "m"); r.num("breakTurn", l.roomTurn, 0.05f, 3, "rad");
    });
    for (auto& l : m.struts) if (mine(l.part)) part(*d, ax, l.part.name, l.part.side, [&](Reader& r, bool mirror) {
      const bool p = place(r, "top", l.a.r, origin(l.a), mirror), q = place(r, "bottom", l.b.r, origin(l.b), mirror); if (p || q) { l.rest = len(l.a.r + origin(l.a) - l.b.r - origin(l.b)); l.free = l.rest + 0.2f; }
      r.num("stiffness", l.k, 1e3f, 1e7f, "N/m"); r.num("stiffnessGrowth", l.k2, 0, 1e8f, "N/m^2"); r.num("bumpDamping", l.bumpLow, 0, 1e6f, "N s/m"); r.num("bumpDampingFast", l.bumpHigh, 0, 1e6f, "N s/m"); r.num("reboundDamping", l.rebLow, 0, 1e6f, "N s/m"); r.num("reboundDampingFast", l.rebHigh, 0, 1e6f, "N s/m");
      r.num("kneeSpeed", l.knee, 0.005f, 5, "m/s"); r.num("bumpTravel", l.bumpGap, 0.003f, 1, "m"); r.num("droopTravel", l.droopGap, 0.003f, 1, "m"); r.num("stopStiffness", l.kStop, 1e3f, 1e8f, "N/m"); r.num("strength", l.breakForce, 1e3f, 1e8f, "N");
    });
    for (auto& l : m.arbs) if (mine(l.part)) part(*d, ax, l.part.name, 0, [&](Reader& r, bool) {
      const auto both = [&](const char* k, Attach& left, Attach& right) { if (place(r, k, left.r, origin(left), false)) { v3 p = left.r + origin(left); p.y = -p.y; right.r = p - origin(right); } };
      r.num("stiffness", l.k, 0, 1e7f, "N/m"); both("bar", l.aL, l.aR); both("link", l.bL, l.bR);      // given for the left side
    });
    ax.finish();
  }
  g.finish();
}

void Overrides::steering() {
  if (!d || !m.steerAxles) return; Reader g(*d, at("steering"), "overrides", "steering"); char b[8];
  for (int i = 0; i < m.steerAxles; ++i) { SteerAxle& a = m.steer[i]; const char* nm = axle(a.axle, b); Reader r(*d, g.object(nm), g.path, nm); r.num("rackTravel", a.lockTravel, -0.5f, 0.5f, "m"); r.num("stiffness", a.ks, 1e4f, 1e9f, "N/m"); r.num("armLength", a.armRatio, 0.02f, 1, "m"); r.finish(); }
  g.finish();
}

namespace {
void motor(Reader& r, EngineDef& g) {
  constexpr float R = kPi / 30; r.num("inertia", g.J, 1e-3f, 50, "kg m^2"); r.num("mass", g.mass, 1, 5000, "kg"); r.num("limiter", g.limiter, 500, 30000, "rpm", R);
  if (g.kind == 1) {
    v3 f{g.fric0, g.fric1, g.fric2}; r.vec("friction", f, 0, 1000, "Nm, Nm s, Nm s^2"); g.fric0 = f.x; g.fric1 = f.y; g.fric2 = f.z;
    r.num("boostShare", g.boostShare, 0, 0.9f, "share of the torque"); r.num("boostSpeed", g.boostFrom, 200, 20000, "rpm", R); r.num("boostLag", g.spool, 0.02f, 10, "s"); r.num("heat", g.heat, 0, 10, "x normal");
  } else { r.num("power", g.power, 100, 5e6f, "W"); r.num("torque", g.maxTorque, 1, 20000, "Nm"); r.num("regeneration", g.regen, 0, 1, "share"); }
}
}  // namespace

void Overrides::drive(PowertrainDef& p) {
  if (!d || !p.engine.kind) return; char b[8];
  { Reader r(*d, at("engine"), "overrides", "engine"); motor(r, p.engine); r.num("radiator", p.coolerUA, 1, 1e5f, "W/K per sqrt(m/s)"); r.num("battery", p.battery, 0, 5e9f, "J"); r.finish(); }
  { Reader r(*d, at("gearbox"), "overrides", "gearbox"); GearboxDef& g = p.box; r.num("inertia", g.J, 1e-4f, 10, "kg m^2"); r.num("efficiency", g.eff, 0.3f, 1, "share");
    if (g.kind != 4) r.num("clutchCapacity", g.clutchCap, 5, 50000, "Nm"); if (g.kind == 1) { r.num("converterFactor", g.converterK, 1e-6f, 1, "Nm s^2"); r.num("stallRatio", g.stallRatio, 1, 4, "ratio"); } if (g.kind == 3) { r.num("lowestRatio", g.cvtMin, 0.1f, 2, "ratio"); r.num("highestRatio", g.cvtMax, 0.5f, 10, "ratio"); } r.finish(); }
  if (p.hybridMotor) { Reader r(*d, at("hybridMotor"), "overrides", "hybridMotor"); motor(r, p.hybrid); r.finish(); }
  Reader g(*d, at("driveline"), "overrides", "driveline");
  for (int i = 0; i < p.axles; ++i) {
    AxleDrive& a = p.axle[i]; const char* nm = axle(m.wheels[a.left].axle, b); Reader r(*d, g.object(nm), g.path, nm); r.num("ratio", a.ratio, 0.3f, 40, "ratio"); r.num("preload", a.preload, 0, 1e5f, "Nm");
    if (a.diff == 1 || a.diff == 5) r.num("lock", a.lock, 0, 1, "share of the torque"); if (a.diff == 2) r.num("bias", a.bias, 1, 10, "ratio"); if (a.diff == 3) r.num("viscosity", a.visc, 0, 1e5f, "Nm s");
    r.num("shaftStiffness", a.shaftK, 100, 1e7f, "N m/rad"); r.num("shaftDamping", a.shaftC, 0, 1e5f, "N m s/rad"); r.num("shaftStrength", a.shaftBreak, 10, 1e7f, "Nm"); r.finish();
  }
  if (p.axles > 1) { Reader r(*d, g.object("centre"), g.path, "centre"); r.num("capacity", p.centreCap, 0, 1e6f, "Nm"); r.num("viscosity", p.centreVisc, 0, 1e5f, "Nm s"); r.finish(); }
  g.finish();
}

void Overrides::aero() {
  if (!d) return; Reader r(*d, at("aero"), "overrides", "aero"); AeroDef& a = m.aero;
  r.num("dragArea", a.cdA, 0, 30, "m^2"); r.num("liftAreaFront", a.clFront, -20, 5, "m^2"); r.num("liftAreaRear", a.clRear, -20, 5, "m^2"); r.num("sideArea", a.csA, 0, 80, "m^2"); r.vec("centre", a.cop, -30, 30, "m"); r.finish();
}

// `heat` gets the heat capacity of every wheel's discs [J/K]: `perKg` for each kilogram that the torque can stop at the specified rate.
void Overrides::brakes(float perKg, float* heat) {
  const auto usual = [&](const WheelDef& w) { return perKg * w.brakeMax / (s.decel * kGravity * m.tires[w.tire].R0); };
  if (!d) { for (int i = 0; i < m.wheels.n; ++i) heat[i] = usual(m.wheels[i]); return; }
  Reader g(*d, at("brakes"), "overrides", "brakes"); char b[8];
  for (int i = 0; i < s.axles; ++i) {
    int k = -1; for (int w = m.wheels.n; w-- > 0;) if (m.wheels[w].axle == i) k = w; const char* nm = axle(i, b); Reader r(*d, g.object(nm), g.path, nm); float t = m.wheels[k].brakeMax, h = m.wheels[k].handbrakeMax;
    r.num("torque", t, 0, 1e5f, "Nm per wheel"); r.num("handbrakeTorque", h, 0, 1e5f, "Nm per wheel"); for (auto& w : m.wheels) if (w.axle == i) { w.brakeMax = t; w.handbrakeMax = h; }
    float c = usual(m.wheels[k]); r.num("heatCapacity", c, 0, 1e7f, "J/K per wheel"); r.finish(); for (int w = 0; w < m.wheels.n; ++w) if (m.wheels[w].axle == i) heat[w] = c;
  }
  g.finish();
}

namespace {
void nodeName(const NodeDef& n, char out[40]) { if (n.number) std::snprintf(out, 40, "%s%d", n.name, n.number); else std::snprintf(out, 40, "%s", n.name); }
}  // namespace

// Nodes by name, members by the names of their two ends: "frontRail1-frontRail2" stands for those on both sides,
// "frontPillarBase-roofFront:cross" for those from the left to the right (the windscreen).
void Overrides::frame(FrameKit& f) {
  if (!d) return; Json& j = d->j; Structure& F = m.frame; ErrorList& e = *d->e; Reader g(*d, at("frame"), "overrides", "frame"); char a[40], b[40], key[92];
  float strong = 1, stiff = 1; g.num("strength", strong, 0.05f, 20, "x default"); g.num("stiffness", stiff, 0.05f, 20, "x default");
  // ---- nodes
  { Reader r(*d, g.object("nodes"), g.path, "nodes");
    for (int i = 0; i < F.nodes.n; ++i) {
      const float y = F.nodes[i].x.y; const bool pair = i + 1 < F.nodes.n && y > 0 && F.nodes[i + 1].name == F.nodes[i].name && F.nodes[i + 1].number == F.nodes[i].number; nodeName(F.nodes[i], a);
      for (int sd = 0; sd < (pair ? 2 : 1); ++sd) part(*d, r, a, pair ? 1 - 2 * sd : 0, [&](Reader& q, bool mirror) {
        NodeDef& n = F.nodes[i + sd]; place(q, "at", n.x, {0, 0, 0}, mirror); float mass = n.own ? n.m : -1; if (q.num("mass", mass, 0.1f, 20000, "kg") && mass != n.m) { n.J *= n.J > 0 ? mass / n.m : 1; n.m = mass; n.own = 1; }
        q.num("size", n.r, 0.005f, 1, "m");
      });
      r.ns = maxi(r.ns - 1 - pair, 0); r.seen[r.ns++] = F.nodes[i].name; if (pair) ++i;      // `a` is about to change, the name stays
    }
    r.finish(); }
  // ---- members: factors on what the generator chose, or away with them
  const auto nodeAt = [&](const char* n, int side) { int one = -1; for (int i = 0; i < F.nodes.n; ++i) { nodeName(F.nodes[i], b); if (!std::strcmp(b, n)) { if (F.nodes[i].x.y * side > 0 || F.nodes[i].x.y == 0) return i; one = i; } } return one; };
  { Reader r(*d, g.object("members"), g.path, "members"); Array<uint8_t> done(F.beams.al), drop(F.beams.al); done.resize(F.beams.n); drop.resize(F.beams.n); for (int i = 0; i < F.beams.n; ++i) done[i] = drop[i] = 0;
    for (int i = 0; i < F.beams.n; ++i) if (!done[i]) {
      nodeName(F.nodes[F.beams[i].a], a); nodeName(F.nodes[F.beams[i].b], b); const auto across = [&](const BeamDef& c) { return F.nodes[c.a].x.y * F.nodes[c.b].x.y < 0; }; const bool cross = across(F.beams[i]) && F.beams[i].b != F.beams[i].a + 1; const char* to = cross ? ":cross" : "";
      std::snprintf(key, sizeof key, "%s-%s%s", a, b, to); int o = j.find(r.obj, key); char back[92]; std::snprintf(back, sizeof back, "%s-%s%s", b, a, to); if (o < 0 && (o = j.find(r.obj, back)) >= 0) std::memcpy(key, back, sizeof key);
      if (o >= 0) { j.n[o].used = true; if (j.n[o].type != Json::kObject) { e.add("%s.%s: expected an object { } (line %d)", r.path, key, j.n[o].line); o = -1; } }
      const float tear0 = F.beams[i].breakStrain; float S = 1, K = 1, tear = tear0; int away = 0; Reader q(*d, o, r.path, key); q.num("strength", S, 0.01f, 100, "x default"); q.num("stiffness", K, 0.01f, 100, "x default"); q.num("tearStretch", tear, 0.01f, 5, "share of the length"); if (o >= 0) { const bool w = d->write; const int z = j.find(o, "remove"); d->write = w && z >= 0 && j.n[z].num != 0; q.flag("remove", away); d->write = w; } q.finish();
      const NodeDef &na = F.nodes[F.beams[i].a], &nb = F.nodes[F.beams[i].b];
      for (int k = i; k < F.beams.n; ++k) {
        BeamDef& c = F.beams[k]; const NodeDef &p = F.nodes[c.a], &t = F.nodes[c.b]; const auto same = [](const NodeDef& u, const NodeDef& v) { return u.name == v.name && u.number == v.number; };
        if (!((same(p, na) && same(t, nb)) || (same(p, nb) && same(t, na))) || (across(c) && c.b != c.a + 1) != cross) continue;
        done[k] = 1; drop[k] = (uint8_t)away; const float x = S * (c.joint ? 1 : strong), y = K * (c.joint ? 1 : stiff); if (tear != tear0) c.breakStrain = tear;
        if (x != 1) { c.Nt *= x; c.Nc *= x; c.T *= x; c.My *= x; c.Mz *= x; c.breakForce *= x; }
        if (y != 1) { float* v = &c.k.a; for (size_t z = 0; z < sizeof c.k / sizeof(float); ++z) v[z] *= y; }
      }
    }
    for (int c = r.obj >= 0 ? j.n[r.obj].child : -1; c >= 0; c = j.n[c].next) if (!j.n[c].used) { e.add("%s.%s: there is no member between these two; sh_vehicle_describe() lists them all (line %d)", r.path, j.str(j.n[c].key), j.n[c].line); j.n[c].used = true; }
    r.finish(); int n = 0; for (int i = 0; i < F.beams.n; ++i) if (!drop[i]) F.beams[n++] = F.beams[i]; F.beams.n = n; }
  // ---- more members, a roll cage for example. One that starts at the side is built on both sides.
  if (const int o = g.get("add"); o >= 0) {
    if (j.n[o].type != Json::kArray) e.add("overrides.frame.add: expected a list of members (line %d)", j.n[o].line);
    else for (int c = j.n[o].child, i = 0; c >= 0; c = j.n[c].next, ++i) {
      if (j.n[c].type != Json::kObject) { e.add("overrides.frame.add[%d]: expected an object { } (line %d)", i, j.n[c].line); continue; }
      const bool w = d->write; d->write = false; Reader r(*d, c, ""); std::snprintf(r.path, sizeof r.path, "overrides.frame.add[%d]", i); char p[40] = "", t[40] = ""; float tube = 0, high = 0.05f, wide = 0.05f, wall = 0.002f, yield = 350e6f; int cross = 0;
      r.text("from", p, sizeof p); r.text("to", t, sizeof t); r.num("tube", tube, 0.01f, 0.4f, "m"); r.num("height", high, 0.01f, 0.6f, "m"); r.num("width", wide, 0.01f, 0.6f, "m"); r.num("wall", wall, 0.0004f, 0.05f, "m"); r.num("yield", yield, 5e7f, 2e9f, "Pa"); r.flag("cross", cross); r.finish(); d->write = w;
      const int from = nodeAt(p, 1), to = nodeAt(t, cross ? -1 : 1); if (from < 0 || to < 0 || from == to) { e.add("overrides.frame.add[%d]: \"%s\" and \"%s\" have to be the names of two different nodes; sh_vehicle_describe() lists them all (line %d)", i, p, t, j.n[c].line); continue; }
      if (2 * wall >= (tube > 0 ? tube : minf(high, wide))) { e.add("overrides.frame.add[%d].wall: %g m is more than half of the section (line %d)", i, wall, j.n[c].line); continue; }
      const Sec q = tube > 0 ? tubeSec(tube, wall) : boxSec(high, wide, wall); f.beam(from, to, q, yield);
      if (const int l = nodeAt(p, -1), n = nodeAt(t, cross ? 1 : -1); (l != from || n != to) && !(l == to && n == from)) f.beam(l, n, q, yield);
      if (d->write) { if (i == 0) { d->item("add"); d->put("["); d->empty = true; } d->item(nullptr); d->put("{ \"from\": \""); d->put(p); d->put("\", \"to\": \""); d->put(t); d->put("\""); const struct { const char* k; float v; } v[5] = {{"tube", tube}, {"height", high}, {"width", wide}, {"wall", wall}, {"yield", yield}};
        for (int z = 0; z < 5; ++z) if (z == 0 ? tube > 0 : z < 3 ? tube <= 0 : true) { d->item(v[z].k); d->number(v[z].v, [](double x, const void* y) { return (float)x == *(const float*)y; }, &v[z].v); } if (cross) { d->item("cross"); d->put("true"); } d->put(" }"); if (j.n[c].next < 0) { d->put(" ]"); d->empty = false; } }
    }
  }
  g.finish();
}

}  // namespace sh
