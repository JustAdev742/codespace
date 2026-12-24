// The calling thread works along and then spins until the last helper is done: a browser's main thread is not allowed to sleep. The helpers look out
// for more work for a moment before they go to sleep, because one frame hands out work many times.
#include "threads.h"

#include <atomic>
#include <condition_variable>
#include <mutex>
#include <thread>
#include <vector>

struct sh_threads {
  using Job = void (*)(void*, int);
  std::vector<std::thread> t; std::mutex m; std::condition_variable go; Job job = nullptr; void* ctx = nullptr; int count = 0; bool quit = false;
  std::atomic<uint32_t> round{0}; std::atomic<int> next{0}, busy{0}, sleeping{0};
  void work() { for (int i; (i = next.fetch_add(1, std::memory_order_acq_rel)) < count;) job(ctx, i); }
  explicit sh_threads(int helpers) {
    for (int i = 0; i < helpers; ++i) t.emplace_back([this] {
      for (uint32_t seen = 0;;) {
        for (int k = 0; k < 20000 && round.load(std::memory_order_acquire) == seen; ++k) {}
        if (round.load(std::memory_order_acquire) == seen) { std::unique_lock<std::mutex> l(m); ++sleeping; go.wait(l, [&] { return round.load() != seen; }); --sleeping; }
        seen = round.load(std::memory_order_acquire); if (quit) return;
        work(); busy.fetch_sub(1, std::memory_order_acq_rel);
      }
    });
  }
  ~sh_threads() { { std::lock_guard<std::mutex> l(m); quit = true; round.fetch_add(1); } go.notify_all(); for (std::thread& x : t) x.join(); }
  static void run(Job job, void* ctx, int count, void* user) {
    sh_threads& c = *(sh_threads*)user; if (count < 2) { for (int i = 0; i < count; ++i) job(ctx, i); return; }
    c.job = job; c.ctx = ctx; c.count = count; c.next.store(0); c.busy.store((int)c.t.size()); c.round.fetch_add(1, std::memory_order_acq_rel);
    if (c.sleeping.load()) { { std::lock_guard<std::mutex> l(c.m); } c.go.notify_all(); }
    c.work(); while (c.busy.load(std::memory_order_acquire)) {}
  }
};

sh_threads* sh_threads_create(int helpers) { return helpers > 0 ? new sh_threads(helpers) : nullptr; }
void sh_threads_destroy(sh_threads* pool) { delete pool; }
void sh_threads_jobs(sh_threads* pool, sh_job_system* out) { out->run = pool ? sh_threads::run : nullptr; out->user = pool; }
