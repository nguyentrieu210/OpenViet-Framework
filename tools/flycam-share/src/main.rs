use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path},
    http::{HeaderMap, StatusCode as Code},
    response::Html,
    routing::{delete, get, post},
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Seek, SeekFrom},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
const BAD: Code = Code::BAD_REQUEST;
const MISS: Code = Code::NOT_FOUND;
const FULL: Code = Code::INSUFFICIENT_STORAGE;
const TTL: u64 = 86400;
const MAX: usize = 32 << 20;
static WRITER: Mutex<()> = Mutex::new(());
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Map {
    ranges: BTreeMap<u8, [u32; 4]>,
    center: [f64; 2],
    sizes: Vec<u32>,
}
fn token() -> String {
    let mut bytes = [0u8; 24];
    getrandom::fill(&mut bytes).expect("random");
    bytes.iter().map(|v| format!("{v:02x}")).collect()
}
fn valid(s: &str) -> bool {
    s.len() == 48 && s.bytes().all(|c| c.is_ascii_hexdigit())
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn origin(h: &HeaderMap) -> Result<(), Code> {
    if h.get("origin").and_then(|v| v.to_str().ok())
        != std::env::var("SHARE_ORIGIN").ok().as_deref()
        || h.get("x-flycam").and_then(|v| v.to_str().ok()) != Some("1")
    {
        return Err(Code::FORBIDDEN);
    }
    Ok(())
}
fn count(m: &Map) -> Result<usize, Code> {
    if !m.center.iter().all(|x| (0.0..=1.0).contains(x))
        || m.ranges.len() != 7
        || m.sizes.len() > 2000
    {
        return Err(BAD);
    }
    let mut n = 0u64;
    for z in 14..=20 {
        let [a, b, c, d] = *m.ranges.get(&z).ok_or(BAD)?;
        if a >= c || b >= d || c > 1 << z || d > 1 << z {
            return Err(BAD);
        }
        n += u64::from(c - a) * u64::from(d - b);
    }
    if n != m.sizes.len() as u64 {
        return Err(BAD);
    }
    Ok(n as usize)
}
// Only the 256 px WebP frames emitted by the tile encoder. Never serve client HTML.
fn frame(tile: &[u8]) -> bool {
    let mut cursor = 12;
    let mut image = false;
    while cursor + 8 <= tile.len() {
        let tag = &tile[cursor..cursor + 4];
        let size = u32::from_le_bytes(tile[cursor + 4..cursor + 8].try_into().unwrap()) as usize;
        cursor += 8;
        if size > tile.len() - cursor {
            return false;
        }
        let data = &tile[cursor..cursor + size];
        match tag {
            b"VP8X" if cursor == 20 && size == 10 && data[4..] == [255, 0, 0, 255, 0, 0] => (),
            b"ICCP" | b"ALPH" if !image => (),
            b"VP8 " if !image && size >= 10 && data[3..10] == [157, 1, 42, 0, 1, 0, 1] => {
                image = true
            }
            b"VP8L"
                if !image
                    && size >= 5
                    && data[0] == 47
                    && (u32::from_le_bytes(data[1..5].try_into().unwrap()) & 0x0fff_ffff)
                        == (255 | (255 << 14)) =>
            {
                image = true
            }
            _ => return false,
        }
        cursor += size + (size & 1);
    }
    image && cursor == tile.len()
}
fn check(data: &[u8]) -> Result<Map, Code> {
    let len = u32::from_le_bytes(data.get(..4).ok_or(BAD)?.try_into().unwrap()) as usize;
    if len > 32768 {
        return Err(BAD);
    }
    let m: Map = serde_json::from_slice(data.get(4..4 + len).ok_or(BAD)?).map_err(|_| BAD)?;
    count(&m)?;
    let mut rest = &data[len + 4..];
    for &size in &m.sizes {
        let tile = rest.get(..size as usize).ok_or(BAD)?;
        if !(20..=524288).contains(&size)
            || &tile[..4] != b"RIFF"
            || &tile[8..12] != b"WEBP"
            || u32::from_le_bytes(tile[4..8].try_into().unwrap()) != size - 8
            || !frame(tile)
        {
            return Err(BAD);
        }
        rest = &rest[tile.len()..];
    }
    if !rest.is_empty() {
        return Err(BAD);
    }
    Ok(m)
}
fn sweep() -> Result<u64, Code> {
    let mut used = 0;
    for row in fs::read_dir(".").map_err(|_| FULL)? {
        let path = row.map_err(|_| FULL)?.path();
        if !valid(path.file_name().and_then(|x| x.to_str()).unwrap_or("")) {
            continue;
        }
        let saved = fs::read_to_string(path.join("expires"))
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0);
        if saved <= now() {
            fs::remove_dir_all(path).map_err(|_| FULL)?
        } else {
            used += fs::metadata(path.join("data")).map_err(|_| FULL)?.len()
                + fs::metadata(path.join("index")).map_err(|_| FULL)?.len()
                + 32768
        }
    }
    Ok(used)
}
async fn save(h: HeaderMap, body: Bytes) -> Result<Json<serde_json::Value>, Code> {
    origin(&h)?;
    tokio::task::spawn_blocking(move || store(body))
        .await
        .map_err(|_| FULL)?
}
fn store(body: Bytes) -> Result<Json<serde_json::Value>, Code> {
    let _guard = WRITER.lock().map_err(|_| FULL)?;
    let map = check(&body)?;
    if sweep()? + body.len() as u64 + 32768 + map.sizes.len() as u64 * 64 > 512 << 20 {
        return Err(FULL);
    }
    let id = token();
    let key = token();
    let expires = now() + TTL;
    fs::create_dir(&id).map_err(|_| FULL)?;
    let offset = 4 + u32::from_le_bytes(body[..4].try_into().unwrap()) as usize;
    let mut index = BTreeMap::new();
    let mut sizes = map.sizes.iter();
    let mut pos = 0u64;
    for (z, [a, b, c, d]) in &map.ranges {
        for x in *a..*c {
            for y in *b..*d {
                let size = *sizes.next().unwrap();
                index.insert(format!("{z}/{x}/{y}.webp"), (pos, size));
                pos += size as u64;
            }
        }
    }
    let meta = json!({"ranges":map.ranges,"center":map.center,"minzoom":14,"maxzoom":20,"tiles":["{z}/{x}/{y}.webp"]});
    let html = include_str!("../../flycam/viewer.html").replace("/*CONFIG*/", &meta.to_string());
    for (name, bytes) in [
        ("data", &body[offset..]),
        ("index", &serde_json::to_vec(&index).unwrap()[..]),
        ("page", html.as_bytes()),
        ("key", key.as_bytes()),
        ("expires", expires.to_string().as_bytes()),
    ] {
        if fs::write(format!("{id}/{name}"), bytes).is_err() {
            let _ = fs::remove_dir_all(&id);
            return Err(FULL);
        }
    }
    Ok(Json(json!({"id":id,"key":key,"expires":expires})))
}
fn alive(id: &str) -> Result<(), Code> {
    if !valid(id)
        || fs::read_to_string(format!("{id}/expires"))
            .ok()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0)
            <= now()
    {
        return Err(MISS);
    }
    Ok(())
}
async fn page(Path(id): Path<String>) -> Result<Html<String>, Code> {
    alive(&id)?;
    Ok(Html(
        fs::read_to_string(format!("{id}/page")).map_err(|_| MISS)?,
    ))
}
async fn tile(
    Path((id, z, x, y)): Path<(String, u8, u32, String)>,
) -> Result<([(&'static str, &'static str); 1], Vec<u8>), Code> {
    alive(&id)?;
    let index: BTreeMap<String, (u64, u32)> =
        serde_json::from_slice(&fs::read(format!("{id}/index")).map_err(|_| MISS)?)
            .map_err(|_| MISS)?;
    let &(offset, size) = index.get(&format!("{z}/{x}/{y}")).ok_or(MISS)?;
    let mut f = fs::File::open(format!("{id}/data")).map_err(|_| MISS)?;
    f.seek(SeekFrom::Start(offset)).map_err(|_| MISS)?;
    let mut buf = vec![0; size as usize];
    f.read_exact(&mut buf).map_err(|_| MISS)?;
    Ok(([("content-type", "image/webp")], buf))
}
async fn revoke(h: HeaderMap, Path(id): Path<String>) -> Result<Code, Code> {
    origin(&h)?;
    let _guard = WRITER.lock().map_err(|_| FULL)?;
    alive(&id)?;
    let key = fs::read_to_string(format!("{id}/key")).map_err(|_| MISS)?;
    if h.get("x-revoke").and_then(|v| v.to_str().ok()) != Some(&key) {
        return Err(Code::FORBIDDEN);
    }
    fs::remove_dir_all(id).map_err(|_| FULL)?;
    Ok(Code::NO_CONTENT)
}
#[tokio::main(worker_threads = 2)]
async fn main() {
    std::env::var("SHARE_ORIGIN").expect("origin");
    let port = std::env::var("SHARE_PORT")
        .unwrap_or_else(|_| "29482".into())
        .parse::<u16>()
        .unwrap();
    let socket = tokio::net::TcpListener::bind(("127.0.0.1", port))
        .await
        .unwrap();
    tokio::spawn(async {
        loop {
            if let Ok(_guard) = WRITER.lock() {
                let _ = sweep();
            }
            tokio::time::sleep(std::time::Duration::from_secs(300)).await;
        }
    });
    let app = Router::new()
        .route("/flycam/maps", post(save))
        .route("/flycam/maps/{id}", delete(revoke))
        .route("/flycam/maps/{id}/", get(page))
        .route("/flycam/maps/{id}/{z}/{x}/{y}", get(tile))
        .layer(DefaultBodyLimit::max(MAX));
    axum::serve(socket, app).await.unwrap()
}
#[test]
fn rejects_bad() {
    assert!(check(&[]).is_err());
    assert!(check(&[255; 8]).is_err());
    assert!(alive("../").is_err());
    assert!(origin(&HeaderMap::new()).is_err());
}

#[test]
fn only_map_tiles() {
    assert!(!frame(&[0; 20]));
    let bad = Map {
        ranges: (14..=20).map(|z| (z, [0, 0, 1, 1])).collect(),
        sizes: vec![42; 6],
        center: [0.5, 0.2],
    };
    assert!(count(&bad).is_err());
    let mut correct = bad;
    correct.sizes.push(43);
    assert_eq!(count(&correct), Ok(7));
    correct.ranges.insert(20, [12, 3, 1, 2]);
    assert!(count(&correct).is_err());
}
