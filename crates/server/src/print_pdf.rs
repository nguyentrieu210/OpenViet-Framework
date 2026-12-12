//! Native, bounded PDF output from typed fields. No HTML, script, network or filesystem template input.
use crate::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    extract::{Path, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use ovf_engine::experience::{PreparedPrint, PrintRequest};
use printpdf::{Mm, PdfDocument};
use serde_json::{json, Value};
use std::{
    io::Cursor,
    sync::{Arc, LazyLock},
    time::Duration,
};
use tokio::sync::Semaphore;
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

pub(crate) static PDF_SLOT: LazyLock<Arc<Semaphore>> =
    LazyLock::new(|| Arc::new(Semaphore::new(1)));
const FONT: &[u8] = include_bytes!("../assets/fonts/DejaVuSans.ttf");
const MAX_TEXT_BYTES: usize = 128 * 1024;
const MAX_PAGES: usize = 64;

fn bad(message: impl Into<String>) -> ApiError {
    ApiError(
        StatusCode::UNPROCESSABLE_ENTITY,
        json!({"error":"print_failed","message":message.into()}),
    )
}

pub(crate) async fn print_source(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
) -> Result<Response, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    let record = rt
        .service
        .read_print_source(&actor, &app, &doctype, id)
        .await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(record)).into_response())
}

pub(crate) async fn document_pdf(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype, id)): Path<(String, String, Uuid)>,
    Json(input): Json<PrintRequest>,
) -> Result<Response, ApiError> {
    let rt = require_runtime(&state)?;
    let actor = authenticate(rt, &headers).await?;
    let prepared = rt
        .service
        .prepare_document_print(&actor, &app, &doctype, id, input)
        .await?;
    let permit = PDF_SLOT.clone().try_acquire_owned().map_err(|_| ApiError(
        StatusCode::TOO_MANY_REQUESTS, json!({"error":"print_busy","message":"Một bản PDF đang được xử lý. Vui lòng thử lại sau."})
    ))?;
    let task = tokio::task::spawn_blocking(move || {
        // If the HTTP request times out, the permit remains held until the bounded task finishes.
        let _permit = permit;
        render_pdf(prepared)
    });
    let bytes = tokio::time::timeout(Duration::from_secs(20), task)
        .await
        .map_err(|_| {
            ApiError(
                StatusCode::GATEWAY_TIMEOUT,
                json!({"error":"print_timeout","message":"Không thể tạo PDF trong thời hạn."}),
            )
        })?
        .map_err(|_| bad("PDF renderer could not finish"))??;
    let mut response = bytes.into_response();
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/pdf"),
    );
    response.headers_mut().insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::from_str(&format!("attachment; filename=\"document-{id}.pdf\""))
            .map_err(|_| bad("invalid PDF filename"))?,
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response.headers_mut().insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    Ok(response)
}

fn value_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(text) => text.clone(),
        Value::Bool(value) => if *value { "Có" } else { "Không" }.into(),
        Value::Array(rows) => rows
            .iter()
            .enumerate()
            .map(|(index, row)| {
                let text = if let Some(object) = row.as_object() {
                    object
                        .iter()
                        .map(|(key, value)| format!("{key}: {}", value_text(value)))
                        .collect::<Vec<_>>()
                        .join(" · ")
                } else {
                    value_text(row)
                };
                format!("{}. {text}", index + 1)
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => serde_json::to_string_pretty(value).unwrap_or_default(),
    }
}
#[derive(Clone, Debug)]
struct Line {
    text: String,
    size: f32,
    gap: f32,
}
fn wrap(
    text: &str,
    size: f32,
    width_mm: f32,
    face: &ttf_parser::Face<'_>,
) -> Result<Vec<String>, ApiError> {
    let width_units = width_mm / 0.352_778 / size * f32::from(face.units_per_em());
    let normalized: String = text.nfc().collect();
    let mut output = Vec::new();
    for paragraph in normalized.split('\n') {
        let mut line = String::new();
        let mut width = 0.0f32;
        let mut last_space = None;
        for ch in paragraph.chars() {
            let ch = if ch == '\t' { ' ' } else { ch };
            if ch.is_control() {
                continue;
            }
            let glyph = face.glyph_index(ch).ok_or_else(|| {
                bad(format!(
                    "Font PDF không hỗ trợ ký tự U+{:04X}.",
                    u32::from(ch)
                ))
            })?;
            let advance = f32::from(face.glyph_hor_advance(glyph).unwrap_or(0));
            if width + advance > width_units && !line.is_empty() {
                if let Some(at) = last_space {
                    let suffix = line.split_off(at);
                    output.push(line.trim_end().to_string());
                    line = suffix.trim_start().to_string();
                    width = line
                        .chars()
                        .map(|c| {
                            face.glyph_index(c)
                                .and_then(|g| face.glyph_hor_advance(g))
                                .unwrap_or(0) as f32
                        })
                        .sum();
                } else {
                    output.push(std::mem::take(&mut line));
                    width = 0.0;
                }
                last_space = None;
            }
            if ch == ' ' {
                last_space = Some(line.len());
            }
            line.push(ch);
            width += advance;
        }
        output.push(line);
    }
    Ok(output)
}
fn render_pdf(data: PreparedPrint) -> Result<Vec<u8>, ApiError> {
    let reference = format!(
        "{} · v{} · {} · {}",
        data.reference, data.version, data.state, data.updated_at
    );
    render_with_reference(data, reference)
}

pub(crate) fn render_with_reference(
    data: PreparedPrint,
    reference: String,
) -> Result<Vec<u8>, ApiError> {
    let mut text_bytes = data.title.len() + data.letterhead.len() + data.footer.len();
    let mut raw = vec![
        (data.letterhead.clone(), 10.0f32, 2.0f32),
        (data.title.clone(), 18.0, 3.0),
        (reference, 9.0, 4.0),
    ];
    for field in data.fields {
        let value = value_text(&field.value);
        text_bytes += field.label.len() + value.len();
        if text_bytes > MAX_TEXT_BYTES {
            return Err(bad("Nội dung bản in vượt giới hạn 128 KiB."));
        }
        raw.push((field.label, 11.0, 1.0));
        raw.push((value, 10.0, 4.0));
    }
    let (mut width, mut height) = match data.page_size.as_str() {
        "A5" => (148.0f32, 210.0f32),
        "Letter" => (215.9, 279.4),
        _ => (210.0, 297.0),
    };
    if data.landscape {
        std::mem::swap(&mut width, &mut height);
    }
    let face = ttf_parser::Face::parse(FONT, 0).map_err(|_| bad("embedded PDF font is invalid"))?;
    let mut pages: Vec<Vec<Line>> = vec![Vec::new()];
    let mut used = 0.0f32;
    let footer_lines = wrap(&data.footer, 8.0, width - 28.0, &face)?;
    if footer_lines.len() > 8 {
        return Err(bad("Chân trang tối đa 8 dòng trên khổ giấy đã chọn."));
    }
    let available = height - 34.0 - footer_lines.len() as f32 * 3.5;
    for (text, size, gap) in raw {
        if text.is_empty() {
            continue;
        }
        let lines = wrap(&text, size, width - 28.0, &face)?;
        let count = lines.len();
        for (index, text) in lines.into_iter().enumerate() {
            let gap = if index + 1 == count { gap } else { 0.0 };
            let advance = size * 0.352_778 * 1.45 + gap;
            if used + advance > available {
                pages.push(Vec::new());
                used = 0.0;
                if pages.len() > MAX_PAGES {
                    return Err(bad(
                        "Bản in vượt giới hạn 64 trang. Hãy chọn ít trường hơn.",
                    ));
                }
            }
            pages
                .last_mut()
                .expect("one page")
                .push(Line { text, size, gap });
            used += advance;
        }
    }
    let page_count = pages.len();
    let (doc, first_page, first_layer) =
        PdfDocument::new(&data.title, Mm(width), Mm(height), "Content");
    let font = doc
        .add_external_font(Cursor::new(FONT))
        .map_err(|_| bad("cannot embed PDF font"))?;
    for (index, lines) in pages.into_iter().enumerate() {
        let (page, layer) = if index == 0 {
            (first_page, first_layer)
        } else {
            doc.add_page(Mm(width), Mm(height), "Content")
        };
        let layer = doc.get_page(page).get_layer(layer);
        let mut y = height - 17.0;
        for line in lines {
            layer.use_text(&line.text, line.size, Mm(14.0), Mm(y), &font);
            y -= line.size * 0.352_778 * 1.45 + line.gap;
        }
        let footer_y = 14.0 + footer_lines.len() as f32 * 3.5;
        for (line_index, text) in footer_lines.iter().enumerate() {
            layer.use_text(
                text,
                8.0,
                Mm(14.0),
                Mm(footer_y - line_index as f32 * 3.5),
                &font,
            );
        }
        layer.use_text(
            format!("Trang {} / {}", index + 1, page_count),
            8.0,
            Mm(width - 40.0),
            Mm(8.0),
            &font,
        );
    }
    let bytes = doc
        .save_to_bytes()
        .map_err(|_| bad("PDF serialization failed"))?;
    if bytes.len() > 8 * 1024 * 1024 {
        return Err(bad("PDF vượt giới hạn 8 MiB."));
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ovf_engine::experience::PrintField;
    fn print_data(value: &str) -> PreparedPrint {
        PreparedPrint {
            title: "Phiếu tiếng Việt: Đặng Nguyễn".into(),
            reference: "QA-001".into(),
            version: 2,
            state: "draft".into(),
            updated_at: "2026-12-09T08:00:00Z".into(),
            page_size: "A5".into(),
            landscape: false,
            letterhead: "Công ty Việt Nam".into(),
            footer: "Dữ liệu được kiểm soát quyền truy cập".into(),
            fields: vec![PrintField {
                label: "Nội dung".into(),
                value: Value::String(value.into()),
            }],
        }
    }
    #[test]
    fn unicode_wrap_and_multipage_pdf_use_embedded_font() {
        let text = "Giải pháp dữ liệu tiếng Việt và bảo vệ thông tin. ".repeat(600);
        let pdf = render_pdf(print_data(&text)).unwrap_or_else(|_| panic!("valid Vietnamese PDF"));
        assert!(pdf.starts_with(b"%PDF"));
        let raw = String::from_utf8_lossy(&pdf);
        assert!(
            raw.contains("/FontFile2") || raw.contains("/FontFile3"),
            "font embedded"
        );
        let parsed =
            printpdf::lopdf::Document::load_mem(&pdf).expect("read generated PDF structure");
        let pages = parsed.get_pages();
        assert!(
            pages.len() > 1,
            "long Vietnamese text produces multiple actual PDF pages"
        );
        // lopdf 0.31 can inspect page objects but explicitly does not decode
        // Identity-H embedded fonts. Use an independent real PDF reader for
        // this text/searchability contract instead of accepting its placeholder.
        use std::io::Write;
        use std::process::{Command, Stdio};
        let mut reader = Command::new("pdftotext")
            .args(["-enc", "UTF-8", "-", "-"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("PDF regression requires Poppler pdftotext; install poppler-utils for tests");
        reader
            .stdin
            .take()
            .expect("PDF reader stdin")
            .write_all(&pdf)
            .expect("send generated PDF to independent reader");
        let output = reader.wait_with_output().expect("read PDF text");
        assert!(
            output.status.success(),
            "PDF reader rejected output: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        let extracted = String::from_utf8(output.stdout).expect("PDF text is UTF-8");
        let extracted = extracted.split_whitespace().collect::<Vec<_>>().join(" ");
        assert!(
            extracted.contains("Đặng Nguyễn"),
            "embedded Unicode text remains searchable"
        );
        assert!(
            extracted.contains("Công ty Việt Nam"),
            "Vietnamese letterhead survives rendering"
        );
        assert!(!raw.contains("/JavaScript"));
        let face = ttf_parser::Face::parse(FONT, 0).unwrap();
        let lines =
            wrap("Đặng Nguyễn Trần Lê".repeat(20).as_str(), 10.0, 40.0, &face).unwrap_or_default();
        assert!(lines.len() > 5);
        assert!(lines.iter().all(|line| !line.is_empty()));
    }
    #[test]
    fn oversize_text_and_unsupported_glyphs_fail_explicitly() {
        assert!(render_pdf(print_data(&"A".repeat(MAX_TEXT_BYTES + 1))).is_err());
        let face = ttf_parser::Face::parse(FONT, 0).unwrap();
        assert!(wrap("\u{10FFFF}", 10.0, 40.0, &face).is_err());
    }
}
