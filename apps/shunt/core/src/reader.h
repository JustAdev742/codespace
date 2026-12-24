// Reads the objects of a vehicle file: checks ranges, flags names it never asked for. The same calls can write the file back
// with every value filled in, and list the fields for the schema, so that neither can differ from what is read.
#pragma once
#include "json.h"
#include "math.h"
#include "spec.h"

namespace sh {

struct Choice { const char* name; int value; };
struct Doc {                                               // a vehicle file while a model is made from it
  Json j; ErrorList* e = nullptr; int over = -1;           // over: its "overrides" object
  bool write = false; char* out = nullptr; size_t cap = 0, len = 0; int depth = 0, column = 0; bool empty = true;     // the complete file; len counts on when out is full
  using Listen = void (*)(void* user, const char* path, const char* kind, double lo, double hi, const char* unit, const Choice* choices, int count);
  Listen listen = nullptr; void* user = nullptr;
  explicit Doc(const Allocator& al) : j(al) {}
  void put(const char* s);
  void number(double v, bool (*same)(double x, const void* ctx), const void* ctx);   // the shortest text that reads back as the same value
  void item(const char* k); void open(const char* k); void close();
};

struct Reader {
  Doc& d; Json& j; char one[4]; ErrorList mute{one, 4}; ErrorList& e; int obj; char path[80]; const char* seen[48]; int ns = 0; bool quiet;
  Reader(Doc& d_, int o, const char* p, const char* key = nullptr, bool quiet_ = false);      // quiet: only reads (the other side of a pair)
  int get(const char* k) { if (ns < 48) seen[ns++] = k; const int c = j.find(obj, k); if (c >= 0) j.n[c].used = true; return c; }
  const char* dot() const { return path[0] ? "." : ""; }
  bool num(const char* k, float& v, float lo, float hi, const char* unit, float scale = 1);
  bool flag(const char* k, int& v);
  bool text(const char* k, char* out, int cap);
  bool choice(const char* k, int& v, const Choice* ch, int n);
  bool pair(const char* k, float& a, float& b, float lo, float hi, const char* unit);         // one number or [front, rear]
  bool vec(const char* k, v3& v, float lo, float hi, const char* unit);                       // [x, y, z]; true if it changed
  bool numbers(const char* k, float* v, int& n, int most, float lo, float hi, const char* unit);        // [a, b, ...]
  bool curve(const char* k, float (*p)[2], int& n, int most, float loX, float hiX, float loY, float hiY, const char* unit);   // [[x, y], ...]
  int object(const char* k);                                                                  // node of an object, -1 none
  bool wants(int o) const { return o >= 0 || d.write || d.listen; }                           // whether to go through an object that is not in the file
  void finish();
 private:
  void list(const char* k, const char* kind, double lo, double hi, const char* unit, const Choice* c = nullptr, int n = 0);
  void value(float v, float lo, float hi, float scale);
};

// What the generator works out, open to changes from the "overrides" of the file. Each is called where its values are complete.
struct FrameKit; struct Overrides {
  const Spec& s; Model& m; Doc* d;
  Overrides(const Spec& s_, Model& m_) : s(s_), m(m_), d(s_.doc) {}
  void begin(); void end();
  void tires(); void suspension(); void steering(); void drive(PowertrainDef&); void aero(); void brakes(float perKg, float* heat); void frame(FrameKit&);
 private:
  int at(const char* group) const { return d->j.find(d->over, group); }
  const char* axle(int i, char out[8]) const;
};

}  // namespace sh
