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
    node = b.take<NodeState>(nn); beam = b.take<BeamState>(F.beams.n); dent = b.take<v3>(F.skin.n); skinIn = b.take<uint8_t>(F.skin.n); pairOn = b.take<uint8_t>(F.pairs.n);
    if (!pass) { blobSize = b.used; blob = (char*)al.get(blobSize, 16); }
  }
  nodeBlk.resize(nn + 1); awake.resize(nn + 1); byRank.resize(nn); live.resize(F.beams.n + 1); evals.resize(F.beams.n + 1); mid.resize(nn + 1); touched.resize(nn + 1); assumed.resize(F.beams.n + 1); skinLive.resize(F.skin.n + 1);
  for (int i = 0; i < nn; ++i) byRank[F.rank[i]] = (int16_t)i;
  for (int k = 0; k < 3; ++k) sk[k].resize(ns);
  for (auto& a : sp) a.resize(ns + nn + 4);
  skBest.resize(ns + nn + 4); skGap.resize(ns + nn + 4); skTri.resize(ns + nn + 4); ap.resize(m->links.n + 2 * m->sliders.n + 6 * m->bushes.n + m->struts.n + m->arbs.n + 6 * F.skin.n + 2 * nn + F.pairs.n + 16 * m->wheels.n + 64);
  soup = (TriSoup*)al.get(sizeof(TriSoup), 16); soup->n = 0;
  tw.resize(m->wheels.n);
  // Room for the equation system with every node awake, which is the largest case.
  std::memset((void*)blob, 0, blobSize); s->cl[0].alive = 1;
  for (int i = 0; i < nn; ++i) node[i].cluster = i == F.anchor ? 0 : -1;
  uint64_t (*adj)[BlockSys::kWords] = (uint64_t(*)[BlockSys::kWords])al.get(sizeof(uint64_t) * BlockSys::kWords * BlockSys::kMaxN);
  int nb = layout(adj), slots, upds; BlockSys::count(nb, adj, slots, upds); al.put(adj);
  int cap = slots + slots / 2 + nb + 8; sys.init(al, nb + kMaxClusters, cap, upds * 2 + 64); A0.reserve(cap); b0.reserve(nb + kMaxClusters); y0.reserve(nb + kMaxClusters); dy.reserve(nb + kMaxClusters);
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

namespace {

struct Asm {
  BlockSys& S;
  void force(const Row& r, float f) {
    for (int i = 0; i < r.n; ++i) { float* x = S.x[r.blk[i]].v; f4 k = splat(f); store4(x, load4(x) + load4(r.J[i].v) * k); store4(x + 4, load4(x + 4) + load4(r.J[i].v + 4) * k); }
  }
  void stiff(const Row& r, float k) {
    for (int i = 0; i < r.n; ++i) for (int j = 0; j < r.n; ++j) if (r.blk[i] >= r.blk[j]) addOuter(S.A[S.slot(r.blk[i], r.blk[j])], r.J[i].v, r.J[j].v, k);
  }
  void wrench(int b, v3 f, v3 t) { float* x = S.x[b].v; x[0] += f.x; x[1] += f.y; x[2] += f.z; x[3] += t.x; x[4] += t.y; x[5] += t.z; }
};
float dotRow(const Row& r, const Array<Vec6>& y) {
  float q = 0;
  for (int i = 0; i < r.n; ++i) q += hsum(load4(r.J[i].v) * load4(y[r.blk[i]].v) + load4(r.J[i].v + 4) * load4(y[r.blk[i]].v + 4));
  return q;
}

float damperForce(const StrutDef& d, float v, float& slope) {   // v > 0: extending (rebound)
  float lo = v > 0 ? d.rebLow : d.bumpLow, hi = v > 0 ? d.rebHigh : d.bumpHigh, a = absf(v);
  if (a <= d.knee) { slope = lo; return lo * v; }
  slope = hi; return signf(v) * (lo * d.knee + hi * (a - d.knee));
}
}  // namespace

void Vehicle::step(const World& w, float dt) {
  VehicleState& S = *s; const Model& M = *m;
  const Structure& F = M.frame; const int nc = M.carriers.n, nw = M.wheels.n;
  const float h = 0.5f * dt;
  ++S.tick; if (topoWanted) { topoDirty = true; topoWanted = false; }
  wakeWanted(); settle(dt); if (topoDirty) rebuild();
  const int core = clBlk[0];
  Asm as{sys};
  sys.clear();

  // ---- mid-step poses predicted with the current velocity ---------------------
  struct Pose { v3 p; quat q; m3 R; v3 v, w; };
  Pose P[kMaxWheels], CP[kMaxClusters];
  auto mid = [&](const BodyState& b) { Pose o; o.p = b.p + b.v * h; o.q = integrate(b.q, b.w * h); o.R = tomat(o.q); o.v = b.v; o.w = b.w; return o; };
  for (int i = 0; i < nc; ++i) P[i] = mid(carrier[i]);
  for (int c = 0; c < kMaxClusters; ++c) if (S.cl[c].alive) CP[c] = mid(S.cl[c].b);
  const Pose& C0 = CP[0]; BodyState& B0 = S.chassis();
  // A point of the car: the equation block that carries it, its lever arm, position and velocity.
  struct Joint { int blk; v3 r, p, v; };
  auto onNode = [&](int n, v3 X) {
    const NodeState& N = node[n]; Joint o; v3 rn = X - F.nodes[n].x;
    if (N.cluster < 0) { quat q = integrate(N.b.q, N.b.w * h); o.r = rotate(q, rn); o.p = N.b.p + N.b.v * h + o.r; o.v = N.b.v + cross(N.b.w, o.r); }
    else { const Pose& q = CP[N.cluster]; o.r = q.R * (N.b.p + rotate(N.b.q, rn) - S.cl[N.cluster].ref); o.p = q.p + o.r; o.v = q.v + cross(q.w, o.r); }
    o.blk = nodeBlk[n]; return o;
  };
  auto joint = [&](const Attach& a) {
    if (a.body < 0 && a.node >= 0) return onNode(a.node, a.r);
    const Pose& q = a.body < 0 ? C0 : P[a.body]; Joint o; o.blk = a.body < 0 ? core : a.body; o.r = q.R * (a.body < 0 ? a.r - S.cl[0].ref : a.r); o.p = q.p + o.r; o.v = q.v + cross(q.w, o.r); return o;
  };
  // Axes of the body part that holds a chassis point (steering rack, bushings).
  auto axesAt = [&](const Attach& a) { if (a.body >= 0) return P[a.body].R; if (a.node < 0) return C0.R; const NodeState& N = node[a.node]; return N.cluster < 0 ? tomat(integrate(N.b.q, N.b.w * h)) : CP[N.cluster].R * tomat(N.b.q); };

  // ---- mass ---------------------------------------------------------------------
  const float i2 = 2.0f / dt;
  auto massBlock = [&](int b, float mass, const m3& Iw) {
    Block6& B = sys.A[sys.slot(b, b)];
    for (int k = 0; k < 3; ++k) B.at(k, k) += mass * i2;
    for (int c = 0; c < 3; ++c) for (int r = 0; r < 3; ++r) B.at(3 + r, 3 + c) += Iw.at(r, c) * i2;
    as.wrench(b, w.gravity * mass, {0, 0, 0});
  };
  auto worldI = [](const m3& R, const m3& I) { return R * I * transpose(R); };
  m3 IwC[kMaxClusters], IwK[kMaxWheels];
  for (int c = 0; c < kMaxClusters; ++c) if (S.cl[c].alive) { IwC[c] = worldI(CP[c].R, S.cl[c].I); massBlock(clBlk[c], S.cl[c].mass, IwC[c]); }
  for (int i = 0; i < nc; ++i) { const CarrierDef& c = M.carriers[i]; IwK[i] = worldI(P[i].R, mdiag(c.inertia.x, c.inertia.y, c.inertia.z)); massBlock(i, c.mass, IwK[i]); }
  for (int k = 0; k < nAwake; ++k) { const NodeDef& d = F.nodes[awake[k]]; Block6& B = sys.A[sys.slot(nc + k, nc + k)]; for (int j = 0; j < 3; ++j) { B.at(j, j) += d.m * i2; B.at(3 + j, 3 + j) += d.J * i2; } as.wrench(nc + k, w.gravity * d.m, {0, 0, 0}); }

  as.wrench(core, pushF, pushT);

  // ---- driver and electronics ------------------------------------------------------
  v3 fwd = C0.R.c0, left = C0.R.c1, up = C0.R.c2;
  v3 wBody = tmul(C0.R, B0.w), vBody = tmul(C0.R, B0.v);
  float radii[kMaxWheels]; int8_t corner[kMaxWheels], driven[kMaxWheels] = {};
  for (int i = 0; i < nw; ++i) { radii[i] = S.Re[i]; corner[i] = (int8_t)M.wheels[i].corner; }
  for (int i = 0; i < M.pt.axles; ++i) { driven[M.pt.axle[i].left] = 1; if (M.pt.axle[i].right >= 0) driven[M.pt.axle[i].right] = 1; }
  Sensors sn; v3 vRear = vBody + cross(wBody, v3{-M.wheelbase, 0, 0} - S.cl[0].ref);
  sn.speed = vBody.x; sn.vy = vBody.y; sn.yawRate = wBody.z; sn.ay = S.tel.ay; sn.ax = S.tel.ax;
  sn.rearSlip = fatan2(vRear.y, maxf(absf(vRear.x), 3.0f)); sn.wheelSpeed = S.pt.w; sn.wheelR = radii; sn.wheels = nw;
  sn.engineW = M.power.engine >= 0 ? S.pt.w[M.power.engine] : 0; sn.corner = corner; sn.driven = driven;
  DriverOut dr;
  driverStep(M.driver, assists, S.drv, controls, sn, dt, dr);

  // ---- tires: contact with the ground, tread carried through the patch ----------------
  {
    // Triangles near the car are gathered in a box that is reused until the car leaves it.
    v3 half = (M.boundsHi - M.boundsLo) * 0.5f, cM = (M.boundsHi + M.boundsLo) * 0.5f;
    v3 c = B0.p + rotate(B0.q, cM - S.cl[0].ref);
    v3 e{absf(fwd.x) * half.x + absf(left.x) * half.y + absf(up.x) * half.z, absf(fwd.y) * half.x + absf(left.y) * half.y + absf(up.y) * half.z,
         absf(fwd.z) * half.x + absf(left.z) * half.y + absf(up.z) * half.z};
    v3 off = c - tof(soupC - S.origin);
    if (soupH.x < 0 || absf(off.x) + e.x > soupH.x || absf(off.y) + e.y > soupH.y || absf(off.z) + e.z > soupH.z || w.bodies.n) {
      float sp = len(B0.v) * 0.03f;
      soupC = S.origin + (c + B0.v * 0.02f); soupH = e + v3{0.35f + sp, 0.35f + sp, 0.35f + sp};
      soup->n = 0; w.gather(S.origin, soupC, soupH, *soup);
      if (w.bodies.n) w.gatherBodies(S.origin, soupC, soupH, *soup);
    }
  }
  TireInput ti[kMaxWheels]; WheelLoad wl[kMaxWheels];
  v3 axisW[kMaxWheels];
  for (int i = 0; i < nw; ++i) {
    const WheelDef& W = M.wheels[i]; const Pose& C = P[W.carrier]; const TireDef& td = M.tires[W.tire];
    v3 ax = W.axis;
    if (W.steerRatio != 0) {
      // Kinematic steering with Ackermann geometry about the kingpin.
      float d = dr.steer * M.driver.steerLock * W.steerRatio;
      float td_ = ftan(d), y = W.r.y + M.carriers[W.carrier].x.y;
      float den = 1 - td_ * y / M.wheelbase;
      float a = fatan(td_ / (absf(den) < 0.2f ? 0.2f : den));
      ax = rotate(fromAxisAngle({0, 0, 1}, a - S.tel.Mz[i] * 2.0e-5f), ax);
    }
    S.steered[i] = ax; axisW[i] = C.R * ax;
    TireInput& t = ti[i]; t.dt = dt; t.J = W.J; t.axis = axisW[i]; t.down = -up;
    v3 r = C.R * W.r; t.hub = C.p + r; t.vel = C.v + cross(C.w, r); t.angvel = C.w;
    tireContact(td, tire[i], t, w, *soup, S.origin, tw[i]);
    tirePredict(td, tire[i], t, S.pt.w[i], tw[i]);
    wl[i].T0 = tw[i].spinTorque; wl[i].dT = tw[i].dTdw; wl[i].roll = tw[i].rollRes; wl[i].J = W.J;
    wl[i].brake = dr.brake[i] * W.brakeMax + dr.handbrake * W.handbrakeMax;
  }

  // ---- driveline ------------------------------------------------------------------------
  PowerCommand pc; pc.throttle = dr.throttle; pc.clutchPedal = dr.clutchPedal; pc.gear = dr.gear; pc.ignition = controls.ignition != 0; pc.starter = dr.starter; pc.activeDiff = dr.activeDiff; pc.release = dr.release;
  float carT[kMaxWheels] = {}; v3 chT; float power = 0; double loss = 0;
  float w0[kMaxWheels]; for (int i = 0; i < nw; ++i) w0[i] = S.pt.w[i];
  M.power.step(S.pt, pc, wl, dt, maxf(vBody.x, 0.0f), w.ambientC, carT, chT, power, &loss);
  S.led.engine += (double)power * dt; S.led.brake += loss;
  as.wrench(M.engineNode >= 0 ? nodeBlk[M.engineNode] : core, {0, 0, 0}, C0.R * chT);

  // ---- tire forces with the new wheel speeds ----------------------------------------------
  for (int i = 0; i < nw; ++i) {
    const WheelDef& W = M.wheels[i]; const Pose& C = P[W.carrier];
    TireWork& t = tw[i];
    tireFinish(M.tires[W.tire], tire[i], ti[i], S.pt.w[i], t);
    v3 r = C.R * W.r;
    // Gyroscopic torque of the spinning wheel, and the brake reaction.
    v3 H = axisW[i] * (W.J * 0.5f * (w0[i] + S.pt.w[i]));
    as.wrench(W.carrier, t.force, t.moment + cross(r, t.force) + axisW[i] * carT[i] - cross(C.w, H));
    if (!t.contact) continue;
    v3 rc = r + t.p;
    Row n; n.end(W.carrier, rc, t.n, 1); as.stiff(n, t.visN);
    Row x; x.end(W.carrier, rc, t.fwd, 1); as.stiff(x, t.visX);
    Row y; y.end(W.carrier, rc, t.lat, 1); as.stiff(y, t.visY);
    for (int k = 0; k < 3; ++k) if (t.rib[k].on && t.rib[k].body >= 0) {   // push back on moving bodies
      const Body& B = w.bodies[t.rib[k].body]; const RibContact& c = t.rib[k];
      v3 f = (c.n * c.load + t.fwd * (t.Fx / 3) + t.lat * (t.Fy / 3)) * -dt;
      if (nPush < kMaxPush) push[nPush++] = {c.body, f, cross(ti[i].hub + c.p - tof(B.pos - S.origin), f)};
    }
  }

  // ---- suspension --------------------------------------------------------------------------
  const int kMaxApplied = ap.n; int na = 0;
  auto apply = [&](const Row& r, float el, float d, float rate, float k, int kind, int id) {
    as.force(r, el + d); as.stiff(r, k);
    if (na < kMaxApplied) ap[na++] = {r, el + d, k, rate, el, kind, id, {}};
  };
  // Racks: commanded position, with column compliance handled below.
  float rackCmd[4];
  for (int i = 0; i < M.steerAxles; ++i) rackCmd[i] = dr.steer * M.steer[i].lockTravel;
  struct Tie { Row r; float e, rate, g; int id; } tie[4][2]; int nTie[4] = {};
  for (int i = 0; i < M.links.n; ++i) {
    const LinkDef& L = M.links[i]; if (link[i].broken) continue;
    Joint ja = joint(L.a), jb = joint(L.b); v3 ra = ja.r, rb = jb.r, pa = ja.p, pb = jb.p;
    v3 rd{0, 0, 0};
    if (L.rack >= 0) { rd = axesAt(L.a) * M.steer[L.rack].dir; v3 sh = rd * rackCmd[L.rack]; ra += sh; pa += sh; }
    v3 d = pb - pa; float l = len(d); if (l < 1e-4f) continue; d = d * (1 / l);
    float e = l - link[i].L0, rate = dot(d, jb.v - ja.v);
    Row r; r.end(ja.blk, ra, d, -1); r.end(jb.blk, rb, d, 1);
    if (L.rack >= 0 && nTie[L.rack] < 2) { Tie& t = tie[L.rack][nTie[L.rack]++]; t.r = r; t.e = e; t.rate = rate; t.g = -dot(d, rd); t.id = i; continue; }
    apply(r, -L.k * e, -L.c * rate, rate, L.c + L.k * h, 0, i);
  }
  // Tie rods share a rack that is held by the steering column through a spring.
  // Exact condensation of the massless rack: the pair behaves as one row moving
  // together (tie rods in series with the column) and one moving in opposition.
  for (int a = 0; a < M.steerAxles; ++a) {
    S.rackForce[a] = 0; S.rack[a] = rackCmd[a];
    if (nTie[a] == 0) continue;
    if (nTie[a] == 1) { Tie& t = tie[a][0]; const LinkDef& L = M.links[t.id]; float k = 1 / (1 / L.k + sq(t.g) / M.steer[a].ks); apply(t.r, -k * t.e, -L.c * t.rate, t.rate, L.c + k * h, 0, t.id); S.rackForce[a] = -k * t.e * t.g; continue; }
    Tie &A = tie[a][0], &B = tie[a][1]; const LinkDef& L = M.links[A.id];
    float gg = std::sqrt(sq(A.g) + sq(B.g)) + 1e-6f, ca = A.g / gg, cb = B.g / gg;
    auto combine = [&](float x, float y) { Row r = A.r; for (int i = 0; i < r.n; ++i) for (int k = 0; k < 8; ++k) r.J[i].v[k] *= x;
      for (int i = 0; i < B.r.n; ++i) { int j = 0; for (; j < r.n; ++j) if (r.blk[j] == B.r.blk[i]) break; if (j == r.n) { r.blk[j] = B.r.blk[i]; r.J[j].zero(); ++r.n; } for (int k = 0; k < 8; ++k) r.J[j].v[k] += B.r.J[i].v[k] * y; } return r; };
    float ks = 1 / (1 / L.k + sq(gg) / M.steer[a].ks), cs = L.c * ks / L.k + 2 * std::sqrt(ks * 4.0f) * 0.4f;
    float es = ca * A.e + cb * B.e, rs = ca * A.rate + cb * B.rate, eo = -cb * A.e + ca * B.e, ro = -cb * A.rate + ca * B.rate;
    apply(combine(ca, cb), -ks * es, -cs * rs, rs, cs + ks * h, 0, A.id);
    apply(combine(-cb, ca), -L.k * eo, -L.c * ro, ro, L.c + L.k * h, 0, B.id);
    float F = -(ks * es + cs * rs) * gg;                    // force of the tie rods on the rack along its travel
    S.rackForce[a] = -F; S.rack[a] = rackCmd[a] - F / M.steer[a].ks * 1.0f;
  }
  for (int i = 0; i < M.sliders.n; ++i) {
    const SliderDef& L = M.sliders[i]; if (sliderBroken[i]) continue;
    Joint ja = joint(L.a); v3 ra = ja.r, pa = ja.p; const Pose& C = L.body < 0 ? C0 : P[L.body];
    v3 ax = C.R * L.axis, o = C.p + C.R * L.p, u = C.R * perp(L.axis), t = cross(ax, u);
    v3 rel = pa - o, rb = pa - C.p;
    v3 dv = ja.v - (C.v + cross(C.w, rb));
    for (v3 d : {u, t}) {
      float e = dot(rel, d), rate = dot(dv, d);
      Row r; r.end(ja.blk, ra, d, 1); r.end(L.body < 0 ? core : L.body, rb, d, -1);
      apply(r, -L.k * e, -L.c * rate, rate, L.c + L.k * h, 0, -1);
    }
  }
  for (int i = 0; i < M.bushes.n; ++i) {
    const BushDef& L = M.bushes[i]; if (bushBroken[i]) continue;
    Joint ja = joint(L.a), jb = joint(L.b); v3 ra = ja.r, rb = jb.r; m3 ax = axesAt(L.a);
    auto spin = [&](const Attach& a, quat& q, v3& o) { if (a.body >= 0) { q = P[a.body].q; o = P[a.body].w; } else if (a.node < 0) { q = C0.q; o = C0.w; } else { const NodeState& N = node[a.node]; if (N.cluster < 0) { q = integrate(N.b.q, N.b.w * h); o = N.b.w; } else { q = CP[N.cluster].q * N.b.q; o = CP[N.cluster].w; } } };
    v3 dx = jb.p - ja.p, dv = jb.v - ja.v;
    for (int k = 0; k < 3; ++k) {
      if (L.k[k] <= 0) continue;
      v3 d = (&ax.c0)[k]; float e = dot(dx, d), rate = dot(dv, d);
      Row r; r.end(ja.blk, ra, d, -1); r.end(jb.blk, rb, d, 1);
      apply(r, -L.k[k] * e, -L.c[k] * rate, rate, L.c[k] + L.k[k] * h, 0, -1);
    }
    if (L.kr.x > 0 || L.kr.y > 0 || L.kr.z > 0) {
      quat qa, qb; v3 wa, wb; spin(L.a, qa, wa); spin(L.b, qb, wb); v3 th = rotvec(qb * conj(qa)), dw = wb - wa;
      for (int k = 0; k < 3; ++k) if (L.kr[k] > 0) {
        v3 d = (&ax.c0)[k]; float e = dot(th, d), rate = dot(dw, d);
        Row r; r.n = 0; int ia = ja.blk, ib = jb.blk;
        r.blk[0] = ia; r.J[0].set({0, 0, 0}, -d); r.blk[1] = ib; r.J[1].set({0, 0, 0}, d); r.n = 2;
        apply(r, -L.kr[k] * e, -L.cr[k] * rate, rate, L.cr[k] + L.kr[k] * h, 0, -1);
      }
    }
  }
  for (int i = 0; i < M.struts.n; ++i) {
    const StrutDef& L = M.struts[i]; if (strut[i].broken) continue;
    Joint ja = joint(L.a), jb = joint(L.b); v3 ra = ja.r, rb = jb.r, d = jb.p - ja.p; float l = len(d); if (l < 1e-3f) continue; d = d * (1 / l);
    float rate = dot(d, jb.v - ja.v), x = l - L.rest;      // x > 0 extended
    float k = L.k, el = L.k * (strut[i].free - l);
    if (x < 0) { el += 0.5f * L.k2 * x * x; k += L.k2 * -x; }
    if (el < 0) { el = 0; k = 0; }                                             // springs do not pull
    float stopD = 0;
    if (x < -L.bumpGap) { float q = -L.bumpGap - x; el += L.kStop * q * (1 + 12 * q); k += L.kStop * (1 + 24 * q); stopD = 900; }
    if (x > L.droopGap) { float q = x - L.droopGap; el -= L.kStop * 2 * q; k += L.kStop * 2; stopD = 900; }
    float sl, fd = damperForce(L, rate, sl); fd += stopD * rate; sl += stopD;
    Row r; r.end(ja.blk, ra, d, -1); r.end(jb.blk, rb, d, 1);
    apply(r, el, -fd, rate, sl + k * h, 1, i);
  }
  for (int i = 0; i < M.arbs.n; ++i) {
    const ArbDef& L = M.arbs[i];
    Joint aL = joint(L.aL), aR = joint(L.aR), bL = joint(L.bL), bR = joint(L.bR);
    float e = dot((bL.p - aL.p) - (bR.p - aR.p), up), rate = dot((bL.v - aL.v) - (bR.v - aR.v), up);
    Row r; r.end(bL.blk, bL.r, up, 1); r.end(aL.blk, aL.r, up, -1); r.end(bR.blk, bR.r, up, -1); r.end(aR.blk, aR.r, up, 1);
    apply(r, -0.5f * L.k * e, 0, rate, 0.5f * L.k * h, 0, -1);
  }

  // ---- aerodynamics ---------------------------------------------------------------------------
  {
    v3 va = tmul(C0.R, w.wind - B0.v); float q = 0.5f * w.airDensity * len(va);
    v3 f{q * M.aero.cdA * va.x, q * M.aero.csA * va.y, 0};
    float qx = 0.5f * w.airDensity * va.x * va.x;
    v3 F = C0.R * f; as.wrench(core, F, cross(C0.R * (M.aero.cop - S.cl[0].ref), F));
    v3 lf = up * (qx * M.aero.clFront), lr = up * (qx * M.aero.clRear);
    as.wrench(core, lf, cross(C0.R * (v3{M.aero.xF, 0, 0.3f} - S.cl[0].ref), lf));
    as.wrench(core, lr, cross(C0.R * (v3{M.aero.xR, 0, 0.5f} - S.cl[0].ref), lr));
    S.led.aero -= (double)dot(F + lf + lr, B0.v) * dt;
  }

  // ---- body against the world: skin points, and awake structure nodes as spheres -----------------------
  S.tel.contactForce = 0; S.tel.contacts = 0;
  const float strong = clampf(M.mass / 1300, 0.12f, 8.0f), kNode = 2.5e6f * strong, fNode = 1.6e5f * strong;   // contact stiffness and crush force of the hard parts
  // Penalty contact whose force is the change of the contact's energy over the step, divided by the distance moved (a discrete
  // gradient, Gonzalez 2000). Whatever part of the step is spent in contact, the spring gives back exactly what went in.
  // x0, x1: distance from the surface at the start and the predicted end of the step, negative inside. Beyond the force Fy the
  // surface gives way for good, by up to `room`.
  struct Push { float f, slope, give; };
  auto press = [&](float k, float x0, float x1, float Fy, float room) {
    float e0 = maxf(-x0, 0.0f), e1 = maxf(-x1, 0.0f), give = clampf(e1 - Fy / k, 0.0f, maxf(room, 0.0f)), travel = x0 - x1, end = k * (e1 - give); e1 -= give; Push o{0, 0.5f * k, give};
    if (e0 > 0 && e1 > 0 && give == 0) o.f = 0.5f * k * (e0 + e1);
    else { travel = signf(travel) * maxf(absf(travel), 1e-7f); o.f = maxf((0.5f * k * (e1 * e1 - e0 * e0) + Fy * give) / travel, 0.0f); o.slope = clampf((end - o.f) / travel, 0.0f, k); }
    return o;
  };
  // One contact force on up to three blocks: normal spring and damper, regularised Coulomb friction.
  struct Hold { int blk; v3 r, v; float w; };
  auto contact = [&](const Hold* hold, int nh, v3 p, const Tri& T, int tri, Push el, float damp, float muS) {
    v3 v{0, 0, 0}; for (int j = 0; j < nh; ++j) v += hold[j].v * hold[j].w;
    v3 vb{0, 0, 0}; if (T.body >= 0) { const Body& B = w.bodies[T.body]; vb = B.vel + cross(B.ang, p - tof(B.pos - S.origin)); }
    v3 rel = v - vb; float vn = dot(rel, T.n), fn = maxf(el.f - damp * vn, 0.0f); if (fn <= 0) return 0.0f;
    v3 vt = rel - T.n * vn; float st = len(vt), mu = muS * clampf(w.surfaces[T.surface].mu, 0.15f, 1.0f), vis = 0; v3 td{0, 0, 0};
    if (st > 1e-5f) { td = vt * (1 / st); vis = minf(mu * fn / maxf(st, 0.02f), M.mass * i2 * 0.25f); }
    for (int j = 0; j < nh; ++j) {
      const Hold& H = hold[j]; float hvn = dot(H.v - vb, T.n), hst = dot(H.v - vb, td);
      Row n; n.end(H.blk, H.r, T.n, 1); float f = H.w * fn, kk = H.w * (damp + el.slope * dt); as.force(n, f); as.stiff(n, kk);
      if (na < kMaxApplied) ap[na++] = {n, f, kk, hvn, H.w * el.f, 2, tri, p};
      if (vis > 0) { Row t; t.end(H.blk, H.r, td, 1); as.force(t, -H.w * vis * st); as.stiff(t, H.w * vis); if (na < kMaxApplied) ap[na++] = {t, -H.w * vis * st, H.w * vis, hst, 0, 3, tri, p}; }
    }
    S.tel.contactForce += fn; ++S.tel.contacts; S.tel.contactPoint = p; return fn;
  };
  if (F.skin.n) {
    if (skinDirty) refreshSkin();
    const int ns = F.skin.n, n4 = (ns + 3) & ~3, np = n4 + nAwake; float *px = sp[0].d, *py = sp[1].d, *pz = sp[2].d, *pr = sp[3].d;
    {                                                                         // all skin points as if they sat on the chassis, four at a time
      const m3& R = C0.R; v3 o = C0.p - R * S.cl[0].ref;
      for (int i = 0; i < ns; i += 4) {
        f4 x = load4(sk[0].d + i), y = load4(sk[1].d + i), z = load4(sk[2].d + i);
        store4(px + i, splat(o.x) + splat(R.c0.x) * x + splat(R.c1.x) * y + splat(R.c2.x) * z);
        store4(py + i, splat(o.y) + splat(R.c0.y) * x + splat(R.c1.y) * y + splat(R.c2.y) * z);
        store4(pz + i, splat(o.z) + splat(R.c0.z) * x + splat(R.c1.z) * y + splat(R.c2.z) * z); store4(pr + i, zero4());
      }
    }
    v3 lo{1e30f, 1e30f, 1e30f}, hi{-1e30f, -1e30f, -1e30f};
    for (int k = 0; k < nSkinLive; ++k) {                                      // points on awake nodes follow those
      int i = skinLive[k]; const SkinPoint& q = F.skin[i]; v3 p{0, 0, 0}; for (int j = 0; j < 3; ++j) if (q.w[j] > 0) p += onNode(q.node[j], q.x + dent[i]).p * q.w[j];
      px[i] = p.x; py[i] = p.y; pz[i] = p.z; lo = vmin(lo, p); hi = vmax(hi, p);
    }
    for (int k = 0; k < nAwake; ++k) { const NodeState& N = node[awake[k]]; v3 p = N.b.p + N.b.v * h; int i = n4 + k; px[i] = p.x; py[i] = p.y; pz[i] = p.z; pr[i] = maxf(F.nodes[awake[k]].r - N.crush, 0.0f); v3 q{pr[i], pr[i], pr[i]}; lo = vmin(lo, p - q); hi = vmax(hi, p + q); }
    for (int i = np; i & 3; ++i) { px[i] = py[i] = pz[i] = 1e18f; pr[i] = 0; }
    v3 half = (M.boundsHi - M.boundsLo) * 0.5f, c = C0.p + C0.R * ((M.boundsHi + M.boundsLo) * 0.5f - S.cl[0].ref);
    v3 cl = (lo + hi) * 0.5f, hl = (hi - lo) * 0.5f; const float reach = len(half);
    for (int i = 0; i < np; ++i) skTri[i] = -1;
    const float ahead = 3 * dt, wakeV = 1.2f;
    for (int t = 0; t < soup->n; ++t) {
      const Tri& T = soup->t[t]; v3 vb{0, 0, 0}; if (T.body >= 0) vb = w.bodies[T.body].vel;
      float speed = maxf(-dot(T.n, B0.v - vb) + len(B0.w) * reach, 0.0f), look = speed > wakeV ? speed * ahead : speed * h + 0.005f;
      float ext = absf(dot(T.n, fwd)) * half.x + absf(dot(T.n, left)) * half.y + absf(dot(T.n, up)) * half.z, dc = dot(T.n, c - T.a);
      bool near_ = dc < ext + 0.02f + look && dc > -ext - 1.0f;
      if (!near_ && nAwake) { float dl = dot(T.n, cl - T.a), el = absf(T.n.x) * hl.x + absf(T.n.y) * hl.y + absf(T.n.z) * hl.z; near_ = dl < el + look && dl > -el - 1.0f; }
      if (!near_) continue;
      f4 nx = splat(T.n.x), ny = splat(T.n.y), nz = splat(T.n.z), off = splat(dot(T.n, T.a) + look);
      for (int i = 0; i < np; i += 4) {
        int hit = movemask(lt(nx * load4(px + i) + ny * load4(py + i) + nz * load4(pz + i) - load4(pr + i), off));
        if (!hit) continue;
        for (int j = i; j < i + 4 && j < np; ++j) if (hit >> (j - i) & 1) {
          if (j >= ns && j < n4) continue;
          const bool sphere = j >= n4; v3 p{px[j], py[j], pz[j]}; float d = dot(T.n, p - T.a) - pr[j];
          const int n0 = sphere ? awake[j - n4] : F.skin[j].node[0], cn = node[n0].cluster; const BodyState& mb = cn < 0 ? node[n0].b : S.cl[cn].b;
          uint8_t& in = sphere ? node[n0].touch : skinIn[j];
          v3 v = mb.v + cross(mb.w, p - (mb.p + mb.v * h));
          v3 q = p; float vn = dot(T.n, v - vb); const float d0 = d - vn * h, d1 = d + vn * h, low = minf(d0, d1);   // start and end of the step
          if (low < 0) {
            if (d0 < -0.12f - pr[j] && !(in && d0 > -0.6f)) continue;                 // came from behind
            q = d0 > 0 ? p + (v - vb) * (d / -vn) : p - T.n * d;                      // crossing point or projection
          } else { if (sphere || vn > -wakeV || d > -vn * ahead) continue; q = p + (v - vb) * (d / -vn); }
          v3 a = q - T.a; float d11 = dot(T.e1, T.e1), d12 = dot(T.e1, T.e2), d22 = dot(T.e2, T.e2), a1 = dot(a, T.e1), a2 = dot(a, T.e2);
          float den = d11 * d22 - d12 * d12, u = (d22 * a1 - d12 * a2), vv = (d11 * a2 - d12 * a1), tol = -0.002f * den;
          if (u < tol || vv < tol || u + vv > den - tol) continue;
          if (low >= 0) {                                                           // about to be hit: wake the structure behind it
            if (T.body >= 0 && w.bodies[T.body].invMass > 1 / 150.0f) continue;
            for (int k = 0; k < 3; ++k) if (F.skin[j].w[k] > 0) node[F.skin[j].node[k]].want = 1;
            continue;
          }
          if (skTri[j] < 0 || -low < skBest[j]) { skBest[j] = -low; skTri[j] = (int16_t)t; skGap[j] = d; }
        }
      }
    }
    const float kc = 7e5f * strong;
    for (int i = 0; i < ns; ++i) {
      skinIn[i] = skTri[i] >= 0; if (skTri[i] < 0) continue;
      const SkinPoint& q = F.skin[i]; const Tri& T = soup->t[skTri[i]]; v3 p{px[i], py[i], pz[i]};
      Hold hold[3]; int nh = 0; v3 v{0, 0, 0}; bool asleep = true;             // bodies that carry this point, merged when they share a cluster
      for (int k = 0; k < 3; ++k) if (q.w[k] > 0) {
        int n = q.node[k], b = nodeBlk[n], j = 0; if (node[n].cluster < 0) asleep = false;
        for (; j < nh; ++j) if (hold[j].blk == b) break;
        if (j < nh) { hold[j].w += q.w[k]; continue; }
        v3 o, vo, wo; if (node[n].cluster < 0) { const BodyState& N = node[n].b; o = N.p + N.v * h; vo = N.v; wo = N.w; } else { const Pose& C = CP[node[n].cluster]; o = C.p; vo = C.v; wo = C.w; }
        hold[nh++] = {b, p - o, vo + cross(wo, p - o), q.w[k]};
      }
      for (int j = 0; j < nh; ++j) v += hold[j].v * hold[j].w;
      v3 vb{0, 0, 0}; if (T.body >= 0) { const Body& B = w.bodies[T.body]; vb = B.vel + cross(B.ang, p - tof(B.pos - S.origin)); }
      // The panel gives way at Fy until it rests on the frame behind it.
      const float vn = dot(v - vb, T.n), travel = vn * h; Push el = press(kc, skGap[i] - travel, skGap[i] + travel, q.Fy, q.depth - len(dent[i]));
      if (el.give > 1e-5f) {
        const NodeState& N = node[q.node[0]]; quat nq = N.cluster < 0 ? N.b.q : S.cl[N.cluster].b.q * N.b.q; const float e = q.Fy * el.give;
        dent[i] += unrotate(nq, T.n) * el.give; S.led.plastic += e; S.led.contactSpring -= e; S.crashEnergy += e; skinDirty = true; ++S.shape;
      }
      const float fn = contact(hold, nh, p, T, skTri[i], el, asleep ? kc * (vn < 0 ? 0.004f : 0.014f) : kc * 0.0003f, 0.45f);
      if (asleep && fn > 9000 * strong && vn < -0.3f) for (int k = 0; k < 3; ++k) if (q.w[k] > 0) node[q.node[k]].want = 1;
    }
    for (int k = 0; k < nAwake; ++k) {                                          // structure that has come through the skin
      const int i = n4 + k, n = awake[k]; NodeState& N = node[n]; N.touch = skTri[i] >= 0; if (!N.touch) continue;
      const Tri& T = soup->t[skTri[i]]; v3 r = T.n * -pr[i], p = v3{px[i], py[i], pz[i]} + r, v = N.b.v + cross(N.b.w, r), vb{0, 0, 0};
      if (T.body >= 0) { const Body& B = w.bodies[T.body]; vb = B.vel + cross(B.ang, p - tof(B.pos - S.origin)); }
      const float travel = dot(v - vb, T.n) * h; Push el = press(kNode, skGap[i] - travel, skGap[i] + travel, fNode, 0.4f * F.nodes[n].r - N.crush);
      if (el.give > 1e-5f) { const float e = fNode * el.give; N.crush += el.give; S.led.plastic += e; S.led.contactSpring -= e; S.crashEnergy += e; }
      Hold H{nodeBlk[n], r, v, 1}; contact(&H, 1, p, T, skTri[i], el, kNode * 0.0006f, 0.45f);
    }
  }

  // ---- wheels against walls, and wheels lying on their side: a cylinder with a soft tread around a hard rim -----
  for (int i = 0; i < nw; ++i) {
    const WheelDef& W = M.wheels[i]; const TireDef& td = M.tires[W.tire]; const Pose& C = P[W.carrier]; v3 rh = C.R * W.r, hub = C.p + rh, a = axisW[i], dn = norm(-up - a * dot(-up, a), {0, 0, -1}); float hw = td.width * 0.5f;
    for (int t = 0; t < soup->n; ++t) {
      const Tri& T = soup->t[t]; float d = dot(T.n, hub - T.a); if (d > td.R0 + 0.02f || d < -0.1f || dot(T.n, dn) < -0.26f) continue;   // the tread model covers 75 degrees either way
      float na_ = dot(T.n, a); v3 u = T.n - a * na_; float lu = len(u); v3 pt[3]; int npt;
      if (lu > 0.35f) { u = u * (-td.R0 / lu); pt[0] = u + a * hw; pt[1] = u - a * hw; npt = 2; }
      else { v3 f = cross(dn, a), face = a * (-signf(na_) * hw); pt[0] = face + dn * td.R0; pt[1] = face - dn * (0.5f * td.R0) + f * (0.866f * td.R0); pt[2] = face - dn * (0.5f * td.R0) - f * (0.866f * td.R0); npt = 3; }
      for (int k = 0; k < npt; ++k) {
        v3 p = hub + pt[k]; float pen = -dot(T.n, p - T.a); if (pen <= -0.03f) continue;
        v3 q = p + T.n * pen - T.a; float d11 = dot(T.e1, T.e1), d12 = dot(T.e1, T.e2), d22 = dot(T.e2, T.e2), a1 = dot(q, T.e1), a2 = dot(q, T.e2), den = d11 * d22 - d12 * d12, x = d22 * a1 - d12 * a2, y = d11 * a2 - d12 * a1;
        if (x < 0 || y < 0 || x + y > den) continue;
        // A soft tread over a hard rim: two springs, the second one starting deeper.
        const float soft = lu > 0.35f ? 0.8f * (td.R0 - td.rimR) : 0.02f, hard = 1.2e6f * strong; v3 r = rh + pt[k], v = C.v + cross(C.w, r), vb{0, 0, 0};
        if (T.body >= 0) { const Body& B = w.bodies[T.body]; vb = B.vel + cross(B.ang, p - tof(B.pos - S.origin)); }
        const float travel = dot(v - vb, T.n) * h; Push el = press(1.6e5f, -pen - travel, -pen + travel, 1e30f, 0), rim = press(hard, soft - pen - travel, soft - pen + travel, 1e30f, 0);
        el.slope += rim.slope * (rim.f > 0); el.f += rim.f; Hold H{W.carrier, r, v, 1}; contact(&H, 1, p, T, t, el, 1.6e5f * 0.002f + (rim.f > 0 ? hard * 0.002f : 0.0f), lu > 0.35f ? 0.7f : 0.45f);
      }
    }
  }

  // ---- parts of the car against each other -------------------------------------------------------------
  if (nAwake) for (int i = 0; i < F.pairs.n; ++i) {
    const NodePair& q = F.pairs[i]; int ba = q.a < 0 ? -1 - q.a : nodeBlk[q.a], bb = nodeBlk[q.b]; if (ba == bb) continue;
    v3 xa, va, xb, vb; auto centre = [&](int n, v3& x, v3& v) { if (n < 0) { x = P[-1 - n].p; v = P[-1 - n].v; return; } const NodeState& N = node[n]; if (N.cluster < 0) { x = N.b.p + N.b.v * h; v = N.b.v; } else { const Pose& C = CP[N.cluster]; v3 r = C.R * (N.b.p - S.cl[N.cluster].ref); x = C.p + r; v = C.v + cross(C.w, r); } };
    const float gap = q.gap - (q.a >= 0 ? node[q.a].crush : 0) - node[q.b].crush;
    centre(q.a, xa, va); centre(q.b, xb, vb); v3 d = xb - xa; float l2 = len2(d), cl = -dot(d, vb - va); const bool on = l2 < sq(gap + 0.04f) + maxf(cl, 0.0f) * 5 * dt;   // about to touch within two steps
    if (on && !pairOn[i]) { pairOn[i] = 1; topoWanted = true; } else if (!on && pairOn[i] && l2 > sq(gap + 0.15f)) pairOn[i] = 0;
    const float l = std::sqrt(l2); d = d * (1 / maxf(l, 1e-4f)); const float rate = dot(d, vb - va), travel = rate * h;
    if (minf(l - travel, l + travel) >= gap || sys.slot(ba, bb) == 0xffff) continue;
    const float ra = q.a >= 0 ? maxf(0.4f * F.nodes[q.a].r - node[q.a].crush, 0.0f) : 0, rb = maxf(0.4f * F.nodes[q.b].r - node[q.b].crush, 0.0f);   // both sides give way, up to 40% of their size
    Push el = press(kNode, l - gap - travel, l - gap + travel, fNode, ra + rb);
    if (el.give > 1e-5f) { const float sa = el.give * ra / (ra + rb), e = fNode * el.give; if (q.a >= 0) node[q.a].crush += sa; node[q.b].crush += el.give - sa; S.led.plastic += e; S.led.contactSpring -= e; S.crashEnergy += e; }
    const float cp = kNode * 0.0006f, f = maxf(el.f - cp * rate, 0.0f), kk = cp + el.slope * dt; if (f <= 0) continue;
    Row r; auto arm = [&](int n, v3 x) { return n < 0 || node[n].cluster < 0 ? v3{0, 0, 0} : x - CP[node[n].cluster].p; };
    r.end(ba, arm(q.a, xa), d, -1); r.end(bb, arm(q.b, xb), d, 1); as.force(r, f); as.stiff(r, kk);
    if (na < kMaxApplied) ap[na++] = {r, f, kk, rate, el.f, 5, i, {}};
    if (q.a >= 0) node[q.a].want = 1;
    node[q.b].want = 1;
  }

  // ---- solve and integrate --------------------------------------------------------------------------
  stepDt = dt;
  if (nLive) solveStructure(dt);
  else if (sys.factor()) sys.solve(); else sys.clear();
  for (int i = 0; i < na; ++i) {                                               // energy ledger
    Applied& a = ap[i]; float dy = dotRow(a.r, sys.x), f = a.f - a.k * dy, rate = a.rate + dy;
    if (a.kind == 1) S.led.damper -= (double)(f - a.el) * rate * dt;
    else if (a.kind == 0) S.led.bushing -= (double)(f - a.el) * rate * dt;
    else if (a.kind == 2 || a.kind == 5) { S.led.contactDamping -= (double)(f - a.el) * rate * dt; S.led.contactSpring -= (double)a.el * rate * dt; }
    else S.led.contactFriction -= (double)f * rate * dt;
    if (a.kind == 0 && a.id >= 0) {                                             // bent or snapped suspension arms
      const LinkDef& L = M.links[a.id]; float ex = absf(f) - L.yield;
      if (ex > 0 && a.r.n <= 2) { float dl = ex / L.k * (f < 0 ? 1.0f : -1.0f); link[a.id].L0 += dl; S.led.plastic += absf(dl) * L.yield;
        float L00 = len(L.b.r - L.a.r); (void)L00; }
    }
    if (a.kind == 2 || a.kind == 3) { const Tri& T = soup->t[a.id]; if (T.body >= 0) { const Body& B = w.bodies[T.body]; v3 im = v3{a.r.J[0].v[0], a.r.J[0].v[1], a.r.J[0].v[2]} * (-f * dt); if (nPush < kMaxPush) push[nPush++] = {T.body, im, cross(a.at - tof(B.pos - S.origin), im)}; } }
  }
  v3 v0 = B0.v;
  auto advance = [&](BodyState& b, const Vec6& y, const m3& Imid, const m3& Ibody) {
    v3 vm = b.v + y.lin(), wm = b.w + y.ang();
    m3 R0 = tomat(b.q);
    v3 L = R0 * (Ibody * tmul(R0, b.w)) + Imid * (y.ang() * 2.0f);              // angular momentum at the end of the step
    b.p += vm * dt; b.v += y.lin() * 2.0f;
    b.q = integrate(b.q, wm * dt);
    m3 R1 = tomat(b.q); m3 inv = inverse(Ibody);
    b.w = R1 * (inv * tmul(R1, L));
  };
  for (int c = 0; c < kMaxClusters; ++c) if (S.cl[c].alive) advance(S.cl[c].b, sys.x[clBlk[c]], IwC[c], S.cl[c].I);
  nodesAdvance(dt); if (nLive) beamFinish(dt);
  for (int i = 0; i < nc; ++i) { const CarrierDef& c = M.carriers[i]; advance(carrier[i], sys.x[i], IwK[i], mdiag(c.inertia.x, c.inertia.y, c.inertia.z)); }

  // ---- tires: fold in the solved motion; telemetry -----------------------------------------------------
  Telemetry& T = S.tel;
  for (int i = 0; i < nw; ++i) {
    const WheelDef& W = M.wheels[i]; TireWork& t = tw[i];
    v3 r = P[W.carrier].R * W.r + t.p; const Vec6& y = sys.x[W.carrier];
    v3 dv = y.lin() + cross(y.ang(), r);
    float held = tire[i].E;
    tireCommit(M.tires[W.tire], tire[i], ti[i], w, dv, t);
    // Work done by the ground on the wheel this step, minus what the casing and tread stored.
    double work = 0.5 * (w0[i] + S.pt.w[i]) * (wl[i].T0 - wl[i].dT * (S.pt.w[i] - w0[i]));
    if (t.contact) {
      const Pose& C = P[W.carrier]; v3 rh = C.R * W.r, vm = C.v + y.lin(), wm = C.w + y.ang(), vc = vm + cross(wm, r);
      work += dot(t.force, vm + cross(wm, rh)) + dot(t.moment, wm) - t.visN * dot(dv, t.n) * dot(vc, t.n) - t.visX * dot(dv, t.fwd) * dot(vc, t.fwd) - t.visY * dot(dv, t.lat) * dot(vc, t.lat);
    }
    S.led.tireSlip -= work * dt + (tire[i].E - held);
    if (t.contact) S.Re[i] = t.R_e;
    S.spin[i] += 0.5f * (w0[i] + S.pt.w[i]) * dt; if (absf(S.spin[i]) > kPi) S.spin[i] -= signf(S.spin[i]) * 2 * kPi;
    T.Fz[i] = t.contact ? t.Fz : 0; T.Fx[i] = t.contact ? t.Fx : 0; T.Fy[i] = t.contact ? t.Fy : 0; T.Mz[i] = t.contact ? t.Mz : 0;
    T.slipX[i] = t.contact ? t.slip[0] : 0; T.slipY[i] = t.contact ? t.slip[1] : 0; T.slidePower[i] = t.contact ? t.slideW : 0;
    float vx = t.contact ? dot(ti[i].vel, t.fwd) : 0, vy = t.contact ? dot(ti[i].vel, t.lat) : 0;
    T.slipAngle[i] = absf(vx) > 0.5f ? fatan2(vy, absf(vx)) : 0; T.slipRatio[i] = t.contact ? t.slip[0] / maxf(absf(vx), 0.5f) * -1.0f : 0;
    T.onGround[i] = t.contact; T.surface[i] = t.contact ? (uint8_t)t.rib[t.rib[1].on ? 1 : (t.rib[0].on ? 0 : 2)].surface : 0;
    T.patch[i] = ti[i].hub + (t.contact ? t.p : -up * M.tires[W.tire].R0); T.patchN[i] = t.contact ? t.n : up;
    T.compression[i] = dot(carrier[W.carrier].p + rotate(carrier[W.carrier].q, W.r) - B0.p, up) - (M.carriers[W.carrier].x.z + W.r.z - S.cl[0].ref.z);
  }
  S.accel = (B0.v - v0) * (1 / dt);
  v3 prop = tmul(C0.R, S.accel - w.gravity);
  float lp = minf(dt * 60, 1.0f);
  T.ax += (prop.x - T.ax) * lp; T.ay += (prop.y - T.ay) * lp; T.az += (prop.z - T.az) * lp;
  T.power = power;
  float fr = 0; for (int a = 0; a < M.steerAxles; ++a) fr += S.rackForce[a];
  T.steerTorque = fr * M.steer[0].lockTravel / (M.driver.steerLock * M.driver.steerRatio);
  S.time += dt;

  // Keep the float coordinates small: move the origin in whole metres.
  if (len2(B0.p) > 32 * 32) {
    v3 sh{std::floor(B0.p.x), std::floor(B0.p.y), std::floor(B0.p.z)};
    S.origin += sh; for (ClusterState& c : S.cl) c.b.p -= sh; for (int i = 0; i < nc; ++i) carrier[i].p -= sh;
    for (int k = 0; k < nAwake; ++k) node[awake[k]].b.p -= sh;
    for (int i = 0; i < nw; ++i) T.patch[i] -= sh;
    T.contactPoint -= sh; soupH = {-1, -1, -1};
  }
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
