// Tools for building render meshes out of patches, boxes and tubes: used by body.cpp (cars) and body_heavy.cpp (all others).
#pragma once
#include "body.h"
#include <cstring>

namespace sh {

struct f2 { float x, y; };
inline float mix(float a, float b, float t) { return a + (b - a) * t; }
inline float bump(float x, float c, float w) { float d = (x - c) / w; d *= d; return d < 1 ? (1 - d) * (1 - d) : 0; }
// Smooth curve through points with increasing or decreasing x (Fritsch-Carlson style limited slopes).
struct Curve {
  float x[10], y[10]; int n = 0;
  void add(float X, float Y) { x[n] = X; y[n++] = Y; }
  float operator()(float q) const {
    float s = x[n - 1] > x[0] ? 1.0f : -1.0f; int i = 0; while (i < n - 2 && s * q > s * x[i + 1]) ++i;
    float h = x[i + 1] - x[i], t = clampf((q - x[i]) / h, 0, 1);
    auto sl = [&](int k) { return (y[k + 1] - y[k]) / (x[k + 1] - x[k]); };
    auto tan_ = [&](int k) { if (k == 0) return sl(0); if (k == n - 1) return sl(n - 2); float a = sl(k - 1), b = sl(k); return a * b <= 0 ? 0.0f : 2 * a * b / (a + b); };
    float m0 = tan_(i) * h, m1 = tan_(i + 1) * h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y[i] + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * y[i + 1] + (t3 - t2) * m1;
  }
};

struct Out {
  BodyMesh& m; int flangeMat = kTrim;
  Bone bone{-1, -1, 0}; Kin kin;
  void begin(const char* name, int panel, int mat) { m.begin(name, panel, mat); }
  int v(v3 p, float u = 0, float w = 0) { m.pos.push(p); m.bone.push(bone); m.kin.push(kin); m.uv.push(u); m.uv.push(w); return m.pos.n - 1; }
  void tri(int a, int b, int c) { v3 A = m.pos[a], B = m.pos[b], C = m.pos[c]; if (len2(cross(B - A, C - A)) > 1e-14f) { m.idx.push(a); m.idx.push(b); m.idx.push(c); } }
  void quad(int a, int b, int c, int d) { if (len2(m.pos[a] - m.pos[c]) <= len2(m.pos[b] - m.pos[d])) { tri(a, b, c); tri(a, c, d); } else { tri(a, b, d); tri(b, c, d); } }
  bool end() { BodyPart& p = m.part[m.part.n - 1]; p.nv = m.pos.n - p.v0; p.ni = m.idx.n - p.i0; if (!p.ni) { m.part.n--; m.pos.n = m.bone.n = m.kin.n = p.v0; m.uv.n = 2 * p.v0; return false; } return true; }
  // Adds back faces to the last part, with their own vertices so both sides shade correctly.
  void twoSided(int fromV = -1, int fromI = -1) {
    BodyPart& p = m.part[m.part.n - 1]; int v0 = fromV < 0 ? p.v0 : fromV, i0 = fromI < 0 ? p.i0 : fromI, nv = m.pos.n - v0, i1 = m.idx.n, off = nv;
    for (int i = 0; i < nv; ++i) { kin = kinOf(v0 + i, nv); v3 q = m.pos[v0 + i]; float u = m.uv[2 * (v0 + i)], w = m.uv[2 * (v0 + i) + 1]; v(q, u, w); } kin = {};
    for (int i = i0; i < i1; i += 3) { int a = m.idx[i] + off, b = m.idx[i + 1] + off, c = m.idx[i + 2] + off; m.idx.push(a); m.idx.push(c); m.idx.push(b); }
    end();
  }
  // Splits the triangles of the last part until no edge is longer than `most` [m], so that the sheet can crease. The surface stays what it is:
  // new vertices lie on the old triangles, and finish() gives them the normals that shading had there before.
  void refine(float most) {
    BodyPart& p = m.part[m.part.n - 1]; struct Edge { int32_t a, b, mid; }; Array<Edge> slot(m.pos.al); Array<int32_t> old(m.pos.al);
    for (int pass = 0; pass < 5; ++pass) {
      old.resize(p.ni); for (int i = 0; i < p.ni; ++i) old[i] = m.idx[p.i0 + i];
      int cap = 64; while (cap < 3 * p.ni) cap *= 2; slot.resize(cap); for (Edge& e : slot) e.a = -1; bool any = false;
      const auto half = [&](int a, int b) -> int {
        if (len2(m.pos[a] - m.pos[b]) <= sq(most)) return -1; if (a > b) std::swap(a, b);
        uint32_t h = ((uint32_t)a * 73856093u ^ (uint32_t)b * 19349663u) & (uint32_t)(cap - 1); while (slot[h].a >= 0 && !(slot[h].a == a && slot[h].b == b)) h = (h + 1) & (uint32_t)(cap - 1); if (slot[h].a >= 0) return slot[h].mid;
        any = true; kin.a = a; kin.b = b; slot[h] = {a, b, v((m.pos[a] + m.pos[b]) * 0.5f, 0.5f * (m.uv[2 * a] + m.uv[2 * b]), 0.5f * (m.uv[2 * a + 1] + m.uv[2 * b + 1]))}; kin = {}; return slot[h].mid;
      };
      m.idx.n = p.i0;
      for (int i = 0; i < old.n; i += 3) {
        int t[3] = {old[i], old[i + 1], old[i + 2]}, h[3]; for (int k = 0; k < 3; ++k) h[k] = half(t[k], t[(k + 1) % 3]); const int cuts = (h[0] >= 0) + (h[1] >= 0) + (h[2] >= 0);
        if (cuts == 0) { tri(t[0], t[1], t[2]); continue; } if (cuts == 3) { tri(t[0], h[0], h[2]); tri(h[0], t[1], h[1]); tri(h[2], h[1], t[2]); tri(h[0], h[1], h[2]); continue; }
        int k = 0; while (cuts == 1 ? h[k] < 0 : h[k] >= 0) ++k; const int a = t[k], b = t[(k + 1) % 3], c = t[(k + 2) % 3];      // one cut: a-b is cut; two: a-b is whole
        if (cuts == 1) { tri(a, h[k], c); tri(h[k], b, c); } else { const int q = h[(k + 1) % 3], r = h[(k + 2) % 3]; tri(r, q, c); quad(a, b, q, r); }
      }
      end(); if (!any) break;
    }
  }
  Kin kinOf(int i, int by) const { Kin k = m.kin[i]; if (k.lead >= 0) k.lead += by; if (k.a >= 0) { k.a += by; k.b += by; } return k; }      // of the copy, `by` vertices further on
  // Copy of the last part on the other side of the car.
  void mirror(const char* name, int panel) {
    BodyPart s = m.part[m.part.n - 1]; begin(name, panel, s.material); const int by = m.pos.n - s.v0;
    for (int i = 0; i < s.nv; ++i) { kin = kinOf(s.v0 + i, by); v3 p = m.pos[s.v0 + i]; float u = m.uv[2 * (s.v0 + i)], w = m.uv[2 * (s.v0 + i) + 1]; v({p.x, -p.y, p.z}, u, w); } kin = {};
    int off = m.pos.n - s.nv - s.v0; for (int i = 0; i < s.ni; i += 3) { int a = m.idx[s.i0 + i], b = m.idx[s.i0 + i + 1], c = m.idx[s.i0 + i + 2]; m.idx.push(a + off); m.idx.push(c + off); m.idx.push(b + off); }
    end();
  }
  template <class F> void grid(int nu, int nv, F&& f) {      // f(i, j) -> position; counter-clockwise when d/di x d/dj points out
    int b = m.pos.n; for (int j = 0; j <= nv; ++j) for (int i = 0; i <= nu; ++i) v(f(i, j), (float)i / nu, (float)j / nv);
    int w = nu + 1; for (int j = 0; j < nv; ++j) for (int i = 0; i < nu; ++i) quad(b + j * w + i, b + j * w + i + 1, b + (j + 1) * w + i + 1, b + (j + 1) * w + i);
  }
  void box(v3 c, v3 h, m3 R = m3{}) {
    for (int ax = 0; ax < 3; ++ax) for (int s = -1; s <= 1; s += 2) {
      int u = (ax + 1) % 3, w = (ax + 2) % 3; int q[4];
      for (int k = 0; k < 4; ++k) { v3 p; p[ax] = s * h[ax]; p[u] = ((k == 1 || k == 2) ? 1.f : -1.f) * h[u] * (float)s; p[w] = (k >= 2 ? 1.f : -1.f) * h[w]; q[k] = v(c + R * p, k == 1 || k == 2, k >= 2); }
      quad(q[0], q[1], q[2], q[3]);
    }
  }
  void tube(v3 a, v3 b, float r, int n = 8) {
    v3 d = norm(b - a), e = norm(cross(d, absf(d.z) < 0.9f ? v3{0, 0, 1} : v3{1, 0, 0})), f = cross(d, e);
    grid(n, 1, [&](int i, int j) { float t = 2 * kPi * i / n; return (j ? b : a) + e * (r * fcos(t)) + f * (r * fsin(t)); });
  }
  void disc(v3 c, v3 axis, float r0, float r1, int n) {        // looks towards `axis`
    v3 e = norm(cross(axis, absf(axis.z) < 0.9f ? v3{0, 0, 1} : v3{1, 0, 0})), f = cross(axis, e);
    grid(n, 1, [&](int i, int j) { float t = 2 * kPi * i / n, r = j ? r1 : r0; return c + e * (r * fcos(t)) + f * (r * fsin(t)); });
  }
  // Pull the outline of the last part in by `gap` and fold a hem of `depth` behind it, so shut lines read as dark gaps.
  void hem(float gap, float depth) {
    BodyPart p = m.part[m.part.n - 1]; Array<int32_t> next(m.pos.al), prev(m.pos.al); next.resize(p.nv); prev.resize(p.nv); for (int i = 0; i < p.nv; ++i) next[i] = prev[i] = -1;
    // Boundary edges appear once. Edge lookup by a small open hash.
    int cap = 1; while (cap < p.ni * 3) cap *= 2; Array<int64_t> key(m.pos.al); key.resize(cap); for (auto& k : key) k = -1;
    auto slot = [&](int64_t k) { uint32_t h = (uint32_t)((uint64_t)k * 0x9E3779B97F4A7C15ull >> 40) & (cap - 1); while (key[h] != -1 && key[h] != k) h = (h + 1) & (cap - 1); return h; };
    for (int i = 0; i < p.ni; i += 3) for (int k = 0; k < 3; ++k) { int64_t a = m.idx[p.i0 + i + k], b = m.idx[p.i0 + i + (k + 1) % 3]; int64_t kk = a * 1048576 + b; key[slot(kk)] = kk; }
    Array<v3> nn(m.pos.al); nn.resize(p.nv); for (auto& q : nn) q = {0, 0, 0};
    for (int i = 0; i < p.ni; i += 3) { int a = m.idx[p.i0 + i], b = m.idx[p.i0 + i + 1], c = m.idx[p.i0 + i + 2]; v3 f = cross(m.pos[b] - m.pos[a], m.pos[c] - m.pos[a]); nn[a - p.v0] += f; nn[b - p.v0] += f; nn[c - p.v0] += f; }
    for (int i = 0; i < p.ni; i += 3) for (int k = 0; k < 3; ++k) { int64_t a = m.idx[p.i0 + i + k], b = m.idx[p.i0 + i + (k + 1) % 3]; if (key[slot(b * 1048576 + a)] == -1) { next[(int)a - p.v0] = (int)b - p.v0; prev[(int)b - p.v0] = (int)a - p.v0; } }
    Array<v3> moved(m.pos.al); moved.resize(p.nv);
    for (int i = 0; i < p.nv; ++i) { v3 q = m.pos[p.v0 + i]; moved[i] = q; if (next[i] < 0 && prev[i] < 0) continue; v3 a = prev[i] >= 0 ? m.pos[p.v0 + prev[i]] : q, b = next[i] >= 0 ? m.pos[p.v0 + next[i]] : q; v3 t = b - a; if (len2(t) < 1e-12f) continue; moved[i] = q + norm(cross(norm(nn[i]), norm(t))) * gap; }
    for (int i = 0; i < p.nv; ++i) m.pos[p.v0 + i] = moved[i];
    begin(p.name, p.panel, flangeMat);
    for (int i = 0; i < p.nv; ++i) if (next[i] >= 0) { v3 a = moved[i], b = moved[next[i]], na = norm(nn[i]) * depth, nb = norm(nn[next[i]]) * depth; kin.lead = p.v0 + i; const int q0 = v(a), q3 = v(a - na); kin.lead = p.v0 + next[i]; const int q1 = v(b), q2 = v(b - nb); kin.lead = -1; quad(q1, q0, q3, q2); }
    end();
  }
};

void someoneAtTheWheel(const Spec&, const Model&, Out& o, v3 hip, v3 hands, v3 feet, float apart);
void heavyBody(const Spec&, const Model&, Out& o);          // truck, bus, trailer, buggy, motorcycle
void memberTubes(const Model&, Out& o, const char* name, float least);   // the round members of a tube frame, each bound to its two nodes

}  // namespace sh
