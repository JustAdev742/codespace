// Physical parts used by the tests and benchmarks, with their exact beam-theory
// answers, plus the builder that turns a part into a node-beam lattice.
//
// Both solvers model the same part: same geometry, mass and material. The
// lattice is calibrated so its static bending and torsional stiffness match
// beam theory, i.e. the baseline is given its best case.
#pragma once
#include <functional>
#include <vector>
#include "../baseline/nodebeam.h"

namespace parts {
using namespace sh;

struct Section {        // thin-walled steel section, SI units
  double A;             // area [m^2]
  double Iy, Iz;        // second moments about local y and z [m^4]
  double J;             // torsion constant [m^4]
  double E = 210e9, G = 80.77e9, rho = 7850, sy = 350e6;
};
Section tube(double outerDiameter, double wall);
Section box(double height, double width, double wall);  // height along local z

struct Member { int a, b; int sec; v3 up; };             // up: local z direction
struct Part {
  const char* name;
  std::vector<v3> nodes;
  std::vector<Member> members;
  std::vector<Section> secs;
  std::vector<int> clamped;
};
Part cantilever(const char* name, Section s, double L, int elements);
// Ladder frame: two box rails and evenly spaced tubular cross members, free-free.
Part ladder(int baysPerRail);
double partMass(const Part&);

// Beam theory for a cantilever of length L.
double tipDeflection(const Section&, double L, double P, bool aboutY = true);
double tipTwist(const Section&, double L, double T);
double firstBendingHz(const Section&, double L, bool aboutY = true);

struct Lattice {
  nb::NodeBeam nb;
  std::vector<std::vector<int>> cluster;  // authored node ids for each part node
  std::vector<double> area;               // calibrated beam areas, 2 per section (longeron, diagonal)
};
struct LatticeOpts {
  int baysPerMember = 1;
  double radius = 0.05;    // distance of the three longerons from the member axis [m]
  double dampingRatio = 0; // fraction of critical per beam
  bool plastic = false;
};
// Triangular truss: 3 nodes per station, 12 beams per bay - the cheapest lattice
// that matches a closed section in bending and torsion at the same time.
Lattice buildLattice(const Part&, const LatticeOpts&, const std::vector<double>* areas = nullptr);
// Chooses beam areas so a cantilever of the given section matches beam theory in
// bending and torsion exactly; returns {longeron, diagonal} areas, or nothing if
// the lattice cannot do it (bays too long for their radius: the diagonals needed
// for torsion then already exceed the bending stiffness).
std::vector<double> calibrate(const Section&, double L, int bays, double radius);

// Dense reference tools (double precision, used only offline).
struct Dense {
  int n; std::vector<double> a;
  explicit Dense(int n_) : n(n_), a((size_t)n_ * n_, 0.0) {}
  double& operator()(int i, int j) { return a[(size_t)i * n + j]; }
  double operator()(int i, int j) const { return a[(size_t)i * n + j]; }
};
bool cholesky(Dense& K);                                       // in place, lower
void cholSolve(const Dense& L, std::vector<double>& b);
Dense latticeStiffness(const nb::NodeBeam&);                   // 3n x 3n
// Exact Euler-Bernoulli frame stiffness (6 DOF per node) for a part.
Dense frameStiffness(const Part&);
// Lowest non-rigid natural frequencies [Hz] of K x = w^2 M x with lumped mass.
std::vector<double> naturalHz(const Dense& K, const std::vector<double>& massPerDof, int count, int rigidModes, std::vector<std::vector<double>>* shapes = nullptr);
// Largest eigenvalue of M^-1 K as an angular frequency: explicit limit dt = 2/w.
double maxOmega(const Dense& K, const std::vector<double>& massPerDof);

}  // namespace parts
