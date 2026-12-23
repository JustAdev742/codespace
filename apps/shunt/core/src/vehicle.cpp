#include "vehicle.h"

namespace sh {

Vehicle::~Vehicle() { al.put(blob); al.put(soup); }

void Vehicle::init(const Model* model) {
  m = model;
  for (int pass = 0; pass < 2; ++pass) {
    Bump b; b.base = blob;
    s = b.take<VehicleState>(1); carrier = b.take<BodyState>(m->carriers.n); tire = b.take<TireState>(m->wheels.n);
    link = b.take<LinkState>(m->links.n); strut = b.take<StrutState>(m->struts.n);
    sliderBroken = b.take<int32_t>(m->sliders.n); bushBroken = b.take<int32_t>(m->bushes.n); hullIn = b.take<uint8_t>(m->hull.n);
    if (!pass) { blobSize = b.used; blob = (char*)al.get(blobSize, 16); }
  }
  soup = (TriSoup*)al.get(sizeof(TriSoup), 16); soup->n = 0;
  tw.resize(m->wheels.n);
  int nb = m->carriers.n + 1;
  sys.init(al, nb, nb * (nb + 1) / 2);
  uint64_t (*adj)[BlockSys::kWords] = (uint64_t(*)[BlockSys::kWords])al.get(sizeof(uint64_t) * BlockSys::kWords * nb);
  std::memset((void*)adj, 0, sizeof(uint64_t) * BlockSys::kWords * nb);
  auto couple = [&](int a, int b) { if (a != b) { adj[a][b >> 6] |= 1ull << (b & 63); adj[b][a >> 6] |= 1ull << (a & 63); } };
  auto blk = [&](int body) { return body < 0 ? nb - 1 : body; };
  for (auto& e : m->links) couple(blk(e.a.body), blk(e.b.body));
  for (auto& e : m->sliders) couple(blk(e.a.body), blk(e.body));
  for (auto& e : m->bushes) couple(blk(e.a.body), blk(e.b.body));
  for (auto& e : m->struts) couple(blk(e.a.body), blk(e.b.body));
  for (auto& e : m->arbs) { couple(blk(e.bL.body), blk(e.bR.body)); couple(blk(e.bL.body), nb - 1); couple(blk(e.bR.body), nb - 1); }
  for (auto& a : m->links) if (a.rack >= 0) for (auto& b : m->links) if (b.rack == a.rack) couple(blk(a.b.body), blk(b.b.body));
  sys.analyse(nb, adj);
  al.put(adj);
  place({0, 0, 0}, {}, {});
}

void Vehicle::place(d3 pos, quat rot, v3 vel) {
  Telemetry keep{};
  std::memset((void*)blob, 0, blobSize);
  s->origin = pos;
  s->body = {rotate(rot, m->com), rot, vel, {0, 0, 0}};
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
  const BodyState& B = b < 0 ? s->body : carrier[b];
  p = B.p; q = B.q;
}

uint64_t Vehicle::hash() const {
  Hash h;
  h.d(s->origin.x); h.d(s->origin.y); h.d(s->origin.z);
  auto B = [&](const BodyState& b) { h.v(b.p); h.q(b.q); h.v(b.v); h.v(b.w); };
  B(s->body);
  for (int i = 0; i < m->carriers.n; ++i) B(carrier[i]);
  for (int i = 0; i < m->power.nNodes; ++i) h.f(s->pt.w[i]);
  for (int i = 0; i < m->wheels.n; ++i) { const TireState& t = tire[i]; for (int r = 0; r < 3; ++r) for (int k = 0; k < 2; ++k) for (int c = 0; c < 8; ++c) h.f(t.u[r][k][c]); h.f(t.ex); h.f(t.ey); h.f(t.psi); h.f(t.Tcore); h.f(t.Tsurf[1]); }
  for (int i = 0; i < m->links.n; ++i) h.f(link[i].L0);
  h.f(s->pt.eng.coolant); h.f(s->drv.steer);
  return h.h;
}

double Vehicle::kinetic() const {
  auto E = [](const BodyState& b, float mass, const m3& I) { v3 w = unrotate(b.q, b.w); return 0.5 * mass * (double)len2(b.v) + 0.5 * (double)dot(w, I * w); };
  double e = E(s->body, m->mass, m->inertia);
  for (int i = 0; i < m->carriers.n; ++i) { auto& c = m->carriers[i]; e += E(carrier[i], c.mass, mdiag(c.inertia.x, c.inertia.y, c.inertia.z)); }
  for (int i = 0; i < m->power.nNodes; ++i) e += 0.5 * m->power.node[i].J * sq(s->pt.w[i]);
  return e;
}

double Vehicle::potential(v3 g) const {
  const Model& M = *m; double E = 0;
  auto G = [&](const BodyState& b, float mass) { d3 p = s->origin + b.p; E -= mass * (g.x * p.x + g.y * p.y + g.z * p.z); };
  G(s->body, M.mass); for (int i = 0; i < M.carriers.n; ++i) G(carrier[i], M.carriers[i].mass);
  auto at = [&](const Attach& a) { return a.body < 0 ? s->body.p + rotate(s->body.q, a.r - M.com) : carrier[a.body].p + rotate(carrier[a.body].q, a.r); };
  struct T { float e = 0, g = 0; int id = -1; } tie[4][2]; int nt[4] = {};
  for (int i = 0; i < M.links.n; ++i) {
    const LinkDef& L = M.links[i]; if (link[i].broken) continue;
    v3 a = at(L.a), b = at(L.b), rd{0, 0, 0}; if (L.rack >= 0) { rd = rotate(s->body.q, M.steer[L.rack].dir); a += rd * (s->drv.steer * M.steer[L.rack].lockTravel); }
    v3 d = b - a; float l = len(d), e = l - link[i].L0;
    if (L.rack >= 0 && nt[L.rack] < 2) tie[L.rack][nt[L.rack]++] = {e, -dot(d, rd) / l, i}; else E += 0.5 * L.k * e * e;
  }
  for (int a = 0; a < M.steerAxles; ++a) if (nt[a]) {     // rack on its column spring, see step()
    T &A = tie[a][0], &B = tie[a][1]; float k = M.links[A.id].k, gg = std::sqrt(sq(A.g) + sq(B.g)) + 1e-6f, ca = A.g / gg, cb = B.g / gg;
    float es = ca * A.e + cb * B.e, eo = -cb * A.e + ca * B.e; E += 0.5 * es * es / (1 / k + sq(gg) / M.steer[a].ks) + 0.5 * k * eo * eo;
  }
  for (int i = 0; i < M.sliders.n; ++i) if (!sliderBroken[i]) {
    const SliderDef& L = M.sliders[i]; const BodyState& c = L.body < 0 ? s->body : carrier[L.body];
    v3 ax = rotate(c.q, L.axis), r = at(L.a) - (c.p + rotate(c.q, L.p)); r -= ax * dot(r, ax); E += 0.5 * L.k * len2(r);
  }
  for (int i = 0; i < M.bushes.n; ++i) if (!bushBroken[i]) {
    const BushDef& L = M.bushes[i]; v3 e = unrotate(s->body.q, at(L.b) - at(L.a)); quat qa = L.a.body < 0 ? s->body.q : carrier[L.a.body].q, qb = L.b.body < 0 ? s->body.q : carrier[L.b.body].q;
    v3 t = unrotate(s->body.q, rotvec(qb * conj(qa))); for (int k = 0; k < 3; ++k) E += 0.5 * L.k[k] * sq(e[k]) + 0.5 * L.kr[k] * sq(t[k]);
  }
  for (int i = 0; i < M.struts.n; ++i) if (!strut[i].broken) {
    const StrutDef& L = M.struts[i]; float l = len(at(L.b) - at(L.a)), x = l - L.rest, f = strut[i].free - l;
    if (f > 0) E += 0.5 * L.k * f * f;
    if (x < 0) E += L.k2 * -x * x * x / 6;
    if (x < -L.bumpGap) { float q = -L.bumpGap - x; E += L.kStop * (0.5 * q * q + 4 * q * q * q); }
    if (x > L.droopGap) E += L.kStop * sq(x - L.droopGap);
  }
  for (int i = 0; i < M.arbs.n; ++i) { const ArbDef& L = M.arbs[i]; v3 up = rotate(s->body.q, {0, 0, 1}); float e = dot((at(L.bL) - at(L.aL)) - (at(L.bR) - at(L.aR)), up); E += 0.25 * L.k * e * e; }
  for (int i = 0; i < M.wheels.n; ++i) E += tire[i].E;
  for (int i = 0; i < M.power.nCoup; ++i) { float th = s->pt.cs[i].th; E += 0.5 * M.power.coup[i].k * th * th; }
  return E;
}

namespace {

// One scalar spring-damper row acting on up to three bodies.
struct Row {
  int n = 0; int blk[3]; Vec6 J[3];
  void end(int b, v3 r, v3 dir, float sgn) {            // r: lever arm from the body's reference point, world axes
    v3 d = dir * sgn, t = cross(r, d);
    for (int i = 0; i < n; ++i) if (blk[i] == b) {
      J[i].v[0] += d.x; J[i].v[1] += d.y; J[i].v[2] += d.z; J[i].v[3] += t.x; J[i].v[4] += t.y; J[i].v[5] += t.z; return;
    }
    blk[n] = b; J[n].set(d, t); ++n;
  }
};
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
// Applied rows are remembered so the energy they moved can be booked after the solve.
struct Applied { Row r; float f, k, rate, el; int kind, id; v3 at; };   // el: elastic part of f

float damperForce(const StrutDef& d, float v, float& slope) {   // v > 0: extending (rebound)
  float lo = v > 0 ? d.rebLow : d.bumpLow, hi = v > 0 ? d.rebHigh : d.bumpHigh, a = absf(v);
  if (a <= d.knee) { slope = lo; return lo * v; }
  slope = hi; return signf(v) * (lo * d.knee + hi * (a - d.knee));
}
}  // namespace

void Vehicle::step(const World& w, float dt) {
  VehicleState& S = *s; const Model& M = *m;
  const int nc = M.carriers.n, nw = M.wheels.n, core = nc;
  const float h = 0.5f * dt;
  Asm as{sys};
  sys.clear();

  // ---- mid-step poses predicted with the current velocity ---------------------
  struct Pose { v3 p; quat q; m3 R; v3 v, w; };
  Pose P[kMaxWheels + 1];
  auto mid = [&](const BodyState& b) { Pose o; o.p = b.p + b.v * h; o.q = integrate(b.q, b.w * h); o.R = tomat(o.q); o.v = b.v; o.w = b.w; return o; };
  for (int i = 0; i < nc; ++i) P[i] = mid(carrier[i]);
  P[core] = mid(S.body);
  auto blk = [&](int body) { return body < 0 ? core : body; };
  auto arm = [&](const Attach& a) { return a.body < 0 ? P[core].R * (a.r - M.com) : P[a.body].R * a.r; };
  auto pointAt = [&](const Attach& a, v3& r) { r = arm(a); return P[blk(a.body)].p + r; };
  auto velAt = [&](const Attach& a, v3 r) { const Pose& q = P[blk(a.body)]; return q.v + cross(q.w, r); };

  // ---- mass ---------------------------------------------------------------------
  const float i2 = 2.0f / dt;
  auto massBlock = [&](int b, float mass, const m3& Iw) {
    Block6& B = sys.A[sys.slot(b, b)];
    for (int k = 0; k < 3; ++k) B.at(k, k) += mass * i2;
    for (int c = 0; c < 3; ++c) for (int r = 0; r < 3; ++r) B.at(3 + r, 3 + c) += Iw.at(r, c) * i2;
  };
  auto worldI = [](const m3& R, const m3& I) { return R * I * transpose(R); };
  m3 IwC = worldI(P[core].R, M.inertia);
  massBlock(core, M.mass, IwC);
  as.wrench(core, w.gravity * M.mass, {0, 0, 0});
  m3 IwK[kMaxWheels];
  for (int i = 0; i < nc; ++i) {
    const CarrierDef& c = M.carriers[i];
    IwK[i] = worldI(P[i].R, mdiag(c.inertia.x, c.inertia.y, c.inertia.z));
    massBlock(i, c.mass, IwK[i]);
    as.wrench(i, w.gravity * c.mass, {0, 0, 0});
  }

  // ---- driver and electronics ------------------------------------------------------
  v3 fwd = P[core].R.c0, left = P[core].R.c1, up = P[core].R.c2;
  v3 wBody = tmul(P[core].R, S.body.w), vBody = tmul(P[core].R, S.body.v);
  float radii[kMaxWheels]; int8_t corner[kMaxWheels], driven[kMaxWheels] = {};
  for (int i = 0; i < nw; ++i) { radii[i] = S.Re[i]; corner[i] = (int8_t)M.wheels[i].corner; }
  for (int i = 0; i < M.pt.axles; ++i) { driven[M.pt.axle[i].left] = 1; if (M.pt.axle[i].right >= 0) driven[M.pt.axle[i].right] = 1; }
  Sensors sn; v3 vRear = vBody + cross(wBody, v3{-M.wheelbase, 0, 0} - M.com);
  sn.speed = vBody.x; sn.vy = vBody.y; sn.yawRate = wBody.z; sn.ay = S.tel.ay; sn.ax = S.tel.ax;
  sn.rearSlip = fatan2(vRear.y, maxf(absf(vRear.x), 3.0f)); sn.wheelSpeed = S.pt.w; sn.wheelR = radii; sn.wheels = nw;
  sn.engineW = M.power.engine >= 0 ? S.pt.w[M.power.engine] : 0; sn.corner = corner; sn.driven = driven;
  DriverOut dr;
  driverStep(M.driver, assists, S.drv, controls, sn, dt, dr);

  // ---- tires: contact with the ground, tread carried through the patch ----------------
  {
    // Triangles near the car are gathered in a box that is reused until the car leaves it.
    v3 half = (M.boundsHi - M.boundsLo) * 0.5f, cM = (M.boundsHi + M.boundsLo) * 0.5f;
    v3 c = S.body.p + rotate(S.body.q, cM - M.com);
    v3 e{absf(fwd.x) * half.x + absf(left.x) * half.y + absf(up.x) * half.z, absf(fwd.y) * half.x + absf(left.y) * half.y + absf(up.y) * half.z,
         absf(fwd.z) * half.x + absf(left.z) * half.y + absf(up.z) * half.z};
    v3 off = c - tof(soupC - S.origin);
    if (soupH.x < 0 || absf(off.x) + e.x > soupH.x || absf(off.y) + e.y > soupH.y || absf(off.z) + e.z > soupH.z || w.bodies.n) {
      float sp = len(S.body.v) * 0.03f;
      soupC = S.origin + (c + S.body.v * 0.02f); soupH = e + v3{0.35f + sp, 0.35f + sp, 0.35f + sp};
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
  as.wrench(core, {0, 0, 0}, P[core].R * chT);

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
  static constexpr int kMaxApplied = 640;
  Applied ap[kMaxApplied]; int na = 0;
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
    v3 ra, rb, pa = pointAt(L.a, ra), pb = pointAt(L.b, rb);
    v3 rd{0, 0, 0};
    if (L.rack >= 0) { rd = P[core].R * M.steer[L.rack].dir; v3 sh = rd * rackCmd[L.rack]; ra += sh; pa += sh; }
    v3 d = pb - pa; float l = len(d); if (l < 1e-4f) continue; d = d * (1 / l);
    float e = l - link[i].L0, rate = dot(d, velAt(L.b, rb) - velAt(L.a, ra));
    Row r; r.end(blk(L.a.body), ra, d, -1); r.end(blk(L.b.body), rb, d, 1);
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
    v3 ra, pa = pointAt(L.a, ra); const Pose& C = P[blk(L.body)];
    v3 ax = C.R * L.axis, o = C.p + C.R * L.p, u = C.R * perp(L.axis), t = cross(ax, u);
    v3 rel = pa - o, rb = pa - C.p;
    v3 dv = velAt(L.a, ra) - (C.v + cross(C.w, rb));
    for (v3 d : {u, t}) {
      float e = dot(rel, d), rate = dot(dv, d);
      Row r; r.end(blk(L.a.body), ra, d, 1); r.end(blk(L.body), rb, d, -1);
      apply(r, -L.k * e, -L.c * rate, rate, L.c + L.k * h, 0, -1);
    }
  }
  for (int i = 0; i < M.bushes.n; ++i) {
    const BushDef& L = M.bushes[i]; if (bushBroken[i]) continue;
    v3 ra, rb, pa = pointAt(L.a, ra), pb = pointAt(L.b, rb);
    const Pose& A = P[blk(L.a.body)]; const Pose& B = P[blk(L.b.body)];
    v3 dx = pb - pa, dv = velAt(L.b, rb) - velAt(L.a, ra);
    for (int k = 0; k < 3; ++k) {
      if (L.k[k] <= 0) continue;
      v3 d = (&P[core].R.c0)[k]; float e = dot(dx, d), rate = dot(dv, d);
      Row r; r.end(blk(L.a.body), ra, d, -1); r.end(blk(L.b.body), rb, d, 1);
      apply(r, -L.k[k] * e, -L.c[k] * rate, rate, L.c[k] + L.k[k] * h, 0, -1);
    }
    if (L.kr.x > 0 || L.kr.y > 0 || L.kr.z > 0) {
      v3 th = rotvec(B.q * conj(A.q)), dw = B.w - A.w;
      for (int k = 0; k < 3; ++k) if (L.kr[k] > 0) {
        v3 d = (&P[core].R.c0)[k]; float e = dot(th, d), rate = dot(dw, d);
        Row r; r.n = 0; int ia = blk(L.a.body), ib = blk(L.b.body);
        r.blk[0] = ia; r.J[0].set({0, 0, 0}, -d); r.blk[1] = ib; r.J[1].set({0, 0, 0}, d); r.n = 2;
        apply(r, -L.kr[k] * e, -L.cr[k] * rate, rate, L.cr[k] + L.kr[k] * h, 0, -1);
      }
    }
  }
  for (int i = 0; i < M.struts.n; ++i) {
    const StrutDef& L = M.struts[i]; if (strut[i].broken) continue;
    v3 ra, rb, pa = pointAt(L.a, ra), pb = pointAt(L.b, rb), d = pb - pa; float l = len(d); if (l < 1e-3f) continue; d = d * (1 / l);
    float rate = dot(d, velAt(L.b, rb) - velAt(L.a, ra)), x = l - L.rest;      // x > 0 extended
    float k = L.k, el = L.k * (strut[i].free - l);
    if (x < 0) { el += 0.5f * L.k2 * x * x; k += L.k2 * -x; }
    if (el < 0) { el = 0; k = 0; }                                             // springs do not pull
    float stopD = 0;
    if (x < -L.bumpGap) { float q = -L.bumpGap - x; el += L.kStop * q * (1 + 12 * q); k += L.kStop * (1 + 24 * q); stopD = 900; }
    if (x > L.droopGap) { float q = x - L.droopGap; el -= L.kStop * 2 * q; k += L.kStop * 2; stopD = 900; }
    float sl, fd = damperForce(L, rate, sl); fd += stopD * rate; sl += stopD;
    Row r; r.end(blk(L.a.body), ra, d, -1); r.end(blk(L.b.body), rb, d, 1);
    apply(r, el, -fd, rate, sl + k * h, 1, i);
  }
  for (int i = 0; i < M.arbs.n; ++i) {
    const ArbDef& L = M.arbs[i];
    v3 raL, raR, rbL, rbR; v3 pL = pointAt(L.bL, rbL) - pointAt(L.aL, raL), pR = pointAt(L.bR, rbR) - pointAt(L.aR, raR);
    v3 vL = velAt(L.bL, rbL) - velAt(L.aL, raL), vR = velAt(L.bR, rbR) - velAt(L.aR, raR);
    float e = dot(pL - pR, up), rate = dot(vL - vR, up);
    Row r; r.end(blk(L.bL.body), rbL, up, 1); r.end(core, raL, up, -1); r.end(blk(L.bR.body), rbR, up, -1); r.end(core, raR, up, 1);
    apply(r, -0.5f * L.k * e, 0, rate, 0.5f * L.k * h, 0, -1);
  }

  // ---- aerodynamics ---------------------------------------------------------------------------
  {
    v3 va = tmul(P[core].R, w.wind - S.body.v); float q = 0.5f * w.airDensity * len(va);
    v3 f{q * M.aero.cdA * va.x, q * M.aero.csA * va.y, 0};
    float qx = 0.5f * w.airDensity * va.x * va.x;
    v3 F = P[core].R * f; as.wrench(core, F, cross(P[core].R * (M.aero.cop - M.com), F));
    v3 lf = up * (qx * M.aero.clFront), lr = up * (qx * M.aero.clRear);
    as.wrench(core, lf, cross(P[core].R * (v3{M.aero.xF, 0, 0.3f} - M.com), lf));
    as.wrench(core, lr, cross(P[core].R * (v3{M.aero.xR, 0, 0.5f} - M.com), lr));
    S.led.aero -= (double)dot(F + lf + lr, S.body.v) * dt;
  }

  // ---- chassis against the world -----------------------------------------------------------------
  S.tel.contactForce = 0; S.tel.contacts = 0;
  if (M.hull.n) {
    v3 half = (M.boundsHi - M.boundsLo) * 0.5f, c = P[core].p + P[core].R * ((M.boundsHi + M.boundsLo) * 0.5f - M.com);
    int list[TriSoup::kMax], nl = 0;
    for (int t = 0; t < soup->n; ++t) {
      const Tri& T = soup->t[t];
      float ext = absf(dot(T.n, fwd)) * half.x + absf(dot(T.n, left)) * half.y + absf(dot(T.n, up)) * half.z;
      float d = dot(T.n, c - T.a);
      if (d < ext + 0.02f && d > -ext - 1.0f) list[nl++] = t;
    }
    float kc = M.mass * i2 * i2 * 0.02f + 2.0e5f; kc = minf(kc, 1.2e6f);
    if (nl) for (int i = 0; i < M.hull.n; ++i) {
      v3 r = P[core].R * (M.hull[i] - M.com), p = P[core].p + r, v = S.body.v + cross(S.body.w, r);
      v3 p0 = p - v * dt * 1.5f; int best = -1; float bd = 1e30f;
      for (int k = 0; k < nl; ++k) {
        const Tri& T = soup->t[list[k]];
        float d = dot(T.n, p - T.a); if (d >= 0) continue;
        float d0 = dot(T.n, p0 - T.a);
        if (d < -0.12f && d0 < -0.02f && !(hullIn[i] && d > -0.6f)) continue;     // came from behind
        v3 q = d0 > 0 ? lerp(p0, p, d0 / (d0 - d)) : p - T.n * d;                  // crossing point or projection
        v3 a = q - T.a; float d11 = dot(T.e1, T.e1), d12 = dot(T.e1, T.e2), d22 = dot(T.e2, T.e2), a1 = dot(a, T.e1), a2 = dot(a, T.e2);
        float den = d11 * d22 - d12 * d12, u = (d22 * a1 - d12 * a2), vv = (d11 * a2 - d12 * a1), tol = -0.002f * den;
        if (u < tol || vv < tol || u + vv > den - tol) continue;
        if (-d < bd) { bd = -d; best = list[k]; }
      }
      hullIn[i] = best >= 0;
      if (best < 0) continue;
      const Tri& T = soup->t[best]; const Surface& sf = w.surfaces[T.surface];
      v3 vb{0, 0, 0}; if (T.body >= 0) { const Body& B = w.bodies[T.body]; vb = B.vel + cross(B.ang, p - tof(B.pos - S.origin)); }
      v3 rel = v - vb; float vn = dot(rel, T.n);
      float cd = vn < 0 ? 0.35f * kc * 0.02f : 0.7f * kc * 0.02f, el = kc * bd, fn = maxf(el - cd * vn, 0.0f);
      if (fn <= 0) continue;
      Row n; n.end(core, r, T.n, 1); as.force(n, fn); as.stiff(n, cd + kc * h);
      if (na < kMaxApplied) ap[na++] = {n, fn, cd + kc * h, vn, el, 2, best, p};
      v3 vt = rel - T.n * vn; float st = len(vt), mu = 0.45f * clampf(sf.mu, 0.15f, 1.0f);
      if (st > 1e-5f) {
        v3 td = vt * (1 / st); float vis = minf(mu * fn / maxf(st, 0.02f), M.mass * i2 * 0.25f);
        Row t; t.end(core, r, td, 1); as.force(t, -vis * st); as.stiff(t, vis);
        if (na < kMaxApplied) ap[na++] = {t, -vis * st, vis, st, 0, 3, best, p};
      }
      S.tel.contactForce += fn; ++S.tel.contacts; S.tel.contactPoint = p;
    }
  }

  // ---- solve and integrate --------------------------------------------------------------------------
  if (!sys.factor()) sys.clear();
  sys.solve();
  for (int i = 0; i < na; ++i) {                                               // energy ledger
    Applied& a = ap[i]; float dy = dotRow(a.r, sys.x), f = a.f - a.k * dy, rate = a.rate + dy;
    if (a.kind == 1) S.led.damper -= (double)(f - a.el) * rate * dt;
    else if (a.kind == 0) S.led.bushing -= (double)(f - a.el) * rate * dt;
    else if (a.kind == 2) { S.led.contactDamping -= (double)(f - a.el) * rate * dt; }
    else S.led.contactFriction -= (double)f * rate * dt;
    if (a.kind == 0 && a.id >= 0) {                                             // bent or snapped suspension arms
      const LinkDef& L = M.links[a.id]; float ex = absf(f) - L.yield;
      if (ex > 0 && a.r.n <= 2) { float dl = ex / L.k * (f < 0 ? 1.0f : -1.0f); link[a.id].L0 += dl; S.led.plastic += absf(dl) * L.yield;
        float L00 = len(L.b.r - L.a.r); (void)L00; }
    }
    if (a.kind >= 2) { const Tri& T = soup->t[a.id]; if (T.body >= 0) { const Body& B = w.bodies[T.body]; v3 im = v3{a.r.J[0].v[0], a.r.J[0].v[1], a.r.J[0].v[2]} * (-f * dt); if (nPush < kMaxPush) push[nPush++] = {T.body, im, cross(a.at - tof(B.pos - S.origin), im)}; } }
  }
  v3 v0 = S.body.v;
  auto advance = [&](BodyState& b, const Vec6& y, const m3& Imid, const m3& Ibody) {
    v3 vm = b.v + y.lin(), wm = b.w + y.ang();
    m3 R0 = tomat(b.q);
    v3 L = R0 * (Ibody * tmul(R0, b.w)) + Imid * (y.ang() * 2.0f);              // angular momentum at the end of the step
    b.p += vm * dt; b.v += y.lin() * 2.0f;
    b.q = integrate(b.q, wm * dt);
    m3 R1 = tomat(b.q); m3 inv = inverse(Ibody);
    b.w = R1 * (inv * tmul(R1, L));
  };
  advance(S.body, sys.x[core], IwC, M.inertia);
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
    T.compression[i] = dot(carrier[W.carrier].p + rotate(carrier[W.carrier].q, W.r) - S.body.p, up) - (M.carriers[W.carrier].x.z + W.r.z - M.com.z);
  }
  S.accel = (S.body.v - v0) * (1 / dt);
  v3 prop = tmul(P[core].R, S.accel - w.gravity);
  float lp = minf(dt * 60, 1.0f);
  T.ax += (prop.x - T.ax) * lp; T.ay += (prop.y - T.ay) * lp; T.az += (prop.z - T.az) * lp;
  T.power = power;
  float fr = 0; for (int a = 0; a < M.steerAxles; ++a) fr += S.rackForce[a];
  T.steerTorque = fr * M.steer[0].lockTravel / (M.driver.steerLock * M.driver.steerRatio);
  S.time += dt;

  // Keep the float coordinates small: move the origin in whole metres.
  if (len2(S.body.p) > 32 * 32) {
    v3 sh{std::floor(S.body.p.x), std::floor(S.body.p.y), std::floor(S.body.p.z)};
    S.origin += sh; S.body.p -= sh; for (int i = 0; i < nc; ++i) carrier[i].p -= sh;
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
      c.s->body.v *= d; c.s->body.w *= d; for (int k = 0; k < M.carriers.n; ++k) { c.carrier[k].v *= d; c.carrier[k].w *= d; }
    }
    float worst = 0;
    for (int i = 0; i < M.struts.n; ++i) {
      StrutDef& S = M.struts[i];
      v3 a, b; quat qa, qb; c.bodyPose(S.a.body, a, qa); c.bodyPose(S.b.body, b, qb);
      v3 pa = a + rotate(qa, S.a.body < 0 ? S.a.r - M.com : S.a.r), pb = b + rotate(qb, S.b.body < 0 ? S.b.r - M.com : S.b.r);
      float e = S.rest - len(pb - pa); S.free += e * 0.95f; worst = maxf(worst, absf(e));
    }
    if (worst < 2e-4f) break;
  }
}

}  // namespace sh
