// Integer Census + luminance stereo, eight disparities at adjacent pixels
// evaluated together. No libc, shared memory or platform-specific imports.
#include <wasm_simd128.h>
typedef unsigned short u16;
typedef unsigned int u32;
typedef v128_t V;
#define load(p) wasm_v128_load(p)
#define store(p, x) wasm_v128_store(p, x)
#define add(a, b) wasm_i16x8_add(a, b)
#define splat(x) wasm_i16x8_splat(x)
#define select(a, b, mask) wasm_v128_bitselect(a, b, mask)

static inline V cost4(const u32 *left, const u32 *right) {
    V a = load(left), b = load(right);
    V difference = wasm_u32x4_shr(wasm_v128_xor(a,b),8);
    V count = wasm_u32x4_extadd_pairwise_u16x8(
        wasm_u16x8_extadd_pairwise_u8x16(wasm_i8x16_popcnt(difference)));
    V mask = wasm_i32x4_splat(255);
    V delta = wasm_i32x4_abs(wasm_i32x4_sub(wasm_v128_and(a,mask),wasm_v128_and(b,mask)));
    V gray = wasm_u32x4_min(wasm_u32x4_shr(delta,2),wasm_i32x4_splat(12));
    return select(wasm_i32x4_add(count,gray),wasm_i32x4_splat(42),
                  wasm_i32x4_ne(wasm_u32x4_min(a,b),wasm_i32x4_splat(0)));
}

// Two halo rows on each side. Caller initializes all minima to 65535,
// indices to zero and reserves eight extra lanes per plane for tail loads.
void sweep(const u32 *left, const u32 *right, u16 *out, int w, int h, int lo, int hi) {
    int stride = w*h + 8;
    u16 *next = out+stride, *minus = next+stride, *plus = minus+stride;
    u16 *win = plus+stride, *reverse = win+stride, *prev = reverse+stride;
    u16 *back = prev+stride, *sums = back+stride;
    V lanes = wasm_i16x8_make(0,1,2,3,4,5,6,7);
    for(int d=lo; d<=hi; d++){
        for(int y=0; y<h+4; y++){
            u16 *ring = sums+(1+y%5)*(w+16);
            for(int x=d+2; x<w-2; x+=8){
                int i=y*w+x;
                V value=wasm_u16x8_narrow_i32x4(cost4(left+i,right+i-d),cost4(left+i+4,right+i-d+4));
                V sum=y==0? value:add(load(sums+x),value);
                if(y>=5) sum=wasm_i16x8_sub(sum,load(ring+x));
                store(sums+x,sum);
                store(ring+x,value);
            }
            if(y<4)continue;
            for(int x=d+4; x<w-4; x+=8){
                int p=(y-4)*w+x, q=p-d;
                V score=add(add(load(sums+x-2),load(sums+x-1)),
                            add(load(sums+x),add(load(sums+x+1),load(sums+x+2))));
                // Invalid tail lanes cannot win in either direction.
                score=wasm_v128_or(score,wasm_i16x8_ge(lanes,splat(w-4-x)));
                V best=load(out+p), old=load(win+p), better=wasm_u16x8_lt(score,best);
                V rightBest=load(back+q);
                store(reverse+q,select(splat(d),load(reverse+q),wasm_u16x8_lt(score,rightBest)));
                store(back+q,wasm_u16x8_min(score,rightBest));
                V after=select(score,load(plus+p),wasm_i16x8_eq(old,splat(d-1)));
                store(plus+p,wasm_v128_or(after,better));
                store(minus+p,select(load(prev+p),load(minus+p),better));
                store(next+p,select(best,wasm_u16x8_min(score,load(next+p)),better));
                store(win+p,select(splat(d),old,better));
                store(out+p,wasm_u16x8_min(best,score));
                store(prev+p,score);
            }
        }
    }
}

// SPEC 116 T029: Census signatures of the rectified gray image, as census() in stereo.ts. For
// columns 2..w-3 of rows 2..h-3: the 24 neighbours of the 5x5 patch darker than the centre,
// first neighbour in the top bit, above the centre's gray in the low byte; 0 when the patch
// touches a zero pixel (outside the photo) or spans less than 6 levels. Caller zeroes out.
typedef unsigned char u8;
void census(const u8 *gray, u32 *out, int w, int h) {
    V one = wasm_i8x16_splat(1), zero = wasm_i8x16_splat(0), six = wasm_i8x16_splat(6);
    for (int y = 2; y < h - 2; y++) {
        int x = 2;
        for (; x + 16 <= w - 2; x += 16) {
            const u8 *c = gray + y*w + x;
            V m = load(c), lo = m, hi = m, top = zero, mid = zero, low = zero;
            int n = 0;
            for (int dy = -2; dy <= 2; dy++)
                for (int dx = -2; dx <= 2; dx++, n++) {
                    if (!dy && !dx) { n--; continue; }
                    V a = load(c + dy*w + dx);
                    lo = wasm_u8x16_min(lo, a);
                    hi = wasm_u8x16_max(hi, a);
                    V bit = wasm_v128_and(wasm_u8x16_lt(a, m), one);
                    if (n < 8) top = wasm_v128_or(wasm_i8x16_shl(top, 1), bit);
                    else if (n < 16) mid = wasm_v128_or(wasm_i8x16_shl(mid, 1), bit);
                    else low = wasm_v128_or(wasm_i8x16_shl(low, 1), bit);
                }
            V valid = wasm_v128_and(wasm_u8x16_gt(lo, zero), wasm_u8x16_ge(wasm_u8x16_sub_sat(hi, lo), six));
            m = wasm_v128_and(m, valid);
            low = wasm_v128_and(low, valid);
            mid = wasm_v128_and(mid, valid);
            top = wasm_v128_and(top, valid);
            // Little-endian words: gray, low, mid, top.
            V a0 = wasm_i8x16_shuffle(m, low, 0,16,1,17,2,18,3,19,4,20,5,21,6,22,7,23);
            V a1 = wasm_i8x16_shuffle(m, low, 8,24,9,25,10,26,11,27,12,28,13,29,14,30,15,31);
            V b0 = wasm_i8x16_shuffle(mid, top, 0,16,1,17,2,18,3,19,4,20,5,21,6,22,7,23);
            V b1 = wasm_i8x16_shuffle(mid, top, 8,24,9,25,10,26,11,27,12,28,13,29,14,30,15,31);
            u32 *o = out + y*w + x;
            store(o, wasm_i16x8_shuffle(a0, b0, 0,8,1,9,2,10,3,11));
            store(o+4, wasm_i16x8_shuffle(a0, b0, 4,12,5,13,6,14,7,15));
            store(o+8, wasm_i16x8_shuffle(a1, b1, 0,8,1,9,2,10,3,11));
            store(o+12, wasm_i16x8_shuffle(a1, b1, 4,12,5,13,6,14,7,15));
        }
        for (; x < w - 2; x++) {
            int i = y*w + x, m = gray[i], lo = m, hi = m;
            u32 code = 0;
            for (int dy = -2; dy <= 2; dy++)
                for (int dx = -2; dx <= 2; dx++) {
                    if (!dy && !dx) continue;
                    int a = gray[i + dy*w + dx];
                    lo = a < lo ? a : lo;
                    hi = a > hi ? a : hi;
                    code = (code << 1) | (a < m);
                }
            if (lo > 0 && hi - lo >= 6) out[i] = (code << 8) | m;
        }
    }
}

// SPEC 116 T029: the resampling of rectify() in stereo.ts with the same double operations in the
// same order, so gray and colour match it bit for bit. t: the 3x3 transform, row major; W x H RGBA
// source; w x h outputs, zeroed by the caller. Math.round is floor plus one from a half up.
void resample(const u8 *rgba, int W, int H, const double *t, double f, double cx, double cy,
              u8 *gray, u32 *color, int w, int h) {
#pragma clang fp contract(off)
    double hw = w / 2.0, hh = h / 2.0;
    for (int y = 0; y < h; y++) {
        double b = y + 0.5 - hh;
        for (int x = 0; x < w; x++) {
            double u = x + 0.5 - hw, z = t[6]*u + t[7]*b + t[8]*f;
            if (z <= 0) continue;
            double px = ((t[0]*u + t[1]*b + t[2]*f) * f) / z + cx - 0.5;
            double py = ((t[3]*u + t[4]*b + t[5]*f) * f) / z + cy - 0.5;
            if (px < 0 || px >= W - 1 || py < 0 || py >= H - 1) continue;
            int fx = (int)px, fy = (int)py, i = 4*(fy*W + fx), j = i + 4*W;
            double a = px - fx, c = py - fy;
            #define LUM(k) ((rgba[k]*77 + rgba[(k)+1]*150 + rgba[(k)+2]*29) / 256.0)
            double g = ((LUM(i)*(1 - a) + LUM(i+4)*a)*(1 - c) + (LUM(j)*(1 - a) + LUM(j+4)*a)*c) * 0.995;
            #undef LUM
            double r = __builtin_floor(g);
            gray[y*w + x] = (u8)(1 + (int)(g - r >= 0.5 ? r + 1 : r));
            color[y*w + x] = rgba[i] | rgba[i+1] << 8 | rgba[i+2] << 16;
        }
    }
}
