// Whole-car benchmarks: the engine against the node-beam baseline, on the same car (vehicles/sedan.json). Prints one JSON
// object per run; bench/scorecard.mjs runs them all and writes scorecard.json.
//
//   shunt_bench drive <solver> <hz> [reps]     20 s of accelerating, braking and slalom
//   shunt_bench crash <solver> <hz> <km/h> [reps]   into a rigid wall, one second from first touch
//   shunt_bench cars  <solver> <hz> <threads>  how many driving cars fit into a 60 fps frame
//   shunt_bench author                         numbers a person writes down for the car
//   shunt_bench part  <solver> <hz> <tube|rail|ladder> <pieces> [radius] [seconds] [reps]     see frames.h
//   shunt_bench stable <solver>                lowest step rate at which the driving car and the parts hold together
// solver: engine | baseline | light (the baseline with half of the wheel nodes)
#include "../baseline/car.h"
#include "../core/src/sim.h"
#include "frames.h"
#include "embedded_vehicles.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#if !defined(__EMSCRIPTEN__) || defined(__EMSCRIPTEN_PTHREADS__)
#include <atomic>
#include <condition_variable>
#include <mutex>
#include <thread>
#define THREADS 1
#endif
using namespace sh;

namespace {
Allocator heapAlloc() { return {[](size_t n, size_t a, void*) -> void* { return std::aligned_alloc(a, (n + a - 1) / a * a); }, [](void* p, void*) { std::free(p); }, nullptr}; }
double now() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(); }

const char* sedan() { for (const EmbeddedVehicle& v : kVehicles) if (!std::strcmp(v.name, "sedan")) return v.json; return nullptr; }
Spec sedanSpec() { Spec s; char b[512]; ErrorList e{b, sizeof b}; parseSpec(heapAlloc(), sedan(), std::strlen(sedan()), s, e); return s; }

struct Input { float throttle, brake, steer; };
struct Motion { float x, y, v, yawRate, ahead; };      // of the passenger cell [m, m/s, rad/s]; ahead: its velocity along x

struct Rig {
  virtual ~Rig() {}
  virtual void wall(float distance) = 0;                   // from the nose
  virtual void place(float kmh) = 0;
  virtual void step(const Input& in) = 0;
  virtual Motion motion() = 0;
  virtual int substeps() const { return 1; }               // explicit steps inside the last step
};

struct EngineRig : Rig {
  Allocator al = heapAlloc(); Spec spec = sedanSpec(); Model m{al}; Sim S; Vehicle* car;
  explicit EngineRig(float hz) : S(al, hz) {
    char b[512]; ErrorList e{b, sizeof b}; generateModel(spec, m, e); const float q[12] = {-3000, -3000, 0, 3000, -3000, 0, 3000, 3000, 0, -3000, 3000, 0}; const int32_t t[6] = {0, 1, 2, 0, 2, 3}; S.world.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, kAsphalt);
    car = S.get(S.add(&m, {0, 0, 0}, {})); car->controls.device = kWheel; car->controls.ignition = 1; car->controls.gear = 1; car->assists.autoReverse = 0;
  }
  void wall(float d) override {
    float nose = 0; for (const SkinPoint& p : m.frame.skin) nose = maxf(nose, p.x.x); const float X = nose + d, q[12] = {X, -20, -1, X, 20, -1, X, 20, 6, X, -20, 6}; const int32_t t[6] = {0, 2, 1, 0, 3, 2}; S.world.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, kConcrete);
    car->controls.ignition = 0; car->controls.gear = 0;
  }
  void place(float kmh) override { S.place(car->slot, {0, 0, 0}, {}, {kmh / 3.6f, 0, 0}); }
  void step(const Input& in) override { car->controls.throttle = in.throttle; car->controls.brake = in.brake; car->controls.steer = in.steer; S.stepOnce(); }
  Motion motion() override { const d3 p = car->worldPoint({0, 0, 0}); const BodyState& b = car->s->chassis(); return {(float)p.x, (float)p.y, len(b.v), b.w.z, b.v.x}; }
};

struct BaselineRig : Rig {
  nb::Car car; float dt; float x0;
  BaselineRig(float hz, bool light) : car(sedanSpec(), light), dt(1 / hz) { car.body.planes.push_back({{0, 0, 1}, 0, 1.0f}); x0 = car.at().x; }
  void wall(float d) override { car.body.planes.push_back({{-1, 0, 0}, -(car.noseX + d), 0.4f}); }
  void place(float kmh) override { car.place({0, 0, 0}, kmh / 3.6f); }
  void step(const Input& in) override { car.throttle = in.throttle; car.brake = in.brake; car.steer = in.steer; car.step(dt); }
  Motion motion() override { const v3 p = car.at(), v = car.velocity(); return {p.x - x0, p.y, len(v), car.yawRate(), v.x}; }
};

Rig* make(const char* solver, float hz) { if (!std::strcmp(solver, "engine")) return new EngineRig(hz); return new BaselineRig(hz, !std::strcmp(solver, "light")); }

Input script(double t) {
  if (t < 0.5) return {0, 0, 0};
  if (t < 6.5) return {1, 0, 0};
  if (t < 8.0) return {0, 0.6f, 0};
  if (t < 12) return {0.4f, 0, 0};
  if (t < 17) return {0.3f, 0, 0.06f * fsin((float)(2 * kPi * 0.4 * (t - 12)))};
  return {0, 0.5f, 0};
}

// Yaw is judged by its amplitude at the steering frequency over the last whole swing. The peak would mostly show the
// lumps of the node-beam wheels.
void drive(const char* solver, float hz, int reps) {
  std::vector<double> ms; std::string key;
  for (int rep = 0; rep < reps; ++rep) {
    Rig* r = make(solver, hz); r->place(0); const int n = (int)(20 * hz + 0.5f), each = (int)(hz / 100); double busy = 0, a = 0, b = 0; float top = 0, before = 0, after = 0; int m = 0; double t0 = now();
    for (int i = 0; i < n; ++i) {
      const double t = i / (double)hz; r->step(script(t)); if (i % each) continue;
      busy += now() - t0; const Motion q = r->motion(); if (t < 6.5) { top = q.v; before = q.x; } if (t < 8.0) after = q.x;
      if (t >= 14.5 && t < 17) { const double w = 2 * kPi * 0.4 * (t - 12); a += q.yawRate * std::sin(w); b += q.yawRate * std::cos(w); ++m; }
      t0 = now();
    }
    busy += now() - t0; ms.push_back(busy / 20); char s[300]; std::snprintf(s, sizeof s, "\"speed at 6.5 s\": %.5g, \"distance at 6.5 s\": %.5g, \"braking distance\": %.5g, \"yaw swing\": %.5g", top, before, after - before, 2 * std::hypot(a, b) / m); key = s; delete r;
  }
  std::printf("{\"run\": \"drive\", \"solver\": \"%s\", \"hz\": %g, \"msPerSecond\": %.4f, \"results\": {%s}}\n", solver, hz, *std::min_element(ms.begin(), ms.end()), key.c_str());
}

// Peak deceleration through the filter that crash laboratories use for vehicle structures, channel class 60 of SAE J211-1 [g]. At 200 Hz
// each step is a mean over 5 ms already, which is coarser than the filter.
float peakOf(std::vector<float> a, float hz) {
  const double w = std::tan(kPi * 60 * 2.0775 / hz), r = std::sqrt(2.0), n = 1 + r * w + w * w, a0 = w * w / n, b1 = -2 * (w * w - 1) / n, b2 = (-1 + r * w - w * w) / n;
  if (hz > 2.2f * 60 * 2.0775f) for (int pass = 0; pass < 2; ++pass) { double x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (float& q : a) { const double y = a0 * q + 2 * a0 * x1 + a0 * x2 + b1 * y1 + b2 * y2; x2 = x1; x1 = q; y2 = y1; y1 = y; q = (float)y; } std::reverse(a.begin(), a.end()); }
  float top = 0; for (float q : a) top = maxf(top, q); return top;
}

void crash(const char* solver, float hz, float kmh, int reps) {
  std::vector<double> total, worst; std::string key;
  for (int rep = 0; rep < reps; ++rep) {
    Rig* r = make(solver, hz); const float gap = 0.4f; r->wall(gap); r->place(kmh); const int lead = (int)(gap / (kmh / 3.6f) * hz); std::vector<float> a; float v = kmh / 3.6f, crush = 0, back = 0; double sum = 0, top = 0;
    for (int i = 0; i < lead; ++i) r->step({0, 0, 0});
    int done = 0;
    for (int f = 0; f < 60; ++f) {
      const int until = (int)((f + 1) * hz / 60 + 0.5f); double frame = 0;
      for (; done < until; ++done) { const double t0 = now(); r->step({0, 0, 0}); frame += now() - t0; const Motion q = r->motion(); const float vx = q.ahead; a.push_back((v - vx) * hz / 9.80665f); v = vx; crush = maxf(crush, q.x - gap); back = minf(back, vx); }
      sum += frame; top = std::max(top, frame);
    }
    total.push_back(sum); worst.push_back(top); char b[200]; std::snprintf(b, sizeof b, "\"crush\": %.5g, \"peak g\": %.5g, \"change of speed\": %.5g", crush, peakOf(a, hz), kmh / 3.6f - back); key = b; delete r;
  }
  std::sort(total.begin(), total.end()); std::sort(worst.begin(), worst.end());
  std::printf("{\"run\": \"crash %g\", \"solver\": \"%s\", \"hz\": %g, \"msFirstSecond\": %.4f, \"msWorstFrame\": %.4f, \"results\": {%s}}\n", kmh, solver, hz, total[0], worst[0], key.c_str());
}

// ---- cars in a frame ----------------------------------------------------------------------------------------------------

#ifdef THREADS
struct Pool {                                              // hands out indices to waiting threads; the same one drives both solvers
  std::vector<std::thread> t; std::mutex m; std::condition_variable go, idle; void (*job)(void*, int) = nullptr; void* ctx = nullptr; std::atomic<int> next{0}; int n = 0, busy = 0; unsigned round = 0; bool quit = false;
  explicit Pool(int extra) { for (int i = 0; i < extra; ++i) t.emplace_back([this] { unsigned seen = 0; for (;;) { std::unique_lock<std::mutex> l(m); go.wait(l, [&] { return quit || round != seen; }); if (quit) return; seen = round; l.unlock(); work(); l.lock(); if (--busy == 0) idle.notify_one(); } }); }
  ~Pool() { { std::lock_guard<std::mutex> l(m); quit = true; } go.notify_all(); for (auto& x : t) x.join(); }
  void work() { for (int i; (i = next.fetch_add(1)) < n;) job(ctx, i); }
  void each(void (*j)(void*, int), void* c, int count) { { std::lock_guard<std::mutex> l(m); job = j; ctx = c; n = count; next = 0; busy = (int)t.size(); ++round; } go.notify_all(); work(); std::unique_lock<std::mutex> l(m); idle.wait(l, [&] { return busy == 0; }); }
};
#else
struct Pool { explicit Pool(int) {} void each(void (*j)(void*, int), void* c, int n) { for (int i = 0; i < n; ++i) j(c, i); } };
#endif

struct Fleet { virtual ~Fleet() {} virtual void frame(int steps) = 0; };
struct EngineFleet : Fleet {
  Allocator al = heapAlloc(); Model m{al}; Sim S; Pool pool; bool threaded;
  EngineFleet(int n, float hz, int threads) : S(al, hz), pool(threads - 1), threaded(threads > 1) {
    char b[512]; ErrorList e{b, sizeof b}; const Spec spec = sedanSpec(); generateModel(spec, m, e); const float q[12] = {-9000, -9000, 0, 9000, -9000, 0, 9000, 9000, 0, -9000, 9000, 0}; const int32_t t[6] = {0, 1, 2, 0, 2, 3}; S.world.addMesh({0, 0, 0}, q, 4, t, 2, nullptr, kAsphalt); S.maxVehicles = 4096;
    if (threaded) { S.jobs.user = &pool; S.jobs.run = [](void (*job)(void*, int), void* c, int k, void* u) { ((Pool*)u)->each(job, c, k); }; }
    for (int i = 0; i < n; ++i) { const int id = S.add(&m, {i / 32 * 12.0, i % 32 * 5.0, 0}, {}); Vehicle* v = S.get(id); S.place(id, {i / 32 * 12.0, i % 32 * 5.0, 0}, {}, {15, 0, 0}); v->controls.device = kWheel; v->controls.ignition = 1; v->controls.gear = 1; v->controls.throttle = 0.25f + 0.002f * (float)(i % 32); v->sleepless = true; }
  }
  void frame(int n) override { S.run(n); }
};
struct BaselineFleet : Fleet {
  std::vector<nb::Car> car; Pool pool; float dt; int steps = 0; bool threaded;
  BaselineFleet(int n, float hz, int threads, bool light) : pool(threads - 1), dt(1 / hz), threaded(threads > 1) { const nb::Car one(sedanSpec(), light); for (int i = 0; i < n; ++i) { car.push_back(one); car.back().body.planes.push_back({{0, 0, 1}, 0, 1.0f}); car.back().place({0, 0, 0}, 15); car.back().throttle = 0.25f; } }
  // Cars do not meet, so each runs through the whole frame on its own: the best case for memory and for threads.
  static void one(void* c, int i) { BaselineFleet& f = *(BaselineFleet*)c; for (int k = 0; k < f.steps; ++k) f.car[i].step(f.dt); }
  void frame(int n) override { steps = n; if (threaded) pool.each(one, this, (int)car.size()); else for (size_t i = 0; i < car.size(); ++i) one(this, (int)i); }
};

double frameTime(const char* solver, float hz, int threads, int n) {       // median over the frames of half a second after a warm-up
  Fleet* f = !std::strcmp(solver, "engine") ? (Fleet*)new EngineFleet(n, hz, threads) : new BaselineFleet(n, hz, threads, !std::strcmp(solver, "light")); std::vector<double> t; int done = 0;
  for (int i = 0; i < 40; ++i) { const int until = (int)((i + 1) * hz / 60 + 0.5f); const double t0 = now(); f->frame(until - done); done = until; if (i >= 10) t.push_back(now() - t0); }
  delete f; std::sort(t.begin(), t.end()); return t[t.size() / 2];
}

void cars(const char* solver, float hz, int threads) {
  const double budget = 1000.0 / 60; int n = 4 * threads; double t = frameTime(solver, hz, threads, n);
  for (int k = 0; k < 4; ++k) { n = maxi(1, (int)(n * budget / t)); t = frameTime(solver, hz, threads, n); if (t <= budget && t > 0.96 * budget) break; }
  while (t > budget && n > 1) { n = (int)(n * 0.98); t = frameTime(solver, hz, threads, n); }
  std::printf("{\"run\": \"cars\", \"solver\": \"%s\", \"hz\": %g, \"threads\": %d, \"cars\": %d, \"msFrame\": %.3f}\n", solver, hz, threads, n, t);
}

// The lowest step rate, in steps of 5 %, at which the car finishes the driving script. A car that has lost its shape or speed did not.
void stable(const char* solver) {
  float lowest = 0;
  for (float hz = 3000; hz > 40; hz *= 0.95f) {
    Rig* r = make(solver, hz); r->place(0); bool ok = true; const int n = (int)(20 * hz);
    for (int i = 0; i < n && ok; ++i) { r->step(script(i / (double)hz)); const Motion q = r->motion(); ok = q.v < 60 && absf(q.yawRate) < 3 && absf(q.y) < 150; }
    ok = ok && r->motion().x > 100 && r->motion().x < 600; delete r; if (!ok) break; lowest = hz;
  }
  std::printf("{\"run\": \"stable\", \"solver\": \"%s\", \"lowestHz\": %.0f}\n", solver, lowest);
}

int countValues(const char* js) {                          // every number and every word that is a value, not a name
  int n = 0; bool key = true; int depth[32], d = 0; for (const char* p = js; *p; ++p) {
    if (*p == '{' || *p == '[') { depth[++d] = *p == '['; key = *p == '{'; } else if (*p == '}' || *p == ']') --d; else if (*p == ':') key = false; else if (*p == ',') key = !depth[d];
    else if (*p == '"') { const char* q = p + 1; while (*q != '"') ++q; if (!key) ++n; p = q; } else if (!key && ((*p >= '0' && *p <= '9') || *p == '-' || *p == 't' || *p == 'f')) { ++n; while (*p && !std::strchr(",]} \n", *p)) ++p; --p; }
  }
  return n;
}
}  // namespace

int main(int argc, char** argv) {
  const char* cmd = argc > 1 ? argv[1] : ""; const char* solver = argc > 2 ? argv[2] : "engine"; const float hz = argc > 3 ? (float)std::atof(argv[3]) : 400;
  if (!std::strcmp(cmd, "drive")) drive(solver, hz, argc > 4 ? std::atoi(argv[4]) : 3);
  else if (!std::strcmp(cmd, "crash")) crash(solver, hz, argc > 4 ? (float)std::atof(argv[4]) : 56, argc > 5 ? std::atoi(argv[5]) : 5);
  else if (!std::strcmp(cmd, "part") && argc > 5) {
    const PartResult r = ringPart(argv[4], !std::strcmp(solver, "engine"), hz, std::atoi(argv[5]), argc > 6 ? std::atof(argv[6]) : 0.05, argc > 7 ? std::atof(argv[7]) : 2, argc > 8 ? std::atoi(argv[8]) : 1);
    std::printf("{\"run\": \"part %s\", \"solver\": \"%s\", \"hz\": %g, \"pieces\": %s, \"radius\": %s, \"stable\": %s, \"exactHz\": %.3f, \"freqErr\": %.5f, \"ampErr\": %.5f, \"dampingPct\": %.5f, \"nodes\": %d, \"elements\": %d, \"msPerSecond\": %.5f}\n",
                argv[4], solver, hz, argv[5], argc > 6 ? argv[6] : "0", r.ran && !r.broke ? "true" : "false", r.hz, r.freqErr, r.ampErr, r.damping, r.nodes, r.elements, r.msPerSecond);
  }
  else if (!std::strcmp(cmd, "stable")) stable(solver);
  else if (!std::strcmp(cmd, "cars")) cars(solver, hz, argc > 4 ? std::atoi(argv[4]) : 1);
  else if (!std::strcmp(cmd, "author")) { const nb::Car c(sedanSpec()), l(sedanSpec(), true); std::printf("{\"run\": \"author\", \"engine\": %d, \"baseline\": %d, \"baselineNodes\": %d, \"baselineBeams\": %d, \"lightNodes\": %d, \"lightBeams\": %d}\n", countValues(sedan()), c.authored, c.nodes, c.beams, l.nodes, l.beams); }
  else { std::printf("usage: shunt_bench drive|crash|cars|author <engine|baseline|light> <hz> [km/h or threads]\n"); return 1; }
  return 0;
}
