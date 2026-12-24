// Tire model checks on a virtual flat-road test rig.
#include "test.h"
#include "car_rig.h"

struct WarmRig : TireRig {   // a warm 225/50R17 touring tire
  WarmRig() { tireFromSize("225/50R17", "touring", 230, d); tireInit(d, s, 20); for (float& t : s.Tsurf) t = d.Topt; s.Tcore = 60; }
};
static float fy(TireRig& r, float Fz, float deg, float V = 20, float gamma = 0, float kappa = 0) { r.steady(Fz, V, deg * kPi / 180, kappa, gamma); return -r.o.Fy; }

TEST(tire, stiffness_and_peak_are_in_the_published_range) {
  WarmRig r;
  float ca = fy(r, 4000, 0.5f) / (0.5f * kPi / 180);
  METRIC("tire/cornering_stiffness_per_load", ca / 4000, 12, 30, "1/rad");     // passenger radials, docs/VALIDATION.md
  float peak = 0, at = 0; for (float a = 2; a <= 14; a += 0.5f) { float f = fy(r, 4000, a) / 4000; if (f > peak) { peak = f; at = a; } }
  METRIC("tire/peak_lateral", peak, 0.85, 1.15, "Fy/Fz"); METRIC("tire/peak_slip_angle", at, 4, 10, "deg");
  float far = fy(r, 4000, 25) / 4000; METRIC("tire/sliding_over_peak", far / peak, 0.7, 0.95, "");
  // Progressive: the last 10% of grip arrives gradually and leaves gradually.
  float lo = 0, hi = 0; for (float a = 1; a <= 25; a += 0.5f) { float f = fy(r, 4000, a) / 4000; if (!lo && f > 0.9f * peak) lo = a; if (f > 0.9f * peak) hi = a; }
  METRIC("tire/width_of_the_90%_grip_band", hi - lo, 6, 30, "deg");
}

TEST(tire, load_sensitivity) {
  WarmRig r; auto peak = [&](float Fz) { float p = 0; for (float a = 3; a <= 12; a += 1) p = maxf(p, fy(r, Fz, a) / Fz); return p; };
  float a = peak(2000), b = peak(6000); METRIC("tire/peak_drop_2_to_6_kN", 1 - b / a, 0.03, 0.25, "fraction");
}

TEST(tire, combined_slip_comes_out_of_the_patch) {
  WarmRig r; float Fz = 4000;
  float y0 = fy(r, Fz, 4), worst = 0;
  float prev = y0; bool falls = true;
  for (float k : {-0.02f, -0.05f, -0.1f, -0.2f}) { float y = fy(r, Fz, 4, 20, 0, k), tot = std::sqrt(sq(r.o.Fx) + sq(r.o.Fy)) / Fz; worst = maxf(worst, tot); falls = falls && y < prev; prev = y; }
  CHECK(falls);                                        // more braking always costs cornering force
  METRIC("tire/combined_force_limit", worst, 0.8, 1.15, "F/Fz");
  METRIC("tire/lateral_left_at_20%_braking_slip", prev / y0, 0.1, 0.6, "");
  // Sliding force points against the sliding direction.
  r.steady(Fz, 20, 10 * kPi / 180, -0.4f); float vsx = r.Vx - r.omega * r.o.R_e, ang = std::atan2(r.o.Fy, r.o.Fx) - std::atan2(-r.Vy, -vsx);
  METRIC("tire/slide_direction_error", std::fabs(ang) * 57.3f, 0, 6, "deg");
}

TEST(tire, relaxation_and_camber) {
  WarmRig r; r.steady(4000, 20, 0, 0); float a = 1 * kPi / 180;
  float target = fy(r, 4000, 1); r.steady(4000, 20, 0, 0);
  r.Vx = 20 * fcos(a); r.Vy = 20 * fsin(a); r.omega = r.Vx / r.o.R_e; float x = 0; while (-r.o.Fy < 0.632f * target && x < 5) { r.step(); x += 20 * r.dt; }
  METRIC("tire/relaxation_length", x, 0.2, 0.9, "m");
  r.steady(4000, 20, 0, 0, 4 * kPi / 180); float thrust = std::fabs(r.o.Fy) / 4000 / (4 * kPi / 180);
  METRIC("tire/camber_thrust_coefficient", thrust, 0.5, 1.8, "1/rad");
}

// Steady rolling has one answer, however finely it is stepped. The strain of the tread entering the patch once depended on the step.
TEST(tire, steady_force_does_not_depend_on_the_step) {
  float worst = 0;
  for (float V : {3.0f, 15.0f, 30.0f}) for (float slip : {0.01f, 0.05f, 0.12f}) for (int way = 0; way < 2; ++way) {
    float lo = 1e9f, hi = 0;
    for (float hz : {100.0f, 400.0f, 3200.0f}) { TireRig r; r.dt = 1 / hz; r.steady(4000, V, way ? slip : 0, way ? 0 : slip); const float f = std::sqrt(sq(r.o.Fx) + sq(r.o.Fy)); lo = minf(lo, f); hi = maxf(hi, f); }
    worst = maxf(worst, hi / lo - 1);
  }
  METRIC("tire/steady_force_100_to_3200Hz", 100 * worst, 0, 0.5, "%");
}

TEST(tire, load_is_the_slope_of_the_stored_energy) {
  // At any lean, up to a wheel that has nearly fallen over: otherwise a wheel that hangs from a bent strut swings for ever.
  for (int probes = 0; probes < 2; ++probes) {                                   // a second plane 3 mm lower makes the tire probe the ground ray by ray
    WarmRig r; if (probes) { addPlane(r.w, 400, kAsphalt); r.w.meshes[1]->origin.z = -0.003; } const float hw = r.d.width / 2; double lift = 0, turn = 0;
    const auto at = [&](float z, float g, float& Fz, float& Mx) {
      r.z = z; r.camber = g; r.putDown(); r.soup.n = 0; r.w.gather({0, 0, 0}, {0, 0, z}, {0.5f, 0.5f, 0.5f}, r.soup); tireContact(r.d, r.s, r.input(), r.w, r.soup, {0, 0, 0}, r.o);
      double E = 0; Fz = Mx = 0; for (const RibContact& c : r.o.rib) if (c.on) { E += c.spring; Fz += c.n.z * c.load; Mx += (cross(c.p, c.n * c.load) + c.fwd * (c.load * c.side)).x; } return E;
    };
    for (float deg = 0; deg <= 75; deg += 5) {
      const float g = deg * kPi / 180, z = r.d.R0 * fcos(g) + 0.62f * hw * fsin(g) - 0.02f, dz = 5e-4f, dg = 1e-3f; float F, M, a, b;
      at(z, g, F, M); const double Fd = (at(z - dz, g, a, b) - at(z + dz, g, a, b)) / (2 * dz), Md = (at(z, g - dg, a, b) - at(z, g + dg, a, b)) / (2 * dg);
      lift = std::fmax(lift, std::fabs(F - Fd) / F); turn = std::fmax(turn, std::fabs(M - Md) / (F * r.d.R0));
    }
    METRIC(probes ? "probed ground: load" : "flat ground: load", 100 * lift, 0, probes ? 8 : 1, "%"); METRIC(probes ? "probed ground: moment / (load x radius)" : "flat ground: moment / (load x radius)", 100 * turn, 0, probes ? 6 : 1, "%");
  }
}

TEST(tire, dissipates_and_never_creates_energy) {
  // Whatever the slip, the tread must take power out of hub plus wheel.
  WarmRig r; bool ok = true;
  for (float a : {0.f, 3.f, 8.f, 20.f}) for (float k : {-0.5f, -0.1f, 0.f, 0.1f, 0.5f}) {
    r.steady(4000, 15, a * kPi / 180, k); double P = 0; for (int i = 0; i < 40; ++i) { r.step(); P += r.o.force.x * r.Vx + r.o.force.y * r.Vy + r.o.spinTorque * r.omega; }
    if (P > 40) { ok = false; INFO("power created", P / 40, "W"); }
  }
  CHECK(ok);
}
TEST(tire, all_slip_power_reaches_heat_and_wear) {
  // What the hub and the wheel lose to slip is what heats and wears the tread: sliding in the patch, and tread that snaps back as it leaves.
  WarmRig r; for (float a : {0.5f, 2.f, 6.f, 12.f}) for (float k : {-0.2f, 0.f, 0.02f}) {
    r.steady(4000, 25, a * kPi / 180, k); double in = 0, out = 0; for (int i = 0; i < 200; ++i) { r.step(); in -= r.o.force.x * r.Vx + r.o.force.y * r.Vy + r.o.spinTorque * r.omega; out += r.o.rubW; }
    char n[64]; std::snprintf(n, sizeof n, "%.1f deg, slip %.2f: %.0f W, share accounted for", a, k, in / 200); METRIC(n, out / in, 0.95, 1.05, "");
  }
}
