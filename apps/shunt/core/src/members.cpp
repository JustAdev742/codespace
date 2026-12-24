// The parts that hold a car together, for drawing them and the loads they carry.
#include <shunt/shunt.h>
#include "sim.h"

namespace sh {
namespace {
constexpr float kRodStress = 2.4e8f, kRodRoom = 1.8f;      // a rod is drawn as thick as a tube of mild steel would be that yields at the same force [Pa]
constexpr float kThin = 0.02f;                             // hinges, latches and brackets have no section of their own [m]

struct Drawing {
  const Vehicle& v; sh_member* out; int room, n = 0;
  v3 own(v3 p) const { const BodyState& c = v.s->chassis(); return unrotate(c.q, p - c.p) + v.s->cl[0].ref; }      // chassis-local world axes -> axes of the model
  void add(v3 a, v3 b, float width, float height, float load, int kind, int wheel, bool broken) {
    if (n++ >= room) return;
    sh_member& o = out[n - 1]; const v3 p = own(a), q = own(b); o.from[0] = p.x; o.from[1] = p.y; o.from[2] = p.z; o.to[0] = q.x; o.to[1] = q.y; o.to[2] = q.z;
    o.width = width; o.height = height; o.load = broken ? 0 : load; o.kind = kind; o.wheel = wheel; o.broken = broken;
  }
  // Of the wheels that a carrier has, the one on the side of `r`, a point in its axes.
  int wheelOf(int carrier, v3 r = {0, 0, 0}) const {
    int best = -1; if (carrier < 0) return best;
    for (int i = 0; i < v.m->wheels.n; ++i) if (v.m->wheels[i].carrier == carrier && (best < 0 || len2(v.m->wheels[i].r - r) < len2(v.m->wheels[best].r - r))) best = i;
    return best;
  }
  int wheelOf(const Attach& a) const { return wheelOf(a.body, a.r); }
  v3 hub(const Attach& a) const { const BodyState& c = v.carrier[a.body]; const int w = wheelOf(a); return w < 0 ? c.p : c.p + rotate(c.q, v.m->wheels[w].r); }
};
float rod(float yield) { return clampf(kRodRoom * std::sqrt(yield / kRodStress), 0.012f, 0.12f); }
}  // namespace

int membersOf(const Vehicle& v, sh_member* out, int capacity) {
  const Model& M = *v.m; const Structure& F = M.frame; const VehicleState& S = *v.s; Drawing D{v, out, out ? capacity : 0};
  for (int i = 0; i < F.beams.n; ++i) {
    const BeamDef& B = F.beams[i]; float st[6]; const bool broken = v.beam[i].broken != 0; float use = 0;
    if (D.n < D.room && !broken) { v.beamNow(i, st); use = std::sqrt(beamUse(beamLimits(B, v.beam[i]), st)); }
    D.add(v.nodeWorld(B.a).p, v.nodeWorld(B.b).p, maxf(B.wide, kThin), maxf(B.high, kThin), use, SH_MEMBER_FRAME, -1, broken);
  }
  for (int i = 0; i < M.links.n; ++i) {
    const LinkDef& L = M.links[i]; v3 a = v.attachPoint(L.a); const v3 b = v.attachPoint(L.b);
    if (L.rack >= 0) a += rotate(S.chassis().q, M.steer[L.rack].dir * S.rack[L.rack]);
    const float t = rod(L.yield); D.add(a, b, t, t, absf(L.k * (len(b - a) - v.link[i].L0)) / L.yield, SH_MEMBER_ARM, D.wheelOf(L.b.body >= 0 ? L.b : L.a), v.link[i].broken != 0);
  }
  for (int i = 0; i < M.bushes.n; ++i) {                    // a bushing sits at the pivot of an arm that is one piece with the hub
    const BushDef& L = M.bushes[i]; if (L.b.body < 0 || !(L.k.x > 0)) continue;
    const v3 p = v.attachPoint(L.a), d = unrotate(S.chassis().q, v.attachPoint(L.b) - p) - v.bush[i].off; const float t = rod(L.yield), f = len(v3{L.k.x * d.x, L.k.y * d.y, L.k.z * d.z});
    const bool broken = v.bush[i].broken != 0; if (L.a.body >= 0) { D.add(D.hub(L.a), D.hub(L.b), 2 * t, 2 * t, f / L.yield, SH_MEMBER_ARM, D.wheelOf(L.a), broken); continue; }
    D.add(p, D.hub(L.b), t, t, f / L.yield, SH_MEMBER_ARM, D.wheelOf(L.b), broken);
  }
  for (int i = 0; i < M.wheels.n; ++i) for (int j = i + 1; j < M.wheels.n; ++j) if (M.wheels[i].carrier == M.wheels[j].carrier && M.wheels[i].side > 0 && M.wheels[j].side < 0) {      // the tube of a solid axle
    const BodyState& c = v.carrier[M.wheels[i].carrier]; const float t = 0.3f * M.tires[M.wheels[i].tire].R0; D.add(c.p + rotate(c.q, M.wheels[i].r), c.p + rotate(c.q, M.wheels[j].r), t, t, 0, SH_MEMBER_ARM, i, false); break;
  }
  for (int i = 0; i < M.struts.n; ++i) {
    const StrutDef& L = M.struts[i]; const v3 a = v.attachPoint(L.a), b = v.attachPoint(L.b); const float x = v.strut[i].free + v.strut[i].set - len(b - a), t = clampf(0.1f * std::sqrt(L.breakForce / 9e4f), 0.04f, 0.2f);
    D.add(a, b, t, t, absf(L.k * x) / L.breakForce, SH_MEMBER_SPRING, D.wheelOf(L.b), v.strut[i].broken != 0);
  }
  for (int i = 0; i < M.arbs.n; ++i) {
    const ArbDef& L = M.arbs[i]; const v3 l = v.attachPoint(L.aL), r = v.attachPoint(L.aR); const bool off = S.slack >> i & 1; const int wl = D.wheelOf(L.bL), wr = D.wheelOf(L.bR);
    D.add(l, r, 0.022f, 0.022f, 0, SH_MEMBER_BAR, wl, off); if (len(v.attachPoint(L.bL) - l) > 0.02f) { D.add(l, v.attachPoint(L.bL), 0.012f, 0.012f, 0, SH_MEMBER_BAR, wl, off); D.add(r, v.attachPoint(L.bR), 0.012f, 0.012f, 0, SH_MEMBER_BAR, wr, off); }
  }
  return D.n;
}

}  // namespace sh
