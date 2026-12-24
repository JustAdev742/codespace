#include "shunt_soft_ground.h"

#include <cstring>

#include <godot_cpp/classes/box_shape3d.hpp>
#include <godot_cpp/classes/collision_shape3d.hpp>
#include <godot_cpp/classes/engine.hpp>
#include <godot_cpp/classes/mesh_instance3d.hpp>
#include <godot_cpp/classes/standard_material3d.hpp>

#include "shunt_world.h"

using namespace godot;

static constexpr int kPiece = 64;      // squares along one side of a piece of the mesh

void ShuntSoftGround::set_surface(const String &s) {
  if (is_in_group("shunt_" + surface)) remove_from_group("shunt_" + surface);
  surface = s;
  add_to_group("shunt_" + surface);
}

void ShuntSoftGround::_notification(int what) {
  switch (what) {
    case NOTIFICATION_ENTER_TREE:      // before the world looks for ground
      if (!is_in_group("shunt_" + surface)) add_to_group("shunt_" + surface);
      if (made.is_empty()) rebuild();
      break;
    case NOTIFICATION_READY: set_process(!Engine::get_singleton()->is_editor_hint()); set_process_priority(110); break;      // after the world
    case NOTIFICATION_PROCESS: update(); break;
    default: break;
  }
}

void ShuntSoftGround::rebuild() {
  if (!is_inside_tree()) return;
  for (Node *n : made) { remove_child(n); n->queue_free(); }
  made.clear(); pieces.clear(); seen = -1;
  nx = int(Math::ceil(size.x * ShuntWorld::kRutCells)); nz = int(Math::ceil(size.y * ShuntWorld::kRutCells)); dx = float(size.x) / nx; dz = float(size.y) / nz;
  now.resize((nx + 1) * (nz + 1)); drawn.resize(now.size());
  for (float &d : now) d = 0;
  for (float &d : drawn) d = 0;

  Ref<BoxShape3D> box; box.instantiate(); box->set_size(Vector3(size.x, 1, size.y));
  CollisionShape3D *body = memnew(CollisionShape3D); body->set_shape(box); body->set_position(Vector3(0, -0.5f, 0));
  add_child(body, false, INTERNAL_MODE_BACK); made.push_back(body);

  Ref<Material> look = material;
  if (look.is_null()) {
    Ref<StandardMaterial3D> plain; plain.instantiate(); plain->set_albedo(Color(0.23f, 0.15f, 0.09f)); plain->set_roughness(0.6f); plain->set_flag(BaseMaterial3D::FLAG_ALBEDO_FROM_VERTEX_COLOR, true);
    look = plain;
  }
  for (int z = 0; z < nz; z += kPiece) for (int x = 0; x < nx; x += kPiece) {
    Piece p; p.mesh.instantiate(); p.x = x; p.z = z; p.nx = MIN(kPiece, nx - x); p.nz = MIN(kPiece, nz - z);
    shape(p); pieces.push_back(p);
    MeshInstance3D *drawing = memnew(MeshInstance3D); drawing->set_mesh(p.mesh); drawing->set_material_override(look);
    add_child(drawing, false, INTERNAL_MODE_BACK); made.push_back(drawing);
  }
}

void ShuntSoftGround::shape(const Piece &p) const {
  const int row = p.nx + 1, count = row * (p.nz + 1);
  PackedVector3Array at, normal; PackedVector2Array uv, uv2; PackedColorArray colour; PackedInt32Array index;
  at.resize(count); normal.resize(count); uv.resize(count); uv2.resize(count); colour.resize(count); index.resize(6 * p.nx * p.nz);
  Vector3 *a = at.ptrw(), *n = normal.ptrw(); Vector2 *u = uv.ptrw(), *u2 = uv2.ptrw(); Color *c = colour.ptrw(); int32_t *t = index.ptrw();
  for (int j = 0, k = 0; j <= p.nz; ++j) for (int i = 0; i <= p.nx; ++i, ++k) {
    const int x = p.x + i, z = p.z + j; const float d = deep(x, z), shade = 1 - 0.55f * CLAMP(d * 12, 0.0f, 1.0f);
    a[k] = Vector3(x * dx - size.x / 2, -d, z * dz - size.y / 2);
    n[k] = Vector3((deep(x + 1, z) - deep(x - 1, z)) / (2 * dx), 1, (deep(x, z + 1) - deep(x, z - 1)) / (2 * dz)).normalized();
    u[k] = Vector2(x * dx, z * dz); u2[k] = Vector2(d, 0); c[k] = Color(shade, shade, shade);
  }
  for (int j = 0; j < p.nz; ++j) for (int i = 0; i < p.nx; ++i) {      // Godot sees a front where the corners run clockwise
    const int q = j * row + i;
    *t++ = q; *t++ = q + 1; *t++ = q + row + 1; *t++ = q; *t++ = q + row + 1; *t++ = q + row;
  }
  Array all; all.resize(Mesh::ARRAY_MAX);
  all[Mesh::ARRAY_VERTEX] = at; all[Mesh::ARRAY_NORMAL] = normal; all[Mesh::ARRAY_TEX_UV] = uv; all[Mesh::ARRAY_TEX_UV2] = uv2; all[Mesh::ARRAY_COLOR] = colour; all[Mesh::ARRAY_INDEX] = index;
  Ref<ArrayMesh> mesh = p.mesh; mesh->clear_surfaces(); mesh->add_surface_from_arrays(Mesh::PRIMITIVE_TRIANGLES, all);
}

bool ShuntSoftGround::changed(const Piece &p) const {      // with one corner more all round, because normals look at their neighbours
  const int x0 = MAX(p.x - 1, 0), count = MIN(p.x + p.nx + 1, nx) - x0 + 1;
  for (int z = MAX(p.z - 1, 0); z <= MIN(p.z + p.nz + 1, nz); ++z) if (std::memcmp(&now[z * (nx + 1) + x0], &drawn[z * (nx + 1) + x0], sizeof(float) * count)) return true;
  return false;
}

void ShuntSoftGround::update() {
  ShuntWorld *world = ShuntWorld::of(this);
  if (!world || world->get_rut_version() == seen) return;
  seen = world->get_rut_version();
  // The corners of the mesh lie anywhere between the cells of the ground: read one more cell all round, and blend.
  const Vector3 corner = get_global_position() - Vector3(size.x / 2, 0, size.y / 2);
  const int x0 = int(Math::floor(corner.x * ShuntWorld::kRutCells - 0.5f)), z0 = int(Math::floor(corner.z * ShuntWorld::kRutCells - 0.5f)), wide = nx + 3, high = nz + 3;
  const PackedFloat32Array cells = world->read_ruts(x0, z0, wide, high); const float *c = cells.ptr();
  for (int j = 1; j < nz; ++j) for (int i = 1; i < nx; ++i) {      // the rim stays level, to meet the ground around
    float u = float((corner.x + i * dx) * ShuntWorld::kRutCells - 0.5f - x0), v = float((corner.z + j * dz) * ShuntWorld::kRutCells - 0.5f - z0);
    const int a = CLAMP(int(u), 0, wide - 2), b = CLAMP(int(v), 0, high - 2), k = b * wide + a;
    u -= a; v -= b;
    now[j * (nx + 1) + i] = (c[k] * (1 - u) + c[k + 1] * u) * (1 - v) + (c[k + wide] * (1 - u) + c[k + wide + 1] * u) * v;
  }
  for (const Piece &p : pieces) if (changed(p)) shape(p);
  for (uint32_t k = 0; k < now.size(); ++k) drawn[k] = now[k];
}

void ShuntSoftGround::_bind_methods() {
  ClassDB::bind_method(D_METHOD("set_size", "size"), &ShuntSoftGround::set_size);
  ClassDB::bind_method(D_METHOD("get_size"), &ShuntSoftGround::get_size);
  ClassDB::bind_method(D_METHOD("set_surface", "surface"), &ShuntSoftGround::set_surface);
  ClassDB::bind_method(D_METHOD("get_surface"), &ShuntSoftGround::get_surface);
  ClassDB::bind_method(D_METHOD("set_material", "material"), &ShuntSoftGround::set_material);
  ClassDB::bind_method(D_METHOD("get_material"), &ShuntSoftGround::get_material);
  ADD_PROPERTY(PropertyInfo(Variant::VECTOR2, "size", PROPERTY_HINT_NONE, "suffix:m"), "set_size", "get_size");
  ADD_PROPERTY(PropertyInfo(Variant::STRING, "surface", PROPERTY_HINT_ENUM_SUGGESTION, "mud,sand,snow"), "set_surface", "get_surface");
  ADD_PROPERTY(PropertyInfo(Variant::OBJECT, "material", PROPERTY_HINT_RESOURCE_TYPE, "BaseMaterial3D,ShaderMaterial"), "set_material", "get_material");
}
