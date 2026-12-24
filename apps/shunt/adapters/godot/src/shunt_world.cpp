#include "shunt_world.h"

#include <godot_cpp/classes/box_shape3d.hpp>
#include <godot_cpp/classes/camera3d.hpp>
#include <godot_cpp/classes/capsule_shape3d.hpp>
#include <godot_cpp/classes/collision_shape3d.hpp>
#include <godot_cpp/classes/concave_polygon_shape3d.hpp>
#include <godot_cpp/classes/convex_polygon_shape3d.hpp>
#include <godot_cpp/classes/cylinder_shape3d.hpp>
#include <godot_cpp/classes/engine.hpp>
#include <godot_cpp/classes/height_map_shape3d.hpp>
#include <godot_cpp/classes/mesh.hpp>
#include <godot_cpp/classes/physics_direct_space_state3d.hpp>
#include <godot_cpp/classes/physics_material.hpp>
#include <godot_cpp/classes/physics_server3d.hpp>
#include <godot_cpp/classes/physics_shape_query_parameters3d.hpp>
#include <godot_cpp/classes/project_settings.hpp>
#include <godot_cpp/classes/rigid_body3d.hpp>
#include <godot_cpp/classes/scene_tree.hpp>
#include <godot_cpp/classes/sphere_shape3d.hpp>
#include <godot_cpp/classes/static_body3d.hpp>
#include <godot_cpp/classes/time.hpp>
#include <godot_cpp/classes/viewport.hpp>
#include <godot_cpp/classes/window.hpp>
#include <godot_cpp/classes/worker_thread_pool.hpp>
#include <godot_cpp/classes/world3d.hpp>
#include <godot_cpp/classes/world_boundary_shape3d.hpp>

#include "axes.h"
#include "shunt_vehicle.h"

using namespace godot;

static const char *const kSurfaces[] = {"asphalt", "wet_asphalt", "concrete", "gravel", "dirt", "mud", "sand", "grass", "snow", "ice", "metal", "rumble"};

struct ShuntWorld::Triangles {
  LocalVector<float> at;                 // core axes, relative to the origin
  LocalVector<int32_t> index;
  LocalVector<uint8_t> surface;
  Vector3 origin;
  bool empty = true;

  // A triangle in Godot's world. Godot sees its front where the corners run clockwise, the core where they run the other way round.
  void add(const Vector3 &a, const Vector3 &b, const Vector3 &c, int kind) {
    if (empty) { origin = a; empty = false; }
    for (const Vector3 &p : {a, c, b}) {
      float v[3];
      shunt_axes::vector(p - origin, v);
      index.push_back(int32_t(at.size() / 3));
      for (float x : v) at.push_back(x);
    }
    surface.push_back(uint8_t(kind));
  }
  void outward(const Vector3 &a, const Vector3 &b, const Vector3 &c, const Vector3 &out, int kind) {      // whichever way round they are
    if ((b - a).cross(c - a).dot(out) > 0) add(a, c, b, kind); else add(a, b, c, kind);
  }
};

// ---- life ------------------------------------------------------------------------------------------------------------------

struct Job { void (*run)(void *, int); void *context; };
static void run_job(void *job, uint32_t index) { const Job *j = static_cast<Job *>(job); j->run(j->context, int(index)); }
static void run_jobs(void (*job)(void *, int), void *context, int count, void *) {
  if (count < 2) { for (int i = 0; i < count; ++i) job(context, i); return; }
  Job j{job, context};
  WorkerThreadPool *pool = WorkerThreadPool::get_singleton();
  pool->wait_for_group_task_completion(pool->add_native_group_task(run_job, &j, count, -1, true, "Shunt vehicles"));
}

ShuntWorld::ShuntWorld() {
  set_process_priority(100);      // after the scripts that decide what the vehicles do
  for (const char *name : kSurfaces) names.push_back(name);
}
ShuntWorld::~ShuntWorld() {
  if (!w) return;
  for (const KeyValue<String, sh_vehicle_type *> &t : types) sh_vehicle_type_destroy(w, t.value);
  sh_world_destroy(w);
}

ShuntWorld *ShuntWorld::of(Node *node) {
  SceneTree *tree = node->get_tree();
  Viewport *view = node->get_viewport();
  const TypedArray<Node> all = tree->get_nodes_in_group("shunt_world");
  for (int i = 0; i < all.size(); ++i) {
    ShuntWorld *world = Object::cast_to<ShuntWorld>(all[i]);
    if (world && world->get_viewport() == view && !world->is_queued_for_deletion()) return world;
  }
  static uint64_t made = 0;      // enters the tree at the end of the frame; until then other vehicles find it here
  if (ShuntWorld *world = made ? Object::cast_to<ShuntWorld>(ObjectDB::get_instance(made)) : nullptr; world && !world->is_inside_tree()) return world;
  Node *top = tree->get_current_scene();
  if (!top || top->get_viewport() != view) top = view;
  ShuntWorld *world = memnew(ShuntWorld);
  world->set_name("ShuntWorld");
  made = world->get_instance_id();
  top->call_deferred("add_child", world);
  world->_notification(NOTIFICATION_POST_ENTER_TREE);
  return world;
}

void ShuntWorld::_notification(int what) {
  if (Engine::get_singleton()->is_editor_hint()) return;
  switch (what) {
    case NOTIFICATION_POST_ENTER_TREE:
      if (w) break;
      {
        sh_world_desc desc = {};
        desc.jobs.run = run_jobs;
        desc.step_hz = float(step_rate);
        desc.max_vehicles = 256;
        desc.rut_area = rut_area;
        w = sh_world_create(&desc);
        ProjectSettings *settings = ProjectSettings::get_singleton();
        float g[3];
        shunt_axes::vector(Vector3(settings->get_setting("physics/3d/default_gravity_vector", Vector3(0, -1, 0))) * real_t(double(settings->get_setting("physics/3d/default_gravity", 9.8))), g);
        sh_world_set_gravity(w, g[0], g[1], g[2]);
      }
      add_to_group("shunt_world");
      break;
    case NOTIFICATION_ENTER_TREE:
      get_tree()->connect("node_added", callable_mp(this, &ShuntWorld::node_added));
      get_tree()->connect("node_removed", callable_mp(this, &ShuntWorld::node_removed));
      break;
    case NOTIFICATION_READY:
      set_process(true);
      set_physics_process(true);
      break;
    case NOTIFICATION_EXIT_TREE:
      get_tree()->disconnect("node_added", callable_mp(this, &ShuntWorld::node_added));
      get_tree()->disconnect("node_removed", callable_mp(this, &ShuntWorld::node_removed));
      break;
    case NOTIFICATION_PROCESS: step(get_process_delta_time()); break;
    case NOTIFICATION_PHYSICS_PROCESS: if (Engine::get_singleton()->get_physics_frames() % 6 == 0) find_bodies(); break;
    default: break;
  }
}

sh_vehicle_type *ShuntWorld::type_of(const String &json, String &errors) {
  if (sh_vehicle_type **known = types.getptr(json)) return *known;
  char text[4096] = "";
  const CharString utf8 = json.utf8();
  sh_vehicle_type *type = sh_vehicle_type_create(w, utf8.get_data(), size_t(utf8.length()), text, sizeof text);
  errors = String::utf8(text);
  if (type) types[json] = type;
  return type;
}

void ShuntWorld::add(ShuntVehicle *v) { vehicles.push_back(v); }
void ShuntWorld::remove(ShuntVehicle *v) { vehicles.erase(v); }

void ShuntWorld::step(double delta) {
  if (!w) return;
  if (!built) build_ground();
  for (const uint64_t id : waiting) if (Node3D *body = Object::cast_to<Node3D>(ObjectDB::get_instance(id)); body && body->is_inside_tree()) add_ground(body);
  waiting.clear();
  const uint64_t start = Time::get_singleton()->get_ticks_usec();
  const Camera3D *camera = get_viewport() ? get_viewport()->get_camera_3d() : nullptr;
  for (ShuntVehicle *v : vehicles) {
    const double far = camera ? camera->get_global_position().distance_to(v->get_global_position()) : 0;
    v->before_step(delta, far > traffic_distance ? SH_DETAIL_TRAFFIC : far > standard_distance ? SH_DETAIL_STANDARD : SH_DETAIL_FULL);
  }
  PhysicsServer3D *server = PhysicsServer3D::get_singleton();
  const real_t since_tick = real_t(Engine::get_singleton()->get_physics_interpolation_fraction() / Engine::get_singleton()->get_physics_ticks_per_second());
  for (const Moving &m : bodies) {
    PhysicsBody3D *body = Object::cast_to<PhysicsBody3D>(ObjectDB::get_instance(m.node));
    if (!body) continue;
    // The server knows how fast every kind of body moves, scripted ones too, and already counts the pushes of this frame. Bodies move at
    // physics ticks and vehicles in between as well, so a body is taken to where it is by now.
    Transform3D pose = body->get_global_transform();
    const Vector3 spin = server->body_get_state(body->get_rid(), PhysicsServer3D::BODY_STATE_ANGULAR_VELOCITY);
    Vector3 velocity = server->body_get_state(body->get_rid(), PhysicsServer3D::BODY_STATE_LINEAR_VELOCITY);
    if (!m.pushed && velocity.length() > 150) velocity = Vector3();      // was put somewhere else
    const RigidBody3D *rigid = Object::cast_to<RigidBody3D>(body);
    const Vector3 middle = rigid ? pose.xform(rigid->get_center_of_mass()) : pose.origin;
    pose = pose * m.shape;
    velocity += spin.cross(pose.origin - middle);
    pose.origin += velocity * since_tick;
    double p[3]; float q[4], v[3], o[3];
    shunt_axes::point(pose.origin, p); shunt_axes::rotation(pose.basis.get_rotation_quaternion(), q); shunt_axes::vector(velocity, v); shunt_axes::vector(spin, o);
    sh_world_set_body(w, m.id, p, q, v, o);
  }
  const uint64_t before = sh_world_steps(w);
  sh_world_step(w, float(delta));
  if (sh_world_get_ruts(w, before, nullptr, nullptr, 1) > 0) ++rut_version;
  for (const Moving &m : bodies) {
    float j[3], l[3];
    sh_world_take_body_impulse(w, m.id, j, l);
    RigidBody3D *rigid = Object::cast_to<RigidBody3D>(ObjectDB::get_instance(m.node));
    if (!rigid || !m.pushed || (j[0] == 0 && j[1] == 0 && j[2] == 0)) continue;
    rigid->apply_impulse(shunt_axes::vector(j), rigid->get_global_transform().xform(m.shape.origin) - rigid->get_global_position());
    rigid->apply_torque_impulse(shunt_axes::vector(l));
  }
  milliseconds = double(Time::get_singleton()->get_ticks_usec() - start) / 1000;
  // A script may take a vehicle away when it hears about its crash.
  const LocalVector<ShuntVehicle *> now(vehicles);
  for (ShuntVehicle *v : now) if (vehicles.find(v) >= 0) v->after_step();
}

void ShuntWorld::set_wind(const Vector3 &wind) { float v[3]; shunt_axes::vector(wind, v); if (w) sh_world_set_air(w, v[0], v[1], v[2], 1.204f, 20); }

PackedByteArray ShuntWorld::save_state() const { PackedByteArray out; if (w) { out.resize(int64_t(sh_world_snapshot_size(w))); sh_world_save(w, out.ptrw()); } return out; }
bool ShuntWorld::restore_state(const PackedByteArray &state) { ++rut_version; return w && sh_world_restore(w, state.ptr(), size_t(state.size())) == 1; }

// ---- kinds of ground, and ruts ----------------------------------------------------------------------------------------------------

struct SurfaceField { const char *name; float sh_surface::*value; };
static const SurfaceField kFields[] = {
  {"grip", &sh_surface::grip}, {"slide", &sh_surface::slide}, {"rolling", &sh_surface::rolling}, {"roughness", &sh_surface::roughness}, {"roughness_length", &sh_surface::roughness_length},
  {"water_depth", &sh_surface::water_depth}, {"kc", &sh_surface::kc}, {"kphi", &sh_surface::kphi}, {"n", &sh_surface::n}, {"cohesion", &sh_surface::cohesion},
  {"tan_phi", &sh_surface::tan_phi}, {"shear_k", &sh_surface::shear_k}, {"density", &sh_surface::density}, {"depth", &sh_surface::depth}};

bool ShuntWorld::set_surface(const String &name, const Dictionary &values, const String &like) {
  ERR_FAIL_COND_V_MSG(!w, false, "This ShuntWorld is not in the scene yet.");
  int64_t id = names.find(name);
  const int64_t from = like.is_empty() ? MAX(id, int64_t(0)) : names.find(like);
  ERR_FAIL_COND_V_MSG(from < 0, false, vformat("There is no surface \"%s\".", like));
  sh_surface s;
  sh_world_get_surface(w, int(from), &s);
  const Array keys = values.keys();
  for (int i = 0; i < keys.size(); ++i) {
    const SurfaceField *field = nullptr;
    for (const SurfaceField &f : kFields) if (String(keys[i]) == f.name) field = &f;
    ERR_FAIL_COND_V_MSG(!field, false, vformat("A surface has no value \"%s\". It has grip, slide, rolling, roughness, roughness_length, water_depth, kc, kphi, n, cohesion, tan_phi, shear_k, density and depth.", keys[i]));
    s.*(field->value) = float(double(values[keys[i]]));
  }
  if (id < 0) { ERR_FAIL_COND_V_MSG(names.size() >= SH_SURFACE_COUNT, false, "There are no more than 20 surfaces of your own."); id = names.size(); }
  ERR_FAIL_COND_V_MSG(sh_world_set_surface(w, int(id), &s) != 1, false, vformat("The values of \"%s\" cannot be used.", name));
  if (id == int64_t(names.size())) names.push_back(name);
  return true;
}

Dictionary ShuntWorld::get_surface(const String &name) const {
  Dictionary d;
  const int64_t id = names.find(name);
  sh_surface s;
  if (id < 0 || !w || sh_world_get_surface(w, int(id), &s) != 1) return d;
  for (const SurfaceField &f : kFields) d[f.name] = s.*f.value;
  return d;
}

double ShuntWorld::get_rut_depth(const Vector3 &at) const { double p[3]; shunt_axes::point(at, p); return w ? sh_world_rut_depth(w, p[0], p[1]) : 0; }
void ShuntWorld::clear_ruts() { ++rut_version; if (w) sh_world_clear_ruts(w); }

PackedFloat32Array ShuntWorld::read_ruts(int x, int z, int count_x, int count_z) const {
  PackedFloat32Array out;
  if (!w || count_x < 1 || count_z < 1) return out;
  LocalVector<float> cells;      // the core's x is our z, its y our x
  cells.resize(uint32_t(count_x) * count_z); out.resize(int64_t(count_x) * count_z);
  sh_world_read_ruts(w, z, x, count_z, count_x, cells.ptr());
  float *to = out.ptrw();
  for (int k = 0; k < count_z; ++k) for (int i = 0; i < count_x; ++i) *to++ = cells[uint32_t(i) * count_z + k];
  return out;
}

// ---- Godot's moving bodies ----------------------------------------------------------------------------------------------------

// Looks for bodies near the vehicles ten times a second. A box, a ball or a cylinder stands in for each shape.
void ShuntWorld::find_bodies() {
  if (!w) return;
  for (Moving &m : bodies) m.seen = false;
  for (ShuntVehicle *v : vehicles) {
    Ref<SphereShape3D> ball;
    ball.instantiate();
    ball->set_radius(15);
    Ref<PhysicsShapeQueryParameters3D> query;
    query.instantiate();
    query->set_shape(ball);
    query->set_transform(Transform3D(Basis(), v->get_global_position()));
    query->set_collision_mask(ground_mask);
    query->set_exclude(TypedArray<RID>::make(v->proxy()));
    PhysicsDirectSpaceState3D *space = v->get_world_3d()->get_direct_space_state();
    if (!space) continue;
    const TypedArray<Dictionary> hits = space->intersect_shape(query, 64);
    for (int i = 0; i < hits.size(); ++i) {
      const Dictionary hit = hits[i];
      PhysicsBody3D *body = Object::cast_to<PhysicsBody3D>(hit["collider"]);
      if (!body || is_ground(body) || body->has_meta("_shunt_proxy")) continue;
      bool known = false;
      for (Moving &m : bodies) if (m.node == body->get_instance_id()) known = m.seen = true;
      if (known) continue;
      RigidBody3D *rigid = Object::cast_to<RigidBody3D>(body);
      for (int c = 0; c < body->get_child_count(true); ++c) {      // every shape of it, those that a script or an extension made as well
        const CollisionShape3D *shape = Object::cast_to<CollisionShape3D>(body->get_child(c, true));
        if (!shape || shape->is_disabled() || shape->get_shape().is_null()) continue;
        const Ref<Shape3D> form = shape->get_shape();
        Vector3 half;
        sh_body_desc desc = {};
        desc.shape = SH_BOX;
        Transform3D at = shape->get_transform();
        if (const BoxShape3D *box = Object::cast_to<BoxShape3D>(*form)) half = box->get_size() / 2;
        else if (const SphereShape3D *sphere = Object::cast_to<SphereShape3D>(*form)) { desc.shape = SH_SPHERE; half = Vector3(1, 1, 1) * sphere->get_radius(); }
        else if (const CylinderShape3D *can = Object::cast_to<CylinderShape3D>(*form)) { desc.shape = SH_CYLINDER; half = Vector3(can->get_radius(), can->get_height() / 2, can->get_radius()); }
        else if (const CapsuleShape3D *pill = Object::cast_to<CapsuleShape3D>(*form)) { desc.shape = SH_CYLINDER; half = Vector3(pill->get_radius(), pill->get_height() / 2, pill->get_radius()); }
        else { const AABB box = form->get_debug_mesh()->get_aabb(); half = box.size / 2; at = at * Transform3D(Basis(), box.get_center()); }
        half *= body->get_global_transform().basis.get_scale().abs() * at.basis.get_scale().abs();
        desc.half[0] = float(half.z); desc.half[1] = float(half.x); desc.half[2] = float(half.y);      // the core's cylinder stands along its z, which is Godot's y
        if (desc.shape != SH_BOX) desc.half[0] = float(half.x);
        const bool pushed = rigid && !rigid->is_freeze_enabled();
        desc.mass = pushed ? float(rigid->get_mass()) : 0;
        Ref<PhysicsMaterial> material;      // of bodywork that rubs on it; without one it goes by the surface
        if (rigid) material = rigid->get_physics_material_override();
        else if (const StaticBody3D *still = Object::cast_to<StaticBody3D>(body)) material = still->get_physics_material_override();
        desc.friction = material.is_valid() ? float(material->get_friction()) : 0;
        desc.surface = surface_of(body);
        const int id = sh_world_add_body(w, &desc);
        if (id < 0) continue;
        bodies.push_back({body->get_instance_id(), id, at, pushed, true});
      }
      if (rigid) for (ShuntVehicle *other : vehicles) other->leave_to_core(rigid);
    }
  }
  for (int i = int(bodies.size()) - 1; i >= 0; --i)
    if (!bodies[i].seen || !ObjectDB::get_instance(bodies[i].node)) { sh_world_remove_body(w, bodies[i].id); bodies.remove_at_unordered(i); }
}

// ---- ground --------------------------------------------------------------------------------------------------------------------

bool ShuntWorld::is_ground(const Node *node) const {
  const StaticBody3D *body = Object::cast_to<StaticBody3D>(node);      // an AnimatableBody3D is one as well, but it moves
  return body && !body->is_class("AnimatableBody3D") && body->get_collision_layer() & ground_mask;
}

// "shunt_mud" and so on: a group of the body or of a node above it.
int ShuntWorld::surface_of(const Node *node) const {
  for (; node; node = node->get_parent())
    for (uint32_t i = 0; i < names.size(); ++i) if (node->is_in_group("shunt_" + names[i])) return int(i);
  return default_surface;
}

void ShuntWorld::gather(Node *node, LocalVector<Node3D *> &out) const {
  if (is_ground(node)) out.push_back(Object::cast_to<Node3D>(node));
  for (int i = 0; i < node->get_child_count(); ++i) gather(node->get_child(i), out);
}

void ShuntWorld::build_ground() {
  built = true;
  forget(level);
  level = Patch();
  in_level.clear();
  LocalVector<Node3D *> found;
  if (get_viewport()) gather(get_viewport(), found);
  Triangles t;
  for (Node3D *body : found) {
    if (extra.has(body->get_instance_id())) continue;
    collect(body, t, level);
    in_level.push_back(body->get_instance_id());
  }
  level = send(t, level);
}

void ShuntWorld::add_ground(Node3D *body) {
  if (!body || !w || extra.has(body->get_instance_id())) return;
  Triangles t;
  Patch patch;
  collect(body, t, patch);
  extra[body->get_instance_id()] = send(t, patch);
}

void ShuntWorld::remove_ground(Node3D *body) {
  if (!body || !w) return;
  if (const Patch *patch = extra.getptr(body->get_instance_id())) { forget(*patch); extra.erase(body->get_instance_id()); }
  else if (in_level.find(body->get_instance_id()) >= 0) built = false;      // made again without it before the next step
}

void ShuntWorld::node_added(Node *node) { if (built && is_ground(node) && node->get_viewport() == get_viewport()) waiting.push_back(node->get_instance_id()); }
void ShuntWorld::node_removed(Node *node) { if (Object::cast_to<StaticBody3D>(node)) remove_ground(Object::cast_to<Node3D>(node)); }

ShuntWorld::Patch ShuntWorld::send(const Triangles &t, Patch patch) const {
  if (t.surface.size()) {
    double origin[3];
    shunt_axes::point(t.origin, origin);
    patch.mesh = sh_world_add_mesh(w, origin, t.at.ptr(), int(t.at.size() / 3), t.index.ptr(), int(t.surface.size()), t.surface.ptr(), 0);
  }
  return patch;
}

void ShuntWorld::forget(const Patch &patch) const {
  if (patch.mesh >= 0) sh_world_remove_mesh(w, patch.mesh);
  for (const int id : patch.heightfields) sh_world_remove_heightfield(w, id);
}

void ShuntWorld::collect(Node3D *body, Triangles &out, Patch &patch) const {
  const int kind = surface_of(body);
  for (int n = 0; n < body->get_child_count(true); ++n) {      // true: ShuntSoftGround keeps its shape among its internal children
    const CollisionShape3D *node = Object::cast_to<CollisionShape3D>(body->get_child(n, true));
    if (!node || node->is_disabled() || node->get_shape().is_null()) continue;
    const Ref<Shape3D> shape = node->get_shape();
    const Transform3D to_world = node->get_global_transform();
    if (const ConcavePolygonShape3D *mesh = Object::cast_to<ConcavePolygonShape3D>(*shape)) {
      const PackedVector3Array f = mesh->get_faces();
      const bool mirrored = to_world.basis.determinant() < 0;
      for (int64_t i = 0; i + 2 < f.size(); i += 3) {
        const Vector3 a = to_world.xform(f[i]), b = to_world.xform(f[i + 1]), c = to_world.xform(f[i + 2]);
        mirrored ? out.add(a, c, b, kind) : out.add(a, b, c, kind);
        if (mesh->is_backface_collision_enabled()) mirrored ? out.add(a, b, c, kind) : out.add(a, c, b, kind);
      }
      continue;
    }
    if (const HeightMapShape3D *map = Object::cast_to<HeightMapShape3D>(*shape)) {
      // One sample per unit, centred. Level ground goes over as a heightfield, which soft ground needs to keep its ruts.
      const int width = map->get_map_width(), depth = map->get_map_depth();
      const PackedFloat32Array data = map->get_map_data();
      const Vector3 scale = to_world.basis.get_scale(), x = to_world.basis.get_column(0).normalized();
      const auto at = [&](int i, int j) { return to_world.xform(Vector3(i - (width - 1) * 0.5f, data[j * width + i], j - (depth - 1) * 0.5f)); };
      if (x.is_equal_approx(Vector3(1, 0, 0)) && to_world.basis.get_column(1).normalized().is_equal_approx(Vector3(0, 1, 0)) && Math::is_equal_approx(scale.x, scale.z)) {
        LocalVector<float> heights;      // the core's first axis is Godot's z, its second is x
        heights.resize(uint32_t(width * depth));
        for (int i = 0; i < width; ++i) for (int j = 0; j < depth; ++j) { const float h = data[j * width + i]; heights[uint32_t(i * depth + j)] = Math::is_nan(h) ? -1000.0f : float(h * scale.y); }
        double origin[3];
        shunt_axes::point(to_world.xform(Vector3(-(width - 1) * 0.5f, 0, -(depth - 1) * 0.5f)), origin);
        const int id = sh_world_add_heightfield(w, origin, depth, width, float(scale.x), heights.ptr(), nullptr, kind);
        if (id >= 0) patch.heightfields.push_back(id);
        continue;
      }
      for (int j = 0; j + 1 < depth; ++j) for (int i = 0; i + 1 < width; ++i) {
        const Vector3 up = to_world.basis.get_column(1);
        out.outward(at(i, j), at(i + 1, j), at(i, j + 1), up, kind);
        out.outward(at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), up, kind);
      }
      continue;
    }
    if (const WorldBoundaryShape3D *plane = Object::cast_to<WorldBoundaryShape3D>(*shape)) {      // endless in Godot, 4 km here
      const Vector3 n = plane->get_plane().normal, u = n.cross(Math::abs(n.x) < 0.9f ? Vector3(1, 0, 0) : Vector3(0, 1, 0)).normalized() * 2000, v = n.cross(u), o = n * plane->get_plane().d, up = to_world.basis.xform(n);
      out.outward(to_world.xform(o - u - v), to_world.xform(o + u - v), to_world.xform(o + u + v), up, kind);
      out.outward(to_world.xform(o - u - v), to_world.xform(o + u + v), to_world.xform(o - u + v), up, kind);
      continue;
    }
    if (const BoxShape3D *box = Object::cast_to<BoxShape3D>(*shape)) {
      const Vector3 h = box->get_size() / 2;
      for (int axis = 0; axis < 3; ++axis) for (const float side : {-1.0f, 1.0f}) {
        Vector3 o, u, v;
        o[axis] = side * h[axis]; u[(axis + 1) % 3] = h[(axis + 1) % 3]; v[(axis + 2) % 3] = h[(axis + 2) % 3];
        const Vector3 a = to_world.xform(o - u - v), b = to_world.xform(o + u - v), c = to_world.xform(o + u + v), d = to_world.xform(o - u + v), away = a + c - 2 * to_world.origin;
        out.outward(a, b, c, away, kind);
        out.outward(a, c, d, away, kind);
      }
      continue;
    }
    // Everything else is round or convex: its outer faces, turned away from its middle.
    LocalVector<Vector3> outline;      // of a body of revolution: distance from its axis, height
    if (const SphereShape3D *ball = Object::cast_to<SphereShape3D>(*shape)) for (int i = 0; i <= 8; ++i) outline.push_back(Vector3(Math::sin(float(Math::PI) * i / 8), Math::cos(float(Math::PI) * i / 8), 0) * ball->get_radius());
    else if (const CapsuleShape3D *pill = Object::cast_to<CapsuleShape3D>(*shape)) {
      const float r = pill->get_radius(), straight = pill->get_height() / 2 - r;
      for (int i = 0; i <= 4; ++i) outline.push_back(Vector3(Math::sin(float(Math::PI) * i / 8) * r, Math::cos(float(Math::PI) * i / 8) * r + straight, 0));
      for (int i = 4; i <= 8; ++i) outline.push_back(Vector3(Math::sin(float(Math::PI) * i / 8) * r, Math::cos(float(Math::PI) * i / 8) * r - straight, 0));
    } else if (const CylinderShape3D *can = Object::cast_to<CylinderShape3D>(*shape)) {
      const float r = can->get_radius(), h = can->get_height() / 2;
      for (const Vector3 &p : {Vector3(0, h, 0), Vector3(r, h, 0), Vector3(r, -h, 0), Vector3(0, -h, 0)}) outline.push_back(p);
    }
    const auto ring = [&](uint32_t i, int turn) { const float a = float(Math::TAU) * turn / 16; return to_world.xform(Vector3(outline[i].x * Math::cos(a), outline[i].y, outline[i].x * Math::sin(a))); };
    for (uint32_t i = 0; i + 1 < outline.size(); ++i) for (int t = 0; t < 16; ++t) {
      const Vector3 a = ring(i, t), b = ring(i, t + 1), c = ring(i + 1, t + 1), d = ring(i + 1, t);
      out.outward(a, b, c, (a + b + c) / 3 - to_world.origin, kind);
      out.outward(a, c, d, (a + c + d) / 3 - to_world.origin, kind);
    }
    if (const ConvexPolygonShape3D *hull = Object::cast_to<ConvexPolygonShape3D>(*shape)) {
      // Godot keeps only the points. A plane through three of them that has all others on one side carries a face; the corners of a
      // face are sorted around its middle.
      const PackedVector3Array p = hull->get_points();
      const int64_t n = p.size();
      if (n > 128) { WARN_PRINT(String("Shunt: ") + String(body->get_path()) + " has a convex shape with more than 128 points and is left out. Use a simpler shape or a concave one."); continue; }
      LocalVector<Plane> done;
      real_t size = 0;
      for (int64_t i = 0; i < n; ++i) size = MAX(size, p[i].distance_to(p[0]));
      const real_t near = size * 1e-4f;
      for (int64_t i = 0; i < n; ++i) for (int64_t j = i + 1; j < n; ++j) for (int64_t k = j + 1; k < n; ++k) {
        Vector3 normal = (p[j] - p[i]).cross(p[k] - p[i]);
        if (normal.length() < near * size) continue;
        normal.normalize();
        real_t low = 0, high = 0;
        for (int64_t m = 0; m < n; ++m) { const real_t s = normal.dot(p[m] - p[i]); low = MIN(low, s); high = MAX(high, s); }
        if (low < -near && high > near) continue;
        if (high > near) normal = -normal;
        const Plane plane(normal, normal.dot(p[i]));
        bool seen = false;
        for (const Plane &q : done) seen = seen || (q.normal.dot(normal) > 0.9999f && Math::abs(q.d - plane.d) < 2 * near);
        if (seen) continue;
        done.push_back(plane);
        LocalVector<Vector3> face;
        Vector3 middle;
        for (int64_t m = 0; m < n; ++m) if (Math::abs(normal.dot(p[m]) - plane.d) <= near) { face.push_back(p[m]); middle += p[m]; }
        middle /= real_t(face.size());
        const Vector3 u = (face[0] - middle).normalized(), v = normal.cross(u);
        struct Around { Vector3 o, u, v; bool operator()(const Vector3 &a, const Vector3 &b) const { return Math::atan2(v.dot(a - o), u.dot(a - o)) < Math::atan2(v.dot(b - o), u.dot(b - o)); } };
        SortArray<Vector3, Around> sort{Around{middle, u, v}};
        sort.sort(face.ptr(), face.size());
        const Vector3 away = to_world.basis.inverse().transposed().xform(normal);
        for (uint32_t m = 1; m + 1 < face.size(); ++m) out.outward(to_world.xform(face[0]), to_world.xform(face[m]), to_world.xform(face[m + 1]), away, kind);
      }
    }
  }
}

// ---- for scripts and the editor ---------------------------------------------------------------------------------------------------

void ShuntWorld::_bind_methods() {
  ClassDB::bind_method(D_METHOD("add_ground", "body"), &ShuntWorld::add_ground);
  ClassDB::bind_method(D_METHOD("remove_ground", "body"), &ShuntWorld::remove_ground);
  ClassDB::bind_method(D_METHOD("set_wind", "wind"), &ShuntWorld::set_wind);
  ClassDB::bind_method(D_METHOD("save_state"), &ShuntWorld::save_state);
  ClassDB::bind_method(D_METHOD("restore_state", "state"), &ShuntWorld::restore_state);
  ClassDB::bind_method(D_METHOD("step", "delta"), &ShuntWorld::step);
  ClassDB::bind_static_method("ShuntWorld", D_METHOD("of", "node"), &ShuntWorld::of);
  ClassDB::bind_method(D_METHOD("set_surface", "name", "values", "like"), &ShuntWorld::set_surface, DEFVAL(""));
  ClassDB::bind_method(D_METHOD("get_surface", "name"), &ShuntWorld::get_surface);
  ClassDB::bind_method(D_METHOD("get_rut_depth", "position"), &ShuntWorld::get_rut_depth);
  ClassDB::bind_method(D_METHOD("read_ruts", "x", "z", "count_x", "count_z"), &ShuntWorld::read_ruts);
  ClassDB::bind_method(D_METHOD("clear_ruts"), &ShuntWorld::clear_ruts);
  ClassDB::bind_method(D_METHOD("get_rut_version"), &ShuntWorld::get_rut_version);
  ClassDB::bind_method(D_METHOD("get_step_milliseconds"), &ShuntWorld::get_step_milliseconds);
#define PROPERTY(type, name, ...) \
  ClassDB::bind_method(D_METHOD("set_" #name, #name), &ShuntWorld::set_##name); \
  ClassDB::bind_method(D_METHOD("get_" #name), &ShuntWorld::get_##name); \
  ADD_PROPERTY(PropertyInfo(type, #name, ##__VA_ARGS__), "set_" #name, "get_" #name)
  PROPERTY(Variant::INT, step_rate, PROPERTY_HINT_RANGE, "100,2000,1,suffix:Hz");
  PROPERTY(Variant::INT, ground_mask, PROPERTY_HINT_LAYERS_3D_PHYSICS);
  PROPERTY(Variant::INT, default_surface, PROPERTY_HINT_ENUM, "Asphalt,Wet Asphalt,Concrete,Gravel,Dirt,Mud,Sand,Grass,Snow,Ice,Metal,Rumble");
  PROPERTY(Variant::FLOAT, standard_distance, PROPERTY_HINT_RANGE, "0,1000,1,suffix:m");
  PROPERTY(Variant::FLOAT, traffic_distance, PROPERTY_HINT_RANGE, "0,2000,1,suffix:m");
  PROPERTY(Variant::INT, rut_area, PROPERTY_HINT_RANGE, "64,65536,1,suffix:m2");
#undef PROPERTY
}
