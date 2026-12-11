//! XLSX has an explicit workbook-memory bound; CSV is the streaming format for larger inputs.
use super::DocumentService;
use crate::data_operations::*;
use crate::error::{EngineError, Result};
use calamine::{DataRef, Reader, Xlsx};
use chrono::Utc;
use serde_json::{Map, Value};
use std::io::{Cursor, Read};
use tokio::sync::mpsc;
use uuid::Uuid;

enum XlsxEvent {
    Headers(Vec<String>, Vec<String>),
    Row(Vec<String>),
}
fn invalid(message: impl Into<String>) -> EngineError {
    EngineError::BadRequest(message.into())
}
fn cell_text(value: &DataRef<'_>, preserve_fraction: bool) -> Result<String> {
    let value = match value {
        DataRef::Empty => String::new(),
        DataRef::String(s) | DataRef::DateTimeIso(s) | DataRef::DurationIso(s) => s.clone(),
        DataRef::SharedString(s) => (*s).to_owned(),
        DataRef::Float(v) if v.is_finite() => v.to_string(),
        DataRef::Int(v) => v.to_string(),
        DataRef::Bool(v) => v.to_string(),
        DataRef::DateTime(v) => {
            let value = v
                .as_datetime()
                .ok_or_else(|| invalid("invalid Excel date/time"))?;
            if value.time().to_string() == "00:00:00" {
                value.date().to_string()
            } else if preserve_fraction {
                value.format("%Y-%m-%dT%H:%M:%S%.f").to_string()
            } else {
                value.format("%Y-%m-%dT%H:%M:%S").to_string()
            }
        }
        _ => return Err(invalid("XLSX contains an unsupported/error cell")),
    };
    if value.len() > MAX_CELL_BYTES {
        return Err(invalid("XLSX cell exceeds 64 KiB"));
    }
    Ok(value)
}
fn scan_xlsx(
    bytes: Vec<u8>,
    requested: Option<String>,
    limits: DataOperationLimits,
    preserve_fraction: bool,
    mut emit: impl FnMut(XlsxEvent) -> Result<()>,
) -> Result<()> {
    if bytes.len() as u64 > limits.xlsx_compressed_bytes {
        return Err(invalid("XLSX compressed quota exceeded"));
    }
    let mut archive =
        zip::ZipArchive::new(Cursor::new(&bytes)).map_err(|e| invalid(e.to_string()))?;
    if archive.len() > 2000 {
        return Err(invalid("XLSX contains too many ZIP entries"));
    }
    let mut expanded = 0u64;
    for index in 0..archive.len() {
        let member = archive
            .by_index(index)
            .map_err(|e| invalid(e.to_string()))?;
        let remaining = limits.xlsx_expanded_bytes.saturating_sub(expanded);
        expanded += std::io::copy(&mut member.take(remaining + 1), &mut std::io::sink())
            .map_err(|e| invalid(e.to_string()))?;
        if expanded > limits.xlsx_expanded_bytes {
            return Err(invalid(
                "XLSX expanded byte quota exceeded; use CSV for larger data",
            ));
        }
    }
    drop(archive);
    let mut workbook = Xlsx::new(Cursor::new(bytes)).map_err(|e| invalid(e.to_string()))?;
    let sheets = workbook.sheet_names().to_vec();
    let sheet = requested
        .or_else(|| sheets.first().cloned())
        .ok_or_else(|| invalid("workbook has no worksheet"))?;
    if !sheets.contains(&sheet) {
        return Err(invalid("requested worksheet does not exist"));
    }
    let mut cells = workbook
        .worksheet_cells_reader(&sheet)
        .map_err(|e| invalid(e.to_string()))?;
    let mut row_index = 0u64;
    let mut row = vec![String::new(); 100];
    let mut used = [false; 100];
    let mut width = 0usize;
    let mut headers: Option<Vec<String>> = None;
    let mut row_seen = false;
    let flush = |index: u64,
                 row: &mut Vec<String>,
                 used: &mut [bool; 100],
                 width: &mut usize,
                 headers: &mut Option<Vec<String>>,
                 emit: &mut dyn FnMut(XlsxEvent) -> Result<()>|
     -> Result<()> {
        if index == 0 {
            let names = row[..*width]
                .iter()
                .map(|s| s.trim().to_owned())
                .collect::<Vec<_>>();
            csv_stream::validate_headers(&names)?;
            emit(XlsxEvent::Headers(names.clone(), sheets.clone()))?;
            *headers = Some(names);
        } else {
            let headers = headers
                .as_ref()
                .ok_or_else(|| invalid("worksheet header must be in row 1"))?;
            if *width > headers.len() {
                return Err(invalid("worksheet has data in an unnamed column"));
            }
            if row.iter().any(|value| !value.trim().is_empty()) {
                emit(XlsxEvent::Row(row[..headers.len()].to_vec()))?;
            }
        }
        row.iter_mut().for_each(String::clear);
        used.fill(false);
        *width = 0;
        Ok(())
    };
    while let Some(cell) = cells.next_cell().map_err(|e| invalid(e.to_string()))? {
        let (r, c) = cell.get_position();
        let r = u64::from(r);
        let c = c as usize;
        if r > limits.max_rows || c >= 100 {
            return Err(invalid(
                "worksheet exceeds configured row quota or 100 columns",
            ));
        }
        if r < row_index {
            return Err(invalid("worksheet cells are not ordered by row"));
        }
        if r != row_index {
            if !row_seen && row_index == 0 {
                return Err(invalid("worksheet header must be in row 1"));
            }
            flush(
                row_index,
                &mut row,
                &mut used,
                &mut width,
                &mut headers,
                &mut emit,
            )?;
            row_index = r;
        }
        if used[c] {
            return Err(invalid("worksheet contains duplicate cells"));
        }
        used[c] = true;
        row[c] = cell_text(cell.get_value(), preserve_fraction)?;
        width = width.max(c + 1);
        row_seen = true;
    }
    if !row_seen {
        return Err(invalid("worksheet is empty"));
    }
    flush(
        row_index,
        &mut row,
        &mut used,
        &mut width,
        &mut headers,
        &mut emit,
    )?;
    Ok(())
}
fn row_channel(
    bytes: Vec<u8>,
    sheet: Option<String>,
    limits: DataOperationLimits,
    preserve_fraction: bool,
) -> (
    mpsc::Receiver<Result<XlsxEvent>>,
    tokio::task::JoinHandle<()>,
) {
    let (sender, receiver) = mpsc::channel(8);
    let handle = tokio::task::spawn_blocking(move || {
        let result = scan_xlsx(bytes, sheet, limits, preserve_fraction, |event| {
            sender
                .blocking_send(Ok(event))
                .map_err(|_| EngineError::Internal("XLSX consumer closed".into()))
        });
        if let Err(error) = result {
            let _ = sender.blocking_send(Err(error));
        }
    });
    (receiver, handle)
}
fn csv_record(row: &[String]) -> Vec<u8> {
    let mut text = row
        .iter()
        .map(|value| {
            if value.contains([',', '"', '\r', '\n']) {
                format!("\"{}\"", value.replace('"', "\"\""))
            } else {
                value.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(",");
    text.push_str("\r\n");
    text.into_bytes()
}
impl DocumentService {
    async fn uploaded_workbook(&self, op: &DataOperation) -> Result<Vec<u8>> {
        if op.progress.uploaded_bytes > self.data_limits.xlsx_compressed_bytes {
            return Err(invalid("XLSX exceeds the memory quota"));
        }
        let mut bytes = Vec::with_capacity(op.progress.uploaded_bytes as usize);
        for sequence in 0..op.progress.uploaded_chunks {
            let chunk = self
                .store
                .data_operation_chunk(op.tenant_id, op.id, "input", sequence)
                .await?
                .ok_or(EngineError::NotFound)?;
            bytes.extend_from_slice(&chunk.bytes);
        }
        if bytes.len() as u64 != op.progress.uploaded_bytes {
            return Err(EngineError::Internal(
                "staged workbook byte count mismatch".into(),
            ));
        }
        Ok(bytes)
    }
    pub(super) async fn preview_operation_xlsx(
        &self,
        op: &DataOperation,
    ) -> Result<DataOperationPreview> {
        let bytes = self.uploaded_workbook(op).await?;
        let (mut receiver, handle) = row_channel(
            bytes,
            op.selected_sheet
                .clone()
                .or_else(|| op.request.sheet.clone()),
            self.data_limits.clone(),
            true,
        );
        let mut preview=DataOperationPreview{columns:vec![],rows:vec![],sheets:vec![],warnings:vec![
            "Reads stored cell values only; formulas/macros/external links are never executed.".into(),
            "Excel numeric cells retain only the precision stored in the workbook. Use Text for identifiers/exact decimal strings.".into(),
            "For Excel timestamps without a timezone, set the workbook UTC offset before validating and importing datetime fields.".into(),
        ]};
        while let Some(event) = receiver.recv().await {
            match event? {
                XlsxEvent::Headers(columns, sheets) => {
                    preview.columns = columns;
                    preview.sheets = sheets;
                }
                XlsxEvent::Row(row) => {
                    let object: Map<String, Value> = preview
                        .columns
                        .iter()
                        .cloned()
                        .zip(row.into_iter().map(Value::String))
                        .collect();
                    preview.rows.push(Value::Object(object));
                    if preview.rows.len() >= 20 {
                        break;
                    }
                }
            }
        }
        drop(receiver);
        handle
            .await
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        Ok(preview)
    }
    async fn save_normalized_chunk(
        &self,
        mut op: DataOperation,
        sequence: u64,
        bytes: Vec<u8>,
        lease: Option<Uuid>,
    ) -> Result<DataOperation> {
        if sequence < op.progress.normalized_chunks {
            let previous = self
                .store
                .data_operation_chunk(op.tenant_id, op.id, "normalized", sequence)
                .await?
                .ok_or(EngineError::NotFound)?;
            if previous.bytes != bytes {
                return Err(EngineError::Conflict(
                    "normalized XLSX content changed on resume".into(),
                ));
            }
            return Ok(op);
        }
        self.current_operation_context(&op).await?;
        if sequence != op.progress.normalized_chunks {
            return Err(EngineError::Internal(
                "normalized chunk sequence gap".into(),
            ));
        }
        let revision = op.revision;
        op.progress.normalized_bytes += bytes.len() as u64;
        op.progress.normalized_chunks += 1;
        if op.progress.normalized_bytes > self.data_limits.max_upload_bytes {
            return Err(invalid(
                "normalized XLSX CSV exceeds the configured upload quota",
            ));
        }
        op.lease_until = Some(Utc::now() + chrono::Duration::seconds(300));
        self.store
            .commit_data_operation(
                op,
                revision,
                lease,
                vec![OperationChunk {
                    stream: "normalized".into(),
                    sequence,
                    bytes,
                    first_row: 0,
                    last_row: 0,
                }],
                vec![],
                &self.data_limits,
            )
            .await
    }
    pub(super) async fn normalize_operation_xlsx(&self, mut op: DataOperation) -> Result<()> {
        let lease = op.lease_token;
        let bytes = self.uploaded_workbook(&op).await?;
        let (mut receiver, handle) = row_channel(
            bytes,
            op.selected_sheet
                .clone()
                .or_else(|| op.request.sheet.clone()),
            self.data_limits.clone(),
            op.source_utc_offset.is_some(),
        );
        let mut pending = Vec::new();
        let mut sequence = 0;
        while let Some(event) = receiver.recv().await {
            let row = match event? {
                XlsxEvent::Headers(columns, _) => columns,
                XlsxEvent::Row(row) => row,
            };
            let encoded = csv_record(&row);
            if encoded.len() > MAX_CSV_ROW_BYTES {
                return Err(invalid("normalized XLSX row exceeds 8 MiB"));
            }
            pending.extend_from_slice(&encoded);
            while pending.len() >= UPLOAD_CHUNK_BYTES {
                let remaining = pending.split_off(UPLOAD_CHUNK_BYTES);
                op = self
                    .save_normalized_chunk(op, sequence, pending, lease)
                    .await?;
                pending = remaining;
                sequence += 1;
            }
        }
        handle
            .await
            .map_err(|e| EngineError::Internal(e.to_string()))?;
        if !pending.is_empty() {
            op = self
                .save_normalized_chunk(op, sequence, pending, lease)
                .await?;
        }
        let revision = op.revision;
        op.progress.normalized_upload = true;
        op.progress.phase = "import".into();
        op.status = DataOperationStatus::Queued;
        op.lease_token = None;
        op.lease_until = None;
        self.store
            .commit_data_operation(op, revision, lease, vec![], vec![], &self.data_limits)
            .await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn workbook(rows: usize) -> Vec<u8> {
        let mut sheet = String::from(
            r#"<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>code</t></is></c><c r="B1" t="inlineStr"><is><t>amount</t></is></c></row>"#,
        );
        for index in 0..rows {
            let row = index + 2;
            sheet.push_str(&format!(r#"<row r="{row}"><c r="A{row}" t="inlineStr"><is><t>ROW-{index}</t></is></c><c r="B{row}" t="inlineStr"><is><t>999999999999999999999999999999999999.99</t></is></c></row>"#));
        }
        sheet.push_str("</sheetData></worksheet>");
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, text) in [
            (
                "[Content_Types].xml",
                r#"<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>"#,
            ),
            (
                "_rels/.rels",
                r#"<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
            ),
            (
                "xl/workbook.xml",
                r#"<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="LargeData" sheetId="1" r:id="rId1"/></sheets></workbook>"#,
            ),
            (
                "xl/_rels/workbook.xml.rels",
                r#"<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>"#,
            ),
            ("xl/worksheets/sheet1.xml", sheet.as_str()),
        ] {
            zip.start_file(name, options).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    #[tokio::test]
    async fn worksheet_selection_preserves_create_retry_and_normalized_import() {
        use crate::{CedarAuthorizer, MemoryDocumentStore, Principal, Role};
        use ovf_core::{AppManifest, AppRegistry};
        use serde_json::json;
        use std::sync::Arc;
        let mut registry = AppRegistry::default();
        registry.register(serde_json::from_value::<AppManifest>(json!({
            "id":"sheet_test","label":"Sheet","version":1,"dependencies":[],
            "doctypes":[{"name":"Entry","label":"Entry","version":1,"fields":[
                {"name":"code","label":"Code","field_type":"text","required":true},
                {"name":"amount","label":"Amount","field_type":"decimal","required":true,"scale":18}
            ]}]
        })).unwrap()).unwrap();
        let service = DocumentService::new(
            Arc::new(registry),
            Arc::new(CedarAuthorizer::new().unwrap()),
            Arc::new(MemoryDocumentStore::new()),
        );
        let actor =
            Principal::from_verified(Uuid::new_v4(), "admin".into(), [Role::Admin]).unwrap();
        let bytes = workbook(3);
        let request: CreateDataOperation = serde_json::from_value(json!({
            "kind":"import","app":"sheet_test","doctype":"Entry","format":"xlsx",
            "filename":"book.xlsx","file_size":bytes.len(),"idempotency_key":"stable-sheet-upload"
        }))
        .unwrap();
        let op = service
            .create_data_operation(&actor, request.clone())
            .await
            .unwrap();
        service
            .upload_data_chunk(&actor, op.id, 0, bytes)
            .await
            .unwrap();
        assert!(service
            .select_data_operation_sheet(&actor, op.id, "Missing".into())
            .await
            .is_err());
        assert!(service
            .read_data_operation(&actor, op.id)
            .await
            .unwrap()
            .sheet
            .is_none());
        let selected = service
            .select_data_operation_sheet(&actor, op.id, "LargeData".into())
            .await
            .unwrap();
        assert_eq!(selected.sheet.as_deref(), Some("LargeData"));
        assert_eq!(
            service
                .create_data_operation(&actor, request)
                .await
                .unwrap()
                .id,
            op.id
        );
        service
            .start_data_operation(&actor, op.id, StartDataOperation::default())
            .await
            .unwrap();
        assert!(matches!(
            service
                .select_data_operation_sheet(&actor, op.id, "LargeData".into())
                .await,
            Err(EngineError::Conflict(_))
        ));
        service
            .run_data_operations(actor.tenant_id(), Some(20))
            .await
            .unwrap();
        let done = service.read_data_operation(&actor, op.id).await.unwrap();
        assert_eq!(done.status, DataOperationStatus::Completed);
        assert_eq!(done.progress.succeeded_rows, 3);
        assert!(done.progress.normalized_upload);
    }

    #[test]
    fn xlsx_over_5000_rows_streams_text_precision_and_enforces_expansion_quota() {
        let bytes = workbook(6001);
        let mut rows = 0;
        let mut last = String::new();
        scan_xlsx(
            bytes.clone(),
            Some("LargeData".into()),
            DataOperationLimits::default(),
            true,
            |event| {
                match event {
                    XlsxEvent::Headers(columns, sheets) => {
                        assert_eq!(columns, ["code", "amount"]);
                        assert_eq!(sheets, ["LargeData"]);
                    }
                    XlsxEvent::Row(row) => {
                        assert_eq!(row[1], "999999999999999999999999999999999999.99");
                        rows += 1;
                        last = row[0].clone();
                    }
                }
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(rows, 6001);
        assert_eq!(last, "ROW-6000");
        let restricted = DataOperationLimits {
            xlsx_expanded_bytes: 1024,
            ..Default::default()
        };
        assert!(
            matches!(scan_xlsx(bytes.clone(),None,restricted,true,|_|Ok(())),Err(EngineError::BadRequest(message)) if message.contains("expanded byte quota"))
        );
        assert!(
            matches!(scan_xlsx(bytes,Some("Missing".into()),DataOperationLimits::default(),true,|_|Ok(())),Err(EngineError::BadRequest(message)) if message.contains("does not exist"))
        );
    }
}
