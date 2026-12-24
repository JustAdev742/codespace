// Building blocks for crash structures: sections, members, sheet-metal braces, joints that let go. Used by the generators
// for cars (frame.cpp) and for trucks, buses, trailers, buggies and motorcycles (frame_heavy.cpp).
#pragma once
#include "body.h"
#include <initializer_list>

namespace sh {

constexpr float kSubstep = 5e-4f;                          // of the impact solver [s]
// Tensile strength over yield strength, less one. EN 10346 asks for at least 1.2 of HX340LAD and 1.3 of HX260LAD; dual-phase steels have more.
constexpr float kHarden = 0.25f;

struct Sec { float A, Iy, Iz, J, Wy, Wz, h, w, t; bool round; };      // Wy, Wz: plastic section moduli
inline Sec boxSec(float h, float w, float t) {
  float hi = h - 2 * t, wi = w - 2 * t; Sec s{}; s.h = h; s.w = w; s.t = t; s.A = h * w - hi * wi;
  s.Iy = (w * h * h * h - wi * hi * hi * hi) / 12; s.Iz = (h * w * w * w - hi * wi * wi * wi) / 12;
  s.J = 2 * t * sq((h - t) * (w - t)) / (h + w - 2 * t);
  s.Wy = (w * h * h - wi * hi * hi) / 4; s.Wz = (h * w * w - hi * wi * wi) / 4; return s;
}
inline Sec tubeSec(float D, float t) {
  float d = D - 2 * t; Sec s{}; s.round = true; s.h = s.w = D; s.t = t; s.A = kPi / 4 * (D * D - d * d); s.Iy = s.Iz = kPi / 64 * (D * D * D * D - d * d * d * d); s.J = 2 * s.Iy; s.Wy = s.Wz = (D * D * D - d * d * d) / 6; return s;
}

// Most bending moment of a box section, the flange of which may buckle first (Kecman, Int. J. Mech. Sci. 25, 1983, as given by Masuda
// and Chen; docs/reference-data.md, 6.2). a: width of the flange, b: depth of the webs, t: wall, sy: yield strength.
inline float boxMoment(float a, float b, float t, float sy, float E) {
  const float buckles = (5.23f + 0.16f * a / b) * sq(kPi * t / a) * E / (12 * (1 - 0.3f * 0.3f)), full = sy * t * b * (a + b / 2), first = sy * t * b * (a + b / 3);
  if (buckles >= 2 * sy) return full; if (buckles >= sy) return first + (full - first) * (buckles - sy) / sy;
  const float ae = a * (0.7f * buckles / sy + 0.3f); return sy * t * b * b * (2 * a + b + ae * (3 * a / b + 2)) / (3 * (a + b));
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
    d.harden = kHarden; d.Nt = sy * q.A;
    // A box folds where it buckles, and then has little to offer: in bending tests 0.55 of its best is left after 4 degrees (reference-data.md,
    // 6.3; the metal's hardening is in there). A stout tube only gets oval.
    if (q.round) { d.My = sy * q.Wy; d.Mz = sy * q.Wz; d.soften = 0.8f; } else { d.My = boxMoment(q.w, q.h, q.t, sy, E); d.Mz = boxMoment(q.h, q.w, q.t, sy, E); d.soften = 0.4f; d.fades = 20; d.bends = 0; } d.T = 0.58f * sy * 2 * q.t * (q.h - q.t) * (q.w - q.t);
    // Mean crushing force of a square column, Pm / M0 = 52.22 (c/t)^(1/3) (Abramowicz & Jones 1984; quasi-static), M0 = s0 t^2 / 4.
    float cw = 0.5f * (q.h + q.w); d.Nc = minf(52.22f * fpow(cw / q.t, 1 / 3.0f) * sy * q.t * q.t * 0.25f, 0.9f * d.Nt); 
    // A fold is a leaf spring. Its two legs, H = 0.99 c^(2/3) t^(1/3) long (Abramowicz & Jones), are bent by the fully plastic moment of the
    // sheet, s0 t^2 / 4, at both ends, which moves the ends by s0 H^2 / (2 E t) each; and it has taken up 0.73 of its height 2 H.
    // That is for perfect folds. Those of a car's rails are longer and irregular: with 4.5 times as much, whole cars spring back about
    // as those in the NCAP tests of reference-data.md do.
    if (!q.round) d.springs = 4.5f * sy / E * 0.99f * fpow(cw / q.t, 2 / 3.0f) / 1.46f;
    // A member starts to fold where its plates buckle (von Karman's effective width with Winter's correction, as in EN 1993-1-5).
    auto part = [&](float c2) { const float l = c2 / q.t * std::sqrt(sy / E) / 1.9f; return l > 0.673f ? (1 - 0.22f / l) / l * c2 : c2; }; d.peak = clampf(2 * q.t * (part(q.h) + part(q.w)) * sy / d.Nc, 1.0f, d.Nt / d.Nc);
    // How far a hinge folds before it cracks through: the angle its sheet can be bent to. Steels up to about 400 MPa fold flat on themselves
    // (180 degrees); stronger ones crack earlier. Bending angles to VDA 238-100 at 1.5 mm: 400 and 450 MPa no crack by 130 degrees, where the
    // test ends; 900 MPa 70 degrees, 1000 MPa 50 to 60 (thyssenkrupp, product information MBW, May 2025). The line runs through these.
    d.breakTurn = q.t < 0.001f ? 9.0f : clampf(kPi - 1.92f * (sy - 400e6f) / 500e6f, 0.6f, kPi);
    F.beams.push(d); return F.beams[F.beams.n - 1];
  }
  void sides(int a, int c, const Sec& q, float sy, v3 up = {0, 0, 1}) { beam(a, c, q, sy, up); beam(a + 1, c + 1, q, sy, up); }
  // Beads pressed into a rail make it fold where and when it should, without the first peak.
  void beads(int a, int c) { for (BeamDef& d : F.beams) if ((d.a == a && d.b == c) || (d.a == a + 1 && d.b == c + 1)) d.peak = minf(d.peak, 1.35f); }
  // Pillars and roof rails follow the curve of the glass, so what presses on their ends also bends them: at the middle, which is `by`
  // metres off the straight line, the fully plastic section carries N / Nc + N by / M = 1. There is no first peak either.
  void bowed(int a, int c, float by) {
    for (BeamDef& d : F.beams) if ((d.a == a && d.b == c) || (d.a == a + 1 && d.b == c + 1)) { d.Nc = 1 / (1 / (d.Nc * d.peak) + by / minf(d.My, d.Mz)); d.peak = 1; }
  }
  // Sheet panel as a diagonal tie: carries axial load only.
  BeamDef& brace(int a, int c, float width, float t, float sy = 180e6f) {
    BeamDef d; d.a = (int16_t)a; d.b = (int16_t)c; float L = len(F.nodes[c].x - F.nodes[a].x), A = width * t; d.k = {210e9f * A * 0.5f / L, 40, 60, 60, 20, 60, 60, 20};
    d.harden = kHarden; d.Nt = sy * A; d.Nc = 0.18f * sy * A; d.peak = 2.5f; d.T = 150; d.My = d.Mz = 120; d.squash = 0.1f; d.breakStrain = 0.3f; d.breakTurn = 9; F.beams.push(d); return F.beams[F.beams.n - 1];
  }
  void braces(int a, int c, float width, float t, float sy = 180e6f) { brace(a, c, width, t, sy); brace(a + 1, c + 1, width, t, sy); }
  // Hinge, latch or mount: stiff until the given force, then it lets go.
  BeamDef& joint(int a, int c, int kind, float stiffness, float turn, float force) {
    BeamDef d; d.a = (int16_t)a; d.b = (int16_t)c; d.joint = (int16_t)kind; float L = len(F.nodes[c].x - F.nodes[a].x); v3 e = (F.nodes[c].x - F.nodes[a].x) * (1 / L); d.up = absf(e.z) > 0.9f ? v3{1, 0, 0} : v3{0, 0, 1};
    d.k = {stiffness, turn, 4 * turn, 4 * turn, 2 * turn, 4 * turn, 4 * turn, 2 * turn}; d.Nt = 1.6f * force; d.Nc = 0.8f * force; d.peak = 1.2f; d.My = d.Mz = d.T = 0.35f * force * maxf(L, 0.12f); d.breakForce = force; d.breakStrain = 0.4f; d.breakTurn = 2.2f;
    if (kind == kHinge) { d.Nt = d.Nc; d.breakStrain = 0.04f / L; }            // the arms of a hinge are steel strips: they bend and stretch by some centimetres before they tear
    F.beams.push(d); return F.beams[F.beams.n - 1];
  }
};

void ladderFrame(FrameKit&);                               // truck, bus, trailer
void cageFrame(FrameKit&);                                 // buggy: tube frame with roll cage
void hullFrame(FrameKit&);                                 // tracked vehicle: a welded hull
void bikeFrame(FrameKit&);                                 // motorcycle with its rider

}  // namespace sh
