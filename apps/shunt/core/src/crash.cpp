// Vehicle structure at run time: which nodes are awake, waking and settling, the frame
// elements' share of the step, and the skin of contact points.
#include "vehicle.h"

namespace sh {

namespace {
v3 worldOf(const ClusterState& c, v3 X) { return c.b.p + rotate(c.b.q, X - c.ref); }
void addInertia(m3& I, float m, v3 r, float J) {
  float d = len2(r);
  I.c0 += v3{m * (d - r.x * r.x) + J, -m * r.x * r.y, -m * r.x * r.z};
  I.c1 += v3{-m * r.y * r.x, m * (d - r.y * r.y) + J, -m * r.y * r.z};
  I.c2 += v3{-m * r.z * r.x, -m * r.z * r.y, m * (d - r.z * r.z) + J};
}
}  // namespace

// ---- clusters --------------------------------------------------------------------------------

void Vehicle::refreshCluster(int c) {
  ClusterState& C = s->cl[c]; const Structure& F = m->frame;
  float M = 0; v3 com{0, 0, 0};
  for (int i = 0; i < F.nodes.n; ++i) if (node[i].cluster == c) { M += F.nodes[i].m; com += node[i].b.p * F.nodes[i].m; }
  if (M <= 0) { C.alive = 0; return; }
  com *= 1 / M; m3 I{{0, 0, 0}, {0, 0, 0}, {0, 0, 0}};
  for (int i = 0; i < F.nodes.n; ++i) if (node[i].cluster == c) addInertia(I, F.nodes[i].m, node[i].b.p - com, F.nodes[i].J);
  v3 shift = rotate(C.b.q, com - C.ref);
  C.b.p += shift; C.b.v += cross(C.b.w, shift); C.ref = com; C.mass = M; C.I = I; C.alive = 1;
}

BodyState Vehicle::nodeWorld(int i) const {
  const NodeState& n = node[i]; if (n.cluster < 0) return n.b;
  const ClusterState& c = s->cl[n.cluster]; BodyState o; o.p = worldOf(c, n.b.p); o.q = c.b.q * n.b.q; o.w = c.b.w; o.v = c.b.v + cross(c.b.w, o.p - c.b.p); return o;
}

void Vehicle::wakeWanted() {
  const Structure& F = m->frame; bool any = false; uint32_t touched = 0;
  for (int i = 0; i < F.nodes.n; ++i) if (node[i].want) {
    node[i].want = 0;
    if (node[i].cluster < 0 || i == F.anchor) continue;
    BodyState b = nodeWorld(i); touched |= 1u << node[i].cluster; node[i].cluster = -1; node[i].touch = 0; node[i].b = b; node[i].u = b.v; node[i].o = b.w; node[i].calm = 0; node[i].still = 0; any = true;
  }
  if (!any) return;
  for (int c = 0; c < kMaxClusters; ++c) if (touched >> c & 1) refreshCluster(c);
  topoDirty = true; ++s->shape;
}

// Joins a set of nodes and whole clusters into cluster `id`. Linear and angular momentum are kept exactly, and so is
// the stress locked into bent members. The energy of the motion that a rigid body cannot have is booked as `projection`.
void Vehicle::joinCluster(int id, const uint8_t* member) {
  const Structure& F = m->frame; const int n = F.nodes.n; ClusterState& C = s->cl[id];
  float M = 0; v3 com{0, 0, 0}, P{0, 0, 0}; double ke = 0; int first = -1;
  for (int i = 0; i < n; ++i) if (member[i]) {
    BodyState b = nodeWorld(i); float mi = F.nodes[i].m; M += mi; com += b.p * mi; P += b.v * mi; if (first < 0) first = i;
    ke += 0.5 * mi * (double)len2(b.v) + 0.5 * F.nodes[i].J * (double)len2(b.w);
  }
  com *= 1 / M; m3 I{{0, 0, 0}, {0, 0, 0}, {0, 0, 0}}; v3 L{0, 0, 0};
  for (int i = 0; i < n; ++i) if (member[i]) {
    BodyState b = nodeWorld(i); v3 r = b.p - com; float mi = F.nodes[i].m; L += cross(r, b.v) * mi + b.w * F.nodes[i].J; addInertia(I, mi, r, F.nodes[i].J);
  }
  v3 w = inverse(I) * L, V = P * (1 / M);
  double left = ke - 0.5 * M * (double)len2(V) - 0.5 * (double)dot(w, L);
  // Axes: an existing cluster keeps its own, a new one takes those of its first node.
  quat q; v3 origin; bool keep = C.alive != 0;
  if (keep) { q = C.b.q; origin = C.b.p - rotate(q, C.ref); }
  else { BodyState b = nodeWorld(first); q = b.q; origin = b.p - rotate(q, F.nodes[first].x); }
  for (int i = 0; i < F.beams.n; ++i) if (!beam[i].broken && (member[F.beams[i].a] || member[F.beams[i].b])) beamRest(i);   // the stress that stays locked in
  uint32_t gone = 0;
  for (int i = 0; i < n; ++i) if (member[i]) {                             // poses first, membership after
    BodyState b = nodeWorld(i); node[i].tmp.p = unrotate(q, b.p - origin); node[i].tmp.q = qnorm(conj(q) * b.q); if (node[i].cluster >= 0 && node[i].cluster != id) gone |= 1u << node[i].cluster;
  }
  for (int i = 0; i < n; ++i) if (member[i]) { node[i].b.p = node[i].tmp.p; node[i].b.q = node[i].tmp.q; node[i].b.v = node[i].b.w = {0, 0, 0}; node[i].cluster = id; }
  C.alive = 1; C.b.q = q; C.b.p = com; C.b.v = V; C.b.w = w; C.ref = unrotate(q, com - origin); C.mass = M;
  m3 R = tomat(q); C.I = transpose(R) * I * R;
  for (int c = 1; c < kMaxClusters; ++c) if (gone >> c & 1) s->cl[c].alive = 0;
  s->led.projection += left; topoDirty = true; skinDirty = true; ++s->shape;
}

// Stress and elastic energy of an element as it is right now.
double Vehicle::beamNow(int i, float st[6]) const {
  const BeamDef& D = m->frame.beams[i]; const BeamState& S = beam[i];
  BodyState A = nodeWorld(D.a), B = nodeWorld(D.b); quat qa = A.q * S.qa, qb = B.q * S.qb; float d[6], L; BeamB J; v3 e;
  beamDeform(B.p - A.p, {rotate(qa, {0, 1, 0}), rotate(qa, {0, 0, 1})}, {rotate(qb, {0, 1, 0}), rotate(qb, {0, 0, 1})}, S.L0, d, J, e, L);
  beamStress(D.k, d, st); return beamEnergy(d, st);
}
double Vehicle::beamStored(int i) const { float st[6]; return beam[i].broken ? 0 : beamNow(i, st); }
void Vehicle::beamRest(int i) { beamNow(i, beam[i].rest); }

// Puts structure that has come to rest back into a cluster. Quiet regions go to sleep even while a loose panel next to
// them is still flapping: starting from the cluster, nodes are taken in as long as they have been moving with it for 50 ms.
void Vehicle::settle(float dt) {
  const Structure& F = m->frame; const int n = F.nodes.n;
  if (nAwake == 0) return;
  for (int k = 0; k < nAwake; ++k) node[awake[k]].calm += dt;
  if (s->tick & 7) return;
  uint8_t mark[BlockSys::kMaxN] = {}, part[BlockSys::kMaxN], member[BlockSys::kMaxN]; int stack[BlockSys::kMaxN];
  auto spread = [&](uint8_t* set, int sp, auto allowed) {                      // everything reachable over intact elements
    while (sp) { int i = stack[--sp]; for (int a = F.adjStart[i]; a < F.adjStart[i + 1]; ++a) { int b = F.adjBeam[a]; if (beam[b].broken) continue; int j = F.beams[b].a == i ? F.beams[b].b : F.beams[b].a; if (!set[j] && allowed(j)) { set[j] = 1; stack[sp++] = j; } } }
  };
  for (int i0 = 0; i0 < n; ++i0) if (node[i0].cluster < 0 && !mark[i0]) {
    std::memset(part, 0, (size_t)n); part[i0] = 1; stack[0] = i0; spread(part, 1, [](int) { return true; });
    int home = -1; for (int i = 0; i < n; ++i) if (part[i]) { mark[i] = 1; int c = node[i].cluster; if (c >= 0 && (home < 0 || c < home)) home = c; }
    // Rigid motion of the whole part, and which nodes follow it.
    float M = 0; v3 com{0, 0, 0}, P{0, 0, 0}; for (int i = 0; i < n; ++i) if (part[i]) { BodyState b = nodeWorld(i); float mi = F.nodes[i].m; M += mi; com += b.p * mi; P += b.v * mi; }
    com *= 1 / M; v3 V = P * (1 / M); m3 I{{0, 0, 0}, {0, 0, 0}, {0, 0, 0}}; v3 L{0, 0, 0};
    for (int i = 0; i < n; ++i) if (part[i]) { BodyState b = nodeWorld(i); v3 r = b.p - com; float mi = F.nodes[i].m; L += cross(r, b.v - V) * mi + b.w * F.nodes[i].J; addInertia(I, mi, r, F.nodes[i].J); }
    v3 w = inverse(I) * L; float e[BlockSys::kMaxN]; bool all = true;
    for (int i = 0; i < n; ++i) if (part[i]) {
      BodyState b = nodeWorld(i); float mi = F.nodes[i].m; e[i] = 0.5f * mi * len2(b.v - V - cross(w, b.p - com)) + 0.5f * F.nodes[i].J * len2(b.w - w); if (node[i].cluster >= 0) continue;
      const float lim = node[i].calm > 0.4f ? 0.6f : 0.25f;                    // [m/s]
      if (e[i] > 0.5f * mi * sq(lim)) node[i].still = 0; else if (node[i].still < 200) ++node[i].still;
      if (node[i].still < 3 || node[i].calm < 0.05f) all = false;
    }
    if (home < 0) {
      if (!all) continue;
      for (int c = 1; c < kMaxClusters; ++c) if (!s->cl[c].alive) { home = c; break; }
      if (home < 0) continue;
    }
    if (all) std::memcpy(member, part, (size_t)n);
    else { std::memset(member, 0, (size_t)n); int sp = 0; for (int i = 0; i < n; ++i) if (node[i].cluster == home) { member[i] = 1; stack[sp++] = i; } spread(member, sp, [&](int j) { return node[j].cluster < 0 && node[j].still >= 3 && node[j].calm >= 0.05f; }); }
    double left = 0; bool any = false; for (int i = 0; i < n; ++i) if (member[i] && node[i].cluster != home) { any = true; left += e[i]; }
    if (any && left < 0.05 * M + 5e-4 * s->crashEnergy) joinCluster(home, member);
  }
}

// ---- equation system layout ---------------------------------------------------------------------

int Vehicle::layout(uint64_t (*adj)[BlockSys::kWords]) {
  const Model& M = *m; const Structure& F = M.frame; const int nc = M.carriers.n;
  int nb = nc; nAwake = 0;
  for (int k = 0; k < F.nodes.n; ++k) { int i = byRank[k]; if (node[i].cluster < 0) { nodeBlk[i] = (int16_t)nb++; awake[nAwake++] = (int16_t)i; } }
  for (int c = kMaxClusters - 1; c >= 0; --c) clBlk[c] = s->cl[c].alive ? nb++ : -1;
  for (int i = 0; i < F.nodes.n; ++i) if (node[i].cluster >= 0) nodeBlk[i] = (int16_t)clBlk[node[i].cluster];
  nLive = 0;
  for (int i = 0; i < F.beams.n; ++i) if (!beam[i].broken && nodeBlk[F.beams[i].a] != nodeBlk[F.beams[i].b]) live[nLive++] = (int16_t)i;
  { bool in[BlockSys::kMaxN] = {}; nTouched = 0; for (int k = 0; k < nLive; ++k) for (int i : {(int)F.beams[live[k]].a, (int)F.beams[live[k]].b}) if (!in[i]) { in[i] = true; touched[nTouched++] = (int16_t)i; } }
  std::memset((void*)adj, 0, sizeof(uint64_t) * BlockSys::kWords * (size_t)nb);
  auto couple = [&](int a, int b) { if (a != b) { adj[a][b >> 6] |= 1ull << (b & 63); adj[b][a >> 6] |= 1ull << (a & 63); } };
  auto blk = [&](const Attach& a) { return a.body >= 0 ? a.body : a.node >= 0 ? (int)nodeBlk[a.node] : clBlk[0]; };
  for (auto& e : M.links) couple(blk(e.a), blk(e.b));
  for (auto& e : M.sliders) couple(blk(e.a), e.body < 0 ? clBlk[0] : e.body);
  for (auto& e : M.bushes) couple(blk(e.a), blk(e.b));
  for (auto& e : M.struts) couple(blk(e.a), blk(e.b));
  for (auto& e : M.arbs) { int b[4] = {blk(e.aL), blk(e.aR), blk(e.bL), blk(e.bR)}; for (int i = 0; i < 4; ++i) for (int j = 0; j < i; ++j) couple(b[i], b[j]); }
  for (auto& a : M.links) if (a.rack >= 0) for (auto& b : M.links) if (b.rack == a.rack) { couple(blk(a.b), blk(b.b)); couple(blk(a.a), blk(b.b)); couple(blk(a.a), blk(b.a)); }
  for (int k = 0; k < nLive; ++k) { const BeamDef& b = F.beams[live[k]]; couple(nodeBlk[b.a], nodeBlk[b.b]); }
  return nb;
}

void Vehicle::rebuild() {
  const Structure& F = m->frame; uint64_t adj[BlockSys::kMaxN][BlockSys::kWords]; int nb = layout(adj);
  auto pairBlk = [&](int i) { return i < 0 ? -1 - i : (int)nodeBlk[i]; };
  bool any = false;
  for (int i = 0; i < F.pairs.n; ++i) if (pairOn[i]) { int a = pairBlk(F.pairs[i].a), b = pairBlk(F.pairs[i].b); if (a != b) { any = true; adj[a][b >> 6] |= 1ull << (b & 63); adj[b][a >> 6] |= 1ull << (a & 63); } }
  if (!sys.analyse(nb, adj) && any) {                                      // no room for the extra coupling: let these parts pass
    for (int i = 0; i < F.pairs.n; ++i) pairOn[i] = 0;
    nb = layout(adj); sys.analyse(nb, adj);
  }
  // Skin points carried by one cluster only are moved in bulk.
  nSkinLive = 0;
  for (int i = 0; i < F.skin.n; ++i) { const SkinPoint& p = F.skin[i]; bool core = true; for (int k = 0; k < 3; ++k) if (p.w[k] > 0 && node[p.node[k]].cluster != 0) core = false; if (!core) skinLive[nSkinLive++] = (int16_t)i; }
  topoDirty = false; skinDirty = true;
}

// ---- skin ------------------------------------------------------------------------------------------

v3 Vehicle::skinModel(int i) const {           // point of cluster 0 in its own axes, dents included
  const SkinPoint& p = m->frame.skin[i]; v3 o{0, 0, 0};
  for (int k = 0; k < 3; ++k) if (p.w[k] > 0) { const NodeState& n = node[p.node[k]]; o += (n.b.p + rotate(n.b.q, p.x + dent[i] - m->frame.nodes[p.node[k]].x)) * p.w[k]; }
  return o;
}
void Vehicle::refreshSkin() {
  const Structure& F = m->frame;
  for (int i = 0; i < F.skin.n; ++i) { v3 x = skinModel(i); sk[0][i] = x.x; sk[1][i] = x.y; sk[2][i] = x.z; }
  skinDirty = false;
}

// ---- frame elements -----------------------------------------------------------------------------------

namespace {
// K (6x6, node level) seen from a body whose reference point is at -r from the node:
// velocity of the node = v + w x r.
SH_INLINE void addNodeBlock(Block6& B, const float (&k)[6][6], v3 ra, v3 rb, bool armA, bool armB, float h) {
  float t[6][6];
  for (int i = 0; i < 6; ++i) for (int j = 0; j < 6; ++j) t[i][j] = k[i][j];
  if (armB) for (int i = 0; i < 6; ++i) {      // columns: angular += linear x r
    t[i][3] += -k[i][1] * rb.z + k[i][2] * rb.y; t[i][4] += k[i][0] * rb.z - k[i][2] * rb.x; t[i][5] += -k[i][0] * rb.y + k[i][1] * rb.x;
  }
  if (armA) for (int j = 0; j < 6; ++j) {      // rows: torque += r x force
    float x = t[0][j], y = t[1][j], z = t[2][j]; t[3][j] += ra.y * z - ra.z * y; t[4][j] += ra.z * x - ra.x * z; t[5][j] += ra.x * y - ra.y * x;
  }
  for (int c = 0; c < 6; ++c) for (int r = 0; r < 6; ++r) B.a[c * 8 + r] += t[r][c] * h;
}
}  // namespace

// Where the nodes of live elements are when the step starts.
void Vehicle::nodesBegin() {
  for (int k = 0; k < nTouched; ++k) {
    const int n = touched[k]; const NodeState& N = node[n]; NodeMid& o = mid[n]; o.blk = nodeBlk[n]; o.arm = N.cluster >= 0;
    if (o.arm) { const ClusterState& C = s->cl[N.cluster]; o.r0 = rotate(C.b.q, N.b.p - C.ref); o.x0 = C.b.p + o.r0; o.q0 = C.b.q * N.b.q; }
    else { o.r0 = o.r = {0, 0, 0}; o.x0 = N.b.p; o.q0 = N.b.q; }
  }
}

// Motion of those nodes over the step when the blocks move at v + y.
void Vehicle::nodesMove(const Vec6* y_) {
  const float dt = stepDt;
  for (int k = 0; k < nTouched; ++k) {
    const int n = touched[k]; const NodeState& N = node[n]; NodeMid& o = mid[n]; const Vec6& y = y_[o.blk];
    if (o.arm) {
      const ClusterState& C = s->cl[N.cluster]; o.w = C.b.w + y.ang(); quat q1 = integrate(C.b.q, o.w * dt); v3 r1 = rotate(q1, N.b.p - C.ref), v = C.b.v + y.lin();
      o.r = (o.r0 + r1) * 0.5f; o.v = v + cross(o.w, o.r); o.x1 = C.b.p + v * dt + r1; q1 = q1 * N.b.q;
      o.q = qnorm({o.q0.x + q1.x, o.q0.y + q1.y, o.q0.z + q1.z, o.q0.w + q1.w});
    } else {
      o.v = N.b.v + y.lin(); o.w = N.b.w + y.ang(); o.x1 = o.x0 + o.v * dt;
      v3 t = o.w * (0.5f * dt); o.q = qnorm(quat{t.x, t.y, t.z, 1 + std::sqrt(1 + len2(t))} * o.q0);      // half of the rotation that integrate() makes
    }
  }
}

// Deformation, stress and plastic flow of every live element with the blocks moving at v + y.
//
// This is the energy-momentum method (Simo & Tarnow, ZAMP 43, 1992): directions and lever arms are those of the middle
// of the step, and the stretch is the mean of the stretches at both ends of it. Rigid rotation then causes no stress
// however far a part turns in one step, and both angular momentum and the energy of an elastic structure are kept.
// The material damping is beta times the rate of deformation, which is zero in a rigid rotation as well.
void Vehicle::beamEvaluate(const Vec6* y, float hd) {
  const Structure& F = m->frame; const float beta = hd - 0.5f * stepDt; nodesMove(y);
  for (int q = 0; q < nLive; ++q) {
    const int id = live[q]; const BeamDef& D = F.beams[id]; const BeamState& S = beam[id]; BeamEval& ev = evals[q]; const NodeMid &a = mid[D.a], &b = mid[D.b];
    ev.ra = a.r; ev.rb = b.r; ev.armA = a.arm; ev.armB = b.arm; ev.ba = a.blk; ev.bb = b.blk;
    quat fa = a.q * S.qa, fb = b.q * S.qb; BeamFrame A{rotate(fa, {0, 1, 0}), rotate(fa, {0, 0, 1})}, B{rotate(fb, {0, 1, 0}), rotate(fb, {0, 0, 1})};
    v3 c1 = b.x1 - a.x1, c = (ev.c0 + c1) * 0.5f; float l1 = signf(dot(c1, ev.c0)) * len(c1), side = dot(c, ev.c0) < 0 ? -1.0f : 1.0f;
    beamDeform(c, A, B, S.L0, ev.d, ev.J, ev.e, ev.L, side);
    const float mean = 0.5f * (ev.len0 + l1); ev.d[0] = mean - S.L0; ev.J.p[0] = ev.e * clampf(ev.L / (absf(mean) > 1e-5f ? mean : side * 1e-5f), 0.7f, 1.0f);
    float d[6]; v3 dv = b.v - a.v; for (int i = 0; i < 6; ++i) { ev.rate[i] = dot(ev.J.p[i], dv) + dot(ev.J.ta[i], a.w) + dot(ev.J.tb[i], b.w); d[i] = ev.d[i] + beta * ev.rate[i]; }
    beamStress(D.k, d, ev.s);
    ev.z = norm(A.z + B.z - ev.e * dot(ev.e, A.z + B.z), perp(ev.e)); ev.y = cross(ev.z, ev.e);
    ev.flows = beamReturn(D.k, ev.lim, stepDt / hd, d, ev.s, ev.dp, ev.K, ev.work);
  }
}

// How far the stress moves when the ends of element q move at dy (at the evaluated configuration).
SH_INLINE static void beamRate(const BeamEval& ev, const Vec6* y, float rate[6]) {
  v3 wa = y[ev.ba].ang(), wb = y[ev.bb].ang(), va = y[ev.ba].lin(), vb = y[ev.bb].lin(); if (ev.armA) va += cross(wa, ev.ra); if (ev.armB) vb += cross(wb, ev.rb);
  v3 dv = vb - va; for (int i = 0; i < 6; ++i) rate[i] = dot(ev.J.p[i], dv) + dot(ev.J.ta[i], wa) + dot(ev.J.tb[i], wb);
}
SH_INLINE static void beamTangent(const BeamDef& D, const BeamEval& ev, const float* r, float* o) {
  if (!ev.flows) { beamStress(D.k, r, o); return; }
  for (int i = 0; i < 6; ++i) { o[i] = 0; for (int j = 0; j < 6; ++j) o[i] += ev.K[i][j] * r[j]; }
}

// Adds forces and stiffness, linearised about the velocities y0 that the evaluation used.
void Vehicle::beamAssemble(const Vec6* y0, float hd) {
  const Structure& F = m->frame;
  for (int q = 0; q < nLive; ++q) {
    const BeamDef& D = F.beams[live[q]]; const BeamEval& ev = evals[q]; const BeamB& J = ev.J; const v3 e = ev.e, y = ev.y, z = ev.z;
    // Stress for y = 0 on the tangent through the evaluated state.
    float rate[6], ds[6], st[6]; beamRate(ev, y0, rate); beamTangent(D, ev, rate, ds); for (int i = 0; i < 6; ++i) st[i] = ev.s[i] - ds[i] * hd;
    v3 f{0, 0, 0}, ta{0, 0, 0}, tb{0, 0, 0}; for (int i = 0; i < 6; ++i) { f += J.p[i] * st[i]; ta += J.ta[i] * st[i]; tb += J.tb[i] * st[i]; }
    float* xa = sys.x[ev.ba].v; float* xb = sys.x[ev.bb].v; v3 ma = cross(ev.ra, f) - ta, mb = -tb - cross(ev.rb, f);
    xa[0] += f.x; xa[1] += f.y; xa[2] += f.z; xa[3] += ma.x; xa[4] += ma.y; xa[5] += ma.z;
    xb[0] -= f.x; xb[1] -= f.y; xb[2] -= f.z; xb[3] += mb.x; xb[4] += mb.y; xb[5] += mb.z;
    // Stiffness blocks at the nodes.
    float aa[6][6], bb[6][6], ab[6][6]; const float iL = 1 / ev.L;
    if (!ev.flows) {
      const BeamStiffness& k = D.k;
      auto fill = [&](float (&o)[6][6], int r0, int c0, float ee, float yy, float zz, float yz, float zy) {   // ee e e' + yy y y' + zz z z' + yz y z' + zy z y'
        for (int r = 0; r < 3; ++r) { float re = e[r] * ee, ry = y[r] * yy + z[r] * zy, rz = z[r] * zz + y[r] * yz; for (int c = 0; c < 3; ++c) o[r0 + r][c0 + c] = re * e[c] + ry * y[c] + rz * z[c]; }
      };
      float kz = (k.ya + k.yb + 2 * k.yc) * iL * iL, ky = (k.za + k.zb + 2 * k.zc) * iL * iL, y1 = (k.ya + k.yc) * iL, z1 = (k.za + k.zc) * iL, y2 = (k.yb + k.yc) * iL, z2 = (k.zb + k.zc) * iL;
      fill(aa, 0, 0, k.a, ky, kz, 0, 0); fill(aa, 0, 3, 0, 0, 0, z1, -y1); fill(aa, 3, 3, k.t, k.ya, k.za, 0, 0);
      fill(bb, 0, 0, k.a, ky, kz, 0, 0); fill(bb, 0, 3, 0, 0, 0, -z2, y2); fill(bb, 3, 3, k.t, k.yb, k.zb, 0, 0);
      fill(ab, 0, 0, -k.a, -ky, -kz, 0, 0); fill(ab, 0, 3, 0, 0, 0, z2, -y2); fill(ab, 3, 0, 0, 0, 0, y1, -z1); fill(ab, 3, 3, -k.t, k.yc, k.zc, 0, 0);
      for (int r = 0; r < 3; ++r) for (int c = 0; c < 3; ++c) { aa[3 + r][c] = aa[c][3 + r]; bb[3 + r][c] = bb[c][3 + r]; }
    } else {
      float u[6][6], w[6][6], cu[6][6] = {}, cw[6][6] = {};
      for (int i = 0; i < 6; ++i) { v3 p = J.p[i]; float U[6] = {-p.x, -p.y, -p.z, J.ta[i].x, J.ta[i].y, J.ta[i].z}, W[6] = {p.x, p.y, p.z, J.tb[i].x, J.tb[i].y, J.tb[i].z}; for (int c = 0; c < 6; ++c) { u[i][c] = U[c]; w[i][c] = W[c]; } }
      for (int i = 0; i < 6; ++i) for (int j = 0; j < 6; ++j) for (int c = 0; c < 6; ++c) { cu[i][c] += ev.K[i][j] * u[j][c]; cw[i][c] += ev.K[i][j] * w[j][c]; }
      for (int r = 0; r < 6; ++r) for (int c = 0; c < 6; ++c) { float x = 0, v = 0, t = 0; for (int i = 0; i < 6; ++i) { x += u[i][r] * cu[i][c]; v += w[i][r] * cw[i][c]; t += u[i][r] * cw[i][c]; } aa[r][c] = x; bb[r][c] = v; ab[r][c] = t; }
    }
    int ba = ev.ba, bk = ev.bb;
    addNodeBlock(sys.A[sys.slot(ba, ba)], aa, ev.ra, ev.ra, ev.armA, ev.armA, hd); addNodeBlock(sys.A[sys.slot(bk, bk)], bb, ev.rb, ev.rb, ev.armB, ev.armB, hd);
    if (ba > bk) addNodeBlock(sys.A[sys.slot(ba, bk)], ab, ev.ra, ev.rb, ev.armA, ev.armB, hd);
    else { float ba_[6][6]; for (int r = 0; r < 6; ++r) for (int c = 0; c < 6; ++c) ba_[r][c] = ab[c][r]; addNodeBlock(sys.A[sys.slot(bk, ba)], ba_, ev.rb, ev.ra, ev.armB, ev.armA, hd); }
  }
}

// Solves the step with the structure awake. Everything else in the system is linear in y, so only the elements are
// evaluated again. With yielding, the step is the minimum of a convex function (kinetic energy change plus elastic
// energy plus dissipation; Ortiz & Stainier, CMAME 171, 1999), so Newton's method with a line search always gets there.
// The first guess is that every node keeps the mean velocity of the last step, not its present velocity:
// the joints between stiff members ring far above the step rate, and extrapolating that ring would show yielding
// that never happens.
void Vehicle::solveStructure(float dt) {
  const Structure& F = m->frame; const float hd = 0.5f * dt + F.beta; const int nb = sys.n, nc = m->carriers.n;   // evaluating slightly ahead adds the material damping
  constexpr int kMaxIt = 10; const size_t vb = sizeof(Vec6) * (size_t)nb, mb = sizeof(Block6) * (size_t)sys.A.n;
  A0.n = sys.A.n; std::memcpy((void*)A0.d, sys.A.d, mb); b0.n = y0.n = dy.n = nb; std::memcpy((void*)b0.d, sys.x.d, vb);
  for (int i = 0; i < nb; ++i) y0[i].zero();
  for (int k = 0; k < nAwake; ++k) { const NodeState& N = node[awake[k]]; y0[nc + k].set(N.u - N.b.v, N.o - N.b.w); }
  nodesBegin();
  for (int q = 0; q < nLive; ++q) { const BeamDef& D = F.beams[live[q]]; evals[q].c0 = mid[D.b].x0 - mid[D.a].x0; evals[q].len0 = len(evals[q].c0); evals[q].lim = beamLimits(F.beams[live[q]], beam[live[q]]); evals[q].booked = 0; if (audit) evals[q].e0 = (float)beamStored(live[q]); }
  beamEvaluate(y0.d, hd); newton = 0;
  for (int it = 0; it < kMaxIt; ++it) {
    if (it) { std::memcpy((void*)sys.A.d, A0.d, mb); std::memcpy((void*)sys.x.d, b0.d, vb); }
    beamAssemble(y0.d, hd); ++newton;
    if (!sys.factor()) { for (int i = 0; i < nb; ++i) sys.x[i].zero(); break; }
    sys.solve();
    for (int i = 0; i < nb; ++i) for (int j = 0; j < 8; j += 4) store4(dy[i].v + j, load4(sys.x[i].v + j) - load4(y0[i].v + j));
    // Stress the linear solution assumed, against the stress there really is at the new velocities.
    double before = 0, after = 0, lin = 0, loose = 0; float worst = 0;
    for (int q = 0; q < nLive; ++q) { float* r = assumed[q].rate; float ds[6]; beamRate(evals[q], dy.d, r); beamTangent(F.beams[live[q]], evals[q], r, ds); for (int i = 0; i < 6; ++i) { before += evals[q].s[i] * r[i]; assumed[q].s[i] = evals[q].s[i] + ds[i] * hd; lin += assumed[q].s[i] * r[i]; } }
    beamEvaluate(sys.x.d, hd);
    for (int q = 0; q < nLive; ++q) {
      const BeamDef& D = F.beams[live[q]]; const float* a = assumed[q].s; const float* b = evals[q].s; float N = 1 / sq(b[0] < 0 ? maxf(evals[q].lim.Nc, -b[0]) : D.Nt), My = 1 / sq(D.My), Mz = 1 / sq(D.Mz);
      worst = maxf(worst, sq(a[0] - b[0]) * N + sq(a[1] - b[1]) / sq(D.T) + (sq(a[2] - b[2]) + sq(a[4] - b[4])) * My + (sq(a[3] - b[3]) + sq(a[5] - b[5])) * Mz);
      float r[6]; beamRate(evals[q], dy.d, r); for (int i = 0; i < 6; ++i) { after += b[i] * r[i]; loose += (a[i] - b[i]) * evals[q].rate[i]; }
    }
    if ((worst < sq(0.01f) && std::fabs(loose) * dt < 5e-5 * m->mass) || it == kMaxIt - 1) break;      // loose: energy that the remaining mismatch adds or takes [J]
    // Slope of the function at the full step. If it points uphill the step was too long: find the bottom on the way.
    double slope1 = after - lin; float al = 1;
    if (slope1 > 0) {
      double curve = 0;                                                        // dy' A0 dy
      for (int j = 0; j < nb; ++j) for (int k = sys.colPtr[j]; k < sys.colPtr[j + 1]; ++k) {
        const Block6& B = A0[k]; f4 lo = zero4(), hi = zero4(); for (int c = 0; c < 6; ++c) { f4 v = splat(dy[j].v[c]); lo = lo + load4(B.a + 8 * c) * v; hi = hi + load4(B.a + 8 * c + 4) * v; }
        const Vec6& r = dy[sys.rowOf[k]]; curve += (k == sys.colPtr[j] ? 1.0 : 2.0) * (hsum(lo * load4(r.v)) + hsum(hi * load4(r.v + 4)));
      }
      double slope0 = before - lin - curve; if (!(slope0 < 0)) slope0 = -1e-9;
      if (slope1 > -0.1 * slope0) {
        float a0 = 0, a1 = 1; double g0 = slope0, g1 = slope1;
        for (int t = 0; t < 8; ++t) {
          float r = (float)(g0 / (g0 - g1)); al = a0 + (a1 - a0) * clampf(r, 0.08f, 0.92f);
          for (int i = 0; i < nb; ++i) for (int j = 0; j < 8; j += 4) store4(sys.x[i].v + j, load4(y0[i].v + j) + load4(dy[i].v + j) * splat(al));
          beamEvaluate(sys.x.d, hd); double g = -lin - (1 - (double)al) * curve; for (int q = 0; q < nLive; ++q) { float r[6]; beamRate(evals[q], dy.d, r); for (int i = 0; i < 6; ++i) g += evals[q].s[i] * r[i]; }
          if (std::fabs(g) < -0.15 * slope0) break;
          if (g > 0) { a1 = al; g1 = g; } else { a0 = al; g0 = g; }
        }
      }
    }
    std::memcpy((void*)y0.d, sys.x.d, vb);
  }
  beamCommit();
}

void Vehicle::yielded(const BeamDef& D, float work) {
  s->led.plastic += work; s->crashEnergy += work; ++s->shape;
  if (work > 0.05f + 1e-6 * s->crashEnergy) node[D.a].calm = node[D.b].calm = 0;
}

// Books the flow found at the solved configuration and wakes structure that is about to be loaded.
void Vehicle::beamCommit() {
  const Structure& F = m->frame; const float beta = F.beta;
  for (int q = 0; q < nLive; ++q) {
    const int id = live[q]; const BeamDef& D = F.beams[id]; BeamState& S = beam[id]; BeamEval& ev = evals[q]; const float* st = ev.s; const BeamLimits& lim = ev.lim;
    if (audit) { const float* rate = ev.rate; float ds[6]; beamTangent(D, ev, rate, ds);
      float in[6]; for (int i = 0; i < 6; ++i) in[i] = st[i] - beta * ds[i];     // stress without the damping, no more than the section can carry
      float u = beamUse(lim, in), c = u > 1 ? 1 / std::sqrt(u) : 1; double w = 0, all = 0; for (int i = 0; i < 6; ++i) { w += (st[i] - in[i] * c) * rate[i] * stepDt; all += st[i] * rate[i] * stepDt; } if (ev.flows && ev.s[0] < -1.01f * lim.Nc) w = 0; s->led.material += w; ev.booked = (float)(w - all); }
    if (ev.flows) { beamFlow(S, ev.d, ev.dp, ev.e, mid[D.a].q, mid[D.b].q); yielded(D, ev.work); ev.booked += ev.work; }
    if (ev.armA || ev.armB) {                                                  // load on its way into sleeping structure wakes it up
      float more[6]; for (int i = 0; i < 6; ++i) more[i] = st[i] - S.rest[i];
      if (beamUse(lim, more) > 0.12f) { if (ev.armA) node[D.a].want = 1; if (ev.armB) node[D.b].want = 1; }
    }
  }
}

// The force of a step belongs to its middle; at its end the elements have moved on by another half step. Letting them flow
// there as well keeps the stored stress inside the yield surface, so no more elastic energy piles up than a real member can hold.
void Vehicle::beamFinish(float dt) {
  const Structure& F = m->frame; const float h = 0.5f * dt;
  for (int q = 0; q < nLive; ++q) {
    const int id = live[q]; const BeamDef& D = F.beams[id]; BeamState& S = beam[id]; BeamEval& ev = evals[q];
    float st[6]; const float moved = len2(mid[D.b].v - mid[D.a].v) * h * h; beamStress(D.k, ev.rate, st); for (int i = 0; i < 6; ++i) st[i] = ev.s[i] + st[i] * h;
    BeamLimits lim = ev.lim; if (ev.flows && ev.dp[0] < 0) lim.room = maxf(lim.room + ev.dp[0], 0.0f);
    if (lim.room <= 0) lim.Nc = lim.solid;
    if (beamUse(lim, st) > 0.5f || moved > sq(0.02f * ev.L)) {
      const BodyState A = nodeWorld(D.a), B = nodeWorld(D.b);
      for (int pass = 0; pass < 3; ++pass) {                                   // again, because a large twist is not exactly additive
        quat fa = A.q * S.qa, fb = B.q * S.qb; BeamFrame Fa{rotate(fa, {0, 1, 0}), rotate(fa, {0, 0, 1})}, Fb{rotate(fb, {0, 1, 0}), rotate(fb, {0, 0, 1})};
        float d[6], dp[6], K[6][6], work, L; BeamB J; v3 e; beamDeform(B.p - A.p, Fa, Fb, S.L0, d, J, e, L); beamStress(D.k, d, st);
        if ((pass && beamUse(lim, st) < 1.02f) || !beamReturn(D.k, lim, 1, d, st, dp, K, work)) break;
        beamFlow(S, d, dp, e, A.q, B.q); if (dp[0] < 0) lim.room = maxf(lim.room + dp[0], 0.0f);
        if (lim.room <= 0) lim.Nc = lim.solid;
        yielded(D, work); ev.booked += work;
      }
    }
    // Tearing: too much stretch, a hinge folded too far, or a joint pulled off.
    v3 f{0, 0, 0}; for (int i = 0; i < 6; ++i) f += ev.J.p[i] * ev.s[i];
    const float full = len(F.nodes[D.b].x - F.nodes[D.a].x);
    const bool tear = S.L0 > full * (1 + D.breakStrain) + 0.01f || maxf(S.turnA, S.turnB) > D.breakTurn || (D.breakForce > 0 && len2(f) > sq(D.breakForce));
    const double left = tear || audit ? beamStored(id) : 0;
    if (tear) { S.broken = 1; s->led.fracture += left; s->crashEnergy += left; topoWanted = true; node[D.a].calm = node[D.b].calm = 0; ++s->shape; }
    if (audit) { ev.miss = (float)left - ev.e0 + ev.booked; s->led.numerical -= ev.miss; }         // work the ends really did, less all that was booked for it
  }
}

void Vehicle::nodesAdvance(float dt) {
  for (int k = 0; k < nAwake; ++k) {
    BodyState& b = node[awake[k]].b; const Vec6& y = sys.x[nodeBlk[awake[k]]]; v3 a = y.lin(), g = y.ang();
    node[awake[k]].u = b.v + a; node[awake[k]].o = b.w + g;
    b.p += (b.v + a) * dt; b.q = integrate(b.q, (b.w + g) * dt); b.v += a * 2.0f; b.w += g * 2.0f;
  }
}

}  // namespace sh
