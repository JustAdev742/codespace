// Between the core (x forward, y left, z up) and Godot (z forward as models have it, x left, y up). Both are right-handed, so the axes only
// change places, for rotations as well.
#pragma once

#include <godot_cpp/variant/transform3d.hpp>

#include "shunt/shunt.h"

namespace shunt_axes {
inline godot::Vector3 vector(const float v[3]) { return godot::Vector3(v[1], v[2], v[0]); }
inline godot::Vector3 point(const double p[3]) { return godot::Vector3(godot::real_t(p[1]), godot::real_t(p[2]), godot::real_t(p[0])); }
inline godot::Quaternion rotation(const float q[4]) { return godot::Quaternion(q[1], q[2], q[0], q[3]); }
inline godot::Transform3D pose(const sh_transform &t) { return godot::Transform3D(godot::Basis(rotation(t.rotation)), point(t.position)); }

inline void vector(const godot::Vector3 &v, float out[3]) { out[0] = float(v.z); out[1] = float(v.x); out[2] = float(v.y); }
inline void point(const godot::Vector3 &p, double out[3]) { out[0] = p.z; out[1] = p.x; out[2] = p.y; }
inline void rotation(const godot::Quaternion &q, float out[4]) { out[0] = float(q.z); out[1] = float(q.x); out[2] = float(q.y); out[3] = float(q.w); }
}  // namespace shunt_axes
