// One instance per dedicated worker. JS writes only the input slab, then
// copies the returned rows before the next request. No host imports.
use laz::{
    laszip::ChunkTable,
    record::{
        LayeredPointRecordDecompressor, RecordDecompressor, SequentialPointRecordDecompressor,
    },
    LazVlr,
};
use std::{cell::RefCell, io::Cursor};
const LIMIT: usize = 32 << 20;
thread_local! {static SLOTS:RefCell<(Vec<u8>,Vec<u8>)>=RefCell::new((vec![],vec![]));}
#[no_mangle]
pub extern "C" fn input(n: usize) -> usize {
    if n > LIMIT {
        return 0;
    }
    SLOTS.with(|s| {
        let mut b = s.borrow_mut();
        b.0.resize(n, 0);
        b.0.as_mut_ptr() as usize
    })
}
#[no_mangle]
pub extern "C" fn table(variable: bool) -> usize {
    SLOTS.with(|s| {
        let mut buf = s.borrow_mut();
        let (src, dst) = &mut *buf;
        if src.len() < 8 || u32::from_le_bytes(src[4..8].try_into().unwrap()) > 500000 {
            return 0;
        }
        let Ok(t) = ChunkTable::read(&mut Cursor::new(src.as_slice()), variable) else {
            return 0;
        };
        dst.clear();
        for i in 0..t.len() {
            let e = t[i];
            if e.byte_count > LIMIT as u64 || e.point_count > LIMIT as u64 {
                return 0;
            }
            dst.extend_from_slice(&(e.byte_count as u32).to_le_bytes());
            dst.extend_from_slice(&(e.point_count as u32).to_le_bytes())
        }
        dst.as_ptr() as usize
    })
}
#[no_mangle]
pub extern "C" fn decode(header: usize, count: usize, stride: usize) -> usize {
    SLOTS.with(|s| {
        let mut buf = s.borrow_mut();
        let (src, dst) = &mut *buf;
        if header >= src.len() || !(20..=1024).contains(&stride) || count > LIMIT / stride {
            return 0;
        }
        let Ok(v) = LazVlr::from_buffer(&src[..header]) else {
            return 0;
        };
        if v.items_size() != stride as u64 || v.items().is_empty() {
            return 0;
        }
        dst.resize(stride * count, 0);
        let c = Cursor::new(&src[header..]);
        let mut reader: Box<dyn RecordDecompressor<_> + '_> = if v.items()[0].version() < 3 {
            Box::new(SequentialPointRecordDecompressor::new(c))
        } else {
            Box::new(LayeredPointRecordDecompressor::new(c))
        };
        if reader.set_fields_from(v.items()).is_err() || reader.decompress_many(dst).is_err() {
            return 0;
        }
        dst.as_ptr() as usize
    })
}
