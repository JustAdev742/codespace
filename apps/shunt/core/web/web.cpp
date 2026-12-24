// Browser entry points on top of the C interface.
//
// JavaScript may only touch memory between calls, so these helpers move many
// objects per call: controls in as one float block, all vehicle states out as one
// struct array. One world step is one crossing, however many cars there are.
#include <cstring>

#include "../extra/threads.h"

extern "C" {
// Starts `helpers` threads for shw_world_create(); 0 in the build without threads.
SH_API void* shw_crew_create(int helpers) {
#ifdef __EMSCRIPTEN_PTHREADS__
  return sh_threads_create(helpers);
#else
  (void)helpers; return nullptr;
#endif
}
SH_API void shw_crew_destroy(void* crew) {
#ifdef __EMSCRIPTEN_PTHREADS__
  sh_threads_destroy((sh_threads*)crew);
#else
  (void)crew;
#endif
}
// Reads `count` states of the given vehicles into out[].
SH_API void shw_get_states(const sh_world* w, const int* vehicles, int count, sh_vehicle_state* out) { for (int i = 0; i < count; ++i) sh_vehicle_get_state(w, vehicles[i], out + i); }
SH_API sh_world* shw_world_create(float hz, int max_steps, int max_vehicles, int rut_area, void* crew) {
  sh_world_desc d; std::memset(&d, 0, sizeof d); d.step_hz = hz; d.max_steps_per_frame = max_steps; d.max_vehicles = max_vehicles; d.rut_area = rut_area;
#ifdef __EMSCRIPTEN_PTHREADS__
  sh_threads_jobs((sh_threads*)crew, &d.jobs);
#else
  (void)crew;
#endif
  return sh_world_create(&d);
}
// Step numbers as doubles, which JavaScript counts with.
SH_API double shw_steps(const sh_world* w) { return (double)sh_world_steps(w); }
SH_API int shw_get_ruts(const sh_world* w, double since, int* next, sh_rut_tile* out, int max) { return sh_world_get_ruts(w, (uint64_t)since, next, out, max); }
SH_API uint32_t shw_hash_lo(const sh_world* w) { return (uint32_t)sh_world_hash(w); }
SH_API uint32_t shw_hash_hi(const sh_world* w) { return (uint32_t)(sh_world_hash(w) >> 32); }
}
