#include "fit.h"

namespace sh {

v3 toAxes(int axes, v3 v) {
  switch (axes) { case kYUp: return {v.x, v.z, -v.y}; case kYUpLeft: return {v.x, v.z, v.y}; case kUnreal: return {v.x, -v.y, v.z}; case kUnity: return {-v.y, v.z, v.x}; case kGodot: return {v.y, v.z, v.x}; default: return v; }
}
v3 fromAxes(int axes, v3 v) {
  switch (axes) { case kYUp: return {v.x, -v.z, v.y}; case kYUpLeft: return {v.x, v.z, v.y}; case kUnreal: return {v.x, -v.y, v.z}; case kUnity: return {v.z, -v.x, v.y}; case kGodot: return {v.z, v.x, v.y}; default: return v; }
}

namespace {

// Ridged value noise: 1 on a crease, falling to -1 between creases.
float lattice(int x, int y, int z) { uint32_t h = (uint32_t)x * 73856093u ^ (uint32_t)y * 19349663u ^ (uint32_t)z * 83492791u; h ^= h >> 13; h *= 0x5bd1e995u; h ^= h >> 15; return (float)(h & 0xffff) / 65535.0f; }
float creases(v3 p) {
  const float fx = std::floor(p.x), fy = std::floor(p.y), fz = std::floor(p.z); const int x = (int)fx, y = (int)fy, z = (int)fz; auto s = [](float t) { return t * t * (3 - 2 * t); }; const float u = s(p.x - fx), v = s(p.y - fy), w = s(p.z - fz); float r = 0;
  for (int i = 0; i < 8; ++i) r += lattice(x + (i & 1), y + (i >> 1 & 1), z + (i >> 2)) * (i & 1 ? u : 1 - u) * (i & 2 ? v : 1 - v) * (i & 4 ? w : 1 - w);
  return 1 - 4 * absf(2 * r - 1);
}
constexpr float kFold[2] = {0.34f, 0.13f};                  // wavelengths of the folds [m]

template <int N> void nearest(const Array<float>& d2, const Array<int16_t>& id, int16_t* out, float* w, float reach) {
  float bd[N + 1]; int16_t bi[N + 1]; for (int k = 0; k <= N; ++k) { bd[k] = reach * reach; bi[k] = -1; }
  for (int i = 0; i < id.n; ++i) for (int k = 0; k <= N; ++k) if (d2[i] < bd[k]) { for (int j = N; j > k; --j) { bd[j] = bd[j - 1]; bi[j] = bi[j - 1]; } bd[k] = d2[i]; bi[k] = id[i]; break; }
  float sum = 0; for (int k = 0; k < N; ++k) { out[k] = bi[k] < 0 ? (int16_t)0 : bi[k]; w[k] = bi[k] < 0 ? 0 : sq(maxf(1 - bd[k] / bd[N], 0.0f)) / (bd[k] + 0.004f); sum += w[k]; }
  if (sum > 0) for (int k = 0; k < N; ++k) w[k] /= sum; else if (bi[0] >= 0) w[0] = 1;
}

void bindVertices(Fit& o, const int32_t* panels, const Bone* bone) {
  const Structure& F = o.m->frame; const int nv = o.pos.n; Array<float> d(o.pos.al); Array<int16_t> id(o.pos.al); o.v.resize(nv);
  bool own[kPanelCount] = {}; for (const NodeDef& n : F.nodes) if ((n.kind == kNodePanel || n.kind == kNodeBumper) && n.panel < kPanelCount) own[n.panel] = true;
  for (int i = 0; i < nv; ++i) {
    FitVertex& q = o.v[i]; const v3 X = o.pos[i]; q = {}; const int panel = panels[i], home = panelCarrier(panel); q.panel = (int16_t)panel;
    for (int k = 0; k < 2; ++k) q.crease[k] = creases(X * (2 / kFold[k]) + v3{17.0f, 31.0f, 5.0f} * (float)(k + 1));
    if (bone && bone[i].a >= 0) { q.node[0] = bone[i].a; q.w[0] = 1 - bone[i].t; q.node[1] = bone[i].b; q.w[1] = bone[i].t; if (q.w[1] > q.w[0]) { std::swap(q.node[0], q.node[1]); std::swap(q.w[0], q.w[1]); } continue; }
    const bool mine = home >= 0 && home < kPanelCount && own[home];
    d.clear(); id.clear();
    for (int k = 0; k < F.nodes.n; ++k) { const NodeDef& n = F.nodes[k]; if (mine ? n.panel != home || (n.kind != kNodePanel && n.kind != kNodeBumper) : n.kind != kNodeBody) continue; d.push(len2(n.x - X)); id.push((int16_t)k); }
    if (!id.n) { id.push((int16_t)F.anchor); d.push(0.0f); }
    nearest<4>(d, id, q.node, q.w, 1e3f);
    d.clear(); id.clear();
    if (panel != kCabin) for (int k = 0; k < F.skin.n; ++k) { const SkinPoint& p = F.skin[k]; if (dot(p.n, o.nrm[i]) < 0.25f) continue; d.push(len2(p.x - X)); id.push((int16_t)k); }
    nearest<3>(d, id, q.point, q.pw, 0.55f);
  }
}

void prepare(Fit& o) {
  const int nv = o.pos.n, nt = o.idx.n / 3; o.out.resize(nv); o.normal.resize(nv); o.face.resize(nt); o.squeeze.resize(nv); o.torn.resize(nt); o.flat.resize(nt);
  for (auto& t : o.torn) t = 0;
  for (int t = 0; t < nt; ++t) {                             // rest shape in the triangle's own plane: b - a = (x1, 0), c - a = (x2, y2)
    const v3 a = o.pos[o.idx[3 * t]], e = o.pos[o.idx[3 * t + 1]] - a, f = o.pos[o.idx[3 * t + 2]] - a; const float x1 = maxf(len(e), 1e-6f), x2 = dot(f, e) / x1, y2 = maxf(len(cross(e, f)) / x1, 1e-6f);
    o.flat[t] = {1 / x1, -x2 / (x1 * y2), 1 / y2, {len2(e), len2(f), len2(f - e)}};
  }
}

struct Mat { v3 c0, c1, c2, t; };
SH_INLINE v3 at(const Mat& M, v3 X) { return M.t + M.c0 * X.x + M.c1 * X.y + M.c2 * X.z; }
SH_INLINE v3 turn(const Mat& M, v3 X) { return M.c0 * X.x + M.c1 * X.y + M.c2 * X.z; }
}  // namespace

bool Fit::pose(const NodePose* n, const Vehicle& car) {
  const Structure& F = m->frame; const int nv = pos.n, nt = idx.n / 3, nn = F.nodes.n; uint32_t sum = 0;
  const v3 down{0, 0, -m->legs.travel * car.s->legs}; auto place = [&](int i) { return i >= leg0 && i < leg1 ? pos[i] + down : pos[i]; };
  if (!n) { for (int i = 0; i < nv; ++i) { out[i] = place(i); normal[i] = nrm[i]; } for (int t = 0; t < nt; ++t) torn[t] = 0; const bool changed = tornSum != 0; tornSum = 0; return changed; }
  Mat M[BlockSys::kMaxN]; int16_t comp[BlockSys::kMaxN], stack[BlockSys::kMaxN];
  for (int i = 0; i < nn; ++i) { const m3 R = tomat(n[i].q); M[i] = {R.c0, R.c1, R.c2, n[i].t}; comp[i] = -1; }
  for (int i = 0; i < nn; ++i) if (comp[i] < 0) {            // pieces that no longer hold together
    int sp = 0; stack[sp++] = (int16_t)i; comp[i] = (int16_t)i;
    while (sp) { const int a = stack[--sp]; for (int k = F.adjStart[a]; k < F.adjStart[a + 1]; ++k) { const int b = F.adjBeam[k]; if (car.beam[b].broken) continue; const int j = F.beams[b].a == a ? F.beams[b].b : F.beams[b].a; if (comp[j] < 0) { comp[j] = (int16_t)i; stack[sp++] = (int16_t)j; } } }
  }
  for (int i = 0; i < nv; ++i) {
    FitVertex& q = v[i]; const int c = comp[q.node[0]]; q.comp = (int16_t)c; v3 X = place(i), x{0, 0, 0}, y{0, 0, 0}; float left = 0;
    for (int k = 0; k < 3; ++k) if (q.pw[k] > 0) X += car.dent[q.point[k]] * q.pw[k];
    for (int k = 0; k < 4; ++k) if (q.w[k] > 0 && comp[q.node[k]] == c) { x += at(M[q.node[k]], X) * q.w[k]; y += turn(M[q.node[k]], nrm[i]) * q.w[k]; left += q.w[k]; }
    out[i] = x * (1 / left); normal[i] = y;
  }
  // How much shorter each sheet has become in its own plane: the smaller principal stretch.
  for (int t = 0; t < nt; ++t) {
    const int ia = idx[3 * t], ib = idx[3 * t + 1], ic = idx[3 * t + 2]; const v3 e = out[ib] - out[ia], f = out[ic] - out[ia]; const Flat& r = flat[t];
    const v3 u = e * r.a, w = e * r.b + f * r.c; const float cuu = len2(u), cww = len2(w), cuw = dot(u, w), mid = 0.5f * (cuu + cww), dev = std::sqrt(sq(0.5f * (cuu - cww)) + cuw * cuw);
    const bool coarse = maxf(maxf(r.l[0], r.l[1]), r.l[2]) > sq(2 * kFold[0]);           // too large a triangle to show folds
    face[t].x = coarse ? 0.0f : clampf(1 - std::sqrt(maxf(mid - dev, 0.0f)) - 0.012f, 0.0f, 0.45f);
  }
  for (int i = 0; i < nv; ++i) {                             // mean over the area around each vertex, so slivers do not count
    float s = 0, all = 1e-12f; for (int k = adjStart[i]; k < adjStart[i + 1]; ++k) { const Flat& r = flat[adj[k]]; const float area = 1 / (r.a * r.c); s += face[adj[k]].x * area; all += area; }
    squeeze[i] = s / all;
  }
  for (int i = 0; i < nv; ++i) if (squeeze[i] > 0 && v[i].panel != kCabin) out[i] += norm(normal[i], {0, 0, 1}) * (std::sqrt(squeeze[i]) / kPi * (kFold[0] * v[i].crease[0] + kFold[1] * v[i].crease[1]) * 0.7f);
  const uint32_t broken = car.s->glass;
  for (int t = 0; t < nt; ++t) {
    const int a = idx[3 * t], b = idx[3 * t + 1], c = idx[3 * t + 2]; const v3 e = out[b] - out[a], f = out[c] - out[a]; face[t] = cross(e, f); const Flat& r = flat[t]; const int p = v[a].panel;
    auto far = [](float now, float rest) { return now > sq(1.8f * std::sqrt(rest) + 0.05f); };
    torn[t] = v[a].comp != v[b].comp || v[a].comp != v[c].comp || far(len2(e), r.l[0]) || far(len2(f), r.l[1]) || far(len2(f - e), r.l[2]) || (p >= kRearGlass && p <= kGlassRR && broken >> p & 1);
    if (torn[t]) sum = sum * 31 + (uint32_t)t + 1;
  }
  for (int i = 0; i < nv; ++i) { v3 s{0, 0, 0}; for (int k = adjStart[i]; k < adjStart[i + 1]; ++k) { const int t = adj[k]; if (!torn[t] && v[idx[3 * t]].comp == v[i].comp) s += face[t]; } normal[i] = norm(s, norm(normal[i], {0, 0, 1})); }
  const bool changed = sum != tornSum; tornSum = sum; return changed;
}

void fitMesh(const Model& m, const BodyMesh& b, int axes, Fit& o) {
  o.m = &m; o.axes = axes; const int nv = b.pos.n; o.pos.resize(nv); o.nrm.resize(nv); o.idx.resize(b.idx.n); o.adj.resize(b.adj.n); o.adjStart.resize(nv + 1);
  for (int i = 0; i < nv; ++i) { o.pos[i] = b.pos[i]; o.nrm[i] = b.nrm[i]; } for (int i = 0; i < b.idx.n; ++i) o.idx[i] = b.idx[i]; for (int i = 0; i < b.adj.n; ++i) o.adj[i] = b.adj[i]; for (int i = 0; i <= nv; ++i) o.adjStart[i] = b.adjStart[i];
  Array<int32_t> panel(b.pos.al); panel.resize(nv); for (const BodyPart& p : b.part) for (int i = p.v0; i < p.v0 + p.nv; ++i) panel[i] = p.panel;
  bindVertices(o, panel.d, b.bone.d); prepare(o); for (const BodyPart& p : b.part) if (!std::strcmp(p.name, "legs")) { o.leg0 = p.v0; o.leg1 = p.v0 + p.nv; }
}

void fitMesh(const Model& m, const BodyMesh& body, const v3* pos, int nv, const int32_t* idx, int nt, const int32_t* panels, int axes, Fit& o) {
  BodyMesh b(o.pos.al); b.begin("mesh", kShell, kPaint);
  for (int i = 0; i < nv; ++i) { b.pos.push(fromAxes(axes, pos[i])); b.uv.push(0); b.uv.push(0); b.bone.push({-1, -1, 0}); }
  const bool flip = turned(axes);
  for (int t = 0; t < nt; ++t) { b.idx.push(idx[3 * t]); b.idx.push(idx[3 * t + (flip ? 2 : 1)]); b.idx.push(idx[3 * t + (flip ? 1 : 2)]); }
  finishBody(b); Array<int32_t> near_(o.pos.al); near_.resize(nv);
  // The generated body sorts the vertices of a foreign mesh into panels: the nearest surface that faces the same way.
  for (int i = 0; i < nv; ++i) {
    if (panels && panels[i] >= 0) { near_[i] = panels[i]; continue; }
    float best = 1e30f; near_[i] = kShell;
    for (const BodyPart& p : body.part) if (p.material != kStructure && p.material != kEngineBlock) for (int k = p.v0; k < p.v0 + p.nv; k += 2) { const float d = len2(body.pos[k] - b.pos[i]) * (1.5f - 0.5f * dot(body.nrm[k], b.nrm[i])); if (d < best) { best = d; near_[i] = p.panel; } }
  }
  fitMesh(m, b, axes, o); for (int i = 0; i < nv; ++i) o.v[i].panel = (int16_t)near_[i];
  bindVertices(o, near_.d, nullptr);
}

}  // namespace sh
