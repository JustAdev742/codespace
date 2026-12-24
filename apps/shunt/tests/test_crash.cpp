// Crashes: barrier pulse against published NCAP statistics, energy and momentum books, tunnelling, convergence, and what
// damage does to the car afterwards. Sources of the ranges: docs/reference-data.md, sections 1 and 6.
#include "crash_rig.h"
#include "test.h"
#include "../core/src/body.h"
#include "../core/src/fit.h"
using namespace sh;

static void barrier(const char* car, float crushLo, float crushHi, float peakLo, float peakHi, float t0Lo, float t0Hi, float eLo, float eHi) {
  // The mean of five tests from 54 to 58 km/h: which part lets go last, and so how much of a car springs back, changes with every
  // one of them, as it does between two cars of the same model.
  Barrier b; double worst = 0; constexpr int kTests = 5;
  for (int i = 0; i < kTests; ++i) {
    CarRig r(car); CHECK(r.ok); if (!r.ok) return; const Barrier x(r, 54.0f + i); const float w = 1.0f / kTests;
    b.crush += w * x.crush; b.stopped += w * x.stopped; b.peak += w * x.peak; b.peakTime += w * x.peakTime; b.rebound += w * x.rebound; if (std::fabs(x.error) > std::fabs(worst)) worst = x.error;
  }
  METRIC("dynamic crush", b.crush, crushLo, crushHi, "m"); METRIC("time until it has stopped", b.stopped * 1000, t0Lo, t0Hi, "ms"); METRIC("peak deceleration, CFC60", b.peak, peakLo, peakHi, "g");
  INFO("time of peak", b.peakTime * 1000, "ms"); METRIC("restitution", b.rebound, eLo, eHi, ""); METRIC("energy unaccounted for", 100 * worst, -2, 2, "%");
}
TEST(crash, barrier_sedan) { barrier("sedan", 0.60f, 0.78f, 33, 48, 65, 85, 0.08f, 0.23f); }
TEST(crash, barrier_hatch) { barrier("hatch", 0.55f, 0.78f, 33, 56, 60, 85, 0.05f, 0.23f); }
TEST(crash, barrier_pickup) { barrier("pickup", 0.65f, 0.80f, 34.5f, 55, 65, 90, 0.08f, 0.20f); }
TEST(crash, barrier_coupe) { barrier("coupe", 0.55f, 0.78f, 33, 50, 60, 88, 0.08f, 0.23f); }

TEST(crash, barrier_fast) { CarRig r("sedan"); const Barrier b(r, 100); METRIC("energy unaccounted for", 100 * b.error, -2, 2, "%"); INFO("crush", b.crush, "m"); INFO("peak", b.peak, "g"); }

// Rigid poles of 305 mm (12 in), as at the Federal Outdoor Impact Laboratory of the US road administration. A pole meets the car between
// its rails and is stopped by the engine and the bulkhead behind it. Measured there: a small car of 820 kg at 35 km/h, pole at 0, 0.23 and
// 0.47 m from the middle, 0.52 to 0.62 m (FHWA-RD-01-047, fig. 14; peak 19 to 33 times the car's weight); pickups of 1.9 to 2.1 t at 45 to 48 km/h in the middle,
// 0.79 to 0.92 m (tests 96F008 to 96F015). The limits allow a third more: these are other cars, and ours give way more easily there.
static void pole(const char* car, float kmh, float y, float lo, float hi) {
  CarRig r(car); const float R = 0.1525f; float nose = 0; for (const SkinPoint& p : r.m.frame.skin) nose = maxf(nose, p.x.x);
  Body b{}; b.shape = kCylinder; b.half = {R, R, 1.5f}; b.pos = {nose + 0.3 + R, y, 1.5}; b.rot = {0, 0, 0, 1}; r.w.addBody(b); r.reset(kmh / 3.6f); r.car.controls.gear = 0; r.car.controls.ignition = 0;
  const double E0 = booked(r.car, r.w), K0 = r.car.kinetic(); float most = 0, back = 0; std::vector<float> f, m; for (int i = 0; i < 100; ++i) { r.car.nPush = 0; r.step(); most = maxf(most, (float)r.pos().x - 0.3f); back = minf(back, r.car.s->chassis().v.x); float q = 0; for (int k = 0; k < r.car.nPush; ++k) q += r.car.push[k].f.x; f.push_back(q / 2.5f); }
  float peak = 0; for (size_t i = 2; i < f.size(); ++i) peak = maxf(peak, (f[i] + f[i - 1] + f[i - 2]) / 3);
  char s[80]; std::snprintf(s, sizeof s, "%s, pole %.2f m off the middle: crush", car, y); METRIC(s, most, lo, hi, "m"); INFO("peak force on the pole", peak, "kN"); METRIC("peak force / weight", peak * 1000 / (r.m.mass * 9.81f), 10, 45, "");
  METRIC("rebound", -back / (kmh / 3.6f), 0, 0.4, ""); METRIC("energy unaccounted for", 100 * (booked(r.car, r.w) - E0) / K0, -2, 2, "%");
}
TEST(crash, pole_small_car) { for (float y : {0.0f, 0.23f, 0.47f}) pole("hatch", 35, y, 0.45f, 0.70f); }
TEST(crash, pole_pickup) { pole("pickup", 46, 0, 0.7f, 0.95f); }

TEST(crash, barrier_timestep) {                               // the same crash with half the step
  CarRig a("sedan", 400), b("sedan", 800); b.m.frame.substep *= 0.5f; const Barrier x(a, 56), y(b, 56);
  METRIC("change of crush with half the step", 100 * (x.crush / y.crush - 1), -3, 3, "%"); METRIC("change of energy lost", 100 * (x.lost / y.lost - 1), -3, 3, "%"); METRIC("change of time to 98 % of it", 1000 * (x.nearly - y.nearly), -4, 4, "ms");
}

static void pairEnergy(const char* a, const char* b, int how, float va, float vb, const char* what) {
  Pair p(a, b); if (how == 0) p.headOn(va, vb, 0.05f); else if (how == 1) p.headOn(va, vb, 0.8f); else if (how == 2) p.side(va, vb); else p.rear(va, vb);
  p.run(0.5f); METRIC(what, 100 * p.error(), -2, 2, "%"); CHECK(p.A->s->crashEnergy > 0 && p.B->s->crashEnergy > 0);
}
TEST(crash, energy_head_on) { pairEnergy("sedan", "hatch", 0, 80, 80, "head-on"); }
TEST(crash, energy_offset) { pairEnergy("coupe", "pickup", 1, 90, 70, "offset"); }
TEST(crash, energy_side) { pairEnergy("sedan", "coupe", 2, 60, 20, "side"); }
TEST(crash, energy_rear) { pairEnergy("pickup", "sedan", 3, 70, 0, "rear"); }

static void pairMomentum(const char* a, const char* b, int how) {
  Pair p(a, b, 400, true); if (how == 0) p.headOn(70, 70, 0.3f); else p.side(80, 30);
  double m0[3] = {}, m1[3] = {}; Pair::momentum(*p.A, m0); Pair::momentum(*p.B, m0); double each[3] = {}; Pair::momentum(*p.A, each); const double scale = std::sqrt(each[0] * each[0] + each[1] * each[1]);
  p.run(0.4f); Pair::momentum(*p.A, m1); Pair::momentum(*p.B, m1); double now[3] = {}; Pair::momentum(*p.A, now); CHECK(std::fabs(now[0] - each[0]) > 0.2 * scale);       // they did meet
  double d = 0; for (int k = 0; k < 3; ++k) d += (m1[k] - m0[k]) * (m1[k] - m0[k]); METRIC("momentum gained", 100 * std::sqrt(d) / scale, 0, 0.1, "%");
}
TEST(crash, momentum_head_on) { pairMomentum("sedan", "pickup", 0); }
TEST(crash, momentum_side) { pairMomentum("coupe", "hatch", 1); }

// At 400 km/h a car moves 28 cm per step. Nothing of it, down to single nodes and torn-off wheels, may end up behind a wall that
// has no thickness.
static void wall(const char* car) {
  CarRig r(car); const Barrier b(r, 400, 0.4f); int nodes = 0, wheels = 0; const double x0 = r.car.s->origin.x; float nose = 0; for (const SkinPoint& p : r.m.frame.skin) nose = maxf(nose, p.x.x);
  for (int i = 0; i < r.m.frame.nodes.n; ++i) nodes += x0 + r.car.nodeWorld(i).p.x > nose + 0.4f; for (int i = 0; i < r.m.carriers.n; ++i) wheels += x0 + r.car.carrier[i].p.x > nose + 0.4f;
  METRIC("nodes behind the wall", nodes, 0, 0, ""); METRIC("wheels behind the wall", wheels, 0, 0, ""); METRIC("energy unaccounted for", 100 * b.error, -2, 2, "%"); INFO("crush", b.crush, "m");
}
TEST(crash, wall_400_sedan) { wall("sedan"); }
TEST(crash, wall_400_hatch) { wall("hatch"); }
TEST(crash, wall_400_pickup) { wall("pickup"); }
TEST(crash, wall_400_coupe) { wall("coupe"); }
TEST(crash, wall_400_kart) { wall("kart"); }

// Two cars closing at 400 km/h stop each other. Low cars may run under tall ones, as they do in reality, so this looks at how much
// of the closing speed is gone and not at which cabin ends up where.
static void closing(const char* other, float most) {
  Pair p("sedan", other); p.headOn(200, 200, 0.1f); p.run(0.5f); double a[3] = {}, b[3] = {}; Pair::momentum(*p.A, a); Pair::momentum(*p.B, b);
  METRIC("closing speed left", 100 * (a[0] / p.A->m->mass - b[0] / p.B->m->mass) / (400 / 3.6), -10, most, "%"); METRIC("energy unaccounted for", 100 * p.error(), -2, 2, "%");
}
TEST(crash, closing_400_sedan) { closing("sedan", 25); }
TEST(crash, closing_400_pickup) { closing("pickup", 50); }

// ---- what is left of the car -------------------------------------------------------------------------------------

TEST(damage, tie_rod_bends_toe) {                             // a kerb strike on one front wheel leaves it pointing elsewhere
  CarRig r("sedan"); r.reset(); const auto toe = [&](int w) { const v3 f = unrotate(r.car.s->chassis().q, rotate(r.car.carrier[r.m.wheels[w].carrier].q, {1, 0, 0})); return std::atan2(f.y, f.x) * 57.29578; };
  const double before = toe(0), other = toe(1); const float h = 0.16f, x = r.m.boundsHi.x + 2.5f;             // a block in the way of the left wheel, set at 45 degrees
  const float q[24] = {x, 0.35f, -0.1f, x + 0.6f, 1.6f, -0.1f, x + 0.6f, 1.6f, h, x, 0.35f, h, x + 1, 0.35f, h, x + 1.6f, 1.6f, h, x + 1, 0.35f, -0.1f, x + 1.6f, 1.6f, -0.1f};
  const int32_t t[12] = {0, 2, 1, 0, 3, 2, 3, 5, 2, 3, 4, 5}; r.w.addMesh({0, 0, 0}, q, 8, t, 4, nullptr, kConcrete);
  r.car.place({0, 0, 0}, {}, {70 / 3.6f, 0, 0}); r.car.controls.device = kWheel; r.run(3.0f); r.car.controls.brake = 0.5f; r.run(4.0f);
  INFO("left toe before", before, "deg"); INFO("left toe after", toe(0), "deg"); METRIC("toe changed by", std::fabs(toe(0) - before), 0.3, 60, "deg"); METRIC("the other wheel by", std::fabs(toe(1) - other), 0, 5, "deg");
}
TEST(damage, broken_shaft_drives_nothing) {
  CarRig r("sedan"); r.reset(); r.car.controls.throttle = 0.6f; r.car.assists.tc = 0; r.run(1.5f); const float v = r.vel().x; CHECK(v > 3);
  r.reset(); r.car.s->pt.cut = 3; r.car.controls.throttle = 0.6f; r.run(1.5f); METRIC("speed without driveshafts", r.vel().x, -0.05, 0.05, "m/s"); INFO("speed with them", v, "m/s");
}
TEST(damage, holed_radiator_overheats) {
  CarRig a("hatch"), b("hatch"); for (CarRig* r : {&a, &b}) { r->reset(20); r->car.controls.device = kWheel; } b.car.s->hole = 1; float top = 0;
  for (int i = 0; i < 400 * 150; ++i) for (CarRig* r : {&a, &b}) { r->car.controls.throttle = clampf((33 - r->vel().x) * 0.5f, 0, 1); r->car.controls.steer = clampf(-(float)r->pos().y * 0.02f - r->vel().y * 0.02f, -0.05f, 0.05f); r->step(); if (r == &b) top = maxf(top, r->car.s->pt.eng.coolant); }
  INFO("coolant, sound", a.car.s->pt.eng.coolant, "C"); INFO("coolant, holed", top, "C"); METRIC("engine health, sound", a.car.s->pt.eng.health, 1, 1, ""); METRIC("engine health, holed", b.car.s->pt.eng.health, 0, 0.95, ""); CHECK(top > a.car.s->pt.eng.coolant + 20);
}
TEST(damage, cut_tire_goes_flat) {
  CarRig r("sedan"); r.reset(); auto bar = [&](int i) { return tirePressure(r.m.tires[r.m.wheels[i].tire], r.car.tire[i], r.w.ambientC); }; const float p0 = bar(0); r.car.cutTire(0); r.run(6);
  METRIC("pressure left", bar(0) / p0, 0, 0.35, ""); METRIC("pressure of the others", bar(1) / p0, 0.95, 1.05, "");
}
TEST(damage, barrier_breaks_the_front_only) {
  CarRig r("sedan"); Barrier b(r, 56); const VehicleState& S = *r.car.s; CHECK(S.glass >> kHeadlightL & 1); CHECK(!(S.glass >> kTaillightL & 1)); CHECK(!(S.glass >> kRearGlass & 1)); METRIC("hole in the radiator", S.hole, 0.2, 1, "");
  METRIC("rear doors", r.car.panelState(kDoorRL), 0, 0, ""); METRIC("drag area against new", S.air.drag / r.m.aero.cdA, 1.05, 2.5, "");
}
// Small parts leave at up to 40 m/s, fly for as long as 5 s and then slide for as long again.
TEST(damage, torn_off_parts_come_to_rest) {
  Pair p("hatch", "pickup"); p.headOn(130, 130, 0.8f); p.run(0.6f); int off = 0; for (Vehicle* v : {p.A, p.B}) for (int k = kBonnet; k <= kBumperR; ++k) off += v->panelState(k) == 2; METRIC("panels torn off", off, 1, 20, "");
  for (Vehicle* v : {p.A, p.B}) v->controls.brake = 1;                         // what is left of the cars would roll on for longer than this
  p.run(19.4f); float fastest = 0, lowest = 1e9f; for (Vehicle* v : {p.A, p.B}) for (int i = 0; i < v->m->frame.nodes.n; ++i) { const BodyState n = v->nodeWorld(i); fastest = maxf(fastest, len(n.v)); lowest = minf(lowest, (float)(v->s->origin.z + n.p.z)); }
  METRIC("fastest part after 20 s", fastest, 0, 0.05, "m/s"); METRIC("lowest part", lowest, -0.05, 0.5, "m");
}

// What is left of a crash must not make energy of its own while it rolls, swings and settles, however odd the wreck. These
// are the pairs out of forty random ones that once did: a rear axle hanging from one bushing, a wheel hanging from its strut,
// parts that had come apart but moved as one, and members folded into each other.
static void aftermath(const char* a, const char* b, int kind, float va, float vb, float off, float seconds) {
  Pair p(a, b); if (kind == 0) p.headOn(va, vb, off); else if (kind == 1) p.side(va, vb); else p.rear(va, vb);
  p.run(1.5f); const auto books = [&] { return booked(*p.A, p.S.world) + booked(*p.B, p.S.world); }; const double e = books(); INFO("still moving with", (p.A->kinetic() + p.B->kinetic()) / 1000, "kJ");
  METRIC("the crash itself: energy unaccounted for", 100 * p.error(), -2, 2, "%"); p.run(seconds); METRIC("what follows: energy made or lost", 100 * (books() - e) / p.K0, -1.5, 1.5, "% of the energy before the crash");
}
TEST(damage, aftermath_hatch_pickup) { aftermath("hatch", "pickup", 0, 138.6f, 131.1f, -0.42f, 14); }
TEST(damage, aftermath_hatch_sedan) { aftermath("hatch", "sedan", 1, 149.8f, 117.1f, 0, 14); }
TEST(damage, aftermath_hatch_hatch) { aftermath("hatch", "hatch", 1, 136.7f, 74.8f, 0, 24); }
TEST(damage, aftermath_hatch_kart) { aftermath("hatch", "kart", 2, 131.2f, 0, 0, 14); }

// Pieces thrown clear of the wreck find the ground on their own, also where it is made of many small triangles.
TEST(damage, scattered_parts_stay_on_fine_ground) {
  for (float cell : {2.0f, 0.4f}) {
    CarRig A("hatch"), B("pickup"); Allocator al = heapAlloc(); Sim S(al, 400); const int n = (int)(300 / cell) + 1; std::vector<float> h((size_t)n * n);
    const auto hill = [](double x, double y) { return (float)(0.6 * std::sin(x * 0.12) * std::cos(y * 0.1)); }; for (int j = 0; j < n; ++j) for (int i = 0; i < n; ++i) h[(size_t)j * n + i] = hill(i * cell - 150, j * cell - 150);
    S.world.addField({-150, -150, 0}, n, n, cell, h.data(), nullptr, kAsphalt); Vehicle* V[2]; V[0] = S.get(S.add(&A.m, {0, 0, 0}, {})); V[1] = S.get(S.add(&B.m, {20, 0, 0}, {})); for (Vehicle* v : V) { v->controls.gear = 0; v->controls.ignition = 0; v->controls.device = kWheel; }
    S.place(V[0]->slot, {-4, 0, 1.2}, {}, {40, 0, 0}); S.place(V[1]->slot, {4.5, 0.8, 1.2}, fromAxisAngle({0, 0, 1}, kPi), {-40, 0, 0}); float lowest = 9, farthest = 0;
    for (int k = 0; k < 1600; ++k) { S.stepOnce(); if (k % 40 == 0) for (Vehicle* v : V) for (int i = 0; i < v->m->frame.nodes.n; ++i) { const v3 p = v->nodeWorld(i).p; const d3 q = v->s->origin + p; lowest = minf(lowest, (float)q.z - hill(q.x, q.y)); farthest = maxf(farthest, len(p - v->s->chassis().p)); } }
    INFO("cells of", cell, "m"); METRIC("lowest part of the cars", lowest, -0.06, 0.5, "m"); METRIC("farthest part from its car", farthest, 10, 150, "m");
  }
}

// A torn-out pickup axle: thin, thrown end over end, with both wheels still turning on it. Free flight changes neither its energy
// nor its momentum, however long it lasts.
TEST(damage, loose_axle_keeps_its_energy) {
  const m3 iI = inverse(mdiag(110.7f, 1.285f, 110.7f)); const v3 spin{0, 220, 0}, L{-136, -1952, -139};
  for (float h : {2.5e-4f, 1.25e-3f}) {
    quat q = qnorm({0.71f, 0.05f, 0.02f, 0.70f}); const auto energy = [&] { const v3 l = unrotate(q, L) - spin; return 0.5 * (double)dot(l, iI * l); }; const double e0 = energy(); double worst = 0;
    for (int i = 0; i < (int)(20 / h); ++i) { turnFree(q, L, spin, iI, h); worst = maxf((float)worst, (float)std::fabs(energy() / e0 - 1)); }
    METRIC("energy drift over 20 s", 100 * worst, 0, 0.1, "%");
  }
}

// ---- the mesh that shows it --------------------------------------------------------------------------------------

TEST(damage, mesh_follows) {
  CarRig r("sedan"); BodyMesh body(&r.al); generateBody(r.spec, r.m, body); Fit f(&r.al); fitMesh(r.m, body, kZUp, f); Array<NodePose> pose(&r.al); pose.resize(r.m.frame.nodes.n);
  auto poses = [&] { const BodyState c = r.car.s->chassis(); const v3 at = c.p - rotate(c.q, r.car.s->cl[0].ref); for (int i = 0; i < pose.n; ++i) { const BodyState b = r.car.nodeWorld(i); quat q0; v3 x0; r.car.nodeSettled(i, x0, q0); pose[i].q = conj(c.q) * b.q * conj(q0); pose[i].t = unrotate(c.q, b.p - at) - rotate(pose[i].q, x0); } };
  r.reset(); r.run(2); poses(); f.pose(pose.d, r.car); float worst = 0;      // the engine has stopped rocking on its mounts
  for (int i = 0; i < f.out.n; ++i) worst = maxf(worst, len(f.out[i] - body.pos[i])); METRIC("undamaged: largest shift of a vertex", worst * 1000, 0, 0.5, "mm");
  CarRig q("sedan"); Barrier b(q, 56); std::swap(r.car.s, q.car.s); std::swap(r.car.s, q.car.s);
  const Vehicle& v = q.car; const BodyState c = v.s->chassis(); const v3 at = c.p - rotate(c.q, v.s->cl[0].ref); for (int i = 0; i < pose.n; ++i) { const BodyState n = v.nodeWorld(i); quat q0; v3 x0; v.nodeSettled(i, x0, q0); pose[i].q = conj(c.q) * n.q * conj(q0); pose[i].t = unrotate(c.q, n.p - at) - rotate(pose[i].q, x0); }
  BodyMesh body2(&q.al); generateBody(q.spec, q.m, body2); Fit g(&q.al); fitMesh(q.m, body2, kZUp, g); g.pose(pose.d, v); float nose0 = -9, nose = -9, tail = 0, unit = 0; for (int i = 0; i < g.out.n; ++i) { nose0 = maxf(nose0, body2.pos[i].x); nose = maxf(nose, g.out[i].x); if (body2.pos[i].x < -2.9f) tail = maxf(tail, len(g.out[i] - body2.pos[i])); unit = maxf(unit, absf(len(g.normal[i]) - 1)); }
  METRIC("nose pushed back", nose0 - nose, 0.25, 0.85, "m"); METRIC("tail moved", tail, 0, 0.03, "m"); METRIC("normals off unit length", unit, 0, 1e-3, "");
}

// Only the sheets that have moved are drawn again. That must look the same as drawing all of them, in a crash and after it. The hatch
// stays in one piece and must come to rest; the pickup rolls away from the bonnet it has lost, which is then all that is left to do.
TEST(damage, mesh_shows_only_what_moved) {
  float apart = 0, wear = 0; int torn = 0, late[2] = {};
  for (const char* name : {"hatch", "pickup"}) {
    CarRig r(name); Allocator al = heapAlloc(); Sim S(al, 400); addPlane(S.world, 6000, kAsphalt, 0); const int id = S.add(&r.m, {0, 0, 0}, {}); BodyMesh body(&al); generateBody(r.spec, r.m, body); Fit f(&al), g(&al); fitMesh(r.m, body, kZUp, f); fitMesh(r.m, body, kZUp, g);
    const float q[12] = {5, -1, -1, 5, 20, -1, 5, 20, 6, 5, -1, 6}; const int32_t t[6] = {0, 2, 1, 0, 3, 2}; S.world.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, kConcrete);      // a wall as wide as a little more than half the car
    Vehicle* car = S.get(id); car->controls.gear = 0; car->controls.ignition = 0; S.place(car->slot, {0, 0, 0}, {}, {15, 0, 0}); std::vector<char> used(body.pos.n); for (int i : body.idx) used[i] = 1; int& busy = late[name[0] == 'p'];
    for (int k = 0; k < 240; ++k) {
      for (int i = 0; i < 7; ++i) S.stepOnce(); const uint32_t was = f.moves; S.deform(id, f, 1); g.posed = false; S.deform(id, g, 1); int off = 0; for (int i = 0; i < f.torn.n; ++i) off += f.torn[i] != g.torn[i]; torn = maxi(torn, off);
      for (int i = 0; i < body.pos.n; ++i) if (used[i]) { apart = maxf(apart, len(f.out[i] - g.out[i])); wear = maxf(wear, absf(f.worn[i] - g.worn[i])); } if (k >= 210 && f.moves != was) { int n = 0; for (int s = 0; s < f.sheet.n; ++s) n += f.stirred[s]; busy = maxi(busy, n); }
    }
  }
  METRIC("largest difference", apart * 1000, 0, 20, "mm"); METRIC("wear", wear, 0, 0.03, ""); METRIC("triangles that tear apart from the other", torn, 0, 12, ""); METRIC("sheets still moving after four seconds, hatch", late[0], 0, 0, ""); METRIC("pickup", late[1], 0, 3, "");
}

// Every contact with standing ground must know that the ground stands. One that takes the car's own speed at another place than where it
// touches sees the ground move, and friction on moving ground drives the car: a spinning member on a kerb once gained 5 kJ that way.
TEST(crash, the_ground_stands_still_for_every_contact) {
  float worst[4] = {}; int seen[4] = {}; double off = 0;
  for (int k = 0; k < 6; ++k) {
    CarRig r(k & 1 ? "hatch" : "pickup"); const float a = 0.9f + 0.4f * k; const float q[24] = {-0.15f, -30, -0.3f, 0.15f, -30, -0.3f, -0.15f, 30, -0.3f, 0.15f, 30, -0.3f, -0.15f, -30, 0.3f, 0.15f, -30, 0.3f, -0.15f, 30, 0.3f, 0.15f, 30, 0.3f};
    const int32_t t[36] = {0, 2, 3, 0, 3, 1, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 6, 7, 2, 7, 3, 0, 4, 6, 0, 6, 2, 1, 3, 7, 1, 7, 5}; r.w.addMesh({7, 0, 0}, q, 8, t, 12, nullptr, kConcrete);
    r.car.place({0, 0, 0}, fromAxisAngle({0, 0, 1}, a), {20.0f + 2 * k, 0, 0}); r.car.controls.ignition = 0; const double E0 = booked(r.car, r.w), K0 = r.car.kinetic(); r.car.nPush = 0;
    for (int i = 0; i < 700; ++i) { r.car.nPush = 0; r.step(); if (r.car.wk.impact) for (const Contact& c : r.car.con) if (c.body < 0 && c.kind <= kWheelWorld) { worst[c.kind] = maxf(worst[c.kind], len(c.other)); ++seen[c.kind]; } }
    const double e = 100 * (booked(r.car, r.w) - E0) / K0; if (std::fabs(e) > std::fabs(off)) off = e;
  }
  const char* const name[4] = {"skin", "nodes", "members on edges", "wheels"}; for (int i = 0; i < 4; ++i) { CHECK(seen[i] > 100); METRIC((std::string("speed of the ground under ") + name[i]).c_str(), worst[i], 0, 2e-4, "m/s"); }
  METRIC("energy unaccounted for", off, -2, 2, "%");
}
