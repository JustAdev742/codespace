// Render meshes that follow the structure: the generated body, or a car model the host brings.
//
// Every vertex hangs on up to four nodes (or on the two ends of one frame member) and on up to three contact points of
// the skin, whose dents it shares. A sheet that is squeezed in its own plane keeps its length by folding: a wave of
// length l and height A is longer than its base by the share e = (pi A / l)^2, so where the structure has made the
// sheet shorter by e, folds of height A = l sqrt(e) / pi appear along fixed creases. Everything follows from the
// present shape of the structure, so a replay shows the same wreck.
#pragma once
#include "body.h"
#include "vehicle.h"

namespace sh {

enum Axes : int32_t { kZUp, kYUp, kYUpLeft, kUnreal, kUnity, kGodot };       // see SH_AXES_* in shunt.h
// Front faces of the core are counter-clockwise. Mirrored axes turn them round, which is what Babylon.js and Unreal want; Unity and Godot see it the other way.
inline bool turned(int axes) { return axes == kUnity || axes == kGodot; }
v3 toAxes(int axes, v3 v);                                  // core to host, without Unreal's factor of 100
v3 fromAxes(int axes, v3 v);

struct FitVertex { int16_t node[4]; float w[4]; int16_t point[3]; float pw[3]; float crease[2]; int16_t panel, comp; };
struct NodePose { quat q; v3 t; };                          // a point X of the model is now at t + rotate(q, X), in the axes of the vehicle

struct Fit {
  const Model* m; int axes; Array<FitVertex> v; Array<v3> pos, nrm;
  Array<int32_t> idx, adjStart, adj; struct Flat { float a, b, c; float l[3]; }; Array<Flat> flat;     // inverse of each triangle's rest shape; squared edge lengths
  Array<v3> out, normal, face; Array<float> squeeze; Array<uint8_t> torn; uint32_t tornSum = 0; int leg0 = 0, leg1 = 0;      // vertices of the landing legs, which are modelled folded up
  explicit Fit(const Allocator* al) : m(nullptr), axes(0), v(al), pos(al), nrm(al), idx(al), adjStart(al), adj(al), flat(al), out(al), normal(al), face(al), squeeze(al), torn(al) {}
  // Poses of all nodes (nullptr: undamaged). Fills out, normal and torn. Returns whether the set of torn triangles changed.
  bool pose(const NodePose* n, const Vehicle& car);
};
void fitMesh(const Model& m, const BodyMesh& mesh, int axes, Fit& out);
// A mesh of the host: normals are taken from the triangles, panels from the nearest part of the generated body unless given.
void fitMesh(const Model& m, const BodyMesh& body, const v3* pos, int nv, const int32_t* idx, int nt, const int32_t* panels, int axes, Fit& out);

}  // namespace sh
