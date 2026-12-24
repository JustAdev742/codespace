// Stage 1 tests: deterministic math, SIMD consistency, and the node-beam baseline.
#include "test.h"
#include "../bench/parts.h"
using namespace sh;

TEST(math, elementary_functions) {
  double e = 0;
  for (int i = -4000; i <= 4000; ++i) {
    double x = i * 0.01;
    e = std::fmax(e, std::fabs(dsin(x) - std::sin(x)));
    e = std::fmax(e, std::fabs(dcos(x) - std::cos(x)));
    e = std::fmax(e, std::fabs(datan(x) - std::atan(x)));
    e = std::fmax(e, std::fabs(dexp(x * 0.3) / std::exp(x * 0.3) - 1));
    if (i > 0) e = std::fmax(e, std::fabs(dlog(x) - std::log(x)));
    e = std::fmax(e, std::fabs(datan2(x, 1.3 - 0.01 * x) - std::atan2(x, 1.3 - 0.01 * x)));
  }
  METRIC("max error of sin/cos/atan/exp/log", e, 0, 2e-8, "");
}

TEST(math, quaternion_roundtrip) {
  Rng r(5);
  float worst = 0;
  for (int i = 0; i < 2000; ++i) {
    quat q = qnorm({r.range(-1, 1), r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)});
    quat p = frommat(tomat(q));
    v3 v{r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)};
    worst = maxf(worst, len(rotate(q, v) - rotate(p, v)));
    worst = maxf(worst, len(rotate(q, v) - rotate(fromAxisAngle(norm(rotvec(q)), len(rotvec(q))), v)));
  }
  METRIC("quaternion/matrix/rotvec error", worst, 0, 1e-5, "");
}

TEST(math, simd_matches_scalar) {
  Rng r(9);
  for (int n = 0; n < 1000; ++n) {
    float a[4], b[4], o[4];
    for (int i = 0; i < 4; ++i) { a[i] = r.range(-10, 10); b[i] = r.range(-10, 10); }
    f4 x = load4(a), y = load4(b);
#define SAME(vec, expr) store4(o, vec); for (int i = 0; i < 4; ++i) CHECK(o[i] == (expr))
    SAME(x + y, a[i] + b[i]); SAME(x * y, a[i] * b[i]); SAME(x / y, a[i] / b[i]);
    SAME(min4(x, y), minf(a[i], b[i])); SAME(max4(x, y), maxf(a[i], b[i]));
    SAME(select4(lt(x, y), x, y), a[i] < b[i] ? a[i] : b[i]);
    SAME(sqrt4(abs4(x)), std::sqrt(std::fabs(a[i]))); SAME(-x, -a[i]);
    int m = movemask(lt(x, y)); for (int i = 0; i < 4; ++i) CHECK(((m >> i) & 1) == (a[i] < b[i]));
    f4 p = x, q = y, s = x + y, t = x - y; transpose4(p, q, s, t);
    store4(o, p); CHECK(o[0] == a[0] && o[1] == b[0] && o[2] == a[0] + b[0] && o[3] == a[0] - b[0]);
    store4(o, t); CHECK(o[0] == a[3] && o[1] == b[3] && o[2] == a[3] + b[3] && o[3] == a[3] - b[3]);
  }
}

// ---- baseline ---------------------------------------------------------------
// The baseline has to be a fair opponent, so it is validated like the engine is.

TEST(baseline, lattice_matches_beam_theory) {
  auto s = parts::tube(0.05, 0.002);
  const double L = 1.5, r = 0.08; const int bays = 14;
  auto areas = parts::calibrate(s, L, bays, r);
  CHECK(areas.size() == 2);
  auto lat = parts::buildLattice(parts::cantilever("tube", s, L, 1), {bays, r}, &areas);
  auto K = parts::latticeStiffness(lat.nb);
  int n = lat.nb.numNodes();
  std::vector<double> m(3 * n);
  for (int i = 0; i < n; ++i) for (int k = 0; k < 3; ++k) m[3 * i + k] = lat.nb.pos[4 * i + 3] > 0 ? lat.nb.m[i] : 0;
  double hz = parts::naturalHz(K, m, 1, 0)[0], th = parts::firstBendingHz(s, L);
  METRIC("lattice first bending frequency / theory", hz / th, 0.97, 1.03, "");
  INFO("explicit stability limit", parts::maxOmega(K, m) / 2, "Hz");

  // Time-domain: the explicit solver itself must reproduce the static deflection.
  double wmax = parts::maxOmega(K, m); float dt = (float)(1.6 / wmax);
  auto dyn = parts::buildLattice(parts::cantilever("tube", s, L, 1), {bays, r, 0.02}, &areas);
  dyn.nb.finalize();
  double P = 1000, w = 0  /* large enough that float round-off at tiny steps is negligible */, avg = 0; int steps = (int)(3.0 / dt);
  for (int i = 0; i < steps; ++i) {
    for (int k : dyn.cluster[1]) dyn.nb.addForce(dyn.nb.nodeOf(k), {0, 0, (float)(P / 3)});
    for (int k = 0; k < n; ++k) dyn.nb.setVel(k, dyn.nb.v(k) * (1 - 8 * dt));  // settle
    dyn.nb.step(dt);
  }
  for (int k : dyn.cluster[1]) w += dyn.nb.p(dyn.nb.nodeOf(k)).z / 3;
  for (int k : dyn.cluster[0]) avg += dyn.nb.p(dyn.nb.nodeOf(k)).z / 3;
  METRIC("explicit tip deflection / theory", (w - avg) / parts::tipDeflection(s, L, P), 0.97, 1.03, "");
}

TEST(baseline, undamped_energy_is_conserved) {
  // A softer material keeps the step near the solver's usual 2000 Hz range; at
  // 60 kHz single-precision round-off alone adds about 2% per second.
  auto s = parts::tube(0.05, 0.002); s.E /= 100; s.G /= 100;
  auto areas = parts::calibrate(s, 1.5, 14, 0.08);
  CHECK(areas.size() == 2);
  auto lat = parts::buildLattice(parts::cantilever("tube", s, 1.5, 1), {14, 0.08}, &areas);
  lat.nb.finalize();
  for (int i = 0; i < lat.nb.numNodes(); ++i) if (lat.nb.pos[4 * i + 3] > 0) lat.nb.setVel(i, {0, 0, sq(lat.nb.p(i).x)});
  double e0 = lat.nb.kinetic() + lat.nb.elastic();
  float dt = 1.0f / 6000;
  for (int i = 0; i < 6000; ++i) lat.nb.step(dt);
  double e1 = lat.nb.kinetic() + lat.nb.elastic();
  METRIC("energy after 1 s / start", e1 / e0, 0.98, 1.02, "");
}

TEST(baseline, plastic_impact_energy_balance) {
  // A tube dropped end-on onto a rigid floor: all lost energy must be booked.
  auto s = parts::tube(0.05, 0.002);
  auto areas = parts::calibrate(s, 1.0, 10, 0.08);
  parts::LatticeOpts o{10, 0.08, 0.01, true};
  auto part = parts::cantilever("tube", s, 1.0, 1); part.clamped.clear();
  for (auto& p : part.nodes) p = {0, 0, p.x + 0.05f};
  part.members[0].up = {1, 0, 0};
  CHECK(areas.size() == 2);
  auto lat = parts::buildLattice(part, o, &areas);
  lat.nb.planes = {{{0, 0, 1}, 0, 0.5f}};
  lat.nb.kContact = 3e7f;
  lat.nb.finalize();
  for (int i = 0; i < lat.nb.numNodes(); ++i) lat.nb.setVel(i, {1, 0, -15});
  double e0 = lat.nb.kinetic();
  float dt = 1.0f / 100000;
  for (int i = 0; i < 10000; ++i) lat.nb.stepLedger(dt);
  double e1 = lat.nb.kinetic() + lat.nb.elastic();
  auto& l = lat.nb.led;
  METRIC("plastic share of initial energy", l.plastic / e0, 0.05, 1.0, "");
  METRIC("energy unaccounted for", std::fabs(e0 - e1 - (l.plastic + l.damping + l.friction + l.contact + l.fracture)) / e0, 0, 0.05, "");  // baseline only: its ledger is first order in dt
}
