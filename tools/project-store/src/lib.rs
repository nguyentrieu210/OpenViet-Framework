use rstar::{RTree, RTreeObject, AABB};
use serde_json::Value;
use std::{cell::RefCell, collections::HashMap};
type Box2 = AABB<[f64; 2]>;
#[derive(Clone, PartialEq)]
struct Entry(u32, Box2);
impl RTreeObject for Entry {
    type Envelope = Box2;
    fn envelope(&self) -> Box2 {
        self.1
    }
}
#[derive(Default)]
struct Store {
    input: Vec<u8>,
    rows: HashMap<u32, (Vec<u8>, Option<Entry>)>,
    tree: RTree<Entry>,
    hits: Vec<u32>,
}
thread_local! {static DB:RefCell<Store>=RefCell::new(Store::default());}
fn bounds(v: &Value, depth: u8, lo: &mut [f64; 2], hi: &mut [f64; 2]) -> Option<()> {
    let a = v.as_array()?;
    if depth > 0 {
        if a.is_empty() {
            return None;
        }
        for child in a {
            bounds(child, depth - 1, lo, hi)?
        }
    } else {
        for i in 0..2 {
            let x = a.get(i)?.as_f64()?;
            if x.abs() > [180., 90.][i] {
                return None;
            }
            lo[i] = lo[i].min(x);
            hi[i] = hi[i].max(x)
        }
    }
    Some(())
}
fn parse(bytes: &[u8], id: u32) -> Option<Option<Entry>> {
    let v: Value = serde_json::from_slice(bytes).ok()?;
    if v.is_null() {
        return Some(None);
    }
    let depth = match v["type"].as_str()? {
        "Point" => 0,
        "MultiPoint" | "LineString" => 1,
        "MultiLineString" | "Polygon" => 2,
        "MultiPolygon" => 3,
        _ => return None,
    };
    let mut lo = [f64::INFINITY; 2];
    let mut hi = [f64::NEG_INFINITY; 2];
    bounds(&v["coordinates"], depth, &mut lo, &mut hi)?;
    Some(Some(Entry(id, AABB::from_corners(lo, hi))))
}
impl Store {
    fn drop_row(&mut self, id: u32) {
        if let Some((_, Some(e))) = self.rows.remove(&id) {
            self.tree.remove(&e);
        }
    }
}
#[no_mangle]
pub extern "C" fn reserve(n: usize) -> *mut u8 {
    DB.with_borrow_mut(|s| {
        s.input.resize(n, 0);
        s.input.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn put(id: u32) -> bool {
    DB.with_borrow_mut(|s| {
        let Some(entry) = parse(&s.input, id) else {
            return false;
        };
        s.drop_row(id);
        if let Some(e) = &entry {
            s.tree.insert(e.clone())
        }
        s.rows.insert(id, (s.input.clone(), entry));
        true
    })
}
#[no_mangle]
pub extern "C" fn erase(id: u32) {
    DB.with_borrow_mut(|s| s.drop_row(id))
}
#[no_mangle]
pub extern "C" fn get(id: u32) -> *const u8 {
    DB.with_borrow(|s| s.rows.get(&id).map_or(std::ptr::null(), |r| r.0.as_ptr()))
}
#[no_mangle]
pub extern "C" fn size(id: u32) -> usize {
    DB.with_borrow(|s| s.rows.get(&id).map_or(0, |r| r.0.len()))
}
#[no_mangle]
pub extern "C" fn query(x: f64, y: f64, u: f64, v: f64) -> usize {
    DB.with_borrow_mut(|s| {
        s.hits.clear();
        s.hits.extend(
            s.tree
                .locate_in_envelope_intersecting(&AABB::from_corners([x, y], [u, v]))
                .map(|e| e.0),
        );
        s.hits.len()
    })
}
#[no_mangle]
pub extern "C" fn hits() -> *const u32 {
    DB.with_borrow(|s| s.hits.as_ptr())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replace() {
        DB.with_borrow_mut(|s| {
            s.input = br#"{"type":"Polygon","coordinates":[[[1,2],[2,3],[2,2],[1,2]]]}"#.to_vec()
        });
        assert!(put(4));
        assert!(put(5));
        assert_eq!(query(1., 2., 1., 2.), 2);
        reserve(0);
        assert!(!put(4));
        erase(5);
        assert_eq!(query(1., 2., 1., 2.), 1);
        DB.with_borrow_mut(|s| s.input = b"null".to_vec());
        assert!(put(4));
        assert_eq!(query(1., 2., 1., 2.), 0);
    }
}
