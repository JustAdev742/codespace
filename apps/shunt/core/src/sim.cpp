#include "sim.h"
#include "solve.h"

namespace sh {

int Sim::add(const Model* m, d3 p, quat q) {
  int id = -1; for (int i = 0; i < slots.n; ++i) if (!slots[i].v) { id = i; break; }
  if (id < 0) { if (slots.n >= maxVehicles) return -1; id = slots.n; slots.push(Slot{}); }
  slots[id].v = create<Vehicle>(al, al); slots[id].v->init(m); slots[id].v->slot = id;
  const size_t n = sizeof(NodePose) * (size_t)maxi(m->frame.nodes.n, 1); al.put(slots[id].shapePrev); slots[id].shapePrev = (NodePose*)al.get(2 * n, 16); slots[id].shapeCur = slots[id].shapePrev + maxi(m->frame.nodes.n, 1); place(id, p, q, {0, 0, 0});
  order.reserve(slots.n); first.reserve(slots.n + 1); near_.reserve(slots.n);
  return id;
}
void Sim::remove(int id) { if (get(id)) { destroy(al, slots[id].v); slots[id].v = nullptr; } }

void Sim::place(int id, d3 p, quat q, v3 v) {
  Slot& s = slots[id]; s.v->place(p, q, v); sample(s); keep(s);
}

void Sim::keep(Slot& s) const { s.prev = s.cur; s.bentPrev = s.bentCur; if (s.bentCur) std::memcpy((void*)s.shapePrev, s.shapeCur, sizeof(NodePose) * (size_t)s.v->m->frame.nodes.n); }

void Sim::sample(Slot& s) const {
  const Vehicle& v = *s.v; const Model& m = *v.m; PoseSample& o = s.cur;
  o.body = v.worldPoint({0, 0, 0}); o.q = v.s->chassis().q;
  for (int i = 0; i < m.wheels.n; ++i) {
    const WheelDef& w = m.wheels[i]; const BodyState& c = v.carrier[w.carrier];
    o.wheel[i] = v.s->origin + (c.p + rotate(c.q, w.r));
    // Local y is the axle; steering of kinematically steered wheels is in `axis`.
    v3 ax = v.wheelAxis(i); quat align = fromTo({0, 1, 0}, ax);
    o.wq[i] = c.q * align * fromAxisAngle({0, 1, 0}, v.s->spin[i]);
  }
  s.bentCur = v.s->shape != 0; if (!s.bentCur) return;
  const Structure& F = m.frame; const quat back = conj(o.q); const v3 at = tof(o.body - v.s->origin);
  for (int i = 0; i < F.nodes.n; ++i) { const BodyState b = v.nodeWorld(i); NodePose& p = s.shapeCur[i]; p.q = back * b.q; p.t = rotate(back, b.p - at) - rotate(p.q, F.nodes[i].x); }
}

// Sorts the cars into groups that may touch each other this step. Group g is order[first[g]] .. order[first[g + 1] - 1].
int Sim::groupCars() {
  const int n = slots.n; near_.n = n; for (int i = 0; i < n; ++i) near_[i] = i;
  auto up = [&](int i) { return slots[i].v && !slots[i].v->s->asleep; };
  auto root = [&](int i) { while (near_[i] != i) i = near_[i]; return i; };
  for (int i = 0; i < n; ++i) if (up(i)) for (int j = i + 1; j < n; ++j) if (up(j) && carsNear(*slots[i].v, *slots[j].v)) { const int a = root(i), b = root(j); near_[maxi(a, b)] = mini(a, b); }
  int g = 0; order.n = first.n = 0;
  for (int i = 0; i < n; ++i) if (up(i) && root(i) == i) { first.d[g++] = order.n; for (int j = i; j < n; ++j) if (up(j) && root(j) == i) order.d[order.n++] = slots[j].v; }
  first.d[g] = order.n; first.n = g + 1; return g;
}

bool Sim::deform(int id, Fit& fit, float t) const {
  const Slot& s = slots[id]; if (!s.bentCur) return fit.pose(nullptr, *s.v);
  NodePose p[BlockSys::kMaxN]; const int n = s.v->m->frame.nodes.n;
  for (int i = 0; i < n; ++i) if (!s.bentPrev || t >= 1) p[i] = s.shapeCur[i]; else {
    const NodePose &a = s.shapePrev[i], &b = s.shapeCur[i]; const v3 X = s.v->m->frame.nodes[i].x; p[i].q = nlerp(a.q, b.q, t);      // the node itself moves in a straight line
    p[i].t = lerp(a.t + rotate(a.q, X), b.t + rotate(b.q, X), t) - rotate(p[i].q, X);
  }
  return fit.pose(p, *s.v);
}

// Decides who sleeps through this step. A car at rest wakes when something that moves comes near it, and so does everyone leaning on it.
void Sim::rouse() {
  const int n = slots.n; bool any = false;
  for (Slot& s : slots) if (s.v) { VehicleState& S = *s.v->s; if (world.changed) S.quiet = 0; const bool rest = s.v->mayRest(); if (rest && !S.asleep) { s.v->fallAsleep(); sample(s); } S.asleep = rest; any |= rest; }
  world.changed = false;
  auto near = [&](const VehicleState& S, d3 lo, d3 hi) { const v3 a = tof(lo - S.origin), b = tof(hi - S.origin); return a.x < S.boxHi.x && b.x > S.boxLo.x && a.y < S.boxHi.y && b.y > S.boxLo.y && a.z < S.boxHi.z && b.z > S.boxLo.z; };
  if (any) for (const Body& b : world.bodies) if (b.stirred || (b.alive && len2(b.vel) + len2(b.ang) > 0)) {
    const float r = len(b.half) + 0.1f + 2 * (float)dt * len(b.vel); const v3 e{r, r, r}; for (Slot& s : slots) if (s.v && s.v->s->asleep && near(*s.v->s, b.pos + -e, b.pos + e)) s.v->s->asleep = 0;
  }
  for (bool more = any; more;) {
    more = false;
    for (int i = 0; i < n; ++i) if (slots[i].v && slots[i].v->s->asleep) for (int j = 0; j < n; ++j) if (slots[j].v && !slots[j].v->s->asleep) {
      const VehicleState& o = *slots[j].v->s; const float r = 0.1f + 4 * (float)dt * len(o.chassis().v); const v3 e{r, r, r};
      if (near(*slots[i].v->s, o.origin + (o.boxLo - e), o.origin + (o.boxHi + e))) { slots[i].v->s->asleep = 0; more = true; break; }
    }
  }
  for (Body& b : world.bodies) b.stirred = 0;
}

void Sim::stepOnce(bool first, bool last) {
  rouse();
  if (first) for (Slot& s : slots) if (s.v) keep(s);
  jobs.each(slots.n, [](void* c, int i) { Sim& S = *(Sim*)c; if (Vehicle* v = S.slots[i].v) { if (v->s->asleep) v->doze(S.world, (float)S.dt); else v->begin(S.world, (float)S.dt); } }, this);
  jobs.each(groupCars(), [](void* c, int g) { Sim& S = *(Sim*)c; stepGroup(S.world, S.order.d + S.first[g], S.first[g + 1] - S.first[g], (float)S.dt); }, this);
  if (last) jobs.each(slots.n, [](void* c, int i) { Sim& S = *(Sim*)c; if (S.slots[i].v && !S.slots[i].v->s->asleep) S.sample(S.slots[i]); }, this);
  // Reactions on host bodies are merged in a fixed order, so threads cannot change them.
  for (Slot& s : slots) if (s.v) { for (int i = 0; i < s.v->nPush; ++i) { const BodyPush& p = s.v->push[i]; Body& b = world.bodies[p.body]; b.impulse += p.f; b.angImpulse += p.t; } s.v->nPush = 0; }
  for (Body& b : world.bodies) if (b.alive) { b.pos += b.vel * (float)dt; b.rot = integrate(b.rot, b.ang * (float)dt); }
  time += dt; ++steps;
}

int Sim::advance(float frame) {
  if (!(frame > 0)) return 0;
  acc += frame; int n = (int)(acc / dt);
  if (n > maxSteps) { n = maxSteps; acc = n * dt; }
  for (int i = 0; i < n; ++i) stepOnce(i == n - 1, i >= n - 2);
  acc = acc > n * dt ? acc - n * dt : 0; alpha = clampf((float)(acc / dt), 0, 1);
  return n;
}

uint64_t Sim::hash() const {
  Hash h; h.d(time);
  for (const Slot& s : slots) if (s.v) { uint64_t x = s.v->hash(); h.u32((uint32_t)x); h.u32((uint32_t)(x >> 32)); }
  for (const Body& b : world.bodies) if (b.alive) { h.v(b.impulse); h.v(b.angImpulse); }
  return h.h;
}

namespace { struct SnapHead { uint32_t magic, vehicles, bodies, pad; double time; uint64_t steps; double acc; float alpha, pad2; }; constexpr uint32_t kMagic = 0x53484e31;
constexpr size_t kExtra = 2 * sizeof(PoseSample) + sizeof(Controls) + sizeof(Assists); }
size_t Sim::snapshotSize() const {
  size_t n = sizeof(SnapHead) + sizeof(Body) * (size_t)world.bodies.n;
  for (const Slot& s : slots) n += 8 + (s.v ? s.v->blobSize + kExtra : 0);
  return n;
}
void Sim::save(void* out) const {
  char* p = (char*)out; auto put = [&](const void* d, size_t n) { if (n) std::memcpy(p, d, n); p += n; };
  SnapHead h{kMagic, (uint32_t)slots.n, (uint32_t)world.bodies.n, 0, time, steps, acc, alpha, 0}; put(&h, sizeof h);
  put(world.bodies.d, sizeof(Body) * (size_t)world.bodies.n);
  for (const Slot& s : slots) { uint64_t n = s.v ? s.v->blobSize : 0; put(&n, 8); if (s.v) { put(s.v->blob, n); put(&s.prev, sizeof s.prev); put(&s.cur, sizeof s.cur); put(&s.v->controls, sizeof(Controls)); put(&s.v->assists, sizeof(Assists)); } }
}
bool Sim::restore(const void* in) {
  const char* p = (const char*)in; auto take = [&](void* d, size_t n) { if (n) std::memcpy(d, p, n); p += n; };
  SnapHead h; take(&h, sizeof h);
  if (h.magic != kMagic || (int)h.vehicles != slots.n || (int)h.bodies != world.bodies.n) return false;
  const char* q = p + sizeof(Body) * (size_t)world.bodies.n;               // check before touching anything
  for (Slot& s : slots) { uint64_t n; std::memcpy(&n, q, 8); if (n != (s.v ? s.v->blobSize : 0)) return false; q += 8 + (n ? n + kExtra : 0); }
  take(world.bodies.d, sizeof(Body) * (size_t)world.bodies.n);
  for (Slot& s : slots) { uint64_t n; take(&n, 8); if (s.v) { take(s.v->blob, n); take(&s.prev, sizeof s.prev); take(&s.cur, sizeof s.cur); take(&s.v->controls, sizeof(Controls)); take(&s.v->assists, sizeof(Assists)); s.v->restored(); const PoseSample a = s.prev, b = s.cur; sample(s); keep(s); s.prev = a; s.cur = b; } }
  time = h.time; steps = h.steps; acc = h.acc; alpha = h.alpha;
  return true;
}

}  // namespace sh
