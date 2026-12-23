// Part benchmark: a steel tube, a box rail and a ladder frame, each ringing in its first mode, with the engine's frame
// solver and with the node-beam baseline. The exact answer comes from a dense eigenvalue solve of the same part with
// Euler-Bernoulli elements in double precision (parts.cpp), which for the two cantilevers agrees with beam theory.
//
// Every node starts with the velocity of the mode's shape. The part then has to swing at the exact frequency with the
// exact amplitude v0 / (2 pi f), and keep swinging: whatever amplitude is lost is damping made by the solver.
#include "frames.h"
#include "../tests/frame_rig.h"
#include "parts.h"
#include <chrono>
#include <cmath>
#include <cstring>
using namespace sh;
using namespace parts;

namespace {
double now() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(); }

Part refine(const Part& p, int k) {                        // k elements per member
  Part f = p; f.members.clear();
  for (auto& m : p.members) for (int i = 1, prev = m.a; i <= k; ++i) { int next = m.b; if (i < k) { next = (int)f.nodes.size(); f.nodes.push_back(lerp(p.nodes[m.a], p.nodes[m.b], (float)i / k)); } f.members.push_back({prev, next, m.sec, m.up}); prev = next; }
  return f;
}
void lump(const Part& p, std::vector<double>& m, std::vector<double>& J) {
  m.assign(p.nodes.size(), 0); J.assign(p.nodes.size(), 0);
  for (auto& e : p.members) { const Section& s = p.secs[e.sec]; const double L = len(p.nodes[e.b] - p.nodes[e.a]); for (int i : {e.a, e.b}) { m[i] += 0.5 * s.rho * s.A * L; J[i] += 0.5 * s.rho * (s.Iy + s.Iz) * L; } }
}

// The parts lie at an odd angle. Exactly along an axis some directions stay at rest but for values that die away towards
// zero, and processors take many times longer over such denormal numbers. Real structures never see that.
const quat kTilt = fromAxisAngle({0.267261f, 0.534522f, 0.801784f}, 0.7f); const v3 kUp = rotate(kTilt, {0, 0, 1}), kAcross = rotate(kTilt, {0, 1, 0});

struct Mode {                                              // first mode of the part, from a fine mesh
  Part fine; std::vector<double> shape; double hz = 0, scale = 1;
  explicit Mode(const Part& p) : fine(refine(p, p.members.size() == 1 ? 24 : 8)) {
    std::vector<double> m, J, d; lump(fine, m, J); for (size_t i = 0; i < m.size(); ++i) for (int k = 0; k < 6; ++k) d.push_back(k < 3 ? m[i] : J[i]);
    for (int c : p.clamped) for (int k = 0; k < 6; ++k) d[6 * c + k] = 0;
    std::vector<std::vector<double>> s; const auto h = naturalHz(frameStiffness(fine), d, 4, p.clamped.empty() ? 6 : 0, &s); size_t pick = 0; auto tip = [](const std::vector<double>& q, v3 d) { return q[6] * d.x + q[7] * d.y + q[8] * d.z; };
    // Of a cantilever, the mode that swings up and down. A round section bends as easily sideways: its shape is turned upright.
    if (!p.clamped.empty()) while (pick + 1 < s.size() && std::fabs(tip(s[pick], kUp)) < 0.05 * std::fabs(tip(s[pick], kAcross))) ++pick;
    hz = h[pick]; shape = s[pick];
    if (!p.clamped.empty()) {
      const double y = tip(shape, kAcross), z = tip(shape, kUp); const quat turn = fromAxisAngle(rotate(kTilt, {1, 0, 0}), (float)std::atan2(y, z));
      for (size_t i = 0; i < fine.nodes.size(); ++i) for (int k = 0; k < 6; k += 3) { double* q = &shape[6 * i + k]; const v3 u = rotate(turn, v3{(float)q[0], (float)q[1], (float)q[2]}); q[0] = u.x; q[1] = u.y; q[2] = u.z; }
    }
    double top = 0; for (size_t i = 0; i < fine.nodes.size(); ++i) for (int k = 0; k < 3; ++k) top = std::max(top, std::fabs(shape[6 * i + k])); scale = 2 * M_PI * hz * 0.002 / top;      // swings by 2 mm
  }
  void at(v3 x, v3& v, v3& w) const {                      // velocity and spin of the member axis nearest to x
    double best = 1e30; for (auto& e : fine.members) {
      const v3 a = fine.nodes[e.a], d = fine.nodes[e.b] - a; const float t = clampf(dot(x - a, d) / dot(d, d), 0, 1); const double q = len2(x - a - d * t); if (q >= best) continue; best = q;
      auto get = [&](int n, int k) { return v3{(float)(shape[6 * n + k] * scale), (float)(shape[6 * n + k + 1] * scale), (float)(shape[6 * n + k + 2] * scale)}; };
      const v3 axis = a + d * t; w = lerp(get(e.a, 3), get(e.b, 3), t); v = lerp(get(e.a, 0), get(e.b, 0), t) + cross(w, x - axis);
    }
  }
};

struct Fit { double hz, amp, zeta; };
Fit fit(const std::vector<double>& y, double dt, double guess) {      // frequency from whole cycles, amplitude from a windowed Fourier sum at both ends
  double mean = 0; for (double q : y) mean += q; mean /= (double)y.size(); const double T = (double)y.size() * dt; double first = -1, last = -1; int n = 0;
  for (size_t i = 1; i < y.size(); ++i) if (y[i - 1] < mean && y[i] >= mean) { const double t = ((double)(i - 1) + (mean - y[i - 1]) / (y[i] - y[i - 1])) * dt; if (last < 0) first = last = t; else if (t - last > 0.5 / guess) { last = t; ++n; } }
  if (n < 2) return {0, 0, 1}; const double hz = n / (last - first), len = 0.4 * T;
  auto amp = [&](double t0) { double a = 0, b = 0, w = 0; for (size_t i = (size_t)(t0 / dt); i < y.size() && (double)i * dt < t0 + len; ++i) { const double t = (double)i * dt, h = 0.5 - 0.5 * std::cos(2 * M_PI * (t - t0) / len); a += h * (y[i] - mean) * std::cos(2 * M_PI * hz * t); b += h * (y[i] - mean) * std::sin(2 * M_PI * hz * t); w += h; } return 2 * std::hypot(a, b) / w; };
  const double a0 = amp(0), a1 = amp(T - len); return {hz, a0, std::log(std::max(a0, 1e-12) / std::max(a1, 1e-12)) / (2 * M_PI * hz * (T - len))};
}
}  // namespace

PartResult ringPart(const char* name, bool engine, float hz, int pieces, double radius, double seconds, int reps) {
  PartResult out; Part p; if (!std::strcmp(name, "tube")) p = cantilever("tube", tube(0.05, 0.002), 1.5, 1); else if (!std::strcmp(name, "rail")) p = cantilever("rail", box(0.12, 0.06, 0.003), 3, 1); else p = ladder(4);
  for (v3& x : p.nodes) x = rotate(kTilt, x); for (Member& e : p.members) e.up = rotate(kTilt, e.up);
  static std::vector<std::pair<std::string, Mode*>> known; const Mode* M = nullptr; for (auto& k : known) if (k.first == name) M = k.second; if (!M) { known.push_back({name, new Mode(p)}); M = known.back().second; }
  const bool free_ = p.clamped.empty(); const int probe = free_ ? 0 : 1; const int steps = (int)(seconds * hz), every = std::max(1, (int)(hz / 2000)); std::vector<double> y; double ms = 1e30;
  if (engine) {
    const Part f = refine(p, pieces); std::vector<double> m, J; lump(f, m, J);
    for (int rep = 0; rep < reps && !(rep && out.broke); ++rep) {
      FrameRig r; r.dt = 1 / hz; for (size_t i = 0; i < f.nodes.size(); ++i) r.node(f.nodes[i], (float)m[i], (float)J[i]);
      for (int c : p.clamped) { r.m.frame.nodes[c].m = 1e9f; r.m.frame.nodes[c].J = 1e9f; }
      for (auto& e : f.members) { const Section& s = f.secs[e.sec]; r.beam(e.a, e.b, {(float)(s.E * s.A), (float)(s.G * s.J), (float)(s.E * s.Iy), (float)(s.E * s.Iz), 0, 0}, 1e12f, e.up); }
      const int anchor = free_ ? 2 : 0; r.m.frame.anchor = anchor; r.start(); r.v.audit = false; r.wakeAll();
      for (int i = 0; i < (int)f.nodes.size(); ++i) { v3 v, w; M->at(f.nodes[i], v, w); BodyState& b = i == anchor ? r.v.s->cl[0].b : r.v.node[i].b; if (i == anchor && !free_) continue; b.v = v; b.w = w; }
      y.clear(); const double t0 = now(); out.broke = false;
      for (int i = 0; i < steps; ++i) { r.step(); if (i % every == 0) { const double z = dot(r.v.nodeWorld(probe).p + tof(r.v.s->origin), kUp); y.push_back(z); if (!(std::fabs(z) < 1)) { out.broke = true; break; } } }
      ms = std::min(ms, now() - t0); out.nodes = (int)f.nodes.size(); out.elements = (int)f.members.size();
    }
  } else {
    std::vector<double> areas; for (size_t k = 0; k < p.secs.size(); ++k) {      // calibrated on the longest straight run of each section
      double run = 0; int n = 1; for (auto& e : p.members) if (e.sec == (int)k) run = len(p.nodes[e.b] - p.nodes[e.a]); if (free_ && k == 0) { run *= 4; n = 4; }
      const auto a = calibrate(p.secs[k], run, pieces * n, radius); if (a.empty()) return out; areas.push_back(a[0]); areas.push_back(a[1]);
    }
    LatticeOpts o; o.baysPerMember = pieces; o.radius = radius;
    for (int rep = 0; rep < reps && !(rep && out.broke); ++rep) {
      Lattice l = buildLattice(p, o, &areas); l.nb.finalize(); for (int i = 0; i < l.nb.numNodes(); ++i) if (l.nb.mass(i) > 0) { v3 v, w; M->at(l.nb.p(i), v, w); l.nb.setVel(i, v); }
      for (int c : p.clamped) for (int k : l.cluster[c]) l.nb.setVel(l.nb.nodeOf(k), {0, 0, 0});
      y.clear(); const double t0 = now(); out.broke = false;
      for (int i = 0; i < steps; ++i) { l.nb.step(1 / hz); if (i % every == 0) { double z = 0; for (int k : l.cluster[probe]) z += dot(l.nb.p(l.nb.nodeOf(k)), kUp) / 3; y.push_back(z); if (!(std::fabs(z) < 1)) { out.broke = true; break; } } }
      ms = std::min(ms, now() - t0); out.nodes = l.nb.numNodes(); out.elements = (int)l.nb.auth.size();
    }
  }
  out.ran = true; out.msPerSecond = ms / seconds; out.hz = M->hz; if (out.broke) return out;
  const Fit f = fit(y, every / (double)hz, M->hz); v3 v, w; M->at(p.nodes[probe], v, w);
  out.freqErr = f.hz / M->hz - 1; out.ampErr = f.amp * 2 * M_PI * M->hz / std::fabs(dot(v, kUp)) - 1; out.damping = 100 * f.zeta; if (!(f.hz > 0) || f.amp > 0.05) out.broke = true;
  return out;
}
