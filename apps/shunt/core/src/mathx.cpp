#include "mathx.h"

namespace sh {

// Argument reduction to [-pi/4, pi/4] (Cody-Waite in double), then Taylor
// series; truncation error below 1e-12 on that interval.
static int reduce(double x, double& r) {
  double k = std::floor(x * (2.0 / kPiD) + 0.5);
  r = (x - k * 1.57079632679489655800) - k * 6.12323399573676603587e-17;
  double q = k - 4.0 * std::floor(k * 0.25);
  return (int)q;
}
static double ksin(double r) {
  double z = r * r;
  return r + r * z * (-1.0 / 6 + z * (1.0 / 120 + z * (-1.0 / 5040 + z * (1.0 / 362880 + z * (-1.0 / 39916800 + z * (1.0 / 6227020800.0))))));
}
static double kcos(double r) {
  double z = r * r;
  return 1.0 + z * (-0.5 + z * (1.0 / 24 + z * (-1.0 / 720 + z * (1.0 / 40320 + z * (-1.0 / 3628800 + z * (1.0 / 479001600.0 - z * (1.0 / 87178291200.0)))))));
}
double dsin(double x) {
  double r; int q = reduce(x, r);
  double s = (q & 1) ? kcos(r) : ksin(r);
  return (q & 2) ? -s : s;
}
double dcos(double x) {
  double r; int q = reduce(x, r);
  double s = (q & 1) ? ksin(r) : kcos(r);
  return (q == 1 || q == 2) ? -s : s;
}
double datan(double x) {
  double a = std::fabs(x);
  bool inv = a > 1.0;
  if (inv) a = 1.0 / a;
  double base = 0;
  if (a > 0.26794919243112270647) {  // tan(pi/12)
    a = (1.7320508075688772935 * a - 1.0) / (1.7320508075688772935 + a);
    base = kPiD / 6.0;
  }
  double z = a * a, s = 0;
  for (int k = 10; k >= 1; --k) s = z * (((k & 1) ? -1.0 : 1.0) / (2 * k + 1) + s);
  double r = base + a + a * s;
  if (inv) r = kPiD * 0.5 - r;
  return x < 0 ? -r : r;
}
double datan2(double y, double x) {
  if (x > 0) return datan(y / x);
  if (x < 0) return y >= 0 ? datan(y / x) + kPiD : datan(y / x) - kPiD;
  return y > 0 ? kPiD * 0.5 : (y < 0 ? -kPiD * 0.5 : 0.0);
}
double dexp(double x) {
  if (x > 700) x = 700;
  if (x < -700) return 0.0;
  double k = std::floor(x * 1.44269504088896340736 + 0.5);
  double r = (x - k * 6.93147180369123816490e-01) - k * 1.90821492927058770002e-10;
  const double r2 = r * r, r4 = r2 * r2;                     // Taylor series to the 11th power, in pairs; the rest is below 1e-14
  const double s = (1.0 + r + r2 * (1.0 / 2 + r * (1.0 / 6))) + r4 * (1.0 / 24 + r * (1.0 / 120) + r2 * (1.0 / 720 + r * (1.0 / 5040))) +
                   r4 * r4 * (1.0 / 40320 + r * (1.0 / 362880) + r2 * (1.0 / 3628800 + r * (1.0 / 39916800)));
  uint64_t u = (uint64_t)((int64_t)k + 1023) << 52;
  double p; std::memcpy(&p, &u, 8);
  return s * p;
}
double dlog(double x) {
  if (!(x > 0)) return -700.0;
  uint64_t u; std::memcpy(&u, &x, 8);
  int e = (int)((u >> 52) & 0x7ff) - 1023;
  u = (u & 0x000fffffffffffffull) | 0x3ff0000000000000ull;
  double m; std::memcpy(&m, &u, 8);
  if (m > 1.41421356237309504880) { m *= 0.5; e += 1; }
  const double s = (m - 1.0) / (m + 1.0), z = s * s, z2 = z * z, z4 = z2 * z2;      // atanh series, s below 0.172
  const double t = z * (1.0 / 3 + z * (1.0 / 5)) + z2 * z * (1.0 / 7 + z * (1.0 / 9)) + z4 * z * (1.0 / 11 + z * (1.0 / 13) + z2 * (1.0 / 15 + z * (1.0 / 17)));
  return 2.0 * (s + s * t) + e * 0.69314718055994530942;
}
double dpow(double x, double y) {
  if (x <= 0) return 0.0;
  return dexp(y * dlog(x));
}
float fasin(float x) {
  x = clampf(x, -1, 1);
  double d = x;
  return (float)datan2(d, std::sqrt(1.0 - d * d));
}
float ftanh_(float x) {
  if (x > 15) return 1; if (x < -15) return -1;
  double e = dexp(2.0 * (double)x);
  return (float)((e - 1.0) / (e + 1.0));
}

m3 inverse(const m3& m) {
  v3 r0 = cross(m.c1, m.c2), r1 = cross(m.c2, m.c0), r2 = cross(m.c0, m.c1);
  float id = 1.0f / dot(m.c0, r0);
  return transpose(m3{r0 * id, r1 * id, r2 * id});
}
quat fromAxisAngle(v3 axis, float angle) {
  v3 a = norm(axis);
  float s = fsin(angle * 0.5f);
  return qnorm({a.x * s, a.y * s, a.z * s, fcos(angle * 0.5f)});
}
quat frommat(const m3& m) {
  float m00 = m.c0.x, m11 = m.c1.y, m22 = m.c2.z, t = m00 + m11 + m22;
  quat q;
  if (t > 0) {
    float s = std::sqrt(t + 1.0f) * 2.0f;
    q = {(m.c1.z - m.c2.y) / s, (m.c2.x - m.c0.z) / s, (m.c0.y - m.c1.x) / s, 0.25f * s};
  } else if (m00 > m11 && m00 > m22) {
    float s = std::sqrt(1.0f + m00 - m11 - m22) * 2.0f;
    q = {0.25f * s, (m.c1.x + m.c0.y) / s, (m.c2.x + m.c0.z) / s, (m.c1.z - m.c2.y) / s};
  } else if (m11 > m22) {
    float s = std::sqrt(1.0f + m11 - m00 - m22) * 2.0f;
    q = {(m.c1.x + m.c0.y) / s, 0.25f * s, (m.c2.y + m.c1.z) / s, (m.c2.x - m.c0.z) / s};
  } else {
    float s = std::sqrt(1.0f + m22 - m00 - m11) * 2.0f;
    q = {(m.c2.x + m.c0.z) / s, (m.c2.y + m.c1.z) / s, 0.25f * s, (m.c0.y - m.c1.x) / s};
  }
  return qnorm(q);
}
v3 rotvec(quat q) {
  if (q.w < 0) q = {-q.x, -q.y, -q.z, -q.w};
  v3 u{q.x, q.y, q.z};
  float s = len(u);
  if (s < 1e-6f) return u * 2.0f;
  return u * (2.0f * fatan2(s, q.w) / s);
}

}  // namespace sh
