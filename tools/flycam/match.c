// Best and second-best SIFT dot products in both directions, two by two
// descriptors per step. Same strict comparisons and ascending index order as
// the JavaScript matcher, so the result is bit-identical. No libc.
#include <wasm_simd128.h>
typedef short i16;
typedef int i32;
typedef v128_t V;

static inline i32 total(V v) {
    v = wasm_i32x4_add(v, wasm_i32x4_shuffle(v, v, 2, 3, 0, 1));
    return wasm_i32x4_extract_lane(v, 0) + wasm_i32x4_extract_lane(v, 1);
}
static inline void keep(i32 *best, i32 *second, i32 *index, int k, i32 v, int other) {
    if (v > best[k]) {
        second[k] = best[k];
        best[k] = v;
        index[k] = other;
    } else if (v > second[k]) second[k] = v;
}

// a: n x 128, b: m x 128 descriptors widened to i16, n and m even (zero rows
// never win). out: best, second, index for a, then for b; the caller sets
// best and second to 0 and index to -1.
void match(const i16 *a, int n, const i16 *b, int m, i32 *out) {
    i32 *fb = out, *fs = fb + n, *fi = fs + n, *rb = fi + n, *rs = rb + m, *ri = rs + m;
    for (int i = 0; i < n; i += 2) {
        const i16 *x0 = a + i * 128, *x1 = x0 + 128;
        for (int j = 0; j < m; j += 2) {
            const i16 *y0 = b + j * 128, *y1 = y0 + 128;
            V s00 = wasm_i32x4_splat(0), s01 = s00, s10 = s00, s11 = s00;
            for (int k = 0; k < 128; k += 8) {
                V p = wasm_v128_load(x0 + k), q = wasm_v128_load(x1 + k);
                V u = wasm_v128_load(y0 + k), w = wasm_v128_load(y1 + k);
                s00 = wasm_i32x4_add(s00, wasm_i32x4_dot_i16x8(p, u));
                s01 = wasm_i32x4_add(s01, wasm_i32x4_dot_i16x8(p, w));
                s10 = wasm_i32x4_add(s10, wasm_i32x4_dot_i16x8(q, u));
                s11 = wasm_i32x4_add(s11, wasm_i32x4_dot_i16x8(q, w));
            }
            i32 v00 = total(s00), v01 = total(s01), v10 = total(s10), v11 = total(s11);
            keep(fb, fs, fi, i, v00, j);
            keep(rb, rs, ri, j, v00, i);
            keep(fb, fs, fi, i, v01, j + 1);
            keep(rb, rs, ri, j + 1, v01, i);
            keep(fb, fs, fi, i + 1, v10, j);
            keep(rb, rs, ri, j, v10, i + 1);
            keep(fb, fs, fi, i + 1, v11, j + 1);
            keep(rb, rs, ri, j + 1, v11, i + 1);
        }
    }
}
