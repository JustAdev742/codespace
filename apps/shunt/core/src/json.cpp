#include "json.h"
#include <cstdio>

namespace sh {
namespace {
// Decimal digits with a power-of-ten scale; exact for the short numbers people write.
bool readNumber(const char*& s, const char* e, double& v) {
  bool neg = false; if (*s == '-') { neg = true; ++s; } else if (*s == '+') ++s;
  double m = 0; int ex = 0, dig = 0;
  while (s < e && *s >= '0' && *s <= '9') { m = m * 10 + (*s++ - '0'); ++dig; }
  if (s < e && *s == '.') { ++s; while (s < e && *s >= '0' && *s <= '9') { if (dig < 17) { m = m * 10 + (*s - '0'); --ex; } ++s; ++dig; } }
  if (!dig) return false;
  if (s < e && (*s == 'e' || *s == 'E')) { ++s; bool en = false; if (s < e && (*s == '-' || *s == '+')) en = *s++ == '-'; int x = 0; while (s < e && *s >= '0' && *s <= '9') x = x * 10 + (*s++ - '0'); ex += en ? -x : x; }
  double p = 1, b = 10; int a = ex < 0 ? -ex : ex; if (a > 300) a = 300;
  while (a) { if (a & 1) p *= b; b *= b; a >>= 1; }
  v = ex < 0 ? m / p : m * p; if (neg) v = -v; return true;
}
struct P {
  Json& j; const char *s, *e; int line = 1; int depth = 0;
  bool fail(const char* m) { if (!j.err[0]) std::snprintf(j.err, sizeof j.err, "line %d: %s", line, m); return false; }
  void ws() {
    while (s < e) {
      if (*s == '\n') { ++line; ++s; }
      else if (*s == ' ' || *s == '\t' || *s == '\r') ++s;
      else if (*s == '/' && s + 1 < e && s[1] == '/') { while (s < e && *s != '\n') ++s; }
      else if (*s == '/' && s + 1 < e && s[1] == '*') { s += 2; while (s + 1 < e && !(s[0] == '*' && s[1] == '/')) { if (*s == '\n') ++line; ++s; } s += 2; }
      else break;
    }
  }
  bool string(int& off) {
    if (s >= e || *s != '"') return fail("expected a string in double quotes");
    ++s; off = j.text.n;
    while (s < e && *s != '"') {
      char c = *s++;
      if (c == '\n') return fail("string is not closed");
      if (c == '\\' && s < e) { char q = *s++; c = q == 'n' ? '\n' : q == 't' ? '\t' : q; if (q == 'u') { s += 4 < e - s ? 4 : e - s; c = '?'; } }
      j.text.push(c);
    }
    if (s >= e) return fail("string is not closed");
    ++s; j.text.push('\0'); return true;
  }
  bool number(double& v) { return readNumber(s, e, v) || fail("expected a number"); }
  int value() {
    ws(); if (s >= e) { fail("file ends too early"); return -1; }
    if (++depth > 32) { fail("nested too deeply"); return -1; }
    int id = j.n.n; j.n.push({}); j.n[id].line = line;
    char c = *s; bool ok = true;
    if (c == '{' || c == '[') {
      bool obj = c == '{'; char close = obj ? '}' : ']'; ++s;
      j.n[id].type = obj ? Json::kObject : Json::kArray; int last = -1;
      for (;;) {
        ws(); if (s >= e) { fail(obj ? "missing }" : "missing ]"); return -1; }
        if (*s == close) { ++s; break; }
        int key = -1;
        if (obj) { if (!string(key)) return -1; ws(); if (s >= e || *s != ':') { fail("expected : after the name"); return -1; } ++s; }
        int ch = value(); if (ch < 0) return -1;
        j.n[ch].key = key; if (last < 0) j.n[id].child = ch; else j.n[last].next = ch;
        last = ch; ++j.n[id].count; ws();
        if (s < e && *s == ',') ++s; else if (s < e && *s != close) { fail("expected , or the end of the list"); return -1; }
      }
    } else if (c == '"') { j.n[id].type = Json::kString; int o; ok = string(o); j.n[id].str = o; }
    else if (c == 't' && e - s >= 4) { j.n[id].type = Json::kBool; j.n[id].num = 1; s += 4; }
    else if (c == 'f' && e - s >= 5) { j.n[id].type = Json::kBool; s += 5; }
    else if (c == 'n' && e - s >= 4) s += 4;
    else { double v = 0; ok = number(v); j.n[id].type = Json::kNumber; j.n[id].num = v; }
    --depth; return ok ? id : -1;
  }
};
}  // namespace

bool Json::parse(const char* s, size_t len) {
  n.clear(); text.clear(); err[0] = 0;
  P p{*this, s, s + len};
  if (p.value() < 0) return false;
  p.ws(); if (p.s < p.e) return p.fail("unexpected text after the end");
  return true;
}
bool Json::number(const char* t, double& v) { const char* e = t + std::strlen(t); return readNumber(t, e, v) && t == e; }
int Json::find(int obj, const char* key) const {
  if (obj < 0 || n[obj].type != kObject) return -1;
  for (int c = n[obj].child; c >= 0; c = n[c].next) if (!std::strcmp(str(n[c].key), key)) return c;
  return -1;
}
int editDistance(const char* a, const char* b) {
  int la = mini((int)std::strlen(a), 30), lb = mini((int)std::strlen(b), 30), d[32];
  for (int j = 0; j <= lb; ++j) d[j] = j;
  for (int i = 1; i <= la; ++i) {
    int prev = d[0]; d[0] = i;
    for (int j = 1; j <= lb; ++j) {
      auto low = [](char c) { return c >= 'A' && c <= 'Z' ? c + 32 : c; };
      int cur = d[j]; d[j] = mini(mini(d[j] + 1, d[j - 1] + 1), prev + (low(a[i - 1]) != low(b[j - 1]))); prev = cur;
    }
  }
  return d[lb];
}
}  // namespace sh
