#include "spec.h"
#include "json.h"
#include <cstdarg>
#include <cstdio>

namespace sh {

void ErrorList::add(const char* fmt, ...) {
  ++count; if (len >= cap - 2) return;
  va_list a; va_start(a, fmt); int n = std::vsnprintf(buf + len, (size_t)(cap - len), fmt, a); va_end(a);
  len = mini(len + maxi(n, 0), cap - 2); buf[len++] = '\n'; buf[len] = 0;
}

namespace {
struct Choice { const char* name; int value; };
// Reads fields of one object, checks ranges, and flags names it never asked for.
struct Reader {
  Json& j; ErrorList& e; int obj; char path[64];
  const char* seen[40]; int ns = 0;
  Reader(Json& j_, ErrorList& e_, int o, const char* p) : j(j_), e(e_), obj(o) { std::snprintf(path, sizeof path, "%s", p); }
  int get(const char* k) { if (ns < 40) seen[ns++] = k; int c = j.find(obj, k); if (c >= 0) j.n[c].used = true; return c; }
  const char* dot() const { return path[0] ? "." : ""; }
  bool num(const char* k, float& v, float lo, float hi, const char* unit, float scale = 1) {
    int c = get(k); if (c < 0) return false;
    if (j.n[c].type != Json::kNumber) { e.add("%s%s%s: expected a number in %s (line %d)", path, dot(), k, unit, j.n[c].line); return false; }
    double x = j.n[c].num;
    if (!(x >= lo && x <= hi)) { e.add("%s%s%s: %g %s is outside the usable range %g to %g (line %d)", path, dot(), k, x, unit, lo, hi, j.n[c].line); return false; }
    v = (float)(x * scale); return true;
  }
  bool flag(const char* k, int& v) {
    int c = get(k); if (c < 0) return false;
    if (j.n[c].type != Json::kBool) { e.add("%s%s%s: expected true or false (line %d)", path, dot(), k, j.n[c].line); return false; }
    v = j.n[c].num != 0; return true;
  }
  bool text(const char* k, char* out, int cap) {
    int c = get(k); if (c < 0) return false;
    if (j.n[c].type != Json::kString) { e.add("%s%s%s: expected text in quotes (line %d)", path, dot(), k, j.n[c].line); return false; }
    std::snprintf(out, (size_t)cap, "%s", j.str(j.n[c].str)); return true;
  }
  bool choice(const char* k, int& v, const Choice* ch, int n) {
    int c = get(k); if (c < 0) return false;
    const char* s = j.n[c].type == Json::kString ? j.str(j.n[c].str) : "";
    for (int i = 0; i < n; ++i) if (!std::strcmp(s, ch[i].name)) { v = ch[i].value; return true; }
    int best = 0, bd = 99; char all[256]; int l = 0;
    for (int i = 0; i < n; ++i) { int d = editDistance(s, ch[i].name); if (d < bd) { bd = d; best = i; } l += std::snprintf(all + l, sizeof all - (size_t)l, "%s%s", i ? ", " : "", ch[i].name); if (l > 230) break; }
    if (bd <= 3 && s[0]) e.add("%s%s%s: \"%s\" is not known, did you mean \"%s\"? (line %d)", path, dot(), k, s, ch[best].name, j.n[c].line);
    else e.add("%s%s%s: \"%s\" is not known; use one of: %s (line %d)", path, dot(), k, s, all, j.n[c].line);
    return false;
  }
  bool pair(const char* k, float& a, float& b, float lo, float hi, const char* unit, float scale = 1) {   // number or [front, rear]
    int c = get(k); if (c < 0) return false;
    if (j.n[c].type == Json::kNumber) { bool ok = num(k, a, lo, hi, unit, scale); --ns; b = a; return ok; }
    if (j.n[c].type != Json::kArray || j.n[c].count != 2) { e.add("%s%s%s: expected one number or [front, rear] in %s (line %d)", path, dot(), k, unit, j.n[c].line); return false; }
    int x = j.n[c].child, y = j.n[x].next; double p = j.n[x].num, q = j.n[y].num;
    if (!(p >= lo && p <= hi && q >= lo && q <= hi)) { e.add("%s%s%s: values must be between %g and %g %s (line %d)", path, dot(), k, lo, hi, unit, j.n[c].line); return false; }
    a = (float)(p * scale); b = (float)(q * scale); return true;
  }
  int object(const char* k) { int c = get(k); if (c >= 0 && j.n[c].type != Json::kObject) { e.add("%s%s%s: expected an object { } (line %d)", path, dot(), k, j.n[c].line); return -1; } return c; }
  void finish() {
    if (obj < 0) return;
    for (int c = j.n[obj].child; c >= 0; c = j.n[c].next) if (!j.n[c].used) {
      const char* k = j.str(j.n[c].key); if (k[0] == '$' || !std::strcmp(k, "comment")) continue;
      int best = -1, bd = 99; for (int i = 0; i < ns; ++i) { int d = editDistance(k, seen[i]); if (d < bd) { bd = d; best = i; } }
      if (best >= 0 && bd <= 3) e.add("%s%s%s: unknown field, did you mean \"%s\"? (line %d)", path, dot(), k, seen[best], j.n[c].line);
      else e.add("%s%s%s: unknown field (line %d); see schema/vehicle.schema.json", path, dot(), k, j.n[c].line);
    }
  }
};
#define N(a) (int)(sizeof(a) / sizeof((a)[0]))
const Choice kSusp[] = {{"macpherson", kMacPherson}, {"double-wishbone", kDoubleWishbone}, {"multilink", kMultilink}, {"trailing-arm", kTrailingArm}, {"torsion-beam", kTorsionBeam}, {"solid-links", kSolidLinks}, {"solid-leaf", kLeaf}, {"rigid", kRigid}};
const Choice kStyle[] = {{"sedan", kSedan}, {"hatchback", kHatch}, {"coupe", kCoupe}, {"suv", kSuv}, {"pickup", kPickup}, {"van", kVan}, {"bus", kBus}, {"truck", kTruck}, {"buggy", kBuggy}, {"kart", kKartBody}, {"motorcycle", kMotorcycle}, {"trailer", kTrailer}};
const Choice kEngine[] = {{"petrol", 1}, {"diesel", 3}, {"electric", 2}, {"none", 0}};
const Choice kLayout[] = {{"transverse", 1}, {"longitudinal", 0}};
const Choice kPos[] = {{"front", 0}, {"mid", 1}, {"rear", 2}};
const Choice kBoxK[] = {{"manual", 0}, {"automatic", 1}, {"dual-clutch", 2}, {"cvt", 3}, {"direct", 4}};
const Choice kDrive[] = {{"fwd", 0}, {"rwd", 1}, {"awd", 2}};
const Choice kDiffK[] = {{"open", 0}, {"clutch", 1}, {"helical", 2}, {"viscous", 3}, {"locked", 4}, {"active", 5}};
const Choice kCentreK[] = {{"rigid", 0}, {"open", 1}, {"clutch", 2}, {"viscous", 3}};
const Choice kCompound[] = {{"eco", 0}, {"touring", 1}, {"sport", 2}, {"semi-slick", 3}, {"slick", 4}, {"off-road", 5}, {"all-terrain", 6}, {"winter", 7}, {"truck", 8}, {"motorcycle", 9}, {"kart", 10}};

void readAxle(Json& j, ErrorList& e, int o, const char* name, AxleSpec& a, bool multi) {
  Reader r(j, e, o, name);
  if (multi) r.num("x", a.x, -20, 5, "m");
  r.num("track", a.track, 0, 3, "m");
  r.choice("suspension", a.susp, kSusp, N(kSusp));
  r.num("frequency", a.frequency, 0.6f, 8, "Hz"); r.num("damping", a.damping, 0.05f, 2, "of critical");
  r.num("bump", a.bump, 0.01f, 0.6f, "m"); r.num("droop", a.droop, 0.01f, 0.6f, "m"); r.num("antiRoll", a.antiRoll, 0, 5e5f, "N/m");
  r.num("camber", a.camber, -8, 8, "deg"); r.num("toe", a.toe, -3, 3, "deg");
  if (r.text("tire", a.tire, sizeof a.tire)) { TireDef t; if (!tireFromSize(a.tire, "touring", 230, t)) e.add("%s.tire: \"%s\" is not a tire size; write width/aspectRrim, for example \"225/45R17\"", name, a.tire); }
  int ci = 1; if (r.choice("compound", ci, kCompound, N(kCompound))) std::snprintf(a.compound, sizeof a.compound, "%s", kCompound[ci].name);
  r.num("pressure", a.pressure, 40, 1000, "kPa"); r.flag("steer", a.steer); r.num("steerRatio", a.steerRatio, -1, 1, "of the front lock");
  r.flag("brakes", a.brakes); r.flag("handbrake", a.handbrake); r.flag("dual", a.dual); r.num("load", a.load, 0, 1, "share");
  r.finish();
}
}  // namespace

bool parseSpec(const Allocator& al, const char* js, size_t len, Spec& s, ErrorList& e) {
  Json j(al);
  if (!j.parse(js, len)) { e.add("%s", j.err); return false; }
  if (j.n[0].type != Json::kObject) { e.add("a vehicle file must be one object { }"); return false; }
  Reader r(j, e, 0, "");
  char fmt[32] = ""; r.text("format", fmt, sizeof fmt);
  if (fmt[0] && std::strcmp(fmt, "shunt-vehicle/1")) e.add("format: \"%s\" is not supported, expected \"shunt-vehicle/1\"", fmt);
  r.text("name", s.name, sizeof s.name);
  r.choice("style", s.style, kStyle, N(kStyle));
  // Style sets the defaults a developer would expect; anything written wins.
  AxleSpec& F = s.axle[0]; AxleSpec& R = s.axle[1];
  F.steer = 1; R.handbrake = 1; R.susp = kMultilink; R.toe = 0.1f; R.camber = -1.2f; F.steerRatio = 1; R.steerRatio = 0;
  if (s.style == kHatch) { s.length = 4.25f; R.susp = kTorsionBeam; s.front = 0.61f; }
  if (s.style == kSuv) { s.height = 1.7f; s.cgHeight = 0.66f; s.clearance = 0.2f; s.mass = 1900; }
  if (s.style == kPickup) { s.length = 5.8f; s.wheelbase = 3.6f; s.width = 2.0f; s.height = 1.9f; s.mass = 2250; s.cgHeight = 0.72f; s.clearance = 0.23f; F.susp = kDoubleWishbone; R.susp = kLeaf; s.transverse = 0; s.drive = 1; }
  if (s.style == kKartBody) { s.length = 1.85f; s.width = 1.35f; s.height = 0.6f; s.wheelbase = 1.05f; s.frontOverhang = 0.35f; s.mass = 165; s.cgHeight = 0.24f; s.clearance = 0.04f; F.susp = R.susp = kRigid; }
  int o;
  r.num("mass", s.mass, 50, 80000, "kg");
  if ((o = r.object("dimensions")) >= 0) {
    Reader d(j, e, o, "dimensions");
    d.num("length", s.length, 0.8f, 25, "m"); d.num("width", s.width, 0.3f, 3, "m"); d.num("height", s.height, 0.3f, 4.5f, "m");
    d.num("wheelbase", s.wheelbase, 0.6f, 16, "m"); d.num("frontOverhang", s.frontOverhang, 0, 4, "m"); d.pair("track", F.track, R.track, 0, 3, "m");
    d.num("clearance", s.clearance, 0.02f, 1, "m"); d.finish();
  }
  if ((o = r.object("weight")) >= 0) { Reader d(j, e, o, "weight"); d.num("front", s.front, 0.05f, 0.95f, "share"); d.num("cgHeight", s.cgHeight, 0.1f, 3, "m");
    d.num("rollInertia", s.inertiaScale[0], 0.3f, 3, "x default"); d.num("pitchInertia", s.inertiaScale[1], 0.3f, 3, "x default"); d.num("yawInertia", s.inertiaScale[2], 0.3f, 3, "x default"); d.finish(); }
  R.x = -s.wheelbase;
  if ((o = r.object("front")) >= 0) readAxle(j, e, o, "front", F, false);
  if ((o = r.object("rear")) >= 0) readAxle(j, e, o, "rear", R, false);
  if ((o = r.object("engine")) >= 0) {
    Reader d(j, e, o, "engine"); int k = 1; d.choice("type", k, kEngine, N(kEngine)); s.engineKind = k == 3 ? 1 : k; s.diesel = k == 3;
    if (k == 3) { s.redline = 4600; s.idle = 750; s.turbo = 1; } if (k == 2) { s.redline = 15000; s.idle = 0; s.box = 4; s.gears = 1; s.ratio[0] = 1; s.battery = 60 * 3.6e6f; }
    d.num("power", s.power, 1, 2000, "kW", 1000); d.num("torque", s.torque, 5, 5000, "Nm"); d.num("redline", s.redline, 1000, 25000, "rpm"); d.num("idle", s.idle, 0, 3000, "rpm");
    d.flag("turbo", s.turbo); d.choice("layout", s.transverse, kLayout, N(kLayout)); d.choice("position", s.position, kPos, N(kPos));
    d.num("battery", s.battery, 0, 400, "kWh", 3.6e6f); d.num("hybridPower", s.hybridPower, 0, 1000, "kW", 1000); d.finish();
  }
  if ((o = r.object("gearbox")) >= 0) {
    Reader d(j, e, o, "gearbox"); d.choice("type", s.box, kBoxK, N(kBoxK));
    int g = d.get("gears");
    if (g >= 0) {
      if (j.n[g].type != Json::kArray || j.n[g].count < 1 || j.n[g].count > kMaxGears) e.add("gearbox.gears: expected a list of 1 to %d ratios, first gear first (line %d)", kMaxGears, j.n[g].line);
      else { s.gears = 0; float prev = 1e9f; for (int c = j.n[g].child; c >= 0; c = j.n[c].next) { float x = (float)j.n[c].num; if (!(x > 0.1f && x < 30)) { e.add("gearbox.gears: ratio %g is outside 0.1 to 30 (line %d)", x, j.n[c].line); break; } if (x >= prev) e.add("gearbox.gears: ratios must get smaller from first gear to top (line %d)", j.n[c].line); prev = x; s.ratio[s.gears++] = x; } }
    }
    d.num("reverse", s.reverse, 0.5f, 30, "ratio"); d.num("final", s.final, 0.5f, 30, "ratio"); d.num("shiftTime", s.shiftTime, 0.02f, 2, "s"); d.finish();
  }
  r.choice("drive", s.drive, kDrive, N(kDrive));
  if ((o = r.object("differentials")) >= 0) { Reader d(j, e, o, "differentials"); d.choice("front", s.diffF, kDiffK, N(kDiffK)); d.choice("rear", s.diffR, kDiffK, N(kDiffK)); d.choice("centre", s.centre, kCentreK, N(kCentreK)); d.num("centreSplit", s.centreSplit, 0.05f, 0.95f, "front share"); d.finish(); }
  if ((o = r.object("brakes")) >= 0) { Reader d(j, e, o, "brakes"); d.num("capacity", s.decel, 0.2f, 4, "g"); d.num("bias", s.bias, 0.2f, 0.95f, "front share"); d.finish(); }
  if ((o = r.object("aero")) >= 0) { Reader d(j, e, o, "aero"); d.num("cd", s.cd, 0.1f, 2, "-"); d.num("area", s.area, 0.2f, 12, "m^2"); d.pair("lift", s.liftF, s.liftR, -4, 1, "Cl"); d.finish(); }
  if ((o = r.object("steering")) >= 0) { Reader d(j, e, o, "steering"); d.num("lock", s.steerLock, 5, 60, "deg"); d.num("ratio", s.steerRatio, 1, 40, "ratio"); d.finish(); }
  r.finish();
  if (s.length < s.wheelbase + s.frontOverhang) e.add("dimensions.length: %g m is shorter than wheelbase + frontOverhang (%g m); make it at least %g", s.length, s.wheelbase + s.frontOverhang, s.wheelbase + s.frontOverhang + 0.2f);
  if (s.cgHeight > s.height) e.add("weight.cgHeight: %g m is above the roof (%g m)", s.cgHeight, s.height);
  return e.count == 0;
}

}  // namespace sh
