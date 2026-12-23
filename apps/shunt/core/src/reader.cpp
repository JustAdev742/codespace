#include "reader.h"
#include <cstdarg>
#include <cstdio>

namespace sh {

// ---- writing
void Doc::put(const char* s) { for (; *s; ++s) { if (len + 1 < cap) { out[len] = *s; out[len + 1] = 0; } ++len; column = *s == '\n' ? 0 : column + 1; } }
void Doc::item(const char* k) {
  if (!empty) put(","); empty = false;
  if (column > 118) { put("\n"); for (int i = 0; i < depth; ++i) put("  "); } else put(" ");
  if (k) { put("\""); put(k); put("\": "); }
}
void Doc::open(const char* k) {
  if (k) { if (!empty) put(","); put("\n"); for (int i = 0; i < depth; ++i) put("  "); put("\""); put(k); put("\": "); }
  put("{"); ++depth; empty = true;
}
void Doc::close() { put(" }"); --depth; empty = false; }
void Doc::number(double v, bool (*same)(double, const void*), const void* ctx) {
  char b[40]; const double a = v < 0 ? -v : v; const bool plain = v == 0 || (a >= 1e-4 && a < 1e9); int lead = 0; for (double x = a; x >= 10; x /= 10) ++lead; for (double x = a; x > 0 && x < 1; x *= 10) --lead;
  for (int p = 1; p <= 17; ++p) {
    if (plain) std::snprintf(b, sizeof b, "%.*f", p - 1 - lead > 0 ? p - 1 - lead : 0, v); else std::snprintf(b, sizeof b, "%.*g", p, v);
    double x; if (Json::number(b, x) && same(x, ctx)) break;
  }
  put(b);
}

// ---- reading
Reader::Reader(Doc& d_, int o, const char* p, const char* key, bool q) : d(d_), j(d_.j), e(q ? mute : *d_.e), obj(o), quiet(q) {
  std::snprintf(path, sizeof path, "%s%s%s", p, p[0] && key ? "." : "", key ? key : ""); if (d.write && !quiet) d.open(key);
}
void Reader::list(const char* k, const char* kind, double lo, double hi, const char* unit, const Choice* c, int n) {
  if (!d.listen || quiet) return; char full[128]; std::snprintf(full, sizeof full, "%s%s%s", path, dot(), k); d.listen(d.user, full, kind, lo, hi, unit, c, n);
}
void Reader::value(float v, float lo, float hi, float scale) {
  struct Ctx { float v, scale, lo, hi; } c{v, scale, lo, hi};
  d.number((double)v / scale, [](double x, const void* p) { const Ctx& q = *(const Ctx*)p; return (float)(x * q.scale) == q.v && x >= q.lo && x <= q.hi; }, &c);
}
bool Reader::num(const char* k, float& v, float lo, float hi, const char* unit, float scale) {
  bool given = false; const int c = get(k); list(k, "number", lo, hi, unit);
  if (c >= 0) {
    if (j.n[c].type != Json::kNumber) e.add("%s%s%s: expected a number in %s (line %d)", path, dot(), k, unit, j.n[c].line);
    else if (const double x = j.n[c].num; !(x >= lo && x <= hi)) e.add("%s%s%s: %g %s is outside the usable range %g to %g (line %d)", path, dot(), k, x, unit, lo, hi, j.n[c].line);
    else { v = (float)(x * scale); given = true; }
  }
  if (d.write && !quiet && (double)v / scale >= lo * (1 - 1e-6) - 1e-9 && (double)v / scale <= hi * (1 + 1e-6)) { d.item(k); value(v, lo, hi, scale); }    // a value outside means: worked out later
  return given;
}
bool Reader::flag(const char* k, int& v) {
  bool given = false; const int c = get(k); list(k, "boolean", 0, 1, "");
  if (c >= 0) { if (j.n[c].type != Json::kBool) e.add("%s%s%s: expected true or false (line %d)", path, dot(), k, j.n[c].line); else { v = j.n[c].num != 0; given = true; } }
  if (d.write && !quiet) { d.item(k); d.put(v ? "true" : "false"); } return given;
}
bool Reader::text(const char* k, char* out, int cap) {
  bool given = false; const int c = get(k); list(k, "string", 0, cap - 1, "");
  if (c >= 0) { if (j.n[c].type != Json::kString) e.add("%s%s%s: expected text in quotes (line %d)", path, dot(), k, j.n[c].line); else { std::snprintf(out, (size_t)cap, "%s", j.str(j.n[c].str)); given = true; } }
  if (d.write && !quiet) { d.item(k); d.put("\""); for (const char* q = out; *q; ++q) { const char two[3] = {'\\', *q == '\n' ? 'n' : *q, 0}, one[2] = {*q, 0}; d.put(*q == '"' || *q == '\\' || *q == '\n' ? two : one); } d.put("\""); }
  return given;
}
bool Reader::choice(const char* k, int& v, const Choice* ch, int n) {
  bool given = false; const int c = get(k); list(k, "choice", 0, 0, "", ch, n);
  if (c >= 0) {
    const char* s = j.n[c].type == Json::kString ? j.str(j.n[c].str) : "";
    for (int i = 0; i < n; ++i) if (!std::strcmp(s, ch[i].name)) { v = ch[i].value; given = true; break; }
    if (!given) {
      int best = 0, bd = 99; char all[256]; int l = 0;
      for (int i = 0; i < n; ++i) { const int q = editDistance(s, ch[i].name); if (q < bd) { bd = q; best = i; } if (l < 230) l += std::snprintf(all + l, sizeof all - (size_t)l, "%s%s", i ? ", " : "", ch[i].name); }
      if (bd <= 3 && s[0]) e.add("%s%s%s: \"%s\" is not known, did you mean \"%s\"? (line %d)", path, dot(), k, s, ch[best].name, j.n[c].line);
      else e.add("%s%s%s: \"%s\" is not known; use one of: %s (line %d)", path, dot(), k, s, all, j.n[c].line);
    }
  }
  if (d.write && !quiet) for (int i = 0; i < n; ++i) if (ch[i].value == v) { d.item(k); d.put("\""); d.put(ch[i].name); d.put("\""); break; }
  return given;
}
bool Reader::pair(const char* k, float& a, float& b, float lo, float hi, const char* unit) {
  bool given = false; const int c = get(k); list(k, "pair", lo, hi, unit);
  if (c >= 0) {
    double p = 0, q = 0; bool ok = j.n[c].type == Json::kNumber; if (ok) p = q = j.n[c].num;
    else if (j.n[c].type == Json::kArray && j.n[c].count == 2) { const int x = j.n[c].child, y = j.n[x].next; ok = j.n[x].type == Json::kNumber && j.n[y].type == Json::kNumber; p = j.n[x].num; q = j.n[y].num; }
    if (!ok) e.add("%s%s%s: expected one number or [front, rear] in %s (line %d)", path, dot(), k, unit, j.n[c].line);
    else if (!(p >= lo && p <= hi && q >= lo && q <= hi)) e.add("%s%s%s: values must be between %g and %g %s (line %d)", path, dot(), k, lo, hi, unit, j.n[c].line);
    else { a = (float)p; b = (float)q; given = true; }
  }
  if (d.write && !quiet) { d.item(k); d.put("["); value(a, lo, hi, 1); d.put(", "); value(b, lo, hi, 1); d.put("]"); } return given;
}
bool Reader::vec(const char* k, v3& v, float lo, float hi, const char* unit) {
  bool changed = false; const int c = get(k); list(k, "vector", lo, hi, unit);
  if (c >= 0) {
    float x[3]; int i = 0; bool ok = j.n[c].type == Json::kArray && j.n[c].count == 3;
    if (ok) for (int q = j.n[c].child; q >= 0; q = j.n[q].next) { ok = ok && j.n[q].type == Json::kNumber && j.n[q].num >= lo && j.n[q].num <= hi; x[i++] = (float)j.n[q].num; }
    if (!ok) e.add("%s%s%s: expected [x, y, z], each between %g and %g %s (line %d)", path, dot(), k, lo, hi, unit, j.n[c].line);
    else if (x[0] != v.x || x[1] != v.y || x[2] != v.z) { v = {x[0], x[1], x[2]}; changed = true; }
  }
  if (d.write && !quiet) { d.item(k); d.put("["); value(v.x, lo, hi, 1); d.put(", "); value(v.y, lo, hi, 1); d.put(", "); value(v.z, lo, hi, 1); d.put("]"); } return changed;
}
bool Reader::numbers(const char* k, float* v, int& n, int most, float lo, float hi, const char* unit) {
  bool given = false; const int c = get(k); list(k, "list", lo, hi, unit, nullptr, most);
  if (c >= 0) {
    bool ok = j.n[c].type == Json::kArray && j.n[c].count >= 1 && j.n[c].count <= most;
    if (ok) for (int q = j.n[c].child; q >= 0; q = j.n[q].next) ok = ok && j.n[q].type == Json::kNumber && j.n[q].num >= lo && j.n[q].num <= hi;
    if (!ok) e.add("%s%s%s: expected a list of 1 to %d numbers between %g and %g %s (line %d)", path, dot(), k, most, lo, hi, unit, j.n[c].line);
    else { n = 0; for (int q = j.n[c].child; q >= 0; q = j.n[q].next) v[n++] = (float)j.n[q].num; given = true; }
  }
  if (d.write && !quiet && n > 0) { d.item(k); d.put("["); for (int i = 0; i < n; ++i) { if (i) d.put(", "); value(v[i], lo, hi, 1); } d.put("]"); } return given;
}
bool Reader::curve(const char* k, float (*p)[2], int& n, int most, float loX, float hiX, float loY, float hiY, const char* unit) {
  bool given = false; const int c = get(k); list(k, "curve", loY, hiY, unit, nullptr, most);
  if (c >= 0) {
    bool ok = j.n[c].type == Json::kArray && j.n[c].count >= 2 && j.n[c].count <= most; float last = 0; int i = 0, way = 0;
    if (ok) for (int q = j.n[c].child; q >= 0; q = j.n[q].next, ++i) {
      const int x = j.n[q].child, y = x >= 0 ? j.n[x].next : -1; ok = ok && j.n[q].type == Json::kArray && j.n[q].count == 2 && j.n[x].type == Json::kNumber && j.n[y].type == Json::kNumber; if (!ok) break;
      const float X = (float)j.n[x].num, Y = (float)j.n[y].num; if (i == 1) way = X > last ? 1 : -1; ok = X >= loX && X <= hiX && Y >= loY && Y <= hiY && (i == 0 || (X - last) * way > 0); last = X;
    }
    if (!ok) e.add("%s%s%s: expected 2 to %d points [x, y] in %s, x from %g to %g in order, y from %g to %g (line %d)", path, dot(), k, most, unit, loX, hiX, loY, hiY, j.n[c].line);
    else { n = 0; for (int q = j.n[c].child; q >= 0; q = j.n[q].next) { p[n][0] = (float)j.n[j.n[q].child].num; p[n++][1] = (float)j.n[j.n[j.n[q].child].next].num; } given = true; }
  }
  if (d.write && !quiet && n > 0) { d.item(k); d.put("["); for (int i = 0; i < n; ++i) { d.put(i ? ", [" : "["); value(p[i][0], loX, hiX, 1); d.put(", "); value(p[i][1], loY, hiY, 1); d.put("]"); } d.put("]"); } return given;
}
int Reader::object(const char* k) {
  const int c = get(k); if (c >= 0 && j.n[c].type != Json::kObject) { e.add("%s%s%s: expected an object { } (line %d)", path, dot(), k, j.n[c].line); return -1; } return c;
}
void Reader::finish() {
  if (d.write && !quiet) d.close();
  if (obj >= 0 && !quiet) for (int c = j.n[obj].child; c >= 0; c = j.n[c].next) if (!j.n[c].used) {
    const char* k = j.str(j.n[c].key); if (k[0] == '$' || !std::strcmp(k, "comment")) continue;
    int best = -1, bd = 99; for (int i = 0; i < ns; ++i) { const int q = editDistance(k, seen[i]); if (q < bd) { bd = q; best = i; } }
    if (best >= 0 && bd <= 3) e.add("%s%s%s: unknown field, did you mean \"%s\"? (line %d)", path, dot(), k, seen[best], j.n[c].line);
    else e.add("%s%s%s: unknown field (line %d); see schema/vehicle.schema.json", path, dot(), k, j.n[c].line);
  }
}

}  // namespace sh
