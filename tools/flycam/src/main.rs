// SPDX-License-Identifier: AGPL-3.0-or-later
//! Standalone driver for OpenVietGis. All paths are fixed in a private run directory.
use ovg_processing::photogrammetry::{
    alignment3d, control_network as net, gcp, ground_filter, mesh,
    ortho::{self, Camera, Grid},
    survey::Control,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs,
    io::{self, BufWriter, Read, Write},
    sync::atomic::AtomicBool,
};
type XYZ = [f64; 3];
#[derive(Deserialize)]
struct View {
    /// Camera number; the tile reads its raw image from `{i}.rgb`.
    i: usize,
    r: [XYZ; 3],
    c: XYZ,
    k: [f64; 4],
    w: u32,
    h: u32,
}
impl View {
    fn camera(&self) -> Camera {
        let [fx, fy, cx, cy] = self.k;
        Camera {
            world_to_camera: self.r,
            center: self.c,
            fx,
            fy,
            cx,
            cy,
        }
    }
}
#[derive(Deserialize)]
struct Marker {
    id: String,
    role: String,
    xyz: XYZ,
    observations: Vec<(usize, f64, f64)>,
}
#[derive(Deserialize)]
struct Request {
    views: Vec<View>,
    #[serde(default)]
    marks: Vec<Marker>,
    #[serde(default)]
    gps: Vec<(usize, XYZ)>,
    grid: Option<(f64, f64, f64, u32, u32)>,
    /// Thread budget of the job; every core when absent.
    #[serde(default)]
    threads: Option<usize>,
    /// OBJ frame of the whole grid: left, top, width and height in metres, first vertex number.
    #[serde(default)]
    obj: Option<(f64, f64, f64, f64, u64)>,
}
fn align(q: &Request) -> Result<Value, String> {
    if q.marks.is_empty() {
        let controls = q
            .gps
            .iter()
            .map(|&(i, target)| {
                Ok(Control {
                    local: q.views.get(i).ok_or("GPS index")?.c,
                    target,
                    weight: 1.,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;
        let a = alignment3d::fit(&controls).map_err(|e| format!("GPS {e:?}"))?;
        let err = alignment3d::check(a, &controls).map_err(|e| format!("{e:?}"))?;
        return Ok(
            json!({"scale":a.scale,"rotation":a.rotation,"offset":a.offset,"fitXY":err.xy_rmse,"fitZ":err.z_rmse}),
        );
    }
    let mut rays = Vec::new();
    for m in &q.marks {
        let mut obs = Vec::new();
        for &(i, x, y) in &m.observations {
            let view = q.views.get(i).ok_or("camera index")?;
            if x < 0. || y < 0. || x >= view.w as f64 || y >= view.h as f64 {
                return Err("pixel".into());
            }
            obs.push(gcp::Observation {
                camera_id: i as u32 + 1,
                camera: view.camera(),
                pixel: [x, y],
                sigma_px: 1.,
            });
        }
        rays.push(obs);
    }
    let mut marks = Vec::new();
    for (m, obs) in q.marks.iter().zip(&rays) {
        let role = match m.role.as_str() {
            "control" => net::Role::Control,
            "check" => net::Role::Checkpoint,
            _ => return Err("role".into()),
        };
        marks.push(net::Mark {
            id: &m.id,
            role,
            target: m.xyz,
            sigma_m: 0.05,
            observations: obs,
        });
    }
    let report = net::align(
        &marks,
        net::Policy {
            triangulation: gcp::Policy {
                min_views: 2,
                min_angle_deg: 1.,
                max_error_px: 3.,
                max_hypotheses: 2016,
            },
            min_controls: 3,
            min_checks: 1,
            max_control_residual_m: 0.5,
            max_xy_rmse_m: 0.5,
            max_z_rmse_m: 0.5,
            max_check_3d_m: 1.,
            max_trials: 2048,
        },
    )
    .map_err(|e| format!("GCP {e:?}"))?;
    let a = report.alignment;
    Ok(
        json!({"scale":a.scale,"rotation":a.rotation,"offset":a.offset,"passed":report.passed,"fitted":report.fitted,"rejected":report.rejected_controls,"xy":report.check.xy_rmse,"z":report.check.z_rmse,"residuals":report.checkpoint_residuals}),
    )
}
fn surface(q: &Request, grid: Grid) -> Result<Value, String> {
    let count = grid.width as usize * grid.height as usize;
    if count > 4_000_000 {
        return Err("tile too large".into());
    }
    let read = |path: &str| -> Result<Vec<f32>, String> {
        let data = fs::read(path).map_err(|e| e.to_string())?;
        if data.len() != count * 4 {
            return Err("bad raster size".into());
        }
        Ok(data
            .chunks_exact(4)
            .map(|v| f32::from_le_bytes(v.try_into().unwrap()))
            .collect())
    };
    let dem = read("surface.bin")?;
    let lower = read("lower.bin")?;
    let dtm = ground_filter::filter(
        grid,
        &lower,
        ground_filter::Policy {
            max_radius: 8,
            min_neighbors: 3,
            max_slope: 0.4,
            vertical_tolerance: 0.3,
            max_work_bytes: 256 << 20,
            max_comparisons: 500_000_000,
        },
        || false,
    )
    .map_err(|e| format!("ground {e:?}"))?;
    let write = |path: &str, data: &[u8]| fs::write(path, data).map_err(|e| e.to_string());
    write(
        "ground.bin",
        &dtm.elevations
            .iter()
            .flat_map(|z| z.to_le_bytes())
            .collect::<Vec<u8>>(),
    )?;
    let buffers = q
        .views
        .iter()
        .map(|v| fs::read(format!("{}.rgb", v.i)))
        .collect::<io::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    let images = q
        .views
        .iter()
        .zip(&buffers)
        .map(|(v, rgb)| ortho::Image {
            camera: v.camera(),
            width: v.w,
            height: v.h,
            rgb,
        })
        .collect::<Vec<_>>();
    let threads = q
        .threads
        .unwrap_or_else(|| std::thread::available_parallelism().map_or(1, |n| n.get()));
    let rgba = ortho::Renderer::new(threads.clamp(1, 32))
        .and_then(|r| {
            r.render(
                grid,
                &dem,
                &images,
                None,
                32 << 20,
                1_024_000_000,
                &AtomicBool::new(false),
            )
        })
        .map_err(|e| format!("render {e:?}"))?;
    write("ortho.rgba", &rgba)?;
    let Some((left, top, width_m, height_m, first)) = q.obj else {
        return Ok(json!({"accepted":dtm.accepted,"vertices":0,"faces":0}));
    };
    let model = mesh::terrain(
        grid,
        &dem,
        0.,
        count,
        count * 2,
        (grid.gsd * 12.).max(2.) as f32,
    )
    .map_err(|e| format!("mesh {e:?}"))?;
    // Same text and arithmetic as the former np.savetxt writer in products.py: both
    // print the exact decimal rounded half to even, and serde_json parses floats exactly
    // (float_roundtrip), so the f64 inputs match Python's.
    let mut out = BufWriter::new(fs::File::create("mesh.obj").map_err(|e| e.to_string())?);
    let at = |v: &mesh::Vertex| {
        (
            v.xyz[0] as f64 + grid.origin_x,
            v.xyz[1] as f64 + grid.origin_y,
        )
    };
    let mut text = || -> io::Result<()> {
        for v in &model.vertices {
            let (x, y) = at(v);
            writeln!(out, "v {x:.5} {y:.5} {:.5}", v.xyz[2] as f64)?;
        }
        for v in &model.vertices {
            let (x, y) = at(v);
            let (u, w) = ((x - left) / width_m, 1. - (top - y) / height_m);
            writeln!(out, "vt {u:.8} {w:.8}")?;
        }
        for face in &model.triangles {
            let [a, b, c] = face.map(|i| u64::from(i) + first);
            writeln!(out, "f {a}/{a} {b}/{b} {c}/{c}")?;
        }
        out.flush()
    };
    text().map_err(|e| e.to_string())?;
    Ok(
        json!({"accepted":dtm.accepted,"vertices":model.vertices.len(),"faces":model.triangles.len()}),
    )
}
fn main() -> Result<(), String> {
    let q: Request =
        serde_json::from_reader(io::stdin().take(64 << 20)).map_err(|e| e.to_string())?;
    let result = if let Some((origin_x, origin_y, gsd, width, height)) = q.grid {
        surface(
            &q,
            Grid {
                origin_x,
                origin_y,
                gsd,
                width,
                height,
            },
        )?
    } else {
        align(&q)?
    };
    println!("{result}");
    Ok(())
}
