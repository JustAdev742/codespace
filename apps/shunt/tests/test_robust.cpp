// Random cars in random trouble: drops, rollovers, kerbs, pile-ups, rough ground, walls, trailers, loose bodies, with random inputs.
// Nothing may become infinite, fall through the ground, fly apart or gain energy. The usual test run does the first few hundred;
//   ./dev.sh robust 10000
// does as many as you like (seeds 0, 1, 2 ...). SHUNT_CAR=crawler puts one of the vehicle files into every run. SHUNT_SEED=17 shows one of them, with every step in which the energy books are off by
// more than SHUNT_STEP joules (200).
#include "crash_rig.h"
#include "test.h"
#include <chrono>
#include <cstdlib>
#include <map>
using namespace sh;

namespace {
struct Rand {
  uint64_t s; explicit Rand(uint64_t seed) : s(seed * 0x9E3779B97F4A7C15ull + 0x1234567) {}
  uint64_t next() { uint64_t z = (s += 0x9E3779B97F4A7C15ull); z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull; z = (z ^ (z >> 27)) * 0x94D049BB133111EBull; return z ^ (z >> 31); }
  float in(float a, float b) { return a + (b - a) * (float)(next() >> 40) * (1.0f / (1 << 24)); }
  int of(int n) { return (int)(next() % (uint64_t)n); }
  bool one(int n) { return of(n) == 0; }
  template <size_t N> const char* pick(const char* const (&a)[N]) { return a[of((int)N)]; }
  quat turn() { const v3 axis = norm({in(-1, 1), in(-1, 1), in(-1, 1.01f)}); return fromAxisAngle(axis, in(-kPi, kPi)); }
};
// The arguments of a call are worked out in any order the compiler likes, those in braces from left to right. A seed has to mean the same crash everywhere.
struct Print { template <class... A> Print(char* to, size_t n, const char* format, A... a) { std::snprintf(to, n, format, a...); } };
struct Put { std::string name; d3 p; quat q; v3 v, w; };
struct Block { d3 c; v3 h; float yaw; };
const char* const kFiles[] = {"sedan", "hatch", "coupe", "pickup", "truck", "bus", "buggy", "kart", "bike"};
const char* const kScene[] = {"drop", "rollover", "kerb", "pile-up", "rough ground", "wall", "trailer", "loose bodies"};

// A car nobody has tuned: any body with any suspension, engine, gearbox and drive.
std::string anyCar(Rand& r) {
  const char* const style[] = {"sedan", "hatchback", "coupe", "suv", "van", "pickup"}; const char* const susp[] = {"macpherson", "double-wishbone", "multilink", "trailing-arm", "torsion-beam", "solid-links", "solid-leaf", "rigid"};
  const char* const tire[] = {"165/65R14", "195/55R15", "205/55R16", "225/45R17", "245/40R18", "265/70R17", "285/35R20"}; const char* const comp[] = {"eco", "touring", "sport", "semi-slick", "off-road", "all-terrain", "winter"};
  const char* const engine[] = {"petrol", "diesel", "electric"}; const char* const box[] = {"manual", "automatic", "dual-clutch", "cvt"}; const char* const drive[] = {"fwd", "rwd", "awd"}; const char* const diff[] = {"open", "clutch", "helical", "viscous", "locked", "active"}; const char* const centre[] = {"rigid", "open", "clutch", "viscous"};
  char b[1600]; const float L = r.in(3.4f, 5.6f), wb = L * r.in(0.54f, 0.64f), fo = (L - wb) * r.in(0.35f, 0.55f), H = r.in(1.25f, 1.95f), m = r.in(750, 2900); const char* t = r.pick(tire); const float power = m * r.in(0.04f, 0.28f);
  auto axle = [&](char* o, size_t n, const char* s) { Print{o, n, R"("suspension": "%s", "frequency": %.2f, "damping": %.2f, "bump": %.3f, "droop": %.3f, "camber": %.1f, "toe": %.2f, "tire": "%s", "compound": "%s", "pressure": %.0f)", s, r.in(1.0f, 3.0f), r.in(0.1f, 0.8f), r.in(0.04f, 0.18f), r.in(0.04f, 0.18f), r.in(-3, 1), r.in(-0.4f, 0.4f), t, r.pick(comp), r.in(120, 330)}; };
  const char* const kind = r.pick(engine); char f[500], g[500]; axle(f, sizeof f, susp[r.of(3)]); axle(g, sizeof g, susp[r.of(7)]);
  Print{b, sizeof b, R"({ "style": "%s", "mass": %.0f, "dimensions": { "length": %.2f, "width": %.2f, "height": %.2f, "wheelbase": %.2f, "frontOverhang": %.2f, "clearance": %.2f }, "weight": { "front": %.2f, "cgHeight": %.2f }, "front": { %s }, "rear": { %s },
    "engine": { "type": "%s", "power": %.0f, "torque": %.0f, "turbo": %s, "layout": "%s", "hybridPower": %.0f }, "gearbox": { "type": "%s" }, "drive": "%s", "differentials": { "front": "%s", "rear": "%s", "centre": "%s" } })",
    r.pick(style), m, L, r.in(1.55f, 2.05f), H, wb, fo, r.in(0.10f, 0.28f), r.in(0.42f, 0.64f), H * r.in(0.32f, 0.42f), f, g, kind, power, power * maxf(r.in(1.4f, 3), *kind == 'd' ? 2.4f : 1.7f), r.one(2) ? "true" : "false", r.one(2) ? "transverse" : "longitudinal", r.one(5) ? 60.0f : 0.0f, r.pick(box), r.pick(drive), r.pick(diff), r.pick(diff), r.pick(centre)};
  return b;
}

struct Car { Model m; Spec spec; explicit Car(const Allocator& al) : m(al) {} };
struct Outcome { std::string fault; int scene = 0, cars = 0; float seconds = 0; double worst = 0, share = 0, crushed = 0; };      // worst: energy unaccounted for [J], as a share of what was turned over

struct Run {
  Allocator al = heapAlloc(); Rand r; Sim S; std::vector<std::unique_ptr<Car>> types; Outcome o; std::vector<double> E0, base; bool show; double most = std::getenv("SHUNT_STEP") ? std::atof(std::getenv("SHUNT_STEP")) : 200; std::string file; double lift = 0; float floor_ = -1e9f;
  Run(uint64_t seed, bool show_) : r(seed), S(al, 400), show(show_) {}

  int add(const Put& at) {
    const auto& [name, p, q, v, w] = at;
    types.push_back(std::make_unique<Car>(al)); Car& c = *types.back(); char err[4096] = ""; ErrorList e{err, sizeof err}; std::string js = name;
    if (name.find('{') == std::string::npos) { std::ifstream f(std::string(SHUNT_ROOT) + "/vehicles/" + name + ".json"); std::stringstream ss; ss << f.rdbuf(); js = ss.str(); }
    if (!parseSpec(al, js.c_str(), js.size(), c.spec, e) || !generateModel(c.spec, c.m, e)) { o.fault = std::string("no car: ") + err + js; return -1; }
    const int id = S.add(&c.m, p, q); S.place(id, p, q, v); Vehicle& V = *S.get(id); if (len2(w) > 0) spin(V, w); file += " " + (name.size() > 20 ? std::string("random ") + c.spec.name : name); if (show && name.size() > 20) std::printf("%s\n", js.c_str());
    V.controls.device = r.of(3); V.controls.ignition = 1; V.controls.gear = r.one(6) ? -1 : r.of(4); V.controls.throttle = r.in(0, 1); if (r.one(4)) S.setDetail(id, r.of(3)); return id;
  }
  static void spin(Vehicle& V, v3 w) {
    const v3 c = V.s->chassis().p; V.s->chassis().w = w;
    for (int i = 0; i < V.m->carriers.n; ++i) { V.carrier[i].v += cross(w, V.carrier[i].p - c); V.carrier[i].w += w; }
  }
  // Moves a car up or down until its lowest point is `h` above the ground: nothing starts inside something else.
  void clear(int id, float h) {
    if (id < 0) return; Vehicle& v = *S.get(id); double low = 1e9; const auto see = [&](d3 p, float r) { for (int k = 0; k < 5; ++k) low = std::fmin(low, p.z - r - S.world.groundHeight(p.x + (k == 1 ? r : k == 2 ? -r : 0), p.y + (k == 3 ? r : k == 4 ? -r : 0), 100)); };
    for (const SkinPoint& p : v.m->frame.skin) see(v.worldPoint(p.x), 0); for (const NodeDef& n : v.m->frame.nodes) see(v.worldPoint(n.x), 0); for (const WheelDef& w : v.m->wheels) see(v.worldPoint(v.m->carriers[w.carrier].x + w.r), v.m->tires[w.tire].R0);
    v.s->origin.z += h - low;
  }
  const char* first = std::getenv("SHUNT_CAR");      // takes the place of the first car, whatever it would have been
  std::string car() { const std::string c = anyOrKnown(); if (!first) return c; const std::string mine = first; first = nullptr; return mine; }
  std::string anyOrKnown() { return r.one(2) ? std::string(r.pick(kFiles)) : anyCar(r); }
  void ground(int surface) { const float q[12] = {-900, -900, 0, 900, -900, 0, 900, 900, 0, -900, 900, 0}; const int32_t t[6] = {0, 1, 2, 0, 2, 3}; S.world.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, surface); floor_ = 0; }
  void box(const Block& at) {        // a solid block: kerbs, walls, poles
    const auto& [c, h, yaw] = at;
    float v[24]; int n = 0; for (int i = 0; i < 8; ++i) { const v3 p = rotate(fromAxisAngle({0, 0, 1}, yaw), {(i & 1 ? 1 : -1) * h.x, (i & 2 ? 1 : -1) * h.y, (i & 4 ? 1 : -1) * h.z}); v[n++] = p.x; v[n++] = p.y; v[n++] = p.z; }
    const int32_t t[36] = {0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5}; S.world.addMesh(c, v, 8, t, 12, nullptr, kConcrete);
  }
  double rest(const Vehicle& v) const { return v.m->totalMass * kGravity; }

  void build(int scene) {
    o.scene = scene; int id; const int soft[] = {kAsphalt, kAsphalt, kConcrete, kGravel, kGrass, kSand, kMud, kSnow, kIce};
    switch (scene) {
      case 0: ground(soft[r.of(9)]); id = add(Put{car(), {0, 0, 5}, r.turn(), {r.in(-15, 15), r.in(-6, 6), r.in(-4, 2)}, {r.in(-4, 4), r.in(-4, 4), r.in(-4, 4)}}); clear(id, r.in(0.02f, 5)); o.seconds = 3.5f; break;
      case 1: { ground(r.one(2) ? kGrass : kAsphalt); const float v = r.in(12, 38), a = r.in(0.9f, 2.2f) * (r.one(2) ? 1 : -1); box(Block{{r.in(14, 20), 0, 0}, {0.15f, 30, r.in(0.10f, 0.35f)}, 0}); id = add(Put{car(), {0, 0, 5}, fromAxisAngle({0, 0, 1}, a), {v, 0, 0}, {r.in(-1, 1), 0, r.in(-2, 2)}}); clear(id, r.in(0.01f, 0.4f)); o.seconds = 4; break; }
      case 2: { ground(kAsphalt); const float a = r.in(-1.2f, 1.2f), v = r.in(4, 40); const float wide = r.in(0.1f, 3); box(Block{{(4 + r.in(0, 4) + wide) / fcos(a), 0, 0}, {wide, 40, r.in(0.06f, 0.28f)}, a}); if (r.one(2)) box(Block{{7 / fcos(a), 0, 0}, {0.3f, 40, 0.12f}, -a}); add(Put{car(), {0, 0, 0}, {}, {v, 0, 0}, {0, 0, 0}}); o.seconds = 3; break; }
      case 3: { ground(soft[r.of(4)]); const int n = 2 + r.of(4); for (int i = 0; i < n; ++i) { const float a = 2 * kPi * (i + r.in(-0.2f, 0.2f)) / n, R = r.in(8, 13); const v3 p{R * fcos(a), R * fsin(a), 0}; add(Put{car(), tod(p), fromAxisAngle({0, 0, 1}, a + kPi + r.in(-0.5f, 0.5f)), p * (-r.in(5, 45) / R), {0, 0, 0}}); } o.seconds = 2.5f; break; }
      case 4: {
        const int n = 90; const float cell = 1.5f, amp = r.in(0.05f, 0.55f), wave = r.in(3, 14), slope = r.in(-0.3f, 0.3f); std::vector<float> h(n * n); std::vector<uint8_t> s((n - 1) * (n - 1)); const int a = soft[r.of(9)], b = soft[r.of(9)]; float lowest = 0;
        for (int j = 0; j < n; ++j) for (int i = 0; i < n; ++i) { const float x = i * cell, y = j * cell; float& z = h[j * n + i]; z = amp * (fsin(x * 6.283f / wave) * fcos(y * 5.1f / wave) + 0.5f * fsin(x * 13.7f / wave + 1)) + slope * x + r.in(-0.05f, 0.05f) * amp; lowest = minf(lowest, z); if (i < n - 1 && j < n - 1) s[j * (n - 1) + i] = (uint8_t)((i / 9 + j / 9) & 1 ? a : b); }
        S.world.addField({-30, -67, 0}, n, n, cell, h.data(), s.data(), a); floor_ = lowest - 0.5f; { const float v = r.in(0, 28), c = 1 / std::sqrt(1 + slope * slope); clear(add(Put{car(), {0, 0, 5}, fromAxisAngle({0, 0, 1}, r.in(-0.4f, 0.4f)) * quat{0, -fsin(0.5f * std::atan(slope)), 0, fcos(0.5f * std::atan(slope))}, {v * c, 0, v * slope * c}, {0, 0, 0}}), 0.02f); } o.seconds = 4; break; }
      case 5: { ground(kAsphalt); const float v = r.in(8, 65); if (r.one(3)) box(Block{{16, r.in(-0.8f, 0.8f), 2}, {0.15f, 0.15f, 3}, r.in(0, 1.5f)}); else { const float a = r.in(-1.1f, 1.1f); box(Block{{14 / fcos(a), 0, 2}, {0.5f, 60, 3}, a}); } const float yaw = r.one(3) ? r.in(-kPi, kPi) : 0; add(Put{car(), {0, 0, 0}, fromAxisAngle({0, 0, 1}, yaw), {v, 0, 0}, {0, 0, 0}}); o.seconds = 2.5f; break; }
      case 6: {
        ground(soft[r.of(5)]); const bool semi = r.one(2); const float v = r.in(0, 30); const char* const tow[] = {"sedan", "pickup"}; const int f = add(Put{semi ? "truck" : r.pick(tow), {0, 0, 0}, {}, {v, 0, 0}, {0, 0, 0}}), t = add(Put{semi ? "semitrailer" : "caravan", {-60, 0, 0}, {}, {0, 0, 0}, {0, 0, 0}});
        if (f >= 0 && t >= 0) { S.hitch(f, t, true); if (r.one(2)) box(Block{{r.in(15, 40), r.in(-2, 2), 0.5f}, {0.5f, r.in(1, 4), 0.8f}, r.in(-0.5f, 0.5f)}); } o.seconds = 4; break; }
      default: {
        ground(kAsphalt); const int n = 3 + r.of(6); add(Put{car(), {0, 0, 0}, {}, {r.in(5, 40), 0, 0}, {0, 0, 0}});
        for (int i = 0; i < n; ++i) { Body b; b.alive = 1; b.shape = r.of(3); b.half = {r.in(0.2f, 0.8f), r.in(0.2f, 0.8f), r.in(0.2f, 0.8f)}; if (b.shape == kSphere) b.half.y = b.half.z = b.half.x; const float m = r.in(5, 900); b.invMass = 1 / m; const float I = 0.4f * m * sq(b.half.x); b.invInertia = {1 / I, 1 / I, 1 / I}; b.pos = {r.in(6, 30), r.in(-3, 3), b.half.z}; b.rot = {}; S.world.addBody(b); }
        o.seconds = 3; break; }
    }
    o.cars = S.slots.n;
  }

  // Energy, the way a referee sees it: what the car has, less what its engine and the outside gave it.
  double held(const Vehicle& v) const { return v.kinetic() + v.potential(S.world.gravity); }
  static double heightOf(const Vehicle& v, int node) { return v.s->origin.z + v.nodeWorld(node).p.z; }
  bool finite(const Vehicle& v) const {
    for (int i = 0; i < v.m->frame.nodes.n; ++i) { const BodyState b = v.nodeWorld(i); if (!(std::fabs(b.p.x) < 5000 && std::fabs(b.p.y) < 5000 && std::fabs(b.p.z) < 5000 && len2(b.v) < 4e5f)) return false; }
    for (int i = 0; i < v.m->carriers.n; ++i) if (!(len2(v.carrier[i].v) < 4e5f && std::fabs(v.carrier[i].p.z) < 5000)) return false; for (int i = 0; i < v.m->wheels.n; ++i) if (!(absf(v.s->pt.w[i]) < 5000)) return false; return true;
  }
  Outcome go(int scene) {
    build(scene); if (!o.fault.empty()) return o; const int n = (int)(o.seconds * 400); const bool bodies = S.world.bodies.n > 0; float t0[8] = {}; int owes[10] = {}; std::vector<v3> thrown(S.world.bodies.n, v3{0, 0, 0});
    for (int i = 0; i < S.slots.n; ++i) E0.push_back(booked(*S.get(i), S.world)); double start = 0, turned = 0, first[10] = {}; for (int i = 0; i < S.slots.n; ++i) { start += E0[i]; turned += S.get(i)->kinetic(); }
    for (int k = 0; k < n && o.fault.empty(); ++k) {
      for (int i = 0; i < S.slots.n; ++i) if (k / 400.0f >= t0[i & 7]) { t0[i & 7] = k / 400.0f + r.in(0.1f, 0.9f); Controls& c = S.get(i)->controls; c.steer = r.in(-1, 1); c.steer *= r.in(0, 1); c.throttle = r.one(3) ? 0 : r.in(0, 1); c.brake = r.one(3) ? r.in(0, 1) : 0; c.handbrake = r.one(6) ? 1.0f : 0.0f; if (r.one(4)) c.gear = r.of(7) - 1; if (r.one(12)) c.ignition ^= 1; }
      S.stepOnce();
      if (bodies) for (int b = 0; b < S.world.bodies.n; ++b) {       // the host's bodies fly by their own simple rules
        Body& q = S.world.bodies[b]; q.vel += q.impulse * q.invMass; q.ang += v3{q.angImpulse.x * q.invInertia.x, q.angImpulse.y * q.invInertia.y, q.angImpulse.z * q.invInertia.z}; q.impulse = q.angImpulse = {0, 0, 0}; q.vel.z -= 9.81f / 400; q.pos = q.pos + q.vel * (1 / 400.0f); if (q.pos.z < q.half.z) { q.pos.z = q.half.z; q.vel = q.vel * 0.99f; if (q.vel.z < 0) q.vel.z = 0; } q.stirred = 1;
      }
      if (show && bodies) for (int b = 0; b < S.world.bodies.n; ++b) if (len(S.world.bodies[b].vel) > 40) std::printf("step %d body %d: shape %d m %.0f v %.1f %.1f %.1f w %.0f half %.2f %.2f %.2f pos %.2f %.2f %.2f\n", k, b, S.world.bodies[b].shape, 1 / S.world.bodies[b].invMass, S.world.bodies[b].vel.x, S.world.bodies[b].vel.y, S.world.bodies[b].vel.z, len(S.world.bodies[b].ang), S.world.bodies[b].half.x, S.world.bodies[b].half.y, S.world.bodies[b].half.z, S.world.bodies[b].pos.x, S.world.bodies[b].pos.y, S.world.bodies[b].pos.z);
      if (show) for (int i = 0; i < S.slots.n; ++i) {               // the steps that add most to the difference, with what moved in them
        const Vehicle& v = *S.get(i); const Ledger& L = v.s->led; const double now[] = {booked(v, S.world), v.kinetic(), v.potential(S.world.gravity), L.plastic, L.fracture, L.projection, L.contactDamping, L.contactFriction, L.contactSpring, L.damper, L.bushing, L.tireSlip, L.aero, L.brake, L.material, L.host, -L.engine, -L.steer};
        const char* const name[] = {"off", "kinetic", "potential", "plastic", "fracture", "projection", "contact damping", "contact friction", "contact spring", "damper", "bushing", "tire slip", "aero", "brake", "material", "host", "engine", "steer"}; constexpr int kN = 18; if ((int)base.size() < kN * S.slots.n) { base.resize(kN * S.slots.n); for (int q = 0; q < kN; ++q) base[kN * i + q] = now[q]; continue; }
        double* old = &base[kN * i]; if (std::fabs(now[0] - old[0]) > most) { std::printf("  step %d car %d (%s, awake %d, live %d, loose %d, contacts %d):", k, i, v.crashSolver ? "impact" : "drive", v.nAwake, v.nLive, (int)[&] { int a = 0; for (int c = 1; c < kMaxClusters; ++c) a += v.s->cl[c].alive; return a; }(), v.s->tel.contacts); for (int q = 0; q < kN; ++q) if (std::fabs(now[q] - old[q]) > 0.03 * most) std::printf(" %s %+.0f", name[q], now[q] - old[q]); std::printf("\n"); }
        for (int q = 0; q < kN; ++q) old[q] = now[q];
      }
      if (k % 8 && k + 1 < n) continue;
      double now = 0, through = turned; for (int i = 0; i < S.slots.n; ++i) {
        const Vehicle& v = *S.get(i); if (!finite(v)) { o.fault = "not finite"; break; } const Ledger& L = v.s->led; now += booked(v, S.world); through += L.engine + L.tireSlip + L.brake;
        if (!std::isfinite(now)) { o.fault = "energy is not finite"; break; }
        if (scene != 4) for (int q = 0; q < v.m->frame.nodes.n; ++q) if (heightOf(v, q) < floor_ - 0.6f) { char b[96]; std::snprintf(b, sizeof b, "%s of car %d is %.2f m under the ground", v.m->frame.nodes[q].name, i, floor_ - heightOf(v, q)); o.fault = b; break; }
      }
      if (!o.fault.empty()) break; const double off = now - start; if (std::fabs(off) > std::fabs(o.worst)) { o.worst = off; o.share = off / maxf((float)through, 2e4f); }
      if (show && k % 40 == 0) { std::printf("%6.3f s  off %9.1f J of %.0f:", k / 400.0, off, through); for (int i = 0; i < S.slots.n; ++i) { const Vehicle& v = *S.get(i); std::printf("  v %5.1f z %5.2f E %8.0f crash %7.0f", len(v.s->chassis().v), v.s->origin.z + v.s->chassis().p.z, held(v), v.s->crashEnergy); } std::printf("\n"); }
      // What contacts, tires, dampers and so on have taken out can never be less than nothing: that would be energy from nowhere. A tire
      // knows how far it is pressed in at the middle of a step, half a step ahead of the work, so only what stays that way counts.
      { const char* const of[] = {"bending", "breaking", "contact dampers", "friction", "contact springs", "dampers", "joints", "tires", "brakes and driveline", "metal"}; double sum[10] = {};
        for (int i = 0; i < S.slots.n; ++i) { const Ledger& L = S.get(i)->s->led; const double x[] = {L.plastic, L.fracture, L.contactDamping, L.contactFriction, L.contactSpring, L.damper, L.bushing, L.tireSlip, L.brake, L.material}; for (int q = 0; q < 10; ++q) sum[q] += x[q]; }
        if (k == 0) std::copy(sum, sum + 10, first);                              // cars are put down on tires that are pressed in already
        for (int q = 0; q < 10; ++q) if ((sum[q] -= first[q]) >= -0.02 * std::fmax(through, 2e4)) owes[q] = 0; else if (++owes[q] > 1) { char b[128]; std::snprintf(b, sizeof b, "%s gave %.0f J (%.1f%%) that they never got, after %.3f s", of[q], -sum[q], -100 * sum[q] / std::fmax(through, 2e4), k / 400.0); o.fault = b; break; } }
      if (o.share > 0.02 || o.share < -0.05) { char b[96]; std::snprintf(b, sizeof b, "energy off by %+.1f%% (%.0f J) after %.3f s", 100 * o.share, off, k / 400.0); o.fault = b; }
    }
    for (int i = 0; i < S.slots.n; ++i) o.crushed += S.get(i)->s->crashEnergy; return o;
  }
};

void robust(uint64_t from, int count, const char* car = nullptr) {
  int faults = 0, crashed = 0; double lo = 0, hi = 0, simulated = 0; std::vector<double> shares; const auto t0 = std::chrono::steady_clock::now();
  for (uint64_t seed = from; seed < from + (uint64_t)count; ++seed) {
    Run run(seed, false); if (car) run.first = car; const Outcome o = run.go((int)(seed % 8)); simulated += o.seconds * o.cars; crashed += o.crushed > 100; lo = std::fmin(lo, o.share); hi = std::fmax(hi, o.share); shares.push_back(std::fabs(o.share));
    if (!o.fault.empty()) { ++faults; if (faults <= 40) std::printf("    seed %llu, %s,%s: %s\n", (unsigned long long)seed, kScene[o.scene], run.file.c_str(), o.fault.c_str()); }
  }
  std::sort(shares.begin(), shares.end()); INFO("runs", count, ""); INFO("runs with bent or broken parts", crashed, ""); INFO("simulated", simulated, "car seconds"); if (!shares.empty()) { INFO("energy unaccounted for, median", 100 * shares[shares.size() / 2], "%"); INFO("99th percentile", 100 * shares[shares.size() * 99 / 100], "%"); }
  METRIC("faults", faults, 0, 0, ""); METRIC("largest energy gain", 100 * hi, 0, 2, "%"); METRIC("largest energy loss", 100 * lo, -5, 0, "%"); INFO("wall time", std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count(), "s");
}
}  // namespace

static int runs() { const char* c = std::getenv("SHUNT_RUNS"); return c ? std::atoi(c) : 50; }
TEST(robust, random_runs) {
  if (const char* s = std::getenv("SHUNT_SEED")) { const uint64_t seed = std::strtoull(s, nullptr, 10); Run run(seed, true); const Outcome o = run.go((int)(seed % 8)); std::printf("    %s,%s: %s\n", kScene[o.scene], run.file.c_str(), o.fault.empty() ? "fine" : o.fault.c_str()); return; }
  const char* f = std::getenv("SHUNT_FROM"); robust(f ? std::strtoull(f, nullptr, 10) : 0, runs());
}
// Four tests of 50 runs, so that they can go side by side.
TEST(robust, more_runs_50) { robust(50, runs()); }
TEST(robust, more_runs_100) { robust(100, runs()); }
TEST(robust, more_runs_150) { robust(150, runs()); }
// The same with the tracked carrier in every run: its belts meet the ground between the wheels as well.
TEST(robust, tracked) { robust(20000, runs(), "crawler"); }
// Seeds that once found something: parts of a car pressed against the middle of its own members (contact springs gave energy), a CVT
// taken out of drive at speed, a bus on its roof.
TEST(robust, runs_that_once_failed) { for (const int seed : {4736, 5544, 6973, 7573, 8264, 8553, 9504, 5896}) robust((uint64_t)seed, 1); }

// A member of a centimetre turns by a right angle when its ends move sideways a centimetre, which no step can follow.
TEST(robust, no_car_is_built_of_tiny_members) {
  Allocator al = heapAlloc(); float least = 1; std::map<std::string, float> all;
  for (int seed = -(int)std::size(kFiles); seed < 60; ++seed) {
    Rand r((uint64_t)(seed + 5000)); Model m(al); Spec sp; char err[4096] = ""; ErrorList e{err, sizeof err}; std::string js = anyCar(r);
    if (seed < 0) { std::ifstream f(std::string(SHUNT_ROOT) + "/vehicles/" + kFiles[-seed - 1] + ".json"); std::stringstream ss; ss << f.rdbuf(); js = ss.str(); }
    CHECK(parseSpec(al, js.c_str(), js.size(), sp, e) && generateModel(sp, m, e)); const Structure& F = m.frame;
    for (const BeamDef& b : F.beams) { const float L = len(F.nodes[b.b].x - F.nodes[b.a].x); const std::string n = std::string(F.nodes[b.a].name) + "-" + F.nodes[b.b].name; least = minf(least, L); if (L < 0.07f && (!all.count(n) || all[n] > L)) all[n] = L; }
  }
  for (auto& x : all) std::printf("    %s %.3f m\n", x.first.c_str(), x.second);
  METRIC("shortest member", least * 1000, 70, 1000, "mm");
}
