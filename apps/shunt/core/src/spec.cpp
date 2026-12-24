#include "reader.h"
#include "tracks.h"
#include <cstdarg>
#include <cstdio>

namespace sh {

void ErrorList::add(const char* fmt, ...) {
  ++count; if (len >= cap - 2) return;
  va_list a; va_start(a, fmt); int n = std::vsnprintf(buf + len, (size_t)(cap - len), fmt, a); va_end(a);
  len = mini(len + maxi(n, 0), cap - 2); buf[len++] = '\n'; buf[len] = 0;
}

namespace {
#define N(a) (int)(sizeof(a) / sizeof((a)[0]))
const Choice kSusp[] = {{"macpherson", kMacPherson}, {"double-wishbone", kDoubleWishbone}, {"multilink", kMultilink}, {"trailing-arm", kTrailingArm}, {"torsion-beam", kTorsionBeam}, {"solid-links", kSolidLinks}, {"solid-leaf", kLeaf}, {"fork", kFork}, {"rigid", kRigid}};
const Choice kStyle[] = {{"sedan", kSedan}, {"hatchback", kHatch}, {"coupe", kCoupe}, {"suv", kSuv}, {"pickup", kPickup}, {"van", kVan}, {"bus", kBus}, {"truck", kTruck}, {"buggy", kBuggy}, {"kart", kKartBody}, {"motorcycle", kMotorcycle}, {"trailer", kTrailer}, {"tracked", kTracked}};
const Choice kHitch[] = {{"none", 0}, {"ball", 1}, {"fifth-wheel", 2}};
const Choice kEngine[] = {{"petrol", 1}, {"diesel", 3}, {"electric", 2}, {"none", 0}};
const Choice kLayout[] = {{"transverse", 1}, {"longitudinal", 0}};
const Choice kPos[] = {{"front", 0}, {"mid", 1}, {"rear", 2}};
const Choice kBoxK[] = {{"manual", 0}, {"automatic", 1}, {"dual-clutch", 2}, {"cvt", 3}, {"direct", 4}};
const Choice kDrive[] = {{"fwd", 0}, {"rwd", 1}, {"awd", 2}};
const Choice kDiffK[] = {{"open", 0}, {"clutch", 1}, {"helical", 2}, {"viscous", 3}, {"locked", 4}, {"active", 5}};
const Choice kCentreK[] = {{"rigid", 0}, {"open", 1}, {"clutch", 2}, {"viscous", 3}};
const Choice kCompound[] = {{"eco", 0}, {"touring", 1}, {"sport", 2}, {"semi-slick", 3}, {"slick", 4}, {"off-road", 5}, {"all-terrain", 6}, {"winter", 7}, {"truck", 8}, {"motorcycle", 9}, {"kart", 10}};

void readAxle(Doc& doc, int o, const char* name, AxleSpec& a, bool multi, bool inList = false) {
  Reader r(doc, o, "", inList ? nullptr : name); if (inList) std::snprintf(r.path, sizeof r.path, "%s", name); ErrorList& e = r.e;
  if (multi) r.num("x", a.x, -20, 5, "m");
  r.num("track", a.track, 0, 3, "m");
  r.choice("suspension", a.susp, kSusp, N(kSusp));
  r.num("frequency", a.frequency, 0.6f, 8, "Hz"); r.num("damping", a.damping, 0.05f, 2, "of critical");
  r.num("bump", a.bump, 0.01f, 0.6f, "m"); r.num("droop", a.droop, 0.01f, 0.6f, "m"); r.num("antiRoll", a.antiRoll, 0, 5e5f, "N/m");
  r.num("camber", a.camber, -8, 8, "deg"); r.num("toe", a.toe, -3, 3, "deg");
  if (r.text("tire", a.tire, sizeof a.tire)) { TireDef t; if (!tireFromSize(a.tire, "touring", 230, t)) e.add("%s.tire: \"%s\" is not a tire size; write width/aspectRrim, for example \"225/45R17\"", name, a.tire); }
  int ci = 1; for (const Choice& c : kCompound) if (!std::strcmp(c.name, a.compound)) ci = c.value;
  if (r.choice("compound", ci, kCompound, N(kCompound))) std::snprintf(a.compound, sizeof a.compound, "%s", kCompound[ci].name);
  r.num("pressure", a.pressure, 40, 1000, "kPa"); r.flag("steer", a.steer); r.num("steerRatio", a.steerRatio, -1, 1, "of the front lock");
  r.flag("brakes", a.brakes); r.flag("handbrake", a.handbrake); r.flag("dual", a.dual); r.num("load", a.load, 0, 1, "share"); r.flag("air", a.air);
  r.finish();
}
}  // namespace

bool parseSpec(const Allocator& al, const char* js, size_t len, Spec& s, ErrorList& e, Doc* keep) {
  Doc own(al); Doc& doc = keep ? *keep : own; Json& j = doc.j; doc.e = &e; s.doc = keep;
  if (!j.parse(js, len)) { e.add("%s", j.err); return false; }
  if (j.n[0].type != Json::kObject) { e.add("a vehicle file must be one object { }"); return false; }
  Reader r(doc, 0, "");
  char fmt[32] = "shunt-vehicle/1"; r.text("format", fmt, sizeof fmt);
  if (std::strcmp(fmt, "shunt-vehicle/1")) e.add("format: \"%s\" is not supported, expected \"shunt-vehicle/1\"", fmt);
  r.text("name", s.name, sizeof s.name);
  r.choice("style", s.style, kStyle, N(kStyle));
  // Style sets the defaults a developer would expect; anything written wins.
  AxleSpec& F = s.axle[0]; AxleSpec& R = s.axle[1];
  F.steer = 1; R.handbrake = 1; R.susp = kMultilink; R.toe = 0.1f; R.camber = -1.2f; F.steerRatio = 1; R.steerRatio = 0;
  if (s.style == kHatch) { s.length = 4.25f; R.susp = kTorsionBeam; s.front = 0.61f; }
  if (s.style == kSuv) { s.height = 1.7f; s.cgHeight = 0.66f; s.clearance = 0.2f; s.mass = 1900; }
  if (s.style == kPickup) { s.length = 5.8f; s.wheelbase = 3.6f; s.width = 2.0f; s.height = 1.9f; s.mass = 2250; s.cgHeight = 0.72f; s.clearance = 0.23f; F.susp = kDoubleWishbone; R.susp = kLeaf; s.transverse = 0; s.drive = 1; }
  if (s.style == kKartBody) { s.length = 1.85f; s.width = 1.35f; s.height = 0.6f; s.wheelbase = 1.05f; s.frontOverhang = 0.35f; s.mass = 165; s.cgHeight = 0.24f; s.clearance = 0.04f; F.susp = R.susp = kRigid; }
  if (s.style == kBuggy) { s.length = 3.35f; s.width = 1.95f; s.height = 1.55f; s.wheelbase = 2.45f; s.frontOverhang = 0.42f; s.mass = 780; s.cgHeight = 0.56f; s.clearance = 0.30f; s.front = 0.42f; F.susp = kDoubleWishbone; R.susp = kTrailingArm; F.track = R.track = 1.65f; s.position = 2; s.drive = 1; }
  if (s.style == kMotorcycle) {
    s.length = 2.08f; s.width = 0.78f; s.height = 1.62f; s.wheelbase = 1.44f; s.frontOverhang = 0.32f; s.mass = 275; s.cgHeight = 0.66f; s.clearance = 0.16f; s.front = 0.50f; s.position = 1; s.drive = 1; s.decel = 1.0f; s.steerLock = 32;
    F.susp = kFork; R.susp = kTrailingArm; F.track = R.track = 0; F.camber = R.camber = F.toe = R.toe = 0; R.handbrake = 0; F.frequency = 1.9f; R.frequency = 2.1f; F.bump = R.bump = 0.075f; F.droop = R.droop = 0.045f;
    std::snprintf(F.tire, sizeof F.tire, "120/70R17"); std::snprintf(R.tire, sizeof R.tire, "180/55R17"); std::snprintf(F.compound, sizeof F.compound, "motorcycle"); std::snprintf(R.compound, sizeof R.compound, "motorcycle"); F.pressure = 250; R.pressure = 290;
  }
  const bool heavy = s.style == kTruck || s.style == kBus || s.style == kTrailer;
  if (heavy) {
    s.width = 2.55f; s.transverse = 0; s.drive = 1; s.steerLock = 42; s.steerRatio = 20; s.cd = 0.6f; s.turbo = 1; s.decel = 0.85f; s.bias = -1; s.position = s.style == kBus ? 2 : 0; if (s.style == kTrailer) s.engineKind = 0;
    for (AxleSpec& a : s.axle) { a.susp = kSolidLinks; a.air = 1; a.track = 2.05f; a.frequency = 1.35f; a.damping = 0.28f; a.bump = 0.10f; a.droop = 0.10f; a.camber = a.toe = 0; a.pressure = 850; a.handbrake = 1; a.dual = 1; a.steer = 0; a.steerRatio = 0; std::snprintf(a.tire, sizeof a.tire, "295/80R22.5"); std::snprintf(a.compound, sizeof a.compound, "truck"); }
    if (s.style != kTrailer) { F.susp = kLeaf; F.air = 0; F.dual = 0; F.steer = 1; F.steerRatio = 1; F.handbrake = 0; std::snprintf(F.tire, sizeof F.tire, "315/80R22.5"); }
  }
  if (s.style == kTruck) { s.length = 6.95f; s.height = 3.75f; s.wheelbase = 3.75f; s.frontOverhang = 1.42f; s.mass = 8400; s.cgHeight = 1.02f; s.clearance = 0.32f; s.front = 0.60f; s.hitch.type = 2; s.hitch.x = -3.35f; s.hitch.z = 1.22f; s.hitch.load = 8000; }
  if (s.style == kBus) { s.length = 12.0f; s.height = 3.05f; s.wheelbase = 5.95f; s.frontOverhang = 2.72f; s.mass = 13500; s.cgHeight = 1.15f; s.clearance = 0.30f; s.front = 0.36f; F.susp = kSolidLinks; F.air = 1; }
  if (s.style == kTrailer) { s.length = 13.6f; s.height = 4.0f; s.wheelbase = 1.31f; s.frontOverhang = 9.4f; s.mass = 15000; s.cgHeight = 1.75f; s.clearance = 1.0f; s.axles = 2; s.drawbar.type = 2; s.drawbar.x = 7.8f; s.drawbar.z = 1.22f; s.drawbar.load = 0.36f; }
  if (s.style == kTracked) {
    s.length = 4.86f; s.width = 2.69f; s.height = 2.2f; s.frontOverhang = 0.35f; s.mass = 12300; s.cgHeight = 0.95f; s.clearance = 0.41f; s.front = 0.5f; s.transverse = 0; s.cd = 1.0f; s.liftF = s.liftR = 0; s.decel = 0.56f;
    s.diesel = s.turbo = 1; s.power = 205e3f; s.torque = 850; s.redline = 2800; s.idle = 650; s.box = 1; s.gears = 4; const float g[4] = {4.0f, 2.5f, 1.57f, 1.0f}; for (int i = 0; i < 4; ++i) s.ratio[i] = g[i]; s.reverse = 4.0f; s.shiftTime = 0.8f;
  }
  int o;
  r.num("mass", s.mass, 50, 80000, "kg");
  if (r.wants(o = r.object("dimensions"))) {
    Reader d(doc, o, "", "dimensions");
    d.num("length", s.length, 0.8f, 25, "m"); d.num("width", s.width, 0.3f, 3, "m"); d.num("height", s.height, 0.3f, 4.5f, "m");
    d.num("wheelbase", s.wheelbase, 0.6f, 16, "m"); d.num("frontOverhang", s.frontOverhang, 0, 16, "m"); d.pair("track", F.track, R.track, 0, 3, "m");
    d.num("clearance", s.clearance, 0.02f, 1, "m"); d.finish();
  }
  if (r.wants(o = r.object("weight"))) {
    Reader d(doc, o, "", "weight"); d.num("front", s.front, 0.05f, 0.95f, "share"); d.num("cgHeight", s.cgHeight, 0.1f, 3, "m");
    d.num("rollInertia", s.inertiaScale[0], 0.3f, 3, "x default"); d.num("pitchInertia", s.inertiaScale[1], 0.3f, 3, "x default"); d.num("yawInertia", s.inertiaScale[2], 0.3f, 3, "x default"); d.finish(); }
  R.x = -s.wheelbase;
  const bool many = j.find(0, "axles") >= 0, belts = s.style == kTracked;
  if (belts) for (const char* k : {"front", "rear", "axles"}) if (const int at = r.get(k); at >= 0) e.add("%s: a tracked vehicle has no axles; describe its road wheels under \"tracks\" (line %d)", k, j.n[at].line);
  if (r.wants(o = r.object("tracks")) && (belts || o >= 0)) { if (belts) tracksRead(doc, o, s); else e.add("tracks: only a vehicle of style \"tracked\" has them (line %d)", j.n[o].line); }
  if (belts) layTracks(s); else {
  if ((o = r.object("front")) >= 0 || (r.wants(o) && !many)) readAxle(doc, o, "front", F, false);
  if ((o = r.object("rear")) >= 0 || (r.wants(o) && !many)) readAxle(doc, o, "rear", R, false);
  if ((o = r.get("axles")) >= 0) {                           // more than two axles, or trailers: a list from the front
    if (j.n[o].type != Json::kArray || j.n[o].count < 1 || j.n[o].count > 8) e.add("axles: expected a list of 1 to 8 axles (line %d)", j.n[o].line);
    else {
      s.axles = j.n[o].count; int i = 0; if (doc.write) { doc.item("axles"); doc.put("["); doc.empty = true; }
      for (int c = j.n[o].child; c >= 0; c = j.n[c].next, ++i) {
        char nm[16]; std::snprintf(nm, sizeof nm, "axles[%d]", i); if (i > 1) { const float x = s.axle[i - 1].x; s.axle[i] = s.axle[i - 1]; s.axle[i].x = x - 1.3f; }
        if (j.n[c].type != Json::kObject) { e.add("%s: expected an object { } (line %d)", nm, j.n[c].line); break; }
        if (doc.write && i) doc.put(","); readAxle(doc, c, nm, s.axle[i], true, true);
        if (i == 0 && s.axle[0].x != 0) e.add("axles[0].x: the front axle is at 0; all other places are measured from it");
        if (i > 0 && s.axle[i].x >= s.axle[i - 1].x) e.add("%s.x: axles go from front to rear, so x has to be below %g", nm, s.axle[i - 1].x);
      }
      if (doc.write) doc.put(" ]");
      s.wheelbase = s.axles > 1 ? -s.axle[1].x : 1.0f; if (s.axles == 1) s.axle[1] = s.axle[0];
    }
  }
  }
  auto coupling = [&](const char* k, HitchSpec& h, float lo, float hi, float most, const char* unit) {
    if ((o = r.object(k)) < 0 && !(h.type && r.wants(o)) && !doc.listen) return;
    Reader d(doc, o, "", k); if (!h.type) h.type = 1; d.choice("type", h.type, kHitch, N(kHitch)); d.num("x", h.x, lo, hi, "m"); d.num("z", h.z, 0.1f, 2, "m"); d.num("load", h.load, 0, most, unit); d.num("strength", h.strength, 1e3f, 1e7f, "N"); d.finish();
  };
  if (j.find(r.obj, "hitch") >= 0 && !s.hitch.type) { s.hitch.x = s.frontOverhang - s.length - 0.11f; s.hitch.z = 0.44f; }      // a tow ball behind the bumper
  coupling("hitch", s.hitch, -20, 1, 30000, "kg"); coupling("drawbar", s.drawbar, 0.5f, 16, 0.9f, "share");
  if (r.wants(o = r.object("engine"))) {
    Reader d(doc, o, "", "engine"); int k = o >= 0 ? 1 : s.diesel ? 3 : s.engineKind; d.choice("type", k, kEngine, N(kEngine)); s.engineKind = k == 3 ? 1 : k; s.diesel = k == 3;
    if (o >= 0 && k == 3) { s.redline = 4600; s.idle = 750; s.turbo = 1; } if (o >= 0 && k == 2) { s.redline = 15000; s.idle = 0; s.box = 4; s.gears = 1; s.ratio[0] = 1; s.battery = 60 * 3.6e6f; }
    d.num("power", s.power, 1, 2000, "kW", 1000); d.num("torque", s.torque, 5, 5000, "Nm"); d.num("redline", s.redline, 1000, 25000, "rpm"); d.num("idle", s.idle, 0, 3000, "rpm");
    if (d.curve("torqueCurve", s.curve, s.curveN, 24, 0, 25000, 0, 5000, "[rpm, Nm]")) {   // the curve decides, unless power or torque are given too
      float T = 0, P = 0; for (int i = 0; i < s.curveN; ++i) { T = maxf(T, s.curve[i][1]); P = maxf(P, s.curve[i][1] * s.curve[i][0] * (kPi / 30)); }
      if (j.find(o, "torque") < 0) s.torque = maxf(T, 5.0f); if (j.find(o, "power") < 0) s.power = maxf(P, 1e3f); if (j.find(o, "redline") < 0) s.redline = clampf(s.curve[s.curveN - 1][0], 1000, 25000);
    }
    d.flag("turbo", s.turbo);
    if (o >= 0 && s.engineKind && !s.curveN) {                   // peak power comes shortly before the redline, where the torque has to be enough for it
      const float wp = s.redline * (kPi / 30) * (s.diesel ? 0.88f : 0.90f), typical = s.engineKind == 2 ? 2.5f : s.diesel ? 1.35f : s.turbo ? 1.3f : 1.12f; const bool P = j.find(o, "power") >= 0, T = j.find(o, "torque") >= 0;
      if (P && !T) s.torque = typical * s.power / wp; else if (T && !P) s.power = s.torque * wp / typical;
      else if (P && T && s.torque * wp < 0.97f * s.power) e.add("engine.torque: %.0f Nm cannot make %.0f kW below the redline of %.0f rpm; give at least %.0f Nm, a redline of at least %.0f rpm, or leave torque out", s.torque, s.power / 1000, s.redline, std::ceil(s.power / wp), std::ceil(s.redline * s.power / (s.torque * wp) / 100) * 100);
    }
    d.choice("layout", s.transverse, kLayout, N(kLayout)); d.choice("position", s.position, kPos, N(kPos));
    d.num("battery", s.battery, 0, 400, "kWh", 3.6e6f); d.num("hybridPower", s.hybridPower, 0, 1000, "kW", 1000); d.finish();
  }
  if (r.wants(o = r.object("gearbox"))) {
    Reader d(doc, o, "", "gearbox"); d.choice("type", s.box, kBoxK, N(kBoxK));
    if (d.numbers("gears", s.ratio, s.gears, kMaxGears, 0.1f, 30, "ratio")) for (int i = 1; i < s.gears; ++i) if (s.ratio[i] >= s.ratio[i - 1]) e.add("gearbox.gears: ratios must get smaller from first gear to top (gear %d)", i + 1);
    d.num("reverse", s.reverse, 0.5f, 30, "ratio"); d.num("final", s.final, 0.5f, 30, "ratio"); d.num("shiftTime", s.shiftTime, 0.02f, 2, "s"); d.finish();
  }
  r.choice("drive", s.drive, kDrive, N(kDrive));
  if (r.wants(o = r.object("differentials"))) {
    Reader d(doc, o, "", "differentials"); d.choice("front", s.diffF, kDiffK, N(kDiffK)); d.choice("rear", s.diffR, kDiffK, N(kDiffK)); d.choice("centre", s.centre, kCentreK, N(kCentreK)); d.num("centreSplit", s.centreSplit, 0.05f, 0.95f, "front share"); d.finish(); }
  if (r.wants(o = r.object("brakes"))) {
    Reader d(doc, o, "", "brakes"); d.num("capacity", s.decel, 0.2f, 4, "g"); d.num("bias", s.bias, 0.2f, 0.95f, "front share"); d.finish(); }
  if (r.wants(o = r.object("aero"))) {
    Reader d(doc, o, "", "aero"); d.num("cd", s.cd, 0.1f, 2, "-"); d.num("area", s.area, 0.2f, 12, "m^2"); d.pair("lift", s.liftF, s.liftR, -4, 1, "Cl"); d.finish(); }
  if (r.wants(o = r.object("steering"))) {
    Reader d(doc, o, "", "steering"); d.num("lock", s.steerLock, 5, 60, "deg"); d.num("ratio", s.steerRatio, 1, 40, "ratio"); d.num("rake", s.rake, 5, 45, "deg"); d.finish(); }
  if (r.wants(o = r.object("body")) && (s.style <= kVan || o >= 0)) {
    if (s.style > kVan) e.add("body: this style of vehicle has no body outline to set (line %d)", j.n[o].line);
    BodySpec& b = s.body; bodyDefaults(s); Reader d(doc, o, "", "body"); const float f = s.frontOverhang, l = f - s.length, w = 0.5f * s.width;
    d.num("cowl", b.cowl, l, f, "m"); d.num("roofFront", b.roofFront, l, f, "m"); d.num("roofRear", b.roofRear, l, f, "m"); d.num("deck", b.deck, l, f, "m"); d.num("beltWidth", b.beltWidth, 0.5f * w, w, "m"); d.num("roofWidth", b.roofWidth, 0.3f * w, w, "m");
    if (d.numbers("doors", b.door, b.cuts, 3, l, f, "m") && b.cuts < 2) e.add("body.doors: give the front and the rear gap of the door, and a third for a second door behind it");
    d.curve("belt", b.belt, b.belts, 8, l - 0.01f, f + 0.01f, 0.1f, s.height, "m"); d.finish();
    if (!(b.cowl > b.roofFront && b.roofFront > b.roofRear && b.roofRear >= b.deck - 1.5f)) e.add("body: cowl, roofFront and roofRear have to follow each other from front to rear");
  }
  if (r.wants(o = r.object("overrides"))) doc.over = o;
  if (o >= 0 && !keep) e.add("overrides: cannot be read here");
  const bool w = doc.write; doc.write = false; r.finish(); doc.write = w;      // "overrides" is still to be written, by the generator
  if (belts && s.engineKind == 2) e.add("engine.type: the steering of a tracked vehicle takes its power from a running engine; choose \"petrol\" or \"diesel\"");
  const float last = -s.axle[maxi(s.axles - 1, 1)].x; if (last > 0 && s.axles > 1 && s.length < last + s.frontOverhang * 0.98f && s.axles > 2) e.add("dimensions.length: %g m is shorter than the distance from the nose to the last axle (%g m)", s.length, last + s.frontOverhang);
  if (s.style == kTrailer && !s.drawbar.type) e.add("drawbar: a trailer needs one, for example { \"type\": \"ball\", \"x\": 3.2, \"z\": 0.45, \"load\": 0.07 }");
  if (s.length < s.wheelbase + s.frontOverhang) e.add("dimensions.length: %g m is shorter than wheelbase + frontOverhang (%g m); make it at least %g", s.length, s.wheelbase + s.frontOverhang, s.wheelbase + s.frontOverhang + 0.2f);
  if (s.cgHeight > s.height) e.add("weight.cgHeight: %g m is above the roof (%g m)", s.cgHeight, s.height);
  return e.count == 0;
}

}  // namespace sh
