// Crash structures of everything that is not a unibody car: trucks, buses and trailers, buggies, motorcycles.
//
// Section sizes are typical of the real thing: 270 x 80 x 8.5 mm rails of 500 MPa steel under a tractor unit (channel sections there;
// boxes of the same depth here, which fold like channels), 40 mm tubes in a buggy, a steering head, a spine and a subframe on a motorcycle.
#include "framekit.h"
#include "tracks.h"

namespace sh {
namespace {
constexpr float kMild = 260e6f, kHigh = 500e6f, kCab = 340e6f;

// Places from a to b (b < a), no further apart than `gap`, with one of them moved to each place that something is bolted to.
int stations(float a, float b, float gap, const float* must, int nMust, float* x) {
  const int n = maxi(2, (int)std::ceil((a - b) / gap)); for (int i = 0; i <= n; ++i) x[i] = lerpf(a, b, (float)i / n);
  for (int q = 0; q < nMust; ++q) { int best = 1; for (int i = 1; i < n; ++i) if (absf(x[i] - must[q]) < absf(x[best] - must[q])) best = i; if (must[q] < a && must[q] > b) x[best] = must[q]; }
  return n + 1;
}

// Bumper on two crash boxes. `to`: pair of nodes behind it.
void bumper(FrameKit& f, float x, float y, float z, int to, int panel, float kg, float t) {
  const int p = f.pair(x, y, z, kg, kNodeBumper, panel, panel), c = f.node({x + (panel == kBumperF ? 0.05f : -0.05f), 0, z}, kg * 1.2f, kNodeBumper, panel); const Sec q = boxSec(0.14f, 0.08f, t);
  f.names({{p, panel == kBumperF ? "frontBumper" : "rearBumper"}, {c, panel == kBumperF ? "frontBumperMiddle" : "rearBumperMiddle"}}); f.beam(p, c, q, kCab); f.beam(c, p + 1, q, kCab); for (int sd = 0; sd < 2; ++sd) { BeamDef& d = f.beam(p + sd, to + sd, boxSec(0.12f, 0.08f, t), kMild); d.squash = 0.15f; }
}

void door(FrameKit& f, v3 hinge, v3 lock, const int post[2][2], int panel, float kg) {
  const int d0 = f.pair(hinge.x, hinge.y, hinge.z, kg, kNodePanel, panel, panel + 1, 0.03f, 0.6f), d1 = f.pair(lock.x, lock.y, lock.z, kg, kNodePanel, panel, panel + 1, 0.03f, 0.6f); f.names({{d0, "frontDoorHinge"}, {d1, "frontDoorLatch"}}); f.sides(d0, d1, boxSec(0.25f, 0.04f, 0.0012f), kCab);
  for (int sd = 0; sd < 2; ++sd) for (int q = 0; q < 2; ++q) {
    BeamDef& j = f.joint(d0 + sd, post[0][q] + sd, kHinge, 4e6f, 1500, 20e3f); j.k.t = 200; j.T = 15; f.joint(d1 + sd, post[1][q] + sd, kLatch, 3e6f, 400, 12e3f);
  }
}

void truck(FrameKit& f) {
  const Spec& s = f.s; const float W = f.b.W, H = f.b.H, xf = f.b.xf, xr = f.b.xr, zr = 0.96f, yr = 0.42f, zf = 1.26f; const Sec rail = boxSec(0.27f, 0.08f, 0.0085f), cross = boxSec(0.20f, 0.08f, 0.006f), post = boxSec(0.10f, 0.07f, 0.0022f), thin = boxSec(0.08f, 0.06f, 0.0018f);
  // ---- frame
  float x[16]; const float must[2] = {0.0f, s.hitch.type ? s.hitch.x : -s.wheelbase}; const int n = stations(xf - 0.32f, xr + 0.14f, 1.25f, must, 2, x); int r[16];
  for (int i = 0; i < n; ++i) { r[i] = f.pair(x[i], yr, zr, 95); f.name(r[i], "rail", i + 1); }
  // A channel folds at half the force of the box: in the superfolding theory of Wierzbicki and Abramowicz (1983) every corner of a
  // section carries the same share, and a channel has two. It gives way at 0.63 of the box's peak, the ratio of their areas.
  const auto channel = [&](int a, int b) { for (int sd = 0; sd < 2; ++sd) { BeamDef& d = f.beam(a + sd, b + sd, rail, kHigh); const float top = d.peak * d.Nc * 0.63f; d.Nc *= 0.5f; d.peak = maxf(top / d.Nc, 1.0f); } };
  for (int i = 0; i + 1 < n; ++i) channel(r[i], r[i + 1]);
  const int mid = n / 2, c = f.node({x[mid], 0, zr - 0.02f}, 160); f.F.anchor = c; f.name(c, "frameMiddle"); f.beam(c, r[mid], cross, kHigh); f.beam(c, r[mid] + 1, cross, kHigh);
  for (int i = 0; i < n; ++i) if (i != mid) f.beam(r[i], r[i] + 1, cross, kHigh);
  if (mid > 0) { f.beam(c, r[mid - 1], cross, kMild); f.beam(c, r[mid - 1] + 1, cross, kMild); } if (mid + 1 < n) { f.beam(c, r[mid + 1], cross, kMild); f.beam(c, r[mid + 1] + 1, cross, kMild); }
  if (s.hitch.type) {                                                       // the plate of the fifth wheel lies on both rails
    int at = 0; for (int i = 1; i < n; ++i) if (absf(x[i] - s.hitch.x) < absf(x[at] - s.hitch.x)) at = i;
    if (at != mid) { const Sec plate = boxSec(0.20f, 0.30f, 0.010f); const int h = f.node({x[at], 0, zr + 0.06f}, 170); f.name(h, "fifthWheel"); f.beam(h, r[at], plate, kHigh); f.beam(h, r[at] + 1, plate, kHigh); }
  }
  bumper(f, xf - 0.12f, W - 0.30f, 0.56f, r[0], kBumperF, 28, 0.005f); bumper(f, xr + 0.02f, W - 0.35f, 0.62f, r[n - 1], kBumperR, 10, 0.004f);
  // ---- cab: three rings of posts on four mounts
  const float xb = xf - 2.22f, xm = xf - 1.38f, zb = 0.5f * (zf + H) - 0.35f; const float px[3] = {xf - 0.20f, xm, xb}; int lo[3], be[3], up[3];
  for (int i = 0; i < 3; ++i) { lo[i] = f.pair(px[i], W - 0.13f, zf, 62); be[i] = f.pair(px[i], W - 0.12f, zb, 40); up[i] = f.pair(i ? px[i] : xf - 0.52f, W - 0.22f, H - 0.12f, 34); f.name(lo[i], "cabFloor", i + 1); f.name(be[i], "cabBelt", i + 1); f.name(up[i], "cabRoof", i + 1); }
  for (int i = 0; i < 3; ++i) { f.sides(lo[i], be[i], post, kCab, {1, 0, 0}); f.sides(be[i], up[i], thin, kCab, {1, 0, 0}); f.beam(lo[i], lo[i] + 1, post, kCab); f.beam(up[i], up[i] + 1, thin, kCab); if (i != 1) f.beam(be[i], be[i] + 1, thin, kCab); }
  for (int i = 0; i < 2; ++i) { f.sides(lo[i], lo[i + 1], post, kCab); f.sides(be[i], be[i + 1], thin, kCab); f.sides(up[i], up[i + 1], thin, kCab); f.brace(lo[i], lo[i + 1] + 1, 0.25f, 0.0012f); f.brace(lo[i] + 1, lo[i + 1], 0.25f, 0.0012f); f.brace(up[i], up[i + 1] + 1, 0.5f, 0.0009f); f.brace(up[i] + 1, up[i + 1], 0.5f, 0.0009f); }
  f.braces(lo[1], be[2], 0.5f, 0.0010f); f.braces(be[1], up[2], 0.5f, 0.0009f); f.brace(lo[2], be[2] + 1, 0.25f, 0.0010f); f.brace(lo[2] + 1, be[2], 0.25f, 0.0010f); f.brace(be[2], up[2] + 1, 0.25f, 0.0009f); f.brace(be[2] + 1, up[2], 0.25f, 0.0009f); f.brace(lo[0], be[0] + 1, 0.4f, 0.0010f); f.brace(lo[0] + 1, be[0], 0.4f, 0.0010f);
  for (int sd = 0; sd < 2; ++sd) { BeamDef& g = f.brace(be[0] + sd, up[0] + 1 - sd, 0.15f, 0.006f, 60e6f); g.k.a *= 0.33f; g.harden = 0; g.joint = kBond; g.breakForce = 8e3f; g.Nc = g.Nt; g.peak = 1; }
  int rear = 1; for (int i = 1; i < n; ++i) if (absf(x[i] - xb) < absf(x[rear] - xb)) rear = i;
  for (int sd = 0; sd < 2; ++sd) { f.joint(lo[0] + sd, r[0] + sd, kMount, 6e6f, 2e4f, 1.3e5f); f.joint(lo[1] + sd, r[1] + sd, kMount, 4e6f, 1e4f, 1.0e5f); f.joint(lo[2] + sd, r[rear] + sd, kMount, 5e6f, 2e4f, 1.1e5f); }
  const int posts[2][2] = {{lo[0], be[0]}, {lo[1], be[1]}}; door(f, {xf - 0.26f, W - 0.07f, 1.72f}, {xm + 0.05f, W - 0.07f, 1.72f}, posts, kDoorFL, 26);
  // ---- engine under the cab, radiator in front of it
  const float me = f.m.pt.engine.mass; const int en = f.node({xf - 1.15f, 0, 1.0f}, me, kNodeEngine, kShell, 0.34f, me * 0.05f); f.m.engineNode = en; const int rad = f.node({xf - 0.36f, 0, 1.12f}, 45, kNodeRadiator, kShell, 0.12f, 3); f.m.radiatorNode = rad;
  f.names({{en, "engine"}, {rad, "radiator"}}); for (int sd = 0; sd < 2; ++sd) { f.joint(en, r[0] + sd, kMount, 8e6f, 6e3f, 1.4e5f); f.joint(en, r[1] + sd, kMount, 8e6f, 6e3f, 1.4e5f); f.joint(rad, r[0] + sd, kMount, 2e6f, 500, 3e4f); }
}

// Bus body or trailer box: two rows of floor nodes and two of roof nodes with posts between them, sheet on the sides and the roof.
void box(FrameKit& f, bool bus) {
  const Spec& s = f.s; const float W = f.b.W, H = f.b.H, xf = f.b.xf, xr = f.b.xr, zf = bus ? s.clearance + 0.14f : maxf(s.clearance + 0.14f, s.drawbar.z - 0.06f), zt = H - 0.09f, y = W - 0.08f;
  const float must[1] = {bus ? 0.0f : s.drawbar.x}; float x[20]; const int n = stations(xf - (bus ? 0.28f : 0.06f), xr + (bus ? 0.28f : 0.10f), bus ? 1.6f : 1.75f, must, s.drawbar.x < xf ? 1 : 0, x);
  const float wide = bus ? 1.0f : 1.4f; const Sec edge = boxSec(0.16f * wide, 0.07f, 0.0045f), sill = boxSec(0.14f, 0.07f, 0.004f), post = boxSec(0.07f, 0.055f, bus ? 0.0035f : 0.0022f), top = boxSec(0.08f, 0.055f, bus ? 0.003f : 0.0024f);
  int lo[20], up[20]; const float cargo = bus ? 60.0f : 150.0f;
  for (int i = 0; i < n; ++i) { lo[i] = f.pair(x[i], y, zf, cargo); up[i] = f.pair(x[i], y - (bus ? 0.06f : 0.0f), zt, bus ? 30.0f : 22.0f); f.name(lo[i], "floor", i + 1); f.name(up[i], "roof", i + 1); }
  for (int i = 0; i + 1 < n; ++i) {
    f.sides(lo[i], lo[i + 1], edge, kHigh); f.sides(up[i], up[i + 1], top, kCab); f.brace(lo[i], lo[i + 1] + 1, 0.8f, 0.0020f); f.brace(lo[i] + 1, lo[i + 1], 0.8f, 0.0020f); f.brace(up[i], up[i + 1] + 1, 0.6f, 0.0008f); f.brace(up[i] + 1, up[i + 1], 0.6f, 0.0008f);
    if (i & 1) f.braces(lo[i], up[i + 1], 0.6f, bus ? 0.0009f : 0.0011f); else f.braces(up[i], lo[i + 1], 0.6f, bus ? 0.0009f : 0.0011f);
  }
  for (int i = 0; i < n; ++i) { f.sides(lo[i], up[i], post, kCab, {1, 0, 0}); f.beam(lo[i], lo[i] + 1, sill, kCab); f.beam(up[i], up[i] + 1, top, kCab); }
  f.brace(lo[0], up[0] + 1, 0.6f, 0.0012f); f.brace(lo[0] + 1, up[0], 0.6f, 0.0012f); f.brace(lo[n - 1], up[n - 1] + 1, 0.6f, 0.0010f); f.brace(lo[n - 1] + 1, up[n - 1], 0.6f, 0.0010f);
  const int mid = n / 2, c = f.node({x[mid] + 0.02f, 0, zf - 0.02f}, 2 * cargo); f.F.anchor = c; f.name(c, "floorMiddle"); for (int i = mid - 1; i <= mid + 1; ++i) { f.beam(c, lo[i], sill, kCab); f.beam(c, lo[i] + 1, sill, kCab); }
  // Subframes that carry the axles.
  for (int i = 0; i < s.axles; ++i) {
    const float R = f.m.tires[mini(i, f.m.tires.n - 1)].R0, xa = s.axle[i].x; const int q = f.pair(xa + 0.55f, 0.55f, minf(R + 0.32f, zf - 0.03f), bus ? 45.0f : 55.0f), e = f.pair(xa - 0.12f, 0.55f, minf(R + 0.34f, zf - 0.03f), bus ? 45.0f : 55.0f); f.name(q, "axleFront", i + 1); f.name(e, "axleRear", i + 1); f.sides(q, e, edge, kHigh); f.beam(q, q + 1, sill, kCab); f.beam(e, e + 1, sill, kCab);
    for (int p : {q, e}) { int a = 0, b = 1; for (int j = 0; j + 1 < n; ++j) if (x[j] >= f.F.nodes[p].x.x) { a = j; b = j + 1; } f.sides(p, lo[a], sill, kHigh); f.sides(p, lo[b], sill, kHigh); }
  }
  bumper(f, xr + 0.03f, W - 0.30f, bus ? 0.55f : 0.58f, lo[n - 1], kBumperR, bus ? 14.0f : 16.0f, 0.004f);
  if (bus) {
    bumper(f, xf - 0.10f, W - 0.30f, 0.55f, lo[0], kBumperF, 14, 0.004f);
    const float me = f.m.pt.engine.mass; const int en = f.node({xr + 1.05f, 0.0f, 0.86f}, me, kNodeEngine, kShell, 0.34f, me * 0.05f), rad = f.node({xr + 0.55f, 0.55f, 0.95f}, 40, kNodeRadiator, kShell, 0.12f, 3); f.m.engineNode = en; f.m.radiatorNode = rad; f.names({{en, "engine"}, {rad, "radiator"}});
    for (int sd = 0; sd < 2; ++sd) { f.joint(en, lo[n - 1] + sd, kMount, 6e6f, 6e3f, 1.2e5f); f.joint(en, lo[n - 2] + sd, kMount, 6e6f, 6e3f, 1.2e5f); f.joint(rad, lo[n - 1] + sd, kMount, 2e6f, 500, 3e4f); f.joint(rad, lo[n - 2] + sd, kMount, 2e6f, 500, 3e4f); }
  } else {
    // Plate with the kingpin, or a drawbar in front of the box.
    const HitchSpec& h = s.drawbar; int near_ = 0; for (int i = 1; i < n; ++i) if (absf(x[i] - h.x) < absf(x[near_] - h.x)) near_ = i; const int k = f.node({h.x, 0, h.z}, h.type == 2 ? 240.0f : 25.0f); f.name(k, "drawbar");
    for (int i = maxi(near_ - 1, 0); i <= mini(near_ + 1, n - 1); ++i) { if (h.x > xf && i > 0) break; f.beam(k, lo[i], edge, kHigh); f.beam(k, lo[i] + 1, edge, kHigh); }
  }
}
}  // namespace

void ladderFrame(FrameKit& f) { if (f.s.style == kTruck) truck(f); else box(f, f.s.style == kBus); }

// A tracked carrier: a tub between the tracks with sponsons over them, welded from 30 to 40 mm plates of 5083 aluminium. Each member
// stands for a strip of plate along an edge of the hull, each brace for the field of plate between them.
void hullFrame(FrameKit& f) {
  const Spec& s = f.s; const HullLines h = hullLines(s); const float W = 0.5f * s.width, E = 70e9f, sy = 240e6f; const Sec edge = boxSec(0.30f, 0.16f, 0.016f), rib = boxSec(0.22f, 0.12f, 0.012f), sheet = boxSec(0.24f, 0.10f, 0.010f);
  constexpr int N = 5; const float back = h.back + 0.08f; int lo[N], mid[N], up[N];
  for (int i = 0; i < N; ++i) {
    const float u = (float)i / (N - 1), xl = lerpf(h.nose - 0.28f, back, u), xm = lerpf(h.nose - 0.08f, back, u), xu = lerpf(h.brow - 0.04f, back, u);
    lo[i] = f.pair(xl, h.tub - 0.03f, h.floor + (i ? 0.03f : 0.12f), 210); mid[i] = f.pair(xm, W - 0.06f, h.shelf + 0.03f, 170); up[i] = f.pair(xu, W - 0.10f, h.roof - 0.03f, 150);
    f.name(lo[i], "floor", i + 1); f.name(mid[i], "sponson", i + 1); f.name(up[i], "roof", i + 1);
  }
  const auto sides = [&](int a, int b, const Sec& q, v3 way = {0, 0, 1}) { f.beam(a, b, q, sy, way, E); f.beam(a + 1, b + 1, q, sy, way, E); };
  for (int i = 0; i < N; ++i) {
    sides(lo[i], mid[i], rib, {1, 0, 0}); sides(mid[i], up[i], rib, {1, 0, 0}); f.beam(lo[i], lo[i] + 1, i == 0 || i == N - 1 ? edge : rib, sy, {0, 0, 1}, E); f.beam(up[i], up[i] + 1, i == 0 || i == N - 1 ? edge : rib, sy, {0, 0, 1}, E);
    if (i == 0 || i == N - 1) f.beam(mid[i], mid[i] + 1, edge, sy, {0, 0, 1}, E);
    if (i + 1 == N) break;
    sides(lo[i], lo[i + 1], edge); sides(mid[i], mid[i + 1], edge); sides(up[i], up[i + 1], edge);
    f.brace(lo[i], lo[i + 1] + 1, 0.8f, 0.009f, sy); f.brace(lo[i] + 1, lo[i + 1], 0.8f, 0.009f, sy); f.brace(up[i], up[i + 1] + 1, 0.8f, 0.009f, sy); f.brace(up[i] + 1, up[i + 1], 0.8f, 0.009f, sy);
    if (i & 1) { f.braces(mid[i], up[i + 1], 0.6f, 0.010f, sy); f.braces(lo[i + 1], mid[i], 0.6f, 0.010f, sy); } else { f.braces(up[i], mid[i + 1], 0.6f, 0.010f, sy); f.braces(lo[i], mid[i + 1], 0.6f, 0.010f, sy); }
  }
  f.brace(mid[0], up[0] + 1, 0.8f, 0.010f, sy); f.brace(mid[0] + 1, up[0], 0.8f, 0.010f, sy); f.brace(lo[0], mid[0] + 1, 0.6f, 0.010f, sy); f.brace(lo[0] + 1, mid[0], 0.6f, 0.010f, sy); f.brace(mid[N - 1], up[N - 1] + 1, 0.8f, 0.008f, sy); f.brace(mid[N - 1] + 1, up[N - 1], 0.8f, 0.008f, sy);
  const int c = f.node({f.F.nodes[lo[2]].x.x, 0, h.floor + 0.05f}, 300); f.F.anchor = c; f.name(c, "floorMiddle"); for (int i = 1; i <= 3; ++i) { f.beam(c, lo[i], sheet, sy, {0, 0, 1}, E); f.beam(c, lo[i] + 1, sheet, sy, {0, 0, 1}, E); }
  const float me = f.m.pt.engine.mass; const int en = f.node({h.nose - 1.25f, 0, h.floor + 0.55f}, me, kNodeEngine, kShell, 0.34f, me * 0.05f), rad = f.node({h.brow - 0.55f, 0, h.roof - 0.22f}, 40, kNodeRadiator, kShell, 0.12f, 3); f.m.engineNode = en; f.m.radiatorNode = rad;
  f.names({{en, "engine"}, {rad, "radiator"}}); for (int sd = 0; sd < 2; ++sd) { f.joint(en, lo[0] + sd, kMount, 8e6f, 6e3f, 1.6e5f); f.joint(en, lo[1] + sd, kMount, 8e6f, 6e3f, 1.6e5f); f.joint(rad, up[0] + sd, kMount, 3e6f, 500, 4e4f); f.joint(rad, up[1] + sd, kMount, 3e6f, 500, 4e4f); }
}

// Off-road buggy: a space frame of 40 mm tubes, the driver in the middle, the engine behind the seat.
void cageFrame(FrameKit& f) {
  const Spec& s = f.s; const float c = s.clearance, H = f.b.H, wb = s.wheelbase, xf = f.b.xf, xr = f.b.xr; const Sec t = tubeSec(0.040f, 0.0022f), thin = tubeSec(0.030f, 0.0018f); const float sy = 480e6f;
  const int fb = f.pair(xf - 0.07f, 0.24f, c + 0.13f, 3, kNodeBumper, kBumperF, kBumperF, 0.04f), a = f.pair(0.20f, 0.25f, c + 0.09f, 6, kNodeBody, kShell, kShell, 0.04f), b = f.pair(-0.30f, 0.30f, c + 0.07f, 8, kNodeBody, kShell, kShell, 0.04f),
            d = f.pair(-0.36f * wb, 0.46f, c + 0.06f, 8, kNodeBody, kShell, kShell, 0.04f), e = f.pair(-0.62f * wb, 0.48f, c + 0.08f, 9, kNodeBody, kShell, kShell, 0.04f), g = f.pair(-wb + 0.44f, 0.36f, c + 0.12f, 9, kNodeBody, kShell, kShell, 0.04f), rb = f.pair(xr + 0.08f, 0.30f, c + 0.32f, 3, kNodeBumper, kBumperR, kBumperR, 0.04f);
  const int tw = f.pair(-0.04f, 0.27f, c + 0.50f, 6, kNodeBody, kShell, kShell, 0.04f), da = f.pair(-0.27f * wb, 0.44f, c + 0.60f, 5, kNodeBody, kShell, kShell, 0.04f), hf = f.pair(-0.38f * wb, 0.46f, H - 0.06f, 4, kNodeBody, kShell, kShell, 0.04f), hr = f.pair(-0.64f * wb, 0.48f, H - 0.04f, 5, kNodeBody, kShell, kShell, 0.04f), ru = f.pair(-wb + 0.02f, 0.34f, c + 0.62f, 6, kNodeBody, kShell, kShell, 0.04f);
  const int seat = f.node({-0.54f * wb, 0, c + 0.36f}, 95, kNodeBody, kShell, 0.18f, 5); f.F.anchor = seat;
  f.names({{fb, "frontBumper"}, {a, "floor1"}, {b, "floor2"}, {d, "floor3"}, {e, "floor4"}, {g, "floor5"}, {rb, "rearBumper"}, {tw, "frontTower"}, {da, "dash"}, {hf, "roofFront"}, {hr, "roofRear"}, {ru, "rearTower"}, {seat, "seat"}});
  f.sides(fb, a, t, sy); f.sides(a, b, t, sy); f.sides(b, d, t, sy); f.sides(d, e, t, sy); f.sides(e, g, t, sy); f.sides(g, rb, t, sy); f.sides(fb, tw, t, sy); f.sides(a, tw, t, sy, {1, 0, 0}); f.sides(tw, b, t, sy); f.sides(tw, da, t, sy); f.sides(da, b, thin, sy, {1, 0, 0}); f.sides(da, d, t, sy, {1, 0, 0}); f.sides(da, hf, t, sy);
  f.sides(hf, hr, t, sy); f.sides(hr, e, t, sy, {1, 0, 0}); f.sides(hr, ru, t, sy); f.sides(ru, g, t, sy, {1, 0, 0}); f.sides(ru, rb, t, sy); f.sides(ru, e, thin, sy); f.sides(da, e, thin, sy);
  for (int i : {fb, a, b, d, e, g, rb, tw, da, hf, hr, ru}) f.beam(i, i + 1, i == hf || i == hr ? t : thin, sy);
  f.beam(hf, hr + 1, thin, sy); f.beam(hf + 1, hr, thin, sy); f.beam(hr, e + 1, thin, sy); for (int i : {d, d + 1, e, e + 1}) f.beam(seat, i, t, sy);
  const float me = minf(f.m.pt.engine.mass, 0.24f * f.m.mass); const int en = f.node({-wb - 0.02f, 0, c + 0.30f}, me, kNodeEngine, kShell, 0.18f, me * 0.028f); f.name(en, "engine"); f.m.engineNode = en; for (int sd = 0; sd < 2; ++sd) { f.joint(en, g + sd, kMount, 3e6f, 2e3f, 2.5e4f); f.joint(en, rb + sd, kMount, 2e6f, 2e3f, 2.0e4f); }
}

void bikeFrame(FrameKit& f) {
  const Spec& s = f.s; const float wb = s.wheelbase, R = f.m.tires[0].R0, tilt = s.rake * kPi / 180, xf = f.b.xf, xr = f.b.xr; const Sec spine = boxSec(0.12f, 0.10f, 0.003f), sub = tubeSec(0.028f, 0.002f); const float alloy = 280e6f, E = 70e9f; const v3 ax{-fsin(tilt), 0, fcos(tilt)}, hub{0, 0, R}, head = hub + ax * 0.60f; (void)xf;
  const int h = f.node(head, 9, kNodeBody, kShell, 0.05f), pv = f.node({-wb + 0.44f, 0, R + 0.05f}, 14, kNodeBody, kShell, 0.06f), st = f.node({-0.70f * wb, 0, 0.80f}, 14, kNodeBody, kShell, 0.10f), tl = f.node({xr + 0.24f, 0, 0.92f}, 5, kNodeBody, kShell, 0.07f), nose = f.node({0.10f, 0, 0.93f}, 4, kNodeBody, kShell, 0.10f);
  const int bars = f.pair(head.x - 0.03f, 0.33f, head.z + 0.12f, 1.6f, kNodeBody, kShell, kShell, 0.03f), pegs = f.pair(-wb + 0.47f, 0.24f, 0.33f, 1.4f, kNodeBody, kShell, kShell, 0.03f); f.F.anchor = pv;
  const float rider = 0.29f * s.mass; const int body = f.node({-0.60f * wb, 0, 1.12f}, rider, kNodeBody, kShell, 0.20f, rider * 0.05f), feet = f.node({-0.63f * wb, 0, 0.62f}, 6, kNodeBody, kShell, 0.09f, 0.3f);
  f.F.nodes[body].own = f.F.nodes[feet].own = 1; const float me = minf(f.m.pt.engine.mass, 0.36f * f.m.mass); const int en = f.node({-0.47f * wb, 0, 0.44f}, me, kNodeEngine, kShell, 0.16f, me * 0.02f); f.m.engineNode = en;
  f.names({{h, "steeringHead"}, {pv, "swingArmPivot"}, {st, "seat"}, {tl, "tail"}, {nose, "nose"}, {bars, "handlebar"}, {pegs, "footrest"}, {body, "rider"}, {feet, "riderFeet"}, {en, "engine"}});
  f.beam(h, st, spine, alloy, {0, 0, 1}, E); f.beam(h, pv, spine, alloy, {0, 0, 1}, E); f.beam(st, pv, spine, alloy, {1, 0, 0}, E); f.beam(st, tl, sub, 300e6f); f.beam(pv, tl, sub, 300e6f); f.beam(h, nose, sub, 300e6f); for (int sd = 0; sd < 2; ++sd) { f.beam(bars + sd, h, sub, 300e6f); f.beam(pegs + sd, pv, sub, 300e6f); }
  f.joint(en, h, kMount, 5e6f, 5e4f, 4e4f); f.joint(en, pv, kMount, 6e6f, 5e4f, 5e4f); f.joint(en, st, kMount, 4e6f, 5e4f, 4e4f);
  f.joint(body, st, kBond, 4e5f, 1e4f, 5.5e3f); f.joint(body, h, kBond, 1.5e5f, 5e3f, 4e3f); f.joint(feet, st, kMount, 4e5f, 3e2f, 6e3f); f.joint(feet, pv, kMount, 4e5f, 3e2f, 6e3f);
}

}  // namespace sh
