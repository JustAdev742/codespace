// The vehicle file: everything generated can be written out, read back and changed.
#include <shunt/shunt.h>
#include <cstring>
#include "crash_rig.h"
#include "test.h"
using namespace sh;

namespace {
std::string file(const char* name) { std::ifstream f(std::string(SHUNT_ROOT) + "/vehicles/" + name + ".json"); std::stringstream s; s << f.rdbuf(); return s.str(); }
std::string describe(const std::string& js, std::string* errors = nullptr) {
  sh_world* w = sh_world_create(nullptr); char err[4096] = ""; std::string s; const size_t n = sh_vehicle_describe(w, js.c_str(), js.size(), nullptr, 0, err, sizeof err);
  s.resize(n + 1); if (n) sh_vehicle_describe(w, js.c_str(), js.size(), s.data(), n + 1, err, sizeof err); s.resize(n); if (errors) *errors = err; sh_world_destroy(w); return s;
}
// Drives into a wall and returns the hash of the world.
uint64_t fate(const std::string& js) {
  sh_world* w = sh_world_create(nullptr); char err[4096]; sh_vehicle_type* t = sh_vehicle_type_create(w, js.c_str(), js.size(), err, sizeof err); if (!t) { std::printf("    %s\n", err); sh_world_destroy(w); return 0; }
  const double o[3] = {0, 0, 0}; const float v[24] = {-100, -100, 0, 100, -100, 0, 100, 100, 0, -100, 100, 0, 26, -9, 0, 26, 9, 0, 26, 9, 5, 26, -9, 5}; const int32_t i[12] = {0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6}; sh_world_add_mesh(w, o, v, 8, i, 4, nullptr, SH_ASPHALT);
  const float q[4] = {0, 0, 0, 1}, go[3] = {15, 0, 0}; const int id = sh_vehicle_create(w, t, o, q); sh_vehicle_place(w, id, o, q, go); sh_controls c{}; c.steer = 0.1f; c.throttle = 0.5f; c.gear = 1; c.ignition = 1; sh_vehicle_set_controls(w, id, &c);
  sh_world_step_fixed(w, 1000); const uint64_t h = sh_world_hash(w); sh_vehicle_destroy(w, id); sh_vehicle_type_destroy(w, t); sh_world_destroy(w); return h;
}
const char* const kAll[] = {"sedan", "hatch", "coupe", "pickup", "truck", "bus", "semitrailer", "caravan", "buggy", "kart", "bike"};
std::string with(const char* name, const std::string& overrides) { std::string s = file(name); return s.substr(0, s.rfind('}')) + ", \"overrides\": " + overrides + "}"; }
}  // namespace

// The complete file is the same vehicle, down to the last bit of a crash, and describes itself.
TEST(file, describes_every_vehicle_completely) {
  for (const char* n : kAll) {
    std::string e; const std::string a = file(n), b = describe(a, &e); if (b.empty()) { std::printf("    %s: %s\n", n, e.c_str()); CHECK(false); continue; }
    const std::string c = describe(b, &e); if (c != b) { size_t i = 0; while (i < b.size() && i < c.size() && b[i] == c[i]) ++i; std::printf("    %s: %s\n    ...%s\n    ...%s\n", n, e.c_str(), b.substr(i > 60 ? i - 60 : 0, 120).c_str(), i < c.size() ? c.substr(i > 60 ? i - 60 : 0, 120).c_str() : ""); CHECK(false); }
    const bool same = fate(a) == fate(b); if (!same) std::printf("    %s: its complete file drives differently\n", n); CHECK(same);
  }
  METRIC("length for the sedan", describe(file("sedan")).size() / 1024.0, 5, 60, "KB");
}

TEST(file, overrides_reach_the_model) {
  CarRig a("sedan"), b(with("sedan", R"({ "tires": { "front": { "grip": 1.3 } },
    "suspension": { "front": { "lowerArmFront": { "inner": [0.05, 0.40, 0.21] }, "lowerArmRear": { "strength": 90000 }, "lowerArmRear:right": { "strength": 10000 } }, "rear": { "spring": { "stiffness": 40000 }, "antiRollBar": { "stiffness": 0, "link": [-2.70, 0.55, 0.25] } } },
    "engine": { "inertia": 0.3 }, "brakes": { "rear": { "torque": 900, "heatCapacity": 7000 } }, "aero": { "dragArea": 0.5 },
    "frame": { "strength": 1.5, "nodes": { "engine": { "mass": 222 }, "dash": { "at": [-0.5, 0, 0.5] } }, "members": { "roofFront-frontPillarBase": { "strength": 2 }, "rearPillarBase-roofRear": { "remove": true } },
               "add": [ { "from": "sillFront", "to": "roofMiddle", "tube": 0.045, "wall": 0.0025 }, { "from": "tunnel", "to": "roofFront", "tube": 0.04, "wall": 0.002 } ] } })"));
  CHECK(a.ok && b.ok); if (!b.ok) { std::printf("%s\n", b.error.c_str()); return; }
  CHECK(b.m.tires[0].mu == 1.3f && b.m.tires[1].mu == a.m.tires[1].mu);
  int arms = 0; for (auto& l : b.m.links) { if (!std::strcmp(l.part.name, "lowerArmFront") && l.part.axle == 0) { ++arms; CHECK(l.a.r.x == 0.05f && l.a.r.y == 0.40f * l.part.side); } if (!std::strcmp(l.part.name, "lowerArmRear") && l.part.axle == 0) CHECK(l.yield == (l.part.side > 0 ? 9e4f : 1e4f)); } CHECK(arms == 2);
  CHECK(b.m.pt.engine.J == 0.3f && b.m.aero.cdA == 0.5f); for (auto& w : b.m.wheels) if (w.axle == 1) CHECK(w.brakeMax == 900);
  for (int i = 0; i < 4; ++i) CHECK(i < 2 ? b.m.power.disc[i] == a.m.power.disc[i] : b.m.power.disc[i] == 7000);
  for (auto& l : b.m.arbs) if (l.axle == 1) for (const Attach* e : {&l.bL, &l.bR}) CHECK(len((e->body < 0 ? e->r : e->r + b.m.carriers[e->body].x) - v3{-2.70f, e == &l.bL ? 0.55f : -0.55f, 0.25f}) < 1e-6f);
  auto node = [](CarRig& r, const char* n, int side) { for (int i = 0; i < r.m.frame.nodes.n; ++i) if (!std::strcmp(r.m.frame.nodes[i].name, n) && r.m.frame.nodes[i].number == 0 && r.m.frame.nodes[i].x.y * side >= 0) return i; return -1; };
  auto beam = [&](CarRig& r, const char* p, const char* q, int side) -> const BeamDef* { const int i = node(r, p, side), j = node(r, q, side); for (auto& d : r.m.frame.beams) if ((d.a == i && d.b == j) || (d.a == j && d.b == i)) return &d; return nullptr; };
  METRIC("mass of the engine", b.m.frame.nodes[b.m.engineNode].m, 219, 225, "kg"); METRIC("total", b.m.totalMass - a.m.totalMass, -0.01, 0.01, "kg"); CHECK(len(b.m.frame.nodes[node(b, "dash", 1)].x - v3{-0.5f, 0, 0.5f}) < 1e-6f);
  for (int sd = -1; sd <= 1; sd += 2) {
    METRIC("pillar", beam(b, "frontPillarBase", "roofFront", sd)->Nc / beam(a, "frontPillarBase", "roofFront", sd)->Nc, 2.99, 3.01, "x"); METRIC("other members", beam(b, "sillFront", "sillMiddle", sd)->Nc / beam(a, "sillFront", "sillMiddle", sd)->Nc, 1.49, 1.51, "x");
    CHECK(beam(a, "roofRear", "rearPillarBase", sd) && !beam(b, "roofRear", "rearPillarBase", sd)); CHECK(!beam(a, "sillFront", "roofMiddle", sd) && beam(b, "sillFront", "roofMiddle", sd)); CHECK(beam(b, "tunnel", "roofFront", sd));
  }
  CHECK(b.m.frame.beams.n == a.m.frame.beams.n + 4 - 2); b.reset(); METRIC("stands level: lean", b.car.s->chassis().q.x * 114.6, -0.05, 0.05, "deg");
}

// An engine given by its torque curve makes the power it says.
TEST(file, torque_curve) {
  CarRig r(R"({ "format": "shunt-vehicle/1", "engine": { "type": "petrol", "torqueCurve": [[900, 120], [2000, 200], [4500, 240], [6500, 210], [7200, 150]] }, "drive": "rwd" })"); CHECK(r.ok); if (!r.ok) { std::printf("%s\n", r.error.c_str()); return; }
  METRIC("power", r.spec.power / 1000, 142.8, 143.1, "kW"); METRIC("torque at 3250 rpm", engineCurve(r.m.pt.engine, 3250 * kPi / 30), 216, 221, "Nm"); METRIC("redline", r.m.pt.engine.redline * 30 / kPi, 7199, 7201, "rpm"); METRIC("0-100 km/h", r.accelerate(100), 6, 9, "s");
}

TEST(file, body_outline_moves_the_structure) {
  CarRig a("hatch"), b([] { std::string s = file("hatch"); return s.substr(0, s.rfind('}')) + R"(, "body": { "cowl": -0.60, "roofFront": -1.35, "doors": [-0.65, -1.75] } })"; }()); CHECK(b.ok); if (!b.ok) { std::printf("%s\n", b.error.c_str()); return; }
  auto x = [](CarRig& r, const char* n) { for (auto& d : r.m.frame.nodes) if (!std::strcmp(d.name, n)) return d.x.x; return 0.0f; };
  METRIC("pillar at the windscreen", x(b, "frontPillarBase"), -0.60, -0.56, "m"); METRIC("before", x(a, "frontPillarBase"), -0.45, -0.25, "m"); METRIC("door latch", x(b, "frontDoorLatch"), -1.75, -1.65, "m");
}

TEST(file, mistakes_in_overrides_are_named) {
  const struct { const char *js, *want; } c[] = {
    {R"({ "tire": {} })", "did you mean \"tires\""}, {R"({ "tires": { "frnt": {} } })", "did you mean \"front\""}, {R"({ "tires": { "front": { "gripp": 1 } } })", "did you mean \"grip\""}, {R"({ "tires": { "front": { "grip": 50 } } })", "overrides.tires.front.grip: 50 friction is outside"},
    {R"({ "suspension": { "front": { "lowerArmFrnt": {} } } })", "did you mean \"lowerArmFront\""}, {R"({ "suspension": { "front": { "spring": { "top": [1, 2] } } } })", "overrides.suspension.front.spring.top: expected [x, y, z]"},
    {R"({ "frame": { "members": { "dash-engine": {} } } })", "no member between these two"}, {R"({ "frame": { "add": [ { "from": "dash", "to": "roof" } ] } })", "names of two different nodes"}, {R"({ "frame": { "nodes": { "dahs": {} } } })", "did you mean \"dash\""}, {R"({ "frame": { "add": [ { "from": "dash", "to": "engine", "tube": 0.02, "wall": 0.02 } ] } })", "more than half of the section"}};
  for (auto& q : c) { std::string e; const std::string s = describe(with("sedan", q.js), &e); CHECK(s.empty()); if (e.find(q.want) == std::string::npos) { std::printf("    %s\n    gives: %s\n", q.js, e.c_str()); CHECK(false); } }
}
