// A world full of vehicles, stepped at a fixed rate. Owns the collision world,
// the vehicles and the interpolation state; the C interface is a thin skin over it.
#pragma once
#include "spec.h"
#include "vehicle.h"
#include "fit.h"

namespace sh {

struct JobSystem {
  void (*run)(void (*job)(void*, int), void*, int, void*) = nullptr;
  void* user = nullptr;
  void each(int n, void (*job)(void*, int), void* ctx) const { if (run && n > 1) run(job, ctx, n, user); else for (int i = 0; i < n; ++i) job(ctx, i); }
};

struct PoseSample { d3 body; quat q; d3 wheel[kMaxWheels]; quat wq[kMaxWheels]; };   // vehicle origin and wheels at one step
struct Slot {
  Vehicle* v = nullptr;
  PoseSample prev, cur;
  NodePose *shapePrev = nullptr, *shapeCur = nullptr; bool bentPrev = false, bentCur = false;   // the structure at the same moments, if it is not as built
};

struct Sim {
  Allocator al; JobSystem jobs; World world;
  Array<Slot> slots;
  Array<Vehicle*> order; Array<int32_t> first, near_;       // cars grouped by who is near whom, for the current step
  double dt, time = 0, acc = 0; float alpha = 1; int maxSteps = 40, maxVehicles = 64; uint64_t steps = 0;

  Sim(const Allocator& a, float hz) : al(a), world(a), slots(&al), order(&al), first(&al), near_(&al), dt(1.0 / hz) {}
  ~Sim() { for (Slot& s : slots) { destroy(al, s.v); al.put(s.shapePrev); } }
  int add(const Model* m, d3 p, quat q);
  void remove(int id);
  Vehicle* get(int id) const { return id >= 0 && id < slots.n ? slots[id].v : nullptr; }
  void sample(Slot& s) const;                               // fills the current half of the interpolation state
  void keep(Slot& s) const;                                 // and makes it the previous one
  bool deform(int id, Fit& fit, float t) const;             // poses a render mesh; t: between the previous and the current moment
  void place(int id, d3 p, quat q, v3 v);
  void stepOnce(bool first = true, bool last = true); int groupCars(); void rouse();   // first, last: ends of the interval that poses are interpolated over
  int advance(float frame);
  uint64_t hash() const;
  size_t snapshotSize() const;
  void save(void* out) const;
  bool restore(const void* in);
};

}  // namespace sh
