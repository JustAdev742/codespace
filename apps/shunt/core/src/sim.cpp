#include "sim.h"
#include "solve.h"
#include "hitch.h"

namespace sh {

int Sim::add(const Model* m, d3 p, quat q) {
  int id = -1; for (int i = 0; i < slots.n; ++i) if (!slots[i].v) { id = i; break; }
  if (id < 0) { if (slots.n >= maxVehicles) return -1; id = slots.n; slots.push(Slot{}); }
  slots[id].v = create<Vehicle>(al, al); slots[id].v->init(m); slots[id].v->slot = id;
  const size_t n = sizeof(NodePose) * (size_t)maxi(m->frame.nodes.n, 1); al.put(slots[id].shapePrev); slots[id].shapePrev = (NodePose*)al.get(2 * n, 16); slots[id].shapeCur = slots[id].shapePrev + maxi(m->frame.nodes.n, 1); place(id, p, q, {0, 0, 0});
  const int c = slots.n; order.reserve(c); first.reserve(2 * c + 2); near_.reserve(c); spans.reserve(c); crowdOf.reserve(c); member.reserve(c); crowd.reserve(c + 3);
  return id;
}
void Sim::remove(int id) { if (get(id)) { unhitch(id, true); if (const int r = slots[id].v->s->tows) unhitch(r - 1, true); destroy(al, slots[id].v); slots[id].v = nullptr; } }

void Sim::place(int id, d3 p, quat q, v3 v) {
  Slot& s = slots[id]; unhitch(id, true); if (const int r = s.v->s->tows) unhitch(r - 1, true); s.v->place(p, q, v); sample(s); keep(s);
}

bool Sim::hitch(int front, int rear, bool bring) {
  Vehicle *a = get(front), *b = get(rear); if (!a || !b || a == b || !a->m->hitch.type || a->m->hitch.type != b->m->drawbar.type) return false;
  for (const Vehicle* v = a; v; v = get(v->s->towedBy - 1)) if (v == b) return false;                              // not in a circle
  if (bring) {
    if (a->s->tows) unhitch(a->s->tows - 1, true);
    const BodyState& A = a->s->chassis(); const HitchDef &H = a->m->hitch, &D = b->m->drawbar; const v3 at = a->attachPoint(H.at), v = A.v + cross(A.w, at - A.p);
    place(rear, a->s->origin + (at - rotate(A.q, D.at.r)), A.q, v);
    // Air springs that are already pumped up for the load.
    const float share = H.load > 0 ? minf(D.load / H.load, 1.2f) : 0; for (int i = 0; i < a->m->struts.n; ++i) if (a->m->struts[i].air >= 0) a->strut[i].free = a->m->struts[i].free + a->m->struts[i].laden * share;
  } else {
    if (a->s->tows || b->s->towedBy) return false; const v3 off = tof(b->s->origin - a->s->origin) + b->attachPoint(b->m->drawbar.at) - a->attachPoint(a->m->hitch.at);
    if (len2(off) > sq(0.35f)) return false; b->s->seat = unrotate(a->s->chassis().q, off);
  }
  a->s->tows = rear + 1; b->s->towedBy = front + 1; b->s->release = 0; if (bring) b->s->legs = 0; a->s->quiet = b->s->quiet = 0; return true;
}
void Sim::unhitch(int either, bool now) {
  Vehicle* b = get(either); if (b && !b->s->towedBy) b = get(b->s->tows - 1);
  if (!b || !b->s->towedBy) return; Vehicle* a = get(b->s->towedBy - 1);
  if (!now && b->m->legs.n && b->s->legs < 1) { b->s->release = 1; return; }
  if (a) { a->s->tows = 0; a->s->quiet = 0; } b->s->towedBy = b->s->release = 0; b->s->seat = {0, 0, 0}; b->s->quiet = 0;
}

// Before each step: what is towed brakes with the vehicle in front of it, and the legs move.
void Sim::pull(const int32_t* id, int n) {
  for (int i = 0; i < n; ++i) if (Vehicle* v = slots[id[i]].v) if (VehicleState& S = *v->s; v->m->drawbar.type) {
    Controls& c = v->controls; const Vehicle* f = get(S.towedBy - 1); c.steer = c.throttle = 0; c.ignition = 0; c.gear = 0;
    if (f) { c.brake = f->s->drv.brake; c.handbrake = v->m->drawbar.type == 2 ? f->controls.handbrake : 0.0f; } else { c.brake = 0; c.handbrake = S.legs >= 1 ? 1.0f : 0.0f; }      // parked on its legs, not when it has torn itself loose
    const float to = f && !S.release ? 0.0f : S.legs > 0 || S.release ? 1.0f : 0.0f; if (S.legs != to) { S.legs = to > S.legs ? minf(S.legs + 0.4f * (float)dt, to) : maxf(S.legs - 0.4f * (float)dt, to); S.quiet = 0; }
    if (const float gap = len(S.seat); gap > 0) S.seat = S.seat * maxf(1 - 0.2f * (float)dt / gap, 0.0f);            // the jaws draw the halves together
    if (S.release && S.legs >= 1) unhitch(id[i], true);
  }
}

void Sim::setDetail(int id, int level) { if (Vehicle* v = get(id)) { level = clampf((float)level, 0, 2) + 0.5f; if (v->detail != level) { v->detail = level; v->topoWanted = true; v->s->quiet = 0; } } }

// Whether nothing can touch this car or change its structure within the longest stride. The distance that counts has to be smaller
// than the one findCrowds() keeps, so that it does not matter whether the other car is in the same crowd.
bool Sim::calm(const Vehicle& v, const int32_t* id, int n, bool bodies) const {
  const VehicleState& S = *v.s; if (v.nAwake || S.beside || S.wanting || len2(S.chassis().w) > 9) return false;
  for (int c = 1; c < kMaxClusters; ++c) if (S.cl[c].alive) return false;
  // Bent running gear shakes, on a flat tire all the more, which long steps cannot follow.
  for (int i = 0; i < v.m->wheels.n; ++i) if (v.tire[i].flags) return false;
  for (int i = 0; i < v.m->links.n; ++i) if (v.link[i].broken || absf(v.link[i].L0 - v.link[i].made) > 0.002f) return false;
  const float T = 4 * (float)dt, own = len(S.chassis().v);
  for (int k = 0; k < n; ++k) if (const Vehicle* o = slots[id[k]].v; o && o != &v && !isHitched(v, *o)) {
    const v3 shift = tof(o->s->origin - S.origin), lo = o->s->boxLo + shift, hi = o->s->boxHi + shift; const float pad = 0.3f + T * (20 + 2 * (own + len(o->s->chassis().v)));
    if (S.boxLo.x - pad < hi.x && S.boxHi.x + pad > lo.x && S.boxLo.y - pad < hi.y && S.boxHi.y + pad > lo.y && S.boxLo.z - pad < hi.z && S.boxHi.z + pad > lo.z) return false;
  }
  if (bodies) for (const Body& b : world.bodies) if (b.alive || b.stirred) {
    const v3 p = tof(b.pos - S.origin); const float r = len(b.half) + 0.3f + T * (20 + 2 * (own + len(b.vel)));
    if (S.boxLo.x - r < p.x && S.boxHi.x + r > p.x && S.boxLo.y - r < p.y && S.boxHi.y + r > p.y && S.boxLo.z - r < p.z && S.boxHi.z + r > p.z) return false;
  }
  // Nor may a wheel run into a kerb or the like: in one long step it would be past the edge before it feels it.
  const v3 ahead = S.chassis().v * T, up = rotate(S.chassis().q, {0, 0, 1}); v3 lo{1e9f, 1e9f, 1e9f}, hi = -lo;
  for (const WheelDef& W : v.m->wheels) { const BodyState& c = v.carrier[W.carrier]; const v3 p = c.p + rotate(c.q, W.r); const float R = v.m->tires[W.tire].R0 + 0.05f; const v3 q{R, R, R}; lo = vmin(lo, vmin(p, p + ahead) - q); hi = vmax(hi, vmax(p, p + ahead) + q); }
  SoupOf<64> near; near.reset(); world.gather(S.origin, S.origin + (lo + hi) * 0.5f, (hi - lo) * 0.5f, near); if (near.full) return false;
  for (int i = 0; i < near.n; ++i) if (dot(near.t[i].n, up) < 0.9f || world.surfaces[near.t[i].surface].kphi > 0) return false;      // and soft ground is marked step by step
  return true;
}
// How many steps each car takes now. A train keeps together: it goes by its most detailed vehicle. Cars take turns, so that not all of
// them have their long step in the same frame.
void Sim::pace(const int32_t* id, int n, uint64_t step, bool bodies) {
  for (int i = 0; i < n; ++i) if (Vehicle* v = slots[id[i]].v; v && !v->s->towedBy) {
    if (v->s->asleep) { v->stride = 1; continue; }
    int k = v->s->ahead ? 0 : kTraffic;                     // the first of a train decides for all
    for (Vehicle* r = v; r && k; r = get(r->s->tows - 1)) k = mini(k, r->detail);
    if (k && step % kStride[k] != (uint64_t)v->slot % kStride[k]) k = 0;
    for (Vehicle* r = v; r && k; r = get(r->s->tows - 1)) if (!calm(*r, id, n, bodies)) k = 0;
    for (Vehicle* r = v; r; r = get(r->s->tows - 1)) { VehicleState& S = *r->s; if (S.ahead) { r->stride = 0; --S.ahead; S.lateF += r->pushF; S.lateT += r->pushT; } else { r->stride = kStride[k]; S.ahead = kStride[k] - 1; } }
  }
}

void Sim::keep(Slot& s) const { s.prev = s.cur; s.bentPrev = s.bentCur; if (s.bentCur) std::memcpy((void*)s.shapePrev, s.shapeCur, sizeof(NodePose) * (size_t)s.v->m->frame.nodes.n); }

void Sim::sample(Slot& s) const {
  const Vehicle& v = *s.v; const Model& m = *v.m; PoseSample& o = s.cur;
  // A state that is ahead of the world by a few steps is taken back along its velocities.
  const float back_ = (float)v.s->ahead * (float)dt; const auto then = [back_](BodyState b) { b.p -= b.v * back_; b.q = integrate(b.q, b.w * -back_); return b; };
  const BodyState body = back_ > 0 ? then(v.s->chassis()) : v.s->chassis(); o.q = body.q; o.body = v.s->origin + (body.p + rotate(body.q, v3{0, 0, 0} - v.s->cl[0].ref));
  for (int i = 0; i < m.wheels.n; ++i) {
    const WheelDef& w = m.wheels[i]; const BodyState c = back_ > 0 ? then(v.carrier[w.carrier]) : v.carrier[w.carrier];
    o.wheel[i] = v.s->origin + (c.p + rotate(c.q, w.r));
    // Local y is the axle; steering of kinematically steered wheels is in `axis`.
    v3 ax = v.wheelAxis(i); quat align = fromTo({0, 1, 0}, ax);
    o.hub[i] = c.q * align; o.wq[i] = o.hub[i] * fromAxisAngle({0, 1, 0}, v.s->spin[i] - v.s->pt.w[i] * back_);
  }
  s.bentCur = v.s->shape != 0; if (!s.bentCur) return;
  const Structure& F = m.frame; const v3 at = v.modelPoint({0, 0, 0}); const quat now = conj(v.s->chassis().q);
  for (int i = 0; i < F.nodes.n; ++i) { const BodyState b = v.nodeWorld(i); NodePose& p = s.shapeCur[i]; quat q0; v3 x0; v.nodeSettled(i, x0, q0); p.q = now * b.q * conj(q0); p.t = rotate(now, b.p - at) - rotate(p.q, x0); }
}

// Sorts cars into groups that may touch each other this step. Group g is order[at + first[at + nth + g]] and so on.
int Sim::groupCars(const int32_t* id, int n, int at, int nth) {
  int32_t *up = near_.d + at, *head = first.d + at + nth; Vehicle** out = order.d + at; for (int i = 0; i < n; ++i) up[i] = i;
  auto car = [&](int i) -> Vehicle* { Vehicle* v = slots[id[i]].v; return v && !v->s->asleep && v->stride ? v : nullptr; };
  if (n == 1) { head[0] = 0; if (!car(0)) return 0; out[0] = car(0); head[1] = 1; return 1; }
  auto root = [&](int i) { while (up[i] != i) i = up[i]; return i; };
  for (int i = 0; i < n; ++i) if (Vehicle* a = car(i)) for (int j = i + 1; j < n; ++j) if (Vehicle* b = car(j)) if (carsNear(*a, *b)) { const int p = root(i), q = root(j); up[maxi(p, q)] = mini(p, q); }
  for (int i = 0; i < n; ++i) if (Vehicle* a = car(i); a && a->s->towedBy) for (int j = 0; j < n; ++j) if (id[j] + 1 == a->s->towedBy && car(j)) { const int p = root(i), q = root(j); up[maxi(p, q)] = mini(p, q); }
  int g = 0, k = 0;
  for (int i = 0; i < n; ++i) if (car(i) && root(i) == i) { head[g++] = k; for (int j = i; j < n; ++j) if (car(j) && root(j) == i) out[k++] = car(j); }
  head[g] = k; return g;
}

bool Sim::deform(int id, Fit& fit, float t) const {
  const Slot& s = slots[id]; if (!s.bentCur) return fit.pose(nullptr, *s.v);
  NodePose p[BlockSys::kMaxN]; const int n = s.v->m->frame.nodes.n;
  for (int i = 0; i < n; ++i) if (!s.bentPrev || t >= 1) p[i] = s.shapeCur[i]; else {
    const NodePose &a = s.shapePrev[i], &b = s.shapeCur[i]; const v3 X = s.v->m->frame.nodes[i].x; p[i].q = nlerp(a.q, b.q, t);      // the node itself moves in a straight line
    p[i].t = lerp(a.t + rotate(a.q, X), b.t + rotate(b.q, X), t) - rotate(p[i].q, X);
  }
  const Model& m = *s.v->m; FitWheel w[kMaxWheels]; const PoseSample &a = s.prev, &b = s.cur;
  for (int i = 0; i < m.wheels.n; ++i) {
    const TireDef& d = m.tires[m.wheels[i].tire]; const v3 at0 = unrotate(a.q, tof(a.wheel[i] - a.body)), at1 = unrotate(b.q, tof(b.wheel[i] - b.body)), x0 = unrotate(a.q, rotate(a.hub[i], {0, 1, 0})), x1 = unrotate(b.q, rotate(b.hub[i], {0, 1, 0}));
    w[i] = {t >= 1 ? at1 : lerp(at0, at1, t), norm(t >= 1 ? x1 : lerp(x0, x1, t), {0, 1, 0}), m.carriers[m.wheels[i].carrier].x + m.wheels[i].r, d.R0, 0.5f * d.width};
  }
  return fit.pose(p, *s.v, w, m.wheels.n);
}

// Decides who sleeps through this step. A car at rest wakes when something that moves comes near it, and so does everyone leaning on it.
void Sim::rouse(const int32_t* id, int n, bool all) {
  bool any = false;
  for (int k = 0; k < n; ++k) if (Vehicle* v = slots[id[k]].v) { VehicleState& S = *v->s; bool rest = v->mayRest();
    for (Vehicle* f = v; rest && (f = get(f->s->towedBy - 1));) rest = f->mayRest(); for (Vehicle* r = v; rest && (r = get(r->s->tows - 1));) rest = r->mayRest();      // a train rests together
    if (rest && !S.asleep) { S.ahead = 0; v->fallAsleep(); sample(slots[id[k]]); } S.asleep = rest; any |= rest; }
  if (!any) return;
  auto near = [&](const VehicleState& S, d3 lo, d3 hi) { const v3 a = tof(lo - S.origin), b = tof(hi - S.origin); return a.x < S.boxHi.x && b.x > S.boxLo.x && a.y < S.boxHi.y && b.y > S.boxLo.y && a.z < S.boxHi.z && b.z > S.boxLo.z; };
  if (all) for (const Body& b : world.bodies) if (b.stirred || (b.alive && len2(b.vel) + len2(b.ang) > 0)) {
    const float r = len(b.half) + 0.1f + 2 * (float)dt * len(b.vel); const v3 e{r, r, r}; for (int k = 0; k < n; ++k) if (Vehicle* v = slots[id[k]].v) if (v->s->asleep && near(*v->s, b.pos + -e, b.pos + e)) v->s->asleep = 0;
  }
  for (bool more = true; more;) {
    more = false;
    for (int i = 0; i < n; ++i) if (Vehicle* a = slots[id[i]].v) if (a->s->asleep) for (int j = 0; j < n; ++j) if (Vehicle* o = slots[id[j]].v) if (!o->s->asleep) {
      const float r = 0.1f + 4 * (float)dt * len(o->s->chassis().v); const v3 e{r, r, r};
      if (near(*a->s, o->s->origin + (o->s->boxLo - e), o->s->origin + (o->s->boxHi + e)) || isHitched(*a, *o)) { a->s->asleep = 0; more = true; break; }
    }
  }
}

// One step of n cars that nobody else can reach. at, nth: place of these cars in `member` and number of their crowd, which
// give them their own part of the scratch arrays. spread: share the work out over the job system.
void Sim::stepCars(const int32_t* id, int n, int at, int nth, uint64_t step, bool begins, bool ends, bool spread) {
  struct Ctx { Sim& S; const int32_t* id; int at, nth; } c{*this, id, at, nth}; const JobSystem alone, &J = spread ? jobs : alone;
  pull(id, n); rouse(id, n, spread); pace(id, n, step, spread); if (begins) for (int i = 0; i < n; ++i) if (slots[id[i]].v) keep(slots[id[i]]);
  J.each(n, [](void* p, int i) { Ctx& c = *(Ctx*)p; if (Vehicle* v = c.S.slots[c.id[i]].v) { if (v->s->asleep) v->doze(c.S.world, (float)c.S.dt); else if (v->stride) v->begin(c.S.world, (float)(c.S.dt * v->stride)); } }, &c);
  J.each(groupCars(id, n, at, nth), [](void* p, int g) { Ctx& c = *(Ctx*)p; const int32_t* f = c.S.first.d + c.at + c.nth + g; Vehicle** v = c.S.order.d + c.at + f[0]; stepGroup(c.S.world, v, f[1] - f[0], (float)(c.S.dt * v[0]->stride)); }, &c);
  if (ends) J.each(n, [](void* p, int i) { Ctx& c = *(Ctx*)p; Slot& s = c.S.slots[c.id[i]]; if (s.v && (!s.v->s->asleep || s.v->coasts())) c.S.sample(s); }, &c);
}

// The store of ruts is nearly used up and will give away the oldest: not those that a car stands in.
void Sim::keepRuts() {
  for (const Slot& s : slots) if (s.v) { const VehicleState& S = *s.v->s; world.soil.touch(S.origin.x + S.boxLo.x, S.origin.x + S.boxHi.x, S.origin.y + S.boxLo.y, S.origin.y + S.boxHi.y, steps + 1); }
}

// Reactions on host bodies and marks in soft ground are merged in a fixed order, so threads cannot change them.
void Sim::moveBodies() {
  Soil& G = world.soil; if (G.used >= G.tile.n - 64) for (const Slot& s : slots) if (s.v && s.v->nSoil) { keepRuts(); break; }
  for (Slot& s : slots) if (s.v && s.v->nSoil) { G.apply(s.v->soil.d, s.v->nSoil, steps + 1); s.v->nSoil = 0; }
  for (Slot& s : slots) if (s.v) { for (int i = 0; i < s.v->nPush; ++i) { const BodyPush& p = s.v->push[i]; Body& b = world.bodies[p.body]; b.impulse += p.f; b.angImpulse += p.t; } s.v->nPush = 0; }
  for (Body& b : world.bodies) { b.stirred = 0; if (b.alive) { b.pos += b.vel * (float)dt; b.rot = integrate(b.rot, b.ang * (float)dt); } }
}

void Sim::stepOnce(bool begins, bool ends) {
  if (steps % airEvery() == 0) blow();
  if (world.changed) for (Slot& s : slots) if (s.v) s.v->s->quiet = 0; world.changed = false;
  for (int i = 0; i < slots.n; ++i) member.d[i] = i;
  stepCars(member.d, slots.n, 0, 0, steps, begins, ends, true); moveBodies(); time += dt; ++steps;
}

// Crowds: cars that could touch each other or the same moving body within so many steps. Nothing on a car can end up faster than
// a few times the fastest part around, so a car stays within this distance of where it is now. Crowd 0 holds the cars that a moving
// body can reach; it may be empty. The time goes on for 4 more steps, as far as calm() looks ahead. Returns the size of the largest crowd.
int Sim::findCrowds(int nSteps) {
  const int n = slots.n; const double T = (nSteps + 4) * dt; spans.n = 0; float top = 0; int32_t* up = crowdOf.d; for (int i = 0; i < n; ++i) up[i] = i;
  for (int i = 0; i < n; ++i) if (const Vehicle* v = slots[i].v) top = maxf(top, v->fastest());
  auto root = [&](int i) { while (up[i] != i) i = up[i]; return i; }; auto join = [&](int a, int b) { a = root(a); b = root(b); up[maxi(a, b)] = mini(a, b); };
  for (int i = 0; i < n; ++i) if (const Vehicle* v = slots[i].v) {
    const VehicleState& S = *v->s; const double r = 0.3 + T * (S.asleep ? 0.0 : 30.0 + 2 * v->fastest() + top);
    spans.d[spans.n++] = {S.origin.x + S.boxLo.x - r, S.origin.x + S.boxHi.x + r, S.origin.y + S.boxLo.y - r, S.origin.y + S.boxHi.y + r, S.origin.z + S.boxLo.z - r, S.origin.z + S.boxHi.z + r, i};
  }
  int reached = -1;                                         // a car that a body can reach, or that may mark soft ground; all others like it join it
  for (const Body& b : world.bodies) if (b.alive || b.stirred) {
    const double r = len(b.half) + 1.5 + 2 * T * len(b.vel); for (int i = 0; i < spans.n; ++i) { const Span& s = spans.d[i]; if (s.x0 < b.pos.x + r && s.x1 > b.pos.x - r && s.y0 < b.pos.y + r && s.y1 > b.pos.y - r && s.z0 < b.pos.z + r && s.z1 > b.pos.z - r) { if (reached < 0) reached = s.slot; else join(reached, s.slot); } }
  }
  for (int i = 0; i < spans.n; ++i) if (const Span& s = spans.d[i]; !slots[s.slot].v->s->asleep && world.softIn(s.x0, s.x1, s.y0, s.y1)) { if (reached < 0) reached = s.slot; else join(reached, s.slot); }
  for (int i = 1; i < spans.n; ++i) { const Span s = spans.d[i]; int j = i; for (; j > 0 && spans.d[j - 1].x0 > s.x0; --j) spans.d[j] = spans.d[j - 1]; spans.d[j] = s; }
  for (int i = 0; i < spans.n; ++i) for (int j = i + 1; j < spans.n && spans.d[j].x0 < spans.d[i].x1; ++j) { const Span &a = spans.d[i], &b = spans.d[j]; if (a.y0 < b.y1 && a.y1 > b.y0 && a.z0 < b.z1 && a.z1 > b.z0) join(a.slot, b.slot); }
  for (int i = 0; i < n; ++i) if (const Vehicle* v = slots[i].v; v && v->s->towedBy) join(i, v->s->towedBy - 1);
  const int moved = reached < 0 ? -1 : root(reached); int32_t* place = near_.d; for (int i = 0; i < n; ++i) place[i] = 0;
  for (int i = 0; i < n; ++i) { up[i] = slots[i].v ? root(i) : -1; if (up[i] >= 0) ++place[up[i]]; }      // roots come first, so all point straight at theirs
  int most = 0, k = 0; crowds = 0; auto next = [&](int i) { const int size = i < 0 ? 0 : place[i]; crowd.d[crowds++] = k; if (i >= 0) place[i] = k; k += size; return size; };
  next(moved); for (int i = 0; i < n; ++i) if (up[i] == i && i != moved) most = maxi(most, next(i));
  crowd.d[crowds] = k; for (int i = 0; i < n; ++i) if (up[i] >= 0) member.d[place[up[i]]++] = i;
  return most;
}

// Poses are interpolated over the last step, or over the whole stretch.
static bool begins(int i, int n, bool whole) { return i == (whole ? 0 : n - 1); }
static bool ends(int i, int n, bool whole) { return i >= (whole ? n - 1 : n - 2); }

// Steps every crowd through a stretch of steps by itself. That keeps the data of a car in the cache, and threads meet once per
// stretch. It gives exactly the result of stepOnce() repeated, however the steps are divided up.
void Sim::run(int n, bool whole) {
  for (int done = 0; done < n;) {
    const int left = (int)(airEvery() - steps % airEvery()); int k = mini(n - done, left); const int most = jobs.run ? maxi(4, slots.n / 8) : slots.n;      // a big crowd shares its work out better step by step
    while (k > 1 && findCrowds(k) > most) k /= 2;
    if (k == 1) { stepOnce(begins(done, n, whole), ends(done, n, whole)); ++done; continue; }
    if (steps % airEvery() == 0) blow();
    if (world.changed) for (Slot& s : slots) if (s.v) s.v->s->quiet = 0; world.changed = false;
    struct Ctx { Sim& S; int k, done, n; bool whole; uint64_t from; } c{*this, k, done, n, whole, steps};
    jobs.each(crowds - 1, [](void* p, int g) { Ctx& c = *(Ctx*)p; Sim& S = c.S; const int at = S.crowd.d[g + 1]; for (int i = c.done; i < c.done + c.k; ++i) S.stepCars(S.member.d + at, S.crowd.d[g + 2] - at, at, g + 1, c.from + (uint64_t)(i - c.done), begins(i, c.n, c.whole), ends(i, c.n, c.whole), false); }, &c);
    for (int i = 0; i < k; ++i, ++done) { if (crowd.d[1]) stepCars(member.d, crowd.d[1], 0, 0, steps, begins(done, n, whole), ends(done, n, whole), true); moveBodies(); time += dt; ++steps; }
  }
}

int Sim::advance(float frame) {
  if (!(frame > 0)) return 0;
  acc += frame; int n = (int)(acc / dt);
  if (n > maxSteps) { n = maxSteps; acc = n * dt; }
  run(n); acc = acc > n * dt ? acc - n * dt : 0; alpha = clampf((float)(acc / dt), 0, 1);
  return n;
}

uint64_t Sim::hash() const {
  Hash h; h.d(time);
  for (const Slot& s : slots) if (s.v) { uint64_t x = s.v->hash(); h.u32((uint32_t)x); h.u32((uint32_t)(x >> 32)); }
  for (const Body& b : world.bodies) if (b.alive) { h.v(b.impulse); h.v(b.angImpulse); }
  if (world.soil.used) { h.u32((uint32_t)world.soil.sum); h.u32((uint32_t)(world.soil.sum >> 32)); }
  return h.h;
}

namespace { struct SnapHead { uint32_t magic, vehicles, bodies, ruts; double time; uint64_t steps; double acc; float alpha, pad2; }; constexpr uint32_t kMagic = 0x53484e32;
constexpr size_t kExtra = 2 * sizeof(PoseSample) + sizeof(Controls) + sizeof(Assists) + 8; }
size_t Sim::snapshotSize() const {
  size_t n = sizeof(SnapHead) + sizeof(Body) * (size_t)world.bodies.n + sizeof(SoilTile) * (size_t)world.soil.used;
  for (const Slot& s : slots) n += 8 + (s.v ? s.v->blobSize + kExtra : 0);
  return n;
}
void Sim::save(void* out) const {
  char* p = (char*)out; auto put = [&](const void* d, size_t n) { if (n) std::memcpy(p, d, n); p += n; };
  SnapHead h{kMagic, (uint32_t)slots.n, (uint32_t)world.bodies.n, (uint32_t)world.soil.used, time, steps, acc, alpha, 0}; put(&h, sizeof h);
  put(world.bodies.d, sizeof(Body) * (size_t)world.bodies.n);
  for (const Slot& s : slots) { uint64_t n = s.v ? s.v->blobSize : 0; put(&n, 8); if (s.v) { put(s.v->blob, n); put(&s.prev, sizeof s.prev); put(&s.cur, sizeof s.cur); put(&s.v->controls, sizeof(Controls)); put(&s.v->assists, sizeof(Assists)); const int64_t detail = s.v->detail; put(&detail, 8); } }
  put(world.soil.tile.d, sizeof(SoilTile) * (size_t)world.soil.used);
}
bool Sim::restore(const void* in, size_t size) {
  if (size < sizeof(SnapHead)) return false;
  const char* p = (const char*)in; auto take = [&](void* d, size_t n) { if (n) std::memcpy(d, p, n); p += n; };
  SnapHead h; take(&h, sizeof h);
  Soil& G = world.soil; if (h.magic != kMagic || (int)h.vehicles != slots.n || (int)h.bodies != world.bodies.n || h.ruts > (uint32_t)G.tile.n) return false;
  if (size != snapshotSize() + sizeof(SoilTile) * (size_t)h.ruts - sizeof(SoilTile) * (size_t)G.used) return false;                // check before touching anything
  const char* q = p + sizeof(Body) * (size_t)world.bodies.n;
  for (Slot& s : slots) { uint64_t n; std::memcpy(&n, q, 8); if (n != (s.v ? s.v->blobSize : 0)) return false; q += 8 + (n ? n + kExtra : 0); }
  take(world.bodies.d, sizeof(Body) * (size_t)world.bodies.n);
  for (Slot& s : slots) { uint64_t n; take(&n, 8); if (s.v) { take(s.v->blob, n); take(&s.prev, sizeof s.prev); take(&s.cur, sizeof s.cur); take(&s.v->controls, sizeof(Controls)); take(&s.v->assists, sizeof(Assists)); int64_t detail; take(&detail, 8); s.v->detail = (int)detail; s.v->restored(); const PoseSample a = s.prev, b = s.cur; sample(s); keep(s); s.prev = a; s.cur = b; } }
  G.used = (int)h.ruts; take(G.tile.d, sizeof(SoilTile) * (size_t)G.used); if (G.tile.n) G.relink();
  time = h.time; steps = h.steps; acc = h.acc; alpha = h.alpha;
  return true;
}

}  // namespace sh
