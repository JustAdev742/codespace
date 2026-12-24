// Host-supplied allocation. The core never calls malloc itself and never
// allocates while stepping: every buffer is sized when an object is created.
#pragma once
#include <cstddef>
#include <new>
#include <type_traits>
#include <utility>
#include "mathx.h"

namespace sh {

struct Allocator {
  void* (*alloc)(size_t size, size_t align, void* user) = nullptr;
  void (*free)(void* ptr, void* user) = nullptr;
  void* user = nullptr;
  void* get(size_t n, size_t align = 16) const { return alloc(n ? n : 16, align, user); }
  void put(void* p) const { if (p) free(p, user); }
};

// Growable array for build-time data. Element types are trivially copyable.
template <class T> struct Array {
  static_assert(std::is_trivially_copyable_v<T>);
  const Allocator* al = nullptr;
  T* d = nullptr;
  int n = 0, cap = 0;
  Array() = default;
  explicit Array(const Allocator* a) : al(a) {}
  Array(const Array&) = delete;
  Array& operator=(const Array&) = delete;
  Array(Array&& o) noexcept { *this = std::move(o); }
  Array& operator=(Array&& o) noexcept {
    if (this != &o) { release(); al = o.al; d = o.d; n = o.n; cap = o.cap; o.d = nullptr; o.n = o.cap = 0; }
    return *this;
  }
  ~Array() { release(); }
  void release() { if (d) al->put(d); d = nullptr; n = cap = 0; }
  void reserve(int c) {
    if (c <= cap) return;
    int nc = maxi(c, maxi(8, cap * 2));
    T* nd = (T*)al->get(sizeof(T) * (size_t)nc, alignof(T) > 16 ? alignof(T) : 16);
    if (n) std::memcpy((void*)nd, (const void*)d, sizeof(T) * (size_t)n);
    if (d) al->put(d);
    d = nd; cap = nc;
  }
  void resize(int c) { reserve(c); for (int i = n; i < c; ++i) new (&d[i]) T(); n = c; }
  T& push(const T& v) { T tmp = v; reserve(n + 1); d[n] = tmp; return d[n++]; }
  void clear() { n = 0; }
  T& operator[](int i) { return d[i]; }
  const T& operator[](int i) const { return d[i]; }
  T* begin() { return d; }
  T* end() { return d + n; }
  const T* begin() const { return d; }
  const T* end() const { return d + n; }
};

// Bump allocator over one block. Vehicle state lives in a single block so that a
// snapshot is one memcpy.
struct Bump {
  char* base = nullptr; size_t size = 0, used = 0;
  template <class T> T* take(int n) {
    size_t a = alignof(T) > 16 ? alignof(T) : 16;
    used = (used + a - 1) & ~(a - 1);
    T* p = base ? (T*)(base + used) : nullptr;
    used += sizeof(T) * (size_t)(n > 0 ? n : 1);
    return p;
  }
};

template <class T, class... A> T* create(const Allocator& al, A&&... a) {
  return new (al.get(sizeof(T), alignof(T) > 16 ? alignof(T) : 16)) T(std::forward<A>(a)...);
}
template <class T> void destroy(const Allocator& al, T* p) { if (p) { p->~T(); al.put(p); } }

}  // namespace sh
