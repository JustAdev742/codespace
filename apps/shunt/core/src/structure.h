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
// Steel hardens as it flows: what has been bent or stretched once yields later the next time, whichever way (isotropic hardening).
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
  const char* name = ""; int16_t number = 0;   // as in the "overrides" of a vehicle file
  int16_t own = 0;              // a part of known mass (engine, radiator, rider): takes no share of the rest of the car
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
  float springs = 0;            // how far it springs back after it has been crushed, as a share of the distance
  float soften = 0.45f;         // share of the bending capacity left in a fully folded hinge
  float fades = 4;              // how fast it gets there [1/rad]
  float harden = 0;             // how much stronger the metal gets as it flows, as a share of the strength it starts with,
  float bends = 1;              // and how much of that shows in bending
  float made = 0;               // length as built, see finish() [m]
  float breakStrain = 0.25f;    // plastic stretch at which it tears
  float breakTurn = 1.6f;       // plastic hinge rotation at which it tears [rad]
  float breakForce = 0;         // joints: resultant force at which they let go [N], 0 never
  int16_t joint = 0;            // JointKind
  float high = 0, wide = 0;     // of the section, for drawing it [m]
};
enum JointKind : int16_t { kWelded, kHinge, kLatch, kMount, kBond };

struct BeamState {
  quat qa, qb;                  // section frame in the axes of each end node (plastic rotation is stored here)
  float L0;                     // length without stress; shortens as the member folds [m]
  float fold;                   // accumulated plastic shortening [m]
  float turnA, turnB;           // accumulated hinge rotation [rad]
  float rest[6];                // stress it had when its surroundings last went to sleep
  float soft;                   // share of the bending stiffness left in the shortened member
  float hard;                   // axial stiffness over that of the whole member: above 1 when it is folded shut
  int32_t broken;
};

struct SkinPoint {              // contact point on the outer surface
  v3 x; v3 n;                   // model coordinates; outward normal
  int16_t node[3]; float w[3];  // carried by up to three nodes
  float Fy = 3000;              // force that dents the panel [N]
  float depth = 0.08f;          // distance the panel can be pushed in before it backs onto the frame [m]
  int32_t panel = 0, lamp = -1;                               // lamp: the one that sits here, if any
};
constexpr bool isPane(int panel) { return panel >= 14 && panel <= 23; }   // glass and lamps in PanelId (body.h)
struct SkinTri { int16_t a, b, c; };
struct PaneDef { int16_t panel; int16_t node[4][3]; float w[4][3]; v3 x[4]; float rest[6], play; };   // glass or lamp: its corners, the distances between them and how far they may change [m]
struct NodePair { int16_t a, b; float gap; int16_t c = -1, beam = -1; float sheet = 0, flat = 0; };   // nodes that may collide, or node a (below 0: wheel carrier -1 - a) with the member `beam` from b to c; gap = distance at contact; sheet = depth of sheet metal in between that folds first [m]
// flat: the two meet as upright walls of this half width and height do, square to the length of the car, and not as balls, which would slip past each other [m]; below 0: b is behind a

struct Hung { v3 x; float m; v3 J; };          // place, mass and moments of inertia about the model axes
struct Hanger { int a, b; v3 ra, rb, d; bool turns; float k; v3 slide; };   // from a to b (nodes, then hung bodies), arms, direction; whether it resists turning about d; how far its point on b may travel along

struct Structure {
  Array<NodeDef> nodes; Array<BeamDef> beams; Array<SkinPoint> skin; Array<SkinTri> tris; Array<PaneDef> panes; Array<NodePair> pairs;
  Array<int32_t> adjStart, adjBeam;             // beams at each node
  Array<int16_t> rank;                          // elimination order with little fill-in
  int anchor = 0;                               // this node never leaves the main cluster: it carries the vehicle's own frame
  float beta = 6e-5f;                           // stiffness-proportional damping [s]
  float substep = 0;                            // longest substep of the impact solver [s]; 0: this structure is too stiff for it
  explicit Structure(const Allocator* al) : nodes(al), beams(al), skin(al), tris(al), panes(al), pairs(al), adjStart(al), adjBeam(al), rank(al) {}
  void finish();                                // fills everything that follows from nodes and beams
  float fastest() const;                        // highest natural frequency with every node free [rad/s]
  // Softens the stiffest members and hangers until explicit substeps of h are stable. A hanger is a spring to a body that is not
  // part of the frame, or between two such: the suspension with its wheel carriers.
  void limit(float h, const Hung* hung = nullptr, int nHung = 0, Hanger* hanger = nullptr, int nHanger = 0);
};

struct ClusterState {                           // a rigid group of nodes; cluster 0 is the chassis
  BodyState b;                                  // b.p is the centre of mass
  v3 ref; float mass; m3 I;                     // centre of mass and inertia in the cluster's model axes
  int32_t alive;
};
constexpr int kMaxClusters = 10;

// Capacity of a section during one step. Compression folds the member at Nc until `room` is used up; from there on it is a
// solid block that yields at `solid`.
struct BeamLimits { float Nt, Nc, solid, room, T, My[2], Mz[2], stub; };

// What one element does this step: deformation, stress and flow at the evaluated configuration.
struct NodeMid {                                // how a node moves through the step
  v3 x0, x1; quat q0;                          // position at the start and end, orientation at the start
  v3 r0, r, v, w; quat q;                      // arm from the block's reference point at the start and on average, mean velocity and spin, mid-step orientation
  int16_t blk; bool arm;                       // equation block that carries it, and whether through an arm
};
struct BeamEval {
  v3 c0; float len0;                           // chord at the start of the step
  BeamB J; v3 e, y, z; float L, d[6], s[6], rate[6];
  v3 ra, rb; int16_t ba, bb; bool armA, armB, flows;       // equation blocks of the ends and the arms from their reference points
  float K[6][6], dp[6], work;                  // set when the element flows
  BeamStiffness k;
  BeamLimits lim; float e0, booked, miss;      // limits of this step; for the audit: energy at its start, energy booked, energy unaccounted for
};

constexpr float kUnpeak = 40;    // the first peak is gone to a third once a member has folded by 1 / kUnpeak of its length
BeamLimits beamLimits(const BeamDef& D, const BeamState& S);
// Stiffness of an element that has folded: bending gets easier in step with the length that is left, so that its resistance
// to a sideways push does not grow without bound.
SH_INLINE float roomOf(const BeamDef& D, const BeamState& S) { const float full = S.L0 + S.fold, room = (1 - D.squash) * full - S.fold; return room < 1e-4f * full ? 0.0f : room; }
SH_INLINE float stubOf(const BeamState& S) { return maxf(0.3f * (S.L0 + S.fold) - S.L0, 0.0f); }
SH_INLINE BeamStiffness stiffnessOf(const BeamDef& D, const BeamState& S) { BeamStiffness k = D.k; k.a *= S.hard; k.ya *= S.soft; k.yb *= S.soft; k.yc *= S.soft; k.za *= S.soft; k.zb *= S.soft; k.zc *= S.soft; return k; }
// How much of the section is used: 1 on the yield surface (square of the load factor).
// Sleeping structure wakes when a member on its edge carries more than it did when it fell asleep by this share of its strength
// squared (0.5: 71 % of what makes it yield). Below that it would only have flexed.
constexpr float kWakeUse = 0.5f;
SH_INLINE float beamUse(const BeamLimits& l, const float s[6]) { return sq(s[0] / (s[0] >= 0 ? l.Nt : l.Nc)) + sq(s[1] / l.T) + maxf(sq(s[2] / l.My[0]) + sq(s[3] / l.Mz[0]), sq(s[4] / l.My[1]) + sq(s[5] / l.Mz[1])); }
// Brings the trial stress `s` = C d back to the yield surface. Returns false if it was inside. Otherwise dp is the plastic
// deformation, `work` the energy it takes, and K the consistent tangent.
// ahead = 1: stress at the end of the path. ahead > 1: d is evaluated part of the way through a step (2 for its middle), and a
// member that folds shut before the step ends gets the mean force over the whole of it, so that force times travel is the
// energy the folding takes.
bool beamReturn(const BeamStiffness& k, const BeamLimits& l, float ahead, const float d[6], float s[6], float dp[6], float K[6][6], float& work);
// Bakes the plastic part dp of the deformation d into the element. e is the chord, qa and qb the orientations of the nodes.
void beamFlow(BeamState& S, const float d[6], const float dp[6], v3 e, quat qa, quat qb);
void beamInit(const BeamDef& D, BeamState& S, v3 xa, v3 xb);

}  // namespace sh
