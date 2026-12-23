// Tiny test harness: self-registering tests, sharding for parallel runs, and
// "metrics" (measured values with their allowed range) written as JSON lines so
// docs and the scorecard quote what was measured, not what was hoped for.
#pragma once
#include <cmath>
#include <cstdio>
#include <functional>
#include <string>
#include <vector>

struct TestCase { const char* group; const char* name; void (*fn)(); };
std::vector<TestCase>& testList();
struct TestReg { TestReg(const char* g, const char* n, void (*f)()) { testList().push_back({g, n, f}); } };

void testFail(const char* file, int line, const std::string& msg);
// Records a measured value and fails the test if it leaves [lo, hi].
void testMetric(const char* file, int line, const char* name, double value, double lo, double hi, const char* unit);
void testInfo(const char* name, double value, const char* unit);

#define TEST(group, name)                                   \
  static void t_##group##_##name();                         \
  static TestReg r_##group##_##name(#group, #name, t_##group##_##name); \
  static void t_##group##_##name()
#define CHECK(c) do { if (!(c)) testFail(__FILE__, __LINE__, #c); } while (0)
#define CHECK_NEAR(a, b, tol) do { double _a = (a), _b = (b); if (!(std::fabs(_a - _b) <= (tol))) { \
  char _m[256]; std::snprintf(_m, sizeof _m, "%s = %g, expected %g +- %g", #a, _a, _b, (double)(tol)); testFail(__FILE__, __LINE__, _m); } } while (0)
#define METRIC(name, value, lo, hi, unit) testMetric(__FILE__, __LINE__, name, value, lo, hi, unit)
#define INFO(name, value, unit) testInfo(name, value, unit)
