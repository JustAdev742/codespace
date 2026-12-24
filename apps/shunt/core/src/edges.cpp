// Frame members against the edges of obstacles.
//
// Skin points and nodes only feel surfaces (contact.cpp). A pole, a post, the corner of a house or the end of a guard rail is
// narrower than the distance between two of them and would slip through. So every member of the frame, taken as a capsule, is also
// checked against every edge near it at which a surface turns outwards. Together the two cover both ways in which a straight bar
// can meet a polyhedron: with its end on a face, or with its length across an edge (Gregorius, "The Separating Axis Test between
// Convex Polyhedra", GDC 2013).
#include "vehicle.h"

namespace sh {

// Which edges of the triangles first..last-1 turn outwards by more than 5 degrees, and which are the rim of an open surface. Two
// triangles share an edge when it has the same ends and they run through it in opposite directions.
void Vehicle::findRidges(int first, int last) {
  const TriSoup& soup = around.soup; constexpr int kSlots = 2048; constexpr float kTurn = 0.9962f; int16_t head[kSlots], next[3 * TriSoup::kMax];
  std::memset(head, -1, sizeof head);
  const auto ends = [&](int e, v3& p, v3& q) { const Tri& T = soup.t[e / 3]; const v3 at[3] = {T.a, T.a + T.e1, T.a + T.e2}; p = at[e % 3]; q = at[(e + 1) % 3]; };
  const auto slot = [&](v3 p, v3 q) {          // by the middle of the edge, to 1/32 m; two that fall just either side of a limit count as rims, which does no harm
    const v3 m = (p + q) * 16.0f; const auto cell = [](float x) { return (uint32_t)(int32_t)std::floor(clampf(x, -1e8f, 1e8f)); }; return (cell(m.x) * 73856093u ^ cell(m.y) * 19349663u ^ cell(m.z) * 83492791u) % kSlots;
  };
  for (int e = 3 * first; e < 3 * last; ++e) { v3 p, q; ends(e, p, q); const uint32_t s = slot(p, q); next[e] = head[s]; head[s] = (int16_t)e; }
  for (int e = 3 * first; e < 3 * last && ridges.n < ridges.cap; ++e) {
    v3 p, q; ends(e, p, q); const Tri& T = soup.t[e / 3]; int with = -1; bool smooth = false;
    for (int o = head[slot(p, q)]; o >= 0; o = next[o]) {
      const Tri& O = soup.t[o / 3]; v3 a, b, c, d; if (o / 3 == e / 3 || O.body != T.body) continue;
      ends(o, a, b); if (len2(a - q) > 1e-6f || len2(b - p) > 1e-6f) continue;
      ends(o / 3 * 3 + (o + 1) % 3, c, d); if (dot(T.n, O.n) > kTurn || dot(T.n, d - p) > 0) smooth = true; else with = o / 3;
    }
    if (!smooth && (with < 0 || e / 3 < with)) ridges.d[ridges.n++] = {(int16_t)(e / 3), (int16_t)with, (int8_t)(e % 3)};
  }
}

// Finds the members that meet an edge in this step, and wakes those about to. A member may rest on two edges at once, a hand's
// breadth or more apart.
void Vehicle::touchBars(const World& w) {
  const Structure& F = m->frame; VehicleState& S = *s; const TriSoup& soup = around.soup; const float dt = wk.dt, h = wk.h; bars.n = 0;
  if (around.fresh) { around.fresh = false; ridges.n = 0; findRidges(0, around.fixed); fixedRidges = ridges.n; }
  ridges.n = fixedRidges; if (soup.n > around.fixed) findRidges(around.fixed, soup.n);
  if (!ridges.n) return;
  const BodyState& B = S.chassis(); const v3 mid = wk.CP[0].p + wk.CP[0].R * ((skinHi + skinLo) * 0.5f - S.cl[0].ref), half = (skinHi - skinLo) * 0.5f; const float turn = len(B.w) * len(m->boundsHi - m->boundsLo) * 0.5f;
  bool placed = false;
  // How far the place of a remembered contact is from place u on member i, along the member [m].
  const auto nearOf = [&](const MemberPress& M, int i, float u) { return M.key >> 8 == (kBarKey | (uint64_t)i) ? absf((float)(M.key & 255) * (1 / 255.0f) - u) * beamLength[i] : 1e9f; };
  struct Ridge { v3 a, e, n, m1, m2; };
  for (int k = 0; k < ridges.n; ++k) {
    const RidgeRef& r = ridges[k]; const Tri& T = soup.t[r.tri]; const v3 at[3] = {T.a, T.a + T.e1, T.a + T.e2}, vb = T.body >= 0 ? w.bodies[T.body].vel : v3{0, 0, 0};
    Ridge R; R.a = at[r.edge]; R.e = at[(r.edge + 1) % 3] - R.a;
    const float look = maxf((len(B.v - vb) + turn) * kWakeSteps * dt, wk.fling) + 0.05f;
    // Does it reach into the box around the body, or that around woken structure?
    const v3 p = tmul(wk.CP[0].R, R.a - mid), q = tmul(wk.CP[0].R, R.e), box = half + v3{look, look, look};
    const auto through = [](v3 p, v3 q, v3 e) { float t0 = 0, t1 = 1; for (int i = 0; i < 3; ++i) { if (absf(q[i]) < 1e-9f) { if (absf(p[i]) > e[i]) return false; continue; } const float u = (-e[i] - p[i]) / q[i], v = (e[i] - p[i]) / q[i]; t0 = maxf(t0, minf(u, v)); t1 = minf(t1, maxf(u, v)); } return t0 <= t1; };
    if (!through(p, q, box) && !(nAwake && through(R.a - (S.boxLo + S.boxHi) * 0.5f, R.e, (S.boxHi - S.boxLo) * 0.5f + v3{look, look, look}))) continue;
    // m1 and m2 point out of the edge along the two faces; a normal of the edge lies between those of the faces.
    const v3 way = R.e * (1 / maxf(len(R.e), 1e-6f)); R.m1 = cross(way, T.n); if (r.other >= 0) { const v3 n2 = soup.t[r.other].n; R.m2 = cross(n2, way); R.n = T.n + n2; if (len2(R.n) < 1e-4f) R.n = R.m1; } else { R.m2 = T.n; R.n = T.n + R.m1; }
    if (!placed) { placed = true; for (int i = 0; i < F.nodes.n; ++i) barAt[i] = nodeAt(i); }
    for (int i = 0; i < F.beams.n; ++i) {
      if (beam[i].broken) continue;
      const int a = F.beams[i].a, b = F.beams[i].b; const NodeState &A = node[a], &Z = node[b]; if (A.cluster >= 0 && A.cluster == Z.cluster && A.cluster > 0) continue;      // of a part that has come off: its nodes and skin will do
      const v3 p0 = barAt[a], p1 = barAt[b]; const float ra = maxf(F.nodes[a].r - A.crush, 0.0f), rb = maxf(F.nodes[b].r - Z.crush, 0.0f), rr = maxf(ra, rb) + look;
      const v3 lo = vmin(R.a, R.a + R.e), hi = vmax(R.a, R.a + R.e); if (minf(p0.x, p1.x) > hi.x + rr || maxf(p0.x, p1.x) < lo.x - rr || minf(p0.y, p1.y) > hi.y + rr || maxf(p0.y, p1.y) < lo.y - rr || minf(p0.z, p1.z) > hi.z + rr || maxf(p0.z, p1.z) < lo.z - rr) continue;
      float u, t; closestOf(p0, p1, R.a, R.a + R.e, u, t); const v3 pa = lerp(p0, p1, u), pb = R.a + R.e * t, d = pa - pb; const float l = len(d), radius = lerpf(ra, rb, u); if (l < 1e-5f) continue;
      const bool out = dot(d, R.n) > 0; if (!out && (u <= 0 || u >= 1 || t <= 0 || t >= 1)) continue;
      const v3 n = d * ((out ? 1 : -1) / l); if (dot(n, R.m1) < -0.05f || dot(n, R.m2) < -0.05f) continue;
      const Body3 P = bodyOf(a), Q = bodyOf(b); const v3 off = n * -radius, at = pa + off, v = lerp(P.v + cross(P.w, p0 + off - P.p), Q.v + cross(Q.w, p1 + off - Q.p), u) - surfaceVelocity(w, S, T, at);      // where it touches, not at its axis: it may spin
      const float vn = dot(v, n), gap = (out ? l : -l) - radius, before = gap - vn * h;
      if (minf(before, before + vn * dt) >= 0 && before > wk.fling) {                        // not in this step
        if (vn < -kWakeSpeed && before < -vn * kWakeSteps * dt && !(T.body >= 0 && w.bodies[T.body].invMass > 1 / 150.0f)) { rouse(a); rouse(b); }
        continue;
      }
      if (minf(before, before + vn * dt) >= 0 && A.cluster >= 0 && Z.cluster >= 0) continue;
      // What it had pressed in there at the end of the last step. One that is past the edge without having come over it just now is let be.
      bool held = false; for (int j = 0; j < S.presses && !held; ++j) held = nearOf(S.press[j], i, u) < 0.15f;
      if (!out && !held && before + radius < -0.02f) continue;
      const Bar now{(int16_t)i, r.tri, u, gap, before, out ? l : -l, 0, n, at, v}; const auto better = [](const Bar& x, const Bar& y) { return absf(x.d) < absf(y.d); };
      // The closest edge of all those that this place of the member touches.
      int same = -1, count = 0; for (int j = bars.n - 1; j >= 0; --j) if (bars[j].beam == i) { ++count; if (absf(bars[j].u - u) * beamLength[i] < 0.1f) same = j; }
      if (same >= 0) { if (better(now, bars[same])) bars[same] = now; } else if (count < 2 && bars.n < bars.cap) bars.d[bars.n++] = now;
    }
  }
  // Each remembered depth goes to the one contact nearest to it: shared by two, its spring would push twice.
  for (int j = 0; j < S.presses; ++j) { int best = -1; float bd = 0.15f; for (int k = 0; k < bars.n; ++k) if (const float d = nearOf(S.press[j], bars[k].beam, bars[k].u); d < bd) { bd = d; best = k; } if (best >= 0) bars[best].depth = maxf(bars[best].depth, S.press[j].depth); }
  for (int k = 0; k < bars.n; ++k) {
    Bar& q = bars[k]; const Tri& T = soup.t[q.tri]; const int a = F.beams[q.beam].a, b = F.beams[q.beam].b; const float strong = wk.strong;
    // Members that share a node and touch with it touch once.
    const int end = q.u <= 0 ? a : q.u >= 1 ? b : -1; bool twice = false; if (end >= 0) { for (int j = 0; j < k && !twice; ++j) { const Bar& o = bars[j]; twice = o.contact >= 0 && ((o.u <= 0 && F.beams[o.beam].a == end) || (o.u >= 1 && F.beams[o.beam].b == end)); } for (int j = 0; j < con.n && !twice; ++j) twice = con[j].kind == kNodeWorld && con[j].id == end; }
    q.contact = -1; if (twice) continue;
    const Body3 P = bodyOf(a), Q = bodyOf(b); Contact* o = newContact(kBarWorld, q.beam, q.n, q.at); if (!o) return;
    // The member carries its load to both ends at the same offset, see impactForces().
    q.contact = (int16_t)(con.n - 1); if (P.blk == Q.blk) o->a.add(P.blk, q.at - P.p, 1); else { const v3 off = q.at - lerp(barAt[a], barAt[b], q.u); o->a.more(P.blk, barAt[a] + off - P.p, 1 - q.u); o->a.more(Q.blk, barAt[b] + off - Q.p, q.u); } o->v0 = q.v; o->tri = q.tri; onBody(*o, w, T); o->pressed = &q.depth; o->x0 = maxf(q.before, -q.depth);
    o->k = kNodeSpring * strong; o->Fy = kNodeCrush * strong; o->firm = kFirm * strong; o->room = crushRoom(a) * (1 - q.u) + crushRoom(b) * q.u; o->hard = kSolid * strong; o->from = o->Fy / o->k; o->asleep = node[a].cluster == 0 && node[b].cluster == 0; o->damp = o->k * (o->asleep ? 0.002f : 0.0006f); o->mu = rubbing(w, T);
  }
}

// What the members have pressed into the edges is kept until the next step, with the place on the member to 1/255 of its length.
void Vehicle::keepBars() {
  for (const Bar& q : bars) if (q.contact >= 0 && q.depth > 0 && s->presses < kMaxPresses) s->press[s->presses++] = {(kBarKey | (uint64_t)q.beam) << 8 | (uint64_t)(q.u * 255 + 0.5f), q.depth};
}

}  // namespace sh
