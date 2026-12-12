//! Self-contained wasm32 binding, built by build-decimal.mjs.
#![no_std]
#[path = "../crates/framework/src/decimal.rs"]
mod decimal;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

// Two ASCII operands, each at most 38 digits + sign + decimal point.
const CAP: usize = 40;
static mut INPUT: [u8; CAP * 2] = [0; CAP * 2];

#[no_mangle]
pub extern "C" fn input() -> *mut u8 {
    (&raw mut INPUT).cast()
}

#[no_mangle]
pub extern "C" fn compare(a: usize, b: usize) -> i32 {
    if a > CAP || b > CAP {
        return 2;
    }
    // SAFETY: this single-threaded wasm instance neither imports callbacks nor
    // shares memory. Copy the fixed buffer before inspecting untrusted bytes.
    let bytes = unsafe { INPUT };
    let (Ok(left), Ok(right)) = (
        core::str::from_utf8(&bytes[..a]),
        core::str::from_utf8(&bytes[CAP..CAP + b]),
    ) else {
        return 2;
    };
    decimal::compare_decimal_strings(left, right).map_or(2, |order| order as i32)
}
