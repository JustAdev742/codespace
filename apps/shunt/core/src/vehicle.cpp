#include "vehicle.h"

namespace sh {

Vehicle::~Vehicle() { al.put(blob); al.put(tris); }

void Vehicle::init(const Model* model) {
  m = model; const Structure& F = m->frame; const int nn = F.nodes.n, ns = (F.skin.n + 3) & ~3;
  for (int pass = 0; pass < 2; ++pass) {
    Bump b; b.base = blob;
    s = b.take<VehicleState>(1); carrier = b.take<BodyState>(m->carriers.n); tire = b.take<TireState>(m->wheels.n);
    link = b.take<LinkState>(m->links.n); strut = b.take<StrutState>(m->struts.n);
    slider = b.take<SliderState>(m->sliders.n); bush = b.take<BushState>(m->bushes.n);
    node = b.take<NodeState>(nn); beam = b.take<BeamState>(F.beams.n); dent = b.take<v3>(F.skin.n); skinIn = b.take<uint8_t>(F.skin.n); skinTorn = b.take<uint8_t>(F.skin.n); skinWay = b.take<uint32_t>(F.skin.n); pressed = b.take<float>(F.skin.n); pressedCar = b.take<float>(F.skin.n);
    if (!pass) { blobSize = b.used; blob = (char*)al.get(blobSize, 16); }
  }
  nodeBlk.resize(nn + 1); awake.resize(nn + 1); bare.resize(nn + 1); byRank.resize(nn); live.resize(F.beams.n + 1); evals.resize(F.beams.n + 1); mid.resize(nn + 1); touched.resize(nn + 1); assumed.resize(F.beams.n + 1); skinLive.resize(F.skin.n + 1);
  for (int i = 0; i < nn; ++i) byRank[F.rank[i]] = (int16_t)i;
  for (int k = 0; k < 3; ++k) sk[k].resize(ns);
  for (auto& a : sp) a.resize(ns + nn + 4);
  skBest.resize(ns + nn + 4); skGap.resize(ns + nn + 4); skGap2.resize(ns + nn + 4); skTri2.resize(ns + nn + 4); skTri.resize(ns + nn + 4); skWay.resize(ns + nn + 4);
  ap.reserve(m->links.n + 2 * m->sliders.n + 6 * m->bushes.n + m->struts.n + m->arbs.n + 8); con.reserve(512); ridges.reserve(768); bars.reserve(192); barAt.resize(nn + 1); bumps.reserve(768); pressOld.reserve(kMaxPresses);
  const int parts = kMaxClusters - 1 + m->wheels.n; tris = (Tri*)al.get(sizeof(Tri) * (size_t)(TriSoup::kMax + parts * kStrayMax + 2 * (F.skin.n + nn) + kFarMax), 16); around.soup.t = tris; around.soup.cap = TriSoup::kMax; stray.resize(parts);
  for (int i = 0; i < parts; ++i) { stray[i] = Around{}; stray[i].soup.t = tris + TriSoup::kMax + i * kStrayMax; stray[i].soup.cap = kStrayMax; stray[i].soup.keep = i >= kMaxClusters - 1; } strayPt.reserve(nn + F.skin.n); farPt.reserve(nn + F.skin.n); farAt.resize(nn + F.skin.n + 1); farOut.resize(ns + nn + 4); for (uint8_t& q : farOut) q = 0; lump.resize(BlockSys::kMaxN); for (Lump& q : lump) q = {}; skinOff.resize(F.skin.n + 1); for (auto& q : skinOff) q = 0;
  tw.resize(m->wheels.n); soil.resize(256 * m->wheels.n);
  // Room for the equation system. A structure without substeps needs it with every node awake, which is the largest case. One with
  // substeps solves it only while no beam is live. Then the blocks that act on each other are the carriers, the chassis and at most
  // one block for each node that holds a part of the suspension, and the largest case is that they all act on each other.
  std::memset((void*)blob, 0, blobSize); s->cl[0].alive = 1; const bool stepped = F.substep > 0;
  for (int i = 0; i < nn; ++i) node[i].cluster = stepped || i == F.anchor ? 0 : -1;
  uint64_t (*adj)[BlockSys::kWords] = (uint64_t(*)[BlockSys::kWords])al.get(sizeof(uint64_t) * BlockSys::kWords * BlockSys::kMaxN);
  const int nb = layout(), all = m->carriers.n + nn + kMaxClusters + 1; int slots, upds; couplings(nb, adj); BlockSys::count(nb, adj, slots, upds); al.put(adj);
  if (stepped) {
    bool holds[BlockSys::kMaxN] = {}; int n = m->carriers.n + 2; const auto at = [&](const Attach& a) { if (a.body < 0 && a.node >= 0 && !holds[a.node]) { holds[a.node] = true; ++n; } };
    for (auto& e : m->links) { at(e.a); at(e.b); } for (auto& e : m->sliders) at(e.a); for (auto& e : m->bushes) { at(e.a); at(e.b); } for (auto& e : m->struts) { at(e.a); at(e.b); } for (auto& e : m->arbs) { at(e.aL); at(e.aR); at(e.bL); at(e.bR); }
    slots = maxi(slots, all + n * (n - 1) / 2); upds = maxi(upds, (n - 1) * n * (n + 1) / 6);
  }
  sys.init(al, stepped ? all : nb + kMaxClusters + 1, slots, upds); A0.reserve(slots);
  for (Array<Vec6>* a : {&b0, &y0, &dy, &ext, &iu, &iu0, &ig, &im}) a->reserve(all);
  pull.reserve(all);
  beamLength.resize(F.beams.n); beamWant.resize(6 * F.beams.n); ib.reserve(all); rows.reserve(nn + 2); batch.reserve(F.beams.n / 4 + 1); rowIx.resize(nn + 1); pairNear.reserve(F.pairs.n); pairOpen.reserve(F.pairs.n); pairDepth.reserve(F.pairs.n); own.reserve(256); caps.reserve(F.beams.n + 2 * m->wheels.n); capUsed.reserve(caps.cap); near_.reserve(2048);
  place({0, 0, 0}, {}, {});
}

void Vehicle::place(d3 pos, quat rot, v3 vel) {
  Telemetry keep{};
  std::memset((void*)blob, 0, blobSize);
  s->origin = pos;
  const Structure& F = m->frame; ClusterState& C = s->cl[0]; C.b = {{0, 0, 0}, rot, vel, {0, 0, 0}}; C.ref = {0, 0, 0}; C.alive = 1;
  for (int i = 0; i < F.nodes.n; ++i) { node[i].b.p = F.nodes[i].x; node[i].b.q = quat{}; node[i].cluster = 0; }
  for (int i = 0; i < F.beams.n; ++i) beamInit(F.beams[i], beam[i], F.nodes[F.beams[i].a].x, F.nodes[F.beams[i].b].x);
  if (F.nodes.n) refreshCluster(0); else { C.b.p = rotate(rot, m->com); C.ref = m->com; C.mass = m->mass; C.I = m->inertia; }
  topoDirty = skinDirty = true; topoWanted = false;
  for (int i = 0; i < m->carriers.n; ++i) carrier[i] = {rotate(rot, m->carriers[i].x), rot, vel, {0, 0, 0}};
  for (int i = 0; i < m->links.n; ++i) {
    const LinkDef& e = m->links[i];
    auto P = [&](const Attach& a) { return a.body < 0 ? a.r : m->carriers[a.body].x + a.r; };
    link[i].L0 = link[i].made = len(P(e.b) - P(e.a));
  }
  for (int i = 0; i < m->struts.n; ++i) strut[i].free = m->struts[i].free;
  s->fq = m->flex.rest; s->flexing = m->flex.n > 0;
  s->legs = m->legs.n ? 1.0f : 0.0f;
  s->air = {m->aero.cdA, m->aero.clFront, m->aero.clRear, m->aero.csA};
  m->power.init(s->pt, 20);
  float vx = dot(vel, rotate(rot, {1, 0, 0}));
  for (int i = 0; i < m->wheels.n; ++i) {
    tireInit(m->tires[m->wheels[i].tire], tire[i], 20);
    s->Re[i] = m->tires[m->wheels[i].tire].R0 * 0.985f; s->pt.w[i] = vx / s->Re[i]; s->steered[i] = m->wheels[i].axis; s->knuckle[i] = s->twist[i] = 0;
  }
  s->drv = DriverState{}; for (float& p : s->drv.absP) p = 1;
  s->drv.vRef = absf(vx); s->drv.gear = m->power.rolling(s->pt); s->drv.clutch = absf(vx) < 2.2f ? 1.0f : 0.0f;      // standing, with a foot on the clutch
  for (int i = 0; i < m->wheels.n; ++i) s->drv.wPrev[i] = absf(s->pt.w[i]);
  s->tel = keep; lost();
}

void Vehicle::bodyPose(int b, v3& p, quat& q) const {
  const BodyState& B = b < 0 ? s->chassis() : carrier[b];
  p = B.p; q = B.q;
}
v3 Vehicle::attachPoint(const Attach& a) const {
  if (a.body >= 0) return carrier[a.body].p + rotate(carrier[a.body].q, a.r);
  if (a.node < 0) return modelPoint(a.r);
  v3 p; quat q; nodePlace(a.node, p, q); return p + rotate(q, a.r - m->frame.nodes[a.node].x);
}

void Vehicle::restored() {
  lost(); nPush = nSoil = 0; topoDirty = skinDirty = true; topoWanted = false;
  nAwake = 0; for (int16_t i : byRank) if (node[i].cluster < 0) awake[nAwake++] = i;      // the next step asks for them before it goes through the topology
}
uint64_t Vehicle::hash() const {
  Hash h;
  h.d(s->origin.x); h.d(s->origin.y); h.d(s->origin.z);
  auto B = [&](const BodyState& b) { h.v(b.p); h.q(b.q); h.v(b.v); h.v(b.w); };
  for (const ClusterState& c : s->cl) if (c.alive) B(c.b);
  for (int i = 0; i < m->frame.nodes.n; ++i) if (node[i].cluster < 0) B(node[i].b);
  for (int i = 0; i < m->frame.beams.n; ++i) h.f(beam[i].L0);
  for (int i = 0; i < m->carriers.n; ++i) B(carrier[i]);
  for (int i = 0; i < m->power.nNodes; ++i) h.f(s->pt.w[i]);
  if (s->flexing) for (int k = 0; k < kModes; ++k) { h.f(s->fq[k]); h.f(s->fv[k]); }
  for (int i = 0; i < m->wheels.n; ++i) { const TireState& t = tire[i]; for (int r = 0; r < 3; ++r) for (int k = 0; k < 2; ++k) for (int c = 0; c < 8; ++c) h.f(t.u[r][k][c]); h.f(t.ex); h.f(t.ey); h.f(t.psi); h.f(t.Tcore); h.f(t.Tsurf[1]); }
  for (int i = 0; i < m->links.n; ++i) h.f(link[i].L0);
  h.f(s->pt.eng.coolant); h.f(s->drv.steer); h.u32(s->shape); h.u32(s->glass); h.u32(s->pt.cut); h.d(s->crashEnergy); h.f(s->air.drag);
  return h.h;
}

double Vehicle::kinetic() const {
  auto E = [](const BodyState& b, float mass, const m3& I) { v3 w = unrotate(b.q, b.w); return 0.5 * mass * (double)len2(b.v) + 0.5 * (double)dot(w, I * w); };
  double e = 0; for (const ClusterState& c : s->cl) if (c.alive) e += E(c.b, c.mass, c.I);
  for (int i = 0; i < m->frame.nodes.n; ++i) if (node[i].cluster < 0) { const NodeDef& d = m->frame.nodes[i]; e += E(node[i].b, d.m, mdiag(d.J, d.J, d.J)); }
  for (int i = 0; i < m->carriers.n; ++i) { auto& c = m->carriers[i]; e += E(carrier[i], c.mass, mdiag(c.inertia.x, c.inertia.y, c.inertia.z)); }
  for (int i = 0; i < m->power.nNodes; ++i) e += 0.5 * m->power.node[i].J * sq(s->pt.w[i]);
  if (s->flexing) for (int k = 0; k < kModes; ++k) e += 0.5 * (double)(s->fv[k] * s->fv[k]);
  return e;
}

double Vehicle::potential(v3 g) const {
  const Model& M = *m; double E = 0;
  auto G = [&](const BodyState& b, float mass) { d3 p = s->origin + b.p; E -= mass * (g.x * p.x + g.y * p.y + g.z * p.z); };
  for (const ClusterState& c : s->cl) if (c.alive) G(c.b, c.mass);
  for (int i = 0; i < M.frame.nodes.n; ++i) if (node[i].cluster < 0) G(node[i].b, M.frame.nodes[i].m);
  for (int i = 0; i < M.frame.beams.n; ++i) E += beamStored(i);
  for (int i = 0; i < M.carriers.n; ++i) G(carrier[i], M.carriers[i].mass);
  E += suspensionEnergy() + flexEnergy();
  for (int i = 0; i < M.wheels.n; ++i) E += tire[i].E;
  E += M.power.twistEnergy(s->pt);
  return E;
}

void settleModel(Model& M) {
  // Rest the car on flat ground and move each spring seat until its strut sits at
  // the design length. Uses the real solver, so any suspension type works.
  World w(M.al);
  float v[12] = {-60, -60, 0, 60, -60, 0, 60, 60, 0, -60, 60, 0}; int32_t t[6] = {0, 1, 2, 0, 2, 3};
  w.addMesh({0, 0, 0}, v, 4, t, 2, nullptr, kAsphalt);
  for (int it = 0; it < 12; ++it) {
    Vehicle c(M.al); c.init(&M);
    c.controls.handbrake = 0; c.controls.ignition = 0; c.assists.autoClutch = 0; c.controls.clutch = 1; c.controls.gear = 0;
    for (int i = 0; i < 320; ++i) {
      c.step(w, 1.0f / 400);
      float d = i < 240 ? 0.965f : 0.99f;                 // quick settling only
      c.s->chassis().v *= d; c.s->chassis().w *= d; for (int k = 0; k < M.carriers.n; ++k) { c.carrier[k].v *= d; c.carrier[k].w *= d; } for (int k = 0; k < kModes; ++k) c.s->fv[k] *= d;
    }
    float worst = 0; M.flex.rest = c.s->fq;
    for (int i = 0; i < M.struts.n; ++i) {
      StrutDef& S = M.struts[i];
      v3 pa = c.attachPoint(S.a), pb = c.attachPoint(S.b);
      float e = S.rest - len(pb - pa); S.free += e * 0.95f; worst = maxf(worst, absf(e));
    }
    // A kart has no springs to set, and its frame twists under a driver on one side and an engine on the other. Its hubs are shimmed
    // until both diagonals carry the same, as a mechanic does on four scales: the kart then brakes and pulls in a straight line.
    if (!M.struts.n && M.wheels.n == 4 && M.wheels[0].side * M.wheels[1].side < 0 && M.wheels[2].side * M.wheels[3].side < 0) {
      float cross = 0, k = 0; for (int i = 0; i < 4; ++i) { cross += c.s->tel.Fz[i] * M.wheels[i].side * (i < 2 ? 1.0f : -1.0f); k += M.tires[M.wheels[i].tire].k1; }
      const float shim = 0.7f * cross / k; for (int i = 0; i < 2; ++i) M.wheels[i].r.z += shim * M.wheels[i].side; worst = maxf(worst, absf(shim));
    }
    if (worst < 2e-4f) break;
  }
}

}  // namespace sh
