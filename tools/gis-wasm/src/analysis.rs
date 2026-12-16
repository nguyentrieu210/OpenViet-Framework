use super::{IO, LIMIT};
const A: f64 = 6378137.;
const E: f64 = 0.0066943799901413165;

// Same 7-parameter position-vector definition as displayCrs. Heights are zero.
fn datum(lon: f64, lat: f64, to_vn: bool) -> (f64, f64) {
    let (s, c) = lat.sin_cos();
    let (u, v) = lon.sin_cos();
    let n = A / (1. - E * s * s).sqrt();
    let (x, y, z) = (n * c * v, n * c * u, n * (1. - E) * s);
    let sec = std::f64::consts::PI / 648000.;
    let (i, j, k) = (0.00928836 * sec, -0.01975479 * sec, 0.00427372 * sec);
    let m = 1. + 0.252906278e-6;
    let (a, b, d) = (-191.90441429, -39.30318279, -111.45032835);
    let (x, y, z) = if to_vn {
        let (x, y, z) = ((x - a) / m, (y - b) / m, (z - d) / m);
        (x + k * y - j * z, y - k * x + i * z, z + j * x - i * y)
    } else {
        (
            a + m * (x - k * y + j * z),
            b + m * (y + k * x - i * z),
            d + m * (z - j * x + i * y),
        )
    };
    let r = x.hypot(y);
    let mut phi = z.atan2(r * (1. - E));
    for _ in 0..6 {
        let s = phi.sin();
        phi = (z + A * E * s / (1. - E * s * s).sqrt()).atan2(r)
    }
    (y.atan2(x), phi)
}
// Transverse Mercator series, restricted to the requested 3 or 6 degree zone.
fn tm(l: f64, p: f64, center: f64, scale: f64) -> (f64, f64) {
    let (s, c) = p.sin_cos();
    let n = A / (1. - E * s * s).sqrt();
    let t = (s / c).powi(2);
    let h = E * c * c / (1. - E);
    let q = c * (l - center);
    let e2 = E * E;
    let e3 = e2 * E;
    let m = A
        * ((1. - E / 4. - 3. * e2 / 64. - 5. * e3 / 256.) * p
            - (3. * E / 8. + 3. * e2 / 32. + 45. * e3 / 1024.) * (2. * p).sin()
            + (15. * e2 / 256. + 45. * e3 / 1024.) * (4. * p).sin()
            - 35. * e3 / 3072. * (6. * p).sin());
    let x = n
        * (q + (1. - t + h) * q.powi(3) / 6.
            + (5. - 18. * t + t * t + 72. * h - 58. * E / (1. - E)) * q.powi(5) / 120.);
    let y = m + n * s / c
        * (q * q / 2.
            + (5. - t + 9. * h + 4. * h * h) * q.powi(4) / 24.
            + (61. - 58. * t + t * t + 600. * h - 330. * E / (1. - E)) * q.powi(6) / 720.);
    (500000. + scale * x, scale * y)
}
fn untm(x: f64, y: f64, c: f64, k: f64) -> (f64, f64) {
    let mut p = y / (k * A);
    let mut l = c + (x - 500000.) / (A * k * p.cos());
    for _ in 0..7 {
        let (e, n) = tm(l, p, c, k);
        let (el, nl) = tm(l + 1e-7, p, c, k);
        let (ep, np) = tm(l, p + 1e-7, c, k);
        let det = (el - e) * (np - n) - (ep - e) * (nl - n);
        l += 1e-7 * ((x - e) * (np - n) - (y - n) * (ep - e)) / det;
        p += 1e-7 * ((y - n) * (el - e) - (x - e) * (nl - n)) / det;
    }
    (l, p)
}
#[no_mangle]
pub extern "C" fn vn(x: f64, y: f64, meridian: f64, tm3: bool, inverse: bool) -> i32 {
    if !x.is_finite() || !y.is_finite() {
        return 0;
    }
    let geographic = meridian == 0.;
    let c = meridian.to_radians();
    let k = if tm3 { 0.9999 } else { 0.9996 };
    let (l, p) = if inverse && !geographic {
        if !(100000.0..900000.0).contains(&x) || !(0.0..3000000.0).contains(&y) {
            return 0;
        }
        untm(x, y, c, k)
    } else {
        (x.to_radians(), y.to_radians())
    };
    if !(100.0..=120.0).contains(&l.to_degrees()) || !(0.0..=26.0).contains(&p.to_degrees()) {
        return 0;
    }
    let (a, b) = datum(l, p, !inverse);
    let lon = if inverse { a } else { l };
    if !geographic && (lon.to_degrees() - meridian).abs() > if tm3 { 1.500001 } else { 3.000001 } {
        return 0;
    }
    let (u, v) = if inverse || geographic {
        (a.to_degrees(), b.to_degrees())
    } else {
        tm(a, b, c, k)
    };
    IO.with(|buf| {
        let mut out = buf.borrow_mut();
        out[..8].copy_from_slice(&u.to_le_bytes());
        out[8..16].copy_from_slice(&v.to_le_bytes());
    });
    1
}

// Input is one or two Float64 planes. Output overwrites the first plane only
// after all neighbours have been evaluated. NaN represents unavailable values.
#[no_mangle]
pub extern "C" fn grid(w: usize, h: usize, op: u32, dx: f64, dy: f64) -> i32 {
    let Some(n) = w.checked_mul(h) else { return 0 };
    if n == 0
        || n > LIMIT / 16
        || op > 5
        || !dx.is_finite()
        || !dy.is_finite()
        || dx <= 0.
        || dy <= 0.
    {
        return 0;
    }
    IO.with(|buf| {
        let mut bytes = buf.borrow_mut();
        let read = |i: usize| f64::from_le_bytes(bytes[i * 8..i * 8 + 8].try_into().unwrap());
        let mut out = vec![f32::NAN; n];
        for (i, dest) in out.iter_mut().enumerate() {
            let a = read(i);
            if !a.is_finite() {
                continue;
            }
            let v = match op {
                0 => a,
                1 | 2 => {
                    let b = read(n + i);
                    if !b.is_finite() {
                        continue;
                    }
                    if op == 2 {
                        a - b
                    } else if a + b == 0. {
                        continue;
                    } else {
                        (a - b) / (a + b)
                    }
                }
                _ => {
                    if i < w || i >= n - w || i % w == 0 || i % w == w - 1 {
                        continue;
                    }
                    let [nw, north, ne, west, east, sw, south, se] = [
                        i - w - 1,
                        i - w,
                        i - w + 1,
                        i - 1,
                        i + 1,
                        i + w - 1,
                        i + w,
                        i + w + 1,
                    ]
                    .map(read);
                    let gx = (ne + 2. * east + se - nw - 2. * west - sw) / (8. * dx);
                    let gy = (nw + 2. * north + ne - sw - 2. * south - se) / (8. * dy);
                    if !gx.is_finite() || !gy.is_finite() {
                        continue;
                    }
                    let grade = gx.hypot(gy);
                    match op {
                        3 => grade.atan().to_degrees(),
                        4 => {
                            if grade == 0. {
                                continue;
                            } else {
                                (-gx).atan2(-gy).to_degrees().rem_euclid(360.)
                            }
                        }
                        _ => {
                            255. * ((0.5 * gx - 0.5 * gy + std::f64::consts::FRAC_1_SQRT_2)
                                / (1. + grade * grade).sqrt())
                            .clamp(0., 1.)
                        }
                    }
                }
            };
            if (v as f32).is_finite() {
                *dest = v as f32
            }
        }
        for (chunk, value) in bytes.chunks_exact_mut(4).zip(out) {
            chunk.copy_from_slice(&value.to_le_bytes())
        }
        1
    })
}
