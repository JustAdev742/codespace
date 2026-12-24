// Minimal JSON reader for vehicle files. Accepts // and /* */ comments and
// trailing commas, reports line and column, never throws.
#pragma once
#include "mem.h"

namespace sh {

struct Json {
  enum Type : uint8_t { kNull, kBool, kNumber, kString, kArray, kObject };
  struct Node { Type type = kNull; double num = 0; int key = -1, str = -1; int child = -1, next = -1; int count = 0; int line = 0; bool used = false; };
  Allocator al;
  Array<Node> n; Array<char> text;     // strings are zero-terminated offsets into text
  char err[160] = "";
  explicit Json(const Allocator& a) : al(a), n(&al), text(&al) {}
  bool parse(const char* s, size_t len);
  const char* str(int off) const { return off < 0 ? "" : &text[off]; }
  int find(int obj, const char* key) const;   // child index or -1
  static bool number(const char* text, double& v);   // reads text the way parse() does
};
// Edit distance for "did you mean" hints.
int editDistance(const char* a, const char* b);

}  // namespace sh
