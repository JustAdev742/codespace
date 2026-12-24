// Tracked vehicles. Each track is a belt of steel shoes around a sprocket, road wheels on trailing arms and an idler.
//
// The belt hardly stretches, so everything it runs around turns as one: all wheels of one side are one rotor of the driveline
// (Powertrain::rotor). Where a road wheel presses the belt to the ground, the shoes under it hold like the tread of a tire: they
// start to shear as they come under the wheel, slide once friction is used up, and spring back where they leave the pressure.
// That is the shear theory of skid steering (Wong and Chiang, "A general theory for skid steering of tracked vehicles on firm
// ground", Proc. IMechE D 215, 2001) with the pressure where hard ground has it, below the wheels. Turning resistance, the
// speed that the outer track gains and the power that a turn takes all follow; nothing is told that this is a tracked vehicle.
//
// The steering unit is hydrostatic: it turns the two sprockets against each other in proportion to the speed of the engine. In
// the driveline it is one more coupling, between both tracks and the engine, so what the inner track gives back drives the outer one.
#include "bodykit.h"
#include "reader.h"
#include "tracks.h"

namespace sh {

// Places of the axles, front to rear: sprocket or idler, road wheels, idler or sprocket. The origin is below the first.
void layTracks(Spec& s) {
  const TrackSpec& t = s.tracks; s.axles = t.wheels + 2; const float reach = 0.92f * t.wheelSize, gap = t.contact / (t.wheels - 1), mid = 0.5f * (t.wheels - 1);
  // Equal springs share the weight in a straight line from front to rear.
  const float off = (s.front - 0.5f) * t.contact; float sum = 0; for (int i = 0; i < t.wheels; ++i) sum += sq((mid - i) * gap);
  for (int i = 0; i < s.axles; ++i) {
    AxleSpec& a = s.axle[i]; const bool end = i == 0 || i == s.axles - 1; a = AxleSpec{}; a.track = t.gauge; a.x = i == 0 ? 0 : end ? -2 * reach - t.contact : -reach - (i - 1) * gap;
    a.susp = end ? kRigid : kTrailingArm; a.belt = 1; a.raise = !end ? 0.0f : i == 0 ? t.frontHub : t.rearHub; a.load = end ? 0.0f : 1.0f / t.wheels + off * (mid - (i - 1)) * gap / sum;
    a.frequency = t.frequency; a.damping = t.damping; a.bump = t.bump; a.droop = t.droop; a.antiRoll = 0; a.camber = a.toe = 0; a.steer = 0; a.steerRatio = 0; a.brakes = a.handbrake = i == 0;
  }
  s.wheelbase = 2 * reach + t.contact;
}

float beltThick(const TrackSpec& t) { return 0.075f * t.pitch / 0.152f; }

// Shoes per side: around the hull with every road wheel at rest, see beltPath().
float beltLength(const Spec& s) {
  const TrackSpec& t = s.tracks; const float reach = 0.92f * t.wheelSize, R = 0.5f * t.wheelSize + 0.5f * beltThick(t), a = t.frontHub - 0.5f * t.wheelSize, b = t.rearHub - 0.5f * t.wheelSize;
  return t.contact + std::sqrt(sq(2 * reach + t.contact) + sq(a - b)) + std::sqrt(sq(reach) + sq(a)) + std::sqrt(sq(reach) + sq(b)) + 2 * kPi * R;
}

// Weight of one track [kg]. A 12 t carrier runs on shoes of about 60 kg per metre, 0.38 m wide; those of heavier vehicles are thicker.
float beltMass(const Spec& s) { const TrackSpec& t = s.tracks; return (t.weight > 0 ? t.weight : 158 * t.width * fpow(s.mass / 12000, 0.65f)) * beltLength(s); }

// The belt below one road wheel, in the terms of the tire model.
TireDef trackTire(const Spec& s, int axle) {
  const TrackSpec& t = s.tracks; TireDef d; const float load = s.mass * kGravity / (2 * t.wheels);
  d.solid = 1; d.shoe = beltThick(t); d.R0 = 0.5f * t.wheelSize + beltThick(t); d.width = t.width; d.rimR = 0.5f * t.wheelSize - 0.045f; d.crown = t.width * 40;
  // A rubber tire of a few centimetres on the wheel, and the pads of the shoe: some 5 mm at rest.
  d.k1 = load / 0.0055f; d.k2 = 25 * d.k1; d.cz = 0.0018f * d.k1; d.carcassShare = 1; d.pNom = 1e5f;
  // One shoe to either side of the wheel carries: `patch` is made for that at rest.
  d.patch = t.pitch / std::sqrt(2 * d.R0 * 0.005f); d.pcRef = load / (2 * t.pitch * t.width);
  // Rubber pads of 30 mm (shear modulus 1.5 MPa) fill a third of the belt; the rubber around its pins gives nearly as much again.
  d.cp = 0.6f * 1.5e6f / 0.03f * t.width / 3; d.kcy = 3.5f * d.k1 * 0.2f; d.kcx = 2 * d.kcy; d.kcz = 0.02f * d.kcy; d.ccy = 0.004f * d.kcy; d.ccx = 0.005f * d.kcx;
  d.mu = t.pads ? 0.76f : 0.62f; d.slide = 0.78f; d.vSlide = 6; d.loadSens = 0.06f; d.Topt = 60; d.Trange = 400; d.camberFactor = 0;
  d.crr = 0.042f; d.tread = 0.035f; d.wearRate = 1e-12f; d.mudGrip = 1;
  // Half of the belt between two road wheels moves up and down with them. The hull carries the rest, by way of the sprocket and the idler.
  const float all = beltMass(s), run = 0.5f * all * t.contact / ((t.wheels - 1) * beltLength(s)); d.mass = axle == 0 || axle == s.axles - 1 ? 0.5f * (all - t.wheels * run) : run;
  // On soft ground the belt also carries between the wheels. Pulled tight with a tenth of the weight, T, and pressed up by the ground
  // with p per metre of its length, it curves down again beyond each wheel with the radius T / p. Up to the middle between two wheels it
  // so rises as much as a wheel whose radius is larger by T / p does. Nominal pressure: p = W / (2 contact).
  d.belt = 0.1f * 2 * t.contact; d.beltReach = 0.5f * t.contact / (t.wheels - 1);
  return d;
}

HullLines hullLines(const Spec& s) {
  const TrackSpec& t = s.tracks; HullLines h; const float R = 0.5f * t.wheelSize + beltThick(t); h.nose = s.frontOverhang; h.back = s.frontOverhang - s.length; h.tub = 0.5f * (t.gauge - t.width) - 0.05f; h.floor = s.clearance;
  h.shelf = maxf(maxf(t.frontHub, t.rearHub), 0.5f * t.wheelSize + t.bump) + R + 0.03f; h.roof = maxf(s.height - 0.36f, h.shelf + 0.35f); h.brow = h.nose - 0.95f * (h.roof - h.shelf); return h;
}

// A turn of the sprocket moves the belt by a whole number of shoes, and the vehicle by its rolling circumference.
BeltDef beltDef(const Spec& s) {
  const TrackSpec& t = s.tracks; BeltDef b; b.sprocket = t.rearDrive ? s.axles - 1 : 0; const float roll = 2 * kPi * trackTire(s, b.sprocket).R0;
  b.teeth = maxi((int)(roll / t.pitch + 0.5f), 3); b.pitch = roll / b.teeth; b.width = t.width; b.thick = beltThick(t); b.R = 0.5f * (t.wheelSize + b.thick); b.shoes = (int)((beltLength(s) + roll - 2 * kPi * b.R) / b.pitch + 1.0f); return b;
}

// The belt runs over all wheels of its side: straight from one to the next, around each on the outside of its turn. Between the idler
// and the sprocket, on top, hangs whatever length is left over. The loop is followed the way it moves when the vehicle goes
// forward: along the top to the front, down, and back along the ground.
int layShoes(const BeltDef& b, const v3* hub, int n, float turned, ShoePose* out, int room) {
  constexpr int kMost = 8; if (n < 3 || n > kMost || b.shoes <= 0) return 0; if (!out) return b.shoes;
  const float turnR = b.pitch * b.teeth / (2 * kPi);                             // length of belt that goes around a wheel per radian: as if it ran at the outer face, on which the vehicle rolls
  // From wheel i to the next: start on the middle line of the belt, direction and length; the angle that the belt turns by on wheel i, where
  // it points away from the hub before that, and where along the loop that is.
  struct Run { float x, z, dx, dz, l, cut, turn, a, at; } run[kMost];
  float y = 0; for (int i = 0; i < n; ++i) { const v3 A = hub[i], B = hub[(i + 1) % n]; y += A.y / n; Run& r = run[i]; r.dx = B.x - A.x; r.dz = B.z - A.z; r.l = maxf(std::sqrt(sq(r.dx) + sq(r.dz)), 1e-3f); r.dx /= r.l; r.dz /= r.l; r.x = A.x - r.dz * b.R; r.z = A.z + r.dx * b.R; r.cut = 0; }
  for (int i = 0; i < n; ++i) {
    const Run& in = run[(i + n - 1) % n]; Run& r = run[i]; r.a = fatan2(in.dx, -in.dz); r.turn = -fatan2(in.dx * r.dz - in.dz * r.dx, in.dx * r.dx + in.dz * r.dz);
    if (r.turn < 0) r.cut = b.R * ftan(minf(-0.5f * r.turn, 0.6f));             // pushed up between its neighbours: the belt bends the other way below it, without going round it
  }
  const auto arcOf = [&](int i) { return maxf(run[i].turn, 0.0f) * turnR; }; const auto spanOf = [&](int i) { return maxf(run[i].l - run[i].cut - run[(i + 1) % n].cut, 0.0f); };
  float path = 0; for (int i = 0; i < n; ++i) { run[i].at = path; path += arcOf(i) + spanOf(i); }
  const Run& top = run[n - 1]; float sag = std::sqrt(maxf(0.375f * top.l * (b.shoes * b.pitch - path), 0.0f));      // of a shallow parabola, by its extra length
  for (int i = 1; i + 1 < n; ++i) { const float u = clampf(((hub[i].x - top.x) * top.dx + (hub[i].z - top.z) * top.dz) / top.l, 0.05f, 0.95f); sag = minf(sag, maxf(top.z + top.dz * top.l * u - hub[i].z - b.R, 0.0f) / (4 * u * (1 - u))); }      // it comes to rest on the wheels
  const float hang = 8 * sag * sag / (3 * top.l); path += hang;
  // There is a tooth between every two shoes in the middle of the turn around the sprocket.
  const float step = path / b.shoes, mid = run[b.sprocket].a - 0.5f * maxf(run[b.sprocket].turn, 0.0f), q = (-turned - mid) * b.teeth / (2 * kPi), part = q - (float)(int)q; const float s0 = run[b.sprocket].at + 0.5f * arcOf(b.sprocket) - (part < 0 ? part + 1 : part) * step;
  const int count = mini(b.shoes, room);
  for (int k = 0; k < count; ++k) {
    float s = s0 + k * step; if (s < 0) s += path; if (s >= path) s -= path;
    int i = n - 1; while (i > 0 && run[i].at > s) --i; const Run& r = run[i]; const float w = s - r.at, arc = arcOf(i); float px, pz, nx, nz;
    if (w < arc) { const float a = r.a - w / turnR; nx = fcos(a); nz = fsin(a); px = hub[i].x + b.R * nx; pz = hub[i].z + b.R * nz; }
    else {
      const bool upper = i == n - 1; const float u = r.cut + (w - arc) * (upper ? r.l / (r.l + hang) : 1.0f), v = u / r.l, low = upper ? 4 * sag * v * (1 - v) : 0.0f, tilt = upper ? 4 * sag * (1 - 2 * v) / r.l : 0.0f;
      px = r.x + r.dx * u; pz = r.z + r.dz * u - low; const float dz = r.dz - tilt, g = 1 / std::sqrt(sq(r.dx) + sq(dz)); nx = -dz * g; nz = r.dx * g;
    }
    out[k] = {{px, y, pz}, fromAxisAngle({0, 1, 0}, fatan2(-nx, -nz))};         // its z axis points at the wheels: turning about y takes z to (sin, cos) of the angle
  }
  return count;
}

// Hull of a carrier: sloped nose, flat roof with hatches, sponsons over the belts and a ramp at the back.
void hullBody(const Spec& s, const Model& m, Out& o) {
  const HullLines h = hullLines(s); const float W = 0.5f * s.width - 0.04f, w = h.tub, F = h.floor, S = h.shelf, T = h.roof; constexpr int N = 12;
  // Four corners, counter-clockwise as seen from outside.
  const auto plate = [&](v3 a, v3 b, v3 c, v3 d, int nu, int nv) { o.grid(nu, nv, [&](int i, int j) { const float u = (float)i / nu, v = (float)j / nv; return lerp(lerp(a, b, u), lerp(d, c, u), v); }); };
  const auto boxes = [&](const char* name, int panel, int mat, std::initializer_list<std::pair<v3, v3>> b) { o.begin(name, panel, mat); for (auto& q : b) o.box(q.first, q.second); o.end(); };
  const float chin = h.nose - 0.28f, L = h.nose - h.back;
  o.begin("hull", kShell, kPaint);
  plate({h.nose, W, S}, {h.nose, -W, S}, {h.brow, -W + 0.05f, T}, {h.brow, W - 0.05f, T}, 12, 6);                                                   // glacis; the sides lean in a little
  for (int sd = -1; sd <= 1; sd += 2) { const float y = sd * W, z = sd * (W - 0.05f); v3 q[4] = {{h.back, y, S}, {h.nose, y, S}, {h.brow, z, T}, {h.back, z, T}}; if (sd < 0) { std::swap(q[0], q[1]); std::swap(q[2], q[3]); } std::swap(q[0], q[1]); std::swap(q[2], q[3]); plate(q[0], q[1], q[2], q[3], N, 5); }
  plate({h.back, -W, S}, {h.back, W, S}, {h.back, W - 0.05f, T}, {h.back, -W + 0.05f, T}, 10, 5);
  plate({chin, w, F}, {chin, -w, F}, {h.nose, -w, S}, {h.nose, w, S}, 6, 3);                                                                                       // lower nose
  if (o.end()) o.hem(0.0f, 0.03f);
  o.begin("roof", kRoof, kPaint); plate({h.back, -W + 0.05f, T}, {h.brow, -W + 0.05f, T}, {h.brow, W - 0.05f, T}, {h.back, W - 0.05f, T}, N, 8); o.end();
  o.begin("tub", kShell, kUnderbody);
  plate({chin, w, F}, {h.back, w, F}, {h.back, -w, F}, {chin, -w, F}, N, 6); plate({h.back, w, F}, {h.back, w, S}, {h.back, -w, S}, {h.back, -w, F}, 3, 6);
  for (int sd = -1; sd <= 1; sd += 2) {
    const float y = sd * w; v3 a{h.back, y, F}, b{chin, y, F}, c{h.nose, y, S}, d{h.back, y, S}; if (sd > 0) { std::swap(a, b); std::swap(c, d); } plate(a, b, c, d, N, 4);
    a = {h.back, sd * w, S}; b = {h.nose, sd * w, S}; c = {h.nose, sd * W, S}; d = {h.back, sd * W, S}; if (sd < 0) { std::swap(a, b); std::swap(c, d); } plate(b, a, d, c, N, 2);      // underside of the sponsons
  }
  o.end();
  // Rubber skirts over the upper run of the belts.
  o.begin("skirts", kShell, kTrim); for (int sd = -1; sd <= 1; sd += 2) o.box({h.nose - 0.52f * L, sd * (W + 0.022f), S - 0.10f}, {0.44f * L, 0.010f, 0.13f}); o.end();
  // Nose: trim vane folded flat, lamps behind guards, tow eyes.
  // A round lamp shows one of the two reflectors that a box would show on its face.
  const auto lamp = [&](v3 c, float r) { const int at = o.m.uv.n; o.disc(c, {1, 0, 0}, r, 0, 20); for (int i = at, k = 0; i < o.m.uv.n; i += 2, ++k) { const float a = 2 * kPi * (k % 21) / 20, q = k < 21 ? 1.0f : 0.0f; o.m.uv[i] = 0.36f + 0.13f * q * fcos(a); o.m.uv[i + 1] = 0.515f + 0.26f * q * fsin(a); } };
  const v3 up = norm(v3{h.brow - h.nose, 0, T - S}), out = norm(cross(v3{0, 1, 0}, up)); const m3 slope{out, {0, 1, 0}, up}; const auto on = [&](float u, float y, float off) { return v3{h.nose, y, S} + up * u + out * off; };
  o.begin("vane", kShell, kPaint); o.box(on(0.36f, 0, 0.035f), {0.018f, 0.62f * W, 0.24f}, slope); for (int sd = -1; sd <= 1; sd += 2) o.box(on(0.36f, sd * 0.40f * W, 0.058f), {0.012f, 0.022f, 0.22f}, slope); o.end();
  o.begin("eyes", kShell, kFrameTube); for (int sd = -1; sd <= 1; sd += 2) { o.box({chin + 0.10f, sd * 0.62f * w, F + 0.13f}, {0.07f, 0.022f, 0.045f}); o.box({h.back - 0.03f, sd * 0.80f * w, F + 0.16f}, {0.05f, 0.025f, 0.05f}); } o.end();
  for (int sd = 0; sd < 2; ++sd) {
    const float g = sd ? -1.0f : 1.0f; const v3 p = on(0.62f, g * 0.78f * W, 0.0f) + v3{0.05f, 0, 0};
    o.begin(sd ? "lamp_guard_r" : "lamp_guard_l", kShell, kTrim); o.box(p, {0.06f, 0.155f, 0.075f}); for (int k = -1; k <= 1; k += 2) { o.tube(p + v3{-0.02f, k * 0.175f, 0.105f}, p + v3{0.12f, k * 0.175f, 0.105f}, 0.010f, 6); o.tube(p + v3{0.12f, k * 0.175f, 0.105f}, p + v3{0.12f, k * 0.175f, -0.09f}, 0.010f, 6); } o.tube(p + v3{0.12f, -0.185f, 0.105f}, p + v3{0.12f, 0.185f, 0.105f}, 0.010f, 6); o.end();
    o.begin(sd ? "headlight_r" : "headlight_l", sd ? kHeadlightR : kHeadlightL, kHeadlight); lamp(p + v3{0.063f, -0.055f, 0}, 0.058f); lamp(p + v3{0.063f, 0.068f, 0.014f}, 0.044f); o.end();
    o.begin(sd ? "indicator_r" : "indicator_l", sd ? kHeadlightR : kHeadlightL, kIndicator); o.box(p + v3{0.063f, 0.065f, -0.052f}, {0.004f, 0.045f, 0.012f}); o.end();
    o.begin(sd ? "taillight_r" : "taillight_l", sd ? kTaillightR : kTaillightL, kTaillight); o.box({h.back - 0.02f, g * (W - 0.13f), S + 0.62f * (T - S)}, {0.03f, 0.05f, 0.075f}); o.end();
  }
  // Rear: a ramp with a door in it.
  boxes("ramp", kBoot, kPaint, {{{h.back - 0.025f, 0, 0.5f * (F + 0.06f + T - 0.12f)}, {0.025f, 0.60f * W, 0.5f * (T - 0.12f - F - 0.06f)}}}); boxes("ramp_door", kBoot, kPaint, {{{h.back - 0.060f, 0.12f * W, 0.5f * (F + 0.22f + T - 0.26f)}, {0.012f, 0.30f * W, 0.5f * (T - 0.26f - F - 0.22f)}}});
  boxes("ramp_fittings", kBoot, kFrameTube, {{{h.back - 0.075f, -0.10f * W, 0.5f * (F + T)}, {0.012f, 0.03f, 0.09f}}, {{h.back - 0.04f, 0.46f * W, F + 0.05f}, {0.035f, 0.06f, 0.03f}}, {{h.back - 0.04f, -0.46f * W, F + 0.05f}, {0.035f, 0.06f, 0.03f}}});
  // Roof: driver's hatch on the left behind the brow, cupola in the middle, cargo hatch behind, radiator grille beside the driver.
  const auto ring = [&](const char* name, int mat, v3 c, float r0, float r1, float z0, float z1, int n) { o.begin(name, kRoof, mat); o.grid(n, 1, [&](int i, int j) { const float a = 2 * kPi * i / n, r = j ? r1 : r0; return c + v3{r * fcos(a), r * fsin(a), j ? z1 : z0}; }); o.disc(c + v3{0, 0, z1}, {0, 0, 1}, r1, 0, n); o.end(); };
  const v3 drv{h.brow - 0.42f, 0.52f * W, T}, com{h.brow - 1.42f, 0, T}; ring("driver_hatch", kPaint, drv, 0.31f, 0.29f, 0, 0.055f, 24); ring("cupola", kPaint, com, 0.43f, 0.40f, 0, 0.15f, 28); ring("cupola_hatch", kPaint, com, 0.33f, 0.31f, 0.15f, 0.20f, 24);
  o.begin("periscopes", kRoof, kTrim); for (int k = 0; k < 5; ++k) { const float a = -0.9f + 0.45f * k; o.box(drv + v3{0.40f * fcos(a), 0.40f * fsin(a), 0.045f}, {0.045f, 0.075f, 0.05f}, tomat(fromAxisAngle({0, 0, 1}, a))); } for (int k = 0; k < 8; ++k) { const float a = kPi * k / 4; o.box(com + v3{0.37f * fcos(a), 0.37f * fsin(a), 0.19f}, {0.035f, 0.07f, 0.04f}, tomat(fromAxisAngle({0, 0, 1}, a))); } o.end();
  o.begin("vision", kRoof, kGlass); for (int k = 0; k < 5; ++k) { const float a = -0.9f + 0.45f * k; o.box(drv + v3{0.446f * fcos(a), 0.446f * fsin(a), 0.052f}, {0.002f, 0.062f, 0.030f}, tomat(fromAxisAngle({0, 0, 1}, a))); } for (int k = 0; k < 8; ++k) { const float a = kPi * k / 4; o.box(com + v3{0.406f * fcos(a), 0.406f * fsin(a), 0.195f}, {0.002f, 0.058f, 0.026f}, tomat(fromAxisAngle({0, 0, 1}, a))); } o.end();
  o.begin("roof_grille", kRoof, kGrille); o.box({h.brow - 0.50f, -0.48f * W, T + 0.012f}, {0.40f, 0.30f * W, 0.012f}); o.end(); o.begin("grille_bars", kRoof, kFrameTube); for (int k = 0; k < 11; ++k) o.box({h.brow - 0.86f + 0.072f * k, -0.48f * W, T + 0.032f}, {0.008f, 0.30f * W, 0.016f}); o.end();
  boxes("cargo_hatch", kRoof, kPaint, {{{com.x - 1.15f, 0, T + 0.022f}, {0.52f, 0.56f * W, 0.022f}}}); boxes("hatch_hinges", kRoof, kFrameTube, {{{com.x - 1.69f, 0.34f * W, T + 0.03f}, {0.05f, 0.06f, 0.03f}}, {{com.x - 1.69f, -0.34f * W, T + 0.03f}, {0.05f, 0.06f, 0.03f}}});
  o.begin("exhaust", kRoof, kFrameTube); o.tube({h.brow - 0.98f, -0.80f * W, T}, {h.brow - 0.98f, -0.80f * W, T + 0.16f}, 0.055f, 12); o.tube({h.brow - 0.98f, -0.80f * W, T + 0.14f}, {h.brow - 1.16f, -0.80f * W, T + 0.17f}, 0.052f, 12); if (o.end()) o.twoSided();
  o.begin("antenna", kRoof, kTrim); o.box({h.back + 0.30f, 0.84f * W, T + 0.05f}, {0.03f, 0.03f, 0.05f}); o.tube({h.back + 0.30f, 0.84f * W, T + 0.08f}, {h.back + 0.22f, 0.84f * W, T + 1.7f}, 0.006f, 6); o.end();
  // Tools and a tow cable on the side.
  o.begin("side_boxes", kShell, kPaint); for (int sd = -1; sd <= 1; sd += 2) o.box({h.nose - 0.74f * L, sd * (W + 0.05f), S + 0.36f * (T - S)}, {0.36f, 0.07f, 0.13f}); o.end();
  const Structure& f = m.frame; if (m.engineNode >= 0) { const int n = m.engineNode; const v3 p = f.nodes[n].x; o.bone = {(int16_t)n, (int16_t)n, 0}; boxes("engine", kCabin, kEngineBlock, {{p, {0.42f, 0.30f, 0.30f}}, {p + v3{0, 0, 0.36f}, {0.30f, 0.20f, 0.08f}}}); o.bone = {-1, -1, 0}; }
}

// Wheels of a tracked vehicle, each made of two discs with a gap for the guide horns of the belt between them.
void beltWheel(const Spec& s, int axle, Out& o) {
  const TrackSpec& t = s.tracks; const BeltDef b = beltDef(s); const float R = 0.5f * t.wheelSize, w = 0.5f * t.width; const bool drives = axle == b.sprocket, end = axle == 0 || axle == s.axles - 1; constexpr int N = 40;
  const auto around = [&](std::initializer_list<f2> prof, int n) { const f2* q = prof.begin(); o.grid(n, (int)prof.size() - 1, [&](int i, int j) { const float a = 2 * kPi * i / n; return v3{q[j].y * fcos(a), q[j].x, q[j].y * fsin(a)}; }); };      // f2: y along the axle, radius; from the outside (+y) inwards
  const float yo = 0.80f * w, yi = 0.16f * w;
  const auto dish = [&](float r0, float r1, float y, float deep) { o.grid(N, 12, [&](int i, int j) { const float a = -2 * kPi * i / N, u = j / 12.0f, r = mix(r0, r1, u); return v3{r * fcos(a), y - deep * sq(fsin(kPi * u * 0.5f + 0.35f * u * (1 - u))), r * fsin(a)}; }); };      // pressed sheet from the rim to the hub
  if (drives) {
    o.begin("rim", 1, kFrameTube); for (int k = 0; k < 2; ++k) {                // toothed rings; a tooth goes between two shoes
      const float y0 = k ? -yi : yo, y1 = k ? -yo : yi, m0 = 0.5f * (y0 + y1), th = 0.045f; const int n = b.teeth * 4;
      const auto rad = [&](int i) { const int q = i % 4; return R - 0.022f + (q == 1 || q == 2 ? 0.055f : 0.0f); };
      o.grid(n, 1, [&](int i, int j) { const float a = 2 * kPi * (i + 0.5f) / n; const float r = rad(i); return v3{r * fcos(a), m0 + (j ? -0.5f : 0.5f) * th, r * fsin(a)}; });
      for (int sg = -1; sg <= 1; sg += 2) o.grid(n, 1, [&](int i, int j) { const float a = -sg * 2 * kPi * (i + 0.5f) / n, r = j ? 0.55f * R : rad(sg > 0 ? n - 1 - i + n : i); return v3{r * fcos(a), m0 + sg * 0.5f * th, r * fsin(a)}; });
    }
    around({{yo, 0.56f * R}, {-yo, 0.56f * R}}, 24); dish(0.57f * R, 0.24f * R, 0.62f * w, -0.03f); o.tube({0, 0.5f * w, 0}, {0, yo + 0.04f, 0}, 0.24f * R, 24); o.disc({0, yo + 0.04f, 0}, {0, 1, 0}, 0.24f * R, 0, 24); o.end();
    o.begin("bolts", 1, kTrim); for (int k = 0; k < b.teeth; ++k) { const float a = 2 * kPi * (k + 0.5f) / b.teeth; o.box({0.74f * R * fcos(a), 0.5f * (yo + yi) + 0.030f, 0.74f * R * fsin(a)}, {0.013f, 0.012f, 0.013f}); } o.end(); return;
  }
  const float rt = R - (end ? 0.012f : 0.045f);
  if (!end) { o.begin("tire", 0, kTrim); for (int k = 0; k < 2; ++k) { const float y0 = k ? -yi : yo, y1 = k ? -yo : yi; around({{y0 - 0.010f, rt}, {y0, rt + 0.010f}, {y0 - 0.003f, R - 0.004f}, {y0 - 0.010f, R}, {y1 + 0.010f, R}, {y1 + 0.003f, R - 0.004f}, {y1, rt + 0.010f}, {y1 + 0.010f, rt}}, N); } o.end(); }
  o.begin("rim", 1, kPaint); dish(rt - 0.014f, 0.28f * rt, yo - 0.026f, 0.055f); around({{yo, rt}, {yo, rt - 0.014f}, {yo - 0.030f, rt - 0.014f}}, N); o.tube({0, yo - 0.08f, 0}, {0, yo + 0.030f, 0}, 0.28f * rt, 24); o.disc({0, yo + 0.030f, 0}, {0, 1, 0}, 0.28f * rt, 0, 24);
  around({{yo, rt}, {yi, rt}}, N); around({{-yi, rt}, {-yo, rt}}, N); around({{yi, rt}, {yi, 0.3f * rt}}, N); around({{-yi, 0.3f * rt}, {-yi, rt}}, N); around({{-yo, rt}, {-yo, 0.0f}}, N); around({{yi, 0.3f * rt}, {-yi, 0.3f * rt}}, N);
  o.end();
  o.begin("bolts", 1, kTrim); for (int k = 0; k < 8; ++k) { const float a = 2 * kPi * k / 8; o.box({0.21f * rt * fcos(a), yo + 0.034f, 0.21f * rt * fsin(a)}, {0.009f, 0.008f, 0.009f}); } o.end();
}

// One shoe: x forward and z away from the ground, for one that lies on it.
void shoeMesh(const Spec& s, Out& o) {
  const BeltDef b = beltDef(s); const float w = 0.5f * b.width, h = 0.5f * b.thick, l = 0.5f * b.pitch; const bool pads = s.tracks.pads != 0; const float bottom = pads ? -h + 0.020f : -h;
  o.begin("shoe", kShell, kFrameTube); o.box({0, 0, 0.5f * (bottom + h - 0.010f)}, {0.80f * l, w, 0.5f * (h - 0.010f - bottom)}); for (int sd = -1; sd <= 1; sd += 2) o.box({sd * 0.92f * l, 0, 0.1f * h}, {0.11f * l, 0.97f * w, 0.55f * h});      // plate and the two pin tubes
  o.box({0, 0, h + 0.034f}, {0.34f * l, 0.018f, 0.044f}); if (!pads) o.box({0, 0, -h - 0.006f}, {0.10f * l, w, 0.010f}); o.end();                                                                             // guide horn between the discs; a grouser where there is no pad
  if (pads) { o.begin("pad", kShell, kTrim); o.box({0, 0, 0.5f * (-h + bottom)}, {0.55f * l, 0.72f * w, 0.5f * (h + bottom) + 0.002f}); o.end(); }
}

void tracksRead(Doc& doc, int o, Spec& s) {
  static const Choice kPads[] = {{"steel", 0}, {"rubber", 1}}, kEnd[] = {{"front", 0}, {"rear", 1}};
  TrackSpec& t = s.tracks; Reader r(doc, o, "", "tracks"); float n = (float)t.wheels;
  r.num("roadWheels", n, 3, 6, "on each side"); t.wheels = (int)(n + 0.5f); r.num("contact", t.contact, 0.6f, 6, "m"); r.num("gauge", t.gauge, 0.5f, 3.5f, "m"); r.num("width", t.width, 0.1f, 1, "m"); r.num("wheelSize", t.wheelSize, 0.2f, 1.2f, "m");
  r.num("pitch", t.pitch, 0.04f, 0.4f, "m"); r.num("weight", t.weight, 0, 600, "kg/m"); r.choice("pads", t.pads, kPads, 2); r.choice("sprocket", t.rearDrive, kEnd, 2); r.num("frontHub", t.frontHub, 0.1f, 1.5f, "m"); r.num("rearHub", t.rearHub, 0.1f, 1.5f, "m");
  r.num("frequency", t.frequency, 0.6f, 8, "Hz"); r.num("damping", t.damping, 0.05f, 2, "of critical"); r.num("bump", t.bump, 0.01f, 0.6f, "m"); r.num("droop", t.droop, 0.01f, 0.6f, "m"); r.num("turnRate", t.turnRate, 5, 180, "deg/s"); r.finish();
  if (t.wheelSize > 1.12f * t.contact / (t.wheels - 1)) doc.e->add("tracks.wheelSize: %d wheels of %g m do not fit on %g m of ground; make them smaller than %.2f m, or take fewer", t.wheels, t.wheelSize, t.contact, t.contact / (t.wheels - 1));
  if (t.gauge + t.width > s.width + 0.02f) doc.e->add("tracks.gauge: the tracks stand out by %.2f m; gauge + width must not exceed dimensions.width (%g m)", 0.5f * (t.gauge + t.width - s.width), s.width);
}

}  // namespace sh
