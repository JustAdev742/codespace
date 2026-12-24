// A fixed 60-second scene for determinism checks: every sample vehicle drives with scripted inputs over asphalt, rough dirt, mud
// and sand, a ramp and a kerb, hits crates and ends against a wall; in the last part two cars meet head-on at 110 km/h each.
#pragma once
#include "embedded_vehicles.h"

struct HashScene {
  sh_world* w = nullptr; sh_vehicle_type* type[64]; int car[64], n = 0, body = 0; bool crash = false; double bp[3] = {60, 0, 0.5}; float bv[3] = {0, 0, 0};
  // The scene comes in kParts independent parts so slow (emulated) platforms can run them side by side.
  static constexpr int kCrash = 5, kParts = kCrash + 1;
  bool create(int part) {
    sh_world_desc d{}; w = sh_world_create(&d);
    const float g[] = {-2000, -2000, 0, 2000, -2000, 0, 2000, 2000, 0, -2000, 2000, 0}; const int32_t gi[] = {0, 1, 2, 0, 2, 3}; const double o[3] = {0, 0, 0};
    sh_world_add_mesh(w, o, g, 4, gi, 2, nullptr, SH_ASPHALT);
    // Rolling field from x = 150 to 278: dirt, then mud, then sand.
    static float h[65 * 129]; for (int j = 0; j < 129; ++j) for (int i = 0; i < 65; ++i) { int a = (i * 7 + j * 13) % 17, b = i < 4 || i > 60 ? 0 : 1; h[j * 65 + i] = b * (0.02f * (float)a - 0.05f); }
    const double ho[3] = {150, -128, 0}; static uint8_t s[64 * 128]; for (int k = 0; k < 64 * 128; ++k) s[k] = k % 64 < 32 ? SH_DIRT : k % 64 < 48 ? SH_MUD : SH_SAND;
    sh_world_add_heightfield(w, ho, 65, 129, 2.0f, h, s, SH_DIRT);
    // Ramp, then a wall 3 m high at x = 700.
    const float r[] = {330, -120, 0, 350, -120, 1.6f, 350, 120, 1.6f, 330, 120, 0, 700, -400, 0, 700, 400, 0, 700, 400, 3, 700, -400, 3}; const int32_t ri[] = {0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6};
    sh_world_add_mesh(w, o, r, 8, ri, 4, nullptr, SH_CONCRETE);
    int index = 0; crash = part == kCrash;
    for (const EmbeddedVehicle& v : kVehicles) {
      if (part == kCrash ? index++ > 1 : index++ % kCrash != part) continue;
      char err[1024] = ""; type[n] = sh_vehicle_type_create(w, v.json, std::strlen(v.json), err, sizeof err); if (!type[n]) { std::fprintf(stderr, "%s: %s", v.name, err); return false; }
      const double p[3] = {0, (n % 2 ? -1.0 : 1.0) * 9.0 * ((n + 1) / 2), 0}, facing[3] = {24, 0.6, 0}; const float q[4] = {0, 0, 0, 1}, back[4] = {0, 0, 1, 0}, v0[3] = {30.5f, 0, 0}, v1[3] = {-30.5f, 0, 0};
      const bool other = part == kCrash && n; car[n] = sh_vehicle_create(w, type[n], other ? facing : p, other ? back : q); if (part == kCrash) sh_vehicle_place(w, car[n], other ? facing : p, other ? back : q, other ? v1 : v0); ++n;
    }
    sh_body_desc b{}; b.shape = SH_BOX; b.half[0] = b.half[1] = b.half[2] = 0.5f; b.mass = 150; b.friction = 0.5f; b.surface = SH_CONCRETE; body = sh_world_add_body(w, &b);
    return true;
  }
  void second(int t) {
    for (int k = 0; k < 10; ++k) {
      int s = t * 10 + k;
      for (int i = 0; i < n; ++i) {
        // A small integer recipe: no host math library may touch the inputs.
        int a = (s + i * 37) % 200, b = (s * 3 + i * 11) % 170; sh_controls c{};
        c.steer = t < 45 ? (float)(a < 100 ? a - 50 : 150 - a) * 0.004f : 0; c.throttle = b < 150 ? 0.9f : 0; c.brake = b >= 160 && t < 45 ? 0.7f : 0; c.gear = 1; c.device = i % 3; c.ignition = 1; if (crash) c = sh_controls{}; sh_vehicle_set_controls(w, car[i], &c);
      }
      const float q[4] = {0, 0, 0, 1}, z[3] = {0, 0, 0}; sh_world_set_body(w, body, bp, q, bv, z); sh_world_step_fixed(w, 40);
      float J[3], H[3]; sh_world_take_body_impulse(w, body, J, H); bv[0] = (bv[0] + J[0] / 150) * 0.9f; bv[1] = (bv[1] + J[1] / 150) * 0.9f; bp[0] += (double)(bv[0] * 0.1f); bp[1] += (double)(bv[1] * 0.1f);
    }
  }
  void destroy() { for (int i = 0; i < n; ++i) { sh_vehicle_destroy(w, car[i]); sh_vehicle_type_destroy(w, type[i]); } sh_world_destroy(w); }
};
