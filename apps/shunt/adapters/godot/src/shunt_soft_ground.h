// A level patch of soft ground whose surface sinks where wheels have been: a mud pit, a beach, a snow field. Its origin is the middle of its
// top, and it must not be turned. Leave an opening for it in the mesh of the ground around, or its ruts are hidden below that; collision shapes
// may go on underneath. Vertex colours get darker with the depth of a rut, and UV2.x is that depth in metres, for materials that show wet ruts.
#pragma once

#include <godot_cpp/classes/array_mesh.hpp>
#include <godot_cpp/classes/material.hpp>
#include <godot_cpp/classes/static_body3d.hpp>
#include <godot_cpp/templates/local_vector.hpp>

class ShuntSoftGround : public godot::StaticBody3D {
  GDCLASS(ShuntSoftGround, godot::StaticBody3D)

public:
  void set_size(const godot::Vector2 &s) { size = s.max(godot::Vector2(1, 1)); rebuild(); }
  godot::Vector2 get_size() const { return size; }
  void set_surface(const godot::String &s);
  godot::String get_surface() const { return surface; }
  void set_material(const godot::Ref<godot::Material> &m) { material = m; rebuild(); }
  godot::Ref<godot::Material> get_material() const { return material; }

protected:
  static void _bind_methods();
  void _notification(int what);

private:
  struct Piece { godot::Ref<godot::ArrayMesh> mesh; int x, z, nx, nz; };

  void rebuild();
  void update();
  float deep(int x, int z) const { return now[godot::CLAMP(z, 0, nz) * (nx + 1) + godot::CLAMP(x, 0, nx)]; }
  bool changed(const Piece &p) const;
  void shape(const Piece &p) const;

  godot::Vector2 size = godot::Vector2(20, 20);
  godot::String surface = "mud";
  godot::Ref<godot::Material> material;
  godot::LocalVector<Piece> pieces;
  godot::LocalVector<godot::Node *> made;
  godot::LocalVector<float> now, drawn;      // depth at the corners of the mesh, now and as it was drawn last
  int nx = 0, nz = 0, seen = -1;
  float dx = 0, dz = 0;
};
