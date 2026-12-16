use geo::{
    line_intersection::{line_intersection, LineIntersection},
    Area, BooleanOps, Coord, Geometry, LineString, Polygon, Validation,
};
use i_overlay::{core::fill_rule::FillRule, float::slice::FloatSlice};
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
fn xy(v: &Value) -> bool {
    let Some(a) = v.as_array() else { return false };
    if a.is_empty() {
        return false;
    }
    if a[0].is_number() {
        return a.len() == 2
            && a[0].as_f64().is_some_and(|x| x.abs() <= 180.)
            && a[1].as_f64().is_some_and(|y| y.abs() <= 85.0511287798066);
    }
    a.iter().all(xy)
}
fn parse(v: &Value) -> Option<Geometry<f64>> {
    if !xy(&v["coordinates"]) {
        return None;
    }
    let g: geojson::Geometry = serde_json::from_value(v.clone()).ok()?;
    let shape = Geometry::try_from(&g.value).ok()?;
    shape.is_valid().then_some(shape)
}
fn output(g: Geometry<f64>) -> Option<Value> {
    if !g.is_valid() {
        return None;
    }
    Some(json!(geojson::Geometry::new(geojson::Value::from(&g))))
}
fn cut_line(l: &LineString, b: &LineString) -> Option<Vec<Value>> {
    if l.0.len() * b.0.len() > 3000000 {
        return None;
    }
    let mut out = vec![];
    let mut path = vec![l.0[0]];
    for edge in l.lines() {
        let mut cuts = vec![];
        for blade in b.lines() {
            match line_intersection(edge, blade) {
                Some(LineIntersection::SinglePoint {
                    intersection: p, ..
                }) if p != edge.start => cuts.push(p),
                Some(LineIntersection::Collinear { .. }) => return None,
                _ => {}
            }
        }
        let dist = |p: &Coord| (p.x - edge.start.x).hypot(p.y - edge.start.y);
        cuts.sort_by(|a, b| dist(a).total_cmp(&dist(b)));
        cuts.dedup();
        for p in cuts {
            path.push(p);
            out.push(output(Geometry::LineString(LineString(path)))?);
            path = vec![p];
            if out.len() > 16 {
                return None;
            }
        }
        if path.last() != Some(&edge.end) {
            path.push(edge.end)
        }
    }
    if path.len() > 1 {
        out.push(output(Geometry::LineString(LineString(path)))?)
    }
    Some(out)
}
// i_overlay quantizes input. Restore uncut survey vertices exactly.
fn anchors(polys: &[&Polygon]) -> rstar::RTree<[f64; 2]> {
    rstar::RTree::bulk_load(
        polys
            .iter()
            .flat_map(|p| std::iter::once(p.exterior()).chain(p.interiors()))
            .flat_map(|l| l.0.iter().map(|p| [p.x, p.y]))
            .collect(),
    )
}
fn restore(poly: &mut Polygon, index: &rstar::RTree<[f64; 2]>) {
    use geo::MapCoordsInPlace;
    poly.map_coords_in_place(|c| {
        let p = [c.x, c.y];
        if let Some(a) = index.nearest_neighbor(&p) {
            if (a[0] - c.x).hypot(a[1] - c.y) < 1e-10 {
                return Coord { x: a[0], y: a[1] };
            }
        }
        c
    });
}
fn cut_area(poly: &Polygon, b: &LineString) -> Option<Vec<Value>> {
    let coords = |l: &LineString| l.0.iter().map(|p| [p.x, p.y]).collect::<Vec<_>>();
    let rings = std::iter::once(poly.exterior())
        .chain(poly.interiors())
        .map(coords)
        .collect::<Vec<_>>();
    let mut out = vec![];
    let mut total = 0.;
    let index = anchors(&[poly]);
    for mut shape in rings.slice_by(&coords(b), FillRule::EvenOdd) {
        if shape.is_empty() {
            return None;
        }
        let mut p = Polygon::new(
            LineString::from(shape.remove(0)),
            shape.into_iter().map(LineString::from).collect(),
        );
        restore(&mut p, &index);
        total += p.unsigned_area();
        out.push(output(Geometry::Polygon(p))?);
    }
    ((total - poly.unsigned_area()).abs() <= 1e-7 * poly.unsigned_area()).then_some(out)
}
fn combine(mut list: Vec<Geometry<f64>>) -> Option<Value> {
    let first = list.remove(0);
    match first {
        Geometry::Polygon(p) => {
            let index = anchors(
                &std::iter::once(&p)
                    .chain(list.iter().filter_map(|g| {
                        if let Geometry::Polygon(q) = g {
                            Some(q)
                        } else {
                            None
                        }
                    }))
                    .collect::<Vec<_>>(),
            );
            let mut all = geo::MultiPolygon(vec![p]);
            for g in list {
                let Geometry::Polygon(p) = g else { return None };
                all = all.union(&p)
            }
            if all.0.len() != 1 {
                return None;
            }
            restore(&mut all.0[0], &index);
            output(Geometry::Polygon(all.0.remove(0)))
        }
        Geometry::LineString(mut l) => {
            while !list.is_empty() {
                let mut found = false;
                for (i, g) in list.iter().enumerate() {
                    let Geometry::LineString(other) = g else {
                        return None;
                    };
                    let mut r = other.0.clone();
                    if l.0.last() != r.first() && l.0.last() != r.last() {
                        if l.0.first() != r.first() && l.0.first() != r.last() {
                            continue;
                        }
                        l.0.reverse()
                    }
                    if l.0.last() != r.first() {
                        r.reverse()
                    }
                    l.0.extend_from_slice(&r[1..]);
                    list.remove(i);
                    found = true;
                    break;
                }
                if !found {
                    return None;
                }
            }
            output(Geometry::LineString(l))
        }
        _ => None,
    }
}
fn edit(req: Value) -> Option<Value> {
    let kind = req["kind"].as_str()?;
    let ids = req["ids"].as_array()?;
    let unique = ids
        .iter()
        .map(|v| v.as_str().filter(|s| !s.is_empty()))
        .collect::<Option<std::collections::BTreeSet<_>>>()?;
    if ids.is_empty() || unique.len() != ids.len() || ids.len() > 2000 {
        return None;
    }
    if kind == "delete" {
        return Some(json!([]));
    }
    let rows = req["items"].as_array()?;
    if rows.len() != ids.len() || rows.len() > 16 {
        return None;
    }
    let mut list = rows.iter().map(parse).collect::<Option<Vec<_>>>()?;
    match kind {
        "split" if rows.len() == 1 => {
            let Geometry::LineString(blade) = parse(&req["sketch"])? else {
                return None;
            };
            if blade.0.len() > 64 {
                return None;
            }
            let parts = match list.remove(0) {
                Geometry::Polygon(p) => cut_area(&p, &blade)?,
                Geometry::LineString(l) => cut_line(&l, &blade)?,
                _ => return None,
            };
            (2..=16).contains(&parts.len()).then(|| json!(parts))
        }
        "merge" if rows.len() > 1 => Some(json!([combine(list)?])),
        "topology" => Some(json!([rows[0]])),
        "hole" | "append" | "fill" | "detach" if rows.len() == 1 => {
            let mut g = rows[0].clone();
            let parts = g["coordinates"].as_array_mut()?;
            if kind == "append" || kind == "hole" {
                parse(&req["sketch"])?;
                let p = &req["sketch"]["coordinates"];
                parts.push(if kind == "hole" {
                    p[0].clone()
                } else {
                    p.clone()
                });
            } else {
                let i = req["index"].as_u64()? as usize;
                if i >= parts.len() || parts.len() < 2 || (kind == "fill" && i == 0) {
                    return None;
                }
                parts.remove(i);
            }
            parse(&g)?;
            Some(json!([g]))
        }
        _ => None,
    }
}
