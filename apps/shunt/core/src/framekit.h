// Building blocks for crash structures: sections, members, sheet-metal braces, joints that let go. Used by the generators
// for cars (frame.cpp) and for trucks, buses, trailers, buggies and motorcycles (frame_heavy.cpp).
#pragma once
#include "body.h"
#include <initializer_list>

namespace sh {

constexpr float kSubstep = 5e-4f;                          // of the impact solver [s]

struct Sec { float A, Iy, Iz, J, Wy, Wz, h, w, t; };      // Wy, Wz: plastic section moduli
inline Sec boxSec(float h, float w, float t) {
  float hi = h - 2 * t, wi = w - 2 * t; Sec s{}; s.h = h; s.w = w; s.t = t; s.A = h * w - hi * wi;
  s.Iy = (w * h * h * h - wi * hi * hi * hi) / 12; s.Iz = (h * w * w * w - hi * wi * wi * wi) / 12;
  s.J = 2 * t * sq((h - t) * (w - t)) / (h + w - 2 * t);
  s.Wy = (w * h * h - wi * hi * hi) / 4; s.Wz = (h * w * w - hi * wi * wi) / 4; return s;
}
inline Sec tubeSec(float D, float t) {
  float d = D - 2 * t; Sec s{}; s.h = s.w = D; s.t = t; s.A = kPi / 4 * (D * D - d * d); s.Iy = s.Iz = kPi / 64 * (D * D * D * D - d * d * d * d); s.J = 2 * s.Iy; s.Wy = s.Wz = (D * D * D - d * d * d) / 6; return s;
}

struct FrameKit {
  const Spec& s; Model& m; Structure& F; BodyLines b; float k;            // k: strength scale, 1 for a 1450 kg car
  FrameKit(const Spec& s_, Model& m_) : s(s_), m(m_), F(m_.frame), b(bodyLines(s_)), k(s_.mass / 1450) {}

  int node(v3 x, float w, int kind = kNodeBody, int panel = kShell, float r = 0.06f, float J = -1) { NodeDef d; d.x = x; d.m = w; d.kind = (int16_t)kind; d.panel = (int16_t)panel; d.r = r; d.J = J; d.own = kind == kNodeEngine || kind == kNodeRadiator; F.nodes.push(d); return F.nodes.n - 1; }
  int pair(float x, float y, float z, float w, int kind = kNodeBody, int panelL = kShell, int panelR = kShell, float r = 0.06f, float J = -1) { int i = node({x, y, z}, w, kind, panelL, r, J); node({x, -y, z}, w, kind, panelR, r, J); return i; }

  // What a node is called in the "overrides" of a vehicle file. Both nodes of a pair share the name.
  void name(int i, const char* n, int number = 0) { NodeDef& d = F.nodes[i]; d.name = n; d.number = (int16_t)number; if (d.x.y > 0 && i + 1 < F.nodes.n && F.nodes[i + 1].x.y == -d.x.y) { F.nodes[i + 1].name = n; F.nodes[i + 1].number = (int16_t)number; } }
  struct Named { int i; const char* n; }; void names(std::initializer_list<Named> l) { for (const Named& q : l) name(q.i, q.n); }

  // Structural member. sy: yield strength [Pa]; E: Young's modulus.
  BeamDef& beam(int a, int c, const Sec& q, float sy, v3 up = {0, 0, 1}, float E = 210e9f) {
    BeamDef d; d.a = (int16_t)a; d.b = (int16_t)c; float L = len(F.nodes[c].x - F.nodes[a].x);
    v3 e = (F.nodes[c].x - F.nodes[a].x) * (1 / L); if (absf(dot(e, up)) > 0.95f) up = {1, 0, 0};
    d.up = up; d.high = q.h; d.wide = q.w; float G = E / 2.6f;
    // Real joints and spot-welded flanges are softer than the bare section (joint efficiency about 0.6).
    d.k = beamStiffness({E * q.A * 0.8f, G * q.J * 0.6f, E * q.Iy * 0.6f, E * q.Iz * 0.6f, G * q.A * 0.4f, G * q.A * 0.4f}, L);
    d.Nt = sy * q.A; d.My = sy * q.Wy; d.Mz = sy * q.Wz; d.T = 0.58f * sy * 2 * q.t * (q.h - q.t) * (q.w - q.t);
    // Mean crushing force of a square column, Pm / M0 = 52.22 (c/t)^(1/3) (Abramowicz & Jones 1984; quasi-static), M0 = s0 t^2 / 4.
    float cw = 0.5f * (q.h + q.w); d.Nc = minf(52.22f * fpow(cw / q.t, 1 / 3.0f) * sy * q.t * q.t * 0.25f, 0.9f * d.Nt); 
    // A member starts to fold where its plates buckle (von Karman's effective width with Winter's correction, as in EN 1993-1-5).
    auto part = [&](float c2) { const float l = c2 / q.t * std::sqrt(sy / E) / 1.9f; return l > 0.673f ? (1 - 0.22f / l) / l * c2 : c2; }; d.peak = clampf(2 * q.t * (part(q.h) + part(q.w)) * sy / d.Nc, 1.0f, d.Nt / d.Nc);
    F.beams.push(d); return F.beams[F.beams.n - 1];
  }
  void sides(int a, int c, const Sec& q, float sy, v3 up = {0, 0, 1}) { beam(a, c, q, sy, up); beam(a + 1, c + 1, q, sy, up); }
  // Beads pressed into a rail make it fold where and when it should, without the first peak.
  void beads(int a, int c) { for (BeamDef& d : F.beams) if ((d.a == a && d.b == c) || (d.a == a + 1 && d.b == c + 1)) d.peak = minf(d.peak, 1.35f); }
  // Sheet panel as a diagonal tie: carries axial load only.
  BeamDef& brace(int a, int c, float width, float t, float sy = 180e6f) {
    BeamDef d; d.a = (int16_t)a; d.b = (int16_t)c; float L = len(F.nodes[c].x - F.nodes[a].x), A = width * t; d.k = {210e9f * A * 0.5f / L, 40, 60, 60, 20, 60, 60, 20};
    d.Nt = sy * A; d.Nc = 0.18f * sy * A; d.peak = 2.5f; d.T = 150; d.My = d.Mz = 120; d.squash = 0.1f; d.breakStrain = 0.3f; d.breakTurn = 9; F.beams.push(d); return F.beams[F.beams.n - 1];
  }
  void braces(int a, int c, float width, float t, float sy = 180e6f) { brace(a, c, width, t, sy); brace(a + 1, c + 1, width, t, sy); }
  // Hinge, latch or mount: stiff until the given force, then it lets go.
  BeamDef& joint(int a, int c, int kind, float stiffness, float turn, float force) {
    BeamDef d; d.a = (int16_t)a; d.b = (int16_t)c; d.joint = (int16_t)kind; float L = len(F.nodes[c].x - F.nodes[a].x); v3 e = (F.nodes[c].x - F.nodes[a].x) * (1 / L); d.up = absf(e.z) > 0.9f ? v3{1, 0, 0} : v3{0, 0, 1};
    d.k = {stiffness, turn, 4 * turn, 4 * turn, 2 * turn, 4 * turn, 4 * turn, 2 * turn}; d.Nt = 1.6f * force; d.Nc = 0.8f * force; d.peak = 1.2f; d.My = d.Mz = d.T = 0.35f * force * maxf(L, 0.12f); d.breakForce = force; d.breakStrain = 0.4f; d.breakTurn = 2.2f; F.beams.push(d); return F.beams[F.beams.n - 1];
  }
};

void ladderFrame(FrameKit&);                               // truck, bus, trailer
void cageFrame(FrameKit&);                                 // buggy: tube frame with roll cage
void bikeFrame(FrameKit&);                                 // motorcycle with its rider

}  // namespace sh
