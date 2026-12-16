//! One isolated instance per worker. The host copies UTF-8 into a bounded
//! exchange buffer and reads the response before reusing the same buffer.
mod analysis;
use geo::{
    BooleanOps, Buffer, Coord, Geometry, LineString, MapCoords, MultiLineString, MultiPoint,
    MultiPolygon, Point, Polygon, Validation,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::cell::RefCell;
const LIMIT: usize = 4 * 1024 * 1024;
const R: f64 = 6371008.8;
type XY = [f64; 2];
type Result<T> = std::result::Result<T, &'static str>;
thread_local! {static IO:RefCell<Vec<u8>>=RefCell::new(vec![0;LIMIT]);}
#[no_mangle]
pub extern "C" fn address() -> *mut u8 {
    IO.with(|b| b.borrow_mut().as_mut_ptr())
}
#[no_mangle]
pub extern "C" fn run(len: usize) -> usize {
    IO.with(|b| {
        let mut buf = b.borrow_mut();
        if len > LIMIT {
            return 0;
        }
        let out = decode(&buf[..len])
            .and_then(process)
            .unwrap_or_else(|e| json!({"error":e}));
        let bytes = out.to_string();
        if bytes.len() > LIMIT {
            return 0;
        }
        buf[..bytes.len()].copy_from_slice(bytes.as_bytes());
        bytes.len()
    })
}
#[derive(Deserialize)]
struct Request {
    op: String,
    items: Vec<Shape>,
    distance: Option<f64>,
}
#[derive(Deserialize)]
struct Shape {
    points: Vec<XY>,
    lines: Vec<Vec<XY>>,
    polygons: Vec<Vec<Vec<XY>>>,
}
// Tag 1: one WGS84 LineString, little-endian f64 longitude/latitude pairs.
// Other operations use JSON and share the same geometry validation.
fn decode(bytes: &[u8]) -> Result<Request> {
    let Some(raw) = bytes.strip_prefix(&[1]) else {
        return serde_json::from_slice(bytes).map_err(|_| "input");
    };
    if raw.len() % 16 != 0 || raw.len() > 20000 * 16 {
        return Err("limit");
    }
    let mut path = Vec::with_capacity(raw.len() / 16);
    for pair in raw.chunks_exact(16) {
        let x = f64::from_le_bytes(pair[..8].try_into().unwrap());
        let y = f64::from_le_bytes(pair[8..].try_into().unwrap());
        if !x.is_finite() || !y.is_finite() {
            return Err("input");
        }
        path.push([x, y]);
    }
    Ok(Request {
        op: "measure".into(),
        items: vec![Shape {
            points: vec![],
            lines: vec![path],
            polygons: vec![],
        }],
        distance: None,
    })
}
fn line(v: &[XY]) -> LineString {
    LineString::from(v.to_vec())
}
fn geometry(s: &Shape) -> Result<Geometry> {
    if [
        !s.points.is_empty(),
        !s.lines.is_empty(),
        !s.polygons.is_empty(),
    ]
    .into_iter()
    .filter(|&x| x)
    .count()
        != 1
    {
        return Err("input");
    }
    if !s.points.is_empty() {
        return Ok(MultiPoint(s.points.iter().map(|p| Point::new(p[0], p[1])).collect()).into());
    }
    if !s.lines.is_empty() {
        if s.lines.iter().any(|l| l.len() < 2) {
            return Err("input");
        }
        return Ok(MultiLineString(s.lines.iter().map(|l| line(l)).collect()).into());
    }
    let mut polys = vec![];
    for p in &s.polygons {
        if p.is_empty() || p.iter().any(|l| l.len() < 4 || l.first() != l.last()) {
            return Err("input");
        }
        polys.push(Polygon::new(
            line(&p[0]),
            p[1..].iter().map(|l| line(l)).collect(),
        ))
    }
    Ok(MultiPolygon(polys).into())
}
// Match mapMeasure's unit sphere and signed spherical excess, including holes.
fn unit([x, y]: XY) -> [f64; 3] {
    let (a, b) = x.to_radians().sin_cos();
    let (c, d) = y.to_radians().sin_cos();
    [d * b, d * a, c]
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn metrics(path: &[XY], ring: bool) -> (f64, f64) {
    let a = unit(path[0]);
    let mut b = a;
    let (mut len, mut angle) = (0., 0.);
    for &xy in &path[1..] {
        let c = unit(xy);
        let d = sub(b, c);
        // The chord can round to 2 for nearly antipodal endpoints.
        let chord = dot(d, d).sqrt();
        len += if chord <= 1.0 {
            2.0 * (chord / 2.0).asin()
        } else {
            let sum = [b[0] + c[0], b[1] + c[1], b[2] + c[2]];
            2.0 * chord.atan2(dot(sum, sum).sqrt())
        };
        if ring {
            let [x, y, z] = sub(b, a);
            let [u, v, w] = sub(c, a);
            angle += 2.
                * dot(a, [y * w - z * v, z * u - x * w, x * v - y * u])
                    .atan2(1. + dot(a, b) + dot(b, c) + dot(c, a))
        }
        b = c;
    }
    let full = 4.0 * std::f64::consts::PI;
    let area = angle.abs() % full;
    (R * len, R * R * area.min(full - area))
}
fn xy(l: &LineString) -> Vec<XY> {
    l.0.iter().map(|p| [p.x, p.y]).collect()
}
fn polygons(p: MultiPolygon) -> Result<Value> {
    if !p.is_valid() {
        return Err("invalid");
    }
    let coords: Vec<Vec<Vec<XY>>> = p.0.iter().map(|v| v.rings().map(xy).collect()).collect();
    if coords
        .iter()
        .flatten()
        .flatten()
        .any(|p| p[0].abs() > 180. || p[1].abs() > 85.05112878)
    {
        return Err("extent");
    }
    Ok(json!({"type":"MultiPolygon","coordinates":coords}))
}
fn process(req: Request) -> Result<Value> {
    let items = &req.items;
    let op = req.op.as_str();
    if items.is_empty() || items.len() > 100 {
        return Err("limit");
    }
    let mut count = 0;
    let (mut west, mut east, mut south, mut north) = (180_f64, -180_f64, 90_f64, -90_f64);
    for s in items {
        for &[x, y] in s
            .points
            .iter()
            .chain(s.lines.iter().flatten())
            .chain(s.polygons.iter().flatten().flatten())
        {
            count += 1;
            if count > 20000 || x.abs() > 180. || y.abs() > 85.05112878 {
                return Err("limit");
            }
            west = west.min(x);
            east = east.max(x);
            south = south.min(y);
            north = north.max(y);
        }
    }
    let shapes = items.iter().map(geometry).collect::<Result<Vec<_>>>()?;
    if op == "project" {
        let Geometry::MultiPoint(p) = &shapes[0] else {
            return Err("point");
        };
        if shapes.len() != 1 || p.0.len() != 1 {
            return Err("point");
        }
        return Ok(
            json!({"mercator":[6378137.*p.0[0].x().to_radians(),6378137.*p.0[0].y().to_radians().tan().asinh()]}),
        );
    }
    if east - west > 180. {
        return Err("extent");
    }
    if op == "validate" {
        return Ok(json!({"invalid":shapes.iter().filter(|s|!s.is_valid()).count()}));
    }
    if shapes.iter().any(|s| !s.is_valid()) {
        return Err("invalid");
    }
    if op == "measure" {
        let (mut metres, mut area) = (0., 0.);
        for s in items {
            for l in &s.lines {
                metres += metrics(l, false).0
            }
            for p in &s.polygons {
                for (i, l) in p.iter().enumerate() {
                    let (m, a) = metrics(l, true);
                    metres += m;
                    area += if i == 0 { a } else { -a }
                }
            }
        }
        return Ok(json!({"metres":metres,"squareMetres":area,"vertices":count}));
    }
    if east - west > 1. || north - south > 1. || count > 5000 {
        return Err("extent");
    }
    if op == "buffer" && shapes.len() == 1 {
        let d = req.distance.ok_or("distance")?;
        if d <= 0. || d > 5000. {
            return Err("distance");
        }
        if east - west > 0.1 || north - south > 0.1 || north > 60. || south < -60. {
            return Err("extent");
        }
        let y0 = (south + north) / 2.;
        let dy = R.to_radians();
        let dx = dy * y0.to_radians().cos();
        let projected = shapes[0].map_coords(|c| Coord {
            x: (c.x - west) * dx,
            y: (c.y - y0) * dy,
        });
        let out = projected.buffer(d).map_coords(|c| Coord {
            x: c.x / dx + west,
            y: c.y / dy + y0,
        });
        return polygons(out);
    }
    let [a, Geometry::MultiPolygon(b)] = &shapes[..] else {
        return Err("polygon");
    };
    match (a, op) {
        (Geometry::MultiPolygon(p), "intersection" | "clip") => polygons(p.intersection(b)),
        (Geometry::MultiPolygon(p), "union") => polygons(p.union(b)),
        (Geometry::MultiLineString(l), "clip") => Ok(
            json!({"type":"MultiLineString","coordinates":b.clip(l,false).0.iter().map(xy).collect::<Vec<_>>()}),
        ),
        _ => Err("polygon"),
    }
}
