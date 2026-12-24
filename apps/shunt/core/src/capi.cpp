// The C interface: argument checks and copies, nothing else.
#include <shunt/shunt.h>
#include <cstdlib>
#include <cstdio>
#include "sim.h"
#include "tracks.h"
#include "bodykit.h"
#include "fit.h"
#include "reader.h"

namespace sh { int membersOf(const Vehicle& v, sh_member* out, int capacity); }      // members.cpp
using namespace sh;

struct sh_world { Allocator al; Sim* sim; };
struct sh_fit { Allocator al; Fit f; explicit sh_fit(const Allocator& a) : al(a), f(&al) {} };
struct sh_vehicle_type {
  Allocator al; Model model; int style = 0, users = 0;
  BodyMesh body, shoe; BodyMesh* wheel[SH_MAX_WHEELS] = {};        // one wheel mesh per tire definition
  explicit sh_vehicle_type(const Allocator& a) : al(a), model(a), body(&al), shoe(&al) {}
  ~sh_vehicle_type() { for (BodyMesh* w : wheel) destroy(al, w); }
};

namespace {
void* stdAlloc(size_t n, size_t a, void*) {
#if defined(_WIN32)
  return _aligned_malloc(n, a < 16 ? 16 : a);
#else
  void* p = nullptr; return posix_memalign(&p, a < 16 ? 16 : a, n) ? nullptr : p;
#endif
}
void stdFree(void* p, void*) {
#if defined(_WIN32)
  _aligned_free(p);
#else
  std::free(p);
#endif
}
d3 D(const double* p) { return p ? d3{p[0], p[1], p[2]} : d3{0, 0, 0}; }
v3 V(const float* p) { return p ? v3{p[0], p[1], p[2]} : v3{0, 0, 0}; }
quat Q(const float* p) { return p ? qnorm(quat{p[0], p[1], p[2], p[3]}) : quat{}; }
void out(float* o, v3 v) { o[0] = v.x; o[1] = v.y; o[2] = v.z; }
void out(sh_transform& o, d3 p, quat q) { o.position[0] = p.x; o.position[1] = p.y; o.position[2] = p.z; o.rotation[0] = q.x; o.rotation[1] = q.y; o.rotation[2] = q.z; o.rotation[3] = q.w; }
d3 mix(d3 a, d3 b, float t) { return a + (b - a) * (double)t; }
}  // namespace

extern "C" {

uint32_t sh_abi_version(void) { return SH_ABI_VERSION; }

sh_world* sh_world_create(const sh_world_desc* d) {
  Allocator al; al.alloc = stdAlloc; al.free = stdFree;
  if (d && d->allocator.alloc && d->allocator.free) { al.alloc = d->allocator.alloc; al.free = d->allocator.free; al.user = d->allocator.user; }
  float hz = d && d->step_hz > 0 ? clampf(d->step_hz, 60, 4000) : 400;
  sh_world* w = create<sh_world>(al); w->al = al; w->sim = create<Sim>(al, al, hz);
  if (d) { w->sim->jobs.run = d->jobs.run; w->sim->jobs.user = d->jobs.user; if (d->max_steps_per_frame > 0) w->sim->maxSteps = d->max_steps_per_frame; if (d->max_vehicles > 0) w->sim->maxVehicles = d->max_vehicles; if (d->rut_area > 0) w->sim->world.soilTiles = d->rut_area; }
  return w;
}
void sh_world_destroy(sh_world* w) { if (!w) return; Allocator al = w->al; destroy(al, w->sim); destroy(al, w); }
void sh_world_set_gravity(sh_world* w, float x, float y, float z) { World& W = w->sim->world; W.changed |= W.gravity.x != x || W.gravity.y != y || W.gravity.z != z; W.gravity = {x, y, z}; }
void sh_world_set_air(sh_world* w, float x, float y, float z, float density, float t) { World& W = w->sim->world; W.wind = {x, y, z}; W.airDensity = density; W.ambientC = t; }

static_assert(sizeof(sh_surface) == sizeof(Surface) && (int)SH_USER_SURFACE == (int)kRumble + 1 && (int)SH_SURFACE_COUNT == (int)kSurfaceCount);
int sh_world_get_surface(const sh_world* w, int id, sh_surface* o) { if (id < 0 || id >= kSurfaceCount) return 0; std::memcpy(o, &w->sim->world.surfaces[id], sizeof *o); return 1; }
int sh_world_set_surface(sh_world* w, int id, const sh_surface* in) {
  if (id < 0 || id >= kSurfaceCount) return 0;
  const auto within = [](float x, float lo, float hi) { return x >= lo && x <= hi; };      // no for NaN
  const float rest[] = {in->grip, in->slide, in->rolling, in->roughness, in->roughness_length, in->water_depth, in->kc, in->kphi, in->n, in->cohesion, in->tan_phi, in->shear_k, in->density, in->depth}; for (float x : rest) if (!within(x, 0, 1e9f)) return 0;
  if (in->grip > 10 || in->slide > 1.5f || (in->roughness > 0 && in->roughness_length < 0.01f)) return 0;
  if ((in->kc > 0 || in->kphi > 0) && !(within(in->n, 0.05f, 3) && in->shear_k >= 1e-4f && in->density >= 1)) return 0;
  std::memcpy((void*)&w->sim->world.surfaces[id], in, sizeof *in); w->sim->world.changed = true; w->sim->world.findSoft(); return 1;
}

int sh_world_get_ruts(const sh_world* w, uint64_t since, int* next, sh_rut_tile* o, int max) {
  const Soil& G = w->sim->world.soil; int n = 0, k = next ? maxi(*next, 0) : 0;
  for (; k < G.used && n < max; ++k) if (const SoilTile& t = G.tile[k]; t.last > since) { if (o) { o[n].x = t.x; o[n].y = t.y; for (int i = 0; i < 256; ++i) o[n].depth[i] = t.c[i].w; } ++n; }
  if (next) *next = k < G.used ? k : -1; return n;
}
int sh_world_read_ruts(const sh_world* w, int i0, int j0, int nx, int ny, float* o) {
  const Soil& G = w->sim->world.soil; int n = 0; if (nx <= 0 || ny <= 0) return 0;
  std::memset(o, 0, sizeof(float) * (size_t)nx * (size_t)ny); if (!G.used) return 0;
  for (int y = j0 >> 4; y <= (j0 + ny - 1) >> 4; ++y) for (int x = i0 >> 4; x <= (i0 + nx - 1) >> 4; ++x) if (const SoilTile* t = G.find(x, y)) {
    const int a = maxi(16 * x, i0), b = mini(16 * x + 16, i0 + nx); ++n;
    for (int j = maxi(16 * y, j0); j < mini(16 * y + 16, j0 + ny); ++j) for (int i = a; i < b; ++i) o[(size_t)(j - j0) * nx + (i - i0)] = t->c[(j & 15) * 16 + (i & 15)].w;
  }
  return n;
}
float sh_world_rut_depth(const sh_world* w, double x, double y) { return (float)w->sim->world.soil.depth(x, y); }
void sh_world_clear_ruts(sh_world* w) { World& W = w->sim->world; W.soil.clear(); W.changed = true; }

int sh_world_add_mesh(sh_world* w, const double o[3], const float* v, int nv, const int32_t* idx, int nt, const uint8_t* s, int def) {
  if (!v || !idx || nv < 3 || nt < 1) return -1;
  for (int i = 0; i < 3 * nt; ++i) if (idx[i] < 0 || idx[i] >= nv) return -1;
  return w->sim->world.addMesh(D(o), v, nv, idx, nt, s, def);
}
int sh_world_add_heightfield(sh_world* w, const double o[3], int nx, int ny, float cell, const float* h, const uint8_t* s, int def) {
  if (!h || nx < 2 || ny < 2 || !(cell > 0)) return -1;
  return w->sim->world.addField(D(o), nx, ny, cell, h, s, def);
}

int sh_world_remove_mesh(sh_world* w, int id) { return w->sim->world.removeMesh(id); }
int sh_world_remove_heightfield(sh_world* w, int id) { return w->sim->world.removeField(id); }

int sh_world_add_body(sh_world* w, const sh_body_desc* d) {
  Body b; b.alive = 1; b.shape = d->shape; b.half = V(d->half); b.mu = d->friction; b.surface = d->surface;
  v3 h = b.half;
  if (d->mass > 0) {
    b.invMass = 1 / d->mass; float m = d->mass; v3 I;
    if (d->shape == SH_SPHERE) { float i = 0.4f * m * h.x * h.x; I = {i, i, i}; }
    else if (d->shape == SH_CYLINDER) { float i = m * (3 * h.x * h.x + 4 * h.z * h.z) / 12; I = {i, i, 0.5f * m * h.x * h.x}; }
    else I = {m * (h.y * h.y + h.z * h.z) / 3, m * (h.x * h.x + h.z * h.z) / 3, m * (h.x * h.x + h.y * h.y) / 3};
    b.invInertia = {1 / I.x, 1 / I.y, 1 / I.z};
  }
  return w->sim->world.addBody(b);
}
static Body* bodyOf(sh_world* w, int id) { auto& B = w->sim->world.bodies; return id >= 0 && id < B.n && B[id].alive ? &B[id] : nullptr; }
void sh_world_remove_body(sh_world* w, int id) { if (Body* b = bodyOf(w, id)) { b->alive = 0; b->stirred = 1; } }
void sh_world_set_body(sh_world* w, int id, const double p[3], const float q[4], const float v[3], const float a[3]) {
  if (Body* b = bodyOf(w, id)) {
    const d3 was = b->pos; const quat r = b->rot; b->pos = D(p); b->rot = Q(q); b->vel = V(v); b->ang = V(a);
    if (len2(tof(b->pos - was)) > 1e-10f || absf(r.x * b->rot.x + r.y * b->rot.y + r.z * b->rot.z + r.w * b->rot.w) < 1 - 1e-6f) b->stirred = 1;
  }
}
void sh_world_take_body_impulse(sh_world* w, int id, float i[3], float a[3]) {
  out(i, {0, 0, 0}); out(a, {0, 0, 0});
  if (Body* b = bodyOf(w, id)) { out(i, b->impulse); out(a, b->angImpulse); b->impulse = b->angImpulse = {0, 0, 0}; }
}

sh_vehicle_type* sh_vehicle_type_create(sh_world* w, const char* json, size_t len, char* errors, size_t cap) {
  char local[4096]; if (!errors || cap < 2) { errors = local; cap = sizeof local; }
  errors[0] = 0; ErrorList e{errors, (int)cap}; Spec s; Doc doc(w->al);
  if (!parseSpec(w->al, json, len, s, e, &doc)) return nullptr;
  sh_vehicle_type* t = create<sh_vehicle_type>(w->al, w->al); t->style = s.style;
  if (!generateModel(s, t->model, e)) { destroy(w->al, t); return nullptr; }
  generateBody(s, t->model, t->body);
  for (int i = 0; i < t->model.wheels.n; ++i) { int k = t->model.wheels[i].tire; if (!t->wheel[k]) { t->wheel[k] = create<BodyMesh>(w->al, &t->al); generateWheel(s, t->model.tires[k], t->model.wheels[i].axle, *t->wheel[k]); } }
  if (t->model.belt.shoes) { Out o{t->shoe}; shoeMesh(s, o); finishBody(t->shoe); }
  return t;
}
size_t sh_vehicle_describe(sh_world* w, const char* json, size_t len, char* out, size_t size, char* errors, size_t cap) {
  char local[4096]; if (!errors || cap < 2) { errors = local; cap = sizeof local; }
  errors[0] = 0; if (out && size) out[0] = 0; ErrorList e{errors, (int)cap}; Spec s; Doc doc(w->al); doc.write = true; doc.out = out; doc.cap = out ? size : 0; Model* m = create<Model>(w->al, w->al);
  const bool ok = parseSpec(w->al, json, len, s, e, &doc) && generateModel(s, *m, e); destroy(w->al, m); return ok ? doc.len : 0;
}
void sh_vehicle_type_destroy(sh_world* w, sh_vehicle_type* t) { if (t) destroy(w->al, t); }

void sh_vehicle_type_info(const sh_vehicle_type* t, sh_vehicle_info* o) {
  const Model& m = t->model; std::memset(o, 0, sizeof *o);
  std::snprintf(o->name, sizeof o->name, "%s", m.name); o->wheels = m.wheels.n; o->steered_axles = m.steerAxles; o->gears = m.pt.box.gears;
  o->mass = m.totalMass; o->wheelbase = m.wheelbase; v3 d = m.boundsHi - m.boundsLo; o->length = d.x; o->width = d.y; o->height = d.z;
  out(o->bounds_min, m.boundsLo); out(o->bounds_max, m.boundsHi);
  v3 c = m.com * m.mass; for (auto& k : m.carriers) c += k.x * k.mass; out(o->centre_of_mass, c * (1 / m.totalMass));
  o->redline = m.pt.engine.redline; o->idle = m.pt.engine.idle; o->steer_lock = m.driver.steerLock; o->steering_ratio = m.driver.steerRatio;
  for (int i = 0; i < m.wheels.n; ++i) { const TireDef& r = m.tires[m.wheels[i].tire]; o->wheel_radius[i] = r.R0; o->wheel_width[i] = r.width; o->rim_radius[i] = r.rimR; out(o->wheel_position[i], m.carriers[m.wheels[i].carrier].x + m.wheels[i].r); }
  o->engine_kind = m.pt.engine.kind; o->gearbox_kind = m.pt.box.kind; o->style = t->style;
}

static_assert(sizeof(sh_mesh_part) == sizeof(BodyPart));
static void meshOut(const BodyMesh& b, sh_mesh* o) { *o = {&b.pos.d->x, &b.nrm.d->x, b.uv.d, b.idx.d, (const sh_mesh_part*)b.part.d, b.pos.n, b.idx.n, b.part.n}; }
void sh_vehicle_type_body_mesh(const sh_vehicle_type* t, sh_mesh* o) { meshOut(t->body, o); }
void sh_vehicle_type_wheel_mesh(const sh_vehicle_type* t, int i, sh_mesh* o) { std::memset(o, 0, sizeof *o); if (i >= 0 && i < t->model.wheels.n) meshOut(*t->wheel[t->model.wheels[i].tire], o); }

void sh_vehicle_type_shoe_mesh(const sh_vehicle_type* t, sh_mesh* o) { meshOut(t->shoe, o); }

sh_fit* sh_fit_body(sh_world* w, const sh_vehicle_type* t, int axes) { sh_fit* f = create<sh_fit>(w->al, w->al); fitMesh(t->model, t->body, axes, f->f); return f; }
sh_fit* sh_fit_mesh(sh_world* w, const sh_vehicle_type* t, int axes, const float* p, int nv, const int32_t* idx, int nt, const int32_t* panels) {
  if (!t || !p || !idx || nv < 3 || nt < 1) return nullptr;
  for (int i = 0; i < 3 * nt; ++i) if (idx[i] < 0 || idx[i] >= nv) return nullptr;
  if (panels) for (int i = 0; i < nv; ++i) if (panels[i] >= kPanelCount) return nullptr;
  Array<v3> at(&w->al); at.resize(nv); const float k = axes == SH_AXES_UNREAL ? 0.01f : 1.0f; for (int i = 0; i < nv; ++i) at[i] = V(p + 3 * i) * k;
  sh_fit* f = create<sh_fit>(w->al, w->al); fitMesh(t->model, t->body, at.d, nv, idx, nt, panels, axes, f->f); return f;
}
void sh_fit_destroy(sh_world* w, sh_fit* f) { if (f) destroy(w->al, f); }

int sh_vehicle_deform(const sh_world* w, int id, sh_fit* fit, float blend, float* p, float* n, int32_t* idx) {
  const Vehicle* v = w->sim->get(id); if (!v || !fit || fit->f.m != v->m) return 0;
  Fit& f = fit->f; const bool changed = w->sim->deform(id, f, blend < 0 ? w->sim->alpha : minf(blend, 1.0f)); const int nv = f.pos.n, axes = f.axes; const float k = axes == SH_AXES_UNREAL ? 100.0f : 1.0f;
  if (p) for (int i = 0; i < nv; ++i) out(p + 3 * i, toAxes(axes, f.out[i]) * k);
  if (n) for (int i = 0; i < nv; ++i) out(n + 3 * i, toAxes(axes, f.normal[i]));
  if (idx) { const bool flip = turned(axes); for (int t = 0; t < f.torn.n; ++t) { const int a = f.idx[3 * t], b = f.idx[3 * t + 1], c = f.idx[3 * t + 2]; int32_t* o = idx + 3 * t; o[0] = a; o[1] = f.torn[t] ? a : flip ? c : b; o[2] = f.torn[t] ? a : flip ? b : c; } }
  return changed;
}

uint32_t sh_fit_moves(const sh_fit* f) { return f ? f->f.moves : 0; }
void sh_fit_get_wear(const sh_fit* f, float* o) { if (f && o) for (int i = 0; i < f->f.worn.n; ++i) o[i] = f->f.worn[i]; }

void sh_vehicle_get_damage(const sh_world* w, int id, sh_damage* o) {
  static_assert((int)SH_PANEL_COUNT == (int)kPanelCount); std::memset(o, 0, sizeof *o); const Vehicle* v = w->sim->get(id); if (!v) return;
  const VehicleState& s = *v->s; if (s.shape) for (int i = kBonnet; i <= kBumperR; ++i) o->panel[i] = (uint8_t)v->panelState(i);
  for (int i = kWindscreen; i <= kTaillightR; ++i) o->panel[i] = s.glass >> i & 1;
  o->energy = (float)s.crashEnergy; o->radiator = s.hole; o->coolant = s.pt.eng.coolantMass; o->engine = s.pt.eng.health; o->shafts = s.pt.cut; o->drag_area = s.air.drag;
  for (int i = 0; i < v->m->wheels.n; ++i) { if (v->carrierLoose(v->m->wheels[i].carrier)) o->wheels |= 1u << i; if (v->tire[i].flags & kPuncture) o->tires |= 1u << i; }
}

int sh_vehicle_get_members(const sh_world* w, int id, sh_member* o, int capacity) { const Vehicle* v = w->sim->get(id); return v ? membersOf(*v, o, capacity) : 0; }

int sh_vehicle_create(sh_world* w, const sh_vehicle_type* t, const double p[3], const float q[4]) { return t ? w->sim->add(&t->model, D(p), Q(q)) : -1; }
void sh_vehicle_destroy(sh_world* w, int id) { w->sim->remove(id); }
void sh_vehicle_place(sh_world* w, int id, const double p[3], const float q[4], const float v[3]) { if (w->sim->get(id)) w->sim->place(id, D(p), Q(q), V(v)); }

int sh_vehicle_hitch(sh_world* w, int front, int rear, int bring) { return w->sim->hitch(front, rear, bring != 0); }
void sh_vehicle_unhitch(sh_world* w, int vehicle, int now) { w->sim->unhitch(vehicle, now != 0); }
void sh_vehicle_cut_tire(sh_world* w, int id, int wheel) { if (Vehicle* v = w->sim->get(id); v && wheel >= 0 && wheel < v->m->wheels.n) v->cutTire(wheel, true); }
void sh_vehicle_add_force(sh_world* w, int id, const float f[3], const double at[3]) {
  if (Vehicle* v = w->sim->get(id)) { const v3 F = V(f); if (!(len2(F) < 1e18f)) return; v->pushF += F; v->pushT += cross(tof(D(at) - v->s->origin) - v->s->chassis().p, F); }
}

void sh_vehicle_set_controls(sh_world* w, int id, const sh_controls* c) {
  Vehicle* v = w->sim->get(id); if (!v) return; Controls& k = v->controls;
  auto unit = [](float x, float lo) { return x >= lo && x <= 1 ? x : (x > 1 ? 1.0f : (x < lo ? lo : 0.0f)); };   // also turns NaN into 0
  k.steer = unit(c->steer, -1); k.throttle = unit(c->throttle, 0); k.brake = unit(c->brake, 0); k.handbrake = unit(c->handbrake, 0); k.clutch = unit(c->clutch, 0);
  k.gear = c->gear; k.device = c->device; k.ignition = c->ignition;
}
void sh_vehicle_set_detail(sh_world* w, int id, int level) { w->sim->setDetail(id, level); }
void sh_vehicle_set_assists(sh_world* w, int id, const sh_assists* a) {
  if (Vehicle* v = w->sim->get(id)) v->assists = {clampf(a->abs, 0, 1), clampf(a->traction, 0, 1), clampf(a->stability, 0, 1), clampf(a->steering, 0, 1), clampf(a->countersteer, 0, 1), a->auto_gears, a->auto_clutch, a->auto_reverse};
}

void sh_vehicle_get_state(const sh_world* w, int id, sh_vehicle_state* o) {
  std::memset(o, 0, sizeof *o);
  const Vehicle* v = w->sim->get(id); if (!v) return;
  const Slot& sl = w->sim->slots[id]; const float a = w->sim->alpha; const VehicleState& s = *v->s; const Model& m = *v->m; const Telemetry& T = s.tel;
  d3 p = mix(sl.prev.body, sl.cur.body, a); out(o->pose, p, nlerp(sl.prev.q, sl.cur.q, a));
  out(o->velocity, s.chassis().v); out(o->angular_velocity, s.chassis().w); v3 vb = unrotate(s.chassis().q, s.chassis().v); o->speed = vb.x;
  o->acceleration[0] = T.ax; o->acceleration[1] = T.ay; o->acceleration[2] = T.az;
  o->steer = s.drv.steer; o->steering_torque = T.steerTorque;
  const Powertrain& P = m.power;
  if (P.engine >= 0) o->engine_speed = s.pt.w[P.engine];
  o->engine_torque = s.pt.eng.crankTorque; o->engine_power = T.power; o->throttle = s.pt.eng.throttle; o->brake = s.drv.brake; o->clutch = s.pt.clutch; o->boost = s.pt.eng.boost;
  o->coolant_temp = s.pt.eng.coolant; o->engine_health = s.pt.eng.health; o->battery = s.pt.soc; o->gear = s.pt.gear;
  o->abs_active = s.drv.absActive; o->traction_active = s.drv.tcActive; o->stability_active = s.drv.escActive; o->engine_running = s.pt.eng.running > 0;
  o->shape = s.shape; o->moving_parts = v->nAwake > 0; for (int c = 1; c < kMaxClusters; ++c) o->moving_parts |= s.cl[c].alive;
  o->asleep = s.asleep != 0; if (s.asleep) o->moving_parts = 0;
  o->contact_force = T.contactForce; out(o->contact_point, tof(s.origin + T.contactPoint - p));
  o->towing = s.tows - 1; o->towed_by = s.towedBy - 1; if (s.towedBy) out(o->hitch_force, T.hitchForce); o->landing_gear = s.legs; o->moving_parts |= m.legs.n && s.legs > 0 && s.legs < 1;
  o->wheels = m.wheels.n;
  for (int i = 0; i < m.wheels.n; ++i) {
    sh_wheel_state& k = o->wheel[i]; const TireState& t = v->tire[i]; const TireDef& td = m.tires[m.wheels[i].tire];
    out(k.pose, mix(sl.prev.wheel[i], sl.cur.wheel[i], a), nlerp(sl.prev.wq[i], sl.cur.wq[i], a));
    k.load = T.Fz[i]; k.force_long = T.Fx[i]; k.force_lat = T.Fy[i]; k.aligning_torque = T.Mz[i]; k.slip_ratio = T.slipRatio[i]; k.slip_angle = T.slipAngle[i];
    k.slide_speed = std::sqrt(sq(T.slipX[i]) + sq(T.slipY[i])); k.slide_power = T.slidePower[i]; k.spin = s.pt.w[i]; k.suspension = T.compression[i];
    out(k.contact, tof(s.origin + T.patch[i] - p)); out(k.normal, T.patchN[i]);
    k.tread_temp = (t.Tsurf[0] + t.Tsurf[1] + t.Tsurf[2]) / 3; k.core_temp = t.Tcore; k.pressure = tirePressure(td, t, w->sim->world.ambientC); k.wear = (t.wear[0] + t.wear[1] + t.wear[2]) / 3; k.brake_temp = s.pt.brakeTemp[i];
    k.on_ground = T.onGround[i]; k.surface = T.surface[i]; k.flat = t.air < 0.3f ? t.flags & kDebeaded ? 2 : 1 : 0;
    const quat hub = nlerp(sl.prev.hub[i], sl.cur.hub[i], a); k.mount[0] = hub.x; k.mount[1] = hub.y; k.mount[2] = hub.z; k.mount[3] = hub.w;
  }
}

int sh_vehicle_get_shoes(const sh_world* w, int id, int side, float blend, sh_shoe* o, int room) {
  const Vehicle* v = w->sim->get(id); if (!v || !v->m->belt.shoes || side < 0 || side > 1) return 0; const BeltDef& B = v->m->belt; if (v->m->power.cutOff(v->s->pt, side)) return 0;
  if (!o || room <= 0) return B.shoes;
  const Slot& sl = w->sim->slots[id]; const float a = blend < 0 ? w->sim->alpha : minf(blend, 1.0f); const d3 at = mix(sl.prev.body, sl.cur.body, a); const quat q = nlerp(sl.prev.q, sl.cur.q, a); v3 hub[8]; const int n = mini(v->m->wheels.n / 2, 8);
  for (int i = 0; i < n; ++i) { const int k = 2 * i + side; hub[i] = unrotate(q, tof(mix(sl.prev.wheel[k], sl.cur.wheel[k], a) - at)); }
  const int d = 2 * B.sprocket + side; const quat turn = conj(q) * nlerp(sl.prev.wq[d], sl.cur.wq[d], a);
  ShoePose pose[128]; const int count = layShoes(B, hub, n, 2 * fatan2(turn.y, turn.w), pose, mini(room, 128)); for (int i = 0; i < count; ++i) { out(o[i].position, pose[i].p); o[i].rotation[0] = pose[i].q.x; o[i].rotation[1] = pose[i].q.y; o[i].rotation[2] = pose[i].q.z; o[i].rotation[3] = pose[i].q.w; }
  return count;
}

void sh_vehicle_get_energy(const sh_world* w, int id, sh_energy* o) {
  std::memset(o, 0, sizeof *o); const Vehicle* v = w->sim->get(id); if (!v) return;
  const Ledger& L = v->s->led; o->kinetic = v->kinetic(); o->potential = v->potential(w->sim->world.gravity); o->engine = L.engine; o->tire_slip = L.tireSlip; o->brakes = L.brake; o->dampers = L.damper;
  o->bushings = L.bushing; o->aero = L.aero; o->contact_friction = L.contactFriction; o->contact_damping = L.contactDamping; o->plastic = L.plastic; o->fracture = L.fracture;
}

static void pushed(sh_world* w) { for (Slot& s : w->sim->slots) if (s.v) s.v->pushF = s.v->pushT = {0, 0, 0}; }      // the forces of sh_vehicle_add_force() have been used up
int sh_world_step(sh_world* w, float s) { const int n = w->sim->advance(s); if (n) pushed(w); return n; }
void sh_world_step_fixed(sh_world* w, int n) { w->sim->run(n, true); w->sim->alpha = 1; if (n > 0) pushed(w); }
double sh_world_time(const sh_world* w) { return w->sim->time; }
uint64_t sh_world_steps(const sh_world* w) { return w->sim->steps; }
uint64_t sh_world_hash(const sh_world* w) { return w->sim->hash(); }
size_t sh_world_snapshot_size(const sh_world* w) { return w->sim->snapshotSize(); }
void sh_world_save(const sh_world* w, void* b) { w->sim->save(b); }
int sh_world_restore(sh_world* w, const void* b, size_t n) { return b && w->sim->restore(b, n); }
int sh_world_raycast(const sh_world* w, const double from[3], const float dir[3], float* f, float n[3], int* surf) {
  RayHit h; if (!w->sim->world.raycast(D(from), V(dir), h)) return 0;
  if (f) *f = h.t;
  if (n) out(n, h.n);
  if (surf) *surf = h.surface;
  return 1;
}

}  // extern "C"
