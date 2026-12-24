// Crash structure generated from the vehicle file.
//
// Unibody cars get the members a real body-in-white has: bumper beams, front and rear
// rails, strut towers, upper rails, sills, pillars, roof frame, floor and tunnel. Closures
// hang on hinges and latches, the engine sits on mounts, sheet-metal panels act as shear
// bracing. Karts get a tube frame. Sections and strengths scale with the mass of the car, the way
// a real one is designed around the same 56 km/h barrier test.
#include "framekit.h"
#include "reader.h"
#include <cstring>

namespace sh {
namespace {

struct Framer : FrameKit {
  Array<float> lever;                             // of each node, to the farthest thing bolted to it, squared [m^2]
  Framer(const Spec& spec, Model& model) : FrameKit(spec, model), lever(&model.al) {}

  void unibody() {
    const float W = b.W, H = b.H, c = b.c, xf = b.xf, xr = b.xr, wb = s.wheelbase, st = fpow(k, 0.6f); auto belt = [&](float x) { return b.beltAt(x); };
    const bool truck = b.bed; const float zb = truck ? c + 0.36f : c + 0.29f, yr = 0.54f * W, R = m.tires[0].R0;
    float zt = R + 0.50f; for (auto& q : m.struts) if (q.a.body < 0 && absf(q.a.r.x) < 0.4f) zt = maxf(zt, q.a.r.z); zt = minf(zt, belt(0) - 0.04f);
    // The crushing force of a box section goes with the 5/3 power of its wall (Wierzbicki and Abramowicz, J. Appl. Mech. 50, 1983), and
    // a car twice as heavy needs twice the force to stop within the same length: so walls go with the mass to the power 0.6.
    // ---- nodes: left of each pair first. Weights are relative and are fitted to the car's mass later.
    // No member may be much shorter than its section is high: where the nose or the roof is short, the nodes move apart.
    const float x2nd = minf(0.22f * R / 0.32f, xf - 0.45f), x1st = maxf(xf - 0.30f, x2nd + 0.20f);
    int fb = pair(xf - 0.155f, yr, zb, 3.5f, kNodeBumper, kBumperF, kBumperF), fc = node({xf - 0.10f, 0, zb}, 4.5f, kNodeBumper, kBumperF);
    int r0 = pair(x1st, yr, zb, 7), r2 = pair(x2nd, yr, zb, 13), r1 = pair(0.5f * (F.nodes[r0].x.x + F.nodes[r2].x.x), yr, zb, 8), r3 = pair(-0.42f, 0.50f * W, c + 0.14f, 14);
    int tw = pair(-0.05f, 0.64f * W, zt, 12), u0 = pair(xf - 0.28f, 0.62f * W, belt(xf - 0.28f) - 0.05f, 6);
    int ab = pair(b.xCowl + 0.02f, b.wBelt - 0.04f, belt(b.xCowl) - 0.02f, 15), sf = pair(b.door[0] - 0.06f, W - 0.11f, c + 0.07f, 13);
    float xB = b.door[1], xS = -wb + 0.40f * R / 0.32f; int sb = pair(xB, W - 0.11f, c + 0.07f, 17), sr = pair(minf(xS, xB - 0.25f), W - 0.12f, c + 0.09f, 14);
    int bm = pair(xB, b.wBelt + 0.02f, belt(xB) - 0.05f, 9), bt = pair(minf(xB - 0.02f, b.xHeadF - 0.32f), b.wRoof + 0.01f, H - 0.075f, 9), rf = pair(b.xHeadF - 0.10f, b.wRoof - 0.01f, H - 0.085f, 9);
    float xRR = minf(b.xHeadR + 0.06f, F.nodes[bt].x.x - 0.10f), xCB = b.tall ? minf(-wb - 0.05f, xr + 0.40f) : b.xDeck + 0.12f; int rr = pair(xRR, b.wRoof - 0.01f, H - 0.09f, 8), cb = pair(xCB, 0.90f * b.wBelt, belt(xCB) - 0.03f, 11);
    int q1 = pair(-wb + 0.05f, 0.50f * W, c + 0.26f, 15), q3 = pair(xr + 0.26f, 0.54f * W, zb, 8), q2 = pair(0.5f * (-wb + 0.05f + xr + 0.26f), 0.52f * W, 0.5f * (c + 0.26f + zb), 8);
    float ztr = minf(R + 0.48f, belt(-wb) - 0.05f); int qt = pair(-wb - 0.02f, 0.62f * W, ztr, 9), tt = pair(xr + 0.14f, 0.74f * W, belt(xr) - 0.06f, 7);
    int rb = pair(xr + 0.155f, 0.54f * W, zb, 3.5f, kNodeBumper, kBumperR, kBumperR), rc = node({xr + 0.11f, 0, zb}, 4.5f, kNodeBumper, kBumperR);
    int f1 = node({-0.40f * wb, 0, c + 0.10f}, 75), f2 = node({-0.74f * wb, 0, c + 0.13f}, 48), fw = node({-0.44f, 0, c + 0.30f}, 9, kNodeBody, kShell, 0.10f); F.anchor = f1;   // fw: middle of the dash panel, over the tunnel
    // ---- engine and radiator
    const EngineDef& g = m.pt.engine; float me = s.engineKind == 0 ? 8 : minf(g.mass + (s.engineKind == 2 ? 20.0f : 48.0f), 0.32f * m.mass), xe = s.position == 0 ? (s.transverse ? 0.20f : -0.06f) : s.position == 1 ? -0.72f * wb : -wb - 0.25f, re = 0.18f * fpow(maxf(me, 60.0f) / 150, 1 / 3.0f);
    // The power unit in the nose. Across the car: engine and gearbox beside each other. Along it: the left and the right half of the engine with what is
    // bolted to them (0.6 m wide in all), and the gearbox behind in the tunnel.
    const bool two = s.position == 0 && s.engineKind == 1, across = two && s.transverse; const float apart = clampf(yr - re - 0.05f, 0.08f, across ? 0.24f : 0.12f), share = across ? 0.5f : two ? 0.34f : 1.0f;
    const int en = node({xe, two ? apart : 0.0f, c + 0.32f}, share * me, kNodeEngine, kShell, re, share * me * 0.028f), gb = two ? node({xe, -apart, c + 0.32f}, share * me, kNodeEngine, kShell, re, share * me * 0.028f) : -1, gx = two && !across ? node({xe - 0.58f, 0, c + 0.24f}, 0.32f * me, kNodeEngine, kShell, 0.11f, 0.32f * me * 0.012f) : -1; m.engineNode = en; m.engineSide = gb;
    int rad = node({xf - 0.27f, 0, zb + 0.06f}, 11, kNodeRadiator, kShell, 0.07f, 0.5f); m.radiatorNode = rad;

    names({{fb, "frontBumper"}, {fc, "frontBumperMiddle"}, {r0, "frontRail1"}, {r1, "frontRail2"}, {r2, "frontRail3"}, {r3, "frontRail4"}, {tw, "frontTower"}, {u0, "wing"}, {ab, "frontPillarBase"}, {rf, "roofFront"}, {bt, "roofMiddle"}, {rr, "roofRear"},
           {bm, "middlePillar"}, {cb, "rearPillarBase"}, {sf, "sillFront"}, {sb, "sillMiddle"}, {sr, "sillRear"}, {q1, "rearRail1"}, {q2, "rearRail2"}, {q3, "rearRail3"}, {qt, "rearTower"}, {tt, "rearCorner"}, {rb, "rearBumper"}, {rc, "rearBumperMiddle"},
           {f1, "tunnel"}, {f2, "rearSeat"}, {fw, "dash"}, {en, "engine"}, {rad, "radiator"}}); if (gb >= 0) name(gb, across ? "gearbox" : "engine"); if (gx >= 0) name(gx, "gearbox");

    // ---- members. The lower cross member of the nose carries the radiator, and folds there when something narrow meets it in the
    // middle: a member passes what presses on it to its two ends, and bends only there.
    const Sec rail = boxSec(0.120f, 0.070f, 0.0023f * st), railM = boxSec(0.120f, 0.070f, 0.0023f * st), railB = boxSec(0.120f, 0.080f, 0.0018f * st), can = boxSec(0.10f, 0.070f, 0.0020f * st), railR = boxSec(0.10f, 0.06f, 0.0017f * st), sill = boxSec(0.13f, 0.085f, 0.0017f * st), pillar = boxSec(0.070f, 0.055f, 0.0016f * st), roofS = boxSec(0.07f, 0.055f, 0.0013f * st), cross = boxSec(0.08f, 0.06f, 0.0013f * st), upper = boxSec(0.08f, 0.06f, 0.0014f * st), tunnel = boxSec(0.16f, 0.16f, 0.0014f * st), tower = boxSec(0.10f, 0.12f, 0.0014f * st), bbeam = boxSec(0.10f, 0.045f, 0.0020f * st), subframe = boxSec(0.10f, 0.08f, 0.0022f * st), toe = boxSec(0.10f, 0.07f, 0.0015f * st);
    const float mild = 260e6f, hss = 380e6f, dual = 500e6f, uhss = 700e6f;
    beam(fb, fc, bbeam, hss); beam(fc, fb + 1, bbeam, hss); for (int sd = 0; sd < 2; ++sd) { BeamDef& d = beam(fb + sd, r0 + sd, can, 300e6f); d.breakStrain = 0.12f; d.squash = 0.15f; }
    sides(r0, r1, rail, hss); sides(r1, r2, railM, hss); sides(r2, r3, railB, hss); sides(r2, tw, tower, hss, {1, 0, 0}); sides(tw, r3, cross, hss); sides(tw, ab, upper, hss); sides(tw, u0, upper, mild); sides(u0, r0, cross, mild, {1, 0, 0});
    beam(u0, u0 + 1, upper, mild); beam(r0, rad, cross, mild); beam(rad, r0 + 1, cross, mild); beam(r2, r2 + 1, subframe, hss); beam(r3, fw, toe, uhss); beam(r3 + 1, fw, toe, uhss); beam(fw, f1, tunnel, mild); brace(ab, fw, 0.35f, 0.0009f * st); brace(ab + 1, fw, 0.35f, 0.0009f * st); beam(tw, tw + 1, upper, mild);
    sides(r3, sf, sill, hss); beam(r3, f1, tunnel, mild); beam(r3 + 1, f1, tunnel, mild); sides(ab, sf, sill, hss, {1, 0, 0}); beam(ab, ab + 1, cross, hss); sides(ab, rf, pillar, dual);
    sides(sf, sb, sill, uhss); sides(sb, sr, sill, uhss); sides(sb, bm, pillar, uhss, {1, 0, 0}); sides(bm, bt, pillar, dual, {1, 0, 0}); sides(rf, bt, roofS, dual); sides(bt, rr, roofS, hss);
    beam(rf, rf + 1, roofS, mild); beam(bt, bt + 1, roofS, hss); beam(rr, rr + 1, roofS, mild); sides(rr, cb, pillar, hss); sides(cb, sr, upper, mild); sides(cb, qt, upper, mild); sides(qt, q1, tower, hss, {1, 0, 0}); sides(q1, sr, railR, hss);
    sides(q1, q2, railR, mild); sides(q2, q3, railR, mild); beam(q1, q1 + 1, cross, hss); beam(q3, q3 + 1, cross, mild); sides(q3, tt, upper, mild, {1, 0, 0}); sides(tt, cb, upper, mild); beam(tt, tt + 1, upper, mild);
    for (int sd = 0; sd < 2; ++sd) { BeamDef& d = beam(rb + sd, q3 + sd, can, 300e6f); d.breakStrain = 0.12f; d.squash = 0.15f; } beam(rb, rc, bbeam, mild); beam(rc, rb + 1, bbeam, mild);
    beam(sf, f1, cross, hss); beam(sf + 1, f1, cross, hss); beam(sb, f1, cross, hss); beam(sb + 1, f1, cross, hss); beam(f1, f2, tunnel, mild); beam(sr, f2, cross, hss); beam(sr + 1, f2, cross, hss); beam(f2, q1, cross, mild); beam(f2, q1 + 1, cross, mild); beam(sb, f2, cross, mild); beam(sb + 1, f2, cross, mild);
    beads(fb, r0); beads(r0, r1); beads(r1, r2); beads(tw, u0); beads(rb, q3); beads(q2, q3); beads(q1, q2);
    bowed(ab, rf, 0.05f); bowed(bm, bt, 0.05f); bowed(rr, cb, 0.05f); bowed(rf, bt, 0.03f); bowed(bt, rr, 0.03f);      // [m], estimated from pictures of bodies in white
    // ---- tow bar: a cross tube between the ends of the rear rails, so that a trailer pulls on both alike
    if (s.hitch.type) { const Sec bar = boxSec(0.06f, 0.06f, 0.005f); const int h = node({xr + 0.24f, 0, zb - 0.03f}, 7); name(h, "towBar"); beam(h, q3, bar, hss); beam(h, q3 + 1, bar, hss); }
    // ---- sheet metal as shear bracing
    const float sheet = 0.0007f * st;
    brace(sf, f2, 0.4f, sheet); brace(sf + 1, f2, 0.4f, sheet); brace(rf, bt + 1, 0.35f, sheet); brace(rf + 1, bt, 0.35f, sheet); brace(bt, rr + 1, 0.35f, sheet); brace(bt + 1, rr, 0.35f, sheet); brace(ab, r3 + 1, 0.35f, sheet); brace(ab + 1, r3, 0.35f, sheet); brace(cb, sr + 1, 0.30f, sheet); brace(cb + 1, sr, 0.30f, sheet); braces(qt, sr, 0.30f, sheet); braces(tt, q2, 0.20f, sheet);
    auto glass = [&](int a, int c2) { BeamDef& d = brace(a, c2, 0.25f, 0.0022f, 60e6f); d.k.a *= 0.33f; d.harden = 0; d.joint = kBond; d.breakForce = 14e3f; d.Nc = d.Nt; d.peak = 1; };
    glass(ab, rf + 1); glass(ab + 1, rf); glass(cb, rr + 1); glass(cb + 1, rr);
    // ---- engine on its mounts; radiator between the rails
    int e0 = s.position == 0 ? r2 : s.position == 1 ? q1 : q2, e1 = s.position == 0 ? r3 : s.position == 1 ? sr : q1; float fm = 95.0f * me * std::sqrt(1 / maxf(k, 0.3f));
    const auto bolted = [&](int a, int b) { BeamDef& d = joint(a, b, kWelded, 1.5e8f, 1.5e6f, 6e5f); d.breakStrain = 1; d.breakTurn = 9; }; if (gb >= 0) bolted(en, gb); if (gx >= 0) { bolted(en, gx); bolted(gb, gx); }      // cast housings
    for (int sd = 0; sd < 2; ++sd) for (int q = 0; q < 2; ++q) { BeamDef& d = joint(q && gx >= 0 ? gx : sd && gb >= 0 ? gb : en, (q ? e1 : e0) + sd, kMount, (q ? 4e6f : 6e6f) * st, 3e3f, fm); d.Nt = d.Nc; d.breakStrain = 0.25f; }      // cast arms on brackets of sheet metal
    for (int sd = 0; sd < 2; ++sd) for (int to : {u0}) { BeamDef& d = joint(rad, to + sd, kMount, 1.5e6f, 200, 14e3f * k); d.Nt = d.Nc = 5e3f * k; }      // brackets of thin sheet, which bend before they tear

    // ---- bonnet: three rows, hinged at the cowl, latched at the front. Its crown makes it fold upwards.
    const Sec skinB = boxSec(0.022f, 0.30f, 0.0008f); auto cap = [&](float x) { return belt(x) + 0.045f; };
    const float nose = xf - b.xCowl; float x0 = xf - minf(0.20f, 0.22f * nose), x2 = b.xCowl + minf(0.12f, 0.16f * nose), x1 = 0.52f * (x0 + x2), yh = 0.52f * W;
    int h0 = pair(x0, yh, cap(x0) - 0.015f, 2.6f, kNodePanel, kBonnet, kBonnet, 0.02f, 0.10f), h1 = pair(x1, yh, cap(x1) + 0.012f, 3.4f, kNodePanel, kBonnet, kBonnet, 0.02f, 0.12f), h2 = pair(x2, yh, cap(x2) - 0.01f, 3.0f, kNodePanel, kBonnet, kBonnet, 0.02f, 0.10f);
    names({{h0, "bonnetFront"}, {h1, "bonnetMiddle"}, {h2, "bonnetRear"}}); sides(h0, h1, skinB, 170e6f); sides(h1, h2, skinB, 170e6f); beam(h0, h0 + 1, skinB, 170e6f); beam(h1, h1 + 1, skinB, 170e6f); beam(h2, h2 + 1, skinB, 170e6f); brace(h0, h1 + 1, 0.15f, sheet); brace(h0 + 1, h1, 0.15f, sheet); brace(h1, h2 + 1, 0.15f, sheet); brace(h1 + 1, h2, 0.15f, sheet);
    bowed(h0, h1, 0.02f); bowed(h1, h2, 0.02f);                                // the crown, and the beads pressed into the inner sheet so that it folds up instead of coming through the windscreen
    for (int sd = 0; sd < 2; ++sd) { BeamDef& d = joint(h2 + sd, ab + sd, kHinge, 2.5e6f, 900, 13e3f); d.up = {0, 0, 1}; releaseA_y(d.k); joint(h0 + sd, u0 + sd, kLatch, 2e6f, 250, 9e3f); }
    // ---- boot lid or tailgate
    if (!truck) {
      float z1 = belt(xr) - 0.04f, z0 = b.tall ? H - 0.13f : belt(b.xDeck) + 0.02f, xa = b.tall ? b.xHeadR - 0.02f : b.xDeck - 0.10f, xz = xr + 0.09f; int g0 = pair(xa, 0.50f * W, z0, 3.2f, kNodePanel, kBoot, kBoot, 0.02f, 0.12f), g1 = pair(xz, 0.50f * W, z1, 3.8f, kNodePanel, kBoot, kBoot, 0.02f, 0.12f);
      names({{g0, "bootTop"}, {g1, "bootBottom"}}); sides(g0, g1, skinB, 170e6f, {1, 0, 0.3f}); beam(g0, g0 + 1, skinB, 170e6f); beam(g1, g1 + 1, skinB, 170e6f); brace(g0, g1 + 1, 0.3f, sheet); brace(g0 + 1, g1, 0.3f, sheet);
      for (int sd = 0; sd < 2; ++sd) { joint(g0 + sd, (b.tall ? rr : cb) + sd, kHinge, 2e6f, 500, 12e3f); joint(g1 + sd, tt + sd, kLatch, 2e6f, 200, 9e3f); }
    } else { int g1 = pair(xr + 0.05f, 0.66f * W, belt(xr) - 0.18f, 9, kNodePanel, kBoot, kBoot, 0.02f, 0.5f); name(g1, "tailgate"); beam(g1, g1 + 1, boxSec(0.35f, 0.04f, 0.0008f), 200e6f); for (int sd = 0; sd < 2; ++sd) { joint(g1 + sd, q3 + sd, kHinge, 2e6f, 300, 14e3f); joint(g1 + sd, tt + sd, kLatch, 2e6f, 200, 9e3f); } }
    // ---- doors: the front node sits on the hinge line between the two ends of its pillar, so that opening the door only
    // twists the two hinge elements. They turn against a little friction. The rear node is held by the latch.
    const Sec doorS = boxSec(0.22f, 0.04f, 0.0012f);
    int nd = b.doors == 4 ? 2 : 1, post[3][2] = {{sf, ab}, {sb, bm}, {sr, cb}}, front[2] = {kDoorFL, kDoorRL};
    for (int d = 0; d < nd; ++d) {
      v3 hinge = lerp(F.nodes[post[d][0]].x, F.nodes[post[d][1]].x, 0.55f); float xz = b.door[d + 1] + 0.05f, za = 0.5f * (c + 0.07f + belt(xz)) + 0.04f; int p = front[d];
      int d0 = pair(hinge.x, hinge.y, hinge.z, 11, kNodePanel, p, p + 1, 0.03f, 0.45f), d1 = pair(xz, W - 0.045f, za, 11, kNodePanel, p, p + 1, 0.03f, 0.45f); names({{d0, d ? "rearDoorHinge" : "frontDoorHinge"}, {d1, d ? "rearDoorLatch" : "frontDoorLatch"}}); sides(d0, d1, doorS, 420e6f);
      for (int sd = 0; sd < 2; ++sd) for (int q = 0; q < 2; ++q) {
        BeamDef& j = joint(d0 + sd, post[d][q] + sd, kHinge, 4e6f, 1200, 17e3f); j.k.t = 150; j.T = 12;
        joint(d1 + sd, post[d + 1][q] + sd, kLatch, 3e6f, 350, 11e3f);
      }
    }
  }

  // Kart: a flat frame of steel tubes with the driver in the middle and the engine beside.
  void tubes() {
    float W = b.W * 0.62f, z = s.clearance + 0.03f, xf = b.xf - 0.06f, xr = b.xr + 0.06f, wb = s.wheelbase; const Sec tb = tubeSec(0.032f, 0.002f); const float sy = 600e6f;      // 25CrMo4 tube, quenched and tempered
    int a = pair(xf, W * 0.75f, z, 2, kNodeBumper, kBumperF, kBumperF, 0.03f), c = pair(0, W * 0.72f, z, 3, kNodeBody, kShell, kShell, 0.03f), d = pair(-0.5f * wb, W, z, 3, kNodeBody, kShell, kShell, 0.03f), e = pair(-wb, W, z, 4, kNodeBody, kShell, kShell, 0.03f), f = pair(xr, W * 0.9f, z + 0.02f, 2, kNodeBumper, kBumperR, kBumperR, 0.03f);
    int seat = node({-0.62f * wb, kKartSeat, z + 0.30f}, minf(75.0f, 0.5f * m.mass), kNodeBody, kShell, 0.18f, 4.0f), en = node({-0.80f * wb, -W * 1.05f, z + 0.10f}, minf(22.0f, 0.2f * m.mass), kNodeEngine, kShell, 0.10f, 0.2f); F.anchor = seat; m.engineNode = en;
    names({{a, "frontBumper"}, {c, "frontRail"}, {d, "middleRail"}, {e, "rearRail"}, {f, "rearBumper"}, {seat, "seat"}, {en, "engine"}});
    sides(a, c, tb, sy); sides(c, d, tb, sy); sides(d, e, tb, sy); sides(e, f, tb, sy); beam(a, a + 1, tb, sy); beam(c, c + 1, tb, sy); beam(d, d + 1, tb, sy); beam(e, e + 1, tb, sy); beam(f, f + 1, tb, sy);
    beam(c, d + 1, tb, sy); beam(c + 1, d, tb, sy); beam(d, e + 1, tb, sy); beam(d + 1, e, tb, sy);      // inner rails: with the floor tray and the seat they keep the frame from twisting freely
    for (int i : {d, d + 1, e, e + 1}) beam(seat, i, tb, sy); joint(en, d + 1, kMount, 1e6f, 500, 9e3f); joint(en, e + 1, kMount, 1e6f, 500, 9e3f);
  }

  // Scales node masses so that the structure has the mass and centre of mass of the vehicle file, and its moments of
  // inertia as closely as the layout allows. Of all distributions that do, this takes the one nearest to the estimate
  // in the sense of maximum entropy: m' = m exp(l . g(x)), with g linear in position and in the squares of the
  // coordinates, and half of the estimate as the least a node can weigh. The six multipliers l come from Newton's method on a
  // convex function.
  void masses() {
    const int n = F.nodes.n; float tot = 0, fixed = 0; for (auto& d : F.nodes) { if (d.own) fixed += d.m; else tot += d.m; }
    const float sc = (m.mass - fixed) / tot; Array<float> w0(F.nodes.al); w0.resize(n);
    for (int i = 0; i < n; ++i) { NodeDef& d = F.nodes[i]; if (!d.own) d.m *= sc; if (d.J < 0) d.J = d.m * maxf(0.012f, lever[i] / 3); else if (d.kind == kNodePanel) d.J *= sc; w0[i] = d.m; }
    v3 I{m.inertia.c0.x, m.inertia.c1.y, m.inertia.c2.z}; float Jt = 0; for (auto& d : F.nodes) Jt += d.J;
    const double want[6] = {m.mass, 0, 0, 0.5 * (I.y + I.z - I.x - Jt), 0.5 * (I.x + I.z - I.y - Jt), 0.5 * (I.x + I.y - I.z - Jt)}, scale[6] = {m.mass, 0.5 * m.mass, 0.2 * m.mass, want[3], want[4], want[5]};
    double l[6] = {}, soft[6] = {0, 1e-3, 1e-3, 0.35, 0.35, 0.35}; constexpr float kLeast = 0.5f;
    auto g = [&](const NodeDef& d, double* o) { v3 r = d.x - m.com; o[0] = 1; o[1] = r.x; o[2] = r.z; o[3] = (double)r.x * r.x; o[4] = (double)r.y * r.y; o[5] = (double)r.z * r.z; for (int i = 0; i < 6; ++i) o[i] *= m.mass / scale[i]; };
    for (int it = 0; it < 60; ++it) {
      double A[6][7] = {}; for (int i = 0; i < 6; ++i) { A[i][6] = want[i] / scale[i] - soft[i] * l[i]; A[i][i] = soft[i] + 1e-12; }
      for (int k2 = 0; k2 < n; ++k2) { const NodeDef& d = F.nodes[k2]; double v[6]; g(d, v); double w = d.m / m.mass; for (int i = 0; i < 6; ++i) { A[i][6] -= w * v[i]; if (!d.own) for (int j = 0; j < 6; ++j) A[i][j] += (w - kLeast * w0[k2] / m.mass) * v[i] * v[j]; } }
      for (int c = 0; c < 6; ++c) { int p = c; for (int r = c + 1; r < 6; ++r) if (std::fabs(A[r][c]) > std::fabs(A[p][c])) p = r; for (int j = 0; j < 7; ++j) { double t = A[c][j]; A[c][j] = A[p][j]; A[p][j] = t; } for (int r = 0; r < 6; ++r) if (r != c && A[c][c] != 0) { double f = A[r][c] / A[c][c]; for (int j = c; j < 7; ++j) A[r][j] -= f * A[c][j]; } }
      double big = 0; for (int i = 0; i < 6; ++i) big = std::fmax(big, std::fabs(A[i][6] / A[i][i])); double step = big > 0.3 ? 0.3 / big : 1;
      for (int i = 0; i < 6; ++i) l[i] += step * A[i][6] / A[i][i];
      for (int k2 = 0; k2 < n; ++k2) { NodeDef& d = F.nodes[k2]; if (d.own) continue; double v[6], u = 0; g(d, v); for (int i = 0; i < 6; ++i) u += l[i] * v[i]; d.m = w0[k2] * (kLeast + (1 - kLeast) * (float)dexp(u)); }
      if (big < 1e-6) break;
    }
    // The chassis is what its nodes add up to.
    float M = 0; v3 c{0, 0, 0}; for (auto& d : F.nodes) { M += d.m; c += d.x * d.m; } float fix = m.mass / M; for (auto& d : F.nodes) d.m *= fix; m.com = c * (1 / M); m.com.y = 0;
    m3 T{{0, 0, 0}, {0, 0, 0}, {0, 0, 0}}; for (int i = 0; i < n; ++i) { v3 r = F.nodes[i].x - m.com; float q2 = F.nodes[i].m, d = len2(r), J = F.nodes[i].J; T.c0 += v3{q2 * (d - r.x * r.x) + J, -q2 * r.x * r.y, -q2 * r.x * r.z}; T.c1 += v3{-q2 * r.x * r.y, q2 * (d - r.y * r.y) + J, -q2 * r.y * r.z}; T.c2 += v3{-q2 * r.x * r.z, -q2 * r.y * r.z, q2 * (d - r.z * r.z) + J}; }
    m.inertia = T;
  }

  // Wheels hit the structure in front of and behind them when the suspension gives way.
  void wheelPairs() {
    for (int c = 0; c < m.carriers.n; ++c) for (int i = 0; i < F.nodes.n; ++i) {
      const NodeDef& d = F.nodes[i]; if (d.kind == kNodePanel) continue; v3 q = d.x - m.carriers[c].x; float R = 0; for (auto& w : m.wheels) if (w.carrier == c) R = m.tires[w.tire].R0;
      if (R <= 0 || absf(q.x) < 0.25f || absf(q.y) > 0.40f || absf(q.x) > 1.1f || absf(q.z) > 0.9f) continue;
      F.pairs.push({(int16_t)(-1 - c), (int16_t)i, minf(R + 0.03f, 0.9f * len(q))});
    }
  }

  // The engine is by far the heaviest and hardest part of a car. In a crash it does not pass between the members around it. The radiator
  // is folded flat in front of it, and one in the nose is pushed into the bulkhead: a transverse unit with its manifolds and steering
  // gear stands about 10 cm away from that, one along the car, with its gearbox in the tunnel, about 6 cm (estimates).
  void enginePairs() {
    const int en = m.engineNode, gb = m.engineSide; if (en < 0 || F.nodes[en].r < 0.12f || F.substep <= 0) return;
    const bool wide = gb >= 0; const float room = s.transverse ? 0.10f : 0.06f; int unit = -1; for (int i = 0; i < F.beams.n; ++i) if (wide && F.beams[i].a == en && F.beams[i].b == gb) unit = i;
    // sheet metal in between that folds first
    const auto soft = [&](NodePair& p, int other, v3 q, v3 at) {
      if (other == m.radiatorNode && s.position == 0) { p.sheet = 0.05f; p.flat = p.a == other ? -0.3f : 0.3f; }
      else if (s.position == 0 && q.x < at.x - 0.3f && absf(q.y - at.y) < 0.12f && len(q - at) < 0.75f) { p.gap = maxf(p.gap, len(q - at) - room); p.sheet = 0.08f; p.flat = p.a == other ? 0.4f : -0.4f; }
    };
    for (NodePair& p : F.pairs) if (p.a >= 0 && (p.a == en || p.b == en) && !wide) { const int o = p.a == en ? p.b : p.a; soft(p, o, F.nodes[o].x, F.nodes[en].x); }
    if (unit >= 0) for (int i = 0; i < F.nodes.n; ++i) {                        // what stands in the middle, in front of the joint between engine and gearbox or behind it
      const NodeDef& d = F.nodes[i]; if (i == en || i == gb || absf(d.x.y) > 0.05f || (d.kind != kNodeBody && d.kind != kNodeRadiator && d.kind != kNodeBumper)) continue;
      const v3 at = (F.nodes[en].x + F.nodes[gb].x) * 0.5f; NodePair o{(int16_t)i, (int16_t)en, minf(d.r + F.nodes[en].r, 0.8f * len(d.x - at)), (int16_t)gb, (int16_t)unit}; soft(o, i, d.x, at); F.pairs.push(o);
    }
    const auto carries = [&](int n) { for (const BeamDef& B : F.beams) if (B.joint == kMount && ((B.a == n && (B.b == en || B.b == gb)) || (B.b == n && (B.a == en || B.a == gb)))) return true; return false; };
    for (const int e : {en, wide ? gb : -1}) if (e >= 0) for (int i = 0; i < F.beams.n; ++i) {
      const BeamDef& B = F.beams[i]; const NodeDef &p = F.nodes[B.a], &q = F.nodes[B.b]; if (B.a == en || B.b == en || B.a == gb || B.b == gb || B.high <= 0 || p.kind == kNodePanel || q.kind == kNodePanel || (carries(B.a) && carries(B.b))) continue;      // sheets, joints and what it stands on are not in the way
      const v3 l = q.x - p.x, at = F.nodes[e].x; const float t = clampf(dot(at - p.x, l) / len2(l), 0, 1), d = len(p.x + l * t - at), usual = F.nodes[e].r + lerpf(p.r, q.r, t); if (d > 1.2f || d < usual || t < 0.1f || t > 0.9f) continue;
      NodePair o{(int16_t)e, B.a, usual, B.b, (int16_t)i}; soft(o, -1, p.x + l * t, at); F.pairs.push(o);
    }
  }

  // Suspension and steering hold on to the nearest strong node. The rails in front of and behind the axles are there to crumple; an arm
  // is bolted to the subframe beside them where it can be.
  void mounts() {
    const auto outside = [&](float x) { return x > 0.35f || x < -s.wheelbase - 0.35f; };
    const float high = 0.45f * maxf(1.0f, m.tires[0].R0 / 0.36f); auto near_ = [&](v3 r) { int best = -1; float bd = 1e30f; for (int i = 0; i < F.nodes.n; ++i) { if (F.nodes[i].kind != kNodeBody || i == F.anchor || F.nodes[i].x.z > r.z + high) continue; v3 q = F.nodes[i].x - r; q.y *= 0.7f; float d = len(q) + (outside(F.nodes[i].x.x) ? 0.15f : 0.0f); if (d < bd) { bd = d; best = i; } } return best; };
    auto fix = [&](Attach& a) { if (a.body < 0) a.node = near_(a.r); };
    for (auto& e : m.links) { fix(e.a); fix(e.b); } for (auto& e : m.sliders) fix(e.a); for (auto& e : m.bushes) { fix(e.a); fix(e.b); } for (auto& e : m.struts) { fix(e.a); fix(e.b); } for (auto& e : m.arbs) { fix(e.aL); fix(e.aR); fix(e.bL); fix(e.bR); }
    auto closest = [&](Attach& a, float z) { const v3 r{a.r.x, a.r.y, z}; int best = 0; float bd = 1e30f; for (int i = 0; i < F.nodes.n; ++i) if (F.nodes[i].kind == kNodeBody) { const float d = len2(F.nodes[i].x - r); if (d < bd) { bd = d; best = i; } } a.node = best; };
    for (HitchDef* h : {&m.hitch, &m.drawbar}) if (h->type) closest(h->at, h->at.r.z);
    for (int i = 0; i < m.legs.n; ++i) closest(m.legs.at[i], m.drawbar.at.r.z);
    // A long bracket is a bigger piece of the frame: a rod that reaches from the node to what is bolted to it resists turning by m r^2 / 3.
    lever.resize(F.nodes.n); for (float& r : lever) r = 0;
    auto reach = [&](const Attach& a) { if (a.body < 0 && a.node >= 0) lever[a.node] = maxf(lever[a.node], len2(a.r - F.nodes[a.node].x)); };
    for (auto& e : m.links) { reach(e.a); reach(e.b); } for (auto& e : m.sliders) reach(e.a); for (auto& e : m.bushes) { reach(e.a); reach(e.b); }
  }

  // Members and suspension joints no stiffer than the substeps of the impact solver can follow.
  void stiffness() {
    const int nn = F.nodes.n; Array<Hung> hung(F.nodes.al); Array<Hanger> g(F.nodes.al); for (auto& c : m.carriers) hung.push({c.x, c.mass, c.inertia});
    auto add = [&](const Attach& a, const Attach& b, v3 d, bool turns, float k, v3 slide = {0, 0, 0}) {
      auto body = [&](const Attach& q) { return q.body >= 0 ? nn + q.body : (int)q.node; }; auto arm = [&](const Attach& q) { return q.body >= 0 ? q.r : q.r - F.nodes[q.node].x; };
      g.push({body(a), body(b), arm(a), arm(b), d, turns, k, slide});
    };
    // In a wreck the parts at a joint turn any way about each other, so its strongest direction may come to work on the longest arm.
    auto worst = [&](int e) {
      float light = 0; for (int s = 0; s < 2; ++s) {
        const int b = s ? g[e].b : g[e].a; const v3 r = s ? g[e].rb : g[e].ra, J = b >= nn ? hung[b - nn].J : v3{F.nodes[b].J, F.nodes[b].J, F.nodes[b].J};
        light += 1 / (b >= nn ? hung[b - nn].m : F.nodes[b].m) + len2(r) / minf(J.x, minf(J.y, J.z));
      }
      return sq(1.6f / kSubstep) / light;
    };
    auto at = [&](const Attach& q) { return q.body >= 0 ? m.carriers[q.body].x + q.r : q.r; }; auto less = [&](float& k, float& c, float to) { c *= to / k; k = to; };
    const v3 axis[3] = {{1, 0, 0}, {0, 1, 0}, {0, 0, 1}};
    for (auto& l : m.links) add(l.a, l.b, norm(at(l.b) - at(l.a)), false, l.k);
    for (auto& l : m.sliders) { Attach b; b.body = l.body; b.r = l.body >= 0 ? at(l.a) - m.carriers[l.body].x : l.a.r; if (l.body < 0) b.node = l.a.node; const v3 u = perp(l.axis); float out = 0.1f; for (auto& q : m.struts) if (q.corner == l.corner && q.b.body == l.body) out = q.droopGap; add(l.a, b, u, false, l.k, l.axis * out); add(l.a, b, cross(l.axis, u), false, l.k, l.axis * out); }
    for (auto& l : m.bushes) { const float most = maxf(l.k.x, maxf(l.k.y, l.k.z)); for (int k = 0; k < 3; ++k) { add(l.a, l.b, axis[k], false, most); add(l.a, l.b, axis[k], true, l.kr[k]); } }
    F.limit(kSubstep, hung.d, hung.n, g.d, g.n);
    int i = 0; for (auto& l : m.links) { less(l.k, l.c, minf(g[i].k, worst(i))); ++i; }
    for (auto& l : m.sliders) { less(l.k, l.c, minf(minf(g[i].k, g[i + 1].k), worst(i))); i += 2; }
    for (auto& l : m.bushes) { const float most = maxf(l.k.x, maxf(l.k.y, l.k.z)), by = most > 0 ? minf(minf(g[i].k, minf(g[i + 2].k, g[i + 4].k)), worst(i)) / most : 1; l.k *= by; l.c *= by; for (int k = 0; k < 3; ++k) { if (l.kr[k] > 0) less(l.kr[k], l.cr[k], g[i + 1].k); i += 2; } }
  }

  // Free space between a point of the skin and the closest member of the body shell. Pillars and the edges of the roof have sheet metal
  // right on top of them, the middle of a door has not.
  float behindSkin(v3 p) const {
    float free = 1; const auto shell = [&](int n) { return F.nodes[n].kind == kNodeBody && F.nodes[n].panel == kShell; };
    for (const BeamDef& d : F.beams) if (d.joint == kWelded && d.high > 0 && shell(d.a) && shell(d.b)) {
      const v3 a = F.nodes[d.a].x, l = F.nodes[d.b].x - a; free = minf(free, len(p - a - l * clampf(dot(p - a, l) / len2(l), 0, 1)) - 0.25f * (d.high + d.wide));
    }
    return free;
  }

  // ---- skin: a box of points shrunk onto the body surface by casting rays towards the car's spine -------------
  void skin(const BodyMesh& body) {
    constexpr int nx = 12, ny = 6, nz = 4; Array<int16_t> id(F.nodes.al); id.resize((nx + 1) * (ny + 1) * (nz + 1)); for (auto& i : id) i = -1;
    float zl = s.clearance, H = s.height, W = s.width * 0.5f, xf = b.xf, xr = b.xr, zc = zl + 0.42f * (H - zl), in = minf(0.9f, 0.28f * (xf - xr));
    auto at = [&](int i, int j, int k2) -> int16_t& { return id[(i * (ny + 1) + j) * (nz + 1) + k2]; };
    for (int i = 0; i <= nx; ++i) for (int j = 0; j <= ny; ++j) for (int k2 = 0; k2 <= nz; ++k2) {
      if (i > 0 && i < nx && j > 0 && j < ny && k2 > 0 && k2 < nz) continue;
      float u = (float)i / nx; u = u + 0.035f * fsin(4 * kPi * u);                                // closer together at both ends
      v3 P{lerpf(xf + 0.05f, xr - 0.05f, u), lerpf(W + 0.05f, -W - 0.05f, (float)j / ny), lerpf(zl - 0.05f, H + 0.05f, (float)k2 / nz)}, Q{clampf(P.x, xr + in, xf - in), 0, zc};
      if (i > 0 && i < nx) Q.x = P.x; if (Q.x > xf - 0.25f) Q.x = xf - 0.25f; if (Q.x < xr + 0.25f) Q.x = xr + 0.25f;
      v3 dir = Q - P; float bt = 1e30f; int panel = kShell, mat = kPaint; v3 nrm = norm(-dir); bool arch = false;
      for (const BodyPart& p : body.part) {
        if (p.panel == kCabin || p.panel == kMirrorL || p.panel == kMirrorR || p.material == kInterior || p.material == kPlate || p.material == kStructure || p.material == kEngineBlock) continue;
        for (int t = p.i0; t < p.i0 + p.ni; t += 3) {                                             // Moeller-Trumbore
          v3 a = body.pos[body.idx[t]], e1 = body.pos[body.idx[t + 1]] - a, e2 = body.pos[body.idx[t + 2]] - a, h = cross(dir, e2); float det = dot(e1, h); if (absf(det) < 1e-10f) continue;
          float f = 1 / det; v3 o = P - a; float uu = f * dot(o, h); if (uu < -1e-4f || uu > 1.0001f) continue; v3 q = cross(o, e1); float vv = f * dot(dir, q); if (vv < -1e-4f || uu + vv > 1.0001f) continue;
          float tt = f * dot(e2, q); if (tt > 0 && tt < bt) { bt = tt; panel = p.panel; mat = p.material; nrm = norm(cross(e1, e2)); if (dot(nrm, dir) > 0) nrm = -nrm; arch = !std::strcmp(p.name, "arch_liner"); }
        }
      }
      SkinPoint sp; if (bt > 0.85f) { sp.x = P + dir * 0.35f; arch = true; } else sp.x = P + dir * bt;
      sp.n = nrm; sp.panel = panel; bind(sp.x, panel, sp.node, sp.w, 3);
      bool nose = i == 0 || i == nx, under = k2 == 0 && !nose; sp.Fy = (nose ? 2200 : under ? 9000 : mat == kGlass ? 2500 : 2800) * k; sp.depth = nose ? 0.10f : under ? 0.05f : k2 == nz ? 0.08f : 0.11f;
      if (!nose) sp.depth = clampf(behindSkin(sp.x), 0.015f, sp.depth); if (arch) sp.Fy = 0;
      at(i, j, k2) = (int16_t)F.skin.n; F.skin.push(sp);
    }
    auto quad = [&](int a, int c, int d, int e) { F.tris.push({(int16_t)a, (int16_t)c, (int16_t)d}); F.tris.push({(int16_t)a, (int16_t)d, (int16_t)e}); };   // counter-clockwise from outside
    for (int i = 0; i < nx; ++i) for (int j = 0; j < ny; ++j) { quad(at(i, j, nz), at(i + 1, j, nz), at(i + 1, j + 1, nz), at(i, j + 1, nz)); quad(at(i, j, 0), at(i, j + 1, 0), at(i + 1, j + 1, 0), at(i + 1, j, 0)); }
    for (int i = 0; i < nx; ++i) for (int q = 0; q < nz; ++q) { quad(at(i, 0, q), at(i + 1, 0, q), at(i + 1, 0, q + 1), at(i, 0, q + 1)); quad(at(i, ny, q), at(i, ny, q + 1), at(i + 1, ny, q + 1), at(i + 1, ny, q)); }
    for (int j = 0; j < ny; ++j) for (int q = 0; q < nz; ++q) { quad(at(0, j, q), at(0, j, q + 1), at(0, j + 1, q + 1), at(0, j + 1, q)); quad(at(nx, j, q), at(nx, j + 1, q), at(nx, j + 1, q + 1), at(nx, j, q + 1)); }
  }
  // Corners of every pane of glass and every lamp, and the differentials.
  void panes(const BodyMesh& body) {
    static_assert(kWindscreen == 14 && kTaillightR == 23);
    for (int p = kWindscreen; p <= kTaillightR; ++p) {
      PaneDef q{}; q.panel = (int16_t)p; float best[4] = {-1e9f, -1e9f, -1e9f, -1e9f}; const bool side = p >= kGlassFL && p <= kGlassRR, lamp = p >= kHeadlightL;
      for (const BodyPart& b2 : body.part) if (b2.panel == p && (b2.material == kGlass || b2.material == kHeadlight || b2.material == kTaillight)) for (int i = b2.v0; i < b2.v0 + b2.nv; ++i) {
        const v3 X = body.pos[i]; const float u = side ? X.x : X.y; for (int k = 0; k < 4; ++k) { const float f = (k & 1 ? u : -u) + (k & 2 ? X.z : -X.z); if (f > best[k]) { best[k] = f; q.x[k] = X; } }
      }
      if (best[0] < -1e8f) continue;
      for (int k = 0; k < 4; ++k) bind(q.x[k], panelCarrier(p), q.node[k], q.w[k], 3);
      int e = 0; for (int i = 0; i < 4; ++i) for (int j = i + 1; j < 4; ++j) q.rest[e++] = len(q.x[i] - q.x[j]);
      q.play = lamp ? 0.02f : side ? 0.010f : 0.004f; F.panes.push(q);
      if (lamp) { const v3 c = (q.x[0] + q.x[1] + q.x[2] + q.x[3]) * 0.25f; const float r = 0.5f * len(q.x[3] - q.x[0]) + 0.08f; for (SkinPoint& k : F.skin) if (len2(k.x - c) < sq(r)) k.lamp = p; }
    }
  }
  void shafts() {
    for (int i = 0; i < m.pt.axles; ++i) {
      const AxleDrive& a = m.pt.axle[i];
      if (a.right < 0) { m.diffNode[i] = m.engineNode; m.diffAt[i] = m.engineNode >= 0 ? F.nodes[m.engineNode].x : v3{}; continue; }      // a chain runs close to the pivot of its arm: what the wheel is turned with, the frame takes up
      if ( m.wheels[a.left].carrier == m.wheels[a.right].carrier) continue;       // the differential of a solid axle rides on it
      const v3 hub = m.carriers[m.wheels[a.left].carrier].x + m.wheels[a.left].r; m.diffAt[i] = {hub.x, 0, hub.z};
      if (m.engineNode >= 0 && absf(F.nodes[m.engineNode].x.x - hub.x) < 0.45f) { m.diffNode[i] = m.engineNode; continue; }        // a transaxle
      float best = 1e9f; for (int k = 0; k < F.nodes.n; ++k) if (F.nodes[k].kind == kNodeBody) { const v3 r = F.nodes[k].x - m.diffAt[i]; const float d = sq(r.x) + 0.3f * sq(r.y) + sq(r.z); if (d < best) { best = d; m.diffNode[i] = k; } }
    }
  }

  void bind(v3 X, int panel, int16_t* nd, float* w, int count) const {
    bool own = false; for (auto& d : F.nodes) if (d.panel == panel && d.kind == kNodePanel) own = true;
    for (int k2 = 0; k2 < count; ++k2) { nd[k2] = 0; w[k2] = 0; }
    float bd[4] = {1e30f, 1e30f, 1e30f, 1e30f};
    for (int i = 0; i < F.nodes.n; ++i) {
      const NodeDef& d = F.nodes[i]; if (own ? d.panel != panel || d.kind != kNodePanel : d.kind == kNodePanel || d.kind == kNodeEngine || d.kind == kNodeRadiator) continue;
      float q = len2(d.x - X); if ((panel == kBumperF || panel == kBumperR) && d.panel == panel) q *= 0.3f;       // bumper covers ride on the bumper beam
      if (i == F.anchor && !own) q *= 2;
      for (int k2 = 0; k2 < count; ++k2) if (q < bd[k2]) { for (int j = count - 1; j > k2; --j) { bd[j] = bd[j - 1]; nd[j] = nd[j - 1]; } bd[k2] = q; nd[k2] = (int16_t)i; break; }
    }
    float sum = 0, far = bd[count - 1] < 1e29f ? bd[count - 1] * 1.05f : 1e29f; for (int k2 = 0; k2 < count; ++k2) if (bd[k2] < 1e29f) { w[k2] = sq(1 - bd[k2] / far) / (bd[k2] + 0.01f); sum += w[k2]; }
    if (sum <= 0) { w[0] = 1; sum = 1; }
    float s2 = 0; for (int k2 = 0; k2 < count; ++k2) { w[k2] /= sum; if (w[k2] < 0.04f) w[k2] = 0; s2 += w[k2]; } for (int k2 = 0; k2 < count; ++k2) w[k2] /= s2;
  }
};
}  // namespace

bool generateFrame(const Spec& s, Model& m, ErrorList& e) {
  Framer f(s, m);
  if (s.style == kKartBody) f.tubes(); else if (s.style == kBuggy) cageFrame(f); else if (s.style == kMotorcycle) bikeFrame(f); else if (s.style == kTracked) hullFrame(f); else if (s.style == kTruck || s.style == kBus || s.style == kTrailer) ladderFrame(f); else f.unibody();
  Overrides(s, m).frame(f); if (e.count) return false;
  f.mounts(); f.masses(); m.frame.finish(); f.stiffness(); f.wheelPairs(); f.enginePairs();
  BodyMesh body(&m.al); generateBody(s, m, body); f.skin(body); f.panes(body); f.shafts();
  Vehicle probe(m.al); probe.m = &m; m.air = probe.airLoad(false); return true;
}

}  // namespace sh
