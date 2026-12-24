#include "contact.h"
#include "hitch.h"

namespace sh {

namespace {
constexpr float kSlipSpeed = 0.01f;            // sliding speed at which friction is fully developed [m/s]

struct Push { float f, slope, give; };
// x0, x1: distance from the surface at the start and the end of the step. slope = -df/dx1.
Push press(float k, float x0, float x1, float Fy, float room, float hard, float from) {
  const float e0 = maxf(-x0, 0.0f); float e1 = maxf(-x1, 0.0f);
  const float give = clampf(e1 - Fy / k, 0.0f, maxf(room, 0.0f)); e1 -= give; const float h0 = maxf(e0 - from, 0.0f), h1 = maxf(e1 - from, 0.0f), end = k * e1 + hard * h1;
  Push o{0, 0.5f * k, give};
  if (e0 > 0 && e1 > 0 && give == 0 && h0 + h1 == 0) { o.f = 0.5f * k * (e0 + e1); return o; }
  float travel = x0 - x1; travel = signf(travel) * maxf(absf(travel), 1e-7f);
  o.f = maxf((0.5f * k * (e1 * e1 - e0 * e0) + 0.5f * hard * (h1 * h1 - h0 * h0) + Fy * give) / travel, 0.0f);
  o.slope = clampf((end - o.f) / travel, 0.0f, h1 > 0 ? k + hard : k);
  return o;
}

// Block (row a, column b) += s * [I; ra x] K [I, -rb x], the stiffness K of a point seen from two bodies.
void addPoint(Block6& B, const m3& K, v3 ra, v3 rb, float s) {
  const v3 g[3] = {K * cross(v3{1, 0, 0}, rb), K * cross(v3{0, 1, 0}, rb), K * cross(v3{0, 0, 1}, rb)};
  auto column = [&](int c, v3 f) { v3 t = cross(ra, f); const float x[6] = {f.x, f.y, f.z, t.x, t.y, t.z}; for (int r = 0; r < 6; ++r) B.a[c * 8 + r] += s * x[r]; };
  column(0, K.c0); column(1, K.c1); column(2, K.c2); for (int c = 0; c < 3; ++c) column(3 + c, g[c]);
}

// Do two faces that a point is behind form an inner corner, such as a wall that stands on the ground? Then it touches both. At an outer
// edge, as that of a kerb, it only touches the nearer one. In an inner corner each face has a part in front of the other.
static bool corner(const Tri& A, const Tri& B) {
  const auto before = [](const Tri& X, const Tri& Y) { const v3 d = Y.a - X.a; const float a = dot(X.n, d); return maxf(a, maxf(a + dot(X.n, Y.e1), a + dot(X.n, Y.e2))) > 0.02f; };
  return dot(A.n, B.n) < 0.7f && before(A, B) && before(B, A);
}
// Is the second face that was found (gap < 0: touched as well) worth a contact of its own?
static bool other(const Tri& hit, const Tri& next, float gap) { return gap < 0 ? corner(hit, next) : dot(hit.n, next.n) < 0.7f; }
// Barycentric test with a little slack; q is measured from the triangle's first corner and lies in its plane.
bool inside(const Tri& T, v3 q, float slack) {
  const v3 n = cross(T.e1, T.e2); const float den = dot(n, n), u = dot(cross(q, T.e2), n), v = dot(cross(T.e1, q), n), tol = -slack * den;      // products of lengths alone lose long thin triangles to rounding
  return u >= tol && v >= tol && u + v <= den - tol;
}

}  // namespace

v3 surfaceVelocity(const World& w, const VehicleState& S, const Tri& T, v3 p) {
  if (T.body < 0) return {0, 0, 0};
  const Body& B = w.bodies[T.body]; return B.vel + cross(B.ang, p - tof(B.pos - S.origin));
}
static float grip(const World& w, int surface) { return clampf(w.surfaces[surface].mu, 0.15f, 1.0f); }
// Friction of bodywork: about 0.45 for painted steel on dry asphalt or concrete. A host body may name its own.
float rubbing(const World& w, const Tri& T) { const float own = T.body >= 0 ? w.bodies[T.body].mu : 0; return own > 0 ? own : 0.45f * grip(w, T.surface); }

void Contact::evaluate(v3 dv, float dt, bool freshen) {
  const v3 v = v0 + dv; const float vn = dot(v, n); const Push p = press(k, x0, x0 + vn * dt, Fy, room, hard, from);
  el = p.f; give = p.give; fn = maxf(el - damp * vn, 0.0f); kn = fn > 0 ? damp + p.slope * dt : 0.0f;
  if (freshen) held = fn;
  const v3 vt = v - n * vn; const float vs = len(vt); vis = mu * held / maxf(vs, kSlipSpeed); slip = vs > kSlipSpeed ? vt * (1 / vs) : v3{0, 0, 0};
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

// Every point remembers which way the surfaces face that it has come in through: a bit for each of 26 directions, those of the faces,
// edges and corners of a cube. It may get deeper into those. What lies behind the back of another surface has not come in through it: a
// point just above a slab is not half a metre deep in its underside, and one that is pressed far into a thin plate must not leave it on
// the other side.
static uint32_t facing(v3 n) {
  const v3 a = vabs(n); const float lim = 0.5f * maxf(a.x, maxf(a.y, a.z)); const auto third = [&](float x) { return x > lim ? 2 : x < -lim ? 0 : 1; };
  return 1u << (third(n.x) + 3 * third(n.y) + 9 * third(n.z));
}
static bool sameWay(uint32_t way, v3 n) {
  for (int k = 0; way; ++k, way >>= 1) if (way & 1) { const v3 d{(float)(k % 3 - 1), (float)(k / 3 % 3 - 1), (float)(k / 9 - 1)}; if (const float c = dot(d, n); c > 0 && c * c > 0.25f * dot(d, d)) return true; }      // less than 60 degrees apart
  return false;
}
// Whether a point may be in a surface. d0: distance from it when the step begins; way: what the point remembers. in: what to remember, 0
// if the point is too deep to tell how it got there.
static bool cameIn(v3 n, float d0, float r, uint32_t way, uint32_t& in) {
  in = facing(n); if (d0 >= -0.01f - r) return true;
  if (way) return d0 > -0.6f && sameWay(way, n);
  in = 0; return d0 > -0.12f - r;
}
// Whether a point that seems to be in T stands in front of the other side of the same thing: just under a thin plate, for example.
static bool beyond(const TriSoup& soup, const Tri& T, v3 p, float r) {
  for (int t = 0; t < soup.n; ++t) { const Tri& O = soup.t[t]; if (O.body != T.body || dot(O.n, T.n) > -0.3f) continue; const float d = dot(O.n, p - O.a) - r; if (d >= -0.01f && d < 0.12f && inside(O, p - O.a - O.n * d, 0.002f)) return true; }
  return false;
}

Contact* Vehicle::newContact(ContactKind kind, int id, v3 n, v3 at) {
  if (con.n >= con.cap) return nullptr;
  Contact& c = con.d[con.n++]; c = Contact{}; c.kind = kind; c.id = (int16_t)id; c.n = n; c.at = at; return &c;
}

// Where a contact starts the step. The spring may only hold what was put into it: when the surfaces overlap by more than they
// were pressed into each other (structure that wakes up inside a wall, a point that slides onto the next triangle, a member
// that turns), the rest of the overlap is taken as given and pushes nobody. `pressed` is updated in finishContact().
void Vehicle::rest(Contact& c, float distance, float* pressed) const { c.pressed = pressed; c.x0 = maxf(distance, pressed ? -*pressed : 0.0f); }

// Positions of all skin points in the middle of the step, and of awake structure nodes behind them, as spheres.
void Vehicle::placeSkin() {
  const Structure& F = m->frame; const float h = wk.h; skinPlaced = true;
  const int ns = F.skin.n, n4 = (ns + 3) & ~3, np = n4 + nBare; float *px = sp[0].d, *py = sp[1].d, *pz = sp[2].d, *pr = sp[3].d;
  const m3& R = wk.CP[0].R; const v3 o = wk.CP[0].p - R * s->cl[0].ref;       // as if they all sat on the chassis, four at a time
  for (int i = 0; i < ns; i += 4) {
    f4 x = load4(sk[0].d + i), y = load4(sk[1].d + i), z = load4(sk[2].d + i);
    store4(px + i, splat(o.x) + splat(R.c0.x) * x + splat(R.c1.x) * y + splat(R.c2.x) * z);
    store4(py + i, splat(o.y) + splat(R.c0.y) * x + splat(R.c1.y) * y + splat(R.c2.y) * z);
    store4(pz + i, splat(o.z) + splat(R.c0.z) * x + splat(R.c1.z) * y + splat(R.c2.z) * z); store4(pr + i, zero4());
  }
  v3 lo{1e30f, 1e30f, 1e30f}, hi = -lo;
  struct Frame { f4 x, y, z, t; }; Frame at_[BlockSys::kMaxN]; uint8_t known[BlockSys::kMaxN]; std::memset(known, 0, (size_t)F.nodes.n);      // where each node carries the undeformed car
  auto on = [&](int n, f4 X) {
    Frame& f = at_[n]; if (!known[n]) { const NodeState& N = node[n]; const quat q = N.cluster < 0 ? integrate(N.b.q, N.b.w * wk.ahead) : wk.CP[N.cluster].q * N.b.q; const m3 T = tomat(q); f = {wide(T.c0), wide(T.c1), wide(T.c2), wide(nodeAt(n) - T * F.nodes[n].x)}; known[n] = 1; }
    return f.t + f.x * shuffle4<0, 0, 0, 0>(X, X) + f.y * shuffle4<1, 1, 1, 1>(X, X) + f.z * shuffle4<2, 2, 2, 2>(X, X);
  };
  f4 least = splat(1e30f), most = splat(-1e30f);
  for (int k = 0; k < nSkinLive; ++k) {                                        // points on awake nodes follow those
    const int i = skinLive[k]; const f4 X = wide(F.skin[i].x + dent[i]); Hold q = holdOf(i); f4 at[3], p = zero4(); bool torn = false;
    for (int j = 0; j < q.n; ++j) { at[j] = on(q.node[j], X); const f4 off = at[j] - at[0]; if (j && hsum(off * off) > sq(kSkinTears)) { torn = topoWanted = true; for (int e = 1; e < 3; ++e) if (F.skin[i].node[e] == q.node[j]) skinTorn[i] |= (uint8_t)(1 << e); } }
    if (torn) { q = holdOf(i); for (int j = 0; j < q.n; ++j) at[j] = on(q.node[j], X); }
    for (int j = 0; j < q.n; ++j) p = p + at[j] * splat(q.w[j]);
    float o[4]; store4(o, p); px[i] = o[0]; py[i] = o[1]; pz[i] = o[2]; least = min4(least, p); most = max4(most, p);
  }
  if (nSkinLive) { lo = xyz(least); hi = xyz(most); }
  for (int k = 0; k < nBare; ++k) {
    const NodeState& N = node[bare[k]]; const v3 p = k < nAwake ? N.b.p + N.b.v * h : nodeAt(bare[k]); const float r = maxf(F.nodes[bare[k]].r - N.crush, 0.0f); const v3 e{r, r, r};
    const int i = n4 + k; px[i] = p.x; py[i] = p.y; pz[i] = p.z; pr[i] = r; lo = vmin(lo, p - e); hi = vmax(hi, p + e);
  }
  // Pieces that have been thrown out of the box in which the car knows the ground look for it on their own, see touchAlone().
  farPt.n = 0; const v3 mid = tof(around.c - s->origin), in = around.soup.full ? v3{-1, -1, -1} : around.h - v3{0.1f, 0.1f, 0.1f};
  const auto out = [&](int i) { return absf(px[i] - mid.x) > in.x || absf(py[i] - mid.y) > in.y || absf(pz[i] - mid.z) > in.z; };
  if (around.soup.full) { for (int i = 0; i < ns; ++i) if (!skinOff[i]) farPt.d[farPt.n++] = (int16_t)(-1 - i); }
  else for (int k = 0; k < nSkinLive; ++k) if (!skinOff[skinLive[k]] && out(skinLive[k])) farPt.d[farPt.n++] = (int16_t)(-1 - skinLive[k]);
  for (int k = 0; k < (around.soup.full ? nBare : nAwake); ++k) if (out(n4 + k)) farPt.d[farPt.n++] = (int16_t)k;
  for (int i = np; i & 3; ++i) { px[i] = py[i] = pz[i] = 1e18f; pr[i] = 0; }
  for (int i = ns; i < n4; ++i) { px[i] = py[i] = pz[i] = 1e18f; }
  placeBox(lo, hi);
}

// Bounds of the car, given those of its awake structure.
void Vehicle::placeBox(v3 lo, v3 hi) {
  const m3& R = wk.CP[0].R; liveLo = lo; liveHi = hi;
  // Box around the whole car, wheels included.
  const v3 half = (m->boundsHi - m->boundsLo) * 0.5f, c = wk.CP[0].p + R * ((m->boundsHi + m->boundsLo) * 0.5f - s->cl[0].ref), f = wk.fwd, l = wk.left, u = wk.up;
  const v3 e{absf(f.x) * half.x + absf(l.x) * half.y + absf(u.x) * half.z, absf(f.y) * half.x + absf(l.y) * half.y + absf(u.y) * half.z, absf(f.z) * half.x + absf(l.z) * half.y + absf(u.z) * half.z};
  // and around its skin as it is now, which may have been folded out of that
  const v3 g = (skinHi - skinLo) * 0.5f, mid = wk.CP[0].p + R * ((skinHi + skinLo) * 0.5f - s->cl[0].ref);
  const v3 b{absf(f.x) * g.x + absf(l.x) * g.y + absf(u.x) * g.z, absf(f.y) * g.x + absf(l.y) * g.y + absf(u.y) * g.z, absf(f.z) * g.x + absf(l.z) * g.y + absf(u.z) * g.z};
  s->boxLo = vmin(lo, vmin(c - e, mid - b)); s->boxHi = vmax(hi, vmax(c + e, mid + b));
}

namespace {
// A box around part of the car, and how far from it a triangle may be to matter in this step.
struct SkinBox {
  v3 c, half, x, y, z, e;                      // centre; half extents along the axes x, y, z and along those of the world
  SkinBox(v3 centre, v3 h, v3 ax, v3 ay, v3 az) : c(centre), half(h), x(ax * h.x), y(ay * h.y), z(az * h.z) { e = {absf(x.x) + absf(y.x) + absf(z.x), absf(x.y) + absf(y.y) + absf(z.y), absf(x.z) + absf(y.z) + absf(z.z)}; }
  // look: distance in front of the triangle at which points count; far: distance they may travel sideways until they meet it.
  bool meets(const Tri& T, float look, float far) const {
    const float d = dot(T.n, c - T.a), ext = absf(dot(T.n, x)) + absf(dot(T.n, y)) + absf(dot(T.n, z)); if (d > ext + look + 0.002f || d < -ext - 1.0f) return false;
    const v3 lo = c - e - v3{far, far, far}, hi = c + e + v3{far, far, far}, B = T.a + T.e1, C = T.a + T.e2;
    return minf(T.a.x, minf(B.x, C.x)) < hi.x && maxf(T.a.x, maxf(B.x, C.x)) > lo.x && minf(T.a.y, minf(B.y, C.y)) < hi.y && maxf(T.a.y, maxf(B.y, C.y)) > lo.y && minf(T.a.z, minf(B.z, C.z)) < hi.z && maxf(T.a.z, maxf(B.z, C.z)) > lo.z;
  }
};
}  // namespace

// The bodies that carry skin point i at p, and its velocity.
v3 Vehicle::holdSkin(int i, v3 p, ContactSide& side, bool& asleep) const {
  const Hold q = holdOf(i); v3 v{0, 0, 0}; asleep = true;
  for (int k = 0; k < q.n; ++k) {
    const Body3 b = bodyOf(q.node[k]); if (node[q.node[k]].cluster < 0) asleep = false;
    side.add(b.blk, p - b.p, q.w[k]); v += (b.v + cross(b.w, p - b.p)) * q.w[k];
  }
  return v;
}

// Body against the world. Each point takes the triangle it is least deep in.
void Vehicle::touchWorld(const World& w) {
  VehicleState& S = *s; const Model& M = *m; const Structure& F = M.frame; const float h = wk.h, dt = wk.dt; if (!F.skin.n) return;
  const int ns = F.skin.n, n4 = (ns + 3) & ~3, np = n4 + nBare; const float *px = sp[0].d, *py = sp[1].d, *pz = sp[2].d, *pr = sp[3].d;
  const BodyState& B0 = S.chassis(); const float reach = len(M.boundsHi - M.boundsLo) * 0.5f, turn = len(B0.w) * reach; const TriSoup& soup = around.soup;
  const SkinBox box(wk.CP[0].p + wk.CP[0].R * ((skinHi + skinLo) * 0.5f - S.cl[0].ref), (skinHi - skinLo) * 0.5f, wk.fwd, wk.left, wk.up);
  const auto lookAt = [&](const Tri& T, v3 vb) { const float speed = maxf(-dot(T.n, B0.v - vb) + turn, 0.0f); return maxf(speed > kWakeSpeed ? speed * kWakeSteps * dt : speed * h + 0.005f, wk.fling); };
  const auto still = [&](const Tri& T) { return T.body >= 0 ? w.bodies[T.body].vel : v3{0, 0, 0}; };
  if (!skinPlaced) {                                                           // an undamaged car that touches nothing: mostly nothing is in reach, and nobody needs to know where its skin is
    bool any = S.skinMarks != 0 || soup.full; for (int t = 0; t < soup.n && !any; ++t) { const v3 vb = still(soup.t[t]); any = box.meets(soup.t[t], lookAt(soup.t[t], vb), 0.2f + (len(B0.v - vb) + turn) * 4 * dt); }
    if (!any) return;
    placeSkin();
  }
  S.skinMarks = 1;                                                             // shiftSkinMarks() takes it back if nothing touches
  const auto slotOf = [&](int id) { return id < 0 ? -1 - id : n4 + id; };       // out of the way of the loop below
  for (int k = 0; k < farPt.n; ++k) { const int i = slotOf(farPt[k]); farAt[k] = {px[i], py[i], pz[i]}; sp[0][i] = sp[1][i] = sp[2][i] = 1e18f; }
  for (int i = 0; i < np; ++i) { skTri[i] = skTri2[i] = -1; skGap2[i] = wk.fling; skWay[i] = 0; }
  const bool loose = nSkinLive > 0 || nBare > 0; const SkinBox part((liveLo + liveHi) * 0.5f, loose ? (liveHi - liveLo) * 0.5f : v3{0, 0, 0}, {1, 0, 0}, {0, 1, 0}, {0, 0, 1});
  const auto live = [&](int j) { return j >= n4 ? j - n4 < nAwake : node[F.skin[j].node[0]].cluster < 0; }; const float fling = wk.fling;
  const float ahead = kWakeSteps * dt, wakeV = kWakeSpeed;
  for (int t = 0; t < soup.n; ++t) {
    const Tri& T = soup.t[t]; const v3 vb = still(T); const float look = lookAt(T, vb), far = 0.7f + ((len(B0.v - vb) + turn) * dt + fling) * 4;      // points in touch may be 0.6 m behind
    if (!box.meets(T, look, far) && !(loose && part.meets(T, look, far))) continue;
    const f4 nx = splat(T.n.x), ny = splat(T.n.y), nz = splat(T.n.z), off = splat(dot(T.n, T.a) + look);
    for (int i = 0; i < np; i += 4) {
      const int hit = movemask(lt(nx * load4(px + i) + ny * load4(py + i) + nz * load4(pz + i) - load4(pr + i), off));
      if (hit) for (int j = i; j < i + 4 && j < np; ++j) if (hit >> (j - i) & 1) {
        if (j >= ns && j < n4) continue;
        const bool sphere = j >= n4; const v3 p{px[j], py[j], pz[j]}; const float d = dot(T.n, p - T.a) - pr[j];
        const int n0 = sphere ? bare[j - n4] : F.skin[j].node[0], cn = node[n0].cluster; const BodyState& mb = cn < 0 ? node[n0].b : S.cl[cn].b;
        const v3 v = mb.v + cross(mb.w, p - (mb.p + mb.v * h)) - vb; const float vn = dot(T.n, v), d0 = d - vn * h, d1 = d + vn * h, low = minf(d0, d1);
        v3 q = p - T.a;
        if (low >= 0 && d0 < fling && live(j) && (skTri2[j] < 0 || d0 < skGap2[j]) && inside(T, q - T.n * d, 0.002f)) { skTri2[j] = (int16_t)t; skGap2[j] = d0; }
        uint32_t in = 0; if (low < 0) {
          if (!cameIn(T.n, d0, pr[j], sphere ? node[n0].touch : skinWay[j], in) || (!in && beyond(soup, T, p, pr[j]))) continue;
          q = d0 > 0 ? q + v * (d / -vn) : q - T.n * d;                        // crossing point or projection
        } else { if ((sphere && cn < 0) || vn > -wakeV || d > -vn * ahead) continue; q += v * (d / -vn); }
        if (!inside(T, q, 0.002f)) continue;
        if (low >= 0) {                                                        // about to be hit
          if (T.body >= 0 && w.bodies[T.body].invMass > 1 / 150.0f) continue;
          if (sphere) { rouse(n0); continue; }
          const Hold q = holdOf(j); for (int k = 0; k < q.n; ++k) rouse(q.node[k]);
        } else if (skWay[j] |= in; skTri[j] < 0 || -low < skBest[j]) {
          if (sphere && skTri[j] >= 0 && corner(T, soup.t[skTri[j]])) { skTri2[j] = skTri[j]; skGap2[j] = minf(skGap[j], -1e-6f); }
          skBest[j] = -low; skTri[j] = (int16_t)t; skGap[j] = d;
        } else if (sphere && d < skGap2[j] && corner(T, soup.t[skTri[j]])) { skTri2[j] = (int16_t)t; skGap2[j] = minf(d, -1e-6f); }
      }
    }
  }
  for (int k = 0; k < farPt.n; ++k) { const int i = slotOf(farPt[k]); sp[0][i] = farAt[k].x; sp[1][i] = farAt[k].y; sp[2][i] = farAt[k].z; farOut[i] = 1; }
  const auto further = [&](int i) { return skTri2[i] >= 0 && (skTri[i] < 0 || other(triAt(skTri[i]), triAt(skTri2[i]), skGap2[i])); };
  for (int i = 0; i < ns; ++i) {
    if (skinOff[i] || farOut[i]) continue;                                     // on a part that has come off, see touchStrays(), or looked up on its own
    skinWay[i] = skWay[i] | (skTri2[i] >= 0 ? facing(triAt(skTri2[i]).n) : 0); skinIn[i] = (uint8_t)((skinIn[i] & 2) | (skTri[i] >= 0 || skTri2[i] >= 0)); if (skTri[i] < 0) pressed[i] = 0;
    if (skTri[i] >= 0 && !skinHit(w, i, {px[i], py[i], pz[i]}, skTri[i], skGap[i])) break;
    if (further(i) && !skinHit(w, i, {px[i], py[i], pz[i]}, skTri2[i], skGap2[i], true)) break;
  }
  for (int k = 0; k < nBare; ++k) {                                            // structure that has come through the skin
    const int i = n4 + k; NodeState& N = node[bare[k]]; if (farOut[i]) continue;
    N.touch = skWay[i] | (skTri2[i] >= 0 ? facing(triAt(skTri2[i]).n) : 0); sortMemory(N, skTri[i] < 0 ? nullptr : &triAt(skTri[i]), further(i) ? &triAt(skTri2[i]) : nullptr);
    if (skTri[i] >= 0 && !nodeHit(w, bare[k], {px[i], py[i], pz[i]}, pr[i], skTri[i], skGap[i])) break;
    if (further(i) && !nodeHit(w, bare[k], {px[i], py[i], pz[i]}, pr[i], skTri2[i], skGap2[i], true)) break;
  }
  for (int16_t k : farPt) if (!touchAlone(w, k < 0 ? k : bare[k])) break;
  for (int16_t id : farPt) farOut[slotOf(id)] = 0;
}

// Notes which moving body of the world a contact is with.
void Vehicle::onBody(Contact& c, const World& w, const Tri& T) const {
  if (T.body < 0) return; const Body& B = w.bodies[T.body]; c.body = (int16_t)T.body; c.arm = c.at - tof(B.pos - s->origin); c.light = B.invMass > 0;
}
void Vehicle::pushBody(int id, v3 f, v3 t) {
  for (int i = 0; i < nPush; ++i) if (push[i].body == id) { push[i].f += f; push[i].t += t; return; }
  if (nPush < kMaxPush) push[nPush++] = {id, f, t};
}

bool Vehicle::skinHit(const World& w, int i, v3 p, int tri, float gap, bool second) {
  const SkinPoint& q = m->frame.skin[i]; const Tri& T = triAt(tri); const float kc = 7e5f * wk.strong; Contact* o = newContact(kSkinWorld, i, T.n, p); if (!o) return false;
  o->v0 = holdSkin(i, p, o->a, o->asleep) - surfaceVelocity(w, *s, T, p); o->tri = (int16_t)tri; onBody(*o, w, T);
  const float vn = dot(o->v0, T.n); rest(*o, second ? gap : gap - vn * wk.h, &pressed[i]); o->second = second;
  o->k = kc; o->Fy = q.Fy * paneLeft(i); o->firm = 0.25f * kFirm * wk.strong; o->room = q.depth - len(dent[i]);     // the panel gives way until it rests on the frame behind it
  o->damp = kc * (o->asleep ? (vn < 0 ? 0.004f : 0.014f) : 0.0003f); o->mu = rubbing(w, T); return true;
}
// What a node has pressed into the two surfaces it may touch belongs to these surfaces, whichever of them is found first.
void Vehicle::sortMemory(NodeState& N, const Tri* hit, const Tri* next) const {
  if (N.pressed2 > 0) {
    const auto its = [&](const Tri* T) { return T && dot(T->n, N.side) > 0.7f; };
    if (!its(next)) { if (its(hit)) { const float p = N.pressed; N.pressed = N.pressed2; N.pressed2 = p; } else N.pressed2 = 0; }
  }
  if (!hit) N.pressed = 0;
  if (next) N.side = next->n; else N.pressed2 = 0;
}
bool Vehicle::nodeHit(const World& w, int n, v3 p, float radius, int tri, float gap, bool second) {
  const Tri& T = triAt(tri); NodeState& N = node[n]; const v3 at = p - T.n * radius; Contact* o = newContact(kNodeWorld, n, T.n, at); if (!o) return false;
  const Body3 b = bodyOf(n); const v3 r = at - b.p; o->a.add(b.blk, r, 1); o->v0 = b.v + cross(b.w, r) - surfaceVelocity(w, *s, T, at); o->tri = (int16_t)tri; onBody(*o, w, T); rest(*o, second && gap > 0 ? gap : gap - dot(o->v0, T.n) * wk.h, second ? &N.pressed2 : &N.pressed);
  o->k = kNodeSpring * wk.strong; o->Fy = nodeYield(n) * wk.strong; o->firm = kFirm * wk.strong; o->room = crushRoom(n); o->hard = kSolid * wk.strong; o->from = o->Fy / o->k; o->asleep = N.cluster == 0; o->damp = o->k * (o->asleep ? 0.002f : 0.0006f); o->mu = rubbing(w, T);
  if (const float mass = lump[b.blk].mass; mass > 0) o->damp = maxf(o->damp, 0.6f * std::sqrt(o->k * mass));      // bounces back at about a third of its speed
  return true;
}

// Parts that have come off and move as rigid pieces, wherever they are.
void Vehicle::touchStrays(const World& w) {
  for (int16_t id : strayPt) {
    const int c = node[id < 0 ? m->frame.skin[-1 - id].node[0] : id].cluster; if (c < 1) continue;
    const float r = id < 0 ? 0.0f : maxf(m->frame.nodes[id].r - node[id].crush, 0.0f); int hit, next; float gap, gap2; const TriSoup& soup = stray[c - 1].soup;
    if (soup.full) { if (!touchAlone(w, id)) break; continue; }
    uint32_t way; const v3 p = nearest(w, id, soup, r, hit, gap, next, gap2, way); if (!touchAt(w, id, p, r, TriSoup::kMax + kStrayMax * (c - 1), hit, gap, next, gap2, way)) break;
  }
}
// The triangle that one point (id < 0: point -1 - id of the skin, else a node, a sphere of radius r) runs into in this step, and
// the closest of those it could be thrown at.
v3 Vehicle::nearest(const World& w, int id, const TriSoup& soup, float r, int& hit, float& gap, int& next, float& gap2, uint32_t& way) const {
  const int i = -1 - id, n0 = id < 0 ? m->frame.skin[i].node[0] : id; const float h = wk.h; const v3 p = id < 0 ? v3{sp[0][i], sp[1][i], sp[2][i]} : nodeAt(n0);
  const Body3 b = bodyOf(n0); const v3 v = b.v + cross(b.w, p - b.p); const uint32_t was = id < 0 ? skinWay[i] : node[n0].touch; way = 0; float best = 1e9f; hit = next = -1; gap = 0; gap2 = wk.fling;
  for (int t = 0; t < soup.n; ++t) {
    const Tri& T = soup.t[t]; const float d = dot(T.n, p - T.a) - r; if (d > 0.6f || d < -0.8f) continue;
    const float vn = dot(T.n, v - surfaceVelocity(w, *s, T, p)), d0 = d - vn * h, low = minf(d0, d + vn * h);
    if (low >= 0 && d0 < gap2 && inside(T, p - T.a - T.n * d, 0.002f)) { gap2 = d0; next = t; }
    uint32_t in = 0; if (low >= 0 || !cameIn(T.n, d0, r, was, in) || (!in && beyond(soup, T, p, r))) continue;
    if (!inside(T, d0 > 0 ? p - T.a + v * (d / -vn) : p - T.a - T.n * d, 0.002f)) continue;
    way |= in;
    if (-low > best) { if (id >= 0 && d < gap2 && corner(T, soup.t[hit])) { next = t; gap2 = minf(d, -1e-6f); } continue; }
    if (id >= 0 && hit >= 0 && corner(T, soup.t[hit])) { next = hit; gap2 = minf(gap, -1e-6f); }
    best = -low; hit = t; gap = d;
  }
  if (next >= 0) way |= facing(soup.t[next].n);
  if (hit >= 0 && next >= 0 && !other(soup.t[hit], soup.t[next], gap2)) next = -1;
  return p;
}
bool Vehicle::touchAt(const World& w, int id, v3 p, float r, int first, int hit, float gap, int next, float gap2, uint32_t way) {
  const int i = -1 - id;
  if (id < 0) { skinWay[i] = way; skinIn[i] = (uint8_t)((skinIn[i] & 2) | (hit >= 0 || next >= 0)); if (hit < 0) pressed[i] = 0; } else { node[id].touch = way; sortMemory(node[id], hit < 0 ? nullptr : &triAt(first + hit), next < 0 ? nullptr : &triAt(first + next)); }
  if (hit >= 0 && (id < 0 ? !skinHit(w, i, p, first + hit, gap) : !nodeHit(w, id, p, r, first + hit, gap))) return false;
  return next < 0 || (id < 0 ? skinHit(w, i, p, first + next, gap2, true) : nodeHit(w, id, p, r, first + next, gap2, true));
}
// One point that asks for the ground next to it, and keeps the one or two triangles it touches: pieces far from the car, and
// everything where the ground is too fine for a common list. False when there is no room for more contacts.
bool Vehicle::touchAlone(const World& w, int id) {
  const Structure& F = m->frame; const int n0 = id < 0 ? F.skin[-1 - id].node[0] : id; const v3 p = id < 0 ? v3{sp[0][-1 - id], sp[1][-1 - id], sp[2][-1 - id]} : nodeAt(id);
  const Body3 b0 = bodyOf(n0); const v3 v = b0.v + cross(b0.w, p - b0.p); const float r = id < 0 ? 0.0f : maxf(F.nodes[id].r - node[id].crush, 0.0f), go = len(v) * wk.dt;
  const bool rigid = node[n0].cluster == 0; const float e = r + 0.15f + (rigid ? kWakeSteps : 1) * go + ((id < 0 ? skinIn[-1 - id] & 1 : node[id].touch) ? 0.3f : 0.0f);
  TriSoup soup; soup.t = tris + nTris; soup.cap = kFarMax; soup.keep = true; soup.reset(p); const d3 at = s->origin + p; w.gather(s->origin, at, {e, e, e}, soup); if (w.bodies.n) w.gatherBodies(s->origin, at, {e, e, e}, soup);
  int hit, next; uint32_t way; float gap, gap2; nearest(w, id, soup, r, hit, gap, next, gap2, way);
  if (rigid && hit < 0) for (int t = 0; t < soup.n; ++t) {                     // about to be hit, as in touchWorld()
    const Tri& T = soup.t[t]; const float d = dot(T.n, p - T.a) - r, vn = dot(T.n, v - surfaceVelocity(w, *s, T, p)); if (d < 0 || vn > -kWakeSpeed || d > -vn * kWakeSteps * wk.dt || (T.body >= 0 && w.bodies[T.body].invMass > 1 / 150.0f) || !inside(T, p - T.a + v * (d / -vn), 0.002f)) continue;
    if (id >= 0) rouse(id); else { const Hold q = holdOf(-1 - id); for (int k = 0; k < q.n; ++k) rouse(q.node[k]); }
  }
  Tri a, b; int n = 0; if (hit >= 0) a = soup.t[hit]; if (next >= 0) b = soup.t[next]; const int first = nTris;
  if (hit >= 0) { tris[nTris++] = a; hit = n++; } if (next >= 0) { tris[nTris++] = b; next = n++; }
  return touchAt(w, id, p, r, first, hit, gap, next, gap2, way);
}

// The feet of a trailer that stands on its own. The ground under each is found by a ray, because they stand still.
void Vehicle::touchLegs(const World& w) {
  const LegDef& L = m->legs; if (!L.n || s->legs < 1 || s->towedBy) return;
  for (int i = 0; i < L.n; ++i) {
    const Joint j = jointAt(L.at[i], false); const v3 up = axesAt(L.at[i]).c2; RayHit hit; if (!w.raycast(s->origin + (j.p + up * 0.6f), up * -0.8f, hit)) continue;
    const float gap = (0.8f * hit.t - 0.6f) * dot(up, hit.n); if (gap > 0.01f + 0.5f * wk.fling) continue;
    Contact* o = newContact(kLegWorld, i, hit.n, j.p); if (!o) return;
    o->a.add(j.blk, j.r, 1); o->v0 = j.v; o->x0 = gap - dot(j.v, hit.n) * wk.h; o->k = L.k; o->damp = L.k * 0.004f; o->mu = 0.6f * grip(w, hit.surface);
  }
}

// Wheels against walls, and wheels lying on their side: a cylinder with a soft tread around a hard rim. The tread model
// covers the ground within 75 degrees of straight down. There only a rim that is about to be flattened is met here.
constexpr float kRimBend = 0.03f;                // [m]
void Vehicle::touchWheels(const World& w) {
  const Model& M = *m;
  for (int i = 0; i < M.wheels.n; ++i) {
    const WheelDef& W = M.wheels[i]; const TireDef& td = M.tires[W.tire]; const Pose& C = wk.P[W.carrier]; const v3 a = wk.axis[i], rh = C.R * W.r, hub = C.p + rh;
    const v3 below = carrierLoose(W.carrier) ? wk.below : -wk.up, down = norm(below - a * dot(below, a), {0, 0, -1}); const float hw = td.width * 0.5f;
    const TriSoup& soup = soupOf(i); const int first = partOf(i) < 0 ? 0 : TriSoup::kMax + kStrayMax * partOf(i); Sunk was[2][4]; int kept[2] = {0, 0};
    std::memcpy(was, tire[i].sunk, sizeof was); for (auto& layer : tire[i].sunk) for (Sunk& q : layer) q = {0, 0, {0, 0, 0}};
    // What a point had pressed in belongs to the surface that faces the same way, else to the next one it meets. Never to two.
    auto memory = [&](int layer, int k, v3 n) -> float* {
      if (kept[layer] == 4) return nullptr;
      Sunk &to = tire[i].sunk[layer][kept[layer]++], *from = nullptr; float best = -2; to = {0, k, n};
      for (Sunk& q : was[layer]) if (q.depth > 0 && q.point == k) { const float same = dot(q.n, n); if (same > best) { best = same; from = &q; } }
      if (from) { to.depth = from->depth; from->depth = 0; } return &to.depth;
    };
    for (int t = 0; t < soup.n; ++t) {
      const Tri& T = soup.t[t]; const float d = dot(T.n, hub - T.a); if (d > td.R0 + 0.3f + wk.fling || d < -0.1f) continue;
      const bool under = dot(T.n, down) < -0.26f; if (under && (d > td.rimR + 0.05f + wk.fling || (T.body < 0 && w.surfaces[T.surface].kphi > 0))) continue;      // soft ground is left to the tread as well
      const float na = dot(T.n, a); v3 u = T.n - a * na, pt[3]; const float lu = len(u); const bool tread = lu > 0.35f; int np = 2;
      if (under) { u = u * ((kRimBend - td.rimR) / maxf(lu, 1e-3f)); pt[0] = u + a * hw; pt[1] = u - a * hw; }
      else if (tread) { u = u * (-td.R0 / lu); pt[0] = u + a * hw; pt[1] = u - a * hw; }
      else { const v3 f = cross(down, a), face = a * (-signf(na) * hw); pt[0] = face + down * td.R0; pt[1] = face - down * (0.5f * td.R0) + f * (0.866f * td.R0); pt[2] = face - down * (0.5f * td.R0) - f * (0.866f * td.R0); np = 3; }
      const float soft = under ? 0.0f : tread ? 0.8f * (td.R0 - td.rimR) : 0.02f;
      for (int k = 0; k < np; ++k) {
        const v3 r = rh + pt[k], p = C.p + r, v = C.v + cross(C.w, r) - surfaceVelocity(w, *s, T, p); const float x = dot(T.n, p - T.a), x0 = x - dot(v, T.n) * wk.h;
        if (minf(x0, 2 * x - x0) > wk.fling || !inside(T, p - T.n * x - T.a, 0)) continue;
        for (int layer = under; layer < 2; ++layer) {
          if (layer && minf(x0, 2 * x - x0) + soft > wk.fling) break;                 // the rim is not reached
          Contact* o = newContact(kWheelWorld, i, T.n, p); if (!o) return;
          o->a.add(W.carrier, r, 1); o->v0 = v; o->tri = (int16_t)(first + t); onBody(*o, w, T); rest(*o, x0 + (layer ? soft : 0.0f), memory(layer, k, T.n));
          o->k = layer ? 1.2e6f * wk.strong : 1.6e5f; if (layer) { o->hard = kSolid * wk.strong; o->from = 0.03f; } o->damp = o->k * 0.002f; o->mu = tread ? 0.7f * grip(w, T.surface) : rubbing(w, T);
        }
      }
    }
  }
}

// ---- car against car ---------------------------------------------------------------------------------

bool carsNear(const Vehicle& a, const Vehicle& b) {
  const v3 shift = tof(b.s->origin - a.s->origin); const float pad = 0.05f + 3 * a.wk.dt * len(b.s->chassis().v - a.s->chassis().v);
  const v3 lo = b.s->boxLo + shift, hi = b.s->boxHi + shift;
  return a.s->boxLo.x - pad < hi.x && a.s->boxHi.x + pad > lo.x && a.s->boxLo.y - pad < hi.y && a.s->boxHi.y + pad > lo.y && a.s->boxLo.z - pad < hi.z && a.s->boxHi.z + pad > lo.z;
}

// The bodies that carry triangle t at p (seen from this car's origin), and their velocity there. With more than fit, the
// ones with the smallest shares are left out and the rest carry it all.
v3 Vehicle::holdTriangle(const SkinTri& t, const float w[3], v3 p, ContactSide& side) const {
  int blk[9], nb = 0; float share[9]; Body3 body[9]; const int16_t id[3] = {t.a, t.b, t.c};
  for (int j = 0; j < 3; ++j) { const Hold q = holdOf(id[j]); for (int k = 0; k < q.n; ++k) {
    const float x = q.w[k] * w[j]; const int b = nodeBlk[q.node[k]]; int i = 0; while (i < nb && blk[i] != b) ++i;
    if (i == nb) { blk[nb] = b; share[nb] = 0; body[nb++] = bodyOf(q.node[k]); }
    share[i] += x;
  } }
  float all = 0; while (nb > ContactSide::kMax) { int least = 0; for (int i = 1; i < nb; ++i) if (share[i] < share[least]) least = i; --nb; blk[least] = blk[nb]; share[least] = share[nb]; body[least] = body[nb]; }
  for (int i = 0; i < nb; ++i) all += share[i];
  v3 v{0, 0, 0}; for (int i = 0; i < nb; ++i) { const float x = share[i] / all; side.add(blk[i], p - body[i].p, x); v += (body[i].v + cross(body[i].w, p - body[i].p)) * x; }
  return v;
}

namespace {
// The part of space where two cars could meet, seen from a's origin.
struct Overlap {
  v3 shift, lo, hi, rel;                       // from b's origin to a's; bounds; velocity of a relative to b
  Overlap(const Vehicle& a, const Vehicle& b) {
    shift = tof(b.s->origin - a.s->origin); rel = a.s->chassis().v - b.s->chassis().v; const float pad = 0.05f + 3 * a.wk.dt * len(rel);
    lo = vmax(a.s->boxLo, b.s->boxLo + shift) - v3{pad, pad, pad}; hi = vmin(a.s->boxHi, b.s->boxHi + shift) + v3{pad, pad, pad};
  }
  bool holds(v3 p) const { return p.x > lo.x && p.x < hi.x && p.y > lo.y && p.y < hi.y && p.z > lo.z && p.z < hi.z; }
  bool meets(v3 l, v3 h) const { return l.x < hi.x && h.x > lo.x && l.y < hi.y && h.y > lo.y && l.z < hi.z && h.z > lo.z; }
};
// Points sorted into the cells of a small grid, so that a triangle only looks at those near it.
struct PointGrid {
  static constexpr int kCap = 512, kSide = 16; static constexpr float kCell = 0.2f;
  alignas(16) float x[kCap + 4], y[kCap + 4], z[kCap + 4]; int16_t of[kCap + 4], start[kSide * kSide * kSide + 1]; uint16_t rows[kSide], cells[kSide * kSide]; int nx = 0, ny = 0, nz = 0, n = 0; v3 lo; float per[3];
  // p: positions; pick: which of them. The grid spans lo..hi; its cells grow if that is large. rows and cells have a bit for every
  // (x, y) and (x, y, z) with points in it, so that empty space costs next to nothing.
  void build(const v3* p, const int16_t* pick, int count, v3 low, v3 high) {
    n = count; lo = low; int* dim[3] = {&nx, &ny, &nz}; const float size[3] = {high.x - low.x, high.y - low.y, high.z - low.z};
    for (int a = 0; a < 3; ++a) { *dim[a] = clampi((int)(size[a] / kCell) + 1, 1, kSide); per[a] = (float)*dim[a] / maxf(size[a], 1e-3f); }
    int16_t cell[kCap]; std::memset(start, 0, sizeof(int16_t) * (size_t)(nx * ny * nz + 1)); std::memset(rows, 0, sizeof rows); std::memset(cells, 0, sizeof(uint16_t) * (size_t)(nx * ny));
    for (int i = 0; i < n; ++i) { const v3 q = p[pick[i]]; const int cx = at(q.x, 0), cy = at(q.y, 1), cz = at(q.z, 2); cell[i] = (int16_t)((cx * ny + cy) * nz + cz); ++start[cell[i] + 1]; rows[cx] |= (uint16_t)(1 << cy); cells[cx * ny + cy] |= (uint16_t)(1 << cz); }
    for (int c = 0; c < nx * ny * nz; ++c) start[c + 1] = (int16_t)(start[c + 1] + start[c]);
    int16_t next[kSide * kSide * kSide]; std::memcpy(next, start, sizeof(int16_t) * (size_t)(nx * ny * nz));
    for (int i = 0; i < n; ++i) { const int k = next[cell[i]]++; const v3 q = p[pick[i]]; x[k] = q.x; y[k] = q.y; z[k] = q.z; of[k] = pick[i]; }
    for (int k = n; k < n + 4; ++k) x[k] = y[k] = z[k] = 1e18f;
  }
  int at(float v, int axis) const { const int dim = axis == 0 ? nx : axis == 1 ? ny : nz; return clampi((int)((v - (axis == 0 ? lo.x : axis == 1 ? lo.y : lo.z)) * per[axis]), 0, dim - 1); }
  // Calls hit(point) for the points in the cells of the box l..h that lie in a prism: bottom < d < top, u > -su, v > -sv, u + v < 1 + sw,
  // where d, u and v are nrm, gu and gv times the distance from `from` (height and barycentric coordinates).
  struct Prism { v3 from, nrm, gu, gv; float bottom, top, su, sv, sw; };
  template <class F> void visit(v3 l, v3 h, const Prism& P, F hit) const {
    if (!n) return;
    const int x0 = at(l.x, 0), x1 = at(h.x, 0), y0 = at(l.y, 1), z0 = at(l.z, 2); const uint32_t ys = (2u << at(h.y, 1)) - (1u << y0), zs = (2u << at(h.z, 2)) - (1u << z0);
    bool some = false; for (int i = x0; i <= x1 && !some; ++i) for (uint32_t m = rows[i] & ys; m; m &= m - 1) if (cells[i * ny + lowBit(m)] & zs) { some = true; break; }
    if (!some) return;
    const f4 X = splat(P.nrm.x), Y = splat(P.nrm.y), Z = splat(P.nrm.z), ux = splat(P.gu.x), uy = splat(P.gu.y), uz = splat(P.gu.z), vx = splat(P.gv.x), vy = splat(P.gv.y), vz = splat(P.gv.z);
    const f4 ox = splat(P.from.x), oy = splat(P.from.y), oz = splat(P.from.z), b4 = splat(P.bottom), t4 = splat(P.top), u0 = splat(-P.su), v0 = splat(-P.sv), w1 = splat(1 + P.sw);
    for (int i = x0; i <= x1; ++i) for (uint32_t ym = rows[i] & ys; ym; ym &= ym - 1) {
      const int c = i * ny + lowBit(ym); const uint32_t in = cells[c] & zs; if (!in) continue;
      const int first = c * nz + lowBit(in), end = start[c * nz + at(h.z, 2) + 1];
      for (int k = start[first]; k < end; k += 4) {
        const f4 px = load4(x + k) - ox, py = load4(y + k) - oy, pz = load4(z + k) - oz, d = X * px + Y * py + Z * pz, bu = ux * px + uy * py + uz * pz, bv = vx * px + vy * py + vz * pz;
        int m = movemask(and4(and4(and4(lt(d, t4), lt(b4, d)), and4(lt(u0, bu), lt(v0, bv))), lt(bu + bv, w1)));
        for (; m; m &= m - 1) { const int q = k + lowBit((uint32_t)m); if (q < end) hit(of[q]); }
      }
    }
  }
};
}  // namespace

// Skin points of a against skin triangles of b. A point meets a triangle when it crosses it within this step. A point that was
// already pressed in may be up to 0.3 m behind the surface and then belongs to the nearest triangle.
void touchSkins(Vehicle& a, Vehicle& b, Vehicle& store, const Pin* pin) {
  if (!a.skinPlaced) a.placeSkin(); if (!b.skinPlaced) b.placeSkin();
  const Structure &FA = a.m->frame, &FB = b.m->frame; const float h = a.wk.h; const Overlap o(a, b); constexpr int kCap = PointGrid::kCap; constexpr float kDeep = 0.3f;
  v3 at[kCap], va[kCap]; float best[kCap], gap[kCap], u1[kCap], u2[kCap]; int16_t who[kCap], tri[kCap], fresh[kCap], held[kCap]; int count = 0, nf = 0, nh = 0; float top = 0;
  const v3 base = b.s->chassis().v; v3 lo{1e30f, 1e30f, 1e30f}, hi = -lo;
  for (int i = 0; i < FA.skin.n && count < kCap; ++i) {
    const v3 p{a.sp[0][i], a.sp[1][i], a.sp[2][i]}; if (!o.holds(p) || (pin && pin->holds(p)) || len2(a.dent[i]) > sq(maxf(FA.skin[i].depth - 0.002f, 0.0f))) continue;    // nothing left to dent
    const Vehicle::Body3 q = a.bodyOf(FA.skin[i].node[0]); va[count] = q.v + cross(q.w, p - q.p); top = maxf(top, len2(va[count] - base));
    at[count] = p; who[count] = (int16_t)i; tri[count] = -1; (a.skinIn[i] & 2 ? held[nh++] : fresh[nf++]) = (int16_t)count; ++count; lo = vmin(lo, p); hi = vmax(hi, p);
  }
  if (!count) return;
  top = std::sqrt(top); PointGrid grid[2]; grid[0].build(at, fresh, nf, lo, hi); grid[1].build(at, held, nh, lo, hi);
  auto corner = [&](int i) { return v3{b.sp[0][i], b.sp[1][i], b.sp[2][i]} + o.shift; };
  const v3 far = v3{1, 1, 1} * (h * top + kDeep); lo -= far; hi += far;
  for (int t = 0; t < FB.tris.n; ++t) {
    const SkinTri& T = FB.tris[t]; const v3 A = corner(T.a), B = corner(T.b), C = corner(T.c), l = vmin(A, vmin(B, C)), u = vmax(A, vmax(B, C));
    if (l.x > hi.x || u.x < lo.x || l.y > hi.y || u.y < lo.y || l.z > hi.z || u.z < lo.z || !o.meets(l, u)) continue;
    Tri q; q.a = A; q.e1 = B - A; q.e2 = C - A; const v3 cr = cross(q.e1, q.e2); const float area = len(cr); if (area < 1e-6f) continue;
    q.n = cr * (1 / area); const Vehicle::Body3 qb = b.bodyOf(FB.skin[T.a].node[0]); const v3 vb = qb.v + cross(qb.w, (A + B + C) * (1 / 3.0f) - o.shift - qb.p);
    const float aa = dot(q.e1, q.e1), ab = dot(q.e1, q.e2), bb = dot(q.e2, q.e2), den = aa * bb - ab * ab; const v3 gu = (q.e1 * bb - q.e2 * ab) * (1 / den), gv = (q.e2 * aa - q.e1 * ab) * (1 / den);
    int whole = -1;                                                            // is the triangle still in one piece? looked up when it is first needed
    auto meet = [&](int j) {
      const v3 p = at[j], v = va[j] - vb; const float d = dot(q.n, p - A), vn = dot(q.n, v), d0 = d - vn * h, low = minf(d0, d + vn * h);
      if (low >= 0 || (d0 < -0.02f && !(a.skinIn[who[j]] & 2)) || (tri[j] >= 0 && -low >= best[j])) return;
      const v3 f = d0 > 0 ? p - A + v * (d / -vn) : p - A - q.n * d; if (!inside(q, f, 0.01f)) return;
      if (whole < 0) { const auto apart = [&](v3 e, int i, int k) { return len2(e) > sq(len(FB.skin[i].x - FB.skin[k].x) + kSkinTears); }; whole = !apart(B - A, T.a, T.b) && !apart(C - A, T.a, T.c) && !apart(C - B, T.b, T.c); }
      if (!whole) return;
      const float fx = dot(f, q.e1), fy = dot(f, q.e2);
      best[j] = -low; gap[j] = d; tri[j] = (int16_t)t; u1[j] = (bb * fx - ab * fy) / den; u2[j] = (aa * fy - ab * fx) / den;
    };
    // Within half a step a point covers at most `reach`; 0.05 m covers the slack of inside().
    const float reach = h * (top + len(vb - base)) + 0.02f, r = reach + 0.05f; const v3 e{r, r, r};
    PointGrid::Prism P{A, q.n, gu, gv, -reach, reach, 0.011f + reach * len(gu), 0.011f + reach * len(gv), 0.011f + reach * len(gu + gv)}; grid[0].visit(l - e, u + e, P, meet);
    if (nh) { const v3 back = q.n * -kDeep, z{0, 0, 0}; P.bottom = -kDeep; grid[1].visit(l - e + vmin(back, z), u + e + vmax(back, z), P, meet); }
  }
  for (int j = 0; j < count; ++j) if (tri[j] >= 0) {
    if (store.bumps.n >= store.bumps.cap) return;
    const int id = who[j]; const SkinPoint& q = FA.skin[id]; const SkinTri& T = FB.tris[tri[j]]; const v3 A = corner(T.a), p = at[j];
    CarContact& k = store.bumps.d[store.bumps.n++]; k = CarContact{}; k.a = &a; k.b = &b; Contact& c = k.c;
    c.kind = kSkinCar; c.id = (int16_t)id; c.tri = tri[j]; c.n = norm(cross(corner(T.b) - A, corner(T.c) - A)); c.at = p;
    const float w[3] = {clampf(1 - u1[j] - u2[j], 0, 1), clampf(u1[j], 0, 1), clampf(u2[j], 0, 1)};
    c.v0 = a.holdSkin(id, p, c.a, c.asleep) - b.holdTriangle(T, w, p - o.shift, k.other); c.k = 2e5f * minf(a.wk.strong, b.wk.strong);
    c.Fy = q.Fy * a.paneLeft(id); c.room = 1e3f; c.damp = 0; c.mu = 0.4f;                       // room without limit: the point is given up when its dent is used up
    if (!(a.skinIn[id] & 2)) a.pressedCar[id] = 0;
    a.rest(c, gap[j] - dot(c.v0, c.n) * h, &a.pressedCar[id]); a.skinIn[id] |= 4; a.s->skinMarks = 1;      // becomes "touching" at the end of the step
  }
}

// ---- after the solve -------------------------------------------------------------------------------

// What a contact leaves behind on this car after a step: dents, woken structure, the reaction on a moving body of the host.
// fn: mean normal force; impulse: total on side a; vn: normal velocity at the end.
void Vehicle::applyContact(const Contact& c, float fn, float give, v3 impulse, float vn, const World* w) {
  VehicleState& S = *s; S.tel.contactForce += fn; ++S.tel.contacts; S.tel.contactPoint = c.at;
  if (give > 1e-6f) {
    if (c.kind == kSkinWorld || c.kind == kSkinCar) {
      const NodeState& N = node[m->frame.skin[c.id].node[0]]; const quat q = N.cluster < 0 ? N.b.q : S.cl[N.cluster].b.q * N.b.q;
      dent[c.id] += unrotate(q, c.n) * give; skinDirty = true; ++S.shape; const int p = m->frame.skin[c.id].panel; if (isPane(p) && len2(dent[c.id]) > sq(0.006f)) S.glass |= 1u << p;
      const int l = m->frame.skin[c.id].lamp; if (l >= 0 && len2(dent[c.id]) > sq(0.02f)) S.glass |= 1u << l;       // a lens does not give way with the sheet around it
    } else if (c.kind == kNodeWorld) node[c.id].crush += give;
    else if (c.kind == kBarWorld) for (const Bar& q : bars) if (&q.depth == c.pressed) { const BeamDef& B = m->frame.beams[c.id]; const float r0 = crushRoom(B.a) * (1 - q.u), r1 = crushRoom(B.b) * q.u, s = give / maxf(r0 + r1, give); node[B.a].crush += s * r0; node[B.b].crush += s * r1; }
  }
  if (w) for (int i = 0; i < c.a.n; ++i) lump[c.a.blk[i]].load += fn * wk.dt * absf(c.a.w[i]);
  // Structure behind a surface that is struck wakes up, and so does structure that is slowly pressed on by more than the car weighs.
  if (c.asleep && ((fn > 9000 * wk.strong && vn < -0.3f) || fn > m->mass * kGravity)) { if (c.kind == kSkinWorld) wakeSkin(c.id); else if (c.kind == kNodeWorld) rouse(c.id); else if (c.kind == kBarWorld) { rouse(m->frame.beams[c.id].a); rouse(m->frame.beams[c.id].b); } }
  if (c.kind == kWheelWorld && c.k > 1e6f * 0.12f && fn > 4e4f * wk.strong) cutTire(c.id);
  if (w && c.body >= 0) pushBody(c.body, -impulse, cross(c.arm, -impulse));
}

// A lump of torn metal lies on its corners and edges, which its few contact points do not have: the ground pushes back off its
// centre, by about half its radius of gyration, against whatever way it rolls or spins. A larger part rolls on panels that
// buckle in and out under it, which costs as much as the ground pushing back 10 mm ahead of where it rests.
void Vehicle::scrape() {
  constexpr float kPanelRoll = 0.01f;
  auto rub = [&](BodyState& b, const m3& I, Lump& q) {
    const float w2 = len2(b.w); const v3 L = rotate(b.q, I * unrotate(b.q, b.w)); const float J = w2 > 1e-8f ? dot(L, b.w) / w2 : 0;      // about the axis it turns
    if (J > 0) { const float arm = q.mass > 0 ? 0.5f * std::sqrt(J / q.mass) : kPanelRoll, cut = minf(arm * q.load / (J * std::sqrt(w2)), 1.0f); s->led.contactFriction += 0.5 * (double)(J * w2) * (1 - sq(1 - cut)); b.w *= 1 - cut; }
    q.load = 0;
  };
  for (int i = 0; i < m->carriers.n; ++i) { if (carrierLoose(i) && lump[i].load > 0) { const v3 I = m->carriers[i].inertia; rub(carrier[i], mdiag(I.x, I.y, I.z), lump[i]); } lump[i].load = 0; }
  for (int c = 0; c < kMaxClusters; ++c) if (s->cl[c].alive && lump[clBlk[c]].load > 0) rub(s->cl[c].b, s->cl[c].I, lump[clBlk[c]]);
  for (int k = 0; k < nAwake; ++k) if (Lump& q = lump[nodeBlk[awake[k]]]; q.load > 0) { const float J = m->frame.nodes[awake[k]].J; rub(node[awake[k]].b, mdiag(J, J, J), q); }
}

// Angular momentum of a wheel carrier with the wheels that turn on it, about its centre of mass.
v3 Vehicle::momentum(int c) const {
  const BodyState& b = carrier[c]; const v3 I = m->carriers[c].inertia, o = unrotate(b.q, b.w); v3 L{I.x * o.x, I.y * o.y, I.z * o.z};
  for (int i = 0; i < m->wheels.n; ++i) if (m->wheels[i].carrier == c) L += s->steered[i] * (m->wheels[i].J * s->pt.w[i]); return rotate(b.q, L);
}

// A corner or an axle that has come off can tumble so fast that it turns through many degrees in one step, while its contacts
// keep the place and direction they had when the step began. The error can add energy, which nothing in the ground could give.
// So a loose part never leaves the ground with more energy than it came down with: if it would, what the ground did to it in
// this step is scaled down until that holds.
void Vehicle::calmLoose(const World& w) {
  constexpr double kNoBudget = -1e30;
  VehicleState& S = *s; const Model& M = *m; const float dt = wk.dt; uint32_t down = 0, moved = wk.shoved;
  for (int i = 0; i < M.wheels.n; ++i) if (tw[i].contact) { down |= 1u << M.wheels[i].carrier; for (const RibContact& c : tw[i].rib) if (c.on && c.body >= 0) moved |= 1u << M.wheels[i].carrier; }
  for (const Contact& c : con) if (c.kind == kWheelWorld) { down |= 1u << M.wheels[c.id].carrier; if (triAt(c.tri).body >= 0) moved |= 1u << M.wheels[c.id].carrier; }
  for (int c = 0; c < M.carriers.n; ++c) {
    if (!carrierLoose(c)) { S.budget[c] = kNoBudget; continue; }
    BodyState& b = carrier[c]; const CarrierDef& D = M.carriers[c]; const v3 I = D.inertia, iI{1 / I.x, 1 / I.y, 1 / I.z}, o = unrotate(b.q, b.w); v3 spin{0, 0, 0};
    double rest = -(double)D.mass * (w.gravity.x * (S.origin.x + b.p.x) + w.gravity.y * (S.origin.y + b.p.y) + w.gravity.z * (S.origin.z + b.p.z));      // energy that is not up for change: height and the spin of the wheels
    for (int i = 0; i < M.wheels.n; ++i) if (M.wheels[i].carrier == c) { spin += S.steered[i] * (M.wheels[i].J * S.pt.w[i]); rest += 0.5 * M.wheels[i].J * sq(S.pt.w[i]); }
    const double E = rest + 0.5 * D.mass * (double)len2(b.v) + 0.5 * (double)(I.x * o.x * o.x + I.y * o.y * o.y + I.z * o.z * o.z);
    if (S.budget[c] == kNoBudget || !(down >> c & 1) || (moved >> c & 1)) { S.budget[c] = E; continue; }
    const double over = E - S.budget[c]; if (over <= 1e-3 * (E - rest) + 0.1) { if (over < 0) S.budget[c] += over * minf(dt * 20, 1.0f); continue; }
    const auto mul = [](v3 p, v3 q) { return v3{p.x * q.x, p.y * q.y, p.z * q.z}; };
    const v3 v0 = wk.P[c].v + w.gravity * dt, j = b.v - v0, L0 = wk.L0[c], dL = momentum(c) - L0, p = unrotate(b.q, L0) - spin, d = unrotate(b.q, dL);
    const double A = 0.5 * D.mass * (double)len2(j) + 0.5 * (double)dot(d, mul(iI, d)), B = D.mass * (double)dot(v0, j) + (double)dot(p, mul(iI, d)), C = 0.5 * D.mass * (double)len2(v0) + 0.5 * (double)dot(p, mul(iI, p)) + rest - S.budget[c];
    const double disc = B * B - 4 * A * C; const float part = A > 0 ? clampf((float)((-B + (disc > 0 ? std::sqrt(disc) : 0.0)) / (2 * A)), 0, 1) : 0.0f;
    b.v = v0 + j * part; b.w = rotate(b.q, mul(iI, p + d * part)); S.led.tireSlip += A * (1 - (double)part * part) + B * (1 - part);
  }
}

// Books the energy that the contacts of an implicit step moved.
void Vehicle::finishContacts(const World& w) {
  VehicleState& S = *s; const float dt = wk.dt;
  for (const Contact& c : con) {
    const v3 v = c.v0 + c.a.velocity(sys.x.d); const float vn = dot(v, c.n), e = c.Fy * c.give; if (c.pressed) *c.pressed = maxf(-(c.x0 + vn * dt) - c.give, c.second ? *c.pressed : 0.0f);
    S.led.contactDamping -= (double)(c.fn - c.el) * vn * dt; S.led.contactSpring -= (double)c.el * vn * dt + e; S.led.contactFriction -= (double)dot(c.F - c.n * c.fn, v) * dt; S.led.plastic += e; S.crashEnergy += e;
    if (c.body >= 0) { const Body& B = w.bodies[c.body]; S.led.host -= (double)dot(c.F, B.vel + cross(B.ang, c.arm)) * dt; }
    if (c.fn > 0) applyContact(c, c.fn, c.give, c.F * dt, vn, &w);
  }
}

// Skin points that touched something in this step count as touching from now on (bit 0: world, bit 1: another car).
void Vehicle::shiftSkinMarks() {
  s->beside = con.n > 0; if (!s->skinMarks) return;
  uint8_t any = 0; for (int i = 0; i < m->frame.skin.n; ++i) any |= skinIn[i] = (uint8_t)((skinIn[i] & 1) | (skinIn[i] >> 1 & 2)); s->skinMarks = any != 0;
}

}  // namespace sh
