use geo::{BooleanOps, Geometry, Rotate, Translate, Validation};
use geojson::{FeatureCollection, Value as Shape};
use rstar::{primitives::GeomWithData, RTree, AABB};
use serde_json::{json, Value};
use std::cell::RefCell;
thread_local! {static IO:RefCell<Vec<u8>>=RefCell::new(vec![0;8388608]);}
#[no_mangle]
pub extern "C" fn base() -> *mut u8 {
    IO.with(|b| b.borrow_mut().as_mut_ptr())
}
#[no_mangle]
pub extern "C" fn run(n: usize) -> usize {
    IO.with(|b| {
        let mut b = b.borrow_mut();
        let Some(out) = b
            .get(..n)
            .and_then(|s| serde_json::from_slice(s).ok())
            .and_then(edit)
            .and_then(|v| serde_json::to_vec(&v).ok())
        else {
            return 0;
        };
        if out.len() > b.len() {
            return 0;
        }
        b[..out.len()].copy_from_slice(&out);
        out.len()
    })
}
fn points(s: &mut Shape) -> Option<Vec<&mut Vec<f64>>> {
    Some(match s {
        Shape::Point(p) => vec![p],
        Shape::LineString(l) | Shape::MultiPoint(l) => l.iter_mut().collect(),
        Shape::Polygon(p) | Shape::MultiLineString(p) => p.iter_mut().flatten().collect(),
        Shape::MultiPolygon(p) => p.iter_mut().flatten().flatten().collect(),
        _ => return None,
    })
}
fn check(fc: &mut FeatureCollection) -> Option<()> {
    fc.bbox = None;
    for f in &mut fc.features {
        f.bbox = None;
        let g = f.geometry.as_mut()?;
        g.bbox = None;
        let pts = points(&mut g.value)?;
        if pts.is_empty()
            || pts
                .iter()
                .any(|p| p.len() != 2 || p.iter().any(|v| !v.is_finite()))
        {
            return None;
        }
        let geom: Geometry<f64> = (&g.value).try_into().ok()?;
        if !geom.is_valid() {
            return None;
        }
    }
    Some(())
}
fn edit(req: Value) -> Option<Value> {
    let mut fc: FeatureCollection = serde_json::from_value(req["fc"].clone()).ok()?;
    check(&mut fc)?;
    let op = req["op"].as_str()?;
    let x = req["x"].as_f64()?;
    let y = req["y"].as_f64()?;
    let i = req["i"].as_u64()? as usize;
    let j = req["j"].as_u64()? as usize;
    let mut nodes = vec![];
    for (id, f) in fc.features.iter_mut().enumerate() {
        for (k, p) in points(&mut f.geometry.as_mut()?.value)?.iter().enumerate() {
            nodes.push(GeomWithData::new([p[0], p[1]], (id, k)));
        }
    }
    let tree = RTree::bulk_load(nodes);
    let target = [x, y];
    if op == "box" {
        let d = req["d"].as_f64()?.abs();
        let hits = tree
            .locate_in_envelope(&AABB::from_corners([x - d, y - d], [x + d, y + d]))
            .map(|a| a.data.0)
            .collect::<std::collections::BTreeSet<_>>();
        return Some(json!({"hits":hits}));
    }
    let other = if op == "merge" {
        let m = req["m"].as_u64()? as usize;
        if m == i {
            return None;
        }
        Some((
            m,
            Geometry::<f64>::try_from(&fc.features.get(m)?.geometry.as_ref()?.value).ok()?,
        ))
    } else {
        None
    };
    let g = &mut fc.features.get_mut(i)?.geometry.as_mut()?.value;
    let geom: Geometry<f64> = (&*g).try_into().ok()?;
    match op {
        "rotate" => *g = Shape::from(&geom.rotate_around_centroid(x)),
        "move" => *g = Shape::from(&geom.translate(x, y)),
        "vertex" | "snap" => {
            let xy = if op == "snap" {
                let a = tree
                    .nearest_neighbor_iter(&target)
                    .find(|a| a.data.0 != i)?;
                let p = *a.geom();
                if (p[0] - x).hypot(p[1] - y) > req["d"].as_f64()? {
                    return None;
                }
                p
            } else {
                target
            };
            let old = points(g)?.get(j)?.to_vec();
            if matches!(g, Shape::Polygon(_) | Shape::MultiPolygon(_)) {
                for p in points(g)? {
                    if *p == old {
                        *p = xy.to_vec()
                    }
                }
            } else {
                **points(g)?.get_mut(j)? = xy.to_vec();
            }
        }
        "split" => {
            let Shape::LineString(l) = g else { return None };
            if j == 0 || j >= l.len() - 1 {
                return None;
            }
            let right = l[j..].to_vec();
            l.truncate(j + 1);
            let mut f = fc.features[i].clone();
            f.id = None;
            f.geometry.as_mut()?.value = Shape::LineString(right);
            fc.features.push(f);
        }
        "merge" => {
            let (m, b) = other?;
            let multi = |a| match a {
                Geometry::Polygon(p) => Some(geo::MultiPolygon(vec![p])),
                Geometry::MultiPolygon(p) => Some(p),
                _ => None,
            };
            *g = Shape::from(&multi(geom)?.union(&multi(b)?));
            fc.features.remove(m);
        }
        "validate" => {}
        _ => return None,
    }
    check(&mut fc)?;
    Some(json!({"fc":fc}))
}
