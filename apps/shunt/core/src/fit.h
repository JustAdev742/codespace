// Render meshes that follow the structure: the generated body, or a car model the host brings.
//
// Every vertex hangs on up to four nodes (or on the two ends of one frame member) and on up to three contact points of
// the skin, whose dents it shares. Sheet metal hardly stretches or shrinks: squeezed in its own plane it folds, flat between
// sharp creases that run across the push. With creases l / 2 apart, a sheet that has become shorter by the share e stands
// up by A = l / 4 sqrt(2 e - e^2) to either side (Pythagoras on one flank). Where the creases of a sheet will be is part of
// the sheet; how high they stand follows from the present shape of the structure, so a replay shows the same wreck.
// A sheet stays in one piece: when the structure behind it comes apart it goes with the larger part. It does not go through a tire.
#pragma once
#include "body.h"
#include "simd.h"
#include "vehicle.h"

namespace sh {

enum Axes : int32_t { kZUp, kYUp, kYUpLeft, kUnreal, kUnity, kGodot };       // see SH_AXES_* in shunt.h
// Front faces of the core are counter-clockwise. Mirrored axes turn them round, which is what Babylon.js and Unreal want; Unity and Godot see it the other way.
inline bool turned(int axes) { return axes == kUnity || axes == kGodot; }
v3 toAxes(int axes, v3 v);                                  // core to host, without Unreal's factor of 100
v3 fromAxes(int axes, v3 v);

struct FitVertex { int16_t node[4]; float w[4]; int16_t point[3]; float pw[3]; float fold[4]; int32_t lead; int16_t panel, comp, sheet, facet[2]; float fw; bool bone; };      // fold: height of the creases for a push along each of four directions; lead: vertex it moves with
struct Sheet { v3 u, v; int16_t node[24]; int n; bool whole; int16_t comp; };        // main directions in its surface, the nodes it hangs on; whole: does not come apart
// Closures (bonnet, boot) are flat between their nodes and bend along the lines from node to node: triangles of nodes, each of which moves as one plate; near a line the two plates blend (`fw`: share of the second).
struct Facet { int16_t node[3]; v3 X, N; float a, b, c; };   // first corner and normal as built; inverse of its shape, as in Fit::Flat
struct FitWheel { v3 at, axis, was; float R, half; };        // a tire, in the axes of the vehicle, and where it was when built
struct NodePose { quat q; v3 t; };                          // a point X of the model is now at t + rotate(q, X), in the axes of the vehicle

enum Way : uint8_t { kFolds, kTwin, kFollows };             // a vertex of the skin; one that lies on its lead and moves with it; one of the inside, which only follows the structure
constexpr float kStir = 8e-4f;                              // [m], and as an angle [rad]: below this a wreck looks the same
constexpr float kRub = 2.5e-3f;                             // [m]: the same for a tire against the sheet it touches; it is kept 10 mm away
constexpr int16_t kTorn = -2, kSame = -3;
enum Still : uint8_t { kMoves, kAsBuilt, kUnchanged };      // what a vertex does compared with the last time
struct Fit {
  const Model* m; int axes; Array<FitVertex> v; Array<v3> pos, nrm;
  Array<int32_t> idx, adjStart, adj; Array<Sheet> sheet; Array<Facet> facet; struct Flat { float a, b, c, area; float far[3]; float e[2], f[2]; }; Array<Flat> flat;     // inverse of each triangle's rest shape; its area; how long its edges can get before it has torn, squared; its two axes along the main directions of the sheet
  Array<v3> out, normal, face, strain, squeeze, plain; Array<float> worn; Array<uint8_t> torn, still;
  Array<uint8_t> way; Array<int32_t> skin, skinTri; Array<int16_t> piece;       // way: see Way; skin: vertices that fold and dent, and the triangles their strain is measured on; piece: what each triangle belongs to, or kTorn, or kSame if none of its corners has moved
  Array<v3> seen, seenDent, seenWheel, low, high; Array<int16_t> seenComp; uint32_t seenGlass = 0, moves = 0; float seenLegs = 0; bool posed = false;       // what the present shape was made from, and how often it has changed
  Array<int16_t> pointSheet, nodeSheet; Array<int32_t> pointFirst, nodeFirst; Array<uint8_t> stirred;      // the sheets that hang on each contact point and on each node; the sheets to do again; low, high: the box each sheet is in
  // strain, squeeze: strain along u, along v, and shear, of a triangle and around a vertex; worn: how badly the paint has suffered, 0 to 1; still: see Still; plain: mean normal of the faces as built, which the smooth one `nrm` differs from
  uint32_t tornSum = 0; int leg0 = 0, leg1 = 0;      // vertices of the landing legs, which are modelled folded up
  explicit Fit(const Allocator* al) : m(nullptr), axes(0), v(al), pos(al), nrm(al), idx(al), adjStart(al), adj(al), sheet(al), facet(al), flat(al), out(al), normal(al), face(al), strain(al), squeeze(al), plain(al), worn(al), torn(al), still(al), way(al), skin(al), skinTri(al), piece(al), seen(al), seenDent(al), seenWheel(al), low(al), high(al), seenComp(al), pointSheet(al), nodeSheet(al), pointFirst(al), nodeFirst(al), stirred(al) {}
  // Poses of all nodes (nullptr: undamaged). Fills out, normal and torn. Returns whether the set of torn triangles changed.
  // Only sheets with a node or dent that has moved by more than kStir since they were last drawn, or a tire by kRub, are done again; `moves` counts the calls with any.
  bool pose(const NodePose* n, const Vehicle& car, const FitWheel* wheel = nullptr, int wheels = 0);
};
void fitMesh(const Model& m, const BodyMesh& mesh, int axes, Fit& out);
// A mesh of the host: normals are taken from the triangles, panels from the nearest part of the generated body unless given.
void fitMesh(const Model& m, const BodyMesh& body, const v3* pos, int nv, const int32_t* idx, int nt, const int32_t* panels, int axes, Fit& out);

}  // namespace sh
