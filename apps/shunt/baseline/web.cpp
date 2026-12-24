// Browser entry points of the node-beam baseline, for the playground's side-by-side view: the same car, the same pedals, the other method.
// Axes are the core's: x forward, y left, z up; the origin is on the ground below the middle of the front axle.
#include <emscripten/emscripten.h>
#include <cstdlib>
#include <cstring>
#include <memory>
#include "car.h"
#include "../core/src/reader.h"

using namespace sh;

namespace {
void* take(size_t n, size_t align, void*) { return std::aligned_alloc(align < 16 ? 16 : align, (n + 63) & ~size_t(63)); }
void give(void* p, void*) { std::free(p); }
struct Side {
  std::unique_ptr<nb::Car> fresh, car;      // as built, and as it is now
  std::vector<int32_t> ends; std::vector<float> load;
};
}  // namespace

extern "C" {
EMSCRIPTEN_KEEPALIVE Side* nbw_create(const char* json) {      // 0 if the file cannot be used
  Allocator al; al.alloc = take; al.free = give; al.user = nullptr;
  Spec spec; char text[256]; ErrorList e{text, sizeof text};
  if (!parseSpec(al, json, std::strlen(json), spec, e)) return nullptr;
  Side* s = new Side; s->fresh = std::make_unique<nb::Car>(spec); return s;
}
EMSCRIPTEN_KEEPALIVE void nbw_destroy(Side* s) { delete s; }
/** Back to new, rolling at `speed` towards a wall at x = `wall`. */
EMSCRIPTEN_KEEPALIVE void nbw_place(Side* s, float speed, float wall) {
  s->car = std::make_unique<nb::Car>(*s->fresh); s->car->body.planes = {{{0, 0, 1}, 0, 1.0f}, {{-1, 0, 0}, -wall, 0.4f}};
  s->car->place({0, 0, 0}, speed); const auto& auth = s->car->body.auth; s->ends.resize(2 * auth.size()); s->load.resize(auth.size());
}
EMSCRIPTEN_KEEPALIVE void nbw_step(Side* s, int steps, float dt, float throttle, float brake, float steer) {
  s->car->throttle = throttle; s->car->brake = brake; s->car->steer = steer; for (int i = 0; i < steps; ++i) s->car->step(dt);
}
EMSCRIPTEN_KEEPALIVE int nbw_node_count(const Side* s) { return s->car->body.numNodes(); }
EMSCRIPTEN_KEEPALIVE int nbw_beam_count(const Side* s) { return (int)s->ends.size() / 2; }
EMSCRIPTEN_KEEPALIVE const float* nbw_nodes(const Side* s) { return s->car->body.pos.data(); }      // x, y, z and something else for each
/** The two nodes of every beam, -1 where it is broken. Also works out nbw_loads(): force over yield force. */
EMSCRIPTEN_KEEPALIVE const int32_t* nbw_beams(Side* s) {
  const nb::NodeBeam& B = s->car->body;
  for (size_t i = 0; i < s->load.size(); ++i) {
    const int at = B.slot[i]; const nb::BeamBlock& b = B.blocks[at / 4]; const int l = at % 4; const bool gone = b.k[l] == 0;
    s->ends[2 * i] = gone ? -1 : b.a[l]; s->ends[2 * i + 1] = gone ? -1 : b.b[l];
    s->load[i] = gone || b.Fy[l] <= 0 || b.Fy[l] > 1e20f ? 0 : b.k[l] * absf(len(B.p(b.b[l]) - B.p(b.a[l])) - b.L0[l]) / b.Fy[l];
  }
  return s->ends.data();
}
EMSCRIPTEN_KEEPALIVE const float* nbw_loads(const Side* s) { return s->load.data(); }
EMSCRIPTEN_KEEPALIVE float nbw_speed(const Side* s) { return len(s->car->velocity()); }
/** For replays: a copy to go back to. */
EMSCRIPTEN_KEEPALIVE nb::Car* nbw_save(const Side* s) { return new nb::Car(*s->car); }
EMSCRIPTEN_KEEPALIVE void nbw_restore(Side* s, const nb::Car* c) { *s->car = *c; }
EMSCRIPTEN_KEEPALIVE void nbw_forget(nb::Car* c) { delete c; }
}
