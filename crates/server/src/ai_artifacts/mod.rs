//! Draft snapshots, never authoritative reports. Render only explicitly submitted cells.
mod office;
mod sandbox;
mod slides;
#[cfg(test)]
mod tests;

use crate::{authenticate, print_pdf, require_runtime, ApiError, AppState};
use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Router,
};
use ovf_core::FieldType;
use ovf_engine::experience::{PreparedPrint, PrintField};
use serde::Deserialize;
use serde_json::json;
use std::{
    io::{Cursor, Write},
    time::Duration,
};
use uuid::Uuid;
use zip::{write::SimpleFileOptions, ZipWriter};

type Result<T> = std::result::Result<T, ApiError>;
fn error(code: StatusCode, msg: &str) -> ApiError {
    ApiError(code, json!({"error":msg}))
}
fn invalid() -> ApiError {
    error(
        StatusCode::BAD_REQUEST,
        "Kiểm tra định dạng, tên cột và vùng chọn từ 1 đến 100 ô.",
    )
}
fn failed() -> ApiError {
    error(
        StatusCode::UNPROCESSABLE_ENTITY,
        "Không thể tạo tệp từ vùng đã chọn.",
    )
}
fn busy() -> ApiError {
    error(
        StatusCode::TOO_MANY_REQUESTS,
        "Máy chủ đang tạo tệp. Vui lòng thử lại sau.",
    )
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Format {
    Csv,
    Xlsx,
    Pdf,
    Docx,
    Pptx,
    Zip,
}
impl Format {
    fn info(self) -> (&'static str, &'static str) {
        match self {
            Self::Csv => ("csv", "text/csv; charset=utf-8"),
            Self::Xlsx => (
                "xlsx",
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            ),
            Self::Pdf => ("pdf", "application/pdf"),
            Self::Docx => (
                "docx",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            ),
            Self::Pptx => (
                "pptx",
                "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            ),
            Self::Zip => ("zip", "application/zip"),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    format: Format,
    #[serde(default)]
    title: String,
    #[serde(default)]
    column_label: String,
    app: String,
    doctype: String,
    document_id: Option<Uuid>,
    table: String,
    column: String,
    first_row: usize,
    cells: Vec<String>,
    #[serde(default)]
    steps: Vec<sandbox::Step>,
}

impl Request {
    fn validate(&self) -> Result<()> {
        let names = [&self.app, &self.doctype, &self.table, &self.column];
        if names
            .iter()
            .any(|s| s.trim().is_empty() || s.len() > 128 || s.chars().any(invalid_label))
            || [&self.title, &self.column_label]
                .iter()
                .any(|s| s.len() > 128 || s.chars().any(invalid_label))
            || !(1..=100).contains(&self.cells.len())
            || !(1..=1_000_000).contains(&self.first_row)
            || self.steps.len() > 4
            || self.cells.iter().any(|s| {
                s.len() > 1024
                    || s.chars()
                        .any(|c| invalid_label(c) && !matches!(c, '\t' | '\r' | '\n'))
            })
            || self.cells.iter().map(String::len).sum::<usize>() > 16_000
        {
            return Err(invalid());
        }
        Ok(())
    }
}

fn invalid_label(c: char) -> bool {
    c.is_control() || matches!(c, '\u{fffe}' | '\u{ffff}')
}

// The renderer has no handles to credentials, application state, documents or transport.
struct Snapshot {
    title: String,
    label: String,
    first: usize,
    cells: Vec<String>,
    numeric: bool,
}
impl Snapshot {
    fn from_request(req: Request, kind: FieldType) -> Result<Self> {
        let cells = sandbox::execute(req.cells, &req.steps)?;
        let label = if req.column_label.trim().is_empty() {
            req.column
        } else {
            req.column_label
        };
        let title = if req.title.trim().is_empty() {
            "Dữ liệu đã chọn".to_owned()
        } else {
            req.title
        };
        Ok(Self {
            title,
            label,
            first: req.first_row,
            cells,
            numeric: matches!(kind, FieldType::Decimal | FieldType::Integer),
        })
    }
    fn subtitle(&self) -> String {
        format!(
            "Dòng {}–{}  ·  {} ô  ·  Bản nháp",
            self.first,
            self.first + self.cells.len() - 1,
            self.cells.len()
        )
    }
    fn rows(&self) -> impl Iterator<Item = (usize, &str)> {
        self.cells
            .iter()
            .enumerate()
            .map(|(i, s)| (self.first + i, s.as_str()))
    }
    fn render(&self, format: Format) -> Result<Vec<u8>> {
        match format {
            Format::Csv => self.csv(),
            Format::Xlsx => self.xlsx(),
            Format::Docx => self.docx(),
            Format::Pptx => self.pptx(),
            Format::Pdf => self.pdf(),
            Format::Zip => {
                let mut z = Archive::new();
                for fmt in [
                    Format::Csv,
                    Format::Xlsx,
                    Format::Docx,
                    Format::Pptx,
                    Format::Pdf,
                ] {
                    z.add(&format!("openviet.{}", fmt.info().0), self.render(fmt)?)?;
                }
                z.finish()
            }
        }
    }
    fn csv(&self) -> Result<Vec<u8>> {
        fn safe(value: &str) -> String {
            if value.starts_with(['\t', '\r', '\n'])
                || value
                    .trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
                    .starts_with(['=', '+', '-', '@'])
                    && !decimal(value)
            {
                format!("'{value}")
            } else {
                value.to_owned()
            }
        }
        let mut writer = csv::WriterBuilder::new()
            .terminator(csv::Terminator::CRLF)
            .from_writer(vec![0xef, 0xbb, 0xbf]);
        writer
            .write_record(["Dòng", &safe(&self.label)])
            .map_err(|_| failed())?;
        for (n, v) in self.rows() {
            writer
                .write_record([n.to_string(), safe(v)])
                .map_err(|_| failed())?;
        }
        writer.into_inner().map_err(|_| failed())
    }
    fn pdf(&self) -> Result<Vec<u8>> {
        let fields = self
            .rows()
            .map(|(n, s)| PrintField {
                label: format!("Dòng {n}"),
                value: json!(if s.is_empty() { "—" } else { s }),
            })
            .collect();
        let prepared = PreparedPrint {
            title: self.title.clone(),
            letterhead: "OPENVIET     /     TRỢ LÝ BẢNG".into(),
            footer: "OpenViet   ·   Dữ liệu từ vùng chọn".into(),
            reference: String::new(),
            version: 0,
            state: String::new(),
            updated_at: String::new(),
            page_size: "A4".into(),
            landscape: false,
            fields,
        };
        print_pdf::render_with_reference(
            prepared,
            format!("{}  ·  {}", self.label, self.subtitle()),
        )
        .map_err(|e| error(e.0, e.1["message"].as_str().unwrap_or("Không thể tạo PDF.")))
    }
}

fn decimal(value: &str) -> bool {
    let raw = value.strip_prefix(['+', '-']).unwrap_or(value);
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|v| v.is_ascii_digit());
    raw.split_once('.')
        .map_or_else(|| digits(raw), |(a, b)| digits(a) && digits(b))
}

struct Archive(ZipWriter<Cursor<Vec<u8>>>);
impl Archive {
    fn new() -> Self {
        Self(ZipWriter::new(Cursor::new(Vec::new())))
    }
    fn add(&mut self, path: &str, content: impl AsRef<[u8]>) -> Result<()> {
        self.0
            .start_file(
                path,
                SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
            )
            .map_err(|_| failed())?;
        self.0.write_all(content.as_ref()).map_err(|_| failed())
    }
    fn finish(self) -> Result<Vec<u8>> {
        self.0
            .finish()
            .map(|buf| buf.into_inner())
            .map_err(|_| failed())
    }
}

pub(crate) fn routes() -> Router<AppState> {
    Router::new().route(
        "/api/ai/artifacts",
        post(generate).layer(DefaultBodyLimit::max(104 * 1024)),
    )
}

async fn generate(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response> {
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    let req: Request = serde_json::from_slice(&body).map_err(|_| invalid())?;
    req.validate()?;
    let format = req.format;
    let kind = rt
        .service
        .authorize_table_selection(
            &actor,
            &req.app,
            &req.doctype,
            req.document_id,
            &req.table,
            &req.column,
        )
        .await?;
    let slot = SLOTS.try_acquire().map_err(|_| busy())?;
    let pdf = if matches!(format, Format::Pdf | Format::Zip) {
        Some(
            print_pdf::PDF_SLOT
                .clone()
                .try_acquire_owned()
                .map_err(|_| busy())?,
        )
    } else {
        None
    };
    let job = tokio::task::spawn_blocking(move || {
        let _permits = (slot, pdf);
        Snapshot::from_request(req, kind)?.render(format)
    });
    let bytes = tokio::time::timeout(Duration::from_secs(20), job)
        .await
        .map_err(|_| error(StatusCode::GATEWAY_TIMEOUT, "Tạo tệp quá thời hạn."))?
        .map_err(|_| failed())??;
    if bytes.is_empty() || bytes.len() > 12 * 1024 * 1024 {
        return Err(failed());
    }
    let (ext, mime) = format.info();
    let disposition = format!("attachment; filename=\"openviet.{ext}\"");
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CONTENT_DISPOSITION, disposition.as_str()),
            (header::CACHE_CONTROL, "private, no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    )
        .into_response())
}
