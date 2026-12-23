#include "vehicle.h"

namespace sh {

Vehicle::~Vehicle() { al.put(blob); al.put(soup); }

void Vehicle::init(const Model* model) {
  m = model; const Structure& F = m->frame; const int nn = F.nodes.n, ns = (F.skin.n + 3) & ~3;
  for (int pass = 0; pass < 2; ++pass) {
    Bump b; b.base = blob;
    s = b.take<VehicleState>(1); carrier = b.take<BodyState>(m->carriers.n); tire = b.take<TireState>(m->wheels.n);
    link = b.take<LinkState>(m->links.n); strut = b.take<StrutState>(m->struts.n);
    sliderBroken = b.take<int32_t>(m->sliders.n); bushBroken = b.take<int32_t>(m->bushes.n);
    node = b.take<NodeState>(nn); beam = b.take<BeamState>(F.beams.n); dent = b.take<v3>(F.skin.n); skinIn = b.take<uint8_t>(F.skin.n); skinSunk = b.take<float>(F.skin.n); pairOn = b.take<uint8_t>(F.pairs.n);
    if (!pass) { blobSize = b.used; blob = (char*)al.get(blobSize, 16); }
  }
  nodeBlk.resize(nn + 1); awake.resize(nn + 1); byRank.resize(nn); live.resize(F.beams.n + 1); evals.resize(F.beams.n + 1); mid.resize(nn + 1); touched.resize(nn + 1); assumed.resize(F.beams.n + 1); skinLive.resize(F.skin.n + 1);
  for (int i = 0; i < nn; ++i) byRank[F.rank[i]] = (int16_t)i;
  for (int k = 0; k < 3; ++k) sk[k].resize(ns);
  for (auto& a : sp) a.resize(ns + nn + 4);
  skBest.resize(ns + nn + 4); skGap.resize(ns + nn + 4); skTri.resize(ns + nn + 4);
  ap.reserve(m->links.n + 2 * m->sliders.n + 6 * m->bushes.n + m->struts.n + m->arbs.n + 8); con.reserve(512);
  soup = (TriSoup*)al.get(sizeof(TriSoup), 16); soup->n = 0;
  tw.resize(m->wheels.n);
  // Room for the equation system with every node awake, which is the largest case.
  std::memset((void*)blob, 0, blobSize); s->cl[0].alive = 1;
  for (int i = 0; i < nn; ++i) node[i].cluster = i == F.anchor ? 0 : -1;
  uint64_t (*adj)[BlockSys::kWords] = (uint64_t(*)[BlockSys::kWords])al.get(sizeof(uint64_t) * BlockSys::kWords * BlockSys::kMaxN);
  int nb = layout(adj), slots, upds; BlockSys::count(nb, adj, slots, upds); al.put(adj);
  int cap = slots + slots / 2 + nb + 8; sys.init(al, nb + kMaxClusters, cap, upds * 2 + 64); A0.reserve(cap); b0.reserve(nb + kMaxClusters); y0.reserve(nb + kMaxClusters); dy.reserve(nb + kMaxClusters); cgP.reserve(nb + kMaxClusters); cgM.reserve(nb + kMaxClusters); cgR.reserve(nb + kMaxClusters);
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
    link[i].L0 = len(P(e.b) - P(e.a));
  }
  for (int i = 0; i < m->struts.n; ++i) strut[i].free = m->struts[i].free;
  m->power.init(s->pt, 20);
  float vx = dot(vel, rotate(rot, {1, 0, 0}));
  for (int i = 0; i < m->wheels.n; ++i) {
    tireInit(m->tires[m->wheels[i].tire], tire[i], 20);
    s->Re[i] = m->tires[m->wheels[i].tire].R0 * 0.985f; s->pt.w[i] = vx / s->Re[i]; s->steered[i] = m->wheels[i].axis;
  }
  s->drv = DriverState{}; for (float& p : s->drv.absP) p = 1;
  s->drv.vRef = absf(vx); s->drv.gear = m->power.rolling(s->pt);
  for (int i = 0; i < m->wheels.n; ++i) s->drv.wPrev[i] = absf(s->pt.w[i]);
  s->tel = keep;
  soupH = {-1, -1, -1};
}

void Vehicle::bodyPose(int b, v3& p, quat& q) const {
  const BodyState& B = b < 0 ? s->chassis() : carrier[b];
  p = B.p; q = B.q;
}
v3 Vehicle::attachPoint(const Attach& a) const {
  if (a.body >= 0) return carrier[a.body].p + rotate(carrier[a.body].q, a.r);
  if (a.node < 0) return modelPoint(a.r);
  BodyState b = nodeWorld(a.node); return b.p + rotate(b.q, a.r - m->frame.nodes[a.node].x);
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
  for (int i = 0; i < m->wheels.n; ++i) { const TireState& t = tire[i]; for (int r = 0; r < 3; ++r) for (int k = 0; k < 2; ++k) for (int c = 0; c < 8; ++c) h.f(t.u[r][k][c]); h.f(t.ex); h.f(t.ey); h.f(t.psi); h.f(t.Tcore); h.f(t.Tsurf[1]); }
  for (int i = 0; i < m->links.n; ++i) h.f(link[i].L0);
  h.f(s->pt.eng.coolant); h.f(s->drv.steer);
  return h.h;
}

double Vehicle::kinetic() const {
  auto E = [](const BodyState& b, float mass, const m3& I) { v3 w = unrotate(b.q, b.w); return 0.5 * mass * (double)len2(b.v) + 0.5 * (double)dot(w, I * w); };
  double e = 0; for (const ClusterState& c : s->cl) if (c.alive) e += E(c.b, c.mass, c.I);
  for (int i = 0; i < m->frame.nodes.n; ++i) if (node[i].cluster < 0) { const NodeDef& d = m->frame.nodes[i]; e += E(node[i].b, d.m, mdiag(d.J, d.J, d.J)); }
  for (int i = 0; i < m->carriers.n; ++i) { auto& c = m->carriers[i]; e += E(carrier[i], c.mass, mdiag(c.inertia.x, c.inertia.y, c.inertia.z)); }
  for (int i = 0; i < m->power.nNodes; ++i) e += 0.5 * m->power.node[i].J * sq(s->pt.w[i]);
  return e;
}

double Vehicle::potential(v3 g) const {
  const Model& M = *m; double E = 0;
  auto G = [&](const BodyState& b, float mass) { d3 p = s->origin + b.p; E -= mass * (g.x * p.x + g.y * p.y + g.z * p.z); };
  for (const ClusterState& c : s->cl) if (c.alive) G(c.b, c.mass);
  for (int i = 0; i < M.frame.nodes.n; ++i) if (node[i].cluster < 0) G(node[i].b, M.frame.nodes[i].m);
  for (int i = 0; i < M.frame.beams.n; ++i) E += beamStored(i);
  for (int i = 0; i < M.carriers.n; ++i) G(carrier[i], M.carriers[i].mass);
  auto at = [&](const Attach& a) { return attachPoint(a); };
  struct T { float e = 0, g = 0; int id = -1; } tie[4][2]; int nt[4] = {};
  for (int i = 0; i < M.links.n; ++i) {
    const LinkDef& L = M.links[i]; if (link[i].broken) continue;
    v3 a = at(L.a), b = at(L.b), rd{0, 0, 0}; if (L.rack >= 0) { rd = rotate(s->chassis().q, M.steer[L.rack].dir); a += rd * (s->drv.steer * M.steer[L.rack].lockTravel); }
    v3 d = b - a; float l = len(d), e = l - link[i].L0;
    if (L.rack >= 0 && nt[L.rack] < 2) tie[L.rack][nt[L.rack]++] = {e, -dot(d, rd) / l, i}; else E += 0.5 * L.k * e * e;
  }
  for (int a = 0; a < M.steerAxles; ++a) if (nt[a]) {     // rack on its column spring, see step()
    T &A = tie[a][0], &B = tie[a][1]; float k = M.links[A.id].k, gg = std::sqrt(sq(A.g) + sq(B.g)) + 1e-6f, ca = A.g / gg, cb = B.g / gg;
    float es = ca * A.e + cb * B.e, eo = -cb * A.e + ca * B.e; E += 0.5 * es * es / (1 / k + sq(gg) / M.steer[a].ks) + 0.5 * k * eo * eo;
  }
  for (int i = 0; i < M.sliders.n; ++i) if (!sliderBroken[i]) {
    const SliderDef& L = M.sliders[i]; const BodyState& c = L.body < 0 ? s->chassis() : carrier[L.body];
    v3 ax = rotate(c.q, L.axis), r = at(L.a) - (c.p + rotate(c.q, L.p)); r -= ax * dot(r, ax); E += 0.5 * L.k * len2(r);
  }
  for (int i = 0; i < M.bushes.n; ++i) if (!bushBroken[i]) {
    const BushDef& L = M.bushes[i]; v3 e = unrotate(s->chassis().q, at(L.b) - at(L.a)); quat qa = L.a.body < 0 ? s->chassis().q : carrier[L.a.body].q, qb = L.b.body < 0 ? s->chassis().q : carrier[L.b.body].q;
    v3 t = unrotate(s->chassis().q, rotvec(qb * conj(qa))); for (int k = 0; k < 3; ++k) E += 0.5 * L.k[k] * sq(e[k]) + 0.5 * L.kr[k] * sq(t[k]);
  }
  for (int i = 0; i < M.struts.n; ++i) if (!strut[i].broken) {
    const StrutDef& L = M.struts[i]; float l = len(at(L.b) - at(L.a)), x = l - L.rest, f = strut[i].free - l;
    if (f > 0) E += 0.5 * L.k * f * f;
    if (x < 0) E += L.k2 * -x * x * x / 6;
    if (x < -L.bumpGap) { float q = -L.bumpGap - x; E += L.kStop * (0.5 * q * q + 4 * q * q * q); }
    if (x > L.droopGap) E += L.kStop * sq(x - L.droopGap);
  }
  for (int i = 0; i < M.arbs.n; ++i) { const ArbDef& L = M.arbs[i]; v3 up = rotate(s->chassis().q, {0, 0, 1}); float e = dot((at(L.bL) - at(L.aL)) - (at(L.bR) - at(L.aR)), up); E += 0.25 * L.k * e * e; }
  for (int i = 0; i < M.wheels.n; ++i) E += tire[i].E;
  for (int i = 0; i < M.power.nCoup; ++i) { float th = s->pt.cs[i].th; E += 0.5 * M.power.coup[i].k * th * th; }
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
      c.s->chassis().v *= d; c.s->chassis().w *= d; for (int k = 0; k < M.carriers.n; ++k) { c.carrier[k].v *= d; c.carrier[k].w *= d; }
    }
    float worst = 0;
    for (int i = 0; i < M.struts.n; ++i) {
      StrutDef& S = M.struts[i];
      v3 pa = c.attachPoint(S.a), pb = c.attachPoint(S.b);
      float e = S.rest - len(pb - pa); S.free += e * 0.95f; worst = maxf(worst, absf(e));
    }
    if (worst < 2e-4f) break;
  }
}

}  // namespace sh
