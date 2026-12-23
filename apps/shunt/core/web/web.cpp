// Browser entry points on top of the C interface.
//
// JavaScript may only touch memory between calls, so these helpers move many
// objects per call: controls in as one float block, all vehicle states out as one
// struct array. One world step is one crossing, however many cars there are.
#include <shunt/shunt.h>
#include <cstring>

extern "C" {
// Reads `count` states of the given vehicles into out[].
SH_API void shw_get_states(const sh_world* w, const int* vehicles, int count, sh_vehicle_state* out) { for (int i = 0; i < count; ++i) sh_vehicle_get_state(w, vehicles[i], out + i); }
SH_API sh_world* shw_world_create(float hz, int max_steps, int max_vehicles) { sh_world_desc d; std::memset(&d, 0, sizeof d); d.step_hz = hz; d.max_steps_per_frame = max_steps; d.max_vehicles = max_vehicles; return sh_world_create(&d); }
SH_API uint32_t shw_hash_lo(const sh_world* w) { return (uint32_t)sh_world_hash(w); }
SH_API uint32_t shw_hash_hi(const sh_world* w) { return (uint32_t)(sh_world_hash(w) >> 32); }
}
