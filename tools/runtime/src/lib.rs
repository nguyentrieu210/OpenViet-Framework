// Each WASM instance owns exactly one editable draft and its command journal.
use rstar::{
    primitives::{GeomWithData, Rectangle},
    RTree, AABB,
};
use std::cell::RefCell;
type P = [f64; 2];
const MAX: usize = 65536;
type Node = GeomWithData<Rectangle<P>, usize>;
#[derive(Default)]
struct Model {
    p: Vec<P>,
    tree: RTree<Node>,
    undo: Vec<Command>,
    redo: Vec<Command>,
    hits: Vec<u32>,
    io: Vec<P>,
}
enum Command {
    Insert(usize, P),
    Remove(usize),
    Move(usize, P),
    Replace(Vec<P>),
}
impl Model {
    fn node(&self, id: usize) -> Node {
        let i = id / 2;
        GeomWithData::new(Rectangle::from_corners(self.p[i], self.p[i + id % 2]), id)
    }
    fn index(&mut self) {
        self.tree = RTree::bulk_load(
            (0..(self.p.len() * 2).saturating_sub(1))
                .map(|i| self.node(i))
                .collect(),
        )
    }
    fn apply(&mut self, c: Command) -> Command {
        match c {
            Command::Move(i, v) => {
                let range = (i * 2).saturating_sub(1)..(i * 2 + 2).min(self.p.len() * 2 - 1);
                for j in range.clone() {
                    self.tree.remove(&self.node(j));
                }
                let old = std::mem::replace(&mut self.p[i], v);
                for j in range {
                    self.tree.insert(self.node(j))
                }
                Command::Move(i, old)
            }
            Command::Insert(i, v) => {
                self.p.insert(i, v);
                if i + 1 == self.p.len() {
                    if i > 0 {
                        self.tree.insert(self.node(i * 2 - 1))
                    }
                    self.tree.insert(self.node(i * 2))
                } else {
                    self.index()
                }
                Command::Remove(i)
            }
            Command::Remove(i) => {
                let last = i + 1 == self.p.len();
                if last {
                    self.tree.remove(&self.node(i * 2));
                    if i > 0 {
                        self.tree.remove(&self.node(i * 2 - 1));
                    }
                }
                let old = self.p.remove(i);
                if !last {
                    self.index()
                }
                Command::Insert(i, old)
            }
            Command::Replace(v) => {
                let old = std::mem::replace(&mut self.p, v);
                self.index();
                Command::Replace(old)
            }
        }
    }
    fn run(&mut self, op: u32, i: usize, p: P) -> i32 {
        let n = self.p.len();
        let c = match op {
            0 | 4 if i <= MAX && i <= self.io.len() => Command::Replace(self.io[..i].to_vec()),
            1 if n < MAX && i <= n => Command::Insert(i, p),
            2 if i < n => Command::Move(i, p),
            3 if i < n => Command::Remove(i),
            5 if !self.undo.is_empty() => self.undo.pop().unwrap(),
            6 if !self.redo.is_empty() => self.redo.pop().unwrap(),
            _ => return -1,
        };
        let inverse = self.apply(c);
        if op == 0 {
            self.undo.clear();
            self.redo.clear()
        } else if op == 5 {
            self.redo.push(inverse)
        } else {
            if op != 6 {
                self.redo.clear()
            }
            if self.undo.len() == 50 {
                self.undo.remove(0);
            }
            self.undo.push(inverse)
        }
        self.p.len() as i32
    }
}
thread_local! {static M:RefCell<Model>=RefCell::new(Model::default());}
#[no_mangle]
pub extern "C" fn input(n: usize) -> *mut P {
    M.with(|m| {
        let mut m = m.borrow_mut();
        m.io.resize(n.min(MAX), [0.; 2]);
        m.io.as_mut_ptr()
    })
}
#[no_mangle]
pub extern "C" fn data() -> *const P {
    M.with(|m| m.borrow().p.as_ptr())
}
#[no_mangle]
pub extern "C" fn run(op: u32, i: usize, x: f64, y: f64) -> i32 {
    if !x.is_finite() || !y.is_finite() {
        return -1;
    }
    M.with(|m| m.borrow_mut().run(op, i, [x, y]))
}
#[no_mangle]
pub extern "C" fn query(x: f64, y: f64, u: f64, v: f64) -> usize {
    M.with(|m| {
        let mut m = m.borrow_mut();
        let Model { tree, hits, .. } = &mut *m;
        hits.clear();
        hits.extend(
            tree.locate_in_envelope_intersecting(&AABB::from_corners([x, y], [u, v]))
                .map(|a| a.data as u32),
        );
        hits.sort_unstable();
        hits.len()
    })
}
#[no_mangle]
pub extern "C" fn hits() -> *const u32 {
    M.with(|m| m.borrow().hits.as_ptr())
}
#[test]
fn journal() {
    run(0, 0, 0., 0.);
    for i in 0..3 {
        run(1, i, i as f64, 0.);
    }
    assert_eq!(query(0.9, -0.1, 1.1, 0.1), 3);
    run(2, 1, 1., 2.);
    assert_eq!(query(0.9, 1.9, 1.1, 2.1), 3);
    run(5, 0, 0., 0.);
    assert_eq!(query(0.9, 1.9, 1.1, 2.1), 0);
    run(6, 0, 0., 0.);
    run(3, 1, 0., 0.);
    assert_eq!(query(0.9, -0.1, 1.1, 0.1), 1);
    run(5, 0, 0., 0.);
    run(1, 1, 1., 3.);
    assert_eq!(run(6, 0, 0., 0.), -1);
    for i in 0..60 {
        run(2, 0, i as f64, 0.);
    }
    for _ in 0..50 {
        assert_eq!(run(5, 0, 0., 0.), 4)
    }
    assert_eq!(run(5, 0, 0., 0.), -1)
}

// Use exactly the same closure and intersection rules as SPEC 101.
#[path = "../../direct-edit/fast.rs"]
mod rules;
#[no_mangle]
pub extern "C" fn check(kind: u32, preview: usize, x: f64, y: f64) -> usize {
    M.with(|model| {
        let m = model.borrow();
        let n = m.p.len();
        if n == 0 || n > MAX {
            return 0;
        }
        // Linear memory stays local. A drag preview never changes the journal.
        unsafe {
            std::ptr::copy_nonoverlapping(m.p.as_ptr(), rules::base(), n);
            if preview < n {
                *rules::base().add(preview) = [x, y]
            }
            rules::finish(n, kind)
        }
    })
}
