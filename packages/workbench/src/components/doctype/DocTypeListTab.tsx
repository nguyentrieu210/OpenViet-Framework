import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Spin, Tag } from "@arco-design/web-react";
import {
  IconDown,
  IconUp,
  IconList,
  IconDownload,
  IconRefresh,
} from "@arco-design/web-react/icon";
import type {
  DocumentRecord,
  FieldMetadata,
  ListResult,
  RegisteredDocType,
} from "../../types";
import {
  csvCell,
  queryFieldName,
  displayValue,
  downloadBlob,
  normalizeListQuery,
  type ListQuery,
} from "../../dataQuery";
import { useWorkbench } from "../../WorkbenchContext";
import { DocumentViews } from "../DocumentViews";
import { FilterEditor } from "../FilterEditor";
import { statusTagColor } from "./formHelpers";

interface Props {
  baseId: string;
  doc: RegisteredDocType;
  tenantId?: string;
  studioMode?: boolean;
  query: ListQuery;
  onQueryChange: (query: ListQuery) => void;
  preferenceKey: string;
  listLoading: boolean;
  listError: string;
  listResult: ListResult | null;
  listColumns: FieldMetadata[];
  showDocNoColumn: boolean;
  showWorkflowColumn: boolean;
  workflowStateLabel: (state?: string) => string;
  onRefresh: () => void;
  onCreateNew: () => void;
  onOpenRecord: (record: DocumentRecord) => void;
}
interface SavedView {
  name: string;
  query: ListQuery;
  columns: string[];
}
const statusLabels: Record<string, string> = {
  draft: "Nháp",
  submitted: "Đã duyệt",
  cancelled: "Đã hủy",
};
function readStorage<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
export function DocTypeListTab({
  baseId,
  doc,
  tenantId,
  studioMode,
  query,
  onQueryChange,
  preferenceKey,
  listLoading,
  listError,
  listResult,
  listColumns,
  showDocNoColumn,
  showWorkflowColumn,
  workflowStateLabel,
  onRefresh,
  onCreateNew,
  onOpenRecord,
}: Props) {
  const { authToken } = useWorkbench();
  const defaultColumns = listColumns.some((f) => f.in_list_view)
    ? listColumns.filter((f) => f.in_list_view).map((f) => f.name)
    : listColumns.slice(0, 3).map((f) => f.name);
  const [selectedColumns, setSelectedColumns] = useState<string[]>(() => {
    const raw = readStorage<unknown>(
      preferenceKey + ":columns",
      defaultColumns,
    );
    return Array.isArray(raw)
      ? raw.filter((v): v is string => typeof v === "string")
      : defaultColumns;
  });
  const [search, setSearch] = useState(query.q);
  const [viewName, setViewName] = useState("");
  const [saved, setSaved] = useState<SavedView[]>(() => {
    const raw = readStorage<unknown>(preferenceKey + ":views", []);
    return Array.isArray(raw)
      ? raw
          .filter(
            (v) => v && typeof v.name === "string" && Array.isArray(v.columns),
          )
          .slice(0, 20)
      : [];
  });
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => setSearch(query.q), [query.q]);
  useEffect(() => {
    if (search === query.q) return;
    const timer = window.setTimeout(
      () => onQueryChange({ ...query, q: search, offset: 0 }),
      // Keep a longer pause for very broad one- and two-character queries.
      search.trim().length === 0 ? 0 : search.trim().length < 3 ? 350 : 180,
    );
    return () => window.clearTimeout(timer);
  }, [search, query, onQueryChange]);
  useEffect(() => {
    try {
      localStorage.setItem(
        preferenceKey + ":columns",
        JSON.stringify(selectedColumns),
      );
    } catch {
      /* Storage can be unavailable. */
    }
  }, [preferenceKey, selectedColumns]);
  const columns = useMemo(
    () => listColumns.filter((f) => selectedColumns.includes(f.name)),
    [listColumns, selectedColumns],
  );
  const rows = listResult?.items ?? [];
  function update(patch: Partial<ListQuery>) {
    onQueryChange({ ...query, ...patch, offset: 0 });
  }
  function sort(field: string) {
    update({
      sort_by: field,
      sort_dir:
        query.sort_by === field && query.sort_dir === "asc" ? "desc" : "asc",
    });
  }
  async function exportPage() {
    setExporting(true);
    setError("");
    try {
      const response = await fetch(`/api/docs/${encodeURIComponent(doc.app)}/${encodeURIComponent(doc.name)}/export/page`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + authToken, 'Content-Type': 'application/json' },
        body: JSON.stringify(rows.map(row => row.id)),
      });
      const allowed = await response.json();
      if (!response.ok) throw new Error(allowed.message || `HTTP ${response.status}`);
      downloadPage(allowed as DocumentRecord[]);
    } catch (error) {
      setError(String(error));
    } finally {
      setExporting(false);
    }
  }
  function downloadPage(authorizedRows: DocumentRecord[]) {
    const header = [
      ...(showDocNoColumn ? ["Số chứng từ"] : []),
      ...columns.map((f) => f.label),
      "Trạng thái",
      ...(showWorkflowColumn ? ["Quy trình"] : []),
    ].map((v) => csvCell(v));
    const content = authorizedRows.map((row) =>
      [
        ...(showDocNoColumn ? [csvCell(row.doc_no)] : []),
        ...columns.map((f) => csvCell(row.data[f.name], f.field_type)),
        csvCell(statusLabels[row.status]),
        ...(showWorkflowColumn
          ? [csvCell(workflowStateLabel(row.workflow_state))]
          : []),
      ].join(","),
    );
    downloadBlob(
      new Blob(["\uFEFF" + [header.join(","), ...content].join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
      doc.name + "-page.csv",
    );
  }
  async function exportAll() {
    setExporting(true);
    setError("");
    try {
      const res = await fetch("/api/reports/export.csv", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + authToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          app: doc.app,
          doctype: doc.name,
          columns: [
            ...(showDocNoColumn ? ["doc_no"] : []),
            ...columns.map((f) => queryFieldName(f.name)),
            "status",
            ...(showWorkflowColumn ? ["workflow_state"] : []),
            "updated_at",
          ],
          q: query.q,
          filters: query.filters,
          status_filter: query.status === "all" ? null : query.status,
          sort_by: query.sort_by,
          sort_dir: query.sort_dir,
        }),
      });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.message || "HTTP " + res.status);
      }
      downloadBlob(await res.blob(), doc.name + "-all.csv");
    } catch (e) {
      setError(String(e));
    } finally {
      setExporting(false);
    }
  }
  function storeViews(next: SavedView[]) {
    try {
      localStorage.setItem(preferenceKey + ":views", JSON.stringify(next));
      setSaved(next);
      setError("");
    } catch {
      setError("Trình duyệt không cho lưu chế độ xem.");
    }
  }
  function saveView() {
    const name = viewName.trim();
    if (!name) return;
    storeViews(
      [
        ...saved.filter((v) => v.name !== name),
        { name, query: { ...query, offset: 0 }, columns: selectedColumns },
      ].slice(-20),
    );
    setNotice("Đã lưu chế độ xem trên trình duyệt này.");
    setViewName("");
  }
  const total = listResult?.total ?? 0;
  const page = Math.floor(query.offset / query.limit) + 1;
  const pages = Math.max(1, Math.ceil(total / query.limit));
  return (
    <>
      <div className="wb-grid-toolbar">
        <input
          type="search"
          className="control control-inline wb-grid-search"
          aria-label="Tìm tất cả bản ghi"
          placeholder="Tìm tất cả bản ghi..."
          maxLength={200}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && search !== query.q) {
              e.preventDefault();
              update({ q: search });
            }
          }}
        />
        <select
          id={baseId + "-status"}
          className="control control-inline"
          aria-label="Trạng thái"
          value={query.status}
          onChange={(e) => update({ status: e.target.value })}
        >
          <option value="all">Tất cả trạng thái</option>
          <option value="draft">Nháp</option>
          <option value="submitted">Đã duyệt</option>
          <option value="cancelled">Đã hủy</option>
        </select>
        <div className="wb-grid-tools">
          <details className="wb-column-picker">
            <summary>
              <IconList aria-hidden="true" /> Cột
            </summary>
            <div className="wb-column-picker-content">
              <strong>Hiển thị cột</strong>
              {listColumns.map((col) => (
                <label key={col.name}>
                  <input
                    type="checkbox"
                    checked={selectedColumns.includes(col.name)}
                    onChange={(e) =>
                      setSelectedColumns((prev) =>
                        e.target.checked
                          ? [...prev, col.name]
                          : prev.filter((n) => n !== col.name),
                      )
                    }
                  />
                  {col.label}
                </label>
              ))}
              <Button
                size="mini"
                onClick={() => setSelectedColumns(defaultColumns)}
              >
                Mặc định
              </Button>
            </div>
          </details>
          <Button
            size="small"
            icon={<IconDownload />}
            onClick={() => void exportPage()}
            disabled={listLoading || exporting || !rows.length}
            title="Xuất trang đang xem"
          >
            CSV
          </Button>
          <Button
            size="small"
            onClick={() => void exportAll()}
            loading={exporting}
            disabled={!columns.length}
          >
            Xuất tất cả
          </Button>
          <Button
            size="small"
            icon={<IconRefresh />}
            onClick={onRefresh}
            loading={listLoading}
          >
            Làm mới
          </Button>
          <Button size="small" type="primary" onClick={onCreateNew}>
            + Tạo mới
          </Button>
        </div>
      </div>
      <div className="wb-query-controls">
        <FilterEditor
          fields={listColumns}
          value={query.filters}
          onApply={(filters) => update({ filters })}
        />
        <details className="wb-filter-editor">
          <summary>Chế độ xem đã lưu</summary>
          <div className="wb-filter-body">
            <div className="panel-actions">
              <input
                className="control"
                aria-label="Tên chế độ xem"
                placeholder="Tên chế độ xem"
                maxLength={80}
                value={viewName}
                onChange={(e) => setViewName(e.target.value)}
              />
              <Button
                size="small"
                disabled={!viewName.trim()}
                onClick={saveView}
              >
                Lưu chế độ xem
              </Button>
            </div>
            {saved.map((view) => (
              <div className="wb-saved-view" key={view.name}>
                <Button
                  size="small"
                  onClick={() => {
                    onQueryChange(normalizeListQuery(view.query));
                    setSelectedColumns(
                      view.columns.filter((n) =>
                        listColumns.some((f) => f.name === n),
                      ),
                    );
                  }}
                >
                  {view.name}
                </Button>
                <Button
                  size="mini"
                  status="danger"
                  aria-label={"Xóa chế độ xem " + view.name}
                  onClick={() =>
                    storeViews(saved.filter((v) => v.name !== view.name))
                  }
                >
                  Xóa
                </Button>
              </div>
            ))}
            {!saved.length && (
              <p className="mono-muted">
                Lưu bộ lọc, sắp xếp và cột cho lần làm việc sau trên trình duyệt
                này.
              </p>
            )}
          </div>
        </details>
      </div>
      {(listError || error) && (
        <Alert
          type="error"
          className="panel-alert"
          content={listError || error}
        />
      )}
      {notice && (
        <Alert
          type="success"
          content={notice}
          closable
          onClose={() => setNotice("")}
        />
      )}
      <DocumentViews doc={doc} fields={listColumns} query={query} onOpenRecord={onOpenRecord}>
      {listLoading && !listResult ? (
        <div className="panel-center">
          <Spin tip="Đang tải dữ liệu..." />
        </div>
      ) : (
        <div className="schema-table-wrap" aria-busy={listLoading}>
          <table className="schema-table wb-data-grid">
            <caption className="visually-hidden">
              {doc.label}
              {studioMode ? " · " + tenantId : ""}
            </caption>
            <thead>
              <tr>
                {showDocNoColumn && (
                  <th scope="col">
                    <button
                      className="wb-sort-header"
                      onClick={() => sort("doc_no")}
                    >
                      Số chứng từ
                    </button>
                  </th>
                )}
                {columns.map((col) => (
                  <th
                    scope="col"
                    key={col.name}
                    aria-sort={
                      query.sort_by === queryFieldName(col.name)
                        ? query.sort_dir === "desc"
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                  >
                    <button
                      className="wb-sort-header"
                      disabled={["json", "geolocation"].includes(
                        col.field_type,
                      )}
                      onClick={() => sort(queryFieldName(col.name))}
                    >
                      {col.label}
                      {query.sort_by === queryFieldName(col.name) ? (
                        query.sort_dir === "desc" ? (
                          <IconDown />
                        ) : (
                          <IconUp />
                        )
                      ) : (
                        " ↕"
                      )}
                    </button>
                  </th>
                ))}
                <th scope="col">Trạng thái</th>
                {showWorkflowColumn && <th scope="col">Quy trình</th>}
                {studioMode && <th scope="col">Phiên bản</th>}
                <th scope="col">
                  <button
                    className="wb-sort-header"
                    onClick={() => sort("updated_at")}
                  >
                    Cập nhật ↕
                  </button>
                </th>
                <th scope="col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {!rows.length ? (
                <tr>
                  <td colSpan={columns.length + 6} className="table-empty-cell">
                    Không có bản ghi phù hợp.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id}>
                    {showDocNoColumn && (
                      <td>
                        <code>{row.doc_no ?? "—"}</code>
                      </td>
                    )}
                    {columns.map((col) => (
                      <td
                        key={col.name}
                        className={
                          ["integer", "decimal"].includes(col.field_type)
                            ? "wb-numeric-cell"
                            : undefined
                        }
                      >
                        {displayValue(row.data[col.name])}
                      </td>
                    ))}
                    <td>
                      <Tag color={statusTagColor(row.status)} size="small">
                        {statusLabels[row.status]}
                      </Tag>
                    </td>
                    {showWorkflowColumn && (
                      <td>{workflowStateLabel(row.workflow_state)}</td>
                    )}
                    {studioMode && <td>v{row.version}</td>}
                    <td>{new Date(row.updated_at).toLocaleString("vi-VN")}</td>
                    <td>
                      <Button
                        size="mini"
                        disabled={listLoading}
                        onClick={() => onOpenRecord(row)}
                      >
                        Mở
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
      <div className="wb-pagination" aria-label="Phân trang">
        <span aria-live="polite">
          {total ? query.offset + 1 : 0}–
          {Math.min(query.offset + rows.length, total)} / {total} bản ghi
        </span>
        <label>
          Số dòng{" "}
          <select
            className="control control-inline"
            aria-label="Số dòng mỗi trang"
            value={query.limit}
            onChange={(e) => update({ limit: Number(e.target.value) })}
          >
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <Button
          size="small"
          disabled={listLoading || query.offset === 0}
          onClick={() => onQueryChange({ ...query, offset: 0 })}
        >
          Đầu
        </Button>
        <Button
          size="small"
          disabled={listLoading || query.offset === 0}
          onClick={() =>
            onQueryChange({
              ...query,
              offset: Math.max(0, query.offset - query.limit),
            })
          }
        >
          Trước
        </Button>
        <span>
          Trang {page}/{pages}
        </span>
        <Button
          size="small"
          disabled={listLoading || query.offset + query.limit >= total}
          onClick={() =>
            onQueryChange({ ...query, offset: query.offset + query.limit })
          }
        >
          Sau
        </Button>
        <Button
          size="small"
          disabled={listLoading || query.offset + query.limit >= total}
          onClick={() =>
            onQueryChange({ ...query, offset: (pages - 1) * query.limit })
          }
        >
          Cuối
        </Button>
      </div>
      </DocumentViews>
    </>
  );
}
