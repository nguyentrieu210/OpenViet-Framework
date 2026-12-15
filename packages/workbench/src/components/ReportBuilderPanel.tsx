import {useDocumentFetch} from '../WorkbenchContext';
import type {IDockviewPanelProps} from 'dockview-react';
import {IconMore} from '@arco-design/web-react/icon';
import {ListPopover} from './doctype/DocumentOverlays';
import {OpenPanels} from './doctype/OpenPanels';
import { openDataOperations, operationOwner } from "../dataOperations";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Alert, Button, Spin, Tabs } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import type { ReportResult, SavedReport, RegisteredDocType } from "../types";
import {
  downloadBlob,
  queryFieldName,
  responseJson,
  type ReportAggregate,
} from "../dataQuery";
import { savedReportQuery, type ReportQuery } from "../reports";
import { computeFieldPermissions } from "./doctype/formHelpers";
import { FilterEditor } from "./FilterEditor";
import { ReportResultView } from "./ReportResultView";
import { ReportDashboard } from "./ReportDashboard";

export function ReportBuilderPanel({containerApi}:IDockviewPanelProps) {
  const documentFetch = useDocumentFetch();
  const {
    metadata,
    health,
    authToken,
    principal,
    permissions,
    openSessionDialog,workspaceApp,studioMode,workspace,documentScope,
  } = useWorkbench();
  const docs = useMemo(
    () => metadata.getDocTypes().filter((d) => !d.is_child),
    [metadata],
  );
  function makeQuery(doc?: RegisteredDocType): ReportQuery {
    const hidden = doc
      ? computeFieldPermissions(doc.app, doc.name, permissions, principal)
          .hiddenFields
      : new Set<string>();
    return {
      app: doc?.app ?? "",
      doctype: doc?.name ?? "",
      columns:
        doc?.fields
          .filter((f) => f.field_type !== "table" && !hidden.has(f.name))
          .map((f) => queryFieldName(f.name)) ?? [],
      q: "",
      filters: [],
      group_by: null,
      aggregates: [],
      status_filter: null,
      sort_by: "updated_at",
      sort_dir: "desc",
      limit: 50,
      offset: 0,
    };
  }
  const [query, setQuery] = useState<ReportQuery>(() => makeQuery(docs[0]));
  const [chart, setChart] = useState<"table" | "bar" | "kpi">("table");
  const [activeTab, setActiveTab] = useState("report");
  const [name, setName] = useState("");
  const [label, setLabel] = useState("");
  const [saved, setSaved] = useState<SavedReport[]>([]);
  const [result, setResult] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const requestRef = useRef(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const doc = docs.find((d) => d.app === query.app && d.name === query.doctype);
  const canUse = Boolean(health?.documents_enabled && authToken && principal);
  const hidden = doc
    ? computeFieldPermissions(doc.app, doc.name, permissions, principal)
        .hiddenFields
    : new Set<string>();
  const fields =
    doc?.fields.filter(
      (f) => f.field_type !== "table" && !hidden.has(f.name),
    ) ?? [];
  const numeric = fields.filter((f) =>
    ["integer", "decimal"].includes(f.field_type),
  );
  useEffect(() => {
    if (!query.app && docs[0]) setQuery(makeQuery(docs[0]));
  }, [docs, query.app]);
  const loadSaved = useCallback(async () => {
    if (!canUse) return;
    try {
      setSaved(
        await responseJson<SavedReport[]>(
          await documentFetch("/api/reports", {
            headers: { Authorization: "Bearer " + authToken },
          }),
        ),
      );
    } catch (e) {
      setError(String(e));
    }
  }, [canUse, authToken]);
  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);
  function patch(update: Partial<ReportQuery>) {
    requestRef.current += 1;
    setLoading(false);
    setQuery((prev) => ({ ...prev, ...update, offset: 0 }));
    setResult(null);
  }
  async function run(next = query) {
    if (!canUse) return;
    const requestId = ++requestRef.current;
    setQuery(next);
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const data = await responseJson<ReportResult>(
        await documentFetch("/api/reports/run", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(next),
        }),
      );
      if (requestId === requestRef.current) setResult(data);
    } catch (e) {
      if (requestId === requestRef.current) {
        if (/report exceeds|100000 records|32 MiB/i.test(String(e))) {
          setNotice("Báo cáo vượt phạm vi xử lý nhanh; đã chuyển sang tác vụ chạy nền.");
          openDataOperations({ kind: "report", app: next.app, doctype: next.doctype, query: next, autoStart: true, ownerKey: operationOwner(principal, documentScope) });
        } else setError(String(e));
      }
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }
  async function exportCsv() {
    setExporting(true);
    setError("");
    try {
      const res = await documentFetch("/api/reports/export.csv", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + authToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ...query, offset: 0 }),
      });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.message || "Không xuất được báo cáo.");
      }
      downloadBlob(
        await res.blob(),
        query.app + "_" + query.doctype + "_complete.csv",
      );
    } catch (e) {
      if (/report exceeds|100000 records|32 MiB/i.test(String(e))) {
        openDataOperations({ kind: "export", app: query.app, doctype: query.doctype, query, autoStart: true, ownerKey: operationOwner(principal, documentScope) });
      } else setError(String(e));
    } finally {
      setExporting(false);
    }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!canUse || !name.trim() || !label.trim()) return;
    setSaving(true);
    setError("");
    try {
      const savedReport = await responseJson<SavedReport>(
        await documentFetch("/api/reports", {
          method: "PUT",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            name: name.trim(),
            label: label.trim(),
            app: query.app,
            doctype: query.doctype,
            columns: query.columns,
            group_by: query.group_by,
            status_filter: query.status_filter,
            chart_type: chart,
            query_options: {
              q: query.q,
              filters: query.filters,
              sort_by: query.sort_by,
              sort_dir: query.sort_dir,
              aggregates: query.aggregates,
            },
          }),
        }),
      );
      await loadSaved();
      setNotice("Đã lưu báo cáo " + savedReport.label);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }
  function openSaved(report: SavedReport) {
    requestRef.current += 1;
    setLoading(false);
    setQuery(savedReportQuery(report));
    setName(report.name);
    setLabel(report.label);
    setChart(
      ["bar", "kpi"].includes(report.chart_type)
        ? (report.chart_type as "bar" | "kpi")
        : "table",
    );
    setResult(null);
    setActiveTab("report");
  }
  async function remove(report: SavedReport) {
    if (!window.confirm("Xóa báo cáo đã lưu " + report.label + "?")) return;
    try {
      const res = await documentFetch("/api/reports/" + report.id, {
        method: "DELETE",
        headers: { Authorization: "Bearer " + authToken },
      });
      if (!res.ok) throw new Error("Không xóa được báo cáo.");
      await loadSaved();
    } catch (e) {
      setError(String(e));
    }
  }
  function updateAggregate(index: number, update: Partial<ReportAggregate>) {
    patch({
      aggregates: query.aggregates.map((a, i) =>
        i === index ? { ...a, ...update } : a,
      ),
    });
  }
  return (
    <section className="panel wb-report-builder">
      <div className="panel-title-row">
        <div>
          <h1 className="panel-h1">Báo cáo & Dashboard</h1>
          <p className="panel-subtitle">
            Chọn nguồn dữ liệu rồi chạy báo cáo. Chọn “Nhóm theo” để đếm hoặc tính tổng từng nhóm.
          </p>
        </div>
        <div className="panel-actions">
          <Button
            type="primary"
            size="small"
            disabled={!canUse}
            loading={loading}
            onClick={() => void run()}
          >
            Chạy báo cáo
          </Button>
          <ListPopover label="Tùy chọn báo cáo" trigger={<IconMore/>}>
            {close=><div className="doc-more-actions">
          <Button
            size="small"
            disabled={!canUse}
            loading={exporting}
            onClick={() => {close(); void exportCsv();}}
          >
            Xuất CSV đầy đủ
          </Button>
          <Button disabled={!canUse || loading} onClick={() => {close();openDataOperations({ kind: "report", app: query.app, doctype: query.doctype, query, autoStart: true, ownerKey: operationOwner(principal, documentScope) });}}>Chạy báo cáo nền</Button>
          <Button disabled={!canUse || exporting} onClick={() => {close();openDataOperations({ kind: "export", app: query.app, doctype: query.doctype, query, autoStart: true, ownerKey: operationOwner(principal, documentScope) });}}>Xuất CSV lớn</Button>
            </div>}
          </ListPopover>
          {workspaceApp&&!studioMode&&!workspace&&<OpenPanels dock={containerApi}/>}
        </div>
      </div>
      {!canUse && (
        <Alert
          type="info"
          content="Đăng nhập để truy vấn dữ liệu được phân quyền."
          action={<Button onClick={openSessionDialog}>Đăng nhập</Button>}
        />
      )}
      {error && <Alert type="error" className="panel-alert" content={error} />}{" "}
      {notice && (
        <Alert type="success" className="panel-alert" content={notice} />
      )}
      <Tabs activeTab={activeTab} onChange={setActiveTab}>
        <Tabs.TabPane key="report" title="Thiết kế báo cáo">
          <div className="form-grid report-criteria">
            <label>
              Nguồn dữ liệu
              <select
                className="control"
                aria-label="DocType báo cáo"
                value={query.app + "." + query.doctype}
                onChange={(e) => {
                  const selected = docs.find(
                    (d) => d.app + "." + d.name === e.target.value,
                  );
                  requestRef.current += 1;
                  setLoading(false);
                  setQuery(makeQuery(selected));
                  setResult(null);
                  setName("");
                  setLabel("");
                }}
              >
                {docs.map((d) => (
                  <option
                    key={d.app + "." + d.name}
                    value={d.app + "." + d.name}
                  >
                    {d.label}{docs.some(other=>other!==d&&other.label===d.label)?' ('+d.app+')':''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Tìm kiếm
              <input
                className="control"
                value={query.q}
                maxLength={200}
                onChange={(e) => patch({ q: e.target.value })}
              />
            </label>
            <label>
              Trạng thái
              <select
                className="control"
                value={query.status_filter ?? ""}
                onChange={(e) =>
                  patch({ status_filter: e.target.value || null })
                }
              >
                <option value="">Tất cả</option>
                <option value="draft">Nháp</option>
                <option value="submitted">Đã duyệt</option>
                <option value="cancelled">Đã hủy</option>
              </select>
            </label>
            <label>
              Nhóm theo
              <select
                className="control"
                aria-label="Nhóm báo cáo theo"
                value={query.group_by ?? ""}
                onChange={(e) =>
                  patch({
                    group_by: e.target.value || null,
                    aggregates: e.target.value
                      ? query.aggregates.length
                        ? query.aggregates
                        : [{ op: "count", alias: "count" }]
                      : [],
                  })
                }
              >
                <option value="">Không nhóm — bảng chi tiết</option>
                <option value="status">Trạng thái chứng từ</option>
                <option value="created_by">Người tạo</option>
                {fields
                  .filter(
                    (f) => !["json", "geolocation"].includes(f.field_type),
                  )
                  .map((f) => (
                    <option key={f.name} value={queryFieldName(f.name)}>
                      {f.label}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Hiển thị
              <select
                className="control"
                value={chart}
                onChange={(e) => setChart(e.target.value as typeof chart)}
              >
                <option value="table">Bảng</option>
                <option value="bar">Biểu đồ cột ngang + bảng</option>
                <option value="kpi">Thẻ KPI + bảng</option>
              </select>
            </label>
            {!query.group_by && (
              <label>
                Sắp xếp
                <select
                  className="control"
                  value={query.sort_by}
                  onChange={(e) => patch({ sort_by: e.target.value })}
                >
                  <option value="updated_at">Ngày cập nhật</option>
                  <option value="created_at">Ngày tạo</option>
                  {fields
                    .filter(
                      (f) => !["json", "geolocation"].includes(f.field_type),
                    )
                    .map((f) => (
                      <option key={f.name} value={queryFieldName(f.name)}>
                        {f.label}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {!query.group_by && (
              <label>
                Thứ tự
                <select
                  className="control"
                  value={query.sort_dir}
                  onChange={(e) =>
                    patch({ sort_dir: e.target.value as "asc" | "desc" })
                  }
                >
                  <option value="asc">Tăng dần</option>
                  <option value="desc">Giảm dần</option>
                </select>
              </label>
            )}
          </div>
          <FilterEditor
            fields={fields}
            value={query.filters}
            onApply={(filters) => patch({ filters })}
          />
          {!query.group_by && (
            <details>
              <summary>Cột báo cáo ({query.columns.length})</summary>
              <div className="wb-role-picker">
                {fields.map((f) => (
                  <label key={f.name}>
                    <input
                      type="checkbox"
                      checked={query.columns.includes(queryFieldName(f.name))}
                      disabled={
                        query.columns.length === 1 &&
                        query.columns.includes(queryFieldName(f.name))
                      }
                      onChange={(e) =>
                        patch({
                          columns: e.target.checked
                            ? [...query.columns, queryFieldName(f.name)]
                            : query.columns.filter(
                                (c) => c !== queryFieldName(f.name),
                              ),
                        })
                      }
                    />
                    {f.label}
                  </label>
                ))}
              </div>
            </details>
          )}
          {query.group_by && (
            <fieldset className="form-fieldset">
              <legend>
                Các chỉ tiêu tổng hợp trên toàn bộ dữ liệu phù hợp
              </legend>
              {query.aggregates.map((aggregate, index) => (
                <div className="wb-filter-row" key={index}>
                  <select
                    className="control"
                    aria-label={"Phép tổng hợp " + (index + 1)}
                    value={aggregate.op}
                    onChange={(e) =>
                      updateAggregate(index, {
                        op: e.target.value as ReportAggregate["op"],
                        field:
                          e.target.value === "count"
                            ? undefined
                            : (aggregate.field ??
                              (numeric[0]
                                ? queryFieldName(numeric[0].name)
                                : undefined)),
                      })
                    }
                  >
                    <option value="count">Đếm</option>
                    <option value="sum">Tổng</option>
                    <option value="avg">Trung bình</option>
                    <option value="min">Nhỏ nhất</option>
                    <option value="max">Lớn nhất</option>
                  </select>
                  {aggregate.op !== "count" && (
                    <select
                      className="control"
                      aria-label={"Trường tổng hợp " + (index + 1)}
                      value={aggregate.field ?? ""}
                      onChange={(e) =>
                        updateAggregate(index, { field: e.target.value })
                      }
                    >
                      <option value="">Chọn trường số</option>
                      {numeric.map((f) => (
                        <option key={f.name} value={queryFieldName(f.name)}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    className="control"
                    aria-label={"Tên chỉ tiêu " + (index + 1)}
                    placeholder="Tên cột kết quả"
                    value={aggregate.alias ?? ""}
                    onChange={(e) =>
                      updateAggregate(index, {
                        alias: e.target.value || undefined,
                      })
                    }
                  />
                  <Button
                    size="mini"
                    onClick={() =>
                      patch({
                        aggregates: query.aggregates.filter(
                          (_, i) => i !== index,
                        ),
                      })
                    }
                  >
                    Xóa
                  </Button>
                </div>
              ))}
              <Button
                size="small"
                disabled={query.aggregates.length >= 12}
                onClick={() =>
                  patch({
                    aggregates: [
                      ...query.aggregates,
                      {
                        op: numeric.length ? "sum" : "count",
                        field: numeric[0]
                          ? queryFieldName(numeric[0].name)
                          : undefined,
                        alias: "metric_" + (query.aggregates.length + 1),
                      },
                    ],
                  })
                }
              >
                + Chỉ tiêu
              </Button>
            </fieldset>
          )}
          <form className="inline-create-bar" onSubmit={save}>
            <input
              className="control"
              aria-label="Mã báo cáo"
              placeholder="Mã báo cáo"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <input
              className="control"
              aria-label="Tên báo cáo"
              placeholder="Tên báo cáo"
              required
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <Button htmlType="submit" disabled={!canUse} loading={saving}>
              Lưu báo cáo
            </Button>
          </form>
          {loading && (
            <div className="panel-center">
              <Spin tip="Đang truy vấn toàn bộ dữ liệu phù hợp..." />
            </div>
          )}
          {result && !loading && (
            <>
              <ReportResultView result={result} chart={chart} aggregates={query.aggregates} labels={new Map(fields.map(field=>[queryFieldName(field.name),field.label]))} />
              <div className="wb-pagination">
                <span>Tổng bản ghi: {result.total_records}</span>
                <label>
                  Dòng mỗi trang{" "}
                  <select
                    className="control control-inline"
                    value={query.limit}
                    onChange={(e) =>
                      void run({
                        ...query,
                        limit: Number(e.target.value),
                        offset: 0,
                      })
                    }
                  >
                    {[25, 50, 100, 500].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
                <Button
                  size="small"
                  disabled={query.offset === 0}
                  onClick={() =>
                    void run({
                      ...query,
                      offset: Math.max(0, query.offset - query.limit),
                    })
                  }
                >
                  Trước
                </Button>
                <span>
                  {result.rows.length ? query.offset + 1 : 0}–
                  {query.offset + result.rows.length} /{" "}
                  {result.total_rows ?? result.rows.length}
                </span>
                <Button
                  size="small"
                  disabled={!result.has_more}
                  onClick={() =>
                    void run({ ...query, offset: query.offset + query.limit })
                  }
                >
                  Sau
                </Button>
              </div>
            </>
          )}
        </Tabs.TabPane>
        <Tabs.TabPane
          key="saved"
          title={"Báo cáo đã lưu (" + saved.length + ")"}
        >
          <div className="wb-schema-catalog">
            {saved.map((report) => (
              <div className="wb-saved-view" key={report.id}>
                <strong>{report.label}</strong>
                <span>
                  {report.app}.{report.doctype}
                </span>
                <div className="panel-actions">
                  <Button size="small" onClick={() => openSaved(report)}>
                    Nạp
                  </Button>
                  <Button
                    size="mini"
                    status="danger"
                    onClick={() => void remove(report)}
                  >
                    Xóa
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Tabs.TabPane>
        <Tabs.TabPane key="dashboard" title="Dashboard">
          <ReportDashboard reports={saved} onOpen={openSaved} />
        </Tabs.TabPane>
      </Tabs>
    </section>
  );
}
