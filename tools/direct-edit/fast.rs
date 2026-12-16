type P = [f64; 2];
const MAX: usize = 65536;
static mut DATA: [P; MAX + 1] = [[0.; 2]; MAX + 1];
#[no_mangle]
pub fn base() -> *mut P {
    std::ptr::addr_of_mut!(DATA).cast()
}
fn cross(a: P, b: P, c: P) -> f64 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}
fn valid(p: P) -> bool {
    p[0].abs() <= 180. && p[1].abs() <= 85.0511287798066
}
#[no_mangle]
pub unsafe fn edit(n: usize, i: usize, op: u32, x: f64, y: f64) -> i32 {
    if n > MAX || i > n {
        return -1;
    }
    let a = &mut *std::ptr::addr_of_mut!(DATA);
    let p = [x, y];
    match op {
        0 => n as i32,
        1 if n < MAX && valid(p) => {
            a.copy_within(i..n, i + 1);
            a[i] = p;
            (n + 1) as i32
        }
        2 if i < n && valid(p) => {
            a[i] = p;
            n as i32
        }
        3 if i < n => {
            a.copy_within(i + 1..n, i);
            (n - 1) as i32
        }
        _ => -1,
    }
}
#[no_mangle]
pub unsafe fn finish(mut n: usize, k: u32) -> usize {
    if n == 0 || n > MAX {
        return 0;
    }
    let p = &mut *std::ptr::addr_of_mut!(DATA);
    if !p[..n].iter().copied().all(valid) || p[..n].windows(2).any(|a| a[0] == a[1]) {
        return 0;
    }
    if k == 1 {
        return (n == 1) as usize;
    }
    if n < 2 {
        return 0;
    }
    if k == 2 {
        return n;
    }
    if p[n - 1] == p[0] {
        n -= 1
    }
    if n < 3 {
        return 0;
    }
    p[n] = p[0];
    let mut area = 0.;
    let mut edges = Vec::with_capacity(n);
    for i in 0..n {
        let [a, b] = [p[i], p[i + 1]];
        area += cross(p[0], a, b);
        edges.push((
            a[0].min(b[0]),
            a[0].max(b[0]),
            a[1].min(b[1]),
            a[1].max(b[1]),
            i,
        ));
    }
    if area == 0. {
        return 0;
    }
    edges.sort_unstable_by(|a, b| a.0.total_cmp(&b.0));
    for (h, &(_, r, d, u, i)) in edges.iter().enumerate() {
        for &(l, _, s, t, j) in &edges[h + 1..] {
            if l > r {
                break;
            }
            if u < s || d > t || i.abs_diff(j) == 1 || i.abs_diff(j) == n - 1 {
                continue;
            }
            let (a, b, c, e) = (p[i], p[i + 1], p[j], p[j + 1]);
            if cross(a, b, c) * cross(a, b, e) <= 0. && cross(c, e, a) * cross(c, e, b) <= 0. {
                return 0;
            }
        }
    }
    n + 1
}
#[no_mangle]
pub fn t(x: f64, y: f64, a: f64, b: f64, u: f64, v: f64) -> f64 {
    ((x - a) * u + (y - b) * v) / (u * u + v * v)
}
#[no_mangle]
pub fn sq(x: f64, y: f64, a: f64, b: f64) -> f64 {
    (x - a) * (x - a) + (y - b) * (y - b)
}
#[no_mangle]
pub fn ratio(x: f64, y: f64, u: f64, v: f64, d: f64) -> f64 {
    (x * v - y * u) / d
}
#[no_mangle]
pub fn mid(a: f64, b: f64) -> f64 {
    (a + b) / 2.
}
#[no_mangle]
pub fn offset(x: f64, y: f64, l: f64) -> f64 {
    x + y * l
}
const R: f64 = 6371008.8;
#[no_mangle]
pub unsafe fn inverse(x: f64, y: f64, u: f64, v: f64) {
    let (a, b, d) = (y.to_radians(), v.to_radians(), (u - x).to_radians());
    let e = b.cos() * d.sin();
    let n = a.cos() * b.sin() - a.sin() * b.cos() * d.cos();
    let dot = a.sin() * b.sin() + a.cos() * b.cos() * d.cos();
    *base() = [
        e.hypot(n).atan2(dot) * R,
        (e.atan2(n).to_degrees() + 360.) % 360.,
    ];
}
#[no_mangle]
pub unsafe fn along(x: f64, y: f64, m: f64, z: f64) {
    let (a, b, d) = (y.to_radians(), z.to_radians(), m / R);
    let end = (a.sin() * d.cos() + a.cos() * d.sin() * b.cos()).asin();
    let delta = (b.sin() * d.sin() * a.cos()).atan2(d.cos() - a.sin() * end.sin());
    *base() = [
        (x + delta.to_degrees() + 540.) % 360. - 180.,
        end.to_degrees(),
    ];
}
#[no_mangle]
pub unsafe fn transform(n: usize, x: f64, y: f64, angle: f64) {
    if n == 0 || n > MAX {
        return;
    }
    let a = std::slice::from_raw_parts_mut(base(), n);
    let (s, c) = angle.to_radians().sin_cos();
    let (mut h, mut k) = (0., 0.);
    for p in a.iter() {
        h += p[0];
        k += p[1]
    }
    h /= n as f64;
    k /= n as f64;
    for p in a {
        let (u, v) = (p[0] - h, p[1] - k);
        *p = [h + u * c - v * s + x, k + u * s + v * c + y]
    }
}
