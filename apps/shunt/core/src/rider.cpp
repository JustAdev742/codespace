// Somebody has to keep a motorcycle upright. This works out how: the steering that makes a leaning machine follow the lean asked for.
//
// Model: Sharp, "The stability and control of motorcycles", J. Mech. Eng. Sci. 13(5), 1971, reduced to four states with the steering
// given rather than free: sideways speed at the ground, yaw rate, lean and lean rate. Tires give c N per N of load and radian of
// slip, and their load times the lean as camber thrust. The spinning wheels couple yaw and lean. Gains: linear-quadratic regulator,
// discrete Riccati equation solved by iteration, at a range of speeds. Countersteering comes out of it by itself.
#include "driver.h"

namespace sh {
namespace {
struct M4 { double a[4][4]; };
M4 mul(const M4& x, const M4& y) { M4 r; for (int i = 0; i < 4; ++i) for (int j = 0; j < 4; ++j) { double s = 0; for (int k = 0; k < 4; ++k) s += x.a[i][k] * y.a[k][j]; r.a[i][j] = s; } return r; }
// Solves m x = b for `cols` right-hand sides (Gauss with row exchange), n unknowns.
void solveSmall(double m[4][4], double b[4][5], int n, int cols) {
  for (int c = 0; c < n; ++c) {
    int p = c; for (int r = c + 1; r < n; ++r) if (std::fabs(m[r][c]) > std::fabs(m[p][c])) p = r;
    for (int j = 0; j < n; ++j) std::swap(m[c][j], m[p][j]); for (int j = 0; j < cols; ++j) std::swap(b[c][j], b[p][j]);
    for (int r = 0; r < n; ++r) if (r != c) { const double f = m[r][c] / m[c][c]; for (int j = c; j < n; ++j) m[r][j] -= f * m[c][j]; for (int j = 0; j < cols; ++j) b[r][j] -= f * b[c][j]; }
  }
  for (int c = 0; c < n; ++c) for (int j = 0; j < cols; ++j) b[c][j] /= m[c][c];
}
}  // namespace

void trainRider(DriverDef& d, const RiderBike& q) {
  constexpr double speeds[kRiderSpeeds] = {2.5, 4, 6, 9, 14, 22, 32, 45, 62, 85}, g = kGravity, dt = 0.01, c = 15;
  const double L = q.a + q.b, Nf = q.m * g * q.b / L, Nr = q.m * g * q.a / L, Cf = c * Nf, Cr = c * Nr;
  for (int k = 0; k < kRiderSpeeds; ++k) {
    const double v = speeds[k], G = q.spin * v;
    // M x' = A x + B d, x = (sideways speed, yaw rate, lean, lean rate), d: steer angle on the ground
    double M[4][4] = {{q.m, 0, 0, q.m * q.h}, {0, q.Iz, 0, 0}, {0, 0, 1, 0}, {0, 0, 0, q.Ix}}, F[4], R[4], rhs[4][5];
    F[0] = -Cf / v; F[1] = -Cf * q.a / v; F[2] = Nf; F[3] = 0; R[0] = -Cr / v; R[1] = Cr * q.b / v; R[2] = Nr; R[3] = 0;
    for (int j = 0; j < 4; ++j) { rhs[0][j] = F[j] + R[j]; rhs[1][j] = q.a * F[j] - q.b * R[j]; rhs[2][j] = 0; rhs[3][j] = -q.h * (F[j] + R[j]); }
    rhs[0][1] -= q.m * v; rhs[1][3] += G; rhs[2][3] = 1; rhs[3][1] -= G; rhs[3][2] += q.m * g * q.h; rhs[0][4] = Cf; rhs[1][4] = q.a * Cf; rhs[2][4] = 0; rhs[3][4] = -q.h * Cf;
    solveSmall(M, rhs, 4, 5);                                 // now x' = A x + B d
    RiderGain& out = d.ride[k]; out.v = (float)v;
    { // Steady cornering per unit of tan(lean): sideways speed, yaw rate, steer angle.
      const int row[3] = {0, 1, 3}; double m[4][4] = {}, b[4][5] = {}; for (int i = 0; i < 3; ++i) { m[i][0] = rhs[row[i]][0]; m[i][1] = rhs[row[i]][1]; m[i][2] = rhs[row[i]][4]; b[i][0] = -rhs[row[i]][2]; }
      solveSmall(m, b, 3, 1); for (int i = 0; i < 3; ++i) out.steady[i] = (float)b[i][0];
    }
    // Trapezoidal rule over the time a rider needs to react to anything.
    double lhs[4][4], b[4][5]; for (int i = 0; i < 4; ++i) { for (int j = 0; j < 4; ++j) { lhs[i][j] = (i == j) - 0.5 * dt * rhs[i][j]; b[i][j] = (i == j) + 0.5 * dt * rhs[i][j]; } b[i][4] = dt * rhs[i][4]; }
    solveSmall(lhs, b, 4, 5); M4 A; double B[4]; for (int i = 0; i < 4; ++i) { for (int j = 0; j < 4; ++j) A.a[i][j] = b[i][j]; B[i] = b[i][4]; }
    const double Q[4] = {0, 0.3, 18, 1}, cost = 90; M4 P{}; for (int i = 0; i < 4; ++i) P.a[i][i] = Q[i]; double K[4] = {};
    for (int it = 0; it < 400; ++it) {
      const M4 PA = mul(P, A); double PB[4], bpb = cost; for (int i = 0; i < 4; ++i) { PB[i] = 0; for (int j = 0; j < 4; ++j) PB[i] += P.a[i][j] * B[j]; bpb += B[i] * PB[i]; }
      for (int j = 0; j < 4; ++j) { K[j] = 0; for (int i = 0; i < 4; ++i) K[j] += B[i] * PA.a[i][j]; K[j] /= bpb; }
      M4 C = A; for (int i = 0; i < 4; ++i) for (int j = 0; j < 4; ++j) C.a[i][j] -= B[i] * K[j];
      M4 N; const M4 PC = mul(P, C); for (int i = 0; i < 4; ++i) for (int j = 0; j < 4; ++j) { double s = i == j ? Q[i] : 0; for (int e = 0; e < 4; ++e) s += A.a[e][i] * PC.a[e][j]; N.a[i][j] = s; }
      for (int i = 0; i < 4; ++i) for (int j = 0; j < 4; ++j) P.a[i][j] = 0.5 * (N.a[i][j] + N.a[j][i]);
    }
    for (int j = 0; j < 4; ++j) out.k[j] = (float)K[j];
  }
}

RiderGain riderAt(const DriverDef& d, float v) {
  int i = 0; while (i < kRiderSpeeds - 2 && v > d.ride[i + 1].v) ++i; const RiderGain &a = d.ride[i], &b = d.ride[i + 1]; const float t = clampf((v - a.v) / (b.v - a.v), 0, 1);
  RiderGain r; r.v = v; for (int j = 0; j < 4; ++j) r.k[j] = lerpf(a.k[j], b.k[j], t); for (int j = 0; j < 3; ++j) r.steady[j] = lerpf(a.steady[j], b.steady[j], t); return r;
}

void ride(const DriverDef& d, DriverState& s, const Controls& c, const Sensors& in, float dt, DriverOut& o) {
  const float v = in.speed, vv = maxf(absf(v), 1.0f), h = d.cgHeight;
  if (absf(in.roll) > 1.15f) s.down = 1;
  if (s.down) { s.steer = clampf(s.steer, -absf(s.steer) + 2 * dt, absf(s.steer) - 2 * dt); o.steer = s.steer; o.balance = 0; if (absf(in.roll) < 0.3f && vv < 2) s.down = 0; return; }
  const float hand = clampf(c.steer, -1, 1), shaped = c.device == kKeyboard ? hand : hand * (0.35f + 0.65f * absf(hand));
  // How far to lean: what turns in the smallest circle the steering can make, or what the tires can carry.
  const float tight = 0.62f * ftan(d.steerLock) / d.wheelbase, hold = (0.75f - 0.22f * clampf((vv - 35) / 35, 0, 1)) * d.muSteer * kGravity, grip = std::sqrt(maxf(hold * hold - sq(1.05f * in.ax), 0.02f * hold * hold)) / (vv * vv), want = fatan(shaped * minf(tight, grip) * vv * vv / kGravity) * clampf((vv - 1.5f) * 0.4f, 0, 1);
  const float quick = (c.device == kKeyboard ? 3.6f : 4.8f) / (1 + vv * 0.008f); s.leanRate += (quick * quick * (want - s.lean) - 2 * quick * s.leanRate) * dt; s.lean += s.leanRate * dt;
  const RiderGain K = riderAt(d, vv); const float t = ftan(s.lean), cr = maxf(fcos(in.roll), 0.3f), roll = in.rollRate;
  const float side = (in.vy - h * roll) / cr, yaw = in.yawRate / cr;                      // at the ground; about the vertical
  float angle = t * K.steady[2] - K.k[0] * (side - t * K.steady[0]) - K.k[1] * (yaw - t * K.steady[1]) - K.k[2] * (in.roll - s.lean) - K.k[3] * (roll - s.leanRate);
  const float course = (side + (1 - d.front) * d.wheelbase * yaw) / vv; angle = clampf(angle, course - 0.09f, course + 0.09f);      // more slip than this only makes the front tire slide
  angle = fatan(clampf(angle, -1.2f, 1.2f)) * cr / fcos(d.rake); if (v < 0) angle = 0;
  // Below walking pace the steering can no longer hold it up, and the rider's feet and body do, with a limited moment.
  const float slow = 1 - clampf((vv - 2.0f) * 0.4f, 0, 1); angle = lerpf(angle, shaped * d.steerLock * 0.9f, slow);
  s.steer += clampf(clampf(angle / d.steerLock, -1, 1) - s.steer, -14.0f * dt, 14.0f * dt); o.steer = s.steer;
  const float most = 0.55f * d.mass * kGravity * h * slow; o.balance = clampf(-d.mass * h * h * (30.0f * (in.roll - s.lean) + 9.0f * in.rollRate) - d.mass * kGravity * h * fsin(in.roll) * slow, -most, most);
}

}  // namespace sh
