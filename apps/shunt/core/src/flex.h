// How an undamaged frame flexes: a handful of its natural vibrations on top of the rigid body.
//
// Every mode k is a shape phi_k of the whole frame, scaled to unit modal mass. Its amplitude q_k is one more unknown of the step:
//     q'' + 2 zeta w q' + w^2 q = sum of phi_k at every mount times the force there,
// solved together with the rigid body, the wheel carriers and the suspension (floating frame of reference with free-free modes,
// Shabana, Dynamics of Multibody Systems, 4th ed. 2013, ch. 5 and 6). The modes are orthogonal to every rigid motion, so they
// neither carry momentum nor feel gravity. The moment the structure has to wake up, the shape and its speed are handed to the
// nodes themselves.
//
// Which modes: the lowest ones of the frame would include every wing and tailpipe that shakes on its own. What the car feels is
// how the points give way that the suspension and the coupling hold on to. So the frame is loaded there, once per direction; the
// few shapes that make up most of the answers span a space, and the vibrations within that space are the modes (load-dependent
// Ritz vectors; Wilson, Yuan & Dickens, Earthquake Engineering & Structural Dynamics 10, 1982).
#pragma once
#include "mem.h"
#include "blocksolver.h"

namespace sh {

constexpr int kModes = 6;
struct FlexNode {                               // what a node does per unit of each mode, model axes: d[axis].v[k] displacement, t[axis].v[k] turn
  Vec6 d[3], t[3];
  static float sum(const Vec6& a, const Vec6& q) { return hsum(load4(a.v) * load4(q.v) + load4(a.v + 4) * load4(q.v + 4)); }
  static f4 sums(const Vec6* a, const Vec6& q) {      // three sums over the modes at once, x y z and rubbish
    const f4 p = load4(q.v), r = load4(q.v + 4), x = load4(a[0].v) * p + load4(a[0].v + 4) * r, y = load4(a[1].v) * p + load4(a[1].v + 4) * r, z = load4(a[2].v) * p + load4(a[2].v + 4) * r;
    const f4 xy = shuffle4<0, 1, 0, 1>(x, y) + shuffle4<2, 3, 2, 3>(x, y), zz = z + shuffle4<2, 3, 2, 3>(z, z); return shuffle4<0, 2, 0, 0>(xy, zz) + shuffle4<1, 3, 1, 1>(xy, zz);
  }
  v3 move(const Vec6& q) const { return xyz(sums(d, q)); }
  v3 turn(const Vec6& q) const { return xyz(sums(t, q)); }
  Vec6 load(v3 f, v3 m) const {                 // the force on every mode of a force and a moment at the node
    Vec6 o; for (int k = 0; k < 8; k += 4) store4(o.v + k, load4(d[0].v + k) * splat(f.x) + load4(d[1].v + k) * splat(f.y) + load4(d[2].v + k) * splat(f.z) + load4(t[0].v + k) * splat(m.x) + load4(t[1].v + k) * splat(m.y) + load4(t[2].v + k) * splat(m.z));
    return o;
  }
};
struct FlexStrain { Vec6 d[6]; };                // of one member: its deformation per unit of each mode
struct FlexDef {
  Array<FlexNode> node; int n = 0;              // modes in use, 0: the frame counts as rigid
  Vec6 k, c, rest;                              // stiffness w^2, damping 2 zeta w, amplitudes when the car stands on flat ground
  Array<FlexStrain> strain; float calm = 0;     // with less energy in the modes than this no member is anywhere near its strength [J]
  float part = 0;                               // of how far the frame gives way under steady loads at its mounts, the share that these modes account for
  explicit FlexDef(const Allocator* al) : node(al), strain(al) { k.zero(); c.zero(); rest.zero(); }
};

struct Model; struct Structure; struct BeamDef;
void findModes(Model& m);
struct Element { int a, b; double k[12][12]; };  // stiffness of one member between its two nodes: x y z and three turns of each
Element elementOf(const Structure& F, const BeamDef& D);

}  // namespace sh
