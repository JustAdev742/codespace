// Browser entry points on top of the C interface.
//
// JavaScript may only touch memory between calls, so these helpers move many
// objects per call: controls in as one float block, all vehicle states out as one
// struct array. One world step is one crossing, however many cars there are.
#include <shunt/shunt.h>
#include <cstring>

#ifdef __EMSCRIPTEN_PTHREADS__
#include <atomic>
#include <condition_variable>
#include <mutex>
#include <thread>
#include <vector>
// The threads that share out the work of a world step. The calling thread works along and then spins until the last of them is
// done: a browser's main thread is not allowed to sleep. The others look out for more work for a moment before they go to sleep,
// because one frame hands out work many times.
struct Crew {
  using Job = void (*)(void*, int);
  std::vector<std::thread> t; std::mutex m; std::condition_variable go; Job job = nullptr; void* ctx = nullptr; int count = 0; bool quit = false;
  std::atomic<uint32_t> round{0}; std::atomic<int> next{0}, busy{0}, sleeping{0};
  void work() { for (int i; (i = next.fetch_add(1, std::memory_order_acq_rel)) < count;) job(ctx, i); }
  explicit Crew(int helpers) {
    for (int i = 0; i < helpers; ++i) t.emplace_back([this] {
      for (uint32_t seen = 0;;) {
        for (int k = 0; k < 20000 && round.load(std::memory_order_acquire) == seen; ++k) {}
        if (round.load(std::memory_order_acquire) == seen) { std::unique_lock<std::mutex> l(m); ++sleeping; go.wait(l, [&] { return round.load() != seen; }); --sleeping; }
        seen = round.load(std::memory_order_acquire); if (quit) return;
        work(); busy.fetch_sub(1, std::memory_order_acq_rel);
      }
    });
  }
  ~Crew() { { std::lock_guard<std::mutex> l(m); quit = true; round.fetch_add(1); } go.notify_all(); for (std::thread& x : t) x.join(); }
  static void run(Job job, void* ctx, int count, void* user) {
    Crew& c = *(Crew*)user; if (count < 2) { for (int i = 0; i < count; ++i) job(ctx, i); return; }
    c.job = job; c.ctx = ctx; c.count = count; c.next.store(0); c.busy.store((int)c.t.size()); c.round.fetch_add(1, std::memory_order_acq_rel);
    if (c.sleeping.load()) { { std::lock_guard<std::mutex> l(c.m); } c.go.notify_all(); }
    c.work(); while (c.busy.load(std::memory_order_acquire)) {}
  }
};
#endif

extern "C" {
// Starts `helpers` threads for shw_world_create(); 0 in the build without threads.
SH_API void* shw_crew_create(int helpers) {
#ifdef __EMSCRIPTEN_PTHREADS__
  return helpers > 0 ? new Crew(helpers) : nullptr;
#else
  (void)helpers; return nullptr;
#endif
}
SH_API void shw_crew_destroy(void* crew) {
#ifdef __EMSCRIPTEN_PTHREADS__
  delete (Crew*)crew;
#else
  (void)crew;
#endif
}
// Reads `count` states of the given vehicles into out[].
SH_API void shw_get_states(const sh_world* w, const int* vehicles, int count, sh_vehicle_state* out) { for (int i = 0; i < count; ++i) sh_vehicle_get_state(w, vehicles[i], out + i); }
SH_API sh_world* shw_world_create(float hz, int max_steps, int max_vehicles, void* crew) {
  sh_world_desc d; std::memset(&d, 0, sizeof d); d.step_hz = hz; d.max_steps_per_frame = max_steps; d.max_vehicles = max_vehicles;
#ifdef __EMSCRIPTEN_PTHREADS__
  if (crew) { d.jobs.run = Crew::run; d.jobs.user = crew; }
#else
  (void)crew;
#endif
  return sh_world_create(&d);
}
SH_API uint32_t shw_hash_lo(const sh_world* w) { return (uint32_t)sh_world_hash(w); }
SH_API uint32_t shw_hash_hi(const sh_world* w) { return (uint32_t)(sh_world_hash(w) >> 32); }
}
