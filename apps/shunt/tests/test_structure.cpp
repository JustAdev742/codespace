// Structure tests: frame elements against beam theory, energy and momentum bookkeeping of
// yielding, breaking, waking up and settling.
#include "test.h"
#include "frame_rig.h"
using namespace sh;

// Tube of n elements along +x, clamped at the anchor.
static void cantilever(FrameRig& r, double L, int n, const BeamSection& s, double mass) {
  r.node({0, 0, 0}, 1e9f, 1e9f); float seg = (float)(L / n), ml = (float)(mass * seg);
  for (int i = 1; i <= n; ++i) { r.node({seg * i, 0, 0}, i == n ? ml / 2 : ml, 1e-3f); r.beam(i - 1, i, s); }
}

TEST(structure, cantilever_bending) {
  for (int elements : {1, 2, 6}) {
    FrameRig r; double q, I; BeamSection s = tubeSection(0.05, 0.002, q, I); const double L = 1.5; cantilever(r, L, elements, s, q);
    r.m.frame.nodes[elements].m += 40; r.start(); r.wakeAll(); r.weight(9.81f);
    for (int i = 0; i < 1600; ++i) { r.step(); r.damp(0.97f); }
    double want = 0; for (int i = 1; i <= elements; ++i) { double a = L * i / elements, P = r.m.frame.nodes[i].m * 9.81; want += P * a * a * (3 * L - a) / (6 * FrameRig::E * I); }
    double got = -(r.v.nodeWorld(elements).p.z - r.v.nodeWorld(0).p.z);
    char nm[64]; std::snprintf(nm, sizeof nm, "tip deflection / beam theory, %d elements", elements); METRIC(nm, got / want, 0.97, 1.03, "");
  }
}

TEST(structure, tube_torsion) {
  FrameRig r; double q, I; BeamSection s = tubeSection(0.05, 0.002, q, I); const double L = 1.5; cantilever(r, L, 4, s, q);
  int tip = 4, end = r.node({(float)L, 0.4f, 0}, 25); r.beam(tip, end, s); r.start(); r.wakeAll(); r.weight(9.81f);
  for (int i = 0; i < 1600; ++i) { r.step(); r.damp(0.97f); }
  quat qt = r.v.nodeWorld(tip).q; double twist = 2 * std::asin(std::fabs(qt.x)), T = 25 * 9.81 * (r.v.nodeWorld(end).p.y - r.v.nodeWorld(tip).p.y), want = T * L / (FrameRig::G * 2 * I);
  METRIC("twist / torsion theory", twist / want, 0.97, 1.03, "");
}

// A free ladder frame rings in its lowest modes for four seconds.
TEST(structure, ringing_frame_keeps_its_energy) {
  FrameRig r; double q, I; BeamSection s = tubeSection(0.06, 0.003, q, I); const int n = 7; const float seg = 0.6f;
  for (int i = 0; i < n; ++i) for (int y = 0; y < 2; ++y) r.node({seg * i, y ? 0.4f : -0.4f, 0}, (float)(q * (seg + 0.4)) + 12, 0.02f);
  for (int i = 0; i < n; ++i) { r.beam(2 * i, 2 * i + 1, s); if (i) { r.beam(2 * i - 2, 2 * i, s); r.beam(2 * i - 1, 2 * i + 1, s); } }
  r.m.frame.anchor = 6; r.start(); r.wakeAll();
  for (int i = 0; i < 2 * n; ++i) if (i != 6) { float x = (i / 2 - 3) / 3.0f; r.v.node[i].b.v = {0, 0, 1.2f * (x * x - 0.45f) + 0.8f * x * (i & 1 ? 1.0f : -1.0f)}; }
  r.step(4); double E0 = r.energy(); int up = 0; float last = 0; double lo = E0, hi = E0; const int steps = 1600;
  for (int i = 0; i < steps; ++i) { r.step(); float z = r.v.nodeWorld(0).p.z - r.v.nodeWorld(6).p.z; if (last <= 0 && z > 0) ++up; last = z; double e = r.energy(); lo = std::fmin(lo, e); hi = std::fmax(hi, e); }
  double E1 = r.energy(), f = up / (steps / 400.0), zeta = std::log(E0 / E1) / (2 * 2 * M_PI * f * steps / 400.0);
  METRIC("lowest ringing frequency", f, 5, 60, "Hz"); METRIC("added damping", 100 * std::fabs(zeta), 0, 0.02, "% of critical"); METRIC("energy band", (hi - lo) / E0, 0, 0.02, "");
}

// Material damping is what the model asks for, not more: ratio = beta * omega / 2.
TEST(structure, material_damping_is_booked) {
  FrameRig r; double q, I; BeamSection s = tubeSection(0.05, 0.002, q, I); cantilever(r, 1.5, 6, s, q); r.start({0, 0, 0}, 6e-5f); r.wakeAll();
  for (int i = 1; i <= 6; ++i) r.v.node[i].b.v = {0, 0, 2.0f * sq(i / 6.0f)};
  double E0 = r.energy(); r.step(400); double E1 = r.energy(), lost = E0 - E1;
  METRIC("damping booked / energy lost", r.v.s->led.material / lost, 0.97, 1.03, "");
}

// A mass is thrown at a wall with a crushable rail in between.
TEST(structure, axial_crush_absorbs_the_energy) {
  FrameRig r; double q, I; BeamSection s = tubeSection(0.08, 0.002, q, I); r.node({0, 0, 0}, 1e9f, 1e9f); int a = r.node({0.5f, 0, 0}, 2, 0.01f), b = r.node({1.0f, 0, 0}, 600, 10);
  for (int i = 0; i < 2; ++i) { BeamDef& d = r.beam(i ? a : 0, i ? b : a, s); d.Nt = 3e5f; d.Nc = 1.0e5f; d.peak = 1.3f; d.My = d.Mz = d.T = 2e4f; }
  r.start(); r.wakeAll(); r.v.node[b].b.v = {-13, 0, 0}; double E0 = r.energy(); r.step(160);
  double E1 = r.energy(), crush = 1.0 - (r.v.nodeWorld(b).p.x - r.v.nodeWorld(0).p.x), P = r.v.s->led.plastic + r.v.s->led.material;
  METRIC("crush", crush, 0.42, 0.52, "m"); METRIC("energy balance error", std::fabs(E0 - E1 - P) / E0, 0, 0.01, ""); METRIC("plastic share", r.v.s->led.plastic / E0, 0.9, 1.01, "");
}

// The same with a sideways throw: the rail folds over at hinges.
TEST(structure, plastic_hinge_dissipates_moment_times_angle) {
  FrameRig r; double q, I; BeamSection s = tubeSection(0.05, 0.002, q, I); cantilever(r, 1.0, 4, s, q); r.m.frame.nodes[4].m += 20;
  for (BeamDef& d : r.m.frame.beams) { d.My = d.Mz = d.T = 1500; d.Nt = d.Nc = 9e4f; d.peak = 1; d.soften = 1; }
  r.start(); r.wakeAll(); r.v.node[4].b.v = {0, 0, -12}; double E0 = r.energy(); r.step(200); double E1 = r.energy();
  v3 tip = r.v.nodeWorld(4).p; double turn = 0; for (int i = 0; i < 4; ++i) turn += r.v.beam[i].turnA + r.v.beam[i].turnB;
  METRIC("hinge rotation", turn, 0.5, 1.6, "rad"); METRIC("plastic work / (moment x rotation)", r.v.s->led.plastic / (1500 * turn), 0.85, 1.05, "");
  METRIC("energy balance error", std::fabs(E0 - E1 - r.v.s->led.plastic - r.v.s->led.material) / E0, 0, 0.02, ""); METRIC("tip drop", -tip.z, 0.3, 1.0, "m");
}

// Steel hardens as it flows. A bar pushed past its limit yields later the next time, whichever way, by what the plastic turn of its hinge
// has earned it: M = M0 (1 + h turn / (turn + 0.02)).
TEST(structure, metal_that_has_flowed_yields_later) {
  const auto pushes = [](float harden, float out[3], float turned[2]) {
    FrameRig r; double q, I; BeamSection s = tubeSection(0.05, 0.002, q, I); cantilever(r, 1.0, 1, s, q); r.m.frame.nodes[1].m = 40; r.m.frame.nodes[1].J = 2;
    BeamDef& d = r.m.frame.beams[0]; d.My = d.Mz = d.T = 1500; d.Nt = d.Nc = 9e5f; d.peak = 1; d.soften = 1; d.harden = harden; r.start(); r.wakeAll();
    // The tip is led sideways at walking pace, back and forth; what it pushes back with times the length is the moment at the root.
    for (int go = 0; go < 3; ++go) {
      float most = 0; const float v = go == 1 ? -0.4f : 0.4f; const int n = go ? 80 : 60;
      for (int i = 0; i < n; ++i) { r.v.node[1].b.v = {0, 0, v}; r.v.node[1].b.w = {0, 0, 0}; r.step(1); float st[6]; r.v.beamNow(0, st); most = std::max(most, std::max(std::fabs(st[2]), std::fabs(st[3]))); if (go < 2) turned[go] = r.v.beam[0].turnA; }
      out[go] = most;
    }
  };
  float with[3], without[3], turn[2], none[2]; pushes(0.25f, with, turn); pushes(0, without, none);
  METRIC("moment without hardening, first push", without[0] / 1500, 0.97, 1.03, ""); METRIC("without hardening, third push / first", without[2] / without[0], 0.97, 1.03, "");
  METRIC("plastic turn after the first push", turn[0], 0.01, 0.2, "rad"); METRIC("moment in the push back / formula", with[1] / (1500 * (1 + 0.25f * turn[1] / (turn[1] + 0.02f))), 0.95, 1.05, ""); METRIC("third push / first", with[2] / with[0], 1.02, 1.25, "");
}

// Free structure hit by random blows: the solver, waking and settling all conserve momentum.
TEST(structure, momentum_and_energy_across_waking_and_settling) {
  FrameRig r; double q, I; BeamSection s = tubeSection(0.05, 0.002, q, I); Rng g(4);
  for (int i = 0; i < 12; ++i) r.node({0.5f * (i % 4), 0.6f * (i / 4), 0.2f * (i % 3)}, g.range(4, 20), 0.05f);
  for (int i = 0; i < 12; ++i) for (int j = i + 1; j < 12; ++j) if (len(r.m.frame.nodes[i].x - r.m.frame.nodes[j].x) < 0.95f) { BeamDef& d = r.beam(i, j, s); d.My = d.Mz = d.T = 900; d.Nt = 9e4f; d.Nc = 5e4f; }
  r.m.frame.anchor = 5; r.start({0, 0, 0}, 6e-5f); r.v.s->chassis().v = {3, -2, 1}; r.v.s->chassis().w = {0.5f, 1.5f, -2};
  v3 P0, L0, P, L; r.momentum(P0, L0); double E0 = r.energy(); r.wakeAll(); r.momentum(P, L); double E1 = r.energy();
  METRIC("momentum change on waking", len(P - P0) / len(P0), 0, 1e-5, ""); METRIC("spin change on waking", len(L - L0) / len(L0), 0, 1e-5, ""); METRIC("energy change on waking", std::fabs(E1 / E0 - 1), 0, 1e-5, "");
  for (int i = 0; i < 12; ++i) if (i != 5) { r.v.node[i].b.v += {g.range(-6, 6), g.range(-6, 6), g.range(-6, 6)}; }
  r.momentum(P0, L0); E0 = r.energy(); r.step(200); r.momentum(P, L);
  METRIC("momentum drift in 0.5 s", len(P - P0) / len(P0), 0, 1e-4, ""); METRIC("spin drift in 0.5 s", len(L - L0) / len(L0), 0, 1e-3, "");
  int n = 0; while (r.v.nAwake && n++ < 800) r.v.step(r.w, r.dt);
  r.momentum(P, L); const Ledger& e = r.v.s->led;
  CHECK(r.v.nAwake == 0); METRIC("time until settled", n * r.dt, 0, 1.2, "s"); METRIC("momentum change overall", len(P - P0) / len(P0), 0, 2e-4, ""); METRIC("spin change overall", len(L - L0) / len(L0), 0, 2e-3, "");
  METRIC("energy lost by settling", e.projection / E0, 0, 0.02, "");
}

// One end of a stiff truss is struck. Most of its joints ring at 1 to 2 kHz, close to yield, which no 400 Hz step resolves;
// the plastic work that is booked then falls short of the energy that is lost by a few percent. The gap has to close with
// the time step, and it does not depend on how long the structure goes on ringing.
TEST(structure, energy_books_of_a_struck_truss_converge) {
  double err[2]; int k = 0;
  for (int hz : {400, 3200}) {
    FrameRig r; r.dt = 1.0f / hz; double q, I; BeamSection s = tubeSection(0.05, 0.002, q, I); Rng g(4);
    for (int i = 0; i < 12; ++i) r.node({0.5f * (i % 4), 0.6f * (i / 4), 0.2f * (i % 3)}, g.range(20, 80), 0.05f);
    for (int i = 0; i < 12; ++i) for (int j = i + 1; j < 12; ++j) if (len(r.m.frame.nodes[i].x - r.m.frame.nodes[j].x) < 0.95f) { BeamDef& d = r.beam(i, j, s); d.My = d.Mz = d.T = 900; d.Nt = 9e4f; d.Nc = 5e4f; }
    r.m.frame.anchor = 5; r.start({0, 0, 0}, 6e-5f); r.wakeAll();
    for (int i = 0; i < 12; i += 4) r.v.node[i].b.v += {14, 5, 0};
    double E0 = r.energy(); for (int n = 0; r.v.nAwake && n < 2 * hz; ++n) r.v.step(r.w, r.dt);
    const Ledger& e = r.v.s->led; err[k++] = std::fabs(E0 - r.energy() - e.plastic - e.material - e.projection) / E0;
  }
  METRIC("energy balance error at 400 Hz", err[0], 0, 0.06, ""); METRIC("energy balance error at 3200 Hz", err[1], 0, 0.02, "");
}
