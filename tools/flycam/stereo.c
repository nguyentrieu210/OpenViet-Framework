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
