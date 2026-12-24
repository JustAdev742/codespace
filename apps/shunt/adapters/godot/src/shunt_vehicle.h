// A vehicle that drives, flexes, crumples and breaks. Its origin is on the ground under the middle of the front axle, and it looks along +z, as
// Godot's VehicleBody3D and imported models do. The node goes where the physics says.
#pragma once

#include <godot_cpp/classes/array_mesh.hpp>
#include <godot_cpp/classes/material.hpp>
#include <godot_cpp/classes/mesh_instance3d.hpp>
#include <godot_cpp/classes/multi_mesh.hpp>
#include <godot_cpp/classes/node3d.hpp>
#include <godot_cpp/classes/physics_body3d.hpp>
#include <godot_cpp/templates/local_vector.hpp>

#include "shunt/shunt.h"

class ShuntWorld;

class ShuntVehicle : public godot::Node3D {
  GDCLASS(ShuntVehicle, godot::Node3D)

public:
  ~ShuntVehicle();

  void before_step(double delta, int level);
  void after_step();
  godot::RID proxy() const;
  void leave_to_core(godot::PhysicsBody3D *body);      // Godot's own collision between this body and the vehicle ends

  void place(const godot::Transform3D &where, double speed);
  void repair();
  void add_force(const godot::Vector3 &force, const godot::Vector3 &position);
  bool hitch(ShuntVehicle *trailer, bool bring);
  void unhitch(bool at_once);
  void cut_tire(int wheel);
  godot::Dictionary get_state() const;
  godot::Array get_wheels() const;
  godot::Dictionary get_damage() const;
  double get_speed_kmh() const { return state.speed * 3.6; }
  godot::String describe();
  int get_id() const { return id; }

#define FIELD(type, name, initial) \
  void set_##name(type v) { name = v; } \
  type get_##name() const { return name; } \
  type name = initial;
  FIELD(godot::String, vehicle_file, "res://addons/shunt/vehicles/hatch.json")
  FIELD(bool, player_input, true)
  FIELD(double, steer, 0) FIELD(double, throttle, 0) FIELD(double, brake, 0) FIELD(double, handbrake, 0) FIELD(double, clutch, 0)
  FIELD(int, gear, 1) FIELD(int, device, SH_KEYBOARD) FIELD(bool, ignition, true)
  FIELD(double, abs_assist, 1) FIELD(double, traction_assist, 0.5) FIELD(double, stability_assist, 0.5) FIELD(double, steering_assist, 0.7) FIELD(double, countersteer_assist, 0.5)
  FIELD(bool, auto_gears, true) FIELD(bool, auto_clutch, true) FIELD(bool, auto_reverse, true)
  FIELD(bool, detail_by_distance, true)
  FIELD(double, impact_threshold, 5000)
  FIELD(uint32_t, collision_layer, 1)
  FIELD(godot::Color, paint, godot::Color(0.03f, 0.18f, 0.5f))
  FIELD(godot::Dictionary, materials, godot::Dictionary())
#undef FIELD

protected:
  static void _bind_methods();
  void _notification(int what);

private:
  // A mesh that bends with the vehicle; each of its surfaces has its own vertices.
  struct Skin {
    struct Surface {
      godot::PackedVector3Array at, normal;
      godot::PackedVector2Array uv, uv2;
      godot::PackedColorArray color;
      godot::PackedFloat32Array tangent;
      godot::PackedInt32Array all, shown;      // its triangles, and those that have not torn
      godot::Ref<godot::Material> material;
    };
    sh_fit *fit = nullptr;
    godot::Ref<godot::ArrayMesh> mesh;
    godot::LocalVector<Surface> surfaces;
    godot::LocalVector<float> positions, normals;      // of all surfaces, one after the other
    godot::LocalVector<int32_t> indices;
  };

  godot::String read_file();
  void enter();
  void leave();
  void preview();
  void read_player();
  void read_state();
  void announce();
  void draw(sh_world *w);
  void draw_generated(sh_world *w);
  void draw_own(sh_world *w, const godot::LocalVector<godot::MeshInstance3D *> &all);
  void draw_wheel(int wheel);
  void draw_belts(sh_world *w, const godot::Ref<godot::Mesh> &own_shoe);
  void lay_belts(sh_world *w);
  void prepare(Skin &skin);
  void bend(sh_world *w, Skin &skin);
  godot::Ref<godot::Material> material_of(int kind);
  godot::Ref<godot::ArrayMesh> build(const sh_mesh &from, bool (*wanted)(const sh_mesh_part &));
  godot::MeshInstance3D *show(const godot::Ref<godot::ArrayMesh> &mesh, const char *name, godot::Node *parent);

  ShuntWorld *world = nullptr;
  sh_vehicle_type *type = nullptr;
  int id = -1;
  bool entered = false;
  sh_vehicle_state state = {};
  uint32_t drawn = 0, flat = 0, lost = 0, torn = 0;
  bool moving = false;
  godot::Transform3D start;
  godot::LocalVector<Skin> skins;
  godot::LocalVector<godot::Node3D *> wheel_nodes, mounts;
  godot::LocalVector<godot::Node *> made;
  godot::Ref<godot::MultiMesh> belts[2];     // the shoes of a tracked vehicle, left and right
  godot::PackedFloat32Array shoes;
  godot::PhysicsBody3D *body = nullptr;      // for ray casts and characters
  godot::Ref<godot::Material> kinds[16];
};
