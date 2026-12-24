#include "shunt_vehicle.h"

#include <godot_cpp/classes/animatable_body3d.hpp>
#include <godot_cpp/classes/box_shape3d.hpp>
#include <godot_cpp/classes/collision_shape3d.hpp>
#include <godot_cpp/classes/engine.hpp>
#include <godot_cpp/classes/file_access.hpp>
#include <godot_cpp/classes/input.hpp>
#include <godot_cpp/classes/multi_mesh_instance3d.hpp>
#include <godot_cpp/classes/standard_material3d.hpp>

#include <cstring>

#include "axes.h"
#include "shunt_world.h"

using namespace godot;

namespace {
// Names of parts, as groups for own meshes ("shunt_door_front_left") and in the signals. Same order as SH_PANEL_*.
const char *const kPanels[SH_PANEL_COUNT] = {"shell", "bonnet", "boot", "door_front_left", "door_front_right", "door_rear_left", "door_rear_right", "bumper_front", "bumper_rear", "fender_left", "fender_right",
    "quarter_left", "quarter_right", "roof", "windscreen", "rear_glass", "glass_front_left", "glass_front_right", "glass_rear_left", "glass_rear_right", "headlight_left", "headlight_right", "taillight_left", "taillight_right",
    "mirror_left", "mirror_right", "cabin", "bed"};
// Looks of the generated body. Same order as SH_MAT_*. The names are the keys of `materials`.
const struct { const char *name; Color colour; float metallic, roughness; } kLooks[16] = {
    {"paint", Color(0.03f, 0.18f, 0.5f), 0.4f, 0.28f}, {"trim", Color(0.03f, 0.03f, 0.03f), 0, 0.7f}, {"glass", Color(0.05f, 0.08f, 0.09f, 0.45f), 0, 0.05f}, {"chrome", Color(0.75f, 0.75f, 0.78f), 1, 0.15f},
    {"headlight", Color(0.9f, 0.93f, 0.95f), 0.2f, 0.1f}, {"taillight", Color(0.5f, 0.02f, 0.02f), 0, 0.2f}, {"grille", Color(0.02f, 0.02f, 0.02f), 0.3f, 0.6f}, {"interior", Color(0.06f, 0.06f, 0.06f), 0, 0.9f},
    {"underbody", Color(0.04f, 0.04f, 0.04f), 0.2f, 0.8f}, {"plate", Color(0.85f, 0.85f, 0.8f), 0, 0.5f}, {"indicator", Color(0.85f, 0.35f, 0.03f), 0, 0.3f}, {"frame", Color(0.1f, 0.1f, 0.11f), 0.5f, 0.5f},
    {"structure", Color(0.15f, 0.15f, 0.16f), 0.5f, 0.5f}, {"engine", Color(0.2f, 0.2f, 0.21f), 0.7f, 0.4f}, {"cargo", Color(0.4f, 0.28f, 0.15f), 0, 0.8f}, {"suit", Color(0.12f, 0.14f, 0.24f), 0, 0.8f}};

}  // namespace

ShuntVehicle::~ShuntVehicle() { leave(); }

// ---- life -------------------------------------------------------------------------------------------------------------------

String ShuntVehicle::read_file() {
  const String text = FileAccess::get_file_as_string(vehicle_file);
  if (text.is_empty()) ERR_PRINT(String("Shunt: cannot read ") + vehicle_file);
  return text;
}

void ShuntVehicle::_notification(int what) {
  switch (what) {
    case NOTIFICATION_READY: Engine::get_singleton()->is_editor_hint() ? preview() : enter(); break;
    case NOTIFICATION_EXIT_TREE: leave(); break;
    case NOTIFICATION_ENTER_TREE: if (entered) enter(); break;      // back in a tree
    default: break;
  }
}

void ShuntVehicle::enter() {
  if (id >= 0) return;
  entered = true;
  world = ShuntWorld::of(this);
  String errors;
  const String json = read_file();
  type = json.is_empty() ? nullptr : world->type_of(json, errors);
  if (!type) { if (!json.is_empty()) ERR_PRINT(String("Shunt: ") + vehicle_file + " cannot be used:\n" + errors); return; }
  start = get_global_transform().orthonormalized();
  double p[3]; float q[4];
  shunt_axes::point(start.origin, p);
  shunt_axes::rotation(start.basis.get_rotation_quaternion(), q);
  id = sh_vehicle_create(world->core(), type, p, q);
  if (id < 0) { ERR_PRINT("Shunt: there are too many vehicles"); return; }
  world->add(this);
  set_notify_transform(false);
  sh_vehicle_get_state(world->core(), id, &state);
  draw(world->core());
  // Characters, ray casts and cameras need something to run into. Bodies that the core pushes are taken out: see leave_to_core.
  if (collision_layer) {
    sh_vehicle_info info;
    sh_vehicle_type_info(type, &info);
    AnimatableBody3D *box = memnew(AnimatableBody3D);
    box->set_name("ShuntBox");
    box->set_meta("_shunt_proxy", true);
    box->set_sync_to_physics(false);
    box->set_collision_layer(collision_layer);
    box->set_collision_mask(0);
    CollisionShape3D *shape = memnew(CollisionShape3D);
    Ref<BoxShape3D> form;
    form.instantiate();
    const Vector3 low = shunt_axes::vector(info.bounds_min), high = shunt_axes::vector(info.bounds_max);
    form->set_size(high - low);
    shape->set_shape(form);
    shape->set_position((low + high) / 2);
    box->add_child(shape);
    add_child(box, false, INTERNAL_MODE_BACK);
    made.push_back(box);
    body = box;
  }
  read_state();
}

void ShuntVehicle::leave() {
  if (world && id >= 0) {
    for (const Skin &s : skins) sh_fit_destroy(world->core(), s.fit);
    sh_vehicle_destroy(world->core(), id);
    world->remove(this);
  }
  for (Node *n : made) if (n->get_parent() == this || !is_inside_tree()) n->queue_free();
  made.clear(); skins.clear(); wheel_nodes.clear(); mounts.clear();
  belts[0].unref(); belts[1].unref();
  body = nullptr; type = nullptr; world = nullptr; id = -1;
}

// In the editor there is no physics, but the car can be seen where it will stand.
void ShuntVehicle::preview() {
  if (made.size()) return;
  const String json = read_file();
  if (json.is_empty()) return;
  char text[4096] = "";
  const CharString utf8 = json.utf8();
  sh_world *w = sh_world_create(nullptr);
  type = sh_vehicle_type_create(w, utf8.get_data(), size_t(utf8.length()), text, sizeof text);
  if (!type) ERR_PRINT(String("Shunt: ") + vehicle_file + " cannot be used:\n" + String::utf8(text));
  else {
    id = sh_vehicle_create(w, type, nullptr, nullptr);
    sh_vehicle_get_state(w, id, &state);
    draw(w);
    for (uint32_t i = 0; i < wheel_nodes.size(); ++i) if (wheel_nodes[i]) wheel_nodes[i]->set_transform(shunt_axes::pose(state.wheel[i].pose));
    for (uint32_t i = 0; i < mounts.size(); ++i) if (mounts[i]) mounts[i]->set_transform(Transform3D(Basis(shunt_axes::rotation(state.wheel[i].mount)), shunt_axes::point(state.wheel[i].pose.position)));
    for (const Skin &s : skins) sh_fit_destroy(w, s.fit);
    skins.clear();
    sh_vehicle_destroy(w, id);
    sh_vehicle_type_destroy(w, type);
  }
  sh_world_destroy(w);
  type = nullptr;
  id = -1;
}

// ---- driving ---------------------------------------------------------------------------------------------------------------------

void ShuntVehicle::read_player() {
  const Input *in = Input::get_singleton();
  const auto key = [&](Key a, Key b) { return in->is_physical_key_pressed(a) || in->is_physical_key_pressed(b) ? 1.0 : 0.0; };
  const double keys[4] = {key(KEY_A, KEY_LEFT) - key(KEY_D, KEY_RIGHT), key(KEY_W, KEY_UP), key(KEY_S, KEY_DOWN), key(KEY_SPACE, KEY_SPACE)};
  double pad[4] = {-in->get_joy_axis(0, JOY_AXIS_LEFT_X), in->get_joy_axis(0, JOY_AXIS_TRIGGER_RIGHT), in->get_joy_axis(0, JOY_AXIS_TRIGGER_LEFT), in->is_joy_button_pressed(0, JOY_BUTTON_A) ? 1.0 : 0.0};
  pad[0] = Math::abs(pad[0]) < 0.08 ? 0 : (pad[0] - 0.08 * SIGN(pad[0])) / 0.92;
  // Whatever was touched last is in charge, and holds on when it is let go.
  bool by_key = false, by_pad = false;
  for (int i = 0; i < 4; ++i) { by_key = by_key || keys[i] != 0; by_pad = by_pad || Math::abs(pad[i]) > 0.05; }
  if (by_key) device = SH_KEYBOARD; else if (by_pad) device = SH_GAMEPAD;
  const double *from = device == SH_GAMEPAD ? pad : keys;
  steer = from[0]; throttle = from[1]; brake = from[2]; handbrake = from[3];
}

void ShuntVehicle::before_step(double, int level) {
  if (player_input) read_player();
  sh_world *w = world->core();
  const sh_controls c = {float(steer), float(throttle), float(brake), float(handbrake), float(clutch), gear, device, ignition};
  const sh_assists a = {float(abs_assist), float(traction_assist), float(stability_assist), float(steering_assist), float(countersteer_assist), auto_gears, auto_clutch, auto_reverse};
  sh_vehicle_set_controls(w, id, &c);
  sh_vehicle_set_assists(w, id, &a);
  sh_vehicle_set_detail(w, id, detail_by_distance ? level : SH_DETAIL_FULL);
}

void ShuntVehicle::place(const Transform3D &where, double speed) {
  if (id < 0) return;
  const Quaternion turn = where.basis.get_rotation_quaternion();
  double p[3]; float q[4], v[3];
  shunt_axes::point(where.origin, p); shunt_axes::rotation(turn, q); shunt_axes::vector(turn.xform(Vector3(0, 0, 1)) * real_t(speed), v);
  sh_vehicle_place(world->core(), id, p, q, v);
  flat = lost = torn = 0;
  read_state();
  for (Skin &s : skins) bend(world->core(), s);
}
void ShuntVehicle::repair() { place(get_global_transform(), state.speed); }

void ShuntVehicle::add_force(const Vector3 &force, const Vector3 &position) {
  if (id < 0) return;
  float f[3]; double p[3];
  shunt_axes::vector(force, f); shunt_axes::point(position, p);
  sh_vehicle_add_force(world->core(), id, f, p);
}
bool ShuntVehicle::hitch(ShuntVehicle *trailer, bool bring) { return id >= 0 && trailer && trailer->world == world && trailer->id >= 0 && sh_vehicle_hitch(world->core(), id, trailer->id, bring) == 1; }
void ShuntVehicle::unhitch(bool at_once) { if (id >= 0) sh_vehicle_unhitch(world->core(), id, at_once); }
void ShuntVehicle::cut_tire(int wheel) { if (id >= 0) sh_vehicle_cut_tire(world->core(), id, wheel); }

String ShuntVehicle::describe() {
  const CharString json = read_file().utf8();
  sh_world *w = sh_world_create(nullptr);
  LocalVector<char> text;
  text.resize(uint32_t(sh_vehicle_describe(w, json.get_data(), size_t(json.length()), nullptr, 0, nullptr, 0)) + 1);
  text[0] = 0;
  sh_vehicle_describe(w, json.get_data(), size_t(json.length()), text.ptr(), text.size(), nullptr, 0);
  sh_world_destroy(w);
  return String::utf8(text.ptr());
}

RID ShuntVehicle::proxy() const { return body ? body->get_rid() : RID(); }
void ShuntVehicle::leave_to_core(PhysicsBody3D *other) { if (body) body->add_collision_exception_with(other); }

// ---- what comes back -----------------------------------------------------------------------------------------------------------------

void ShuntVehicle::read_state() {
  sh_vehicle_get_state(world->core(), id, &state);
  if (is_inside_tree()) set_global_transform(shunt_axes::pose(state.pose));
  for (uint32_t i = 0; i < wheel_nodes.size(); ++i) {
    const sh_wheel_state &s = state.wheel[i];
    if (wheel_nodes[i] && wheel_nodes[i]->is_inside_tree()) { const Vector3 size = wheel_nodes[i]->get_scale(); wheel_nodes[i]->set_global_transform(shunt_axes::pose(s.pose)); wheel_nodes[i]->set_scale(size); }
    if (mounts[i] && mounts[i]->is_inside_tree()) mounts[i]->set_global_transform(Transform3D(Basis(shunt_axes::rotation(s.mount)), shunt_axes::point(s.pose.position)));
  }
  lay_belts(world->core());
}

void ShuntVehicle::after_step() {
  read_state();
  // A tire may lose its air long after what cut it, and without any change to the body.
  const uint32_t before = flat;
  flat = 0;
  for (int i = 0; i < state.wheels; ++i) flat |= state.wheel[i].flat ? 1u << i : 0u;
  for (int i = 0; i < state.wheels; ++i) if ((flat & ~before) >> i & 1) emit_signal("tire_flat", i);
  if (state.shape != drawn || moving) {
    for (Skin &s : skins) bend(world->core(), s);
    announce();
  }
  drawn = state.shape;
  moving = state.moving_parts != 0;
  if (state.contact_force > impact_threshold) emit_signal("impact", double(state.contact_force), shunt_axes::point(state.pose.position) + shunt_axes::vector(state.contact_point));
}

void ShuntVehicle::announce() {
  sh_damage d;
  sh_vehicle_get_damage(world->core(), id, &d);
  uint32_t gone = 0;
  for (int i = 0; i < SH_PANEL_COUNT; ++i) gone |= d.panel[i] == 2 ? 1u << i : 0u;
  const uint32_t new_lost = d.wheels & ~lost, new_torn = gone & ~torn;
  lost = d.wheels; torn = gone;
  for (int i = 0; i < 32; ++i) {
    if (new_lost >> i & 1) emit_signal("wheel_lost", i);
    if (new_torn >> i & 1) emit_signal("panel_torn_off", String(kPanels[i]));
  }
}

Dictionary ShuntVehicle::get_state() const {
  Dictionary d;
  const sh_vehicle_state &s = state;
  d["speed"] = s.speed; d["velocity"] = shunt_axes::vector(s.velocity); d["angular_velocity"] = shunt_axes::vector(s.angular_velocity); d["acceleration"] = shunt_axes::vector(s.acceleration);
  d["steer"] = s.steer; d["steering_torque"] = s.steering_torque; d["engine_rpm"] = s.engine_speed * 9.5493f; d["engine_torque"] = s.engine_torque; d["engine_power"] = s.engine_power;
  d["throttle"] = s.throttle; d["brake"] = s.brake; d["boost"] = s.boost; d["coolant_temperature"] = s.coolant_temp; d["engine_health"] = s.engine_health; d["battery"] = s.battery; d["gear"] = s.gear;
  d["engine_running"] = s.engine_running != 0; d["abs_active"] = s.abs_active != 0; d["traction_active"] = s.traction_active != 0; d["stability_active"] = s.stability_active != 0; d["asleep"] = s.asleep != 0;
  d["contact_force"] = s.contact_force; d["contact_point"] = shunt_axes::point(s.pose.position) + shunt_axes::vector(s.contact_point);
  return d;
}

Array ShuntVehicle::get_wheels() const {
  Array all;
  for (int i = 0; i < state.wheels; ++i) {
    const sh_wheel_state &s = state.wheel[i];
    Dictionary d;
    d["transform"] = shunt_axes::pose(s.pose); d["contact"] = shunt_axes::point(state.pose.position) + shunt_axes::vector(s.contact); d["normal"] = shunt_axes::vector(s.normal); d["load"] = s.load;
    d["slip_ratio"] = s.slip_ratio; d["slip_angle"] = s.slip_angle; d["slide_speed"] = s.slide_speed; d["slide_power"] = s.slide_power; d["spin"] = s.spin; d["suspension"] = s.suspension;
    d["tread_temperature"] = s.tread_temp; d["brake_temperature"] = s.brake_temp; d["wear"] = s.wear; d["on_ground"] = s.on_ground != 0; d["flat"] = s.flat != 0; d["debeaded"] = s.flat == 2; d["surface"] = world ? world->surface_name(s.surface) : String();
    all.push_back(d);
  }
  return all;
}

Dictionary ShuntVehicle::get_damage() const {
  Dictionary out;
  if (id < 0) return out;
  sh_damage d;
  sh_vehicle_get_damage(world->core(), id, &d);
  Array loose, off, tires, wheels, shafts;
  for (int i = 0; i < SH_PANEL_COUNT; ++i) { if (d.panel[i] == 1) loose.push_back(String(kPanels[i])); if (d.panel[i] == 2) off.push_back(String(kPanels[i])); }
  for (int i = 0; i < state.wheels; ++i) { if (state.wheel[i].flat) tires.push_back(i); if (d.wheels >> i & 1) wheels.push_back(i); if (d.shafts >> i & 1) shafts.push_back(i); }
  out["loose"] = loose; out["torn_off"] = off; out["flat_tires"] = tires; out["lost_wheels"] = wheels; out["broken_driveshafts"] = shafts;
  out["energy"] = d.energy; out["radiator_hole"] = d.radiator; out["coolant"] = d.coolant; out["engine_health"] = d.engine;
  return out;
}

// ---- meshes -------------------------------------------------------------------------------------------------------------------------------

Ref<Material> ShuntVehicle::material_of(int kind) {
  const Ref<Material> own = materials.get(String(kLooks[kind].name), Variant());
  if (own.is_valid()) return own;
  if (kinds[kind].is_null()) {
    Ref<StandardMaterial3D> m;
    m.instantiate();
    m->set_albedo(kind == SH_MAT_PAINT ? paint : kLooks[kind].colour);
    m->set_metallic(kLooks[kind].metallic);
    m->set_roughness(kLooks[kind].roughness);
    if (kLooks[kind].colour.a < 1) m->set_transparency(BaseMaterial3D::TRANSPARENCY_ALPHA);
    kinds[kind] = m;
  }
  return kinds[kind];
}

MeshInstance3D *ShuntVehicle::show(const Ref<ArrayMesh> &mesh, const char *name, Node *parent) {
  MeshInstance3D *m = memnew(MeshInstance3D);
  m->set_name(name);
  m->set_mesh(mesh);
  parent->add_child(m, true, INTERNAL_MODE_BACK);
  if (parent == this) made.push_back(m);
  return m;
}

static void find_meshes(Node *node, LocalVector<MeshInstance3D *> &out) {
  for (int i = 0; i < node->get_child_count(); ++i) {
    Node *child = node->get_child(i);
    if (MeshInstance3D *m = Object::cast_to<MeshInstance3D>(child); m && m->get_mesh().is_valid()) out.push_back(m);
    find_meshes(child, out);
  }
}

void ShuntVehicle::draw(sh_world *w) {
  wheel_nodes.resize(uint32_t(state.wheels));
  mounts.resize(uint32_t(state.wheels));
  for (uint32_t i = 0; i < wheel_nodes.size(); ++i) {
    wheel_nodes[i] = mounts[i] = nullptr;
    const String group = String("shunt_wheel_") + String::num_int64(i);
    const TypedArray<Node> all = find_children("*", "Node3D", true, false);
    for (int k = 0; k < all.size(); ++k) if (Node3D *n = Object::cast_to<Node3D>(all[k]); n && n->is_in_group(group)) wheel_nodes[i] = n;
  }
  LocalVector<MeshInstance3D *> found, own;
  Ref<Mesh> own_shoe;
  find_meshes(this, found);
  for (MeshInstance3D *m : found) {
    bool of_wheel = false;
    for (Node *n = m; n != this; n = n->get_parent()) for (Node3D *wheel : wheel_nodes) of_wheel = of_wheel || n == wheel;
    if (m->is_in_group("shunt_shoe")) { own_shoe = m->get_mesh(); if (!Engine::get_singleton()->is_editor_hint()) m->set_visible(false); }
    else if (!of_wheel && m->is_visible()) own.push_back(m);
  }
  if (own.size()) draw_own(w, own); else draw_generated(w);
  for (int i = 0; i < state.wheels; ++i) if (!wheel_nodes[uint32_t(i)]) draw_wheel(i);
  draw_belts(w, own_shoe);
}

// Asks the core for the present shape. When the metal has torn, the triangles across the tear are left out.
void ShuntVehicle::bend(sh_world *w, Skin &skin) {
  const bool torn_now = sh_vehicle_deform(w, id, skin.fit, -1, skin.positions.ptr(), skin.normals.ptr(), skin.indices.ptr()) == 1;
  skin.mesh->clear_surfaces();
  uint32_t first = 0;      // of the surface's vertices in the skin
  uint32_t corner = 0;     // of its triangles in the skin
  for (Skin::Surface &s : skin.surfaces) {
    const uint32_t n = uint32_t(s.at.size()), m = uint32_t(s.all.size());
    Vector3 *at = s.at.ptrw(), *normal = s.normal.ptrw();
    for (uint32_t i = 0; i < n; ++i) {
      const float *p = &skin.positions[3 * (first + i)], *q = &skin.normals[3 * (first + i)];
      at[i] = Vector3(p[0], p[1], p[2]);
      normal[i] = Vector3(q[0], q[1], q[2]);
    }
    if (s.tangent.size()) {      // stays along the texture, in the bent surface
      float *t = s.tangent.ptrw();
      for (uint32_t i = 0; i < n; ++i, t += 4) { const Vector3 old(t[0], t[1], t[2]), now = (old - normal[i] * normal[i].dot(old)).normalized(); t[0] = float(now.x); t[1] = float(now.y); t[2] = float(now.z); }
    }
    if (torn_now || s.shown.is_empty()) {
      s.shown.resize(m);
      int32_t *out = s.shown.ptrw();
      int64_t count = 0;
      for (uint32_t t = 0; t < m; t += 3) if (skin.indices[corner + t] != skin.indices[corner + t + 1]) for (uint32_t c = 0; c < 3; ++c) out[count++] = s.all[t + c];
      s.shown.resize(count);
    }
    first += n;
    corner += m;
    if (s.shown.is_empty()) continue;
    Array arrays;
    arrays.resize(Mesh::ARRAY_MAX);
    arrays[Mesh::ARRAY_VERTEX] = s.at;
    arrays[Mesh::ARRAY_NORMAL] = s.normal;
    arrays[Mesh::ARRAY_INDEX] = s.shown;
    if (s.uv.size()) arrays[Mesh::ARRAY_TEX_UV] = s.uv;
    if (s.uv2.size()) arrays[Mesh::ARRAY_TEX_UV2] = s.uv2;
    if (s.color.size()) arrays[Mesh::ARRAY_COLOR] = s.color;
    if (s.tangent.size()) arrays[Mesh::ARRAY_TANGENT] = s.tangent;
    skin.mesh->add_surface_from_arrays(Mesh::PRIMITIVE_TRIANGLES, arrays);
    skin.mesh->surface_set_material(skin.mesh->get_surface_count() - 1, s.material);
  }
}

void ShuntVehicle::prepare(Skin &skin) {
  uint32_t vertices = 0, corners = 0;
  for (const Skin::Surface &s : skin.surfaces) { vertices += uint32_t(s.at.size()); corners += uint32_t(s.all.size()); }
  skin.positions.resize(3 * vertices);
  skin.normals.resize(3 * vertices);
  skin.indices.resize(corners);
  vertices = corners = 0;
  for (Skin::Surface &s : skin.surfaces) {
    for (int64_t i = 0; i < s.at.size(); ++i) for (int k = 0; k < 3; ++k) skin.positions[3 * (vertices + uint32_t(i)) + uint32_t(k)] = float(s.at[i][k]);
    for (int64_t i = 0; i < s.all.size(); ++i) skin.indices[corners + uint32_t(i)] = int32_t(vertices) + s.all[i];
    s.normal.resize(s.at.size());
    vertices += uint32_t(s.at.size());
    corners += uint32_t(s.all.size());
  }
  skin.mesh.instantiate();
}

// One surface for each material of a generated mesh. Its triangles are turned round for Godot.
static void split(const sh_mesh &from, bool (*wanted)(const sh_mesh_part &), LocalVector<int> &kinds, LocalVector<PackedInt32Array> &faces, LocalVector<PackedInt32Array> &vertices) {
  int of_kind[16];
  for (int &k : of_kind) k = -1;
  LocalVector<int32_t> place;
  place.resize(uint32_t(from.vertex_count));
  LocalVector<int> owner;
  owner.resize(uint32_t(from.vertex_count));
  for (int &o : owner) o = -1;
  for (int p = 0; p < from.part_count; ++p) {
    const sh_mesh_part &part = from.parts[p];
    if (!wanted(part)) continue;
    if (of_kind[part.material] < 0) { of_kind[part.material] = int(kinds.size()); kinds.push_back(part.material); faces.push_back(PackedInt32Array()); vertices.push_back(PackedInt32Array()); }
    const int s = of_kind[part.material];
    for (int i = part.first_index; i < part.first_index + part.index_count; ++i) {
      const int c = i % 3, v = from.indices[c == 1 ? i + 1 : c == 2 ? i - 1 : i];
      if (owner[uint32_t(v)] != s) { owner[uint32_t(v)] = s; place[uint32_t(v)] = int32_t(vertices[uint32_t(s)].size()); vertices[uint32_t(s)].push_back(v); }
      faces[uint32_t(s)].push_back(place[uint32_t(v)]);
    }
  }
}

void ShuntVehicle::draw_generated(sh_world *w) {
  sh_mesh from;
  sh_vehicle_type_body_mesh(type, &from);
  Skin skin;
  LocalVector<int> kind;
  LocalVector<PackedInt32Array> faces, vertices;
  split(from, [](const sh_mesh_part &) { return true; }, kind, faces, vertices);
  LocalVector<int32_t> panels, panel_of;
  panel_of.resize(uint32_t(from.vertex_count));
  for (int p = 0; p < from.part_count; ++p) for (int v = 0; v < from.parts[p].vertex_count; ++v) panel_of[uint32_t(from.parts[p].first_vertex + v)] = from.parts[p].panel;
  for (uint32_t s = 0; s < kind.size(); ++s) {
    Skin::Surface surface;
    for (int64_t i = 0; i < vertices[s].size(); ++i) {
      const int v = vertices[s][i];
      surface.at.push_back(shunt_axes::vector(from.positions + 3 * v));
      surface.uv.push_back(Vector2(from.uvs[2 * v], from.uvs[2 * v + 1]));
      panels.push_back(panel_of[uint32_t(v)]);
    }
    surface.all = faces[s];
    surface.material = material_of(kind[s]);
    skin.surfaces.push_back(surface);
  }
  prepare(skin);
  skin.fit = sh_fit_mesh(w, type, SH_AXES_GODOT, skin.positions.ptr(), int(skin.positions.size() / 3), skin.indices.ptr(), int(skin.indices.size() / 3), panels.ptr());
  bend(w, skin);
  show(skin.mesh, "ShuntBody", this);
  skins.push_back(skin);
}

void ShuntVehicle::draw_own(sh_world *w, const LocalVector<MeshInstance3D *> &all) {
  for (MeshInstance3D *node : all) {
    Transform3D to_vehicle = node->get_transform();
    int panel = -1;
    for (Node *n = node; n != this; n = n->get_parent()) {
      if (n != node) if (const Node3D *space = Object::cast_to<Node3D>(n)) to_vehicle = space->get_transform() * to_vehicle;
      for (int i = 0; i < SH_PANEL_COUNT; ++i) if (panel < 0 && n->is_in_group(String("shunt_") + kPanels[i])) panel = i;
    }
    const Ref<Mesh> mesh = node->get_mesh();
    const bool mirrored = to_vehicle.basis.determinant() < 0;
    Skin skin;
    for (int i = 0; i < mesh->get_surface_count(); ++i) {
      const Array arrays = mesh->surface_get_arrays(i);
      Skin::Surface s;
      s.at = arrays[Mesh::ARRAY_VERTEX];
      if (s.at.size() < 3) continue;
      s.uv = arrays[Mesh::ARRAY_TEX_UV];
      s.uv2 = arrays[Mesh::ARRAY_TEX_UV2];
      s.color = arrays[Mesh::ARRAY_COLOR];
      s.tangent = arrays[Mesh::ARRAY_TANGENT];
      s.all = arrays[Mesh::ARRAY_INDEX];
      if (s.all.is_empty()) for (int64_t v = 0; v < s.at.size(); ++v) s.all.push_back(int32_t(v));
      for (int64_t v = 0; v < s.at.size(); ++v) s.at.set(v, to_vehicle.xform(s.at[v]));
      for (int64_t v = 0; v + 3 < s.tangent.size(); v += 4) { const Vector3 t = to_vehicle.basis.xform(Vector3(s.tangent[v], s.tangent[v + 1], s.tangent[v + 2])).normalized(); for (int k = 0; k < 3; ++k) s.tangent.set(v + k, float(t[k])); }
      if (mirrored) for (int64_t t = 0; t + 2 < s.all.size(); t += 3) { const int32_t b = s.all[t + 1]; s.all.set(t + 1, s.all[t + 2]); s.all.set(t + 2, b); }
      s.material = node->get_active_material(i);
      skin.surfaces.push_back(s);
    }
    if (skin.surfaces.is_empty()) continue;
    prepare(skin);
    LocalVector<int32_t> panels;
    panels.resize(skin.positions.size() / 3);
    for (int32_t &p : panels) p = panel;
    skin.fit = sh_fit_mesh(w, type, SH_AXES_GODOT, skin.positions.ptr(), int(panels.size()), skin.indices.ptr(), int(skin.indices.size() / 3), panel < 0 ? nullptr : panels.ptr());
    bend(w, skin);
    show(skin.mesh, "ShuntOwnBody", this);
    skins.push_back(skin);
    if (!Engine::get_singleton()->is_editor_hint()) node->set_visible(false);
  }
}

// A mesh of the engine, with a surface for each of its materials. Null if none of its parts is wanted.
Ref<ArrayMesh> ShuntVehicle::build(const sh_mesh &from, bool (*wanted)(const sh_mesh_part &)) {
  LocalVector<int> kind;
  LocalVector<PackedInt32Array> faces, vertices;
  split(from, wanted, kind, faces, vertices);
  Ref<ArrayMesh> mesh;
  if (kind.is_empty()) return mesh;
  mesh.instantiate();
  for (uint32_t s = 0; s < kind.size(); ++s) {
    PackedVector3Array at, normal;
    PackedVector2Array uv;
    for (int64_t i = 0; i < vertices[s].size(); ++i) {
      const int v = vertices[s][i];
      at.push_back(shunt_axes::vector(from.positions + 3 * v));
      normal.push_back(shunt_axes::vector(from.normals + 3 * v));
      uv.push_back(Vector2(from.uvs[2 * v], from.uvs[2 * v + 1]));
    }
    Array arrays;
    arrays.resize(Mesh::ARRAY_MAX);
    arrays[Mesh::ARRAY_VERTEX] = at; arrays[Mesh::ARRAY_NORMAL] = normal; arrays[Mesh::ARRAY_TEX_UV] = uv; arrays[Mesh::ARRAY_INDEX] = faces[s];
    mesh->add_surface_from_arrays(Mesh::PRIMITIVE_TRIANGLES, arrays);
    mesh->surface_set_material(int(s), material_of(kind[s]));
  }
  return mesh;
}

static bool carries(const sh_mesh_part &p) { return !std::strcmp(p.name, "fork") || !std::strcmp(p.name, "arm"); }
static bool turns_round(const sh_mesh_part &p) { return !carries(p); }

// The belts of a tracked vehicle: one shoe, drawn many times along the way around the wheels.
void ShuntVehicle::draw_belts(sh_world *w, const Ref<Mesh> &own_shoe) {
  sh_mesh from;
  sh_vehicle_type_shoe_mesh(type, &from);
  if (!from.index_count) return;
  const Ref<Mesh> shoe = own_shoe.is_valid() ? own_shoe : Ref<Mesh>(build(from, [](const sh_mesh_part &) { return true; }));
  for (int side = 0; side < 2; ++side) {
    belts[side].instantiate();
    belts[side]->set_transform_format(MultiMesh::TRANSFORM_3D);
    belts[side]->set_mesh(shoe);
    belts[side]->set_instance_count(sh_vehicle_get_shoes(w, id, side, -1, nullptr, 0));
    MultiMeshInstance3D *node = memnew(MultiMeshInstance3D);
    node->set_name(side ? "ShuntTrackRight" : "ShuntTrackLeft");
    node->set_multimesh(belts[side]);
    add_child(node, false, INTERNAL_MODE_BACK);
    made.push_back(node);
  }
  lay_belts(w);
}

void ShuntVehicle::lay_belts(sh_world *w) {
  for (int side = 0; side < 2; ++side) {
    if (belts[side].is_null()) continue;
    sh_shoe at[128];
    const int count = sh_vehicle_get_shoes(w, id, side, -1, at, MIN(128, belts[side]->get_instance_count()));
    belts[side]->set_visible_instance_count(count);      // none once it has come off
    if (!count) continue;
    shoes.resize(12 * belts[side]->get_instance_count());
    float *out = shoes.ptrw();
    for (int i = 0; i < count; ++i, out += 12) {
      const Basis turn(shunt_axes::rotation(at[i].rotation));
      const Vector3 origin = shunt_axes::vector(at[i].position);
      for (int r = 0; r < 3; ++r) { for (int c = 0; c < 3; ++c) out[4 * r + c] = float(turn.rows[r][c]); out[4 * r + 3] = float(origin[r]); }
    }
    belts[side]->set_buffer(shoes);
  }
}

// Tire and rim turn with the wheel; the fork or arm of a motorcycle only follows what the wheel turns on.
void ShuntVehicle::draw_wheel(int wheel) {
  sh_mesh from;
  sh_vehicle_type_wheel_mesh(type, wheel, &from);
  sh_vehicle_info info;
  sh_vehicle_type_info(type, &info);
  for (const bool mount : {false, true}) {
    const Ref<ArrayMesh> mesh = build(from, mount ? carries : turns_round);
    if (mesh.is_null()) continue;
    Node3D *turns = memnew(Node3D);
    turns->set_name(String(mount ? "ShuntFork" : "ShuntWheel") + String::num_int64(wheel));
    add_child(turns, false, INTERNAL_MODE_BACK);
    made.push_back(turns);
    MeshInstance3D *shown = show(mesh, "Mesh", turns);
    if (!mount && info.wheel_position[wheel][1] < 0) shown->set_rotation(Vector3(0, 0, real_t(Math::PI)));      // its outside faces left: turned round on the right
    (mount ? mounts : wheel_nodes)[uint32_t(wheel)] = turns;
  }
}

// ---- for scripts and the editor --------------------------------------------------------------------------------------------------------------

void ShuntVehicle::_bind_methods() {
  ClassDB::bind_method(D_METHOD("place", "where", "speed"), &ShuntVehicle::place, DEFVAL(0.0));
  ClassDB::bind_method(D_METHOD("repair"), &ShuntVehicle::repair);
  ClassDB::bind_method(D_METHOD("add_force", "force", "position"), &ShuntVehicle::add_force);
  ClassDB::bind_method(D_METHOD("hitch", "trailer", "bring"), &ShuntVehicle::hitch, DEFVAL(true));
  ClassDB::bind_method(D_METHOD("unhitch", "at_once"), &ShuntVehicle::unhitch, DEFVAL(false));
  ClassDB::bind_method(D_METHOD("cut_tire", "wheel"), &ShuntVehicle::cut_tire);
  ClassDB::bind_method(D_METHOD("get_state"), &ShuntVehicle::get_state);
  ClassDB::bind_method(D_METHOD("get_wheels"), &ShuntVehicle::get_wheels);
  ClassDB::bind_method(D_METHOD("get_damage"), &ShuntVehicle::get_damage);
  ClassDB::bind_method(D_METHOD("get_speed_kmh"), &ShuntVehicle::get_speed_kmh);
  ClassDB::bind_method(D_METHOD("get_id"), &ShuntVehicle::get_id);
  ClassDB::bind_method(D_METHOD("describe"), &ShuntVehicle::describe);
#define PROPERTY(type, name, ...) \
  ClassDB::bind_method(D_METHOD("set_" #name, #name), &ShuntVehicle::set_##name); \
  ClassDB::bind_method(D_METHOD("get_" #name), &ShuntVehicle::get_##name); \
  ADD_PROPERTY(PropertyInfo(type, #name, ##__VA_ARGS__), "set_" #name, "get_" #name)
  PROPERTY(Variant::STRING, vehicle_file, PROPERTY_HINT_FILE, "*.json");
  PROPERTY(Variant::BOOL, player_input);
  PROPERTY(Variant::BOOL, detail_by_distance);
  PROPERTY(Variant::FLOAT, impact_threshold, PROPERTY_HINT_RANGE, "0,1000000,100,suffix:N");
  PROPERTY(Variant::INT, collision_layer, PROPERTY_HINT_LAYERS_3D_PHYSICS);
  ADD_GROUP("Controls", "");
  PROPERTY(Variant::FLOAT, steer, PROPERTY_HINT_RANGE, "-1,1");
  PROPERTY(Variant::FLOAT, throttle, PROPERTY_HINT_RANGE, "0,1");
  PROPERTY(Variant::FLOAT, brake, PROPERTY_HINT_RANGE, "0,1");
  PROPERTY(Variant::FLOAT, handbrake, PROPERTY_HINT_RANGE, "0,1");
  PROPERTY(Variant::FLOAT, clutch, PROPERTY_HINT_RANGE, "0,1");
  PROPERTY(Variant::INT, gear);
  PROPERTY(Variant::INT, device, PROPERTY_HINT_ENUM, "Keyboard,Gamepad,Wheel");
  PROPERTY(Variant::BOOL, ignition);
  ADD_GROUP("Assists", "");
  PROPERTY(Variant::FLOAT, abs_assist, PROPERTY_HINT_RANGE, "0,1");
  PROPERTY(Variant::FLOAT, traction_assist, PROPERTY_HINT_RANGE, "0,1");
  PROPERTY(Variant::FLOAT, stability_assist, PROPERTY_HINT_RANGE, "0,1");
  PROPERTY(Variant::FLOAT, steering_assist, PROPERTY_HINT_RANGE, "0,1");
  PROPERTY(Variant::FLOAT, countersteer_assist, PROPERTY_HINT_RANGE, "0,1");
  PROPERTY(Variant::BOOL, auto_gears);
  PROPERTY(Variant::BOOL, auto_clutch);
  PROPERTY(Variant::BOOL, auto_reverse);
  ADD_GROUP("Look", "");
  PROPERTY(Variant::COLOR, paint);
  PROPERTY(Variant::DICTIONARY, materials);
#undef PROPERTY
  ADD_SIGNAL(MethodInfo("impact", PropertyInfo(Variant::FLOAT, "force"), PropertyInfo(Variant::VECTOR3, "position")));
  ADD_SIGNAL(MethodInfo("panel_torn_off", PropertyInfo(Variant::STRING, "panel")));
  ADD_SIGNAL(MethodInfo("wheel_lost", PropertyInfo(Variant::INT, "wheel")));
  ADD_SIGNAL(MethodInfo("tire_flat", PropertyInfo(Variant::INT, "wheel")));
}
