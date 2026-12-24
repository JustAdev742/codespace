#include "parts.h"
#include <algorithm>

namespace parts {

Section tube(double D, double t) {
  double d = D - 2 * t;
  Section s{};
  s.A = M_PI / 4 * (D * D - d * d);
  s.Iy = s.Iz = M_PI / 64 * (D * D * D * D - d * d * d * d);
  s.J = 2 * s.Iy;
  return s;
}
Section box(double h, double b, double t) {
  double hi = h - 2 * t, bi = b - 2 * t;
  Section s{};
  s.A = h * b - hi * bi;
  s.Iy = (b * h * h * h - bi * hi * hi * hi) / 12;
  s.Iz = (h * b * b * b - hi * bi * bi * bi) / 12;
  double hm = h - t, bm = b - t;                    // Bredt thin-wall torsion
  s.J = 4 * (hm * bm) * (hm * bm) / (2 * (hm + bm) / t);
  return s;
}
Part cantilever(const char* name, Section s, double L, int n) {
  Part p; p.name = name; p.secs = {s};
  for (int i = 0; i <= n; ++i) p.nodes.push_back({(float)(L * i / n), 0, 0});
  for (int i = 0; i < n; ++i) p.members.push_back({i, i + 1, 0, {0, 0, 1}});
  p.clamped = {0};
  return p;
}
Part ladder(int bays) {
  Part p; p.name = "ladder frame";
  p.secs = {box(0.12, 0.06, 0.003), tube(0.06, 0.003)};
  const float L = 5.0f, W = 0.85f;                // pickup-truck proportions
  for (int s = 0; s < 2; ++s) for (int i = 0; i <= bays; ++i) p.nodes.push_back({L * i / bays, s ? W / 2 : -W / 2, 0});
  for (int s = 0; s < 2; ++s) for (int i = 0; i < bays; ++i) p.members.push_back({s * (bays + 1) + i, s * (bays + 1) + i + 1, 0, {0, 0, 1}});
  for (int i = 0; i <= bays; ++i) p.members.push_back({i, bays + 1 + i, 1, {0, 0, 1}});
  return p;
}
double partMass(const Part& p) {
  double m = 0;
  for (auto& e : p.members) m += p.secs[e.sec].rho * p.secs[e.sec].A * len(p.nodes[e.b] - p.nodes[e.a]);
  return m;
}
double tipDeflection(const Section& s, double L, double P, bool y) { return P * L * L * L / (3 * s.E * (y ? s.Iy : s.Iz)); }
double tipTwist(const Section& s, double L, double T) { return T * L / (s.G * s.J); }
double firstBendingHz(const Section& s, double L, bool y) {
  return 1.8751040687 * 1.8751040687 / (2 * M_PI) * std::sqrt(s.E * (y ? s.Iy : s.Iz) / (s.rho * s.A * L * L * L * L));
}

Lattice buildLattice(const Part& p, const LatticeOpts& o, const std::vector<double>* areas) {
  Lattice lat;
  if (areas) lat.area = *areas;
  else for (auto& s : p.secs) { lat.area.push_back(2 * std::sqrt(s.Iy * s.Iz) / (3 * o.radius * o.radius)); lat.area.push_back(s.A / 3); }
  std::vector<double> mass;                       // accumulated per lattice node
  std::vector<v3> pos;
  auto station = [&](v3 c, v3 t, v3 up, const Section& s) {
    const float aspect = (float)std::pow(s.Iy / s.Iz, 0.25);   // stretched so both bending axes are right
    v3 z = norm(up - t * dot(up, t), perp(t)), y = cross(z, t);
    std::vector<int> ids;
    for (int k = 0; k < 3; ++k) {
      float a = 2 * kPi * k / 3 + kPi / 2;
      pos.push_back(c + (y * (fcos(a) / aspect) + z * (fsin(a) * aspect)) * (float)o.radius);
      mass.push_back(0);
      ids.push_back((int)pos.size() - 1);
    }
    return ids;
  };
  struct B { int a, b; double EA, sy, A; };
  std::vector<B> beams;
  lat.cluster.resize(p.nodes.size());
  auto batten = [&](const std::vector<int>& s, double EA, double sy, double A) {
    for (int k = 0; k < 3; ++k) beams.push_back({s[k], s[(k + 1) % 3], EA, sy, A});
  };
  std::vector<char> hasBatten(p.nodes.size(), 0);
  for (auto& e : p.members) {                     // node clusters follow the first member at a node
    v3 t = norm(p.nodes[e.b] - p.nodes[e.a]);
    for (int n : {e.a, e.b}) if (lat.cluster[n].empty()) lat.cluster[n] = station(p.nodes[n], t, e.up, p.secs[e.sec]);
  }
  for (auto& e : p.members) {
    const Section& s = p.secs[e.sec];
    double Al = lat.area[2 * e.sec], Ad = lat.area[2 * e.sec + 1];
    v3 a = p.nodes[e.a], b = p.nodes[e.b], t = norm(b - a);
    double h = len(b - a) / o.baysPerMember, mBay = s.rho * s.A * h;
    for (int n : {e.a, e.b}) if (!hasBatten[n]) { hasBatten[n] = 1; batten(lat.cluster[n], s.E * Ad, s.sy, Ad); }
    std::vector<int> prev = lat.cluster[e.a];
    for (int i = 1; i <= o.baysPerMember; ++i) {
      bool last = i == o.baysPerMember;
      std::vector<int> cur = last ? lat.cluster[e.b] : station(lerp(a, b, (float)i / o.baysPerMember), t, e.up, s);
      if (!last) batten(cur, s.E * Ad, s.sy, Ad);
      // Do the two triangles face along the member (prismatic bay) or not (joint)?
      auto axial = [&](const std::vector<int>& c) { return absf(dot(norm(cross(pos[c[1]] - pos[c[0]], pos[c[2]] - pos[c[0]])), t)) > 0.9f; };
      if (axial(prev) && axial(cur)) {
        for (int k = 0; k < 3; ++k) beams.push_back({prev[k], cur[k], s.E * Al, s.sy, Al});
        // Both diagonals on every face. With a single diagonal the twist is carried
        // by the longerons and the lattice cannot reach the torsional stiffness of a
        // closed section however stiff the diagonals are (measured: 5x too soft).
        for (int k = 0; k < 3; ++k) for (int d : {(k + 1) % 3, (k + 2) % 3}) beams.push_back({prev[k], cur[d], s.E * Ad, s.sy, Ad});
      } else {
        for (int k = 0; k < 3; ++k) for (int l = 0; l < 3; ++l) beams.push_back({prev[k], cur[l], s.E * (Al + Ad) * 0.5, s.sy, (Al + Ad) / 2});
      }
      for (int k = 0; k < 3; ++k) { mass[prev[k]] += mBay / 6; mass[cur[k]] += mBay / 6; }
      prev = cur;
    }
  }
  for (size_t i = 0; i < pos.size(); ++i) lat.nb.addNode(pos[i], (float)mass[i]);
  for (auto& b : beams) {
    float L = len(pos[b.b] - pos[b.a]);
    float k = (float)(b.EA / L), mr = (float)(mass[b.a] * mass[b.b] / (mass[b.a] + mass[b.b]));
    lat.nb.addBeam(b.a, b.b, k, (float)(o.dampingRatio * 2) * sqrtf_(k * mr), o.plastic ? (float)(b.sy * b.A) : 0.0f, 0.01f, 0.0f);
  }
  for (int c : p.clamped) for (int k : lat.cluster[c]) lat.nb.fix(k);
  return lat;
}

bool cholesky(Dense& K) {
  int n = K.n;
  for (int j = 0; j < n; ++j) {
    double d = K(j, j);
    for (int k = 0; k < j; ++k) d -= K(j, k) * K(j, k);
    if (d <= 0) return false;
    d = std::sqrt(d); K(j, j) = d;
    for (int i = j + 1; i < n; ++i) {
      double s = K(i, j);
      for (int k = 0; k < j; ++k) s -= K(i, k) * K(j, k);
      K(i, j) = s / d;
    }
  }
  return true;
}
void cholSolve(const Dense& L, std::vector<double>& b) {
  int n = L.n;
  for (int i = 0; i < n; ++i) { double s = b[i]; for (int k = 0; k < i; ++k) s -= L(i, k) * b[k]; b[i] = s / L(i, i); }
  for (int i = n - 1; i >= 0; --i) { double s = b[i]; for (int k = i + 1; k < n; ++k) s -= L(k, i) * b[k]; b[i] = s / L(i, i); }
}
Dense latticeStiffness(const nb::NodeBeam& nb) {
  Dense K(3 * nb.numNodes());
  for (auto& e : nb.auth) {
    int a = nb.nodeOf(e.a), b = nb.nodeOf(e.b);
    v3 d = norm(nb.p(b) - nb.p(a));
    for (int i = 0; i < 3; ++i) for (int j = 0; j < 3; ++j) {
      double k = (double)e.k * d[i] * d[j];
      K(3 * a + i, 3 * a + j) += k; K(3 * b + i, 3 * b + j) += k;
      K(3 * a + i, 3 * b + j) -= k; K(3 * b + i, 3 * a + j) -= k;
    }
  }
  return K;
}
Dense frameStiffness(const Part& p) {
  Dense K(6 * (int)p.nodes.size());
  for (auto& e : p.members) {
    const Section& s = p.secs[e.sec];
    v3 d = p.nodes[e.b] - p.nodes[e.a]; double L = len(d);
    v3 t = norm(d), z = norm(e.up - t * dot(e.up, t)), y = cross(z, t);
    double B[6][12] = {};                          // natural deformations: e, twist, th1y, th2y, th1z, th2z
    for (int c = 0; c < 3; ++c) {
      B[0][c] = -t[c]; B[0][6 + c] = t[c];
      B[1][3 + c] = -t[c]; B[1][9 + c] = t[c];
      B[2][3 + c] = y[c]; B[3][9 + c] = y[c];
      B[4][3 + c] = z[c]; B[5][9 + c] = z[c];
      for (int r : {2, 3}) { B[r][c] += -z[c] / L; B[r][6 + c] += z[c] / L; }   // minus chord rotation about y
      for (int r : {4, 5}) { B[r][c] += y[c] / L; B[r][6 + c] += -y[c] / L; }   // minus chord rotation about z
    }
    double C[6][6] = {};
    C[0][0] = s.E * s.A / L; C[1][1] = s.G * s.J / L;
    C[2][2] = C[3][3] = 4 * s.E * s.Iy / L; C[2][3] = C[3][2] = 2 * s.E * s.Iy / L;
    C[4][4] = C[5][5] = 4 * s.E * s.Iz / L; C[4][5] = C[5][4] = 2 * s.E * s.Iz / L;
    int dof[12]; for (int k = 0; k < 6; ++k) { dof[k] = 6 * e.a + k; dof[6 + k] = 6 * e.b + k; }
    for (int i = 0; i < 12; ++i) for (int j = 0; j < 12; ++j) {
      double v = 0;
      for (int r = 0; r < 6; ++r) for (int c = 0; c < 6; ++c) v += B[r][i] * C[r][c] * B[c][j];
      K(dof[i], dof[j]) += v;
    }
  }
  return K;
}
std::vector<double> naturalHz(const Dense& K0, const std::vector<double>& m, int count, int rigid, std::vector<std::vector<double>>* shapes) {
  // Shifted subspace iteration; clamped DOFs are those with m <= 0.
  int n = K0.n; Dense K = K0;
  double shift = 0;
  for (int i = 0; i < n; ++i) if (m[i] > 0) shift = std::max(shift, 0.0);
  shift = rigid ? 100.0 : 0.0;                    // (rad/s)^2, removes rigid-body singularity
  for (int i = 0; i < n; ++i) {
    if (m[i] <= 0) { for (int j = 0; j < n; ++j) K(i, j) = K(j, i) = 0; K(i, i) = 1; }
    else K(i, i) += shift * m[i];
  }
  if (!cholesky(K)) return {};
  int q = std::min(n, count + rigid + 6);
  std::vector<std::vector<double>> X(q, std::vector<double>(n));
  Rng rng(7);
  for (auto& x : X) for (int i = 0; i < n; ++i) x[i] = m[i] > 0 ? rng.range(-1, 1) : 0;
  std::vector<double> ev(q);
  for (int it = 0; it < 60; ++it) {
    for (int a = 0; a < q; ++a) {
      std::vector<double> y(n);
      for (int i = 0; i < n; ++i) y[i] = m[i] > 0 ? m[i] * X[a][i] : 0;
      cholSolve(K, y); X[a] = y;
    }
    for (int a = 0; a < q; ++a) {                 // M-orthonormalise in order
      for (int b = 0; b < a; ++b) { double d = 0; for (int i = 0; i < n; ++i) if (m[i] > 0) d += m[i] * X[a][i] * X[b][i]; for (int i = 0; i < n; ++i) X[a][i] -= d * X[b][i]; }
      double d = 0; for (int i = 0; i < n; ++i) if (m[i] > 0) d += m[i] * X[a][i] * X[a][i];
      d = 1 / std::sqrt(d); for (double& v : X[a]) v *= d;
      ev[a] = d;                                  // converges to lambda for ordered vectors
    }
  }
  std::vector<double> hz;
  if (shapes) shapes->clear();
  for (int a = rigid; a < rigid + count && a < q; ++a) {
    hz.push_back(std::sqrt(std::max(0.0, ev[a] - shift)) / (2 * M_PI));
    if (shapes) shapes->push_back(X[a]);
  }
  return hz;
}
double maxOmega(const Dense& K, const std::vector<double>& m) {
  int n = K.n; std::vector<double> x(n), y(n); Rng rng(3);
  for (int i = 0; i < n; ++i) x[i] = m[i] > 0 ? rng.range(-1, 1) : 0;
  double lam = 0;
  for (int it = 0; it < 300; ++it) {
    double nn = 0;
    for (int i = 0; i < n; ++i) { double s = 0; if (m[i] > 0) { for (int j = 0; j < n; ++j) s += K(i, j) * x[j]; s /= m[i]; } y[i] = s; nn += s * s; }
    lam = std::sqrt(nn); for (int i = 0; i < n; ++i) x[i] = y[i] / lam;
  }
  return std::sqrt(lam);
}

std::vector<double> calibrate(const Section& s, double L, int bays, double r) {
  double a0 = 2 * std::sqrt(s.Iy * s.Iz) / (3 * r * r); std::vector<double> a = {a0, a0};
  bool converged = false;
  for (int it = 0; it < 60; ++it) {
    Lattice l = buildLattice(cantilever("cal", s, L, 1), {bays, r}, &a);
    int n = l.nb.numNodes();
    Dense K = latticeStiffness(l.nb);
    for (int c : l.cluster[0]) for (int k = 0; k < 3; ++k) { int d = 3 * c + k; for (int j = 0; j < 3 * n; ++j) K(d, j) = K(j, d) = 0; K(d, d) = 1; }
    if (!cholesky(K)) return {};
    std::vector<double> f(3 * n, 0.0), g(3 * n, 0.0);
    auto& tip = l.cluster[1]; double r2 = 0; for (int k : tip) { v3 p = l.nb.p(k); r2 += p.y * p.y + p.z * p.z; }
    for (int k : tip) {
      f[3 * k + 2] += 1.0 / 3;                    // unit transverse load
      v3 p = l.nb.p(k); double y = p.y, z = p.z;  // unit torque as tangential forces
      g[3 * k + 1] += -z / r2; g[3 * k + 2] += y / r2;
    }
    cholSolve(K, f); cholSolve(K, g);
    double w = 0, th = 0;
    for (int k : tip) { w += f[3 * k + 2] / 3; v3 p = l.nb.p(k); th += (-p.z * g[3 * k + 1] + p.y * g[3 * k + 2]) / r2; }
    double rb = w / tipDeflection(s, L, 1), rt = th / tipTwist(s, L, 1);
    if (std::fabs(rb - 1) < 1e-6 && std::fabs(rt - 1) < 1e-6) { converged = true; break; }
    a[1] *= std::min(3.0, std::max(0.3, rt)); a[0] *= std::min(3.0, std::max(0.3, rb));
  }
  if (!converged) a.clear();
  return a;
}

}  // namespace parts
