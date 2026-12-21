//! One job per dedicated worker. A page is discarded once its shapes are indexed.
#[cfg(feature="parallel")]
use rayon::prelude::*;
use geo::{
    algorithm::bool_ops::unary_union,
    orient::{Direction, Orient},
    BooleanOps, BoundingRect, CoordsIter, Geometry, Intersects, LineString, MultiLineString,
    MultiPoint, MultiPolygon, Point, Polygon, Validation,
};
use rstar::{RTree, RTreeObject, AABB};
use serde::Deserialize;
use serde_json::{json, Value};
use std::cell::RefCell;
type XY = [f64; 2];
type Bounds = AABB<XY>;
const LIMIT: usize = 4 * 1024 * 1024;
#[derive(Deserialize)]
#[serde(tag = "type", content = "coordinates")]
enum Input {
    Point(XY),
    MultiPoint(Vec<XY>),
    LineString(Vec<XY>),
    MultiLineString(Vec<Vec<XY>>),
    Polygon(Vec<Vec<XY>>),
    MultiPolygon(Vec<Vec<Vec<XY>>>),
}
fn poly(p: Vec<Vec<XY>>) -> Option<Polygon> {
    if p.is_empty() || p.iter().any(|r| r.len() < 4 || r.first() != r.last()) {
        return None;
    }
    let mut lines = p.into_iter().map(LineString::from);
    Some(Polygon::new(lines.next()?, lines.collect()))
}
impl Input {
    fn parse(self) -> Option<Geometry> {
        let result: Geometry = match self {
            Self::Point(p) => MultiPoint(vec![Point::from(p)]).into(),
            Self::MultiPoint(p) => MultiPoint(p.into_iter().map(Point::from).collect()).into(),
            Self::LineString(l) => MultiLineString(vec![LineString::from(l)]).into(),
            Self::MultiLineString(l) => {
                MultiLineString(l.into_iter().map(LineString::from).collect()).into()
            }
            Self::Polygon(p) => MultiPolygon(vec![poly(p)?]).into(),
            Self::MultiPolygon(p) => {
                MultiPolygon(p.into_iter().map(poly).collect::<Option<Vec<_>>>()?).into()
            }
        };
        if result
            .coords_iter()
            .any(|c| c.x.abs() > 180. || c.y.abs() > 85.05112878)
            || result.bounding_rect()?.width() > 180.
        {
            return None;
        }
        if let Geometry::MultiLineString(l) = &result {
            if l.0.iter().any(|v| v.0.len() < 2) {
                return None;
            }
        }
        if !result.is_valid() {
            return None;
        }
        Some(result)
    }
}
#[derive(Clone)]
struct Entry {
    bounds: Bounds,
    index: usize,
}
impl RTreeObject for Entry {
    type Envelope = Bounds;
    fn envelope(&self) -> Bounds {
        self.bounds
    }
}
struct Row {
    g: Geometry,
    b: bool,
}
#[derive(Default)]
struct Job {
    attributed: bool,
    pairs: Vec<usize>,
    selected: usize,
    remainder: bool,
    rows: Vec<Option<Row>>,
    index: RTree<Entry>,
    cursor: usize,
    vertices: usize,
    op: u32,
    per_feature: bool,
    pending: Vec<Polygon>,
    #[cfg(feature="parallel")]
    batch: Vec<Result<Option<Value>, i32>>,
    done: usize,
    kind: u32,
}
fn merge(mut v: Vec<MultiPolygon>) -> MultiPolygon {
    match v.len() {
        0 => MultiPolygon(vec![]),
        1 => v.pop().unwrap(),
        _ => unary_union(&v),
    }
}
fn line(l: &LineString) -> Vec<XY> {
    l.0.iter().map(|p| [p.x, p.y]).collect()
}
fn encode(p: Polygon) -> Value {
    let coords: Vec<_> = p.rings().map(line).collect();
    json!({"type":"Polygon","coordinates":coords})
}
impl Job {
    fn add(&mut self, input: Input, b: bool) -> Result<(), i32> {
        let g = input.parse().ok_or(-1)?;
        let count = g.coords_count();
        if count > 20000 || self.vertices + count > 1200000 || self.rows.len() >= 200000 {
            return Err(-2);
        }
        let kind = match &g {
            Geometry::MultiPolygon(_) => 1,
            Geometry::MultiLineString(_) => 2,
            _ => 3,
        };
        if b && kind != 1 || !b && self.kind != 0 && kind != self.kind {
            return Err(-3);
        }
        if !b {
            self.kind = kind
        }
        self.vertices += count;
        let g = match g {
            Geometry::MultiPolygon(p) => Geometry::MultiPolygon(p.orient(Direction::Default)),
            v => v,
        };
        self.rows.push(Some(Row { g, b }));
        Ok(())
    }
    fn prepare(&mut self, op: u32) -> i32 {
        self.attributed = (5..=9).contains(&op);
        let op = if self.attributed { op - 5 } else { op };
        if op > 4 || op >= 3 && self.kind > 1 {
            return -3;
        }
        self.op = op;
        self.per_feature = op == 0 || self.kind > 1;
        #[cfg(feature="parallel")]
        let rows = self.rows.par_iter();
        #[cfg(not(feature="parallel"))]
        let rows = self.rows.iter();
        let entries = rows
            .enumerate()
            .filter_map(|(index, item)| {
                let row = item.as_ref()?;
                if self.per_feature && !row.b && !self.attributed {
                    return None;
                }
                let r = row.g.bounding_rect()?;
                Some(Entry {
                    bounds: Bounds::from_corners([r.min().x, r.min().y], [r.max().x, r.max().y]),
                    index,
                })
            })
            .collect();
        self.index = RTree::bulk_load(entries);
        1
    }
    fn single(&self, row: Row) -> Result<Option<Value>, i32> {
        let r = row.g.bounding_rect().ok_or(-1)?;
        let bounds = Bounds::from_corners([r.min().x, r.min().y], [r.max().x, r.max().y]);
        let mask = merge(
            self.index
                .locate_in_envelope_intersecting(&bounds)
                .filter_map(|hit| {
                    let Geometry::MultiPolygon(p) = &self.rows[hit.index].as_ref()?.g else {
                        return None;
                    };
                    Some(p.clone())
                })
                .collect(),
        );
        Self::apply(&row.g, &mask, self.op == 2)
    }
    fn apply(g: &Geometry, mask: &MultiPolygon, diff: bool) -> Result<Option<Value>, i32> {
        if mask.0.is_empty() && !diff {
            return Ok(None);
        }
        Ok(match g {
            Geometry::MultiPolygon(p) => {
                let result = if diff {
                    if mask.0.is_empty() {
                        p.clone()
                    } else {
                        p.difference(mask)
                    }
                } else {
                    p.intersection(mask)
                };
                if result.0.is_empty() {
                    None
                } else {
                    let parts: Vec<_> = result
                        .0
                        .iter()
                        .map(|p| p.rings().map(line).collect::<Vec<_>>())
                        .collect();
                    Some(json!({"type":"MultiPolygon","coordinates":parts}))
                }
            }
            Geometry::MultiLineString(l) => {
                let result = if mask.0.is_empty() {
                    l.clone()
                } else {
                    mask.clip(l, diff)
                };
                let paths: Vec<_> = result.0.iter().map(line).collect();
                if paths.is_empty() {
                    None
                } else {
                    Some(json!({"type":"MultiLineString","coordinates":paths}))
                }
            }
            Geometry::MultiPoint(p) => {
                let points: Vec<_> =
                    p.0.iter()
                        .copied()
                        .filter(|pt| mask.intersects(pt) != diff)
                        .map(|pt| [pt.x(), pt.y()])
                        .collect();
                if points.is_empty() {
                    None
                } else {
                    Some(json!({"type":"MultiPoint","coordinates":points}))
                }
            }
            _ => return Err(-3),
        })
    }
    // Remove each envelope once. Touching bounds stay in the same component,
    // including chains that span many source pages. No artificial tile edges.
    fn component(&mut self, seed: Bounds) -> Result<(), i32> {
        let mut queue = vec![seed];
        let (mut a, mut b) = (vec![], vec![]);
        while let Some(bounds) = queue.pop() {
            for e in self.index.drain_in_envelope_intersecting(bounds) {
                let row = self.rows[e.index].take().ok_or(-1)?;
                self.done += 1;
                let Geometry::MultiPolygon(p) = row.g else {
                    return Err(-3);
                };
                if row.b {
                    b.push(p)
                } else {
                    a.push(p)
                }
                queue.push(e.bounds);
            }
        }
        let left = merge(a);
        let right = merge(b);
        let result = match (left.0.is_empty(), right.0.is_empty(), self.op) {
            (true, _, 3 | 4) => right,
            (_, true, 2..=4) => left,
            (true, _, _) | (_, true, _) => return Ok(()),
            (_, _, 1) => left.intersection(&right),
            (_, _, 2) => left.difference(&right),
            (_, _, 3) => left.union(&right),
            (_, _, 4) => left.xor(&right),
            _ => return Err(-3),
        };
        self.pending = result.0;
        Ok(())
    }
    // Emit one pair at a time. A candidate list stores indices, not copies
    // of the geometry or attributes. Subtract the dissolved opposite coverage.
    fn attributed_next(&mut self) -> Result<Option<Value>, i32> {
        loop {
            if let Some(j) = self.pairs.pop() {
                let i = self.selected;
                let row = self.rows[i].as_ref().ok_or(-1)?;
                let Geometry::MultiPolygon(mask) = &self.rows[j].as_ref().ok_or(-1)?.g else {
                    return Err(-3);
                };
                return Ok(Some(match Self::apply(&row.g, mask, false)? {
                    Some(g) => json!([i, j, g]),
                    None => Value::Null,
                }));
            }
            if self.remainder {
                self.remainder = false;
                let i = self.selected;
                let row = self.rows[i].as_ref().ok_or(-1)?;
                let mask = merge(
                    self.candidates(i)?
                        .into_iter()
                        .filter_map(|j| {
                            if let Geometry::MultiPolygon(p) = &self.rows[j].as_ref()?.g {
                                Some(p.clone())
                            } else {
                                None
                            }
                        })
                        .collect(),
                );
                return Ok(Some(match Self::apply(&row.g, &mask, self.op != 0)? {
                    Some(g) if row.b => json!([null, i, g]),
                    Some(g) => json!([i, null, g]),
                    None => Value::Null,
                }));
            }
            if self.cursor >= self.rows.len() {
                return Ok(None);
            }
            let i = self.cursor;
            self.cursor += 1;
            self.done += 1;
            let b = self.rows[i].as_ref().ok_or(-1)?.b;
            if b && self.op < 3 {
                continue;
            }
            self.selected = i;
            if !b && matches!(self.op, 1 | 3) {
                self.pairs = self.candidates(i)?;
            }
            self.remainder = self.op != 1;
        }
    }
    fn candidates(&self, i: usize) -> Result<Vec<usize>, i32> {
        let row = self.rows[i].as_ref().ok_or(-1)?;
        let r = row.g.bounding_rect().ok_or(-1)?;
        let bounds = Bounds::from_corners([r.min().x, r.min().y], [r.max().x, r.max().y]);
        let mut hits: Vec<_> = self
            .index
            .locate_in_envelope_intersecting(&bounds)
            .filter(|e| {
                self.rows[e.index]
                    .as_ref()
                    .is_some_and(|other| other.b != row.b)
            })
            .map(|e| e.index)
            .collect();
        hits.sort_unstable_by(|a, b| b.cmp(a));
        Ok(hits)
    }
    fn next(&mut self) -> Result<Option<Value>, i32> {
        if self.attributed {
            return self.attributed_next();
        }
        #[cfg(feature="parallel")]
        if self.per_feature {
            if self.batch.is_empty() {
                let mut batch = Vec::new();
                let mut vertices = 0;
                while self.cursor < self.rows.len() && batch.len()<256 && vertices<16384 {
                    let i=self.cursor;
                    self.cursor+=1;
                    if self.rows[i].as_ref().is_some_and(|r| !r.b) {
                        let r=self.rows[i].take().unwrap();
                        vertices+=r.g.coords_count();
                        batch.push(r);
                    }
                }
                self.batch=batch.into_par_iter().map(|row| self.single(row)).collect();
                self.batch.reverse();
            }
            if let Some(v)=self.batch.pop(){
                self.done+=1;
                return v.map(|geom|Some(geom.unwrap_or(Value::Null)));
            }
            return Ok(None);
        }
        if let Some(p) = self.pending.pop() {
            return Ok(Some(encode(p)));
        }
        while self.cursor < self.rows.len() {
            let i = self.cursor;
            self.cursor += 1;
            let Some(row) = &self.rows[i] else { continue };
            if self.per_feature {
                if row.b {
                    continue;
                }
                let row = self.rows[i].take().unwrap();
                self.done += 1;
                return Ok(Some(self.single(row)?.unwrap_or(Value::Null)));
            }
            let r = row.g.bounding_rect().ok_or(-1)?;
            self.component(Bounds::from_corners(
                [r.min().x, r.min().y],
                [r.max().x, r.max().y],
            ))?;
            return Ok(Some(self.pending.pop().map(encode).unwrap_or(Value::Null)));
        }
        Ok(None)
    }
}
thread_local! {
 static JOB:RefCell<Job>=RefCell::new(Job::default());
 static IO:RefCell<Vec<u8>>=RefCell::new(vec![0;LIMIT]);
}
#[no_mangle]
pub extern "C" fn address() -> *mut u8 {
    IO.with(|buf| buf.borrow_mut().as_mut_ptr())
}
#[no_mangle]
pub extern "C" fn add(len: usize, b: bool) -> i32 {
    if len > LIMIT {
        return -2;
    }
    IO.with(|buf| {
        JOB.with(|j| {
            let mut job = j.borrow_mut();
            let Ok(rows) = serde_json::from_slice::<Vec<Input>>(&buf.borrow()[..len]) else {
                return -1;
            };
            for row in rows {
                if let Err(e) = job.add(row, b) {
                    return e;
                }
            }
            1
        })
    })
}
#[no_mangle]
pub extern "C" fn prepare(op: u32) -> i32 {
    JOB.with(|j| j.borrow_mut().prepare(op))
}
#[no_mangle]
pub extern "C" fn processed() -> usize {
    JOB.with(|j| j.borrow().done)
}
#[no_mangle]
pub extern "C" fn next() -> i32 {
    JOB.with(|j| match j.borrow_mut().next() {
        Ok(None) => 0,
        Err(code) => code,
        Ok(Some(Value::Null)) => -4,
        Ok(Some(value)) => IO.with(|buf| {
            let bytes = value.to_string();
            if bytes.len() > LIMIT {
                return -2;
            }
            buf.borrow_mut()[..bytes.len()].copy_from_slice(bytes.as_bytes());
            bytes.len() as i32
        }),
    })
}
