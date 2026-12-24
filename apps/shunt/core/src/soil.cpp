#include "soil.h"

namespace sh {

// ---- the store ------------------------------------------------------------------

static uint64_t weigh(int32_t i, int32_t j, SoilCell c) {   // 0 for untouched ground, so that it does not count
  uint32_t a, b; std::memcpy(&a, &c.w, 4); std::memcpy(&b, &c.top, 4); if (!((a | b) << 1)) return 0;
  uint64_t x = ((uint64_t)(uint32_t)i << 32 | (uint32_t)j) * 0x9e3779b97f4a7c15ull ^ ((uint64_t)a << 32 | b);
  x = (x ^ (x >> 30)) * 0xbf58476d1ce4e5b9ull; x = (x ^ (x >> 27)) * 0x94d049bb133111ebull; return x ^ (x >> 31);
}

void Soil::resize(int tiles) {
  tile.release(); head.release(); tile.resize(maxi(tiles, 1)); int b = 16; while (b < tiles) b *= 2; head.resize(b); clear();
}
void Soil::clear() { used = 0; sum = 0; for (int32_t& h : head) h = -1; }
void Soil::relink() {
  for (int32_t& h : head) h = -1; sum = 0;
  for (int t = 0; t < used; ++t) { SoilTile& T = tile[t]; int32_t& h = head[bucket(T.x, T.y)]; T.next = h; h = t; for (int k = 0; k < 256; ++k) sum += weigh(T.x * 16 + (k & 15), T.y * 16 + (k >> 4), T.c[k]); }
}

SoilTile* Soil::fresh(int32_t x, int32_t y, uint64_t step) {
  int t = used;
  if (used < tile.n) ++used; else {
    t = -1; for (int k = 0; k < used; ++k) if (tile[k].last < step && (t < 0 || tile[k].last < tile[t].last)) t = k;
    if (t < 0) return nullptr;
    SoilTile& T = tile[t]; for (int32_t* p = &head[bucket(T.x, T.y)]; *p >= 0; p = &tile[*p].next) if (*p == t) { *p = T.next; break; }
    for (int k = 0; k < 256; ++k) sum -= weigh(T.x * 16 + (k & 15), T.y * 16 + (k >> 4), T.c[k]);
  }
  SoilTile& T = tile[t]; T = SoilTile{}; T.x = x; T.y = y; T.last = step; int32_t& h = head[bucket(x, y)]; T.next = h; h = t; return &T;
}

void Soil::apply(const SoilMark* m, int n, uint64_t step) {
  SoilTile* T = nullptr;
  for (; n > 0; --n, ++m) {
    const int32_t tx = m->i >> 4, ty = m->j >> 4;
    if (!T || T->x != tx || T->y != ty) { T = const_cast<SoilTile*>(find(tx, ty)); if (!T) T = fresh(tx, ty, step); if (!T) continue; T->last = step; }
    SoilCell& c = T->c[(m->j & 15) * kSide + (m->i & 15)]; sum -= weigh(m->i, m->j, c);
    c.w = minf(maxf(c.w, m->to) + m->by, kDeep); if (m->by < 0) { c.w = maxf(c.w, -kHeap); c.top = minf(c.top, c.w); }
    sum += weigh(m->i, m->j, c);
  }
}

void Soil::touch(double x0, double x1, double y0, double y1, uint64_t step) {
  for (int32_t y = (int32_t)std::floor(y0); y <= y1; ++y) for (int32_t x = (int32_t)std::floor(x0); x <= x1; ++x) if (const SoilTile* t = find(x, y)) const_cast<SoilTile*>(t)->last = step;
}

SoilCell SoilLook::mid(double px, double py) {
  const double gx = px * Soil::kSide - 0.5, gy = py * Soil::kSide - 0.5, fx = std::floor(gx), fy = std::floor(gy); const int32_t i = (int32_t)fx, j = (int32_t)fy; const float u = (float)(gx - fx), v = (float)(gy - fy);
  const SoilCell a = at(i, j), b = at(i + 1, j), c = at(i, j + 1), d = at(i + 1, j + 1);
  const auto mix = [&](float p, float q, float r, float t) { const float lo = p + (q - p) * u, hi = r + (t - r) * u; return lo + (hi - lo) * v; };
  return {mix(a.w, b.w, c.w, d.w), mix(a.top, b.top, c.top, d.top)};
}
double Soil::depth(double x, double y) const { return SoilLook{*this}.mid(x, y).w; }

// ---- tire against soil ------------------------------------------------------------

// Powers for rows of numbers, good to 1e-6: plain arithmetic that compilers turn into vectors, with the same result everywhere.
static SH_INLINE float lg2(float x) {                       // x > 0
  uint32_t u; std::memcpy(&u, &x, 4); const uint32_t e = (u - 0x3f3504f3u) & 0xff800000u; u -= e; float m; std::memcpy(&m, &u, 4);      // m between sqrt(1/2) and sqrt(2)
  const float t = (m - 1) / (m + 1), q = t * t; return (float)((int32_t)e >> 23) + t * (2.88539008f + q * (0.96179669f + q * (0.57707802f + q * 0.41219859f)));
}
static SH_INLINE float ex2(float x) {
  x = minf(maxf(x, -120.0f), 120.0f); const float i = std::floor(x + 0.5f), f = x - i; const int32_t u = ((int32_t)i + 127) << 23; float p; std::memcpy(&p, &u, 4);
  return p * (1 + f * (0.693147181f + f * (0.240226507f + f * (0.0555041087f + f * (0.00961812911f + f * (0.00133335581f + f * 0.000154035304f))))));
}

uint32_t soilBalance(SoilArc& a, float R, float dphi, float area, float k1, float k2, float rim, float& firm, float pen[SoilArc::kN]) {
  constexpr int N = SoilArc::kN; const float e = 2 / a.n; float C[N], most[N], y[N], w0[N], d[N], top[N];
  for (int i = 0; i < N; ++i) { w0[i] = a.w[i]; top[i] = a.w[i] - a.s[i]; C[i] = maxf(a.c[i] - top[i], 1e-9f); most[i] = ex2(lg2(C[i]) / e); }
  // With q the pressure of the tread per pen^2, a point at rest obeys q pen^2 = k s^n, where s = C - pen / up is its depth. Put as
  // y = s^(n/2) that is y + B y^(2/n) = B C with B = up sqrt(q/k): convex and rising in y, so Newton from above cannot miss.
  const auto press = [&](float q) {
    const float root = std::sqrt(q);
    for (int i = 0; i < N; ++i) {
      const float B = a.up[i] * root * std::sqrt(a.soft[i]), BC = B * C[i]; float v = maxf(minf(BC, most[i]), 1e-9f);
      for (int it = 0; it < 4; ++it) { const float p = ex2((e - 1) * lg2(v)); v = maxf(v - (v + B * p * v - BC) / (1 + B * e * p), 1e-9f); }
      y[i] = v;
      const float s = B > 0 ? C[i] - v / B : 0.0f, w = maxf(minf(top[i] + s, a.end[i]), w0[i]); a.w[i] = w; d[i] = maxf(a.c[i] - w, 0.0f) * a.up[i];
    }
    float sum = 0; for (int i = 0; i < N; ++i) sum += d[i] * d[i]; return sum;
  };
  // The load on the casing goes with the sum of pen^2 (see tireContact()), the pressure with the load. The pressure at which both agree
  // is found in logarithms, where the relation is nearly straight.
  const auto wants = [&](float sum) { const float delta = ex2(0.4f * lg2(sum * dphi * std::sqrt(R) * 0.662913f)), F = delta * (k1 + k2 * delta) + maxf(delta - rim, 0.0f) * 1.0e6f; return F / (sum * area); };
  float sum, L, was = 0, off = 0; if (!(firm > 0)) { sum = 0; for (int i = 0; i < N; ++i) sum += sq(maxf(a.c[i] - w0[i], 0.0f) * a.up[i]); if (!(sum > 1e-12f)) { for (int i = 0; i < N; ++i) pen[i] = 0; return 0; } firm = wants(sum); }
  L = lg2(firm);
  for (int it = 0; it < 6; ++it) {
    sum = press(ex2(L)); if (!(sum > 1e-12f)) { firm = 0; break; }
    const float now = lg2(wants(sum)) - L; if (absf(now) < 0.01f) break;
    float gain = 1.4f; if (it && absf(now - off) > 1e-6f) gain = clampf(-(L - was) / (now - off), 0.4f, 3.0f);
    was = L; off = now; L += now * gain; firm = ex2(L);
  }
  uint32_t gives = 0; for (int i = 0; i < N; ++i) { pen[i] = d[i]; if (a.w[i] > w0[i] + 1e-5f) gives |= 1u << i; }
  return gives;
}

}  // namespace sh
