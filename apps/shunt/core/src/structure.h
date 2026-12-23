// The crash structure of a vehicle: nodes with mass and rotary inertia, joined by
// elastoplastic frame elements, wrapped in a skin of contact points.
//
// Pay only for what is happening: every node normally belongs to a rigid cluster and
// costs nothing. Nodes near an impact wake up and become bodies of their own; once the
// structure has settled they join a cluster again in their new shape. A cluster is
// exactly the sum of its nodes, so waking up conserves momentum and energy to rounding,
// and going to sleep conserves momentum exactly.
//
// Plasticity (per element end): the axial force N, torque T and bending moments My, Mz are
// limited by the interaction surface
//     (N/N0)^2 + (T/T0)^2 + (My/M0y)^2 + (Mz/M0z)^2 <= 1,
// integrated with a closest-point return (Simo & Hughes 1998). Compression folds
// thin-walled sections at the mean crushing force of Wierzbicki & Abramowicz (J. Appl.
// Mech. 50, 1983); a bending hinge softens as it folds (Kecman, Int. J. Mech. Sci. 25, 1983).
#pragma once
#include "beam.h"
#include "mem.h"

namespace sh {

struct BodyState { v3 p; quat q; v3 v, w; };               // position relative to the vehicle origin

struct NodeDef {
  v3 x;                         // model coordinates
  float m = 5, J = 0.05f;       // mass [kg], isotropic rotary inertia [kg m^2]
  float r = 0.05f;              // collision radius against other parts of the same car [m]
  int16_t panel = 0;            // PanelId (body.h) this node belongs to
  int16_t kind = 0;             // NodeKind
};
enum NodeKind : int16_t { kNodeBody, kNodeEngine, kNodeRadiator, kNodePanel, kNodeBumper, kNodeGlass, kNodeTank };

struct BeamDef {
  int16_t a = 0, b = 0;
  v3 up{0, 0, 1};               // direction of the section's z axis
  BeamStiffness k{};
  float Nt = 1e5f, Nc = 1e5f;   // tension capacity and mean crushing force [N]
  float T = 1e4f, My = 1e4f, Mz = 1e4f;   // [N m]
  float peak = 1.3f;            // first compression peak over the mean crushing force
  float squash = 0.28f;         // share of the length left when folded solid
  float soften = 0.45f;         // share of the bending capacity left in a fully folded hinge
  float breakStrain = 0.25f;    // plastic stretch at which it tears
  float breakTurn = 1.6f;       // plastic hinge rotation at which it tears [rad]
  float breakForce = 0;         // joints: resultant force at which they let go [N], 0 never
  int16_t joint = 0;            // JointKind
};
enum JointKind : int16_t { kWelded, kHinge, kLatch, kMount, kBond };

struct BeamState {
  quat qa, qb;                  // section frame in the axes of each end node (plastic rotation is stored here)
  float L0;                     // length without stress; shortens as the member folds [m]
  float fold;                   // accumulated plastic shortening [m]
  float turnA, turnB;           // accumulated hinge rotation [rad]
  int32_t broken;
};

struct SkinPoint {              // contact point on the outer surface
  v3 x; v3 n;                   // model coordinates; outward normal
  int16_t node[3]; float w[3];  // carried by up to three nodes
  float Fy = 3000;              // force that dents the panel [N]
  float depth = 0.08f;          // distance the panel can be pushed in before it backs onto the frame [m]
  int32_t panel = 0;
};
struct SkinTri { int16_t a, b, c; };
struct NodePair { int16_t a, b; float gap; };   // nodes that may collide; gap = distance at contact

struct Structure {
  Array<NodeDef> nodes; Array<BeamDef> beams; Array<SkinPoint> skin; Array<SkinTri> tris; Array<NodePair> pairs;
  Array<int32_t> adjStart, adjBeam;             // beams at each node
  Array<int16_t> rank;                          // elimination order with little fill-in
  int anchor = 0;                               // this node never leaves the main cluster: it carries the vehicle's own frame
  float beta = 6e-5f;                           // stiffness-proportional damping [s]
  explicit Structure(const Allocator* al) : nodes(al), beams(al), skin(al), tris(al), pairs(al), adjStart(al), adjBeam(al), rank(al) {}
  void finish();                                // fills everything that follows from nodes and beams
};

struct ClusterState {                           // a rigid group of nodes; cluster 0 is the chassis
  BodyState b;                                  // b.p is the centre of mass
  v3 ref; float mass; m3 I;                     // centre of mass and inertia in the cluster's model axes
  int32_t alive;
};
constexpr int kMaxClusters = 10;

// What one element does this step: deformation, stress and flow at the evaluated configuration.
struct BeamEval {
  BeamB J; v3 e, y, z; float L, d[6], s[6];
  v3 ra, rb; quat qa, qb; int16_t ba, bb; bool armA, armB, flows, dead;    // equation blocks of the ends and the arms from their reference points
  float K[6][6], dp[6], work;                  // set when the element flows
};

struct BeamLimits { float N, T, My[2], Mz[2]; };
BeamLimits beamLimits(const BeamDef& D, const BeamState& S, float n);   // n: sign tells tension from compression
// Brings the trial stress `s` = C d back to the yield surface. Returns false if it was inside. Otherwise dp is the plastic
// deformation, `work` the energy it takes, and K the consistent tangent.
bool beamReturn(const BeamDef& D, const BeamState& S, const float d[6], float s[6], float dp[6], float K[6][6], float& work);
// Bakes a plastic deformation into the element.
void beamFlow(BeamState& S, const float dp[6], v3 e, v3 y, v3 z, quat qa, quat qb);
// Removes all stress: the present shape becomes the rest shape.
void beamRebase(const BeamDef& D, BeamState& S, v3 c, quat qa, quat qb);
void beamInit(const BeamDef& D, BeamState& S, v3 xa, v3 xb);

}  // namespace sh
