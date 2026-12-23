#include "contact.h"
#include "vehicle.h"

namespace sh {

namespace {
constexpr float kSlipSpeed = 0.01f;            // sliding speed at which friction is fully developed [m/s]

struct Press { float f, slope, give; };
// x0, x1: distance from the surface at the start and the end of the step. slope = -df/dx1.
Press press(float k, float x0, float x1, float Fy, float room) {
  const float e0 = maxf(-x0, 0.0f); float e1 = maxf(-x1, 0.0f);
  const float give = clampf(e1 - Fy / k, 0.0f, maxf(room, 0.0f)), end = k * (e1 - give); e1 -= give;
  Press o{0, 0.5f * k, give};
  if (e0 > 0 && e1 > 0 && give == 0) { o.f = 0.5f * k * (e0 + e1); return o; }
  float travel = x0 - x1; travel = signf(travel) * maxf(absf(travel), 1e-7f);
  o.f = maxf((0.5f * k * (e1 * e1 - e0 * e0) + Fy * give) / travel, 0.0f);
  o.slope = clampf((end - o.f) / travel, 0.0f, k);
  return o;
}

// Block (row a, column b) += s * [I; ra x] K [I, -rb x], the stiffness K of a point seen from two bodies.
void addPoint(Block6& B, const m3& K, v3 ra, v3 rb, float s) {
  const v3 g[3] = {K * cross(v3{1, 0, 0}, rb), K * cross(v3{0, 1, 0}, rb), K * cross(v3{0, 0, 1}, rb)};
  auto column = [&](int c, v3 f) { v3 t = cross(ra, f); const float x[6] = {f.x, f.y, f.z, t.x, t.y, t.z}; for (int r = 0; r < 6; ++r) B.a[c * 8 + r] += s * x[r]; };
  column(0, K.c0); column(1, K.c1); column(2, K.c2); for (int c = 0; c < 3; ++c) column(3 + c, g[c]);
}

// Barycentric test with a little slack; q is measured from the triangle's first corner and lies in its plane.
bool inside(const Tri& T, v3 q, float slack) {
  const float a = dot(T.e1, T.e1), b = dot(T.e1, T.e2), c = dot(T.e2, T.e2), x = dot(q, T.e1), y = dot(q, T.e2);
  const float den = a * c - b * b, u = c * x - b * y, v = a * y - b * x, tol = -slack * den;
  return u >= tol && v >= tol && u + v <= den - tol;
}

v3 surfaceVelocity(const World& w, const VehicleState& S, const Tri& T, v3 p) {
  if (T.body < 0) return {0, 0, 0};
  const Body& B = w.bodies[T.body]; return B.vel + cross(B.ang, p - tof(B.pos - S.origin));
}
float grip(const World& w, const Tri& T) { return clampf(w.surfaces[T.surface].mu, 0.15f, 1.0f); }
}  // namespace

void Contact::evaluate(v3 dv, float dt, bool freshen) {
  const v3 v = v0 + dv; const float vn = dot(v, n); const Press p = press(k, x0, x0 + vn * dt, Fy, room);
  el = p.f; give = p.give; fn = maxf(el - damp * vn, 0.0f); kn = fn > 0 ? damp + p.slope * dt : 0.0f;
  if (freshen) held = fn;
  const v3 vt = v - n * vn; vis = mu * held / maxf(len(vt), kSlipSpeed);
  F = n * fn - vt * vis;
}

void addContact(BlockSys& sys, const ContactSide& s, const m3& K, v3 f) {
  bool coupled = true; float all = 0;
  for (int i = 0; i < s.n; ++i) { all += absf(s.w[i]); for (int j = 0; j < i; ++j) if (sys.slot(s.blk[i], s.blk[j]) == 0xffff) coupled = false; }
  for (int i = 0; i < s.n; ++i) {
    // Without a slot for the cross terms a diagonal that is at least as stiff takes their place; the iteration still ends at
    // the same solution.
    addPoint(sys.A[sys.slot(s.blk[i], s.blk[i])], K, s.r[i], s.r[i], coupled ? sq(s.w[i]) : absf(s.w[i]) * all);
    if (coupled) for (int j = 0; j < s.n; ++j) if (s.blk[i] > s.blk[j]) addPoint(sys.A[sys.slot(s.blk[i], s.blk[j])], K, s.r[i], s.r[j], s.w[i] * s.w[j]);
    float* x = sys.x[s.blk[i]].v; v3 g = f * s.w[i], t = cross(s.r[i], g); x[0] += g.x; x[1] += g.y; x[2] += g.z; x[3] += t.x; x[4] += t.y; x[5] += t.z;
  }
}

// ---- finding contacts ----------------------------------------------------------------------------

Contact* Vehicle::newContact(ContactKind kind, int id, v3 n, v3 at) {
  if (con.n >= con.cap) return nullptr;
  Contact& c = con.d[con.n++]; c = Contact{}; c.kind = kind; c.id = (int16_t)id; c.n = n; c.at = at; return &c;
}

// A surface that already overlaps when it is first seen (structure that wakes up inside a wall) keeps that overlap as its
// rest position until it has moved out. Otherwise the spring would release energy that nobody put in.
float Vehicle::sink(float& sunk, bool touched, float x0) const {
  if (!touched) sunk = maxf(-x0 - 0.002f, 0.0f); else sunk = clampf(-x0, 0.0f, sunk);
  return x0 + sunk;
}

// Positions of all skin points in the middle of the step, and of awake structure nodes behind them, as spheres.
void Vehicle::placeSkin() {
  const Structure& F = m->frame; const float h = wk.h; if (skinDirty) refreshSkin();
  const int ns = F.skin.n, n4 = (ns + 3) & ~3, np = n4 + nAwake; float *px = sp[0].d, *py = sp[1].d, *pz = sp[2].d, *pr = sp[3].d;
  const m3& R = wk.CP[0].R; const v3 o = wk.CP[0].p - R * s->cl[0].ref;       // as if they all sat on the chassis, four at a time
  for (int i = 0; i < ns; i += 4) {
    f4 x = load4(sk[0].d + i), y = load4(sk[1].d + i), z = load4(sk[2].d + i);
    store4(px + i, splat(o.x) + splat(R.c0.x) * x + splat(R.c1.x) * y + splat(R.c2.x) * z);
    store4(py + i, splat(o.y) + splat(R.c0.y) * x + splat(R.c1.y) * y + splat(R.c2.y) * z);
    store4(pz + i, splat(o.z) + splat(R.c0.z) * x + splat(R.c1.z) * y + splat(R.c2.z) * z); store4(pr + i, zero4());
  }
  v3 lo{1e30f, 1e30f, 1e30f}, hi = -lo;
  for (int k = 0; k < nSkinLive; ++k) {                                        // points on awake nodes follow those
    const int i = skinLive[k]; const SkinPoint& q = F.skin[i]; v3 p{0, 0, 0};
    for (int j = 0; j < 3; ++j) if (q.w[j] > 0) p += onNode(q.node[j], q.x + dent[i]).p * q.w[j];
    px[i] = p.x; py[i] = p.y; pz[i] = p.z; lo = vmin(lo, p); hi = vmax(hi, p);
  }
  for (int k = 0; k < nAwake; ++k) {
    const NodeState& N = node[awake[k]]; const v3 p = N.b.p + N.b.v * h; const float r = maxf(F.nodes[awake[k]].r - N.crush, 0.0f); const v3 e{r, r, r};
    const int i = n4 + k; px[i] = p.x; py[i] = p.y; pz[i] = p.z; pr[i] = r; lo = vmin(lo, p - e); hi = vmax(hi, p + e);
  }
  for (int i = np; i & 3; ++i) { px[i] = py[i] = pz[i] = 1e18f; pr[i] = 0; }
  for (int i = ns; i < n4; ++i) { px[i] = py[i] = pz[i] = 1e18f; }
  liveLo = lo; liveHi = hi;
}

// The bodies that carry skin point i at p, and its velocity.
v3 Vehicle::holdSkin(int i, v3 p, ContactSide& side, bool& asleep) const {
  const SkinPoint& q = m->frame.skin[i]; v3 v{0, 0, 0}; asleep = true;
  for (int k = 0; k < 3; ++k) if (q.w[k] > 0) {
    const Body3 b = bodyOf(q.node[k]); if (node[q.node[k]].cluster < 0) asleep = false;
    side.add(b.blk, p - b.p, q.w[k]); v += (b.v + cross(b.w, p - b.p)) * q.w[k];
  }
  return v;
}

// Body against the world. Each point takes the triangle it is least deep in.
void Vehicle::touchWorld(const World& w) {
  const VehicleState& S = *s; const Model& M = *m; const Structure& F = M.frame; const float h = wk.h, dt = wk.dt; if (!F.skin.n) return;
  const int ns = F.skin.n, n4 = (ns + 3) & ~3, np = n4 + nAwake; const float *px = sp[0].d, *py = sp[1].d, *pz = sp[2].d, *pr = sp[3].d;
  const v3 half = (M.boundsHi - M.boundsLo) * 0.5f, c = wk.CP[0].p + wk.CP[0].R * ((M.boundsHi + M.boundsLo) * 0.5f - S.cl[0].ref);
  const v3 cl = (liveLo + liveHi) * 0.5f, hl = (liveHi - liveLo) * 0.5f; const float reach = len(half); const BodyState& B0 = S.chassis();
  for (int i = 0; i < np; ++i) skTri[i] = -1;
  const float ahead = 3 * dt, wakeV = 1.2f;                                    // structure behind a surface that will be hit within three steps wakes up
  for (int t = 0; t < soup->n; ++t) {
    const Tri& T = soup->t[t]; const v3 vb = T.body >= 0 ? w.bodies[T.body].vel : v3{0, 0, 0};
    const float speed = maxf(-dot(T.n, B0.v - vb) + len(B0.w) * reach, 0.0f), look = speed > wakeV ? speed * ahead : speed * h + 0.005f;
    const float ext = absf(dot(T.n, wk.fwd)) * half.x + absf(dot(T.n, wk.left)) * half.y + absf(dot(T.n, wk.up)) * half.z, dc = dot(T.n, c - T.a);
    bool close = dc < ext + 0.02f + look && dc > -ext - 1.0f;
    if (!close && nAwake) { const float dl = dot(T.n, cl - T.a), el = absf(T.n.x) * hl.x + absf(T.n.y) * hl.y + absf(T.n.z) * hl.z; close = dl < el + look && dl > -el - 1.0f; }
    if (!close) continue;
    const f4 nx = splat(T.n.x), ny = splat(T.n.y), nz = splat(T.n.z), off = splat(dot(T.n, T.a) + look);
    for (int i = 0; i < np; i += 4) {
      const int hit = movemask(lt(nx * load4(px + i) + ny * load4(py + i) + nz * load4(pz + i) - load4(pr + i), off));
      if (hit) for (int j = i; j < i + 4 && j < np; ++j) if (hit >> (j - i) & 1) {
        if (j >= ns && j < n4) continue;
        const bool sphere = j >= n4; const v3 p{px[j], py[j], pz[j]}; const float d = dot(T.n, p - T.a) - pr[j];
        const int n0 = sphere ? awake[j - n4] : F.skin[j].node[0], cn = node[n0].cluster; const BodyState& mb = cn < 0 ? node[n0].b : S.cl[cn].b;
        const bool in = sphere ? node[n0].touch : skinIn[j];
        const v3 v = mb.v + cross(mb.w, p - (mb.p + mb.v * h)) - vb; const float vn = dot(T.n, v), d0 = d - vn * h, d1 = d + vn * h, low = minf(d0, d1);
        v3 q = p - T.a;
        if (low < 0) {
          if (d0 < -0.12f - pr[j] && !(in && d0 > -0.6f)) continue;            // came from behind
          q = d0 > 0 ? q + v * (d / -vn) : q - T.n * d;                        // crossing point or projection
        } else { if (sphere || vn > -wakeV || d > -vn * ahead) continue; q += v * (d / -vn); }
        if (!inside(T, q, 0.002f)) continue;
        if (low >= 0) {                                                        // about to be hit
          if (T.body >= 0 && w.bodies[T.body].invMass > 1 / 150.0f) continue;
          for (int k = 0; k < 3; ++k) if (F.skin[j].w[k] > 0) node[F.skin[j].node[k]].want = 1;
        } else if (skTri[j] < 0 || -low < skBest[j]) { skBest[j] = -low; skTri[j] = (int16_t)t; skGap[j] = d; }
      }
    }
  }
  const float strong = wk.strong, kc = 7e5f * strong;
  for (int i = 0; i < ns; ++i) {
    const bool was = skinIn[i]; skinIn[i] = skTri[i] >= 0; if (skTri[i] < 0) continue;
    const SkinPoint& q = F.skin[i]; const Tri& T = soup->t[skTri[i]]; const v3 p{px[i], py[i], pz[i]};
    Contact* o = newContact(kSkinWorld, i, T.n, p); if (!o) break;
    o->v0 = holdSkin(i, p, o->a, o->asleep) - surfaceVelocity(w, S, T, p); o->tri = skTri[i];
    const float vn = dot(o->v0, T.n); o->x0 = sink(skinSunk[i], was, skGap[i] - vn * h);
    o->k = kc; o->Fy = q.Fy; o->room = q.depth - len(dent[i]);                 // the panel gives way until it rests on the frame behind it
    o->damp = kc * (o->asleep ? (vn < 0 ? 0.004f : 0.014f) : 0.0003f); o->mu = 0.45f * grip(w, T);
  }
  for (int k = 0; k < nAwake; ++k) {                                           // structure that has come through the skin
    const int i = n4 + k, n = awake[k]; NodeState& N = node[n]; const bool was = N.touch; N.touch = skTri[i] >= 0; if (!N.touch) continue;
    const Tri& T = soup->t[skTri[i]]; const v3 r = T.n * -pr[i], p = v3{px[i], py[i], pz[i]} + r;
    Contact* o = newContact(kNodeWorld, n, T.n, p); if (!o) break;
    o->a.add(nodeBlk[n], r, 1); o->v0 = N.b.v + cross(N.b.w, r) - surfaceVelocity(w, S, T, p); o->tri = skTri[i]; o->x0 = sink(N.sunk, was, skGap[i] - dot(o->v0, T.n) * h);
    o->k = 2.5e6f * strong; o->Fy = 1.6e5f * strong; o->room = 0.4f * F.nodes[n].r - N.crush; o->damp = o->k * 0.0006f; o->mu = 0.45f * grip(w, T);
  }
}

// Wheels against walls, and wheels lying on their side: a cylinder with a soft tread around a hard rim. The tread model
// covers the ground within 75 degrees of straight down.
void Vehicle::touchWheels(const World& w) {
  const Model& M = *m;
  for (int i = 0; i < M.wheels.n; ++i) {
    const WheelDef& W = M.wheels[i]; const TireDef& td = M.tires[W.tire]; const Pose& C = wk.P[W.carrier]; const v3 a = wk.axis[i], rh = C.R * W.r, hub = C.p + rh;
    const v3 down = norm(-wk.up - a * dot(-wk.up, a), {0, 0, -1}); const float hw = td.width * 0.5f;
    for (int t = 0; t < soup->n; ++t) {
      const Tri& T = soup->t[t]; const float d = dot(T.n, hub - T.a); if (d > td.R0 + 0.3f || d < -0.1f || dot(T.n, down) < -0.26f) continue;
      const float na = dot(T.n, a); v3 u = T.n - a * na, pt[3]; const float lu = len(u); const bool tread = lu > 0.35f; int np = 2;
      if (tread) { u = u * (-td.R0 / lu); pt[0] = u + a * hw; pt[1] = u - a * hw; }
      else { const v3 f = cross(down, a), face = a * (-signf(na) * hw); pt[0] = face + down * td.R0; pt[1] = face - down * (0.5f * td.R0) + f * (0.866f * td.R0); pt[2] = face - down * (0.5f * td.R0) - f * (0.866f * td.R0); np = 3; }
      const float soft = tread ? 0.8f * (td.R0 - td.rimR) : 0.02f;
      for (int k = 0; k < np; ++k) {
        const v3 r = rh + pt[k], p = C.p + r, v = C.v + cross(C.w, r) - surfaceVelocity(w, *s, T, p); const float x = dot(T.n, p - T.a), x0 = x - dot(v, T.n) * wk.h;
        if (minf(x0, 2 * x - x0) > 0 || !inside(T, p - T.n * x - T.a, 0)) continue;
        for (int layer = 0; layer < 2; ++layer) {
          if (layer && minf(x0, 2 * x - x0) + soft > 0) break;                 // the rim is not reached
          Contact* o = newContact(kWheelWorld, i, T.n, p); if (!o) return;
          o->a.add(W.carrier, r, 1); o->v0 = v; o->tri = (int16_t)t; o->x0 = x0 + (layer ? soft : 0.0f);
          o->k = layer ? 1.2e6f * wk.strong : 1.6e5f; o->damp = o->k * 0.002f; o->mu = (tread ? 0.7f : 0.45f) * grip(w, T);
        }
      }
    }
  }
}

// Parts of the car against each other: spheres around the structure nodes, and wheels.
void Vehicle::touchSelf() {
  const Structure& F = m->frame; const float h = wk.h, dt = wk.dt; if (!nAwake) return;
  for (int i = 0; i < F.pairs.n; ++i) {
    const NodePair& q = F.pairs[i]; const Body3 A = q.a < 0 ? Body3{wk.P[-1 - q.a].p, wk.P[-1 - q.a].v, wk.P[-1 - q.a].w, -1 - q.a} : bodyOf(q.a), B = bodyOf(q.b); if (A.blk == B.blk) continue;
    const v3 xa = q.a < 0 ? A.p : nodeAt(q.a), xb = nodeAt(q.b), va = A.v + cross(A.w, xa - A.p), vb = B.v + cross(B.w, xb - B.p);
    const float gap = q.gap - (q.a >= 0 ? node[q.a].crush : 0.0f) - node[q.b].crush; v3 d = xb - xa; const float l2 = len2(d);
    const bool on = l2 < sq(gap + 0.04f) + maxf(-dot(d, vb - va), 0.0f) * 5 * dt;                                 // about to touch within two steps
    if (on && !pairOn[i]) { pairOn[i] = 1; topoWanted = true; } else if (!on && pairOn[i] && l2 > sq(gap + 0.15f)) pairOn[i] = 0;
    if (l2 > sq(gap + 0.5f)) continue;
    const float l = std::sqrt(l2); d = d * (1 / maxf(l, 1e-4f)); const float travel = dot(d, vb - va) * h;
    if (minf(l - travel, l + travel) >= gap || sys.slot(A.blk, B.blk) == 0xffff) continue;
    Contact* o = newContact(kOwnParts, i, d, xb); if (!o) return;
    o->a.add(B.blk, xb - B.p, 1); o->a.add(A.blk, xa - A.p, -1); o->v0 = vb - va; o->x0 = l - gap - travel;
    o->k = 2.5e6f * wk.strong; o->Fy = 1.6e5f * wk.strong; o->room = crushRoom(q.b) + (q.a >= 0 ? crushRoom(q.a) : 0.0f); o->damp = o->k * 0.0006f;
  }
}

// ---- after the solve -------------------------------------------------------------------------------

// Books the energy a contact moved, makes dents and passes the reaction on to moving bodies of the host.
void Vehicle::finishContact(const Contact& c, v3 v, const World* w) {
  VehicleState& S = *s; const float dt = wk.dt, vn = dot(v, c.n), e = c.Fy * c.give; const v3 ft = c.F - c.n * c.fn;
  S.led.contactDamping -= (double)(c.fn - c.el) * vn * dt; S.led.contactSpring -= (double)c.el * vn * dt; S.led.contactFriction -= (double)dot(ft, v) * dt;
  if (c.kind != kOwnParts) { S.tel.contactForce += c.fn; ++S.tel.contacts; S.tel.contactPoint = c.at; }
  if (c.give > 1e-6f) {
    S.led.plastic += e; S.led.contactSpring -= e; S.crashEnergy += e;
    if (c.kind == kSkinWorld || c.kind == kCarCar) {
      const NodeState& N = node[m->frame.skin[c.id].node[0]]; const quat q = N.cluster < 0 ? N.b.q : S.cl[N.cluster].b.q * N.b.q;
      dent[c.id] += unrotate(q, c.n) * c.give; skinDirty = true; ++S.shape;
    } else if (c.kind == kNodeWorld) node[c.id].crush += c.give;
    else if (c.kind == kOwnParts) {
      const NodePair& p = m->frame.pairs[c.id]; const float ra = p.a >= 0 ? crushRoom(p.a) : 0.0f, rb = crushRoom(p.b), sa = c.give * ra / maxf(ra + rb, 1e-6f);
      if (p.a >= 0) node[p.a].crush += sa;
      node[p.b].crush += c.give - sa;
    }
  }
  if (c.fn <= 0) return;
  if (c.kind == kOwnParts) { const NodePair& p = m->frame.pairs[c.id]; if (p.a >= 0) node[p.a].want = 1; node[p.b].want = 1; }
  if ((c.kind == kSkinWorld || c.kind == kCarCar) && c.asleep && c.fn > 9000 * wk.strong && vn < -0.3f) wakeSkin(c.id);
  if (w && c.tri >= 0 && soup->t[c.tri].body >= 0 && nPush < kMaxPush) {
    const Body& B = w->bodies[soup->t[c.tri].body]; const v3 im = c.F * -dt; push[nPush++] = {soup->t[c.tri].body, im, cross(c.at - tof(B.pos - S.origin), im)};
  }
}

void Vehicle::finishContacts(const World& w) { for (const Contact& c : con) finishContact(c, c.v0 + c.a.velocity(sys.x.d), &w); }

}  // namespace sh
