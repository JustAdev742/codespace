#include "hitch.h"

namespace sh {
namespace {
constexpr float kPlay = 0.012f, kRing = 0.0016f, kArm = 0.42f;       // stretch at the breaking force [m]; damping over stiffness [s]; half the width of the plate [m]

HitchEnd endAt(Vehicle& v, const Attach& at) {
  const NodeState& N = v.node[at.node]; const v3 rn = at.r - v.m->frame.nodes[at.node].x;
  if (N.cluster < 0) return {&v, v.nodeBlk[at.node], rn, {}};
  HitchEnd e{&v, v.nodeBlk[at.node], N.b.p + rotate(N.b.q, rn) - v.s->cl[N.cluster].ref, N.b.q}; if (N.cluster == 0 && v.s->flexing) { const FlexNode& f = v.m->flex.node[at.node]; const v3 arm = rotate(N.b.q, rn); if (v.flexBlk >= 0) { e.flex = &f; e.arm = arm; } else e.local += f.move(v.s->fq) + cross(f.turn(v.s->fq), arm); }
  return e;
}
void addRow(Hitched& h, const Vehicle& A, const Vehicle& B, const Vehicle::Joint& a, const Vehicle::Joint& b, v3 d, float x, float k, float c) {
  HitchRow& r = h.row[h.n++]; r = HitchRow{}; A.hold(r.a, a, a.r, d, -1); B.hold(r.b, b, b.r, d, 1); r.x = x; r.v0 = dot(b.v - a.v, d); r.k = k; r.c = c;
}
float rate(const Row& r, const Vec6* y) { float s = 0; for (int i = 0; i < r.n; ++i) s += dot(r.J[i].lin(), y[r.blk[i]].lin()) + dot(r.J[i].ang(), y[r.blk[i]].ang()); return s; }
void load(const Row& r, float f, Vec6* g) { for (int i = 0; i < r.n; ++i) for (int k = 0; k < 6; ++k) g[r.blk[i]].v[k] += r.J[i].v[k] * f; }
}  // namespace

bool isHitched(const Vehicle& a, const Vehicle& b) { return a.s->towedBy == b.slot + 1 || b.s->towedBy == a.slot + 1; }

int findHitches(Vehicle* const* car, int n, Hitched* out) {
  int count = 0;
  for (int i = 0; i < n && count < kMaxTrain; ++i) if (Vehicle& r = *car[i]; r.s->towedBy) for (int j = 0; j < n; ++j) if (Vehicle& t = *car[j]; t.slot + 1 == r.s->towedBy) {
    const HitchDef &A = t.m->hitch, &B = r.m->drawbar; Hitched& h = out[count++]; h = Hitched{}; h.front = endAt(t, A.at); h.rear = endAt(r, B.at); h.shift = tof(r.s->origin - t.s->origin) - rotate(t.s->chassis().q, r.s->seat);
    h.strength = minf(A.strength, B.strength); h.k = h.strength / kPlay; h.c = h.k * kRing; const bool plate = A.type == 2 && B.type == 2; h.kRoll = plate ? h.k * sq(kArm) * 0.5f : 0; h.cRoll = h.kRoll * kRing;
    h.grip = plate ? 0.10f * 0.30f * maxf(B.load, 1000.0f) : 0;      // greased steel on steel at a mean radius of 0.3 m
  }
  return count;
}

bool solveTrain(Vehicle* const* car, int n, Hitched* h, int hitches) {
  for (int i = 0; i < n; ++i) if (car[i]->rough() || car[i]->con.n || car[i]->nLive) return false;
  for (int i = 0; i < n; ++i) { Vehicle& v = *car[i]; v.newton = 0; v.keepSystem(); if (!v.sys.factor()) return false; v.sys.solve(); }
  const float half = car[0]->wk.h, dt = car[0]->wk.dt; int rows = 0; HitchRow* row[5 * kMaxTrain]; Hitched* of[5 * kMaxTrain];
  for (int q = 0; q < hitches; ++q) {
    Hitched& H = h[q]; Vehicle &A = *H.front.v, &B = *H.rear.v; H.n = 0; const Vehicle::Joint a = A.jointAt(A.m->hitch.at), b = B.jointAt(B.m->drawbar.at); const v3 x = b.p + H.shift - a.p, e[3] = {{1, 0, 0}, {0, 1, 0}, {0, 0, 1}};
    for (int k = 0; k < 3; ++k) addRow(H, A, B, a, b, e[k], dot(x, e[k]), H.k, H.c);
    if (H.kRoll > 0) {
      quat qa, qb; v3 wa, wb; A.spinAt(A.m->hitch.at, qa, wa); B.spinAt(B.m->drawbar.at, qb, wb); const v3 left = rotate(qa, {0, 1, 0}), up = rotate(qb, {0, 0, 1}), turn = cross(up, left);
      auto twist = [&](v3 d, float s, float k, float c) { HitchRow& r = H.row[H.n++]; r = HitchRow{}; A.holdTurn(r.a, a, -d); B.holdTurn(r.b, b, d); r.x = s; r.v0 = dot(wb - wa, d); r.k = k; r.c = c; };
      twist(turn, dot(up, left), H.kRoll, H.cRoll); twist(up, 0, 0, H.grip / maxf(absf(dot(wb - wa, up)), 0.04f));
    }
    for (int k = 0; k < H.n; ++k) { row[rows] = &H.row[k]; of[rows++] = &H; }
  }
  // (1 / (c + k dt/2) + W) f = -(k x + c v0) / (c + k dt/2) - J y, with W the answer of all vehicles to unit forces.
  double M[5 * kMaxTrain][5 * kMaxTrain + 1]; Vec6 y[BlockSys::kMaxN];
  for (int i = 0; i < rows; ++i) {
    const HitchRow& r = *row[i]; const double soft = 1.0 / (r.c + r.k * half); M[i][rows] = -(r.k * r.x + r.c * r.v0) * soft - rate(r.a, of[i]->front.v->sys.x.d) - rate(r.b, of[i]->rear.v->sys.x.d);
    for (int j = 0; j < rows; ++j) M[i][j] = i == j ? soft : 0.0;
  }
  for (int j = 0; j < rows; ++j) for (int side = 0; side < 2; ++side) {
    Vehicle& v = side ? *of[j]->rear.v : *of[j]->front.v; for (int b = 0; b < v.sys.n; ++b) y[b].zero(); load(side ? row[j]->b : row[j]->a, 1, y); v.sys.solve(y);
    for (int i = 0; i < rows; ++i) { if (of[i]->front.v == &v) M[i][j] += rate(row[i]->a, y); if (of[i]->rear.v == &v) M[i][j] += rate(row[i]->b, y); }
  }
  for (int c = 0; c < rows; ++c) { const double d = 1 / M[c][c]; for (int r = c + 1; r < rows; ++r) if (const double q = M[r][c] * d; q != 0) for (int k = c; k <= rows; ++k) M[r][k] -= q * M[c][k]; }      // positive definite: no pivoting needed
  for (int c = rows - 1; c >= 0; --c) { double s = M[c][rows]; for (int k = c + 1; k < rows; ++k) s -= M[c][k] * row[k]->f; row[c]->f = (float)(s / M[c][c]); }
  // No more than the coupling is built for: beyond that it tears while it is pulled, and the rest of the motion stays where it is.
  for (int q = 0; q < hitches; ++q) { HitchRow* w = h[q].row; const float F = len(v3{w[0].f, w[1].f, w[2].f}); h[q].worst = F; if (F > h[q].strength) for (int k = 0; k < h[q].n; ++k) w[k].f *= h[q].strength / F; }
  for (int i = 0; i < n; ++i) {
    Vehicle& v = *car[i]; bool any = false; for (int b = 0; b < v.sys.n; ++b) y[b].zero();
    for (int j = 0; j < rows; ++j) { if (of[j]->front.v == &v) { load(row[j]->a, row[j]->f, y); any = true; } if (of[j]->rear.v == &v) { load(row[j]->b, row[j]->f, y); any = true; } }
    if (any) { v.sys.solve(y); for (int b = 0; b < v.sys.n; ++b) for (int k = 0; k < 8; k += 4) store4(v.sys.x[b].v + k, load4(v.sys.x[b].v + k) + load4(y[b].v + k)); }
    if (v.evaluateRows(v.sys.x.d)) return false;
  }
  for (int j = 0; j < rows; ++j) of[j]->rear.v->s->led.bushing -= (double)row[j]->f * (row[j]->v0 + rate(row[j]->a, of[j]->front.v->sys.x.d) + rate(row[j]->b, of[j]->rear.v->sys.x.d)) * dt;
  for (int q = 0; q < hitches; ++q) for (int k = 0; k < 3; ++k) h[q].impulse[k] = h[q].row[k].f * dt;
  return true;
}

// ---- in an impact -----------------------------------------------------------------------------------------------

namespace {
struct Now { v3 r, p, v, w; quat q; };
Now now(const HitchEnd& e) { const ImpactBody& b = e.v->ib[e.blk]; const Vec6& u = e.v->iu[e.blk]; Now o; v3 at = e.local, v{0, 0, 0}; o.q = b.q * e.turn; o.w = u.ang();
  if (e.flex) { const Vec6 &q = e.v->fnow, &f = e.v->iu[e.v->flexBlk]; const v3 t = e.flex->turn(q), w = e.flex->turn(f); at += e.flex->move(q) + cross(t, e.arm); v = rotate(b.q, e.flex->move(f) + cross(w, e.arm)); o.q = b.q * integrate(e.turn, t); o.w += rotate(b.q, w); }
  o.r = rotate(b.q, at); o.p = b.p + o.r; o.v = u.lin() + cross(u.ang(), o.r) + v; return o; }
void push(const HitchEnd& e, v3 r, v3 f, v3 t) { Vec6& g = e.v->ig[e.blk]; const v3 m = t + cross(r, f); g.v[0] += f.x; g.v[1] += f.y; g.v[2] += f.z; g.v[3] += m.x; g.v[4] += m.y; g.v[5] += m.z;
  if (e.flex) { const quat q = e.v->ib[e.blk].q; const v3 fl = unrotate(q, f); const Vec6 x = e.flex->load(fl, cross(e.arm, fl) + unrotate(q, t)); Vec6& o = e.v->ig[e.v->flexBlk]; for (int k = 0; k < kModes; ++k) o[k] += x[k]; } }
}  // namespace

void hitchForce(Hitched& h, float dt) {
  const Now a = now(h.front), b = now(h.rear); const ImpactBody &A = h.front.v->ib[h.front.blk], &B = h.rear.v->ib[h.rear.blk];
  // No stiffer than a substep can follow, for the bodies the halves are fixed to.
  const float light = A.im + B.im + A.ij * len2(a.r) + B.ij * len2(b.r), k = minf(h.k, 0.25f / (dt * dt * light)), c = minf(h.c, 0.25f / (dt * light)), kr = minf(h.kRoll, 0.25f / (dt * dt * (A.ij + B.ij))), cr = minf(h.cRoll, 0.25f / (dt * (A.ij + B.ij)));
  h.f = (b.p + h.shift - a.p) * -k - (b.v - a.v) * c; h.t = {0, 0, 0};
  if (h.kRoll > 0) {
    const v3 left = rotate(a.q, {0, 1, 0}), up = rotate(b.q, {0, 0, 1}), turn = cross(up, left), w = b.w - a.w; const float yaw = dot(w, up);
    h.t = turn * (-kr * dot(up, left) - cr * dot(w, turn)) - up * (minf(h.grip / maxf(absf(yaw), 0.04f), 0.25f / (dt * (A.ij + B.ij))) * yaw);
  }
  const float F = len(h.f); h.worst += F * dt; if (F > h.strength) { h.f *= h.strength / F; h.t *= h.strength / F; }
  push(h.rear, b.r, h.f, h.t); push(h.front, a.r, -h.f, -h.t); h.rear.v->s->led.bushing -= 0.5 * (double)(dot(h.f, b.v - a.v) + dot(h.t, b.w - a.w)) * dt;
  for (int i = 0; i < 3; ++i) h.impulse[i] += h.f[i] * dt;
}
void hitchBook(Hitched& h, float dt) { const Now a = now(h.front), b = now(h.rear); h.rear.v->s->led.bushing -= 0.5 * (double)(dot(h.f, b.v - a.v) + dot(h.t, b.w - a.w)) * dt; }

void hitchEnd(Hitched& h, float dt, bool impact) {
  const v3 f{(float)(h.impulse[0] / dt), (float)(h.impulse[1] / dt), (float)(h.impulse[2] / dt)}; const float F = len(f); Vehicle &a = *h.front.v, &b = *h.rear.v; b.s->tel.hitchForce = f;
  if (impact && F > 0.45f * h.strength) { a.rouse(a.m->hitch.at.node); b.rouse(b.m->drawbar.at.node); }
  if ((impact ? h.worst / dt : h.worst) > h.strength) { a.s->tows = b.s->towedBy = 0; b.s->quiet = a.s->quiet = 0; }
}

// ---- who may touch ------------------------------------------------------------------------------------------------

Fits fits(const Vehicle& a, const Vehicle& b, Pin& pin) {
  const auto pair = [](const Vehicle& f, const Vehicle& r) { return r.s->towedBy == f.slot + 1 || (f.m->hitch.type && f.m->hitch.type == r.m->drawbar.type && !f.s->tows && !r.s->towedBy); };
  const bool first = pair(a, b); if (!first && !pair(b, a)) return kStrangers;
  const Vehicle &f = first ? a : b, &r = first ? b : a; const v3 shift = tof(r.s->origin - f.s->origin), at = f.attachPoint(f.m->hitch.at), off = r.attachPoint(r.m->drawbar.at) + shift - at; const bool plate = f.m->hitch.type == 2;
  if (!r.s->towedBy && !plate && len2(off) > sq(0.6f)) return kStrangers;
  pin = {first ? at : at - shift, sq(plate ? 1.0f : 0.55f)}; if (f.s->shape || r.s->shape) return kPinned;
  const quat p = f.s->chassis().q, q = r.s->chassis().q; const v3 ahead = rotate(p, {1, 0, 0}), up = rotate(p, {0, 0, 1});
  if (dot(ahead, rotate(q, {1, 0, 0})) < (plate ? 0.2f : 0.7f) || dot(up, rotate(q, {0, 0, 1})) < 0.94f) return kPinned;
  if (r.s->towedBy) return kFree;
  const float x = dot(off, ahead), z = dot(off, up), y2 = len2(off) - x * x - z * z; return x < 0.3f && y2 < sq(0.9f) && absf(z) < 0.3f ? kFree : !plate || x < 1.0f ? kPinned : kStrangers;
}

}  // namespace sh
