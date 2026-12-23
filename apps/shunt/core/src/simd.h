// 4-wide float SIMD with bit-identical results on SSE4.1, NEON and WASM SIMD128.
//
// Determinism rules followed here:
//  * only IEEE-exact operations (add, sub, mul, div, sqrt) - no reciprocal or
//    rsqrt estimates, no fused multiply-add, no relaxed SIMD;
//  * min(a,b) is defined as (a < b ? a : b) on every target;
//  * horizontal sums use one fixed association: (x0 + x2) + (x1 + x3).
#pragma once
#include <cstdint>
#include <cmath>
#include <cstring>

#if defined(__wasm_simd128__)
  #include <wasm_simd128.h>
  #define SH_SIMD_WASM 1
#elif defined(__SSE4_1__) || defined(__AVX__) || (defined(_MSC_VER) && defined(_M_X64))
  #include <smmintrin.h>
  #define SH_SIMD_SSE 1
#elif defined(__aarch64__) || defined(_M_ARM64)
  #include <arm_neon.h>
  #define SH_SIMD_NEON 1
#else
  #define SH_SIMD_SCALAR 1
#endif

#if defined(_MSC_VER) && !defined(__clang__)
  #define SH_INLINE __forceinline
  #pragma fp_contract(off)
#else
  #define SH_INLINE inline __attribute__((always_inline))
#endif

namespace sh {

struct f4 {
#if SH_SIMD_WASM
  v128_t v;
#elif SH_SIMD_SSE
  __m128 v;
#elif SH_SIMD_NEON
  float32x4_t v;
#else
  float v[4];
#endif
};

#if SH_SIMD_WASM
SH_INLINE f4 load4(const float* p) { return {wasm_v128_load(p)}; }
SH_INLINE void store4(float* p, f4 a) { wasm_v128_store(p, a.v); }
SH_INLINE f4 splat(float x) { return {wasm_f32x4_splat(x)}; }
SH_INLINE f4 set4(float a, float b, float c, float d) { return {wasm_f32x4_make(a, b, c, d)}; }
SH_INLINE f4 operator+(f4 a, f4 b) { return {wasm_f32x4_add(a.v, b.v)}; }
SH_INLINE f4 operator-(f4 a, f4 b) { return {wasm_f32x4_sub(a.v, b.v)}; }
SH_INLINE f4 operator*(f4 a, f4 b) { return {wasm_f32x4_mul(a.v, b.v)}; }
SH_INLINE f4 operator/(f4 a, f4 b) { return {wasm_f32x4_div(a.v, b.v)}; }
SH_INLINE f4 sqrt4(f4 a) { return {wasm_f32x4_sqrt(a.v)}; }
SH_INLINE f4 min4(f4 a, f4 b) { return {wasm_f32x4_pmin(b.v, a.v)}; }  // a<b?a:b
SH_INLINE f4 max4(f4 a, f4 b) { return {wasm_f32x4_pmax(b.v, a.v)}; }  // a>b?a:b
SH_INLINE f4 lt(f4 a, f4 b) { return {wasm_f32x4_lt(a.v, b.v)}; }
SH_INLINE f4 le(f4 a, f4 b) { return {wasm_f32x4_le(a.v, b.v)}; }
SH_INLINE f4 and4(f4 a, f4 b) { return {wasm_v128_and(a.v, b.v)}; }
SH_INLINE f4 or4(f4 a, f4 b) { return {wasm_v128_or(a.v, b.v)}; }
SH_INLINE f4 xor4(f4 a, f4 b) { return {wasm_v128_xor(a.v, b.v)}; }
SH_INLINE f4 andnot4(f4 mask, f4 a) { return {wasm_v128_andnot(a.v, mask.v)}; }  // ~mask & a
SH_INLINE f4 select4(f4 mask, f4 a, f4 b) { return {wasm_v128_bitselect(a.v, b.v, mask.v)}; }
SH_INLINE int movemask(f4 a) { return (int)wasm_i32x4_bitmask(a.v); }
template <int A, int B, int C, int D> SH_INLINE f4 shuffle4(f4 a, f4 b) {
  return {wasm_i32x4_shuffle(a.v, b.v, A, B, 4 + C, 4 + D)};
}
#elif SH_SIMD_SSE
SH_INLINE f4 load4(const float* p) { return {_mm_loadu_ps(p)}; }
SH_INLINE void store4(float* p, f4 a) { _mm_storeu_ps(p, a.v); }
SH_INLINE f4 splat(float x) { return {_mm_set1_ps(x)}; }
SH_INLINE f4 set4(float a, float b, float c, float d) { return {_mm_setr_ps(a, b, c, d)}; }
SH_INLINE f4 operator+(f4 a, f4 b) { return {_mm_add_ps(a.v, b.v)}; }
SH_INLINE f4 operator-(f4 a, f4 b) { return {_mm_sub_ps(a.v, b.v)}; }
SH_INLINE f4 operator*(f4 a, f4 b) { return {_mm_mul_ps(a.v, b.v)}; }
SH_INLINE f4 operator/(f4 a, f4 b) { return {_mm_div_ps(a.v, b.v)}; }
SH_INLINE f4 sqrt4(f4 a) { return {_mm_sqrt_ps(a.v)}; }
SH_INLINE f4 min4(f4 a, f4 b) { return {_mm_min_ps(a.v, b.v)}; }
SH_INLINE f4 max4(f4 a, f4 b) { return {_mm_max_ps(a.v, b.v)}; }
SH_INLINE f4 lt(f4 a, f4 b) { return {_mm_cmplt_ps(a.v, b.v)}; }
SH_INLINE f4 le(f4 a, f4 b) { return {_mm_cmple_ps(a.v, b.v)}; }
SH_INLINE f4 and4(f4 a, f4 b) { return {_mm_and_ps(a.v, b.v)}; }
SH_INLINE f4 or4(f4 a, f4 b) { return {_mm_or_ps(a.v, b.v)}; }
SH_INLINE f4 xor4(f4 a, f4 b) { return {_mm_xor_ps(a.v, b.v)}; }
SH_INLINE f4 andnot4(f4 mask, f4 a) { return {_mm_andnot_ps(mask.v, a.v)}; }
SH_INLINE f4 select4(f4 mask, f4 a, f4 b) { return {_mm_blendv_ps(b.v, a.v, mask.v)}; }
SH_INLINE int movemask(f4 a) { return _mm_movemask_ps(a.v); }
template <int A, int B, int C, int D> SH_INLINE f4 shuffle4(f4 a, f4 b) {
  return {_mm_shuffle_ps(a.v, b.v, _MM_SHUFFLE(D, C, B, A))};
}
#elif SH_SIMD_NEON
SH_INLINE f4 load4(const float* p) { return {vld1q_f32(p)}; }
SH_INLINE void store4(float* p, f4 a) { vst1q_f32(p, a.v); }
SH_INLINE f4 splat(float x) { return {vdupq_n_f32(x)}; }
SH_INLINE f4 set4(float a, float b, float c, float d) { float t[4] = {a, b, c, d}; return {vld1q_f32(t)}; }
SH_INLINE f4 operator+(f4 a, f4 b) { return {vaddq_f32(a.v, b.v)}; }
SH_INLINE f4 operator-(f4 a, f4 b) { return {vsubq_f32(a.v, b.v)}; }
SH_INLINE f4 operator*(f4 a, f4 b) { return {vmulq_f32(a.v, b.v)}; }
SH_INLINE f4 operator/(f4 a, f4 b) { return {vdivq_f32(a.v, b.v)}; }
SH_INLINE f4 sqrt4(f4 a) { return {vsqrtq_f32(a.v)}; }
SH_INLINE f4 min4(f4 a, f4 b) { return {vbslq_f32(vcltq_f32(a.v, b.v), a.v, b.v)}; }
SH_INLINE f4 max4(f4 a, f4 b) { return {vbslq_f32(vcgtq_f32(a.v, b.v), a.v, b.v)}; }
SH_INLINE f4 lt(f4 a, f4 b) { return {vreinterpretq_f32_u32(vcltq_f32(a.v, b.v))}; }
SH_INLINE f4 le(f4 a, f4 b) { return {vreinterpretq_f32_u32(vcleq_f32(a.v, b.v))}; }
#define SH_U(x) vreinterpretq_u32_f32(x)
#define SH_F(x) vreinterpretq_f32_u32(x)
SH_INLINE f4 and4(f4 a, f4 b) { return {SH_F(vandq_u32(SH_U(a.v), SH_U(b.v)))}; }
SH_INLINE f4 or4(f4 a, f4 b) { return {SH_F(vorrq_u32(SH_U(a.v), SH_U(b.v)))}; }
SH_INLINE f4 xor4(f4 a, f4 b) { return {SH_F(veorq_u32(SH_U(a.v), SH_U(b.v)))}; }
SH_INLINE f4 andnot4(f4 mask, f4 a) { return {SH_F(vbicq_u32(SH_U(a.v), SH_U(mask.v)))}; }
SH_INLINE f4 select4(f4 mask, f4 a, f4 b) { return {vbslq_f32(SH_U(mask.v), a.v, b.v)}; }
SH_INLINE int movemask(f4 a) {
  static const int32_t sh[4] = {0, 1, 2, 3};
  return (int)vaddvq_u32(vshlq_u32(vshrq_n_u32(SH_U(a.v), 31), vld1q_s32(sh)));
}
template <int A, int B, int C, int D> SH_INLINE f4 shuffle4(f4 a, f4 b) {
  float32x4_t r = vdupq_n_f32(vgetq_lane_f32(a.v, A));
  r = vsetq_lane_f32(vgetq_lane_f32(a.v, B), r, 1);
  r = vsetq_lane_f32(vgetq_lane_f32(b.v, C), r, 2);
  r = vsetq_lane_f32(vgetq_lane_f32(b.v, D), r, 3);
  return {r};
}
#else
#define SH_EACH(expr) f4 r; for (int i = 0; i < 4; ++i) r.v[i] = (expr); return r
SH_INLINE uint32_t bits(float f) { uint32_t u; std::memcpy(&u, &f, 4); return u; }
SH_INLINE float unbits(uint32_t u) { float f; std::memcpy(&f, &u, 4); return f; }
SH_INLINE f4 load4(const float* p) { SH_EACH(p[i]); }
SH_INLINE void store4(float* p, f4 a) { for (int i = 0; i < 4; ++i) p[i] = a.v[i]; }
SH_INLINE f4 splat(float x) { SH_EACH(x); }
SH_INLINE f4 set4(float a, float b, float c, float d) { return {{a, b, c, d}}; }
SH_INLINE f4 operator+(f4 a, f4 b) { SH_EACH(a.v[i] + b.v[i]); }
SH_INLINE f4 operator-(f4 a, f4 b) { SH_EACH(a.v[i] - b.v[i]); }
SH_INLINE f4 operator*(f4 a, f4 b) { SH_EACH(a.v[i] * b.v[i]); }
SH_INLINE f4 operator/(f4 a, f4 b) { SH_EACH(a.v[i] / b.v[i]); }
SH_INLINE f4 sqrt4(f4 a) { SH_EACH(std::sqrt(a.v[i])); }
SH_INLINE f4 min4(f4 a, f4 b) { SH_EACH(a.v[i] < b.v[i] ? a.v[i] : b.v[i]); }
SH_INLINE f4 max4(f4 a, f4 b) { SH_EACH(a.v[i] > b.v[i] ? a.v[i] : b.v[i]); }
SH_INLINE f4 lt(f4 a, f4 b) { SH_EACH(unbits(a.v[i] < b.v[i] ? ~0u : 0u)); }
SH_INLINE f4 le(f4 a, f4 b) { SH_EACH(unbits(a.v[i] <= b.v[i] ? ~0u : 0u)); }
SH_INLINE f4 and4(f4 a, f4 b) { SH_EACH(unbits(bits(a.v[i]) & bits(b.v[i]))); }
SH_INLINE f4 or4(f4 a, f4 b) { SH_EACH(unbits(bits(a.v[i]) | bits(b.v[i]))); }
SH_INLINE f4 xor4(f4 a, f4 b) { SH_EACH(unbits(bits(a.v[i]) ^ bits(b.v[i]))); }
SH_INLINE f4 andnot4(f4 m, f4 a) { SH_EACH(unbits(~bits(m.v[i]) & bits(a.v[i]))); }
SH_INLINE f4 select4(f4 m, f4 a, f4 b) { SH_EACH((bits(m.v[i]) >> 31) ? a.v[i] : b.v[i]); }
SH_INLINE int movemask(f4 a) { int r = 0; for (int i = 0; i < 4; ++i) r |= (int)(bits(a.v[i]) >> 31) << i; return r; }
template <int A, int B, int C, int D> SH_INLINE f4 shuffle4(f4 a, f4 b) { return {{a.v[A], a.v[B], b.v[C], b.v[D]}}; }
#endif

SH_INLINE f4 zero4() { return splat(0.0f); }
SH_INLINE f4 gt(f4 a, f4 b) { return lt(b, a); }
SH_INLINE f4 ge(f4 a, f4 b) { return le(b, a); }
SH_INLINE f4 operator-(f4 a) { return xor4(a, splat(-0.0f)); }
SH_INLINE f4 abs4(f4 a) { return andnot4(splat(-0.0f), a); }
SH_INLINE f4 clamp4(f4 x, f4 lo, f4 hi) { return min4(max4(x, lo), hi); }
SH_INLINE f4& operator+=(f4& a, f4 b) { a = a + b; return a; }
SH_INLINE f4& operator-=(f4& a, f4 b) { a = a - b; return a; }
SH_INLINE f4& operator*=(f4& a, f4 b) { a = a * b; return a; }
SH_INLINE float hsum(f4 a) { float t[4]; store4(t, a); return (t[0] + t[2]) + (t[1] + t[3]); }
SH_INLINE bool any(f4 mask) { return movemask(mask) != 0; }

SH_INLINE void transpose4(f4& a, f4& b, f4& c, f4& d) {
  f4 t0 = shuffle4<0, 1, 0, 1>(a, b), t1 = shuffle4<2, 3, 2, 3>(a, b);
  f4 t2 = shuffle4<0, 1, 0, 1>(c, d), t3 = shuffle4<2, 3, 2, 3>(c, d);
  a = shuffle4<0, 2, 0, 2>(t0, t2);
  b = shuffle4<1, 3, 1, 3>(t0, t2);
  c = shuffle4<0, 2, 0, 2>(t1, t3);
  d = shuffle4<1, 3, 1, 3>(t1, t3);
}

// Structure-of-arrays 3-vector: four vectors side by side.
struct f4v3 { f4 x, y, z; };
SH_INLINE f4v3 operator+(f4v3 a, f4v3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
SH_INLINE f4v3 operator-(f4v3 a, f4v3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
SH_INLINE f4v3 operator*(f4v3 a, f4 s) { return {a.x * s, a.y * s, a.z * s}; }
SH_INLINE f4 dot(f4v3 a, f4v3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
SH_INLINE f4v3 cross(f4v3 a, f4v3 b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}

}  // namespace sh
