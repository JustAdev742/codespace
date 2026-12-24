// The physics world behind a scene: it copies the scene's static collision into the core, steps all vehicles once per frame, and passes pushes
// between vehicles and Godot's moving bodies both ways. The first ShuntVehicle makes one if the scene has none.
#pragma once

#include <godot_cpp/classes/collision_object3d.hpp>
#include <godot_cpp/classes/node3d.hpp>
#include <godot_cpp/classes/physics_body3d.hpp>
#include <godot_cpp/templates/hash_map.hpp>
#include <godot_cpp/templates/local_vector.hpp>

#include "shunt/shunt.h"

class ShuntVehicle;

class ShuntWorld : public godot::Node {
  GDCLASS(ShuntWorld, godot::Node)

public:
  ShuntWorld();
  ~ShuntWorld();

  static ShuntWorld *of(godot::Node *node);      // the world of the scene that a node is in

  void add_ground(godot::Node3D *body);
  void remove_ground(godot::Node3D *body);
  void set_wind(const godot::Vector3 &wind);
  godot::PackedByteArray save_state() const;
  bool restore_state(const godot::PackedByteArray &state);
  void step(double delta);

  // What the ground is made of. A new name makes a new kind of ground, for the group "shunt_<name>".
  bool set_surface(const godot::String &name, const godot::Dictionary &values, const godot::String &like = "");
  godot::Dictionary get_surface(const godot::String &name) const;
  godot::String surface_name(int id) const { return id >= 0 && id < int(names.size()) ? names[id] : godot::String(); }

  // What wheels leave in soft ground: how far it lies below where it was made [m], heaps below zero.
  static constexpr int kRutCells = 16;                         // per metre
  double get_rut_depth(const godot::Vector3 &at) const;
  godot::PackedFloat32Array read_ruts(int x, int z, int count_x, int count_z) const;      // cell (i, k) reaches from i / 16 to (i + 1) / 16 along x, likewise z; x first
  void clear_ruts();
  int get_rut_version() const { return rut_version; }          // changes whenever ruts change
  void set_rut_area(int area) { rut_area = area; }
  int get_rut_area() const { return rut_area; }

  void set_step_rate(int hz) { step_rate = hz; }
  int get_step_rate() const { return step_rate; }
  void set_ground_mask(uint32_t mask) { ground_mask = mask; }
  uint32_t get_ground_mask() const { return ground_mask; }
  void set_default_surface(int surface) { default_surface = surface; }
  int get_default_surface() const { return default_surface; }
  void set_standard_distance(double d) { standard_distance = d; }
  double get_standard_distance() const { return standard_distance; }
  void set_traffic_distance(double d) { traffic_distance = d; }
  double get_traffic_distance() const { return traffic_distance; }
  double get_step_milliseconds() const { return milliseconds; }

  sh_world *core() const { return w; }
  sh_vehicle_type *type_of(const godot::String &json, godot::String &errors);      // vehicles made from the same file share one design
  void add(ShuntVehicle *v);
  void remove(ShuntVehicle *v);

protected:
  static void _bind_methods();
  void _notification(int what);

private:
  struct Patch { int mesh = -1; godot::LocalVector<int> heightfields; };
  struct Triangles;
  struct Moving { uint64_t node; int id; godot::Transform3D shape; bool pushed, seen; };      // a body of Godot's near a vehicle

  bool is_ground(const godot::Node *node) const;
  int surface_of(const godot::Node *node) const;
  void collect(godot::Node3D *body, Triangles &out, Patch &patch) const;
  Patch send(const Triangles &t, Patch patch) const;
  void forget(const Patch &patch) const;
  void build_ground();
  void gather(godot::Node *node, godot::LocalVector<godot::Node3D *> &out) const;
  void node_added(godot::Node *node);
  void node_removed(godot::Node *node);
  void find_bodies();

  sh_world *w = nullptr;
  godot::LocalVector<godot::String> names;                     // of surfaces, by id
  int step_rate = 400, default_surface = 0, rut_area = 4096, rut_version = 0;
  uint32_t ground_mask = 1;
  double standard_distance = 60, traffic_distance = 150, milliseconds = 0;
  bool built = false;
  Patch level;                                                // the static bodies that were there from the start, as one mesh
  godot::LocalVector<uint64_t> in_level, waiting;
  godot::HashMap<uint64_t, Patch> extra;                      // those that came later
  godot::LocalVector<Moving> bodies;
  godot::LocalVector<ShuntVehicle *> vehicles;
  godot::HashMap<godot::String, sh_vehicle_type *> types;
};
