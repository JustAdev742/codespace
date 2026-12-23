// The undamaged frame as a rigid body with a few vibrations (flex.h), and the two solvers a car changes between.
#include "test.h"
#include "car_rig.h"
#include "frame_rig.h"
using namespace sh;

namespace {
// How far apart two points of the frame move along z under unit forces there, from the modes alone.
double giveOf(const Model& m, const Attach& a, const Attach& b) {
  const auto at = [&](const Attach& p) { return m.flex.node[p.node].load({0, 0, 1}, cross(p.r - m.frame.nodes[p.node].x, {0, 0, 1})); };
  const Vec6 p = at(a), q = at(b); double s = 0; for (int k = 0; k < m.flex.n; ++k) s += (double)p[k] * q[k] / m.flex.k[k]; return s;
}
void motion(const Vehicle& v, double P[3], double L[3]) {          // momentum of the frame, node by node, and of the wheel carriers
  for (int k = 0; k < 3; ++k) P[k] = L[k] = 0;
  const auto add = [&](v3 x, v3 u, float mass, v3 h) { const v3 p = u * mass, l = cross(x, p) + h; for (int k = 0; k < 3; ++k) { P[k] += p[k]; L[k] += l[k]; } };
  for (int i = 0; i < v.m->frame.nodes.n; ++i) { const BodyState b = v.nodeWorld(i); add(b.p, b.v, v.m->frame.nodes[i].m, b.w * v.m->frame.nodes[i].J); }
  for (int i = 0; i < v.m->carriers.n; ++i) { const BodyState& b = v.carrier[i]; const m3 R = tomat(b.q); const v3 I = v.m->carriers[i].inertia, w = tmul(R, b.w); add(b.p, b.v, v.m->carriers[i].mass, R * v3{I.x * w.x, I.y * w.y, I.z * w.z}); }
}
}  // namespace

// First two bending vibrations of a free uniform beam: (4.7300 / L)^2 and (7.8532 / L)^2 times sqrt(E I / mass per length)
// (Blevins, Formulas for Natural Frequency and Mode Shape, 1979, table 8-1). Found from loads at the ends only.
TEST(flex, modes_of_a_free_tube) {
  FrameRig r; constexpr int kParts = 24; const double L = 2; double mass, I; const BeamSection s = tubeSection(0.06, 0.003, mass, I);
  for (int i = 0; i <= kParts; ++i) r.node({(float)(L * i / kParts), 0, 0}, (float)(mass * L / kParts * (i == 0 || i == kParts ? 0.5 : 1)), 1e-5f);
  for (int i = 0; i < kParts; ++i) r.beam(i, i + 1, s);
  for (int e : {0, kParts}) { StrutDef d{}; d.a.body = -1; d.a.node = e; d.a.r = r.m.frame.nodes[e].x; d.b.body = 0; r.m.struts.push(d); }
  r.m.frame.finish(); findModes(r.m); const FlexDef& X = r.m.flex; double w[2] = {1e30, 1e30};
  for (int k = 0; k < X.n; ++k) { const double q = std::sqrt((double)X.k[k]); if (q < w[0]) { w[1] = w[0]; w[0] = q; } else if (q < w[1]) w[1] = q; }
  const double c = std::sqrt(FrameRig::E * I / mass) / (L * L);
  METRIC("first bending frequency / theory", w[0] / (4.7300 * 4.7300 * c), 0.97, 1.03, ""); METRIC("second bending frequency / theory", w[1] / (7.8532 * 7.8532 * c), 0.97, 1.05, "");      // a shape that only resembles the mode vibrates faster
}

// Passenger cars twist by one degree under 17 to 40 kN m (Danielsson, Gonzalez Cocana, Ekstrom et al., Influence of body
// stiffness on vehicle dynamics characteristics, 24th IAVSD Symposium 2015, p. 45-56; docs/reference-data.md, 3.1).
TEST(flex, generated_bodies) {
  for (const char* c : {"sedan", "hatch", "coupe", "pickup", "truck", "bus", "buggy"}) {
    CarRig r(c); const Model& m = r.m; float low = 1e9f; for (int k = 0; k < m.flex.n; ++k) low = minf(low, std::sqrt(m.flex.k[k]) / (2 * kPi)); char n[80];
    std::snprintf(n, sizeof n, "flex/%s_steady_give_covered_by_the_modes", c); METRIC(n, m.flex.part, 0.6, 1, "");
    std::snprintf(n, sizeof n, "flex/%s_lowest_mode", c); METRIC(n, low, 0, 1e9, "Hz");
    const StrutDef* s[4] = {}; for (const StrutDef& d : m.struts) if (d.a.node >= 0) s[(d.a.r.x > -0.3f * m.wheelbase ? 0 : 2) + (d.a.r.y > 0 ? 0 : 1)] = &d;
    if (!s[0] || !s[1] || !s[2] || !s[3]) continue;
    // A torque about x at the front struts, held at the rear ones.
    const double tf = s[0]->a.r.y - s[1]->a.r.y, tr = s[2]->a.r.y - s[3]->a.r.y, F[4] = {1 / tf, -1 / tf, -1 / tr, 1 / tr}; double turn = 0; for (int i = 0; i < 4; ++i) for (int j = 0; j < 4; ++j) turn += F[i] * F[j] * giveOf(m, s[i]->a, s[j]->a);
    std::snprintf(n, sizeof n, "flex/%s_torsional_stiffness", c); const bool car = r.spec.style != kTruck && r.spec.style != kBus && r.spec.style != kBuggy; METRIC(n, kPi / 180 / turn / 1000, car ? 17 : 0, car ? 40 : 1e9, "kN m/deg");
  }
}

// Waking the structure hands the motion of the modes to the nodes. Nothing may appear or vanish.
TEST(flex, waking_keeps_momentum_and_energy) {
  double worstP = 0, worstL = 0, worstE = 0, booked = 0, held = 0;
  for (int node : {0, 11, 40}) {
    CarRig r("sedan"); r.reset(20); Vehicle& v = r.car; for (int k = 0; k < kModes; ++k) { v.s->fv[k] = (k & 1 ? -1.0f : 1.0f) * 2; v.s->fq[k] += 2 / std::sqrt(r.m.flex.k[k]); }
    double P[3], L[3], Q[3], M[3]; motion(v, P, L); const double E = v.kinetic() + v.potential(r.w.gravity), was = v.s->led.projection; v.rouse(node); v.wakeWanted(); motion(v, Q, M); const double E1 = v.kinetic() + v.potential(r.w.gravity), lost = v.s->led.projection - was;
    int up = 0; for (int i = 0; i < r.m.frame.nodes.n; ++i) up += v.node[i].cluster < 0; CHECK(up > 0); for (int k = 0; k < 3; ++k) { worstP = std::max(worstP, std::fabs(Q[k] - P[k])); worstL = std::max(worstL, std::fabs(M[k] - L[k])); }
    double flex = 0; for (int k = 0; k < kModes; ++k) flex += 0.5 * 2 * 2 * 2; held = flex; booked = std::max(booked, std::fabs(lost)); worstE = std::max(worstE, std::fabs(E1 + lost - E));
  }
  METRIC("momentum change", worstP, 0, 0.1, "N s"); METRIC("angular momentum change", worstL, 0, 0.3, "N m s");
  METRIC("energy in the vibrations", held, 1, 1e9, "J"); METRIC("energy that the rigid rest cannot hold, booked", booked, 0, 1e9, "J"); METRIC("energy not accounted for", worstE, 0, 0.3, "J");
}

// A standing frame sags under what it carries. When its structure has been awake and goes back to sleep, the sag must be there
// once: not as stress locked into the members and then again as the modes bend under the same loads.
TEST(flex, sag_is_kept_once) {
  for (const char* c : {"sedan", "pickup", "truck"}) {
    CarRig r(c); r.reset(); Vehicle& v = r.car; v.sleepless = true; r.run(3); const int n = r.m.frame.nodes.n; std::vector<v3> was(n);
    const auto shape = [&](int i) { const v3 a = v.nodeWorld(0).p; return unrotate(v.s->chassis().q, v.nodeWorld(i).p - a); };
    const auto elastic = [&] { double e = v.flexEnergy(); for (int i = 0; i < r.m.frame.beams.n; ++i) e += v.beamStored(i); return e; };
    for (int i = 0; i < n; ++i) was[i] = shape(i); const double E = elastic(); for (int i = 0; i < n; ++i) v.rouse(i); r.step(); const int up = v.nAwake; r.run(3);
    double worst = 0; for (int i = 0; i < n; ++i) worst = std::max(worst, (double)len(shape(i) - was[i])); char k[80];
    CHECK(up > n / 2 && v.nAwake == 0 && v.s->flexing); std::snprintf(k, sizeof k, "sag/%s_moved_by", c); METRIC(k, 1000 * worst, 0, 2, "mm"); std::snprintf(k, sizeof k, "sag/%s_energy", c); METRIC(k, elastic() / E, 0.7, 1.4, "of what it was");
  }
}

// Driving and crashing are stepped by different solvers. A car must not feel which one is at work.
TEST(flex, both_solvers_ride_alike) {
  for (const char* c : {"sedan", "truck"}) {
    double top[2][6]; for (int mode = 0; mode < 2; ++mode) {
      CarRig r(c); r.reset(); r.run(1); r.car.sleepless = true; r.car.crashSolver = mode; r.car.s->chassis().w.y += 0.1f;
      for (int k = 0; k < 6; ++k) { top[mode][k] = 0; for (int i = 0; i < 80; ++i) { r.step(); top[mode][k] = std::max(top[mode][k], std::fabs((double)r.car.s->chassis().w.y)); } }
    }
    double worst = 0; for (int k = 0; k < 6; ++k) worst = std::max(worst, std::fabs(top[1][k] - top[0][k])); char n[80];
    std::snprintf(n, sizeof n, "flex/%s_pitch_left_after_1_s", c); METRIC(n, top[0][5] / 0.1, 0, 0.5, "of the first"); std::snprintf(n, sizeof n, "flex/%s_largest_difference", c); METRIC(n, 100 * worst / 0.1, 0, 2, "%");
  }
}
TEST(flex, both_solvers_drive_alike) {
  double x[2], y[2], a[2]; for (int mode = 0; mode < 2; ++mode) {
    CarRig r("sedan"); r.reset(20); r.car.controls.device = kWheel; r.car.crashSolver = mode; r.car.controls.throttle = 0.3f;
    for (int i = 0; i < 1600; ++i) { const float t = i / 400.0f; r.car.controls.steer = 0.12f * fsin(2 * t); r.step(); } x[mode] = r.pos().x; y[mode] = r.pos().y; const v3 f = rotate(r.car.s->chassis().q, {1, 0, 0}); a[mode] = std::atan2(f.y, f.x);
  }
  METRIC("distance after 4 s", x[0], 60, 120, "m"); METRIC("difference along", x[1] - x[0], -0.1, 0.1, "m"); METRIC("difference across", y[1] - y[0], -0.1, 0.1, "m"); METRIC("difference in heading", (a[1] - a[0]) * 180 / kPi, -0.3, 0.3, "deg");
}
