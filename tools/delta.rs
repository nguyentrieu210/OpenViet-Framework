#![no_std]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! { loop {} }
// Bits 1 = attributes, 2 = geometry, 4 = new, 8 = removed.
// 0 cancels a local creation, 16 rejects ambiguous reuse of an id.
#[no_mangle]
pub extern "C" fn fold(old:u32, next:u32)->u32 {
    match (old,next) {
        (0,7) => 7,
        (8,_) | (_,7) => 16,
        (7,8) => 0,
        (_,8) => 8,
        (_,1|2) => old|next,
        _ => 16,
    }
}
