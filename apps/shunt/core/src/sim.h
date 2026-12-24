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

struct PoseSample { d3 body; quat q; d3 wheel[kMaxWheels]; quat wq[kMaxWheels], hub[kMaxWheels]; };   // vehicle origin and wheels at one step
struct Slot {
  Vehicle* v = nullptr;
  PoseSample prev, cur;
  NodePose *shapePrev = nullptr, *shapeCur = nullptr; bool bentPrev = false, bentCur = false;   // the structure at the same moments, if it is not as built
};

struct Sim {
  Allocator al; JobSystem jobs; World world;
  Array<Slot> slots;
  // Cars that may meet within the next steps form a crowd; the others go through all of those steps on their own.
  struct Span { double x0, x1, y0, y1, z0, z1; int32_t slot; };                      // where a car can get to in that time
  Array<Span> spans; Array<int32_t> crowdOf, member, crowd; int crowds = 0;          // crowd c is member[crowd[c]] .. member[crowd[c + 1] - 1]
  Array<Vehicle*> order; Array<int32_t> first, near_;       // scratch: the cars of a crowd grouped by who is near whom in the current step
  double dt, time = 0, acc = 0; float alpha = 1; int maxSteps = 40, maxVehicles = 64; uint64_t steps = 0;

  Sim(const Allocator& a, float hz) : al(a), world(a), slots(&al), spans(&al), crowdOf(&al), member(&al), crowd(&al), order(&al), first(&al), near_(&al), dt(1.0 / hz) {}
  ~Sim() { for (Slot& s : slots) { destroy(al, s.v); al.put(s.shapePrev); } }
  int add(const Model* m, d3 p, quat q);
  void remove(int id);
  Vehicle* get(int id) const { return id >= 0 && id < slots.n ? slots[id].v : nullptr; }
  void sample(Slot& s) const;                               // fills the current half of the interpolation state
  void keep(Slot& s) const;                                 // and makes it the previous one
  bool deform(int id, Fit& fit, float t) const;             // poses a render mesh; t: between the previous and the current moment
  void place(int id, d3 p, quat q, v3 v);
  // Couples `rear` to `front`. bring: puts it in line behind the front vehicle first, at the same speed; otherwise the two halves have
  // to be within 0.35 m of each other. unhitch: lowers the legs and lets go when they are down, or at once.
  bool hitch(int front, int rear, bool bring); void unhitch(int either, bool now); void pull(const int32_t* id, int n);
  void run(int n, bool whole = false);                      // n steps; poses are interpolated over the last one, or over all of them
  void stepOnce(bool first = true, bool last = true);       // first, last: ends of the interval that poses are interpolated over
  // Levels of detail. All cars share one simulation; one seen from farther away leaves out the vibrations of its frame and, while nothing
  // is near it, takes its steps two or four at a time. Its state is then ahead of the world, and sample() goes back to the present.
  void setDetail(int id, int level); void pace(const int32_t* id, int n, uint64_t step, bool bodies); bool calm(const Vehicle& v, const int32_t* id, int n, bool bodies) const;
  void stepCars(const int32_t* id, int n, int at, int nth, uint64_t step, bool first, bool last, bool spread); int groupCars(const int32_t* id, int n, int at, int nth); void rouse(const int32_t* id, int n, bool all); void moveBodies(); void keepRuts(); void blow();
  int findCrowds(int steps);
  int advance(float frame);
  uint64_t airEvery() const { return (uint64_t)maxi(1, (int)(0.1 / dt + 0.5)); }      // steps between two looks at the slipstreams
  uint64_t hash() const;
  size_t snapshotSize() const;
  void save(void* out) const;
  bool restore(const void* in, size_t size);              // false if it does not come from a world with the same cars and bodies
};

}  // namespace sh
