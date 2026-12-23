// Scalar vector/matrix math and deterministic elementary functions.
//
// The C library's sin/cos/exp/... differ between platforms in the last bits,
// which would break cross-platform state hashes. Everything here is built only
// from IEEE-exact operations (+ - * / sqrt, comparisons, integer bit moves).
#pragma once
#if defined(_MSC_VER) && !defined(__clang__)
#include <intrin.h>
#endif
#include "simd.h"

namespace sh {

// ---- scalar helpers ------------------------------------------------------
SH_INLINE float minf(float a, float b) { return a < b ? a : b; }
SH_INLINE float maxf(float a, float b) { return a > b ? a : b; }
SH_INLINE double mind(double a, double b) { return a < b ? a : b; }
SH_INLINE double maxd(double a, double b) { return a > b ? a : b; }
SH_INLINE int mini(int a, int b) { return a < b ? a : b; }
SH_INLINE int lowBit(uint32_t m) {            // index of the lowest bit that is set; m is not 0
#if defined(_MSC_VER) && !defined(__clang__)
  unsigned long i; _BitScanForward(&i, m); return (int)i;
#else
  return __builtin_ctz(m);
#endif
}
SH_INLINE int maxi(int a, int b) { return a > b ? a : b; }
SH_INLINE int clampi(int a, int lo, int hi) { return a < lo ? lo : (a > hi ? hi : a); }
SH_INLINE float clampf(float x, float lo, float hi) { return minf(maxf(x, lo), hi); }
SH_INLINE float absf(float a) { return std::fabs(a); }
SH_INLINE float sqrtf_(float a) { return std::sqrt(a); }
SH_INLINE float signf(float a) { return a < 0 ? -1.0f : 1.0f; }
SH_INLINE float lerpf(float a, float b, float t) { return a + (b - a) * t; }
SH_INLINE float sq(float a) { return a * a; }
SH_INLINE bool finite_(float a) { return (a - a) == 0.0f; }
// Smooth 0..1 ramp with zero end slopes.
SH_INLINE float smooth01(float t) { t = clampf(t, 0, 1); return t * t * (3 - 2 * t); }

constexpr float kPi = 3.14159265358979323846f;
constexpr double kPiD = 3.14159265358979323846;
constexpr float kGravity = 9.80665f;

// ---- deterministic elementary functions (double inside, |err| < 1e-9) -----
double dsin(double x);
double dcos(double x);
double datan(double x);
double datan2(double y, double x);
double dexp(double x);
double dlog(double x);
double dpow(double x, double y);  // x >= 0
SH_INLINE float fsin(float x) { return (float)dsin(x); }
SH_INLINE float fcos(float x) { return (float)dcos(x); }
SH_INLINE float ftan(float x) { return (float)(dsin(x) / dcos(x)); }
SH_INLINE float fatan(float x) { return (float)datan(x); }
SH_INLINE float fatan2(float y, float x) { return (float)datan2(y, x); }
SH_INLINE float fexp(float x) { return (float)dexp(x); }
SH_INLINE float flog(float x) { return (float)dlog(x); }
SH_INLINE float fpow(float x, float y) { return (float)dpow(x, y); }
float fasin(float x);
float ftanh_(float x);

// ---- vec3 (float) ----------------------------------------------------------
struct v3 {
  float x = 0, y = 0, z = 0;
  float& operator[](int i) { return (&x)[i]; }
  float operator[](int i) const { return (&x)[i]; }
};
// Vectors in a register, for the few places where they cost a noticeable part of a step.
SH_INLINE f4 wide(v3 a) { return set4(a.x, a.y, a.z, 0); }
SH_INLINE v3 xyz(f4 a) { float o[4]; store4(o, a); return {o[0], o[1], o[2]}; }
SH_INLINE f4 cross(f4 a, f4 b) { const f4 c = a * shuffle4<1, 2, 0, 3>(b, b) - shuffle4<1, 2, 0, 3>(a, a) * b; return shuffle4<1, 2, 0, 3>(c, c); }
SH_INLINE v3 operator+(v3 a, v3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
SH_INLINE v3 operator-(v3 a, v3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
SH_INLINE v3 operator-(v3 a) { return {-a.x, -a.y, -a.z}; }
SH_INLINE v3 operator*(v3 a, float s) { return {a.x * s, a.y * s, a.z * s}; }
SH_INLINE v3 operator*(float s, v3 a) { return a * s; }
SH_INLINE v3 operator/(v3 a, float s) { return {a.x / s, a.y / s, a.z / s}; }
SH_INLINE v3& operator+=(v3& a, v3 b) { a = a + b; return a; }
SH_INLINE v3& operator-=(v3& a, v3 b) { a = a - b; return a; }
SH_INLINE v3& operator*=(v3& a, float s) { a = a * s; return a; }
SH_INLINE float dot(v3 a, v3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
SH_INLINE v3 cross(v3 a, v3 b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
SH_INLINE float len2(v3 a) { return dot(a, a); }
SH_INLINE float len(v3 a) { return std::sqrt(dot(a, a)); }
SH_INLINE v3 mul(v3 a, v3 b) { return {a.x * b.x, a.y * b.y, a.z * b.z}; }
SH_INLINE v3 vmin(v3 a, v3 b) { return {minf(a.x, b.x), minf(a.y, b.y), minf(a.z, b.z)}; }
SH_INLINE v3 vmax(v3 a, v3 b) { return {maxf(a.x, b.x), maxf(a.y, b.y), maxf(a.z, b.z)}; }
SH_INLINE v3 vabs(v3 a) { return {absf(a.x), absf(a.y), absf(a.z)}; }
SH_INLINE v3 norm(v3 a, v3 fallback = {0, 0, 1}) {
  float l2 = dot(a, a);
  if (!(l2 > 1e-24f)) return fallback;
  return a * (1.0f / std::sqrt(l2));
}
SH_INLINE v3 lerp(v3 a, v3 b, float t) { return a + (b - a) * t; }
// Any unit vector perpendicular to unit n.
SH_INLINE v3 perp(v3 n) {
  v3 a = absf(n.x) < 0.7f ? v3{1, 0, 0} : v3{0, 1, 0};
  return norm(cross(n, a));
}

// ---- vec3 (double), for world positions and ledgers -------------------------
struct d3 {
  double x = 0, y = 0, z = 0;
  double& operator[](int i) { return (&x)[i]; }
  double operator[](int i) const { return (&x)[i]; }
};
SH_INLINE d3 operator+(d3 a, d3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
SH_INLINE d3 operator-(d3 a, d3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
SH_INLINE d3 operator*(d3 a, double s) { return {a.x * s, a.y * s, a.z * s}; }
SH_INLINE d3& operator+=(d3& a, d3 b) { a = a + b; return a; }
SH_INLINE d3 operator+(d3 a, v3 b) { return {a.x + (double)b.x, a.y + (double)b.y, a.z + (double)b.z}; }
SH_INLINE d3& operator+=(d3& a, v3 b) { a = a + b; return a; }
SH_INLINE double dot(d3 a, d3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
SH_INLINE d3 cross(d3 a, d3 b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
SH_INLINE v3 tof(d3 a) { return {(float)a.x, (float)a.y, (float)a.z}; }
SH_INLINE d3 tod(v3 a) { return {(double)a.x, (double)a.y, (double)a.z}; }

// ---- 3x3 matrix, column storage (c0,c1,c2) -----------------------------------
struct m3 {
  v3 c0{1, 0, 0}, c1{0, 1, 0}, c2{0, 0, 1};
  float& at(int r, int c) { return (&c0)[c][r]; }
  float at(int r, int c) const { return (&c0)[c][r]; }
};
SH_INLINE v3 operator*(const m3& m, v3 v) { return m.c0 * v.x + m.c1 * v.y + m.c2 * v.z; }
SH_INLINE v3 tmul(const m3& m, v3 v) { return {dot(m.c0, v), dot(m.c1, v), dot(m.c2, v)}; }  // m^T v
SH_INLINE m3 operator*(const m3& a, const m3& b) { return {a * b.c0, a * b.c1, a * b.c2}; }
SH_INLINE m3 transpose(const m3& m) {
  return {{m.c0.x, m.c1.x, m.c2.x}, {m.c0.y, m.c1.y, m.c2.y}, {m.c0.z, m.c1.z, m.c2.z}};
}
SH_INLINE m3 operator+(const m3& a, const m3& b) { return {a.c0 + b.c0, a.c1 + b.c1, a.c2 + b.c2}; }
SH_INLINE m3 operator-(const m3& a, const m3& b) { return {a.c0 - b.c0, a.c1 - b.c1, a.c2 - b.c2}; }
SH_INLINE m3 operator*(const m3& a, float s) { return {a.c0 * s, a.c1 * s, a.c2 * s}; }
SH_INLINE m3 mzero() { return {{0, 0, 0}, {0, 0, 0}, {0, 0, 0}}; }
SH_INLINE m3 mdiag(float a, float b, float c) { return {{a, 0, 0}, {0, b, 0}, {0, 0, c}}; }
SH_INLINE m3 outer(v3 a, v3 b) { return {a * b.x, a * b.y, a * b.z}; }
SH_INLINE m3 skew(v3 w) { return {{0, w.z, -w.y}, {-w.z, 0, w.x}, {w.y, -w.x, 0}}; }  // skew(w)*v = w x v
m3 inverse(const m3& m);

// ---- unit quaternion (x,y,z,w) -------------------------------------------------
struct quat { float x = 0, y = 0, z = 0, w = 1; };
SH_INLINE quat operator*(quat a, quat b) {
  return {a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
          a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
          a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
          a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z};
}
SH_INLINE quat conj(quat q) { return {-q.x, -q.y, -q.z, q.w}; }
SH_INLINE quat qnorm(quat q) {
  float l2 = q.x * q.x + q.y * q.y + q.z * q.z + q.w * q.w;
  if (!(l2 > 1e-24f)) return {};
  float s = 1.0f / std::sqrt(l2);
  return {q.x * s, q.y * s, q.z * s, q.w * s};
}
SH_INLINE v3 rotate(quat q, v3 v) {
  v3 u{q.x, q.y, q.z};
  v3 t = cross(u, v) * 2.0f;
  return v + t * q.w + cross(u, t);
}
SH_INLINE v3 unrotate(quat q, v3 v) { return rotate(conj(q), v); }
SH_INLINE m3 tomat(quat q) {
  const float x = q.x + q.x, y = q.y + q.y, z = q.z + q.z, xx = q.x * x, yy = q.y * y, zz = q.z * z, xy = q.x * y, xz = q.x * z, yz = q.y * z, wx = q.w * x, wy = q.w * y, wz = q.w * z;
  return {{1 - (yy + zz), xy + wz, xz - wy}, {xy - wz, 1 - (xx + zz), yz + wx}, {xz + wy, yz - wx, 1 - (xx + yy)}};
}
quat fromAxisAngle(v3 axis, float angle);
quat frommat(const m3& m);
// Rotate q by the finite rotation vector w*dt using the Cayley map, which is
// exact to second order and exactly norm-preserving up to round-off.
SH_INLINE quat integrate(quat q, v3 wdt) {
  quat d = qnorm({wdt.x * 0.5f, wdt.y * 0.5f, wdt.z * 0.5f, 1.0f});
  return qnorm(d * q);
}
// Turns a free body with angular momentum L (world axes) and inverse inertia iI (body axes) by the time h. `spin` is the momentum
// of wheels that turn in it, in body axes. Implicit midpoint rule with the Cayley map (Austin, Krishnaprasad & Wang, J. Comput.
// Phys. 107, 1993): it keeps L and the energy of rotation exactly, however thin and fast the body. An explicit rule turns an error
// of a tenth of a milliradian in the direction of a tumbling axle into spin about that axle.
SH_INLINE void turnFree(quat& q, v3 L, v3 spin, const m3& iI, float h) {
  const v3 a = unrotate(q, L); v3 b = a, r; const float small = 1e-13f * len2(a);
  for (int i = 0; i < 12; ++i) {
    r = iI * ((a + b) * 0.5f - spin) * (0.5f * h); const v3 ra = cross(r, a), next = a - (ra - cross(r, ra)) * (2 / (1 + len2(r))), d = next - b; b = next;
    if (len2(d) <= small) break;
  }
  q = qnorm(q * qnorm({r.x, r.y, r.z, 1}));
}
// Rotation vector of q (axis * angle, angle in [0, pi]).
v3 rotvec(quat q);

// ---- small deterministic random generator (xorshift64*) ---------------------------
struct Rng {
  uint64_t s;
  explicit Rng(uint64_t seed) : s(seed * 0x9E3779B97F4A7C15ull + 0x1234567ull) { if (!s) s = 1; next(); next(); }
  uint32_t next() {
    s ^= s >> 12; s ^= s << 25; s ^= s >> 27;
    return (uint32_t)((s * 2685821657736338717ull) >> 32);
  }
  float unit() { return (float)(next() >> 8) * (1.0f / 16777216.0f); }
  float range(float a, float b) { return a + (b - a) * unit(); }
};

// ---- FNV-1a style hash of raw state words, used for determinism checks --------------
// Shortest rotation taking unit vector a to unit vector b.
SH_INLINE quat fromTo(v3 a, v3 b) { v3 c = cross(a, b); float w = 1 + dot(a, b); return w < 1e-6f ? quat{0, 0, 1, 0} : qnorm({c.x, c.y, c.z, w}); }
SH_INLINE quat nlerp(quat a, quat b, float t) { float s = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -t : t, u = 1 - t; return qnorm({a.x * u + b.x * s, a.y * u + b.y * s, a.z * u + b.z * s, a.w * u + b.w * s}); }

struct Hash {
  uint64_t h = 1469598103934665603ull;
  void u32(uint32_t v) { h = (h ^ v) * 1099511628211ull; }
  void f(float x) { uint32_t u; std::memcpy(&u, &x, 4); u32(u); }
  void d(double x) { uint64_t u; std::memcpy(&u, &x, 8); u32((uint32_t)u); u32((uint32_t)(u >> 32)); }
  void v(v3 a) { f(a.x); f(a.y); f(a.z); }
  void q(quat a) { f(a.x); f(a.y); f(a.z); f(a.w); }
};

}  // namespace sh
