// A bare structure without wheels for testing frame elements.
#pragma once
#include "tire_rig.h"
#include "../core/src/vehicle.h"
#include <cmath>

// A bare structure without wheels, driven by the same step function as a car. Node 0 is the
// anchor; a very heavy one serves as a wall.
struct FrameRig {
  Allocator al = heapAlloc();
  World w{al}; Model m{al}; Vehicle v{al}; float dt = 1.0f / 400;
  static constexpr float E = 210e9f, G = 80.77e9f, rho = 7850;
  int node(v3 x, float mass, float J = 1e-3f) { NodeDef d; d.x = x; d.m = mass; d.J = J; d.r = 0; m.frame.nodes.push(d); return m.frame.nodes.n - 1; }
  BeamDef& beam(int a, int b, const BeamSection& s, float strength = 1e12f, v3 up = {0, 0, 1}) {
    BeamDef d; d.a = (int16_t)a; d.b = (int16_t)b; d.up = up; d.k = beamStiffness(s, len(m.frame.nodes[b].x - m.frame.nodes[a].x));
    d.Nt = d.Nc = d.T = d.My = d.Mz = strength; d.breakStrain = d.breakTurn = 1e9f; m.frame.beams.push(d); return m.frame.beams[m.frame.beams.n - 1];
  }
  void start(v3 g = {0, 0, 0}, float beta = 0) { w.gravity = g; w.airDensity = 0; m.frame.beta = beta; m.boundsLo = m.boundsHi = {0, 0, 0}; m.frame.finish(); v.init(&m); v.audit = true; }
  void wakeAll() { for (int i = 0; i < m.frame.nodes.n; ++i) v.node[i].want = 1; v.wakeWanted(); }
  // Keeps the nodes from settling, so tests can look at the solver alone.
  void step(int n = 1) { while (n--) { for (int i = 0; i < m.frame.nodes.n; ++i) v.node[i].calm = 0; v.step(w, dt); } }
  void damp(float f) { for (int i = 0; i < m.frame.nodes.n; ++i) if (v.node[i].cluster < 0) { v.node[i].b.v *= f; v.node[i].b.w *= f; } }
  // Weight on everything but the wall, which is held up by the host.
  void weight(float g) { w.gravity = {0, 0, -g}; v.pushF = {0, 0, g * v.s->cl[0].mass}; }
  double energy() const { return v.kinetic() + v.potential(w.gravity); }
  void momentum(v3& P, v3& L) const {
    double p[3] = {}, l[3] = {};
    for (int i = 0; i < m.frame.nodes.n; ++i) { BodyState b = v.nodeWorld(i); d3 x = v.s->origin + b.p; double q = m.frame.nodes[i].m, J = m.frame.nodes[i].J; double V[3] = {b.v.x, b.v.y, b.v.z}, X[3] = {x.x, x.y, x.z}, W[3] = {b.w.x, b.w.y, b.w.z};
      for (int k = 0; k < 3; ++k) { p[k] += q * V[k]; int a = (k + 1) % 3, c = (k + 2) % 3; l[k] += q * (X[a] * V[c] - X[c] * V[a]) + J * W[k]; } }
    P = {(float)p[0], (float)p[1], (float)p[2]}; L = {(float)l[0], (float)l[1], (float)l[2]};
  }
};

inline BeamSection tubeSection(double D, double t, double& mass, double& I) {
  double d = D - 2 * t, A = M_PI / 4 * (D * D - d * d); I = M_PI / 64 * (D * D * D * D - d * d * d * d); mass = A * FrameRig::rho;
  return {(float)(FrameRig::E * A), (float)(FrameRig::G * 2 * I), (float)(FrameRig::E * I), (float)(FrameRig::E * I), 0, 0};
}

