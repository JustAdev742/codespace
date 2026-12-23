#include "car.h"
#include <algorithm>

namespace nb {

namespace {
constexpr int kRays = 16;                        // tread nodes around one side of a wheel
struct Group { float k, c, Fy, H, brk; };
constexpr Group kShell{2.6e6f, 160, 15e3f, 0.10f, 0.45f}, kCell{2.6e6f, 160, 45e3f, 0.10f, 0.45f}, kNose{2.0e6f, 160, 11e3f, 0.10f, 0.6f}, kBlock{3.5e6f, 200, 0, 0, 0}, kArm{3.0e6f, 200, 60e3f, 0.05f, 0.15f};
}  // namespace

Car::Car(const Spec& s, bool light) {
  const float hw = 0.5f * s.width, x1 = s.frontOverhang, x0 = x1 - s.length, xr = -s.wheelbase;
  const float R = 0.328f, wheelMass = 20, carrierMass = 25, engineMass = 190;
  struct N { v3 p; int station, line, level; }; std::vector<N> grid; int half = 0;
  auto add = [&](v3 p, int st, int line, int level) { grid.push_back({p, st, line, level}); half += p.y >= 0; };

  // Thirteen cross sections: floor, sides, belt line, and a roof over the passenger cell. Rails and wings make room for the wheels.
  const int nS = 13; const float a = x0 + 0.12f, b = x1 - 0.12f; auto X = [&](int i) { return a + (b - a) * i / (nS - 1); };
  for (int i = 0; i < nS; ++i) {
    const float x = X(i); const bool axle = absf(x) < 0.45f || absf(x - xr) < 0.45f; const float zf = s.clearance + (axle ? 0.16f : 0.06f), belt = 0.60f * s.height;
    for (int k = 0; k < 4; ++k) { const float y = (k == 0 || k == 3 ? (axle ? 0.50f : 0.84f) : 0.30f) * hw * (k < 2 ? 1 : -1); add({x, y, zf}, i, k, 0); }
    for (int k = 0; k < 4; k += 3) add({x, (k ? -0.97f : 0.97f) * hw, axle ? 0.52f * s.height : 0.36f * s.height}, i, k, 1);
    for (int k = 0; k < 4; ++k) add({x, (k == 0 || k == 3 ? 0.88f : 0.33f) * hw * (k < 2 ? 1 : -1), belt}, i, k, 2);
    if (i >= 3 && i <= 8) for (int k = 0; k < 4; ++k) add({x, (k == 0 || k == 3 ? 0.60f : 0.22f) * hw * (k < 2 ? 1 : -1), s.height - 0.03f}, i, k, 3);
  }
  for (int e = 0; e < 2; ++e) for (int z = 0; z < 2; ++z) for (int k = 0; k < 4; ++k) add({e ? x1 : x0, (k == 0 || k == 3 ? 0.80f : 0.30f) * hw * (k < 2 ? 1 : -1), 0.32f + 0.24f * z}, e ? nS : -1, k, z);
  const int nBody = (int)grid.size(), nFirst = 0;

  // Engine: a stiff block of eight nodes between the front wheels.
  std::vector<v3> block; for (int i = 0; i < 8; ++i) block.push_back({s.engineX + 0.18f + (i & 1 ? 0.22f : -0.22f), (i & 2 ? 0.27f : -0.27f), 0.45f + (i & 4 ? 0.17f : -0.17f)});

  // Node masses: linear along the car, so that the axle loads come out as in the vehicle file.
  const float mBody = s.mass - 4 * (wheelMass + carrierMass) - engineMass; double sx = 0, sxx = 0; for (auto& g : grid) { sx += g.p.x; sxx += (double)g.p.x * g.p.x; }
  const double want = s.mass * -(1 - s.front) * s.wheelbase - 2 * (wheelMass + carrierMass) * xr - engineMass * (s.engineX + 0.18f);           // first moment the body has to supply
  const double det = nBody * sxx - sx * sx, m0 = (mBody * sxx - want * sx) / det, m1 = (want * nBody - mBody * sx) / det;
  for (auto& g : grid) body.addNode(g.p, maxf((float)(m0 + m1 * g.p.x), 1.5f), true, 0.5f);
  const int nEngine = body.numNodes(); for (v3 p : block) body.addNode(p, engineMass / 8, true, 0.4f);

  int written = 0; auto beam = [&](int i, int j, const Group& g) { ++beams; return body.addBeam(i, j, g.k, g.c, g.Fy, g.H, g.brk); };
  for (int i = 0; i < nBody; ++i) for (int j = i + 1; j < nBody; ++j) {
    const N &p = grid[i], &q = grid[j]; if (std::abs(p.station - q.station) > 1 || std::abs(p.line - q.line) > 1 || std::abs(p.level - q.level) > 1 || len(p.p - q.p) > 1.05f) continue;
    const float x = 0.5f * (p.p.x + q.p.x); const bool cabin = x < -0.55f && x > xr + 0.15f; beam(i, j, cabin ? kCell : x > -0.55f ? kNose : kShell); written += p.p.y + q.p.y >= -1e-4f;
  }
  for (int i = 0; i < 8; ++i) for (int j = i + 1; j < 8; ++j) { beam(nEngine + i, nEngine + j, kBlock); ++written; }
  auto nearest = [&](v3 p, int n, int* out) { std::vector<std::pair<float, int>> d; for (int i = nFirst; i < nBody; ++i) d.push_back({len2(grid[i].p - p), i}); std::partial_sort(d.begin(), d.begin() + n, d.end()); for (int i = 0; i < n; ++i) out[i] = d[i].second; };
  for (int i = 0; i < 8; ++i) { int t[3]; nearest(block[i], 3, t); for (int k : t) { beam(nEngine + i, k, kNose); ++written; } }

  // Corners: a carrier of four nodes that holds the axle, two arms, a tie rod, a spring with its damper. Rings of tread nodes.
  for (int w = 0; w < 4; ++w) {
    const bool rear = w >= 2; const float side = w & 1 ? -1.0f : 1.0f, x = rear ? xr : 0, track = 0.5f * (s.axle[rear].track > 0 ? s.axle[rear].track : 0.86f * s.width); Wheel& W = wheel[w]; W.r = R;
    const v3 c{x, side * track, R}; const v3 u[4] = {{x, c.y - side * 0.12f, R - 0.14f}, {x, c.y - side * 0.14f, R + 0.22f}, {x - (rear ? -0.13f : 0.13f), c.y - side * 0.12f, R}, {x + (rear ? -0.09f : 0.09f), c.y - side * 0.12f, R + 0.02f}};
    for (int i = 0; i < 4; ++i) W.carrier[i] = body.addNode(u[i], (carrierMass - 6) / 4, false);
    for (int i = 0; i < 2; ++i) W.axle[i] = body.addNode(c + v3{0, side * (i ? 0.10f : -0.10f), 0}, 3, false);
    int all[6] = {W.carrier[0], W.carrier[1], W.carrier[2], W.carrier[3], W.axle[0], W.axle[1]}; for (int i = 0; i < 6; ++i) for (int j = i + 1; j < 6; ++j) { beam(all[i], all[j], kBlock); written += side > 0; }
    auto arm = [&](v3 from, int to) { int t[2]; nearest(from, 2, t); for (int k : t) { beam(k, to, kArm); written += side > 0; } };
    arm({x - 0.2f, side * 0.45f * hw, 0.26f}, W.carrier[0]); arm({x + 0.2f, side * 0.45f * hw, 0.26f}, W.carrier[0]); arm({x - 0.2f, side * 0.88f * hw, 0.6f * s.height}, W.carrier[1]); arm({x + 0.2f, side * 0.88f * hw, 0.6f * s.height}, W.carrier[1]);
    int t[1]; nearest({x - (rear ? -0.2f : 0.2f), side * 0.40f * hw, 0.28f}, 1, t); W.tie = beam(t[0], W.carrier[2], kArm); written += side > 0; W.L0 = len(grid[t[0]].p - u[2]);
    nearest({x, side * 0.75f * hw, 0.6f * s.height}, 1, t); const float load = 0.5f * s.mass * (rear ? 1 - s.front : s.front) * kGravity, k = 32e3f; beam(t[0], W.carrier[0], {k, 2600, 0, 0, 0}); const int spring = (int)body.auth.size() - 1; written += side > 0;
    beam(t[0], W.carrier[1], {60e3f, 400, 0, 0, 0}); written += side > 0; (void)spring; (void)load;
    // Tire nodes, and unless `light` hub nodes at the rim in between. Stiffnesses are as high as the light nodes allow at 2000 Hz.
    const float hwT = 0.5f * 0.225f, rr = light ? R : 0.66f * R, mt = light ? wheelMass : 0.5f * wheelMass; std::vector<int> tire[2], hub[2];
    auto rings = [&](std::vector<int>* to, float radius, float hw2, float mass, bool touch) { for (int q = 0; q < 2; ++q) for (int i = 0; i < kRays; ++i) { const float t0 = 2 * kPi * i / kRays; to[q].push_back(body.addNode(c + v3{radius * fsin(t0), side * (q ? hw2 : -hw2), radius * fcos(t0)}, mass / (2 * kRays), touch, 1.0f)); } };
    rings(tire, R, hwT, mt, true); if (!light) rings(hub, rr, 0.9f * hwT, wheelMass - mt, false);
    const Group spoke{light ? 2.2e5f : 6e5f, light ? 25.0f : 40.0f, 0, 0, 0}, belt{1.6e5f, 12, 0, 0, 0}, rim{4e5f, 25, 0, 0, 0}, wall{1.5e5f, 20, 0, 0, 0};
    for (int i = 0; i < kRays; ++i) {
      const int n = (i + 1) % kRays, m = (i + 2) % kRays; std::vector<int>* in = light ? tire : hub;
      for (int q = 0; q < 2; ++q) { beam(in[q][i], W.axle[0], spoke); beam(in[q][i], W.axle[1], spoke); beam(tire[q][i], tire[q][n], belt); if (light) beam(tire[q][i], tire[q][m], belt); }
      beam(tire[0][i], tire[1][i], belt); beam(tire[0][i], tire[1][n], belt); beam(tire[1][i], tire[0][n], belt); if (light) continue;
      for (int q = 0; q < 2; ++q) { beam(hub[q][i], hub[q][n], rim); beam(hub[q][i], tire[q][i], wall); beam(hub[q][i], tire[1 - q][i], wall); beam(hub[q][i], tire[q][n], wall); beam(hub[q][n], tire[q][i], wall); }
      beam(hub[0][i], hub[1][i], rim); beam(hub[0][i], hub[1][n], rim);
    }
    for (int q = 0; q < 2; ++q) { std::vector<int>& in = light ? tire[q] : hub[q]; W.rim.insert(W.rim.end(), in.begin(), in.end()); } W.J = mt * R * R + (wheelMass - mt) * rr * rr; W.rimR = rr;
    for (auto* t2 : {tire, hub}) for (int q = 0; q < 2; ++q) wheelNode.insert(wheelNode.end(), t2[q].begin(), t2[q].end());
  }
  nodes = body.numNodes(); authored = 3 * (half + 4 + 2 * 6) + 2 * written + 4 * 6 + 4 * 4;
  power = s.power; lock = s.steerLock * kPi / 180; driveTorque = 0.5f * 0.6f * s.mass * (s.drive == 1 ? 1 - s.front : s.front) * kGravity * R; for (int w = 0; w < 4; ++w) brakeTorque[w] = 0.5f * (w < 2 ? 0.68f : 0.32f) * 0.95f * s.mass * kGravity * R; if (s.drive == 1) { driven[0] = 2; driven[1] = 3; }
  noseX = x1; body.gravity = {0, 0, -kGravity}; body.kContact = 1.2e6f; body.cContact = 250; body.finalize();
  std::vector<int> mark(body.numNodes(), 0); for (int i : wheelNode) mark[body.nodeOf(i)] = 1; wheelNode = mark;
  auto id = [&](int& i) { i = body.nodeOf(i); }; for (Wheel& W : wheel) { for (int& i : W.rim) id(i); for (int& i : W.axle) id(i); for (int& i : W.carrier) id(i); }
  int near[2]; nearest({-0.9f, 0.5f, 0.25f}, 1, near); cell[0] = body.nodeOf(near[0]); nearest({-0.9f, -0.5f, 0.25f}, 1, near); cell[1] = body.nodeOf(near[0]); nearest({-2.2f, 0.5f, 0.25f}, 1, near); cell[2] = body.nodeOf(near[0]); nearest({-2.2f, -0.5f, 0.25f}, 1, near); cell[3] = body.nodeOf(near[0]);
}

void Car::place(v3 p, float speed) {
  for (int i = 0; i < body.numNodes(); ++i) { body.pos[4 * i] += p.x; body.pos[4 * i + 1] += p.y; body.pos[4 * i + 2] += p.z; body.setVel(i, {speed, 0, 0}); }
  for (Wheel& W : wheel) { const v3 c = body.p(W.axle[0]); for (int i = 0; i < body.numNodes(); ++i) { const v3 r = body.p(i) - c; if (absf(r.y) < 0.2f && len(r) < 1.1f * W.r && wheelNode[i]) body.setVel(i, {speed + r.z * speed / W.r, 0, -r.x * speed / W.r}); } }
}

void Car::step(float dt) {
  float* E = body.ext.data(); const float* P = body.pos.data(); const float* V = body.vel.data();
  for (int w = 0; w < 4; ++w) {
    Wheel& W = wheel[w]; if (w < 2) { const float a = steer * lock, arm = 0.13f; body.restLength(W.tie) = W.L0 + (w & 1 ? -1.0f : 1.0f) * arm * fsin(a); }
    const v3 c = body.p(W.axle[0]), d = body.p(W.axle[1]) - c, ax = d * ((w & 1 ? -1.0f : 1.0f) / len(d)); const int n = (int)W.rim.size();
    // Spin of the ring about its axle, four nodes at a time, and the torque as equal tangential forces.
    const f4 cx = splat(c.x), cy = splat(c.y), cz = splat(c.z), nx = splat(ax.x), ny = splat(ax.y), nz = splat(ax.z); const v3 v0 = (body.v(W.axle[0]) + body.v(W.axle[1])) * 0.5f; const f4 ux = splat(v0.x), uy = splat(v0.y), uz = splat(v0.z);
    f4 L = zero4(); f4 T[2 * kRays / 4][3];
    for (int i = 0; i < n; i += 4) {
      const int* id = &W.rim[i]; f4 x = load4(P + 4 * id[0]), y = load4(P + 4 * id[1]), z = load4(P + 4 * id[2]), q = load4(P + 4 * id[3]); transpose4(x, y, z, q); f4 a = load4(V + 4 * id[0]), b = load4(V + 4 * id[1]), e = load4(V + 4 * id[2]), f = load4(V + 4 * id[3]); transpose4(a, b, e, f);
      x = x - cx; y = y - cy; z = z - cz; f4* t = T[i / 4]; t[0] = ny * z - nz * y; t[1] = nz * x - nx * z; t[2] = nx * y - ny * x; L = L + (a - ux) * t[0] + (b - uy) * t[1] + (e - uz) * t[2];
    }
    W.omega = hsum(L) / (n * W.rimR * W.rimR); float torque = 0;
    if (w == driven[0] || w == driven[1]) torque += throttle * minf(driveTorque, 0.5f * power / maxf(absf(W.omega), 1.0f));
    if (brake > 0) torque -= clampf(W.omega * W.J / dt * 0.25f, -brake * brakeTorque[w], brake * brakeTorque[w]);
    if (torque == 0) continue;
    const f4 g = splat(torque / (n * W.rimR * W.rimR));
    for (int i = 0; i < n; i += 4) { const int* id = &W.rim[i]; f4 a = T[i / 4][0] * g, b = T[i / 4][1] * g, e = T[i / 4][2] * g, f = zero4(); transpose4(a, b, e, f); store4(E + 4 * id[0], load4(E + 4 * id[0]) + a); store4(E + 4 * id[1], load4(E + 4 * id[1]) + b); store4(E + 4 * id[2], load4(E + 4 * id[2]) + e); store4(E + 4 * id[3], load4(E + 4 * id[3]) + f); }
    const v3 h = body.p(W.carrier[1]) - body.p(W.carrier[0]), F = cross(h, ax) * (torque / len2(cross(ax, h)));           // the couple on the carrier
    body.addForce(W.carrier[1], F); body.addForce(W.carrier[0], F * -1.0f);
  }
  body.step(dt);
}

v3 Car::at() const { v3 s{0, 0, 0}; for (int i : cell) s += body.p(i) * 0.25f; return s; }
v3 Car::velocity() const { v3 s{0, 0, 0}; for (int i : cell) s += body.v(i) * 0.25f; return s; }
float Car::yaw() const { const v3 d = body.p(cell[0]) + body.p(cell[1]) - body.p(cell[2]) - body.p(cell[3]); return fatan2(d.y, d.x); }
float Car::yawRate() const { const v3 d = body.p(cell[0]) + body.p(cell[1]) - body.p(cell[2]) - body.p(cell[3]), u = body.v(cell[0]) + body.v(cell[1]) - body.v(cell[2]) - body.v(cell[3]); return (d.x * u.y - d.y * u.x) / (d.x * d.x + d.y * d.y); }

}  // namespace nb
