import {useDocumentFetch} from '../WorkbenchContext';
import { openDataOperations, operationOwner } from "../dataOperations";
import { WorkbookUtcOffset } from "./WorkbookUtcOffset";
import { useState } from "react";
import { Alert, Button, Tag } from "@arco-design/web-react";
import type {
  FieldMetadata,
  RegisteredDocType,
  ValidationError,
} from "../types";
import {
  csvCell,
  displayValue,
  downloadBlob,
  responseJson,
  type ListQuery,
} from "../dataQuery";
import { normalizeSearchText } from "../registries";
import { useWorkbench } from "../WorkbenchContext";
interface ParsedFile {
  columns: string[];
  rows: Record<string, unknown>[];
  sheets: string[];
  sheet: string | null;
  warnings: string[];
}
interface ImportRow {
  row: number;
  status: "valid" | "invalid" | "applied";
  data?: Record<string, unknown>;
  document_id?: string;
  doc_no?: string;
  errors: ValidationError[];
}
interface ImportResult {
  batch_id: string;
  mode: "preview" | "apply";
  total_rows: number;
  valid_rows: number;
  applied_rows: number;
  failed_rows: number;
  rows: ImportRow[];
}
export function DataImportPanel({
  doc,
  fields,
  listQuery,
  onApplied,
}: {
  doc: RegisteredDocType;
  fields: FieldMetadata[];
  listQuery: ListQuery;
  onApplied: () => void;
}) {
  const documentFetch = useDocumentFetch();
  const { authToken, principal, documentScope } = useWorkbench();
  const [file, setFile] = useState<File | null>(null);
  const [updateExisting, setUpdateExisting] = useState(false);
  const [utcOffset, setUtcOffset] = useState("");
  const [parsed, setParsed] = useState<ParsedFile | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [batch, setBatch] = useState(() => crypto.randomUUID());
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [partial, setPartial] = useState(false);
  const [page, setPage] = useState(0);
  const eligible = fields.filter(
    (f) => !f.read_only && (updateExisting || f.field_type !== "table"),
  );
  const base =
    "/api/docs/" +
    encodeURIComponent(doc.app) +
    "/" +
    encodeURIComponent(doc.name) +
    "/import/";
  function invalidate() {
    setBatch(crypto.randomUUID());
    setResult(null);
    setPartial(false);
    setPage(0);
  }
  async function parseFile(next: File, sheet?: string) {
    setBusy(true);
    setError("");
    setParsed(null);
    invalidate();
    if (next !== file) setUtcOffset("");
    setFile(next);
    try {
      if (next.size > 5 * 1024 * 1024) {
        if (updateExisting) throw new Error("Tệp cập nhật tối đa 5 MiB. Chia tệp và giữ nguyên cột id, version.");
        openDataOperations({ kind: "import", app: doc.app, doctype: doc.name, file: next, ownerKey: operationOwner(principal, documentScope) });
        return;
      }
      const format = next.name.toLowerCase().endsWith(".xlsx")
        ? "xlsx"
        : next.name.toLowerCase().endsWith(".csv")
          ? "csv"
          : "";
      if (!format) throw new Error("Chọn tệp CSV hoặc XLSX.");
      const qs = new URLSearchParams({ format });
      if (sheet) qs.set("sheet", sheet);
      if (updateExisting) qs.set("update", "true");
      const data = await responseJson<ParsedFile>(
        await documentFetch(base + "parse?" + qs, {
          method: "POST",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type":
              format === "csv"
                ? "text/csv"
                : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          },
          body: next,
        }),
      );
      if (updateExisting && !["id", "version"].every(column => data.columns.includes(column))) {
        throw new Error("Tệp cập nhật cần hai cột id và version.");
      }
      setParsed(data);
      const mapped: Record<string, string> = {};
      for (const col of data.columns) {
        if (updateExisting && ["id", "version"].includes(col)) continue;
        const field = eligible.find(
          (f) =>
            normalizeSearchText(f.name) === normalizeSearchText(col) ||
            normalizeSearchText(f.label) === normalizeSearchText(col),
        );
        if (field) mapped[col] = field.name;
      }
      setMapping(mapped);
    } catch (e) {
      const message = String(e);
      if (!updateExisting && /vượt.*5[.,]?000|tối đa 5[.,]?000|5 MiB|5000 (?:rows|entries)|Mỗi lần nhập/i.test(message)) {
        openDataOperations({ kind: "import", app: doc.app, doctype: doc.name, file: next, ownerKey: operationOwner(principal, documentScope) });
      } else setError(message);
    } finally {
      setBusy(false);
    }
  }
  async function run(apply: boolean) {
    if (!parsed) return;
    setBusy(true);
    setError("");
    try {
      const chosen = Object.fromEntries(
        Object.entries(mapping).filter(([, target]) => target),
      );
      if (!Object.keys(chosen).length)
        throw new Error("Ánh xạ ít nhất một cột dữ liệu.");
      if (new Set(Object.values(chosen)).size !== Object.values(chosen).length)
        throw new Error("Mỗi trường đích chỉ được nhận một cột nguồn.");
      const data = await responseJson<ImportResult>(
        await documentFetch(base + (updateExisting ? `update?apply=${apply}` : apply ? "apply" : "preview"), {
          method: "POST",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            rows: parsed.rows,
            mapping: chosen,
            batch_id: batch,
            source_utc_offset: file?.name.toLowerCase().endsWith(".xlsx") ? utcOffset.trim() || undefined : undefined,
          }),
        }),
      );
      setResult(data);
      setPage(0);
      if (apply && data.applied_rows) onApplied();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function exportDraftIdentifiers() {
    setBusy(true);
    setError("");
    try {
      const response = await documentFetch("/api/reports/export.csv", {
        method: "POST",
        headers: { Authorization: "Bearer " + authToken, "Content-Type": "application/json" },
        body: JSON.stringify({
          app: doc.app, doctype: doc.name, columns: ["id", "version"],
          status_filter: "draft", q: listQuery.q, filters: listQuery.filters,
          sort_by: listQuery.sort_by, sort_dir: listQuery.sort_dir,
        }),
      });
      if (!response.ok) await responseJson(response);
      downloadBlob(await response.blob(), doc.name + "-draft-versions.csv");
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }
  function exportResult() {
    if (!result) return;
    const rows = [
      ["Dòng", "Kết quả", "Số chứng từ", "ID", "Lỗi"]
        .map((x) => csvCell(x))
        .join(","),
      ...result.rows.map((r) =>
        [
          r.row,
          r.status,
          r.doc_no ?? "",
          r.document_id ?? "",
          r.errors
            .map((e) => (e.field ? e.field + ": " : "") + e.message)
            .join("; "),
        ]
          .map((x) => csvCell(x))
          .join(","),
      ),
    ];
    downloadBlob(
      new Blob(["\uFEFF" + rows.join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
      doc.name + "-import-result.csv",
    );
  }
  const canApply =
    Boolean(result?.valid_rows) &&
    Boolean(result?.mode === "apply" || !result?.failed_rows || partial);
  return (
    <div className="wb-import-panel">
      <h2 className="panel-h2">Nhập dữ liệu CSV / XLSX</h2>
      <p>
        Nhập nhanh tối đa 5 MiB và 5.000 dòng. Tệp lớn hơn tự chuyển sang tác vụ chạy nền,
        có thể tiếp tục sau gián đoạn và xem lỗi từng dòng.
      </p>
      <label><input type="checkbox" checked={updateExisting} disabled={busy || Boolean(parsed)} onChange={event => setUpdateExisting(event.target.checked)} /> Cập nhật bản nháp theo cột id và version</label>
      {updateExisting && <>
        <Button disabled={busy} onClick={() => void exportDraftIdentifiers()}>Xuất mã và phiên bản bản nháp</Button>
        <p>Thêm các cột cần đổi vào CSV. Ô bảng con có dữ liệu chứa mảng JSON thay toàn bộ bảng con.</p>
      </>}
      {!updateExisting && <Button onClick={() => openDataOperations({ kind: "import", app: doc.app, doctype: doc.name, ownerKey: operationOwner(principal, documentScope) })}>Nhập chạy nền / tệp lớn</Button>}
      <label className="wb-file-button">
        {busy ? "Đang xử lý..." : "Chọn tệp CSV / XLSX"}
        <input
          type="file"
          accept=".csv,.xlsx"
          disabled={busy}
          onChange={(e) => {
            const next = e.target.files?.[0];
            if (next) void parseFile(next);
            e.target.value = "";
          }}
        />
      </label>
      {file && <span className="mono-muted"> {file.name}</span>}
      {error && <Alert type="error" className="panel-alert" content={error} />}
      {parsed && (
        <>
          <div className="panel-actions">
            <Tag>{parsed.rows.length} dòng</Tag>
            <Tag>{parsed.columns.length} cột</Tag>
            {!!parsed.sheets.length && (
              <label>
                Sheet{" "}
                <select
                  className="control control-inline"
                  aria-label="Sheet cần nhập"
                  disabled={busy}
                  value={parsed.sheet ?? ""}
                  onChange={(e) => {
                    if (file) void parseFile(file, e.target.value);
                  }}
                >
                  {parsed.sheets.map((name) => (
                    <option key={name}>{name}</option>
                  ))}
                </select>
              </label>
            )}
          </div>
          {parsed.warnings.map((warning, i) => (
            <Alert key={i} type="warning" content={warning} />
          ))}
          <fieldset
            disabled={busy || result?.mode === "apply"}
            className="form-fieldset"
          >
            <legend>Ánh xạ cột</legend>
            {file?.name.toLowerCase().endsWith(".xlsx") && <WorkbookUtcOffset value={utcOffset} onChange={value => {
              setUtcOffset(value);
              invalidate();
            }} />}
            <div className="wb-import-mapping">
              {parsed.columns.filter(column => !updateExisting || !["id", "version"].includes(column)).map((col) => (
                <label key={col}>
                  {col}
                  <select
                    className="control"
                    aria-label={"Ánh xạ " + col}
                    value={mapping[col] ?? ""}
                    onChange={(e) => {
                      setMapping({ ...mapping, [col]: e.target.value });
                      invalidate();
                    }}
                  >
                    <option value="">Bỏ qua cột</option>
                    {eligible.map((f) => (
                      <option key={f.name} value={f.name}>
                        {f.label}
                        {f.required ? " *" : ""} ({f.name})
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </fieldset>
          <details>
            <summary>Xem dữ liệu nguồn (10 dòng đầu)</summary>
            <div className="schema-table-wrap">
              <table className="schema-table">
                <thead>
                  <tr>
                    {parsed.columns.map((c) => (
                      <th key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {parsed.rows.slice(0, 10).map((row, i) => (
                    <tr key={i}>
                      {parsed.columns.map((c) => (
                        <td key={c}>{displayValue(row[c])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          <div className="panel-actions">
            <Button
              disabled={busy || result?.mode === "apply"}
              loading={busy}
              onClick={() => void run(false)}
            >
              Kiểm tra dữ liệu
            </Button>
            <Button
              type="primary"
              disabled={busy || !canApply}
              onClick={() => void run(true)}
            >
              {result?.mode === "apply"
                ? "Thử lại cùng lô"
                : updateExisting ? "Cập nhật bản nháp đã kiểm tra" : "Nhập dữ liệu đã kiểm tra"}
            </Button>
            {result && (
              <Button disabled={busy} onClick={exportResult}>
                Tải kết quả từng dòng
              </Button>
            )}
            {result?.mode === "apply" && (
              <Button
                disabled={busy}
                onClick={() => {
                  invalidate();
                  setParsed(null);
                  setFile(null);
                  setMapping({});
                }}
              >
                Chọn lô khác
              </Button>
            )}
          </div>
          {result && (
            <>
              <Alert
                className="panel-alert"
                type={result.failed_rows ? "warning" : "success"}
                content={
                  (result.mode === "preview"
                    ? "Kiểm tra: "
                    : "Kết quả nhập: ") +
                  result.total_rows +
                  " dòng · " +
                  result.valid_rows +
                  " hợp lệ · " +
                  result.applied_rows +
                  " đã nhập · " +
                  result.failed_rows +
                  " lỗi"
                }
              />
              {result.mode === "preview" && result.failed_rows > 0 && (
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={partial}
                    onChange={(e) => setPartial(e.target.checked)}
                  />
                  Nhập những dòng hợp lệ; các dòng lỗi giữ trong báo cáo để sửa
                  và nhập sau.
                </label>
              )}
              <div className="schema-table-wrap">
                <table className="schema-table">
                  <thead>
                    <tr>
                      <th>Dòng</th>
                      <th>Kết quả</th>
                      <th>Chứng từ</th>
                      <th>Chi tiết lỗi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.slice(page * 50, page * 50 + 50).map((row) => (
                      <tr key={row.row}>
                        <td>{row.row}</td>
                        <td>
                          <Tag
                            color={row.status === "invalid" ? "red" : "green"}
                          >
                            {row.status}
                          </Tag>
                        </td>
                        <td>{row.doc_no || row.document_id || "—"}</td>
                        <td>
                          {row.errors.map((e, i) => (
                            <div key={i}>
                              {e.field ? e.field + ": " : ""}
                              {e.message}
                            </div>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="wb-pagination">
                <Button
                  size="mini"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                >
                  Trước
                </Button>
                <span>
                  Trang {page + 1}/
                  {Math.max(1, Math.ceil(result.rows.length / 50))}
                </span>
                <Button
                  size="mini"
                  disabled={(page + 1) * 50 >= result.rows.length}
                  onClick={() => setPage(page + 1)}
                >
                  Sau
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
