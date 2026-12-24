#include "test.h"
#include <chrono>
#include <cstdlib>
#include <cstring>

static std::vector<TestCase>* g_list;
std::vector<TestCase>& testList() { static std::vector<TestCase> l; g_list = &l; return l; }
static int g_fails, g_testFails;
static const TestCase* g_cur;
static FILE* g_json;

void testFail(const char* file, int line, const std::string& msg) {
  ++g_testFails;
  if (g_testFails <= 20) std::printf("    FAIL %s:%d: %s\n", file, line, msg.c_str());
}
void testMetric(const char* file, int line, const char* name, double v, double lo, double hi, const char* unit) {
  bool ok = v >= lo && v <= hi;
  std::printf("    %-46s %12.6g %-8s [%g, %g]%s\n", name, v, unit, lo, hi, ok ? "" : "  <-- OUT OF RANGE");
  if (g_json) std::fprintf(g_json, "{\"test\":\"%s.%s\",\"metric\":\"%s\",\"value\":%.9g,\"lo\":%g,\"hi\":%g,\"unit\":\"%s\",\"pass\":%s}\n",
                           g_cur->group, g_cur->name, name, v, lo, hi, unit, ok ? "true" : "false");
  if (!ok) { ++g_testFails; std::printf("    at %s:%d\n", file, line); }
}
void testInfo(const char* name, double v, const char* unit) {
  std::printf("    %-46s %12.6g %-8s\n", name, v, unit);
  if (g_json) std::fprintf(g_json, "{\"test\":\"%s.%s\",\"metric\":\"%s\",\"value\":%.9g,\"unit\":\"%s\"}\n", g_cur->group, g_cur->name, name, v, unit);
}

// usage: shunt_tests [filter] [--shard i/n] [--json file] [--list]
int main(int argc, char** argv) {
  const char* filter = nullptr; int shard = 0, shards = 1; bool list = false;
  for (int i = 1; i < argc; ++i) {
    if (!std::strcmp(argv[i], "--shard") && i + 1 < argc) std::sscanf(argv[++i], "%d/%d", &shard, &shards);
    else if (!std::strcmp(argv[i], "--json") && i + 1 < argc) g_json = std::fopen(argv[++i], "w");
    else if (!std::strcmp(argv[i], "--list")) list = true;
    else filter = argv[i];
  }
  int run = 0, idx = 0;
  for (auto& t : testList()) {
    std::string full = std::string(t.group) + "." + t.name;
    if (filter && full.find(filter) == std::string::npos) continue;
    if (list) { std::printf("%s\n", full.c_str()); continue; }
    if (idx++ % shards != shard) continue;
    g_cur = &t; g_testFails = 0;
    std::printf("[ run  ] %s\n", full.c_str()); std::fflush(stdout);
    auto t0 = std::chrono::steady_clock::now();
    t.fn();
    double s = std::chrono::duration<double>(std::chrono::steady_clock::now() - t0).count();
    std::printf("[ %s ] %s (%.2f s)\n", g_testFails ? "FAIL" : " ok ", full.c_str(), s); std::fflush(stdout);
    ++run; if (g_testFails) ++g_fails;
  }
  if (!list) std::printf("%d run, %d failed\n", run, g_fails);
  if (g_json) std::fclose(g_json);
  return g_fails ? 1 : 0;
}
