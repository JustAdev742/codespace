// What the host puts into the world: moving bodies of every shape, rays, wind.
#include <shunt/shunt.h>
#include "crash_rig.h"
#include "test.h"

struct Scene {
  sh_world* w; sh_vehicle_type* type = nullptr; int car = -1;
  explicit Scene(const char* name = "sedan") {
    w = sh_world_create(nullptr); const float v[] = {-500, -500, 0, 500, -500, 0, 500, 500, 0, -500, 500, 0}; const int32_t t[] = {0, 1, 2, 0, 2, 3}; sh_world_add_mesh(w, nullptr, v, 4, t, 2, nullptr, SH_ASPHALT);
    std::ifstream f(std::string(SHUNT_ROOT) + "/vehicles/" + name + ".json"); std::stringstream ss; ss << f.rdbuf(); const std::string js = ss.str(); char err[512]; type = sh_vehicle_type_create(w, js.data(), js.size(), err, sizeof err);
    const double p[3] = {0, 0, 0}; car = sh_vehicle_create(w, type, p, nullptr);
  }
  ~Scene() { sh_vehicle_destroy(w, car); sh_vehicle_type_destroy(w, type); sh_world_destroy(w); }
  int body(int shape, float a, float b, float c, float mass, float friction, double x, double y, double z, const float* rot = nullptr) {
    sh_body_desc d{}; d.shape = shape; d.half[0] = a; d.half[1] = b; d.half[2] = c; d.mass = mass; d.friction = friction; d.surface = SH_CONCRETE; const int id = sh_world_add_body(w, &d); const double p[3] = {x, y, z}; const float still[3] = {0, 0, 0}; sh_world_set_body(w, id, p, rot, still, still); return id;
  }
  sh_vehicle_state state() const { sh_vehicle_state s; sh_vehicle_get_state(w, car, &s); return s; }
};

// A car on its roof slides on a slab of the host: it slows down as fast as the friction that the host gave the slab says.
TEST(world, a_body_has_the_friction_the_host_gives_it) {
  for (const float mu : {0.2f, 0.6f, 0.0f}) {
    Scene s; s.body(SH_BOX, 60, 6, 0.25f, 0, mu, 40, 0, 0.25); const double p[3] = {0, 0, 2.0}; const float upside[4] = {1, 0, 0, 0}, still[3] = {0, 0, 0}; sh_vehicle_place(s.w, s.car, p, upside, still); sh_world_step_fixed(s.w, 1600);
    // It holds up its weight and no more: nothing pulls it down.
    sh_vehicle_info info; sh_vehicle_type_info(s.type, &info); sh_vehicle_state a = s.state(); METRIC("what it stands on pushes with / its weight", a.contact_force / (info.mass * 9.80665), 0.98, 1.02, "");
    // Pushed to 8 m/s, then left alone.
    const float want = mu > 0 ? mu : 0.45f; for (int i = 0; i < 2000 && a.velocity[0] < 8; ++i) { const float f[3] = {info.mass * 9.80665f * (want + 0.3f), 0, 0}; const double at[3] = {a.pose.position[0] - info.wheelbase * 0.45, 0, a.pose.position[2] - 0.75}; sh_vehicle_add_force(s.w, s.car, f, at); sh_world_step_fixed(s.w, 1); a = s.state(); }
    CHECK(a.velocity[0] >= 8);
    sh_world_step_fixed(s.w, 40); a = s.state(); sh_world_step_fixed(s.w, 200); const sh_vehicle_state b = s.state(); char name[64]; std::snprintf(name, sizeof name, "deceleration / g, friction %.1f", mu);
    METRIC(name, (a.velocity[0] - b.velocity[0]) / 0.5 / 9.80665, 0.85 * want, 1.2 * want, "");
  }
}

// A crate, a ball and a drum as heavy as the car, hit in the middle: they leave with half its speed or a little more, and the momentum is all
// there. It happens in the air: on the ground the road takes up to 5 % of it, through the car's nose.
TEST(world, balls_and_drums_are_struck_like_crates) {
  for (int shape = SH_BOX; shape <= SH_CYLINDER; ++shape) {
    Scene s; sh_vehicle_info info; sh_vehicle_type_info(s.type, &info); const float m = info.mass, r = 0.8f; const double up = 30, p[3] = {0, 0, up}; const float v[3] = {10, 0, 0}; sh_vehicle_place(s.w, s.car, p, nullptr, v); sh_controls c{}; c.ignition = 0; c.clutch = 1; sh_vehicle_set_controls(s.w, s.car, &c); sh_assists as{}; sh_vehicle_set_assists(s.w, s.car, &as);
    const int b = s.body(shape, r, r, r, m, 0, 3.5, 0, up + r); double x[3] = {3.5, 0, up + r}; float u[3] = {0, 0, 0}, w[3] = {0, 0, 0}, q[4] = {0, 0, 0, 1};
    const float before = s.state().velocity[0]; for (int i = 0; i < 160; ++i) { sh_world_step_fixed(s.w, 1); float J[3], A[3]; sh_world_take_body_impulse(s.w, b, J, A); u[0] += J[0] / m; x[0] += u[0] / 400.0; u[2] -= 9.81f / 400; x[2] += u[2] / 400.0; sh_world_set_body(s.w, b, x, q, u, w); }
    const char* names[] = {"box", "ball", "drum"}; char name[64]; std::snprintf(name, sizeof name, "%s: its speed / the car's before", names[shape]); METRIC(name, u[0] / before, 0.45, 0.75, ""); std::snprintf(name, sizeof name, "%s: momentum after / before", names[shape]); METRIC(name, (m * u[0] + m * s.state().velocity[0]) / (m * before), 0.98, 1.02, "");
  }
}

// Host bodies thinner than a hand stop a car as well: a steel plate of 3 cm across the road at 200 km/h, and a pole of 12 cm at 50 km/h,
// which cuts deep into the nose but does not come out at the back (crash.pole_* compares poles with real tests).
TEST(world, thin_plates_and_poles_stop_a_car) {
  for (int pole = 0; pole < 2; ++pole) {
    Scene s; const float front = pole ? 4.0f : 6.0f, V = pole ? 50 / 3.6f : 200 / 3.6f; const double p[3] = {0, 0, 0}; const float v[3] = {V, 0, 0}; sh_world_step_fixed(s.w, 40); if (pole) s.body(SH_CYLINDER, 0.06f, 0.06f, 1.5f, 0, 0, front, 0.1, 1.5); else s.body(SH_BOX, 0.015f, 3, 1.5f, 0, 0, front, 0, 1.5);
    sh_vehicle_place(s.w, s.car, p, nullptr, v); const float nose = 0.86f; float most = 0; for (int i = 0; i < 400; ++i) { sh_world_step_fixed(s.w, 1); most = std::max(most, (float)s.state().pose.position[0]); }
    METRIC(pole ? "pole: how far the nose gave way" : "plate: how far the nose gave way", most - (front - (pole ? 0.06f : 0.015f) - nose), pole ? 0.4 : 0.8, pole ? 1.4 : 3.2, "m"); CHECK(s.state().velocity[0] < 0.15f * V);
  }
}

// The car stands on a slab until the host takes it away.
TEST(world, bodies_come_and_go) {
  Scene s; const int slab = s.body(SH_BOX, 5, 3, 0.5f, 0, 0, -1.4, 0, 0.5); const double p[3] = {0, 0, 1}; sh_vehicle_place(s.w, s.car, p, nullptr, nullptr); sh_world_step_fixed(s.w, 1200); sh_vehicle_state a = s.state(); METRIC("stands at", a.pose.position[2], 0.97, 1.01, "m"); CHECK(a.wheel[0].surface == SH_CONCRETE);
  float t, n[3]; int surface; const double from[3] = {4, 0, 0.6}; const float dir[3] = {-20, 0, 0}, down[3] = {0, 0, -5}; const double above[3] = {200, 100, 3};
  CHECK(sh_world_raycast(s.w, from, dir, &t, n, &surface)); METRIC("ray to the slab", t * 20, 0.399, 0.401, "m"); CHECK(n[0] > 0.999f && surface == SH_CONCRETE); CHECK(sh_world_raycast(s.w, above, down, &t, n, &surface)); METRIC("ray to the ground", t * 5, 2.999, 3.001, "m"); CHECK(n[2] > 0.999f && surface == SH_ASPHALT);
  const float up[3] = {0, 0, 5}; CHECK(!sh_world_raycast(s.w, above, up, &t, n, &surface));
  sh_world_remove_body(s.w, slab); CHECK(sh_world_raycast(s.w, from, down, &t, n, &surface) && surface == SH_ASPHALT); sh_world_step_fixed(s.w, 1200); a = s.state(); METRIC("stands at without it", a.pose.position[2], -0.05, 0.02, "m"); CHECK(a.wheel[0].surface == SH_ASPHALT);
}

// A gale from the left at 90 km/h: the tires hold the car against 1/2 rho Cs A v^2, and a head wind slows it as its own speed does.
TEST(world, wind_pushes_the_car) {
  Scene s; sh_vehicle_state a, b; const float v[3] = {25, 0, 0}; const double p[3] = {-300, 0, 0}; double slow[2];
  for (int k = 0; k < 2; ++k) { sh_world_set_air(s.w, k ? -15.0f : 0.0f, 0, 0, 1.2f, 20); sh_vehicle_place(s.w, s.car, p, nullptr, v); sh_controls c{}; c.gear = 0; sh_vehicle_set_controls(s.w, s.car, &c); sh_world_step_fixed(s.w, 400); a = s.state(); sh_world_step_fixed(s.w, 400); b = s.state(); slow[k] = a.velocity[0] - b.velocity[0]; }
  // Drag goes with (v + wind)^2: 40^2 / 25^2 = 2.56 times as much at 25 m/s; the car is a little slower by then.
  sh_vehicle_info info; sh_vehicle_type_info(s.type, &info); const double more = (slow[1] - slow[0]) * info.mass, cda = more / (0.5 * 1.2 * (39.0 * 39.0 - 24.6 * 24.6)); METRIC("drag area from the difference", cda, 0.45, 0.85, "m^2");
  sh_world_set_air(s.w, 0, -25, 0, 1.2f, 20); sh_vehicle_place(s.w, s.car, p, nullptr, nullptr); sh_controls c{}; c.handbrake = c.brake = 1; sh_vehicle_set_controls(s.w, s.car, &c); sh_world_step_fixed(s.w, 1200); a = s.state(); double side = 0; for (int i = 0; i < a.wheels; ++i) side += a.wheel[i].force_lat;
  // Its side is 4.9 m long and about 1.25 m high, and blunt bodies near the ground have drag coefficients around 1.
  METRIC("side force coefficient x area", std::fabs(side) / (0.5 * 1.2 * 625), 4, 6.5, "m^2"); sh_world_step_fixed(s.w, 4000); b = s.state(); METRIC("drift in 10 s", std::fabs(b.pose.position[1] - a.pose.position[1]) * 1000, 0, 1, "mm");
}

// Roof strength after FMVSS 216a: a plate of 1829 x 762 mm, leaning 25 degrees inwards and 5 degrees forwards, is pushed down on one side
// of the roof, over the windscreen pillar, while the car stands on its sills. Within 127 mm it has to be met by three times the car's
// weight. In the same test of IIHS, four times is "good", and cars of the 2010s reached 4 to 6 times.
static void roof(const char* name) {
  CarRig r(name, 400, -1); const Structure& F = r.m.frame; const float wb = r.m.wheelbase; v3 front{}; for (const NodeDef& n : F.nodes) if (!std::strcmp(n.name, "roofFront") && n.x.y > 0) front = n.x;
  const auto add = [&](v3 half, quat q, v3 at, float mu) { Body b; b.alive = 1; b.shape = kBox; b.half = half; b.pos = tod(at); b.rot = q; b.mu = mu; r.w.bodies.push(b); return r.w.bodies.n - 1; };
  // Two beams under the sills hold the car, rough enough not to let it slip.
  float low = 1e9f; for (const SkinPoint& p : F.skin) if (p.x.x < -0.45f && p.x.x > 0.45f - wb) low = minf(low, p.x.z);
  for (int s = -1; s <= 1; s += 2) add({0.5f * wb - 0.45f, 0.5f, 0.2f}, {}, {-0.5f * wb, s * 0.52f, low - 0.202f}, 3.0f);
  const quat lean = fromAxisAngle({0, 1, 0}, 5 * kPi / 180) * fromAxisAngle({1, 0, 0}, -25 * kPi / 180); const v3 down = rotate(lean, {0, 0, -1}), along = rotate(lean, {1, 0, 0}), half{0.9145f, 0.381f, 0.05f};
  v3 top{0, 0, -9}; for (const SkinPoint& p : F.skin) if (p.x.y > 0 && p.x.z > front.z - 0.2f && p.x.x < front.x + 0.2f && p.x.x > front.x - 0.9f && dot(p.x, down) < dot(top, down)) top = p.x;       // the point that the plate meets first
  const v3 start = top - down * (half.z + 0.002f) + along * (front.x + 0.254f - 0.9145f - top.x); const int plate = add(half, lean, start, 0.3f);
  r.car.place({0, 0, 0}, {}, {0, 0, 0}); r.run(0.5f); const float weight = r.m.mass * kGravity, speed = 0.1f; float most = 0, travel = 0, at = 0; const double E0 = booked(r.car, r.w); double work = 0;
  // 0.1 m/s instead of the 13 mm/s allowed: still slow against everything that swings.
  float mean = 0;
  while (travel < 0.127f) {
    Body& b = r.w.bodies[plate]; b.pos = tod(start + down * travel); b.vel = down * speed; r.car.nPush = 0; r.step(); travel += speed * r.dt; float push = 0; for (int i = 0; i < r.car.nPush; ++i) if (r.car.push[i].body == plate) push -= dot(r.car.push[i].f, down) / r.dt; work += push * speed * r.dt;
    mean += (push - mean) * 0.05f; if (mean > most) { most = mean; at = travel; }
  }
  METRIC("strength / weight within 127 mm", most / weight, 3.0, 7.0, ""); INFO("reached after", at * 1000, "mm"); METRIC("work of the plate not found in the books", std::fabs(booked(r.car, r.w) - E0) / work, 0, 0.02, "");      // they know what the plate does
}
TEST(roof, sedan) { roof("sedan"); }
TEST(roof, hatch) { roof("hatch"); }
TEST(roof, coupe) { roof("coupe"); }
TEST(roof, pickup) { roof("pickup"); }
