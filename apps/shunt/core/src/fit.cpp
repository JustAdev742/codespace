#include "fit.h"

namespace sh {

v3 toAxes(int axes, v3 v) {
  switch (axes) { case kYUp: return {v.x, v.z, -v.y}; case kYUpLeft: return {v.x, v.z, v.y}; case kUnreal: return {v.x, -v.y, v.z}; case kUnity: return {-v.y, v.z, v.x}; case kGodot: return {v.y, v.z, v.x}; default: return v; }
}
v3 fromAxes(int axes, v3 v) {
  switch (axes) { case kYUp: return {v.x, -v.z, v.y}; case kYUpLeft: return {v.x, v.z, v.y}; case kUnreal: return {v.x, -v.y, v.z}; case kUnity: return {v.z, -v.x, v.y}; case kGodot: return {v.z, v.x, v.y}; default: return v; }
}

namespace {

float mix(float a, float b, float t) { return a + (b - a) * t; }
// Random number from 0 to 1 that belongs to a place.
float lattice(int x, int y) { uint32_t h = (uint32_t)x * 73856093u ^ (uint32_t)y * 19349663u; h ^= h >> 13; h *= 0x5bd1e995u; h ^= h >> 15; return (float)(h & 0xffff) / 65535.0f; }
constexpr float kFold = 0.30f;                              // from crease to crease and back [m]: between the short folds of a rail and the length of a bonnet
constexpr float kDead = 0.010f;                             // so much a sheet shrinks before it buckles
// Height of the creases that cross the direction of s, from -1 to 1: straight flanks, unequal steps, with a kink every now and then along each crease.
float crease(float s, float across, int seed) {
  const float q = across / 0.30f, fq = std::floor(q); const int k = (int)fq; s = s / kFold + 0.45f * mix(lattice(k, seed), lattice(k + 1, seed), q - fq);
  const float f = std::floor(s); const int i = (int)f; const float top = 0.34f + 0.32f * lattice(i, seed + 11), high = 0.62f + 0.38f * lattice(i, seed + 23), low0 = 0.62f + 0.38f * lattice(i, seed + 37), low1 = 0.62f + 0.38f * lattice(i + 1, seed + 37), t = s - f;
  return t < top ? mix(-low0, high, t / top) : mix(high, -low1, (t - top) / (1 - top));
}
// Rounded over a few centimetres, which is as fine as the mesh can show.
float creases(float s, float across, int seed) { constexpr float r = 0.024f; return 0.5f * crease(s, across, seed) + 0.25f * (crease(s - r, across, seed) + crease(s + r, across, seed)); }
template <int N> void nearest(const Array<float>& d2, const Array<int16_t>& id, int16_t* out, float* w, float reach) {
  float bd[N + 1]; int16_t bi[N + 1]; for (int k = 0; k <= N; ++k) { bd[k] = reach * reach; bi[k] = -1; }
  for (int i = 0; i < id.n; ++i) for (int k = 0; k <= N; ++k) if (d2[i] < bd[k]) { for (int j = N; j > k; --j) { bd[j] = bd[j - 1]; bi[j] = bi[j - 1]; } bd[k] = d2[i]; bi[k] = id[i]; break; }
  float sum = 0; for (int k = 0; k < N; ++k) { out[k] = bi[k] < 0 ? (int16_t)0 : bi[k]; w[k] = bi[k] < 0 ? 0 : sq(maxf(1 - bd[k] / bd[N], 0.0f)) / (bd[k] + 0.004f); sum += w[k]; }
  if (sum > 0) for (int k = 0; k < N; ++k) w[k] /= sum; else if (bi[0] >= 0) w[0] = 1;
}

void bindVertices(Fit& o, const int32_t* panels, const Bone* bone) {
  const Structure& F = o.m->frame; const int nv = o.pos.n; Array<float> d(o.pos.al); Array<int16_t> id(o.pos.al);
  bool own[kPanelCount] = {}; for (const NodeDef& n : F.nodes) if ((n.kind == kNodePanel || n.kind == kNodeBumper) && n.panel < kPanelCount) own[n.panel] = true;
  for (int i = 0; i < nv; ++i) {
    FitVertex& q = o.v[i]; const int32_t lead = q.lead; const v3 X = o.pos[i]; const int panel = panels[i], home = panelCarrier(panel); const int16_t sheet = q.sheet; const float* f = q.fold; const float fold[4] = {f[0], f[1], f[2], f[3]};
    q = {}; q.panel = (int16_t)panel; q.lead = lead; q.sheet = sheet; for (int k = 0; k < 4; ++k) q.fold[k] = fold[k];
    if (bone && bone[i].a >= 0) { q.bone = true; q.node[0] = bone[i].a; q.w[0] = 1 - bone[i].t; q.node[1] = bone[i].b; q.w[1] = bone[i].t; if (q.w[1] > q.w[0]) { std::swap(q.node[0], q.node[1]); std::swap(q.w[0], q.w[1]); } continue; }
    if (lead != i) { const FitVertex& l = o.v[lead]; for (int k = 0; k < 4; ++k) { q.node[k] = l.node[k]; q.w[k] = l.w[k]; q.fold[k] = l.fold[k]; } for (int k = 0; k < 3; ++k) { q.point[k] = l.point[k]; q.pw[k] = l.pw[k]; } continue; }
    const bool mine = home >= 0 && home < kPanelCount && own[home];
    d.clear(); id.clear();
    for (int k = 0; k < F.nodes.n; ++k) { const NodeDef& n = F.nodes[k]; if (mine ? n.panel != home || (n.kind != kNodePanel && n.kind != kNodeBumper) : n.kind != kNodeBody) continue; d.push(len2(n.x - X)); id.push((int16_t)k); }
    if (!id.n) { id.push((int16_t)F.anchor); d.push(0.0f); }
    nearest<4>(d, id, q.node, q.w, 1e3f);
    d.clear(); id.clear();
    if (panel != kCabin) for (int k = 0; k < F.skin.n; ++k) { const SkinPoint& p = F.skin[k]; const int of = panelCarrier(p.panel); if (dot(p.n, o.nrm[i]) < 0.25f || (mine ? of != home : of >= 0 && of < kPanelCount && own[of])) continue; d.push(len2(p.x - X)); id.push((int16_t)k); }
    nearest<3>(d, id, q.point, q.pw, 0.55f);
  }
  // Closures with at least three nodes: triangles between them (Delaunay, by trying them all), and the one each vertex lies on or is nearest to.
  o.facet.clear(); struct Plan { int panel, first, n; v3 u, v; }; Array<Plan> plan(o.pos.al);
  for (FitVertex& q : o.v) { q.facet[0] = q.facet[1] = -1; q.fw = 0; }
  for (int i = 0; i < nv; ++i) {
    FitVertex& q = o.v[i]; const int panel = q.panel; if (q.bone || (panel != kBonnet && panel != kBoot)) continue; const Plan* at = nullptr; for (const Plan& p : plan) if (p.panel == panel) at = &p;
    if (!at) {
      const Sheet& s = o.sheet[q.sheet]; int16_t node[8]; float x[8], y[8]; int n = 0; for (int k = 0; k < F.nodes.n && n < 8; ++k) if (F.nodes[k].kind == kNodePanel && F.nodes[k].panel == panel) { node[n] = (int16_t)k; x[n] = dot(F.nodes[k].x, s.u) + 1e-3f * lattice(k, 5); y[n++] = dot(F.nodes[k].x, s.v) + 1e-3f * lattice(k, 6); }
      Plan p{panel, o.facet.n, 0, s.u, s.v};
      for (int a = 0; a < n; ++a) for (int b = a + 1; b < n; ++b) for (int c = b + 1; c < n; ++c) {
        const float bx = x[b] - x[a], by = y[b] - y[a], cx = x[c] - x[a], cy = y[c] - y[a], D = 2 * (bx * cy - by * cx); if (absf(D) < 0.02f) continue; const float B = bx * bx + by * by, C = cx * cx + cy * cy, ux = (cy * B - by * C) / D, uy = (bx * C - cx * B) / D; bool empty = true;
        for (int k = 0; k < n; ++k) if (k != a && k != b && k != c) empty &= sq(x[k] - x[a] - ux) + sq(y[k] - y[a] - uy) >= ux * ux + uy * uy; if (!empty) continue;
        Facet f{{node[a], node[b], node[c]}, F.nodes[node[a]].x, {}, 0, 0, 0}; const v3 e = F.nodes[node[b]].x - f.X, g = F.nodes[node[c]].x - f.X; const float x1 = len(e), x2 = dot(g, e) / x1, y2 = len(cross(e, g)) / x1; f.N = norm(cross(e, g)); f.a = 1 / x1; f.b = -x2 / (x1 * y2); f.c = 1 / y2; o.facet.push(f);
      }
      p.n = o.facet.n - p.first; plan.push(p); at = &plan[plan.n - 1];
    }
    // The two nearest triangles, by distance in the plane of the closure (0 inside).
    float d0 = 1e9f, d1 = 1e9f; const float px = dot(o.pos[i], at->u), py = dot(o.pos[i], at->v);
    for (int k = at->first; k < at->first + at->n; ++k) {
      float x[3], y[3], d2 = 1e9f; for (int j = 0; j < 3; ++j) { const v3 n = F.nodes[o.facet[k].node[j]].x; x[j] = dot(n, at->u) - px; y[j] = dot(n, at->v) - py; } int side = 0;
      for (int j = 0; j < 3; ++j) { const int e = (j + 1) % 3; const float ex = x[e] - x[j], ey = y[e] - y[j], t = clampf(-(x[j] * ex + y[j] * ey) / (ex * ex + ey * ey), 0, 1); d2 = minf(d2, sq(x[j] + t * ex) + sq(y[j] + t * ey)); side += x[j] * ey - y[j] * ex > 0 ? 1 : -1; }
      float far = 0; for (int j = 0; j < 3; ++j) { far += 0.33f * x[j]; } far = 1e-3f * absf(far);                               // decides where two are equally far
      const float r = (side == 3 || side == -3 ? 0.0f : std::sqrt(d2)) + far; if (r < d0) { d1 = d0; q.facet[1] = q.facet[0]; d0 = r; q.facet[0] = (int16_t)k; } else if (r < d1) { d1 = r; q.facet[1] = (int16_t)k; }
    }
    const float near_ = q.facet[1] < 0 ? 0.0f : sq(maxf(1 - (d1 - d0) / 0.05f, 0.0f)); q.fw = near_ / (1 + near_);
  }
  for (Sheet& s : o.sheet) s.n = 0;
  for (const FitVertex& q : o.v) if (!q.bone) { Sheet& s = o.sheet[q.sheet]; for (int k = 0; k < 4; ++k) if (q.w[k] > 0) { bool has = false; for (int j = 0; j < s.n; ++j) has |= s.node[j] == q.node[k]; if (!has && s.n < 24) s.node[s.n++] = q.node[k]; } }
}

// Vertices at the same place move together, as do the hems behind an edge (`lead` of the generated body). What hangs together is a sheet.
void findSheets(Fit& o, const int32_t* panels, const Kin* kin) {
  const int nv = o.pos.n, nt = o.idx.n / 3; o.v.resize(nv); for (auto& q : o.v) q = {};
  int cap = 64; while (cap < 2 * nv) cap *= 2; Array<int32_t> head(o.pos.al), next(o.pos.al), up(o.pos.al); head.resize(cap); next.resize(nv); up.resize(nv); for (auto& h : head) h = -1;
  const auto cell = [](float x) { return (int)std::floor(x * 2000 + 0.5f); };                  // 0.5 mm
  for (int i = 0; i < nv; ++i) {
    up[i] = i; if (kin && kin[i].lead >= 0 && kin[i].lead < i) { o.v[i].lead = o.v[kin[i].lead].lead; continue; } o.v[i].lead = i;
    const v3 p = o.pos[i]; const uint32_t h = ((uint32_t)cell(p.x) * 73856093u ^ (uint32_t)cell(p.y) * 19349663u ^ (uint32_t)cell(p.z) * 83492791u) & (uint32_t)(cap - 1); int j = head[h];
    while (j >= 0 && !(panels[j] == panels[i] && len2(o.pos[j] - p) < sq(0.0004f))) j = next[j]; if (j >= 0) o.v[i].lead = o.v[j].lead; else { next[i] = head[h]; head[h] = i; }
  }
  const auto root = [&](int i) { while (up[i] != i) i = up[i] = up[up[i]]; return i; }; const auto join = [&](int a, int b) { a = root(a); b = root(b); up[maxi(a, b)] = mini(a, b); };
  for (int i = 0; i < nv; ++i) join(i, o.v[i].lead); for (int t = 0; t < nt; ++t) { join(o.idx[3 * t], o.idx[3 * t + 1]); join(o.idx[3 * t], o.idx[3 * t + 2]); }
  Array<v3> lo(o.pos.al), hi(o.pos.al), face(o.pos.al); o.sheet.clear();
  for (int i = 0; i < nv; ++i) { const int r = root(i); if (r == i) { o.v[i].sheet = (int16_t)mini(o.sheet.n, 32767); o.sheet.push({}); lo.push(o.pos[i]); hi.push(o.pos[i]); face.push(v3{0, 0, 0}); } const int s = o.v[i].sheet = o.v[r].sheet; lo[s] = vmin(lo[s], o.pos[i]); hi[s] = vmax(hi[s], o.pos[i]); }
  for (int t = 0; t < nt; ++t) { const v3 a = o.pos[o.idx[3 * t]], f = cross(o.pos[o.idx[3 * t + 1]] - a, o.pos[o.idx[3 * t + 2]] - a); v3& s = face[o.v[o.idx[3 * t]].sheet]; s += v3{absf(f.x), absf(f.y), absf(f.z)}; }
  for (int s = 0; s < o.sheet.n; ++s) {
    const v3 f = face[s]; Sheet& q = o.sheet[s]; q.u = f.x > f.y && f.x > f.z ? v3{0, 1, 0} : v3{1, 0, 0}; q.v = f.z > f.x && f.z > f.y ? v3{0, 1, 0} : v3{0, 0, 1};       // a nose: across and up; a side: along and up; a lid: along and across
    q.whole = len2(hi[s] - lo[s]) < sq(2.6f);
  }
  for (int i = 0; i < nv; ++i) { FitVertex& q = o.v[i]; const Sheet& s = o.sheet[q.sheet]; const float a = dot(o.pos[i], s.u), b = dot(o.pos[i], s.v), r = 0.70710678f; q.fold[0] = creases(a, b, 1); q.fold[1] = creases(r * (a + b), r * (a - b), 2); q.fold[2] = creases(b, a, 3); q.fold[3] = creases(r * (a - b), r * (a + b), 4); }
}

void prepare(Fit& o) {
  const int nv = o.pos.n, nt = o.idx.n / 3; o.out.resize(nv); o.normal.resize(nv); o.face.resize(nt); o.strain.resize(nt); o.squeeze.resize(nv); o.worn.resize(nv); o.plain.resize(nv); o.still.resize(nv); o.torn.resize(nt); o.flat.resize(nt);
  for (auto& t : o.torn) t = 0; for (auto& q : o.worn) q = 0;
  const auto far = [](float rest) { return sq(1.7f * rest + 0.045f); }; o.piece.resize(nt); for (auto& s : o.strain) s = {0, 0, 0};
  for (int t = 0; t < nt; ++t) {                             // rest shape in the triangle's own plane: b - a = (x1, 0), c - a = (x2, y2)
    const v3 a = o.pos[o.idx[3 * t]], e = o.pos[o.idx[3 * t + 1]] - a, f = o.pos[o.idx[3 * t + 2]] - a; const float x1 = maxf(len(e), 1e-6f), x2 = dot(f, e) / x1, y2 = maxf(len(cross(e, f)) / x1, 1e-6f);
    const Sheet& s = o.sheet[o.v[o.idx[3 * t]].sheet]; const v3 E = e * (1 / x1), G = norm(f - E * x2, {0, 0, 0});
    o.flat[t] = {1 / x1, -x2 / (x1 * y2), 1 / y2, 0.5f * x1 * y2, {far(len(e)), far(len(f)), far(len(f - e))}, {dot(E, s.u), dot(E, s.v)}, {dot(G, s.u), dot(G, s.v)}}; o.face[t] = cross(e, f);
  }
  for (int i = 0; i < nv; ++i) { v3 s{0, 0, 0}; for (int k = o.adjStart[i]; k < o.adjStart[i + 1]; ++k) s += o.face[o.adj[k]]; o.plain[i] = norm(s, o.nrm[i]); }
  o.way.resize(nv); o.skin.clear(); o.skinTri.clear(); o.seen.resize(3 * o.m->frame.nodes.n); o.seenComp.resize(o.m->frame.nodes.n); o.seenDent.resize(o.m->frame.skin.n); o.posed = false;
  for (int i = 0; i < nv; ++i) {
    const FitVertex &q = o.v[i], &l = o.v[q.lead]; const v3 d = o.pos[i] - o.pos[q.lead];
    o.way[i] = q.bone || q.panel == kCabin ? kFollows : q.lead != i && len2(d) == 0 && l.panel == q.panel && l.sheet == q.sheet && !l.bone ? kTwin : kFolds; if (o.way[i] != kFollows) o.skin.push(i);
  }
  const int ns = o.sheet.n; o.stirred.resize(ns); o.low.resize(ns); o.high.resize(ns); o.seenWheel.resize(2 * kMaxWheels); Array<uint8_t> uses(o.pos.al);
  const auto list = [&](int count, Array<int32_t>& first, Array<int16_t>& of) { first.clear(); of.clear(); for (int p = 0; p < count; ++p) { first.push(of.n); for (int s = 0; s < ns; ++s) if (uses[p * ns + s]) of.push((int16_t)s); } first.push(of.n); };
  const int np = o.m->frame.skin.n; uses.resize(np * ns); for (auto& u : uses) u = 0; for (const FitVertex& q : o.v) for (int k = 0; k < 3; ++k) if (q.pw[k] > 0) uses[q.point[k] * ns + q.sheet] = 1; list(np, o.pointFirst, o.pointSheet);
  const int nn = o.m->frame.nodes.n; uses.resize(nn * ns); for (auto& u : uses) u = 0;
  for (const FitVertex& q : o.v) { for (int k = 0; k < 4; ++k) if (q.w[k] > 0) uses[q.node[k] * ns + q.sheet] = 1; for (int f : q.facet) if (f >= 0) for (int k : o.facet[f].node) uses[k * ns + q.sheet] = 1; } list(nn, o.nodeFirst, o.nodeSheet);
  for (int t = 0; t < nt; ++t) { bool any = false; for (int k = 0; k < 3; ++k) { const int i = o.idx[3 * t + k]; any |= o.way[i] == kFolds && o.v[i].lead == i; } const v3 a = o.pos[o.idx[3 * t]], b = o.pos[o.idx[3 * t + 1]], c = o.pos[o.idx[3 * t + 2]]; if (any && maxf(maxf(len2(b - a), len2(c - a)), len2(c - b)) < sq(2 * kFold)) o.skinTri.push(t); }      // larger ones cannot show folds
}

struct Mat { v3 c0, c1, c2, t; };
struct Wide { f4 c0, c1, c2, t; };                          // the same for four floats at a time
SH_INLINE Wide widen(const Mat& M) { return {wide(M.c0), wide(M.c1), wide(M.c2), wide(M.t)}; }
SH_INLINE v3 at(const Mat& M, v3 X) { return M.t + M.c0 * X.x + M.c1 * X.y + M.c2 * X.z; }
SH_INLINE v3 turn(const Mat& M, v3 X) { return M.c0 * X.x + M.c1 * X.y + M.c2 * X.z; }

// How the sheet around node k has turned. The node itself may have turned further, in the hinges of the members it holds, but the
// sheet runs straight on to the next nodes: the rotation that best takes the directions to them as built to those of now
// (extracted as in Mueller et al., "A robust method to extract the rotational part of deformations", MIG 2016).
quat sheetTurn(const Structure& F, const NodePose* n, const Vehicle& car, int k) {
  const auto kin = [&](int i) { const NodeDef &a = F.nodes[k], &b = F.nodes[i]; const bool pa = a.kind == kNodePanel, pb = b.kind == kNodePanel; return pa == pb && (!pa || a.panel == b.panel); };
  v3 to[24], from[24]; int m = 0; const v3 x = n[k].t + rotate(n[k].q, F.nodes[k].x);
  for (int j = F.adjStart[k]; j < F.adjStart[k + 1] && m < 24; ++j) {
    const int b = F.adjBeam[j]; if (car.beam[b].broken) continue; const int i = F.beams[b].a == k ? F.beams[b].b : F.beams[b].a; if (!kin(i)) continue;
    const v3 e = F.nodes[i].x - F.nodes[k].x, d = n[i].t + rotate(n[i].q, F.nodes[i].x) - x; if (len2(d) < sq(0.02f)) continue; from[m] = norm(e); to[m++] = norm(d);
  }
  quat q = n[k].q; if (!m) return q; const float own = 0.25f * (float)m; const m3 R0 = tomat(q);
  for (int it = 0; it < 6; ++it) {
    const m3 R = tomat(q); v3 s = (cross(R.c0, R0.c0) + cross(R.c1, R0.c1) + cross(R.c2, R0.c2)) * (own / 3); float c = (dot(R.c0, R0.c0) + dot(R.c1, R0.c1) + dot(R.c2, R0.c2)) * (own / 3);
    for (int i = 0; i < m; ++i) { const v3 r = R * from[i]; s += cross(r, to[i]); c += dot(r, to[i]); }
    const v3 w = s * (1 / (absf(c) + 1e-3f)); const float a = len(w); if (a < 1e-5f) break; q = qnorm(fromAxisAngle(w * (1 / a), minf(a, 1.0f)) * q);
  }
  return q;
}
}  // namespace

bool Fit::pose(const NodePose* n, const Vehicle& car, const FitWheel* wheel, int wheels) {
  const Structure& F = m->frame; const int nv = pos.n, nt = idx.n / 3, nn = F.nodes.n; uint32_t sum = 0;
  const v3 down{0, 0, -m->legs.travel * car.s->legs}; auto place = [&](int i) { return i >= leg0 && i < leg1 ? pos[i] + down : pos[i]; };
  if (!n) { for (int i = 0; i < nv; ++i) { out[i] = place(i); normal[i] = nrm[i]; worn[i] = 0; } posed = false; ++moves; for (int t = 0; t < nt; ++t) torn[t] = 0; const bool changed = tornSum != 0; tornSum = 0; return changed; }
  Mat M[BlockSys::kMaxN]; int16_t comp[BlockSys::kMaxN], stack[BlockSys::kMaxN]; bool rest[BlockSys::kMaxN];
  for (int i = 0; i < nn; ++i) {
    const v3 X = F.nodes[i].x, x = n[i].t + rotate(n[i].q, X); comp[i] = -1; rest[i] = len2(x - X) < sq(4e-4f) && absf(n[i].q.x) + absf(n[i].q.y) + absf(n[i].q.z) < 1.5e-3f;
    const m3 R = tomat(rest[i] ? n[i].q : sheetTurn(F, n, car, i)); M[i] = {R.c0, R.c1, R.c2, x - R * X};
  }
  for (int i = 0; i < nn; ++i) if (comp[i] < 0) {            // pieces that no longer hold together
    int sp = 0; stack[sp++] = (int16_t)i; comp[i] = (int16_t)i;
    while (sp) { const int a = stack[--sp]; for (int k = F.adjStart[a]; k < F.adjStart[a + 1]; ++k) { const int b = F.adjBeam[k]; if (car.beam[b].broken) continue; const int j = F.beams[b].a == a ? F.beams[b].b : F.beams[b].a; if (comp[j] < 0) { comp[j] = (int16_t)i; stack[sp++] = (int16_t)j; } } }
  }
  // Has anything moved since the last time?
  const uint32_t broken = car.s->glass; const bool all = !posed || seenGlass != broken || seenLegs != car.s->legs; const auto differ = [](v3 a, v3 b) { return len2(a - b) > sq(kStir); };
  bool any = all; for (auto& s : stirred) s = all;
  for (int i = 0; i < nn; ++i) {
    const v3 x = at(M[i], F.nodes[i].x); v3* was = seen.d + 3 * i; if (!all && comp[i] == seenComp[i] && !differ(was[0], x) && !differ(was[1], M[i].c0) && !differ(was[2], M[i].c1)) continue;
    was[0] = x; was[1] = M[i].c0; was[2] = M[i].c1; seenComp[i] = comp[i]; for (int k = nodeFirst[i]; k < nodeFirst[i + 1]; ++k) { stirred[nodeSheet[k]] = 1; any = true; }
  }
  for (int p = 0; p < seenDent.n; ++p) if (all || differ(seenDent[p], car.dent[p])) { seenDent[p] = car.dent[p]; for (int k = pointFirst[p]; k < pointFirst[p + 1]; ++k) { stirred[pointSheet[k]] = 1; any = true; } }
  for (int k = 0; k < wheels && !all; ++k) {
    const FitWheel& W = wheel[k]; const v3 rim = W.axis * W.R; if (len2(seenWheel[2 * k] - W.at) < sq(kRub) && len2(seenWheel[2 * k + 1] - rim) < sq(kRub)) continue; seenWheel[2 * k] = W.at; seenWheel[2 * k + 1] = rim;
    const v3 r = v3{1, 1, 1} * W.R; for (int s = 0; s < sheet.n; ++s) { const v3 a = W.at + r - low[s], b = high[s] - W.at + r; if (minf(minf(minf(a.x, a.y), a.z), minf(minf(b.x, b.y), b.z)) > 0) { stirred[s] = 1; any = true; } }
  }
  if (!any) return false;
  if (all) for (int k = 0; k < wheels; ++k) { seenWheel[2 * k] = wheel[k].at; seenWheel[2 * k + 1] = wheel[k].axis * wheel[k].R; }
  for (int s = 0; s < sheet.n; ++s) if (stirred[s]) { low[s] = v3{1, 1, 1} * 1e9f; high[s] = low[s] * -1.0f; }
  ++moves; posed = true; seenGlass = broken; seenLegs = car.s->legs;
  // Each sheet belongs to the piece that holds most of it.
  for (Sheet& s : sheet) {
    s.comp = -1; if (!s.whole || !s.n) continue; float most = 0; bool one = true; for (int k = 1; k < s.n; ++k) one &= comp[s.node[k]] == comp[s.node[0]]; if (one) { s.comp = comp[s.node[0]]; continue; }
    float share[24] = {}; for (const FitVertex& q : v) if (&sheet[q.sheet] == &s && !q.bone) for (int k = 0; k < 4; ++k) if (q.w[k] > 0) for (int j = 0; j < s.n; ++j) if (s.node[j] == q.node[k]) share[j] += q.w[k];
    for (int k = 0; k < s.n; ++k) { float all = 0; for (int j = 0; j < s.n; ++j) if (comp[s.node[j]] == comp[s.node[k]]) all += share[j]; if (all > most) { most = all; s.comp = comp[s.node[k]]; } }
  }
  Wide W4[BlockSys::kMaxN]; for (int i = 0; i < nn; ++i) W4[i] = widen(M[i]);
  Mat P[32]; bool whole[32]; const int nf = mini(facet.n, 32);
  for (int k = 0; k < nf; ++k) {                             // plates: they stretch and shrink in their own plane with their corners
    const Facet& f = facet[k]; const int a = f.node[0], b = f.node[1], c = f.node[2]; whole[k] = comp[a] == comp[b] && comp[a] == comp[c]; if (!whole[k]) continue;
    const auto was = [&](int i) { return F.nodes[i].x; }; const auto now = [&](int i) { return at(M[i], F.nodes[i].x); };
    const v3 x = now(a), e = now(b) - x, g = now(c) - x, u = e * f.a, w = e * f.b + g * f.c, turned_ = turn(M[a], f.N) + turn(M[b], f.N) + turn(M[c], f.N), n1 = norm(cross(u, w) + turned_ * 0.1f, turned_), E = norm(was(b) - was(a)), G = cross(f.N, E);
    P[k].c0 = u * E.x + w * G.x + n1 * f.N.x; P[k].c1 = u * E.y + w * G.y + n1 * f.N.y; P[k].c2 = u * E.z + w * G.z + n1 * f.N.z; P[k].t = x - turn(P[k], f.X);
  }
  for (int i = 0; i < nv; ++i) {
    FitVertex& q = v[i]; if (!stirred[q.sheet]) { still[i] = kUnchanged; continue; } if (way[i] == kTwin) { const int l = q.lead; q.comp = v[l].comp; out[i] = out[l]; normal[i] = still[l] ? nrm[i] : normal[l]; still[i] = still[l]; worn[i] = worn[l]; continue; }
    const Sheet& s = sheet[q.sheet]; const v3 N = nrm[way[i] == kFollows ? i : q.lead]; const int c = !q.bone && s.comp >= 0 ? s.comp : comp[q.node[0]]; q.comp = (int16_t)c; v3 X = place(i), x{0, 0, 0}, y{0, 0, 0}; float left = 0, dent = 0; bool calm = true;
    for (int k = 0; k < 4; ++k) if (q.w[k] > 0) calm &= rest[q.node[k]] && comp[q.node[k]] == c;
    for (int k = 0; k < 3; ++k) if (q.pw[k] > 0) { const v3 d = car.dent[q.point[k]]; X += d * q.pw[k]; dent += (absf(d.x) + absf(d.y) + absf(d.z)) * q.pw[k]; }
    squeeze[i] = {0, 0, 0}; still[i] = calm && dent < 1e-4f; worn[i] = minf(12 * dent, 1.0f); if (still[i]) { out[i] = X; normal[i] = nrm[i]; continue; }
    Wide B{zero4(), zero4(), zero4(), zero4()}; for (int k = 0; k < 4; ++k) if (q.w[k] > 0 && comp[q.node[k]] == c) { const Wide& m4 = W4[q.node[k]]; const f4 w = splat(q.w[k]); B.c0 = B.c0 + m4.c0 * w; B.c1 = B.c1 + m4.c1 * w; B.c2 = B.c2 + m4.c2 * w; B.t = B.t + m4.t * w; left += q.w[k]; }
    x = xyz(B.t + B.c0 * splat(X.x) + B.c1 * splat(X.y) + B.c2 * splat(X.z)); y = xyz(B.c0 * splat(N.x) + B.c1 * splat(N.y) + B.c2 * splat(N.z));
    const auto lies = [&](int k) { return k >= 0 && k < nf && whole[k] && comp[facet[k].node[0]] == c; }; const int f0 = q.facet[0], f1 = q.facet[1];
    if (lies(f0)) { x = at(P[f0], X); y = turn(P[f0], N); left = 1; if (q.fw > 0 && lies(f1)) { x = lerp(x, at(P[f1], X), q.fw); y = lerp(y, turn(P[f1], N), q.fw); } }
    else if (left <= 0) {                                     // all it hung on has gone: the nearest that the rest of the sheet still has
      int near_ = q.node[0]; float best = 1e9f; for (int k = 0; k < s.n; ++k) if (const float d = len2(F.nodes[s.node[k]].x - X); comp[s.node[k]] == c && d < best) { best = d; near_ = s.node[k]; } x = at(M[near_], X); y = turn(M[near_], N); left = 1;
    }
    out[i] = x * (1 / left); normal[i] = way[i] == kFollows ? norm(y, N) : y;
  }
  // How much shorter each sheet has become in its own plane, along its main directions.
  for (const int t : skinTri) {
    const int ia = idx[3 * t], ib = idx[3 * t + 1], ic = idx[3 * t + 2]; if (still[ia] == kUnchanged) continue; strain[t] = {0, 0, 0}; if (still[ia] && still[ib] && still[ic]) continue;
    const v3 e = out[ib] - out[ia], f = out[ic] - out[ia]; const Flat& r = flat[t];
    const v3 u = e * r.a, w = e * r.b + f * r.c; const float cuu = len2(u), cww = len2(w), cuw = dot(u, w), mid = 0.5f * (cuu + cww), half = 0.5f * (cuu - cww), dev = std::sqrt(half * half + cuw * cuw);
    const float s1 = clampf(1 - std::sqrt(maxf(mid - dev, 0.0f)) - kDead, 0.0f, 0.5f), s2 = clampf(1 - std::sqrt(mid + dev) - kDead, 0.0f, 0.5f); if (s1 <= 0) continue;
    // s1 goes with the direction of the smaller stretch: s1 p p + s2 (1 - p p), with p p = (1 - (C - mid) / dev) / 2.
    const float k = dev > 1e-6f ? 0.5f * (s1 - s2) / dev : 0.0f, m0 = 0.5f * (s1 + s2), a = m0 - k * half, b = m0 + k * half, g = -k * cuw;
    strain[t] = {a * sq(r.e[0]) + 2 * g * r.e[0] * r.f[0] + b * sq(r.f[0]), a * sq(r.e[1]) + 2 * g * r.e[1] * r.f[1] + b * sq(r.f[1]), a * r.e[0] * r.e[1] + g * (r.e[0] * r.f[1] + r.e[1] * r.f[0]) + b * r.f[0] * r.f[1]};
  }
  for (const int i : skin) if (!still[i] && v[i].lead == i) {      // mean over the area around each vertex, so slivers do not count
    v3 s{0, 0, 0}; float sum_ = 1e-12f; for (int k = adjStart[i]; k < adjStart[i + 1]; ++k) { const float area = flat[adj[k]].area; s += strain[adj[k]] * area; sum_ += area; }
    squeeze[i] = s * (1 / sum_);
  }
  const auto stands = [](float e) { e = clampf(e, 0.0f, 0.5f); return kFold / 4 * std::sqrt(2 * e - e * e); };
  for (const int i : skin) {
    const FitVertex& q = v[i]; if (still[i] || (q.panel >= kWindscreen && q.panel <= kGlassRR)) continue; const v3 s = squeeze[q.lead]; if (!(s.x + s.y > 1e-5f)) continue;
    const float mid = 0.5f * (s.x + s.y), half = 0.5f * (s.x - s.y), r = std::sqrt(half * half + s.z * s.z), one = 2 * minf(r, mid), both = maxf(mid - r, 0.0f), c = r > 1e-6f ? half / r : 1.0f, d = r > 1e-6f ? s.z / r : 0.0f;
    const float h = stands(one * sq(maxf(c, 0.0f)) + both) * q.fold[0] + stands(one * sq(maxf(d, 0.0f))) * q.fold[1] + stands(one * sq(maxf(-c, 0.0f)) + both) * q.fold[2] + stands(one * sq(maxf(-d, 0.0f))) * q.fold[3];
    out[i] += norm(normal[q.lead], {0, 0, 1}) * h; worn[i] = minf(worn[i] + 2.5f * (one + both), 1.0f);
  }
  for (const int i : skin) if (still[i] != kUnchanged) { v3 &lo = low[v[i].sheet], &hi = high[v[i].sheet]; lo = vmin(lo, out[i]); hi = vmax(hi, out[i]); }
  // Nothing passes through a tire: what would is moved out through the tread, in the direction it was from the axle when built, or
  // past the shoulder if it is within 3 cm of it. Both fade out where the sheet comes in from elsewhere, so that it never jumps. What was built inside a tire stays there.
  for (int k = 0; k < wheels; ++k) { const FitWheel& W = wheel[k]; const float R = W.R + 0.010f, b = W.half + 0.012f, reach = sq(R) + sq(b);
    for (const int i : skin) if (!still[i]) {
      const v3 d = out[i] - W.at; if (len2(d) > reach) continue; const float a = dot(d, W.axis), side = b - absf(a); if (side <= 0) continue; const v3 r = d - W.axis * a; const float l = len(r); if (l >= R) continue;
      v3 from = pos[i] - W.was; if (absf(from.y) < b && sq(from.x) + sq(from.z) < sq(R)) continue; from.y = 0; from = norm(from, {0, 0, 1}); from = norm(from - W.axis * dot(from, W.axis), {0, 0, 1}); const float s = dot(r, from), way_ = std::sqrt(sq(R) - sq(l) + sq(s)) - s, in = minf(side / 0.03f, 1.0f);
      const float past = clampf(1 - s / (0.4f * R), 0, 1), fade = mix(1.0f, minf(4 * (1 - l / R), 1.0f), past); out[i] += from * (way_ * in * fade) + W.axis * ((a < 0 ? -side : side) * (1 - sq(in)) * minf(4 * (1 - l / R), 1.0f));
    }
  }
  for (int t = 0; t < nt; ++t) {
    const int a = idx[3 * t], b = idx[3 * t + 1], c = idx[3 * t + 2]; if (still[a] == kUnchanged) { piece[t] = torn[t] ? kTorn : v[a].comp; if (torn[t]) sum = sum * 31 + (uint32_t)t + 1; continue; } const v3 e = out[b] - out[a], f = out[c] - out[a]; face[t] = cross(e, f); const Flat& r = flat[t]; const int p = v[a].panel;
    torn[t] = v[a].comp != v[b].comp || v[a].comp != v[c].comp || len2(e) > r.far[0] || len2(f) > r.far[1] || len2(f - e) > r.far[2] || (p >= kRearGlass && p <= kGlassRR && broken >> p & 1);
    piece[t] = torn[t] ? kTorn : still[a] && still[b] && still[c] ? kSame : v[a].comp; if (torn[t]) sum = sum * 31 + (uint32_t)t + 1;
  }
  for (const int i : skin) if (still[i] != kUnchanged) {
    v3 s{0, 0, 0}; bool calm = still[i]; const int16_t own = v[i].comp; for (int k = adjStart[i]; k < adjStart[i + 1]; ++k) { const int16_t p = piece[adj[k]]; calm &= p == kSame; if (p == own || p == kSame) s += face[adj[k]]; }
    if (calm) continue; const v3 now = norm(s, norm(normal[i], {0, 0, 1})), w = cross(plain[i], now); const float c = dot(plain[i], now);        // the smooth normal turns as the faces do
    normal[i] = c < -0.9f ? now : norm(nrm[i] + cross(w, nrm[i]) + cross(w, cross(w, nrm[i])) * (1 / (1 + c)), now); }
  const bool changed = sum != tornSum; tornSum = sum; return changed;
}

void fitMesh(const Model& m, const BodyMesh& b, int axes, Fit& o) {
  o.m = &m; o.axes = axes; const int nv = b.pos.n; o.pos.resize(nv); o.nrm.resize(nv); o.idx.resize(b.idx.n); o.adj.resize(b.adj.n); o.adjStart.resize(nv + 1);
  for (int i = 0; i < nv; ++i) { o.pos[i] = b.pos[i]; o.nrm[i] = b.nrm[i]; } for (int i = 0; i < b.idx.n; ++i) o.idx[i] = b.idx[i]; for (int i = 0; i < b.adj.n; ++i) o.adj[i] = b.adj[i]; for (int i = 0; i <= nv; ++i) o.adjStart[i] = b.adjStart[i];
  Array<int32_t> panel(b.pos.al); panel.resize(nv); for (const BodyPart& p : b.part) for (int i = p.v0; i < p.v0 + p.nv; ++i) panel[i] = p.panel;
  findSheets(o, panel.d, b.kin.d); bindVertices(o, panel.d, b.bone.d); prepare(o); for (const BodyPart& p : b.part) if (!std::strcmp(p.name, "legs")) { o.leg0 = p.v0; o.leg1 = p.v0 + p.nv; }
}

void fitMesh(const Model& m, const BodyMesh& body, const v3* pos, int nv, const int32_t* idx, int nt, const int32_t* panels, int axes, Fit& o) {
  BodyMesh b(o.pos.al); b.begin("mesh", kShell, kPaint);
  for (int i = 0; i < nv; ++i) { b.pos.push(fromAxes(axes, pos[i])); b.uv.push(0); b.uv.push(0); b.bone.push({-1, -1, 0}); b.kin.push({}); }
  const bool flip = turned(axes);
  for (int t = 0; t < nt; ++t) { b.idx.push(idx[3 * t]); b.idx.push(idx[3 * t + (flip ? 2 : 1)]); b.idx.push(idx[3 * t + (flip ? 1 : 2)]); }
  finishBody(b); Array<int32_t> near_(o.pos.al); near_.resize(nv);
  // The generated body sorts the vertices of a foreign mesh into panels: the nearest surface that faces the same way.
  for (int i = 0; i < nv; ++i) {
    if (panels && panels[i] >= 0) { near_[i] = panels[i]; continue; }
    float best = 1e30f; near_[i] = kShell;
    for (const BodyPart& p : body.part) if (p.material != kStructure && p.material != kEngineBlock) for (int k = p.v0; k < p.v0 + p.nv; k += 2) { const float d = len2(body.pos[k] - b.pos[i]) * (1.5f - 0.5f * dot(body.nrm[k], b.nrm[i])); if (d < best) { best = d; near_[i] = p.panel; } }
  }
  b.part[0].nv = nv; fitMesh(m, b, axes, o); findSheets(o, near_.d, nullptr); bindVertices(o, near_.d, nullptr); prepare(o);
}

}  // namespace sh
