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

void Vehicle::nodeSettled(int i, v3& x, quat& q) const {
  x = m->frame.nodes[i].x; q = {0, 0, 0, 1}; if (m->flex.n) { x += m->flex.node[i].move(m->flex.rest); q = integrate(q, m->flex.node[i].turn(m->flex.rest)); }
}
BodyState Vehicle::nodeWorld(int i, bool flexed) const {
  const NodeState& n = node[i]; if (n.cluster < 0) return n.b;
  if (flexed && s->flexing && n.cluster == 0) {
    const ClusterState& c = s->cl[0]; const FlexNode& f = m->flex.node[i]; BodyState o; const v3 r = rotate(c.b.q, n.b.p + f.move(s->fq) - c.ref);
    o.p = c.b.p + r; o.q = c.b.q * integrate(n.b.q, f.turn(s->fq)); o.w = c.b.w + rotate(c.b.q, f.turn(s->fv)); o.v = c.b.v + cross(c.b.w, r) + rotate(c.b.q, f.move(s->fv)); return o;
  }
  const ClusterState& c = s->cl[n.cluster]; BodyState o; o.p = worldOf(c, n.b.p); o.q = c.b.q * n.b.q; o.w = c.b.w; o.v = c.b.v + cross(c.b.w, o.p - c.b.p); return o;
}
void Vehicle::nodePlace(int i, v3& p, quat& q) const {
  const NodeState& n = node[i]; if (n.cluster < 0) { p = n.b.p; q = n.b.q; return; }
  const ClusterState& c = s->cl[n.cluster]; if (!s->flexing || n.cluster) { p = worldOf(c, n.b.p); q = c.b.q * n.b.q; return; }
  const FlexNode& f = m->flex.node[i]; p = c.b.p + rotate(c.b.q, n.b.p + f.move(s->fq) - c.ref); q = c.b.q * integrate(n.b.q, f.turn(s->fq));
}

// Takes a node out of its cluster. The cluster has to be refreshed afterwards.
void Vehicle::wakeNode(int i) {
  NodeState& N = node[i]; const BodyState b = nodeWorld(i); N.cluster = -1; N.touch = 0; N.b = b; N.u = b.v; N.o = b.w; N.calm = 0; N.still = 0;
}
void Vehicle::wakeWanted() {
  if (!s->wanting) return; s->wanting = 0;
  const Structure& F = m->frame; bool any = false; uint32_t touched = 0; const bool flexed = s->flexing != 0; double was = 0;
  for (int i = 0; i < F.nodes.n; ++i) if (node[i].want) {
    node[i].want = 0;
    if (node[i].cluster < 0 || i == F.anchor) continue;
    if (!any && flexed) was = flexFold();
    touched |= 1u << node[i].cluster; wakeNode(i); any = true;
  }
  if (!any) return;
  for (int c = 0; c < kMaxClusters; ++c) if (touched >> c & 1) refreshCluster(c);
  if (flexed) flexShare(was);
  topoDirty = true; ++s->shape;
}

// A cluster is one rigid piece only as long as intact members between its own nodes hold it together. When some have torn or the
// nodes between two halves have woken up, each half becomes a cluster of its own. Every piece carries on with the rigid motion
// it had, so this changes neither momentum nor energy.
void Vehicle::splitClusters() {
  const Structure& F = m->frame; const int n = F.nodes.n; uint8_t seen[BlockSys::kMaxN] = {}; int16_t found[BlockSys::kMaxN]; bool any = false; const bool flexed = s->flexing != 0; double was = 0;
  const auto piece = [&](int from) {                                           // everything in the cluster of `from` that hangs together with it
    const int c = node[from].cluster; int size = 1; found[0] = (int16_t)from; seen[from] = 1;
    for (int k = 0; k < size; ++k) for (int i = found[k], a = F.adjStart[i]; a < F.adjStart[i + 1]; ++a) {
      const BeamDef& D = F.beams[F.adjBeam[a]]; const int j = D.a == i ? D.b : D.a; if (beam[F.adjBeam[a]].broken || seen[j] || node[j].cluster != c) continue;
      seen[j] = 1; found[size++] = (int16_t)j;
    }
    return size;
  };
  uint32_t kept = 0, changed = 0; if (n) { piece(F.anchor); kept = 1; }
  for (int i = 0; i < n; ++i) if (!seen[i] && node[i].cluster >= 0) {
    const int c = node[i].cluster, size = piece(i); if (!(kept >> c & 1)) { kept |= 1u << c; continue; }      // the first piece stays what it was
    if (!any && flexed) was = flexFold();
    int id = -1; if (size > 1) for (int k = 1; k < kMaxClusters && id < 0; ++k) if (!s->cl[k].alive) id = k;
    if (id >= 0) { s->cl[id] = s->cl[c]; kept |= 1u << id; changed |= 1u << id; }
    for (int k = 0; k < size; ++k) if (id >= 0) node[found[k]].cluster = id; else wakeNode(found[k]);           // single nodes, and pieces for which there is no cluster left
    changed |= 1u << c; any = true;
  }
  if (!any) return;
  for (int c = 0; c < kMaxClusters; ++c) if (changed >> c & 1) refreshCluster(c);
  if (flexed) flexShare(was);
  ++s->shape;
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
double Vehicle::beamNow(int i, float st[6], bool flexed) const {
  const BeamDef& D = m->frame.beams[i]; const BeamState& S = beam[i];
  BodyState A = nodeWorld(D.a, flexed), B = nodeWorld(D.b, flexed); quat qa = A.q * S.qa, qb = B.q * S.qb; float d[6], L; BeamB J; v3 e;
  beamDeform(B.p - A.p, {rotate(qa, {0, 1, 0}), rotate(qa, {0, 0, 1})}, {rotate(qb, {0, 1, 0}), rotate(qb, {0, 0, 1})}, S.L0, d, J, e, L, 1, stubOf(S));
  beamStress(stiffnessOf(D, S), d, st); return beamEnergy(d, st);
}
double Vehicle::beamStored(int i) const { float st[6]; return beam[i].broken ? 0 : beamNow(i, st, false); }      // what flexing adds is in flexEnergy()
void Vehicle::beamRest(int i) { beamNow(i, beam[i].rest); }

// Puts structure that has come to rest back into a cluster. Quiet regions go to sleep even while a loose panel next to
// them is still flapping: starting from the cluster, nodes are taken in as long as they have been moving with it for 50 ms.
//
// Torn joints and crumpled folds rub, so what still swings after the crash dies away at 5 to 10% of critical damping for the
// 10 to 20 Hz of a loose bonnet or bumper (bolted and riveted structures: Adams & Askenazi, Building Better Products with
// Finite Element Analysis, 1999, give 3 to 7%). Nodes next to which nothing has yielded for 50 ms lose that share of their
// motion relative to the rigid motion of their part; the part as a whole keeps its momentum and angular momentum.
void Vehicle::settle(float dt) {
  const Structure& F = m->frame; const int n = F.nodes.n;
  if (nAwake == 0) return;
  for (int k = 0; k < nAwake; ++k) node[awake[k]].calm += dt;
  const int every = maxi(1, (int)(0.02f / dt + 0.5f)); if (s->tick % every) return;      // 20 ms at any step rate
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
    const m3 iI = inverse(I); v3 w = iI * L; float e[BlockSys::kMaxN]; bool all = true;
    {
      constexpr float kRub = 10; const float keep = fexp(-kRub * every * dt); v3 dP{0, 0, 0}, dL{0, 0, 0}; double lost = 0;      // [1/s]
      for (int i = 0; i < n; ++i) if (part[i] && node[i].cluster < 0 && node[i].calm > 0.05f) {
        BodyState& b = node[i].b; const v3 r = b.p - com, dv = (b.v - V - cross(w, r)) * (keep - 1), dw = (b.w - w) * (keep - 1); const float mi = F.nodes[i].m, Ji = F.nodes[i].J;
        lost += mi * (double)(dot(b.v, dv) + 0.5f * len2(dv)) + Ji * (double)(dot(b.w, dw) + 0.5f * len2(dw)); b.v += dv; b.w += dw; dP += dv * mi; dL += cross(r, dv) * mi + dw * Ji;
      }
      if (lost != 0) {                                                         // hand the momentum they lost to the part as a whole
        const v3 a = dP * (-1 / M), g = iI * -dL; V += a; w += g; uint32_t done = 0;
        for (int i = 0; i < n; ++i) if (part[i]) {
          const int c = node[i].cluster; if (c >= 0 && done >> c & 1) continue;
          BodyState& b = c >= 0 ? s->cl[c].b : node[i].b; const v3 dv = a + cross(g, b.p - com); const float mi = c >= 0 ? s->cl[c].mass : F.nodes[i].m; const m3 R = tomat(b.q), Ic = c >= 0 ? s->cl[c].I : mdiag(F.nodes[i].J, F.nodes[i].J, F.nodes[i].J);
          lost += mi * (double)(dot(b.v, dv) + 0.5f * len2(dv)) + (double)dot(b.w + g * 0.5f, R * (Ic * tmul(R, g))); b.v += dv; b.w += g; if (c >= 0) done |= 1u << c;
        }
        s->led.material -= lost;
      }
    }
    for (int i = 0; i < n; ++i) if (part[i]) {
      BodyState b = nodeWorld(i); float mi = F.nodes[i].m; e[i] = 0.5f * mi * len2(b.v - V - cross(w, b.p - com)) + 0.5f * F.nodes[i].J * len2(b.w - w); if (node[i].cluster >= 0) continue;
      const float lim = node[i].calm > 0.2f ? 0.6f : 0.3f;                    // [m/s]
      if (e[i] > 0.5f * mi * sq(lim)) node[i].still = 0; else if (node[i].still < 200) ++node[i].still;
      if (node[i].still < 3 || node[i].calm < 0.05f) all = false;
    }
    if (home < 0) {
      if (!all || F.adjStart[i0 + 1] == F.adjStart[i0]) continue;
      int size = 0; for (int i = 0; i < n; ++i) size += part[i]; if (size < 2) continue;       // a single node is a rigid body already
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

// Numbers the equation blocks: carriers, awake nodes in elimination order, clusters, and the vibrations of a frame that is all of
// one piece. Returns how many there are.
int Vehicle::layout() {
  const Structure& F = m->frame; int nb = m->carriers.n; nAwake = 0;
  for (int k = 0; k < F.nodes.n; ++k) { int i = byRank[k]; if (node[i].cluster < 0) { nodeBlk[i] = (int16_t)nb++; awake[nAwake++] = (int16_t)i; } }
  for (int c = kMaxClusters - 1; c >= 0; --c) clBlk[c] = s->cl[c].alive ? nb++ : -1;
  for (int i = 0; i < F.nodes.n; ++i) if (node[i].cluster >= 0) nodeBlk[i] = (int16_t)clBlk[node[i].cluster];
  nLive = 0;
  for (int i = 0; i < F.beams.n; ++i) if (!beam[i].broken && nodeBlk[F.beams[i].a] != nodeBlk[F.beams[i].b]) live[nLive++] = (int16_t)i;
  flexBlk = m->flex.n && nAwake == 0 && nLive == 0 && detail == kFull ? nb++ : -1;
  bool in[BlockSys::kMaxN] = {}; nTouched = 0; for (int k = 0; k < nLive; ++k) for (int i : {(int)F.beams[live[k]].a, (int)F.beams[live[k]].b}) if (!in[i]) { in[i] = true; touched[nTouched++] = (int16_t)i; }
  return nb;
}
// Which blocks act on each other directly.
void Vehicle::couplings(int nb, uint64_t (*adj)[BlockSys::kWords]) const {
  const Model& M = *m; const Structure& F = M.frame; std::memset((void*)adj, 0, sizeof(uint64_t) * BlockSys::kWords * (size_t)nb);
  auto pair = [&](int a, int b) { if (a != b) { adj[a][b >> 6] |= 1ull << (b & 63); adj[b][a >> 6] |= 1ull << (a & 63); } };
  auto couple = [&](int a, int b) { pair(a, b); if (flexBlk >= 0) { pair(a, flexBlk); pair(b, flexBlk); } };      // what holds on to the frame also feels it flex
  auto blk = [&](const Attach& a) { return a.body >= 0 ? a.body : a.node >= 0 ? (int)nodeBlk[a.node] : clBlk[0]; };
  for (auto& e : M.links) couple(blk(e.a), blk(e.b));
  if (M.pt.belts) for (int i = 0; i < M.wheels.n; ++i) { couple(M.wheels[i].carrier, clBlk[0]); if (const int k = nextOnBelt(i); k >= 0) couple(M.wheels[i].carrier, M.wheels[k].carrier); }
  for (auto& e : M.sliders) couple(blk(e.a), e.body < 0 ? clBlk[0] : e.body);
  for (auto& e : M.bushes) couple(blk(e.a), blk(e.b));
  for (auto& e : M.struts) couple(blk(e.a), blk(e.b));
  for (auto& e : M.arbs) { int b[4] = {blk(e.aL), blk(e.aR), blk(e.bL), blk(e.bR)}; for (int i = 0; i < 4; ++i) for (int j = 0; j < i; ++j) couple(b[i], b[j]); }
  for (auto& a : M.links) if (a.rack >= 0) for (auto& b : M.links) if (b.rack == a.rack) { couple(blk(a.b), blk(b.b)); couple(blk(a.a), blk(b.b)); couple(blk(a.a), blk(b.a)); }
  for (int k = 0; k < nLive; ++k) { const BeamDef& b = F.beams[live[k]]; couple(nodeBlk[b.a], nodeBlk[b.b]); }
}

// Area a node's share of the structure shows on average as it tumbles: sheet of about 10 kg/m^2 half its area, anything else a ball.
static float broadside(const NodeDef& d) { return d.kind == kNodePanel || d.kind == kNodeBumper || d.kind == kNodeGlass ? 0.05f * d.m : maxf(kPi * sq(d.r), 0.012f * fexp(0.6667f * flog(maxf(d.m, 0.1f)))); }

void Vehicle::rebuild() {
  const Structure& F = m->frame; const int nb = layout();
  if (nLive && F.substep > 0) sys.n = nb;                                      // the impact solver needs no equations
  else { uint64_t adj[BlockSys::kMaxN][BlockSys::kWords]; couplings(nb, adj); sys.analyse(nb, adj); }
  pairOpen.n = 0; if (nAwake) for (int i = 0; i < F.pairs.n; ++i) { const NodePair& q = F.pairs[i]; const int one = q.a < 0 ? -1 - q.a : nodeBlk[q.a]; if (one != nodeBlk[q.b] || (q.c >= 0 && one != nodeBlk[q.c])) pairOpen.d[pairOpen.n++] = (int16_t)i; }
  // Skin points carried by one cluster only are moved in bulk.
  nSkinLive = 0;
  for (int i = 0; i < F.skin.n; ++i) { const Hold p = holdOf(i); bool core = true; for (int k = 0; k < p.n; ++k) if (node[p.node[k]].cluster != 0) core = false; if (!core) skinLive[nSkinLive++] = (int16_t)i; }
  nBare = 0; for (int k = 0; k < nAwake; ++k) bare[nBare++] = awake[k];
  if (s->shape || nAwake) for (int i = 0; i < F.nodes.n; ++i) if (node[i].cluster == 0) bare[nBare++] = (int16_t)i;      // the sheet over a damaged frame may be gone, or go now
  strayPt.n = 0; for (float& r : strayR) r = 0; for (float& a : strayArea) a = 0;                                // nodes and skin of parts that have come off
  for (int i = 0; i < F.nodes.n; ++i) if (const int c = node[i].cluster; c > 0) { strayPt.d[strayPt.n++] = (int16_t)i; strayR[c] = maxf(strayR[c], len(node[i].b.p - s->cl[c].ref) + F.nodes[i].r + 0.45f); }
  for (int i = 0; i < F.skin.n; ++i) { const Hold p = holdOf(i); const int c = node[p.node[0]].cluster; bool off = c > 0; for (int k = 1; k < p.n; ++k) if (node[p.node[k]].cluster != c) off = false; skinOff[i] = off; if (off) strayPt.d[strayPt.n++] = (int16_t)(-1 - i); }
  if (strayPt.n) {                                                             // the area they show to the air, averaged over all directions
    for (int i = 0; i < F.nodes.n; ++i) if (const int c = node[i].cluster; c > 0) strayArea[c] += broadside(F.nodes[i]);
    float sheet[kMaxClusters] = {}; for (const SkinTri& t : F.tris) if (skinOff[t.a] && skinOff[t.b] && skinOff[t.c]) sheet[node[holdOf(t.a).node[0]].cluster] += 0.25f * len(cross(F.skin[t.b].x - F.skin[t.a].x, F.skin[t.c].x - F.skin[t.a].x));
    for (int c = 1; c < kMaxClusters; ++c) strayArea[c] = maxf(strayArea[c], sheet[c]);
  }
  for (int b = 0; b < nb; ++b) lump[b] = {};
  int in[kMaxClusters] = {}; for (int i = 0; i < F.nodes.n; ++i) if (node[i].cluster > 0) ++in[node[i].cluster];
  for (int c = 1; c < kMaxClusters; ++c) if (in[c] && in[c] < 3) lump[clBlk[c]].mass = s->cl[c].mass;
  for (int k = 0; k < nAwake; ++k) { const int i = awake[k]; bool held = false; for (int a = F.adjStart[i]; a < F.adjStart[i + 1]; ++a) held |= !beam[F.adjBeam[a]].broken; if (!held) { lump[nodeBlk[i]].mass = F.nodes[i].m; lump[nodeBlk[i]].area = broadside(F.nodes[i]); } }
  if (flexBlk >= 0 && !s->flexing) flexTake();
  topoDirty = false; skinDirty = true;
}

// ---- skin ------------------------------------------------------------------------------------------

v3 Vehicle::skinModel(int i) const {           // point of cluster 0 in its own axes, dents included
  const Hold p = holdOf(i); v3 o{0, 0, 0};
  for (int k = 0; k < p.n; ++k) { const NodeState& n = node[p.node[k]]; o += (n.b.p + rotate(n.b.q, m->frame.skin[i].x + dent[i] - m->frame.nodes[p.node[k]].x)) * p.w[k]; }
  return o;
}
void Vehicle::refreshSkin() {
  const Structure& F = m->frame;
  skinLo = {1e30f, 1e30f, 1e30f}; skinHi = -skinLo;
  for (int i = 0; i < F.skin.n; ++i) { v3 x = skinModel(i); sk[0][i] = x.x; sk[1][i] = x.y; sk[2][i] = x.z; skinLo = vmin(skinLo, x); skinHi = vmax(skinHi, x); }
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
  const float dt = wk.dt;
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
  const Structure& F = m->frame; const float beta = hd - 0.5f * wk.dt; nodesMove(y);
  for (int q = 0; q < nLive; ++q) {
    const int id = live[q]; const BeamDef& D = F.beams[id]; const BeamState& S = beam[id]; BeamEval& ev = evals[q]; const NodeMid &a = mid[D.a], &b = mid[D.b];
    ev.ra = a.r; ev.rb = b.r; ev.armA = a.arm; ev.armB = b.arm; ev.ba = a.blk; ev.bb = b.blk;
    quat fa = a.q * S.qa, fb = b.q * S.qb; BeamFrame A{rotate(fa, {0, 1, 0}), rotate(fa, {0, 0, 1})}, B{rotate(fb, {0, 1, 0}), rotate(fb, {0, 0, 1})};
    v3 c1 = b.x1 - a.x1, c = (ev.c0 + c1) * 0.5f; float l1 = signf(dot(c1, ev.c0)) * len(c1), side = dot(c, ev.c0) < 0 ? -1.0f : 1.0f;
    beamDeform(c, A, B, S.L0, ev.d, ev.J, ev.e, ev.L, side, ev.lim.stub);
    const float mean = 0.5f * (ev.len0 + l1); ev.d[0] = mean - S.L0; ev.J.p[0] = ev.e * clampf(ev.L / (absf(mean) > 1e-5f ? mean : side * 1e-5f), 0.7f, 1.0f);
    float d[6]; v3 dv = b.v - a.v; for (int i = 0; i < 6; ++i) { ev.rate[i] = dot(ev.J.p[i], dv) + dot(ev.J.ta[i], a.w) + dot(ev.J.tb[i], b.w); d[i] = ev.d[i] + beta * ev.rate[i]; }
    beamStress(ev.k, d, ev.s);
    ev.z = norm(A.z + B.z - ev.e * dot(ev.e, A.z + B.z), perp(ev.e)); ev.y = cross(ev.z, ev.e);
    ev.flows = beamReturn(ev.k, ev.lim, wk.dt / hd, d, ev.s, ev.dp, ev.K, ev.work);
  }
}

// How far the stress moves when the ends of element q move at dy (at the evaluated configuration).
void beamRate(const BeamEval& ev, const Vec6* y, float rate[6]) {
  v3 wa = y[ev.ba].ang(), wb = y[ev.bb].ang(), va = y[ev.ba].lin(), vb = y[ev.bb].lin(); if (ev.armA) va += cross(wa, ev.ra); if (ev.armB) vb += cross(wb, ev.rb);
  v3 dv = vb - va; for (int i = 0; i < 6; ++i) rate[i] = dot(ev.J.p[i], dv) + dot(ev.J.ta[i], wa) + dot(ev.J.tb[i], wb);
}
void beamTangent(const BeamEval& ev, const float* r, float* o) {
  if (!ev.flows) { beamStress(ev.k, r, o); return; }
  for (int i = 0; i < 6; ++i) { o[i] = 0; for (int j = 0; j < 6; ++j) o[i] += ev.K[i][j] * r[j]; }
}

// Adds forces and stiffness, linearised about the velocities y0 that the evaluation used.
void Vehicle::beamAssemble(const Vec6* y0, float hd) {
  for (int q = 0; q < nLive; ++q) {
    const BeamEval& ev = evals[q]; const BeamB& J = ev.J; const v3 e = ev.e, y = ev.y, z = ev.z;
    // Stress for y = 0 on the tangent through the evaluated state.
    float rate[6], ds[6], st[6]; beamRate(ev, y0, rate); beamTangent(ev, rate, ds); for (int i = 0; i < 6; ++i) st[i] = ev.s[i] - ds[i] * hd;
    v3 f{0, 0, 0}, ta{0, 0, 0}, tb{0, 0, 0}; for (int i = 0; i < 6; ++i) { f += J.p[i] * st[i]; ta += J.ta[i] * st[i]; tb += J.tb[i] * st[i]; }
    float* xa = sys.x[ev.ba].v; float* xb = sys.x[ev.bb].v; v3 ma = cross(ev.ra, f) - ta, mb = -tb - cross(ev.rb, f);
    xa[0] += f.x; xa[1] += f.y; xa[2] += f.z; xa[3] += ma.x; xa[4] += ma.y; xa[5] += ma.z;
    xb[0] -= f.x; xb[1] -= f.y; xb[2] -= f.z; xb[3] += mb.x; xb[4] += mb.y; xb[5] += mb.z;
    // Stiffness blocks at the nodes.
    float aa[6][6], bb[6][6], ab[6][6]; const float iL = signf(ev.L) / std::sqrt(sq(ev.L) + sq(ev.lim.stub));
    if (!ev.flows) {
      const BeamStiffness& k = ev.k;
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

void Vehicle::yielded(const BeamDef& D, float work) {
  s->led.plastic += work; s->crashEnergy += work; ++s->shape;
  if (work > (20 + 4e-3 * s->crashEnergy) * wk.dt) node[D.a].calm = node[D.b].calm = 0;      // less than 0.4% of the whole in a second is only settling [W]
}

// Books the flow found at the solved configuration and wakes structure that is about to be loaded.
void Vehicle::beamCommit() {
  const Structure& F = m->frame; const float beta = F.beta;
  for (int q = 0; q < nLive; ++q) {
    const int id = live[q]; const BeamDef& D = F.beams[id]; BeamState& S = beam[id]; BeamEval& ev = evals[q]; const float* st = ev.s; const BeamLimits& lim = ev.lim;
    if (audit) { const float* rate = ev.rate; float ds[6]; beamTangent(ev, rate, ds);
      float in[6]; for (int i = 0; i < 6; ++i) in[i] = st[i] - beta * ds[i];     // stress without the damping, no more than the section can carry
      float u = beamUse(lim, in), c = u > 1 ? 1 / std::sqrt(u) : 1; double w = 0, all = 0; for (int i = 0; i < 6; ++i) { w += (st[i] - in[i] * c) * rate[i] * wk.dt; all += st[i] * rate[i] * wk.dt; } if (ev.flows && ev.s[0] < -1.01f * lim.Nc) w = 0; s->led.material += w; ev.booked = (float)(w - all); }
    if (ev.flows) { beamFlow(S, ev.d, ev.dp, ev.e, mid[D.a].q, mid[D.b].q); yielded(D, ev.work); ev.booked += ev.work; }
    if (ev.armA || ev.armB) {                                                  // load on its way into sleeping structure wakes it up
      float more[6]; for (int i = 0; i < 6; ++i) more[i] = st[i] - S.rest[i];
      if (beamUse(lim, more) > kWakeUse) { if (ev.armA) rouse(D.a); if (ev.armB) rouse(D.b); }
    }
  }
}

// The force of a step belongs to its middle; at its end the elements have moved on by another half step. Letting them flow
// there as well keeps the stored stress inside the yield surface, so no more elastic energy piles up than a real member can hold.
void Vehicle::beamFinish(float dt) {
  const Structure& F = m->frame; const float h = 0.5f * dt;
  for (int q = 0; q < nLive; ++q) {
    const int id = live[q]; const BeamDef& D = F.beams[id]; BeamState& S = beam[id]; BeamEval& ev = evals[q];
    float st[6]; const float moved = len2(mid[D.b].v - mid[D.a].v) * h * h; beamStress(ev.k, ev.rate, st); for (int i = 0; i < 6; ++i) st[i] = ev.s[i] + st[i] * h;
    BeamLimits lim = ev.lim; if (ev.flows && ev.dp[0] < 0) lim.room = maxf(lim.room + ev.dp[0], 0.0f);
    if (lim.room <= 0) lim.Nc = lim.solid;
    if (beamUse(lim, st) > 0.5f || moved > sq(0.02f * ev.L)) {
      const BodyState A = nodeWorld(D.a), B = nodeWorld(D.b);
      for (int pass = 0; pass < 3; ++pass) {                                   // again, because a large twist is not exactly additive
        quat fa = A.q * S.qa, fb = B.q * S.qb; BeamFrame Fa{rotate(fa, {0, 1, 0}), rotate(fa, {0, 0, 1})}, Fb{rotate(fb, {0, 1, 0}), rotate(fb, {0, 0, 1})};
        float d[6], dp[6], K[6][6], work, L; BeamB J; v3 e; beamDeform(B.p - A.p, Fa, Fb, S.L0, d, J, e, L, 1, stubOf(S)); beamStress(ev.k, d, st);
        if ((pass && beamUse(lim, st) < 1.02f) || !beamReturn(ev.k, lim, 1, d, st, dp, K, work)) break;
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
