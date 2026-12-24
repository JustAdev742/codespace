// Lists every field a vehicle file may have, by asking the reader itself: one line per field with its path, kind, range and unit.
// tools/schema.mjs turns the list into schema/vehicle.schema.json.
#include "../core/src/reader.h"
#include <cstdio>
#include <cstdlib>
#include <map>
#include <string>
#include <vector>
using namespace sh;

namespace {
Allocator heapAlloc() { return {[](size_t n, size_t a, void*) -> void* { return std::aligned_alloc(a, (n + a - 1) / a * a); }, [](void* p, void*) { std::free(p); }, nullptr}; }
std::map<std::string, std::string> found; std::vector<std::string> order;
void listen(void*, const char* path, const char* kind, double lo, double hi, const char* unit, const Choice* c, int n) {
  char b[200]; std::snprintf(b, sizeof b, "\t%s\t%g\t%g\t%s\t", kind, lo, hi, unit); std::string v = b; if (c) for (int i = 0; i < n; ++i) v += (i ? "|" : "") + std::string(c[i].name); else v += std::to_string(n);
  if (found.emplace(path, v).second) order.push_back(path);
}
void read(const std::string& js) {
  const Allocator al = heapAlloc(); Doc d(al); d.listen = listen; Spec s; char err[4096] = ""; ErrorList e{err, sizeof err}; Model m(al);
  if (!parseSpec(al, js.c_str(), js.size(), s, e, &d) || !generateModel(s, m, e)) { std::fprintf(stderr, "%s\n%s\n", js.c_str(), err); std::exit(1); }
}
}  // namespace

int main() {
  read("{}");
  for (const char* q : {"double-wishbone", "trailing-arm", "torsion-beam", "solid-links", "solid-leaf", "rigid", "multilink"}) read(std::string(R"({ "front": { "suspension": "macpherson" }, "rear": { "suspension": ")") + q + "\" } }");
  for (const char* q : {"double-wishbone", "multilink", "solid-leaf"}) read(std::string(R"({ "front": { "suspension": ")") + q + "\" } }");
  for (const char* q : {"manual", "automatic", "dual-clutch", "cvt"}) read(std::string(R"({ "drive": "awd", "gearbox": { "type": ")") + q + R"(" }, "differentials": { "front": "helical", "rear": "clutch" }, "engine": { "type": "petrol", "hybridPower": 60 } })");
  read(R"({ "engine": { "type": "electric" }, "differentials": { "front": "viscous" }, "hitch": { "type": "ball" } })"); read(R"({ "style": "motorcycle" })"); read(R"({ "style": "tracked" })");
  read(R"({ "style": "trailer", "drawbar": { "type": "ball", "x": 3.4, "z": 0.45, "load": 0.07 }, "axles": [ { "x": 0 }, { "x": -1.3 } ] })");
  read(R"({ "overrides": { "frame": { "members": { "dash-tunnel": { "remove": false } }, "add": [ { "from": "sillFront", "to": "roofMiddle", "tube": 0.04 } ] } } })");
  for (auto& p : order) std::printf("%s%s\n", p.c_str(), found[p].c_str());
}
