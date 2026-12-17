//! Bounded file parsing only. Preview/apply still go through DocumentService validation.
use crate::{authenticate, require_runtime, ApiError, AppState};
use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use calamine::{DataRef, Reader, Xlsx};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Cursor, Read},
};

pub const IMPORT_FILE_BYTES: usize = 5 * 1024 * 1024;
const EXPANDED_BYTES: u64 = 32 * 1024 * 1024;
const MAX_ROWS: usize = 5_000;
const MAX_COLUMNS: usize = 100;
const MAX_CELL_BYTES: usize = 64 * 1024;

#[derive(Deserialize)]
pub(crate) struct ParseOptions {
    format: String,
    sheet: Option<String>,
    #[serde(default)]
    update: bool,
}
#[derive(Serialize, Debug)]
pub(crate) struct ParsedFile {
    columns: Vec<String>,
    rows: Vec<Map<String, Value>>,
    sheets: Vec<String>,
    sheet: Option<String>,
    warnings: Vec<String>,
}
fn bad(message: impl Into<String>) -> ApiError {
    ApiError(
        StatusCode::BAD_REQUEST,
        json!({"error":"invalid_import_file","message":message.into()}),
    )
}

fn validate_headers(columns: &[String]) -> Result<(), String> {
    if columns.is_empty() || columns.len() > MAX_COLUMNS {
        return Err("Tệp phải có từ 1 đến 100 cột.".into());
    }
    let mut seen = BTreeSet::new();
    for column in columns {
        if column.trim().is_empty()
            || column.len() > 200
            || column.chars().any(char::is_control)
            || !seen.insert(column.clone())
        {
            return Err(
                "Dòng đầu phải chứa tên cột khác nhau, không rỗng và tối đa 200 ký tự.".into(),
            );
        }
    }
    Ok(())
}
fn parse_csv(bytes: &[u8]) -> Result<ParsedFile, String> {
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    let mut reader = csv::ReaderBuilder::new().flexible(false).from_reader(bytes);
    let columns: Vec<String> = reader
        .headers()
        .map_err(|e| e.to_string())?
        .iter()
        .map(|s| s.trim().to_string())
        .collect();
    validate_headers(&columns)?;
    let mut rows = Vec::new();
    for row in reader.records() {
        let row = row.map_err(|e| e.to_string())?;
        if row.iter().all(|v| v.trim().is_empty()) {
            continue;
        }
        if rows.len() >= MAX_ROWS {
            return Err("Mỗi lần nhập tối đa 5.000 dòng; hãy tách tệp.".into());
        }
        let mut object = Map::new();
        for (name, value) in columns.iter().zip(row.iter()) {
            if value.len() > MAX_CELL_BYTES {
                return Err("Một ô vượt quá 64 KiB.".into());
            }
            object.insert(name.clone(), Value::String(value.to_string()));
        }
        rows.push(object);
    }
    Ok(ParsedFile {
        columns,
        rows,
        sheets: vec![],
        sheet: None,
        warnings: vec![],
    })
}

fn parse_xlsx(bytes: &[u8], requested_sheet: Option<&str>) -> Result<ParsedFile, String> {
    // Read each archive member with an actual decompressed byte limit before XML parsing.
    // Do not trust ZIP's advertised sizes and do not extract any path onto the filesystem.
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    if archive.len() > 2000 {
        return Err("Tệp XLSX chứa quá nhiều thành phần.".into());
    }
    let mut expanded = 0u64;
    for index in 0..archive.len() {
        let member = archive.by_index(index).map_err(|e| e.to_string())?;
        let budget = EXPANDED_BYTES.saturating_sub(expanded);
        let count = std::io::copy(&mut member.take(budget + 1), &mut std::io::sink())
            .map_err(|e| e.to_string())?;
        expanded = expanded.saturating_add(count);
        if expanded > EXPANDED_BYTES {
            return Err("Dữ liệu XLSX sau giải nén vượt quá 32 MiB.".into());
        }
    }
    drop(archive);
    let mut workbook = Xlsx::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    let sheets = workbook.sheet_names().to_vec();
    let sheet = requested_sheet
        .map(str::to_string)
        .or_else(|| sheets.first().cloned())
        .ok_or("Tệp không có trang tính.")?;
    if !sheets.contains(&sheet) {
        return Err("Không tìm thấy trang tính đã chọn.".into());
    }
    let mut cells = workbook
        .worksheet_cells_reader(&sheet)
        .map_err(|e| e.to_string())?;
    let mut matrix: BTreeMap<usize, BTreeMap<usize, String>> = BTreeMap::new();
    let mut cell_count = 0usize;
    while let Some(cell) = cells.next_cell().map_err(|e| e.to_string())? {
        let (row, column) = cell.get_position();
        let (row, column) = (row as usize, column as usize);
        if row > MAX_ROWS || column >= MAX_COLUMNS {
            return Err(
                "Trang tính vượt quá 5.000 dòng dữ liệu hoặc 100 cột. Đặt tiêu đề ở dòng 1.".into(),
            );
        }
        cell_count += 1;
        if cell_count > (MAX_ROWS + 1) * MAX_COLUMNS {
            return Err("Trang tính vượt giới hạn số ô.".into());
        }
        let value = match cell.get_value() {
            DataRef::Empty => String::new(),
            DataRef::String(s) | DataRef::DateTimeIso(s) | DataRef::DurationIso(s) => s.clone(),
            DataRef::SharedString(s) => (*s).to_string(),
            DataRef::Float(n) if n.is_finite() => n.to_string(),
            DataRef::Int(n) => n.to_string(),
            DataRef::Bool(b) => b.to_string(),
            DataRef::DateTime(d) => {
                let dt = d
                    .as_datetime()
                    .ok_or("Ngày giờ trong Excel không hợp lệ.")?;
                if dt.time().to_string() == "00:00:00" {
                    dt.date().to_string()
                } else {
                    dt.format("%Y-%m-%dT%H:%M:%S%.f").to_string()
                }
            }
            _ => {
                return Err(format!(
                    "Ô ở dòng {}, cột {} có giá trị lỗi hoặc không hỗ trợ.",
                    row + 1,
                    column + 1
                ))
            }
        };
        if value.len() > MAX_CELL_BYTES {
            return Err("Một ô vượt quá 64 KiB.".into());
        }
        matrix.entry(row).or_default().insert(column, value);
    }
    let header = matrix.remove(&0).ok_or("Dòng 1 phải chứa tên cột.")?;
    let width = header.keys().max().map(|v| v + 1).unwrap_or(0);
    let columns = (0..width)
        .map(|i| {
            header
                .get(&i)
                .map(|s| s.trim().to_string())
                .unwrap_or_default()
        })
        .collect::<Vec<_>>();
    validate_headers(&columns)?;
    let mut rows = Vec::new();
    for (_, row) in matrix {
        if row.values().all(|v| v.trim().is_empty()) {
            continue;
        }
        if row.keys().any(|i| *i >= columns.len()) {
            return Err("Có dữ liệu trong cột chưa đặt tên.".into());
        }
        let mut object = Map::new();
        for (i, name) in columns.iter().enumerate() {
            object.insert(
                name.clone(),
                Value::String(row.get(&i).cloned().unwrap_or_default()),
            );
        }
        rows.push(object);
    }
    Ok(ParsedFile{columns,rows,sheets,sheet:Some(sheet),warnings:vec![
        "Chỉ đọc giá trị đã lưu của ô; không chạy công thức, macro hoặc liên kết ngoài.".into(),
        "Định dạng Text cho mã và số thập phân cần giữ nguyên độ chính xác; số trong Excel đã chịu giới hạn độ chính xác của Excel.".into(),
        "Ngày giờ có phần giờ cần bổ sung múi giờ trước khi xác nhận nhập trường datetime.".into(),
    ]})
}

pub(crate) async fn parse_file(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path((app, doctype)): Path<(String, String)>,
    Query(options): Query<ParseOptions>,
    body: Bytes,
) -> Result<Json<ParsedFile>, ApiError> {
    let runtime = require_runtime(&state)?;
    let actor = authenticate(runtime, &headers).await?;
    if options.update {
        runtime
            .service
            .check_update_import_access(&actor, &app, &doctype)
            .await?;
    } else {
        runtime
            .service
            .check_import_access(&actor, &app, &doctype)
            .await?;
    }
    if body.is_empty() || body.len() > IMPORT_FILE_BYTES {
        return Err(bad("Tệp phải có dữ liệu và tối đa 5 MiB."));
    }
    let result = tokio::task::spawn_blocking(move || match options.format.as_str() {
        "csv" => parse_csv(&body),
        "xlsx" => parse_xlsx(&body, options.sheet.as_deref()),
        _ => Err("Chỉ hỗ trợ CSV UTF-8 và XLSX.".into()),
    })
    .await
    .map_err(|_| bad("Không thể đọc tệp."))?
    .map_err(bad)?;
    Ok(Json(result))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn csv_handles_quotes_bom_and_preserves_exact_strings() {
        let file = parse_csv(
            "\u{feff}code,amount,note\r\n001,9007199254740993.01,\"a,b\nline\"\r\n".as_bytes(),
        )
        .unwrap();
        assert_eq!(file.rows[0]["code"], "001");
        assert_eq!(file.rows[0]["amount"], "9007199254740993.01");
        assert_eq!(file.rows[0]["note"], "a,b\nline");
        assert!(parse_csv(b"a,a\n1,2").is_err());
        assert!(parse_csv(b"a,b\n1,2,3").is_err());
    }
    #[test]
    fn xlsx_reads_values_without_evaluating_code() {
        let file = parse_xlsx(include_bytes!("../tests/fixtures/import.xlsx"), None).unwrap();
        assert_eq!(file.columns, vec!["code", "amount"]);
        assert_eq!(file.rows[0]["code"], "001");
        assert_eq!(file.rows[0]["amount"], "9007199254740993.01");
        assert!(parse_xlsx(b"not a workbook", None).is_err());
    }

    #[test]
    fn csv_bounds_rows_columns_and_cells() {
        let rows = |count: usize| format!("code\n{}", "1\n".repeat(count));
        assert_eq!(parse_csv(rows(MAX_ROWS).as_bytes()).unwrap().rows.len(), MAX_ROWS);
        assert!(parse_csv(rows(MAX_ROWS + 1).as_bytes()).is_err());
        let header = |count: usize| (0..count).map(|i| format!("c{i}")).collect::<Vec<_>>().join(",");
        assert_eq!(parse_csv(header(MAX_COLUMNS).as_bytes()).unwrap().columns.len(), MAX_COLUMNS);
        assert!(parse_csv(header(MAX_COLUMNS + 1).as_bytes()).is_err());
        let cell = |bytes: usize| format!("code\n{}\n", "x".repeat(bytes));
        assert!(parse_csv(cell(MAX_CELL_BYTES).as_bytes()).is_ok());
        assert!(parse_csv(cell(MAX_CELL_BYTES + 1).as_bytes()).is_err());
    }

    fn column(index: usize) -> String {
        let letter = |n: usize| char::from(b'A' + n as u8);
        if index < 26 {
            letter(index).to_string()
        } else {
            format!("{}{}", letter(index / 26 - 1), letter(index % 26))
        }
    }

    // A header row with `headers` columns and one value at a 1-based row and 0-based column.
    fn sheet(headers: usize, row: usize, col: usize) -> String {
        let cell = |r: usize, c: usize, text: String| {
            format!(r#"<c r="{}{r}" t="inlineStr"><is><t>{text}</t></is></c>"#, column(c))
        };
        let header: String = (0..headers).map(|c| cell(1, c, format!("c{c}"))).collect();
        format!(
            r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">{header}</row><row r="{row}">{}</row></sheetData></worksheet>"#,
            cell(row, col, "x".into())
        )
    }

    // Rebuild the fixture workbook with another sheet and an optional padding member.
    fn workbook(sheet: &str, padding: usize) -> Vec<u8> {
        use std::io::Write;
        let fixture: &[u8] = include_bytes!("../tests/fixtures/import.xlsx");
        let mut source = zip::ZipArchive::new(Cursor::new(fixture)).unwrap();
        let mut out = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for index in 0..source.len() {
            let file = source.by_index(index).unwrap();
            if file.name_raw() != b"xl/worksheets/sheet1.xml" {
                out.raw_copy_file(file).unwrap();
            }
        }
        out.start_file("xl/worksheets/sheet1.xml", options).unwrap();
        out.write_all(sheet.as_bytes()).unwrap();
        if padding > 0 {
            out.start_file("xl/media/padding.bin", options).unwrap();
            out.write_all(&vec![b' '; padding]).unwrap();
        }
        out.finish().unwrap().into_inner()
    }

    #[test]
    fn xlsx_bounds_expansion_rows_and_columns() {
        let rows = parse_xlsx(&workbook(&sheet(1, MAX_ROWS + 1, 0), 0), None).unwrap();
        assert_eq!(rows.rows.len(), 1);
        assert!(parse_xlsx(&workbook(&sheet(1, MAX_ROWS + 2, 0), 0), None).is_err());
        let wide = parse_xlsx(&workbook(&sheet(MAX_COLUMNS, 2, MAX_COLUMNS - 1), 0), None).unwrap();
        assert_eq!(wide.columns.len(), MAX_COLUMNS);
        assert!(parse_xlsx(&workbook(&sheet(MAX_COLUMNS + 1, 2, 0), 0), None).is_err());
        // The padding member alone expands past the limit; the check runs before any sheet is read.
        let bomb = workbook("not a worksheet", EXPANDED_BYTES as usize + 1);
        assert!(bomb.len() < IMPORT_FILE_BYTES);
        let error = parse_xlsx(&bomb, None).unwrap_err();
        assert!(error.contains("32 MiB"), "{error}");
    }
}
