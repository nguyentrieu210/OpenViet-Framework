use std::arch::wasm32::*;
static mut DATA: [f64; 131072] = [0.; 131072];
#[no_mangle]
pub fn base() -> *mut f64 {
    std::ptr::addr_of_mut!(DATA).cast()
}
#[no_mangle]
pub unsafe fn shift(n: usize, x: f64, y: f64) {
    if n > 65536 {
        return;
    }
    let d = f64x2(x, y);
    for i in 0..n {
        let p = base().add(i * 2).cast();
        v128_store(p, f64x2_add(v128_load(p), d));
    }
}
