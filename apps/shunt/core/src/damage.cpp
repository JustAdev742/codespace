// What bending and breaking does to the parts that make a car go: glass, lamps, radiator, driveshafts, engine and the air
// around the body. Read from the shape of the structure every few steps while it is changing.
#include "body.h"
#include "vehicle.h"

namespace sh {

namespace {
constexpr float kPlunge = 0.055f;                           // travel of a constant-velocity joint or a propshaft spline beyond which it comes apart [m]
}

v3 Vehicle::hungPoint(const int16_t* nd, const float* w, v3 X) const {
  v3 o{0, 0, 0}; for (int k = 0; k < 3; ++k) if (w[k] > 0) { const BodyState b = nodeWorld(nd[k]); o += (b.p + rotate(b.q, X - m->frame.nodes[nd[k]].x)) * w[k]; } return o;
}

// Aerodynamic load of the body as its skin stands now, for air from ahead at unit dynamic pressure, in the axes of the
// chassis: a sum over the skin of Cp = (n.d)^2 to windward and -0.35 (n.d)^2 to leeward, which only serves to follow how the
// loads change. Panels that are gone leave a cavity, with 0.02 of its area as extra drag area (Hoerner, Fluid-Dynamic Drag,
// 1965, chapter 5, gives 0.01 to 0.04 for shallow cavities along the flow).
AirLoad Vehicle::airLoad(bool now) const {
  const Structure& F = m->frame; AirLoad o{}; const float mid = -0.5f * m->wheelbase;
  v3 at[512]; if (F.skin.n > 512) return o;
  if (now) for (int i = 0; i < F.skin.n; ++i) { const SkinPoint& p = F.skin[i]; at[i] = unrotate(s->chassis().q, hungPoint(p.node, p.w, p.x + dent[i]) - s->chassis().p) + s->cl[0].ref; }
  for (const SkinTri& t : F.tris) {
    v3 x[3]; bool off = false; const int16_t id[3] = {t.a, t.b, t.c};
    for (int k = 0; k < 3; ++k) { const SkinPoint& p = F.skin[id[k]]; x[k] = p.x; if (now) { x[k] = at[id[k]]; off |= len2(x[k] - p.x) > 1.0f; } }
    if (off) { o.drag += 0.02f * 0.5f * len(cross(F.skin[id[1]].x - F.skin[id[0]].x, F.skin[id[2]].x - F.skin[id[0]].x)); continue; }
    const v3 a = cross(x[1] - x[0], x[2] - x[0]) * 0.5f; const float A = len(a); if (A < 1e-6f) continue;
    const v3 n = a * (1 / A); const float c = n.x, cp = c > 0 ? c * c : -0.35f * c * c;       // the air comes from +x
    o.drag += cp * a.x; const float lift = -cp * a.z; ((x[0].x + x[1].x + x[2].x) / 3 > mid ? o.front : o.rear) += lift; o.side += 0.5f * absf(a.y);
  }
  return o;
}

void Vehicle::damage(float dt) {
  VehicleState& S = *s; const Model& M = *m; const Structure& F = M.frame;
  if (S.hole > 0) S.pt.eng.coolantMass *= fexp(-0.06f * S.hole * dt);          // seven litres run out of a torn core in about a minute
  if (F.tris.n && M.air.drag > 0 && S.seenAir != S.shape && !(S.tick & (wk.impact ? 63 : 7))) {
    S.seenAir = S.shape; const AirLoad a = airLoad(true); const float k = M.aero.cdA / M.air.drag;
    S.air = {M.aero.cdA * clampf(a.drag / M.air.drag, 0.5f, 3.0f), M.aero.clFront + k * clampf(a.front - M.air.front, -0.5f, 0.5f), M.aero.clRear + k * clampf(a.rear - M.air.rear, -0.5f, 0.5f), M.aero.csA * clampf(a.side / M.air.side, 0.4f, 1.3f)};
  }
  if (S.shape == S.seen || (S.tick & 7)) return;
  S.seen = S.shape;

  // Panes and lamps sit in their frames with a few millimetres of play and hardly stretch: when two corners move further
  // together or apart than that, they break.
  for (const PaneDef& q : F.panes) {
    if (S.glass >> q.panel & 1) continue;
    v3 x[4]; for (int k = 0; k < 4; ++k) x[k] = hungPoint(q.node[k], q.w[k], q.x[k]);
    int e = 0; for (int i = 0; i < 4; ++i) for (int j = i + 1; j < 4; ++j, ++e) if (absf(len(x[i] - x[j]) - q.rest[e]) > q.play + 0.002f * q.rest[e]) S.glass |= 1u << q.panel;
  }

  // The radiator is pierced when the bumper beam or the engine is pushed into it, or when something hits it directly. Its tanks crack
  // when the brackets that hold it are bent by more than 4 cm.
  if (M.radiatorNode >= 0) {
    const v3 r = nodeWorld(M.radiatorNode).p; float squeeze = node[M.radiatorNode].crush, held = 0;
    for (int i = 0; i < F.nodes.n; ++i) if ((F.nodes[i].kind == kNodeBumper && F.nodes[i].panel == kBumperF) || F.nodes[i].kind == kNodeEngine) {
      v3 q = nodeWorld(i).p - r; if (i == M.engineNode && M.engineSide >= 0) { const v3 l = nodeWorld(M.engineSide).p - r - q; q += l * clampf(-dot(q, l) / len2(l), 0, 1); }      // the nearest place of the power unit
      squeeze = maxf(squeeze, F.nodes[i].r + F.nodes[M.radiatorNode].r - len(q));
    }
    for (int a = F.adjStart[M.radiatorNode]; a < F.adjStart[M.radiatorNode + 1]; ++a) { const BeamState& B = beam[F.adjBeam[a]]; held += !B.broken; squeeze = maxf(squeeze, absf(B.L0 - F.beams[F.adjBeam[a]].made) - 0.04f); }
    if (!held) squeeze = 1;                                                     // torn out, and its hoses with it
    S.hole = maxf(S.hole, clampf(squeeze / 0.04f, 0.0f, 1.0f));
  }
  if (M.engineNode >= 0) S.pt.eng.health = minf(S.pt.eng.health, 1 - clampf((node[M.engineNode].crush - 0.01f) / 0.05f, 0.0f, 1.0f));

  // Shafts: length from the differential to the hub, and from the gearbox to the differential.
  auto shift = [&](int a, v3 X, int carrierB, int nodeB, v3 Y) {               // change of the distance between two points of the car
    const BodyState p = nodeWorld(a); const v3 x = p.p + rotate(p.q, X - F.nodes[a].x), Y0 = Y; v3 y;
    if (carrierB >= 0) y = carrier[carrierB].p + rotate(carrier[carrierB].q, Y - M.carriers[carrierB].x); else { const BodyState n = nodeWorld(nodeB); y = n.p + rotate(n.q, Y - F.nodes[nodeB].x); }
    return absf(len(y - x) - len(Y0 - X));
  };
  for (int i = 0; i < M.pt.axles; ++i) {
    const AxleDrive& a = M.pt.axle[i]; const int mount = M.diffNode[i]; if (mount < 0) continue; const v3 mid = M.diffAt[i]; const int wheel[2] = {a.left, a.right};
    if (M.engineNode >= 0 && mount != M.engineNode && !a.ownMotor && shift(M.engineNode, F.nodes[M.engineNode].x, -1, mount, mid) > kPlunge) for (int w : wheel) if (w >= 0) S.pt.cut |= 1u << w;
    for (int w : wheel) if (w >= 0 && !(S.pt.cut >> w & 1) && M.carriers[M.wheels[w].carrier].x.y != 0) {
      const v3 hub = M.carriers[M.wheels[w].carrier].x + M.wheels[w].r; if (shift(mount, {mid.x, mid.y + signf(hub.y) * 0.12f, mid.z}, M.wheels[w].carrier, -1, hub) > kPlunge) S.pt.cut |= 1u << w;
    }
  }
}

// The state of a panel: 0 as built, 1 hanging loose, 2 torn off.
int Vehicle::panelState(int panel) const {
  const Structure& F = m->frame; int broken = 0, off = 0, n = 0; uint8_t in[BlockSys::kMaxN] = {}; int stack[BlockSys::kMaxN], sp = 0;
  for (const BeamDef& d : F.beams) if (d.joint && (F.nodes[d.a].panel == panel) != (F.nodes[d.b].panel == panel)) broken += beam[&d - F.beams.d].broken != 0;
  in[F.anchor] = 1; stack[sp++] = F.anchor;
  while (sp) { const int i = stack[--sp]; for (int a = F.adjStart[i]; a < F.adjStart[i + 1]; ++a) { const int b = F.adjBeam[a]; if (beam[b].broken) continue; const int j = F.beams[b].a == i ? F.beams[b].b : F.beams[b].a; if (!in[j]) { in[j] = 1; stack[sp++] = j; } } }
  for (int i = 0; i < F.nodes.n; ++i) if (F.nodes[i].panel == panel && F.nodes[i].kind != kNodeBody) { ++n; off += !in[i]; }
  return n && off == n ? 2 : broken || off ? 1 : 0;
}

}  // namespace sh
