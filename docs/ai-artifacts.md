# Files from the table assistant

An authenticated user can select one column of a draft and request a file. The assistant shows the selected rows before sending. The file describes the supplied snapshot, including unsaved changes. It is not a posted ledger, signed report or copy of an authoritative record.

## API

Send a bearer-authenticated JSON POST to `/api/ai/artifacts`. Example for the demo registry:

```json
{
  "app": "demo",
  "doctype": "ApprovalRequest",
  "table": "items",
  "column": "description",
  "column_label": "Nội dung",
  "first_row": 7,
  "cells": ["Phí kho", "Vận chuyển"],
  "format": "xlsx",
  "steps": ["trim"]
}
```

Include the document UUID as `document_id` for an existing draft. Omit it for a new draft. The server checks the caller's create or update rights, export permissions, the parent table and the child column. It does not fetch different cells, invoke a model, persist an artifact, upload attachments, or require a provider key. Closing the preview discards the browser's temporary download reference.

| Format | Output |
| --- | --- |
| xlsx | One worksheet with source row numbers, filter and frozen heading rows. Numeric field values exceeding 15 digits stay text. |
| csv | UTF-8 with BOM and CRLF. Text resembling a spreadsheet formula is prefixed with an apostrophe. |
| pdf | A4 snapshot with embedded Unicode font, source row labels and page numbers. |
| docx | Editable two-column table with repeating header. |
| pptx | Editable text with up to eight data lines per slide. A long value may span several lines. |
| zip | One file of each of the other five formats. Failure of any renderer aborts the whole bundle. |

The response contains binary bytes with an attachment filename and private no-store caching. There are no macros, external relationships or caller-chosen archive paths. Text cells never become Excel formulas. Use XLSX for identifiers because CSV readers can infer numeric types.

## Execution limits

The optional `steps` recipe accepts at most four named transformations in order: `trim`, `normalize_spaces`, `upper`, `lower`. It runs on a private copy. Each step preserves source row numbers and rechecks the size budget. No program text, path, networking instruction, dynamic plugin or SQL is accepted. The bounded interpreter runs in-process, without a general-purpose Python or JavaScript executor.

The first row is one-based. A request may include 1–100 cells of up to 1,024 UTF-8 bytes each and 16,000 bytes total. Optional `title` and `column_label` may each occupy 128 bytes. At most two render tasks run at once. PDF and ZIP share the document PDF slot. HTTP timeout is 20 seconds and permits are held until rendering ends. PDF and slides are limited to 64 pages each. Generated files are capped at 12 MiB. Invalid formats, unrecognized fields and out-of-bounds input fail without producing a file.

Run `cargo test --locked -p ovf-server --lib ai_artifacts` for the route, format, permission and recipe fixtures.
