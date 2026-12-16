import { principalHasRole } from "../roles";
import { SchemaComparison } from "./SchemaComparison";
import { DocTypeRules } from "./DocTypeRules";
import React, { useState } from "react";
import { Alert, Button, Tabs, Tag } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import { panelIdForDocType } from "../registries";
import { fieldInputValue, fieldPayload } from "../fieldValues";
import { responseJson } from "../dataQuery";
import type {
  DocTypeMetadata,
  FieldMetadata,
  FieldType,
  FrappeImportReport,
  RegisteredDocType,
  SchemaVersionEntry,
} from "../types";
import { displayViews } from '../documentViews';
import { starterDocs, identifier } from './studioStarters';
import './studioStarters.css';
import { ConditionEditor } from "./ConditionEditor";

const fieldTypes: FieldType[] = [
  "text",
  "textarea",
  "rich_text",
  "integer",
  "decimal",
  "boolean",
  "date",
  "datetime",
  "time",
  "email",
  "url",
  "phone",
  "color",
  "json",
  "geolocation",
  "select",
  "link",
  "table",
  "attach",
  "image",
];
function newField(): FieldMetadata {
  return {
    name: "",
    label: "",
    field_type: "text",
    required: false,
    read_only: false,
    in_list_view: true,
    unique: false,
  };
}
function newDoc(): DocTypeMetadata {
  return {
    name: "",
    label: "",
    version: 1,
    is_submittable: false,
    is_child: false,
    fields: [newField()],
  };
}
const sample = JSON.stringify(
  {
    doctype: "DocType",
    name: "Support Case",
    fields: [
      {
        fieldname: "subject",
        label: "Tiêu đề",
        fieldtype: "Data",
        reqd: 1,
        in_list_view: 1,
      },
    ],
  },
  null,
  2,
);
export function DocTypeBuilderPanel() {
  const {
    metadata,
    authToken,
    principal,
    commands,
    openSessionDialog,
    refreshCustomDocTypes,
  } = useWorkbench();
  const [draft, setDraft] = useState<DocTypeMetadata>(newDoc);
  const [editing, setEditing] = useState<string | null>(null);
  const [changeNote, setChangeNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [history, setHistory] = useState<{
    name: string;
    rows: SchemaVersionEntry[];
  } | null>(null);
  const [frappe, setFrappe] = useState(sample);
  const [report, setReport] = useState<FrappeImportReport | null>(null);
  const isAdmin = Boolean(principalHasRole(principal, "admin"));
  const custom = metadata.getDocTypesByApp("custom");
  const current = custom.find(d => d.name === editing);
  const historyDoc = custom.find(d => d.name === history?.name);
  const childDocs = metadata.getDocTypes().filter((d) => d.is_child);
  const empty = !editing && JSON.stringify(draft) === JSON.stringify(newDoc());
  const preview = draft.is_child || draft.is_single ? [] :
    displayViews({...draft,app:'custom'},draft.fields.filter(f=>f.name && f.label),[]);
  function startTemplate(template: DocTypeMetadata) {
    if (!empty || !isAdmin || busy) return;
    const doc = structuredClone(template);
    let n=1;
    while(custom.some(item=>item.name===doc.name)) doc.name=template.name+(++n);
    setDraft(doc);
    setNotice(''); setError('');
  }
  function updateField(index: number, patch: Partial<FieldMetadata>) {
    setDraft((prev) => ({
      ...prev,
      fields: prev.fields.map((f, i) => (i === index ? { ...f, ...patch } : f)),
    }));
  }
  function moveField(index: number, direction: number) {
    setDraft((prev) => {
      const fields = [...prev.fields];
      const to = index + direction;
      if (to < 0 || to >= fields.length) return prev;
      [fields[index], fields[to]] = [fields[to], fields[index]];
      return { ...prev, fields };
    });
  }
  function edit(doc: RegisteredDocType) {
    const { app: _app, ...rest } = doc;
    setDraft(structuredClone(rest));
    setEditing(doc.name);
    setChangeNote("");
    setError("");
    setNotice("");
  }
  function reset() {
    setDraft(newDoc());
    setEditing(null);
    setChangeNote("");
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!authToken) {
      openSessionDialog();
      return;
    }
    if (!isAdmin) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const names = new Set<string>();
      for (const field of draft.fields) {
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(field.name) || !field.label.trim())
          throw new Error("Tên trường phải là định danh hợp lệ và có nhãn.");
        if (names.has(field.name))
          throw new Error("Trùng tên trường: " + field.name);
        names.add(field.name);
        if (
          field.field_type === "table" &&
          (!field.child_doctype || draft.is_child)
        )
          throw new Error(
            "Bảng con cần chọn một Child DocType và không được lồng trong Child DocType.",
          );
      }
      const payload = {
        ...draft,
        name: draft.name.trim(),
        label: draft.label.trim(),
        fields: draft.fields.map((field) => ({
          ...field,
          name: field.name.trim(),
          label: field.label.trim(),
        })),
      };
      const res = await fetch(
        editing
          ? "/api/custom-doctypes/" + encodeURIComponent(editing)
          : "/api/custom-doctypes",
        {
          method: editing ? "PUT" : "POST",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(
            editing
              ? {
                  doctype: payload,
                  expected_version: draft.version,
                  change_note: changeNote.trim() || undefined,
                }
              : payload,
          ),
        },
      );
      const saved = await responseJson<RegisteredDocType>(res);
      await refreshCustomDocTypes();
      setDraft({ ...payload, version: saved.version });
      setEditing(saved.name);
      setHistory(null);
      setChangeNote("");
      setNotice("Đã lưu custom." + saved.name + " · v" + saved.version);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function remove(doc: RegisteredDocType) {
    if (
      !window.confirm(
        "Xóa định nghĩa " +
          doc.label +
          "? Máy chủ sẽ từ chối nếu dữ liệu hoặc liên kết không cho phép.",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const query = new URLSearchParams({ expected_version: String(doc.version) });
      await responseJson(
        await fetch("/api/custom-doctypes/" + encodeURIComponent(doc.name) + "?" + query, {
          method: "DELETE",
          headers: { Authorization: "Bearer " + authToken },
        }),
      );
      await refreshCustomDocTypes();
      if (editing === doc.name) reset();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function showHistory(name: string) {
    try {
      setHistory({
        name,
        rows: await responseJson<SchemaVersionEntry[]>(
          await fetch(
            "/api/custom-doctypes/" + encodeURIComponent(name) + "/history",
            { headers: { Authorization: "Bearer " + authToken } },
          ),
        ),
      });
    } catch (e) {
      setError(String(e));
    }
  }
  async function importFrappe(apply: boolean) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const input = JSON.parse(frappe);
      const res = await fetch("/api/import/frappe?apply=" + apply, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + authToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(input),
      });
      const body = await res.json();
      if (!res.ok && res.status !== 422)
        throw new Error(body.message || "Import không thành công.");
      setReport(body as FrappeImportReport);
      if (apply && res.ok && body.dry_run_valid) {
        setReport(null);
        await refreshCustomDocTypes();
        setNotice("Đã nhập schema " + body.doctype.name);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel">
      <div className="panel-title-row">
        <div>
          <h1 className="panel-h1">DocType Builder</h1>
          <p className="panel-subtitle">
            Thiết kế cấu trúc dữ liệu, bảng con và quy tắc biểu mẫu.
          </p>
        </div>
        <Button size="small" disabled={busy} onClick={()=>{reset();setError("");setNotice("");}}>
          DocType mới
        </Button>
      </div>
      {!isAdmin && (
        <Alert
          type="warning"
          content="Tài khoản quản trị có thể tạo và sửa cấu trúc dữ liệu."
        />
      )}
      {error && <Alert type="error" className="panel-alert" content={error} />}
      {notice && (
        <Alert type="success" className="panel-alert" content={notice} />
      )}
      <Tabs defaultActiveTab="visual">
        <Tabs.TabPane key="visual" title="Thiết kế cấu trúc">
          <form onSubmit={save}>
            <fieldset disabled={!isAdmin || busy} className="form-fieldset">
              <legend>
                {editing ? "Chỉnh sửa " + editing : "Tạo DocType"}
              </legend>
              {empty && <div className="studio-starters" role="group" aria-label="Tạo từ mẫu">
                <strong>Bắt đầu từ mẫu</strong>
                {starterDocs.map(item=><Button size="small" key={item.name}
                  onClick={()=>startTemplate(item)}>{item.label}</Button>)}
              </div>}
              {!empty && !draft.is_child && !draft.is_single && <div className="studio-starters" role="group" aria-label="Chế độ xem dự kiến">
                <strong>Chế độ xem dự kiến</strong><span>Danh sách</span>
                {preview.map(v=><span key={v.key}>{v.label} · {v.payload.title}</span>)}
              </div>}
              <div className="form-grid">
                <label>
                  Tên định danh
                  <input
                    className="control"
                    aria-label="Tên DocType"
                    required
                    value={draft.name}
                    readOnly={Boolean(editing)}
                    onChange={(e) =>
                      setDraft({ ...draft, name: e.target.value })
                    }
                    placeholder="SupportTicket"
                  />
                </label>
                <label>
                  Nhãn hiển thị
                  <input
                    className="control"
                    aria-label="Nhãn DocType"
                    required
                    value={draft.label}
                    onBlur={()=>{if(!editing && !draft.name && draft.label)
                      setDraft({...draft,name:identifier(draft.label,true)});}}
                    onChange={(e) =>
                      setDraft({ ...draft, label: e.target.value })
                    }
                  />
                </label>
                <label>
                  Chuỗi đánh số
                  <input
                    className="control"
                    value={draft.naming_series ?? ""} disabled={draft.is_single}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        naming_series: e.target.value || undefined,
                      })
                    }
                    placeholder="TKT-.YYYY.-.####"
                  />
                </label>
                <label>
                  Trường tiêu đề
                  <select
                    className="control"
                    value={draft.title_field ?? ""}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        title_field: e.target.value || undefined,
                      })
                    }
                  >
                    <option value="">Mặc định</option>
                    {draft.fields
                      .filter((f) => f.field_type !== "table")
                      .map((f, i) => (
                        <option key={i} value={f.name}>
                          {f.label || f.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Mô tả
                  <input
                    className="control"
                    value={draft.description ?? ""}
                    onChange={(e) =>
                      setDraft({ ...draft, description: e.target.value })
                    }
                  />
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={draft.is_child}
                    disabled={Boolean(draft.workflow || draft.is_single || draft.business_rules?.length || draft.formulas?.length || draft.unique_together?.length)}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        is_child: e.target.checked,
                        is_submittable: e.target.checked
                          ? false
                          : draft.is_submittable,
                      })
                    }
                  />
                  Bảng con (nhúng trong chứng từ)
                </label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={draft.is_submittable}
                    disabled={draft.is_child || draft.is_single}
                    onChange={(e) =>
                      setDraft({ ...draft, is_submittable: e.target.checked })
                    }
                  />
                  Có phê duyệt / hủy
                </label>
              </div>
              {draft.workflow && (
                <p className="field-hint">
                  Workflow hiện tại được giữ nguyên. Chỉnh sửa quy trình trong
                  Workflow Designer.
                </p>
              )}
              <div className="wb-schema-fields">
                {draft.fields.map((field, index) => (
                  <section className="wb-schema-field" key={index}>
                    <div className="wb-schema-field-head">
                      <strong>Trường {index + 1}</strong>
                      <div className="panel-actions">
                        <Button
                          size="mini"
                          disabled={index === 0}
                          onClick={() => moveField(index, -1)}
                        >
                          ↑
                        </Button>
                        <Button
                          size="mini"
                          disabled={index === draft.fields.length - 1}
                          onClick={() => moveField(index, 1)}
                        >
                          ↓
                        </Button>
                        <Button
                          size="mini"
                          status="danger"
                          disabled={draft.fields.length === 1}
                          onClick={() =>
                            setDraft({
                              ...draft,
                              fields: draft.fields.filter(
                                (_, i) => i !== index,
                              ),
                            })
                          }
                        >
                          Xóa trường
                        </Button>
                      </div>
                    </div>
                    <div className="form-grid">
                      <label>
                        Tên trường
                        <input
                          className="control"
                          aria-label={"Tên trường " + (index + 1)}
                          required
                          value={field.name}
                          onChange={(e) =>
                            updateField(index, { name: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        Nhãn
                        <input
                          className="control"
                          aria-label={"Nhãn trường " + (index + 1)}
                          required
                          value={field.label}
                          onBlur={()=>{
                            if(field.name || !field.label || current?.fields[index]) return;
                            const base=identifier(field.label);
                            if(!base) return;
                            let name=base,n=1;
                            while(draft.fields.some(f=>f.name===name)) name=base+'_'+(++n);
                            updateField(index,{name});
                          }}
                          onChange={(e) =>
                            updateField(index, { label: e.target.value })
                          }
                        />
                      </label>
                      <label>
                        Kiểu
                        <select
                          className="control"
                          aria-label={"Kiểu trường " + (index + 1)}
                          value={field.field_type}
                          onChange={(e) =>
                            updateField(index, {
                              field_type: e.target.value as FieldType,
                            })
                          }
                        >
                          {fieldTypes
                            .filter(
                              (type) => !draft.is_child || type !== "table",
                            )
                            .map((type) => (
                              <option key={type}>{type}</option>
                            ))}
                        </select>
                      </label>
                      {field.field_type === "table" && (
                        <label>
                          Child DocType
                          <select
                            className="control"
                            required
                            value={field.child_doctype ?? ""}
                            onChange={(e) =>
                              updateField(index, {
                                child_doctype: e.target.value,
                              })
                            }
                          >
                            <option value="">Chọn bảng con đã tạo</option>
                            {childDocs.map((d) => (
                              <option
                                key={d.app + "." + d.name}
                                value={d.app + "." + d.name}
                              >
                                {d.label} ({d.app}.{d.name})
                              </option>
                            ))}
                            {field.child_doctype &&
                              !childDocs.some(
                                (d) =>
                                  d.app + "." + d.name === field.child_doctype,
                              ) && (
                                <option value={field.child_doctype}>
                                  {field.child_doctype}
                                </option>
                              )}
                          </select>
                        </label>
                      )}
                      {field.field_type === "link" && (
                        <label>
                          DocType liên kết
                          <select
                            className="control"
                            required
                            value={field.target_doctype ?? ""}
                            onChange={(e) =>
                              updateField(index, {
                                target_doctype: e.target.value,
                              })
                            }
                          >
                            <option value="">Chọn DocType</option>
                            {!draft.is_child && draft.fields.filter(f => f.field_type === "select" && f.required && f.name).map(f =>
                              <option key={"@" + f.name} value={"@" + f.name}>Dynamic Link · {f.label} (các lựa chọn phải là tên DocType)</option>)}
                            {metadata
                              .getDocTypes()
                              .filter((d) => !d.is_child)
                              .map((d) => (
                                <option
                                  key={d.app + "." + d.name}
                                  value={d.app + "." + d.name}
                                >
                                  {d.label} ({d.app}.{d.name})
                                </option>
                              ))}
                            {field.target_doctype && !field.target_doctype.startsWith("@") &&
                              !metadata
                                .getDocTypes()
                                .some(
                                  (d) =>
                                    d.app + "." + d.name ===
                                    field.target_doctype,
                                ) && (
                                <option value={field.target_doctype}>
                                  {field.target_doctype}
                                </option>
                              )}
                          </select>
                        </label>
                      )}
                      {field.field_type === "select" && (
                        <label>
                          Lựa chọn (mỗi dòng một giá trị)
                          <textarea
                            className="control"
                            value={(field.options ?? []).join("\n")}
                            onChange={(e) =>
                              updateField(index, {
                                options: e.target.value.split("\n"),
                              })
                            }
                          />
                        </label>
                      )}
                      {field.field_type === "decimal" && (
                        <label>
                          Số chữ số thập phân
                          <input
                            className="control"
                            type="number"
                            min={0}
                            max={18}
                            value={field.scale ?? 2}
                            onChange={(e) =>
                              updateField(index, {
                                scale: Number(e.target.value),
                              })
                            }
                          />
                        </label>
                      )}
                    </div>
                    <div className="panel-actions">
                      {(
                        [
                          "required",
                          "read_only",
                          "in_list_view",
                          "unique",
                        ] as const
                      ).map((key, i) => (
                        <label className="checkbox-row" key={key}>
                          <input
                            type="checkbox"
                            checked={field[key]}
                            onChange={(e) =>
                              updateField(index, { [key]: e.target.checked })
                            }
                          />
                          {
                            [
                              "Bắt buộc",
                              "Chỉ đọc",
                              "Hiện danh sách",
                              "Không trùng",
                            ][i]
                          }
                        </label>
                      ))}
                    </div>
                    <details>
                      <summary>Nhóm, giá trị mặc định và điều kiện</summary>
                      <div className="form-grid">
                        <label>
                          Nhóm thông tin
                          <input
                            className="control"
                            value={field.section ?? ""}
                            onChange={(e) =>
                              updateField(index, {
                                section: e.target.value || undefined,
                              })
                            }
                          />
                        </label>
                        <label>
                          Hướng dẫn
                          <input
                            className="control"
                            value={field.description ?? ""}
                            onChange={(e) =>
                              updateField(index, {
                                description: e.target.value || undefined,
                              })
                            }
                          />
                        </label>
                        {field.field_type !== "table" && (
                          <label>
                            Giá trị mặc định
                            {field.field_type === "boolean" ? (
                              <select
                                className="control"
                                value={
                                  field.default === undefined
                                    ? ""
                                    : String(field.default)
                                }
                                onChange={(e) =>
                                  updateField(index, {
                                    default:
                                      e.target.value === ""
                                        ? undefined
                                        : e.target.value === "true",
                                  })
                                }
                              >
                                <option value="">Không đặt</option>
                                <option value="true">Có</option>
                                <option value="false">Không</option>
                              </select>
                            ) : (
                              <input
                                className="control"
                                value={fieldInputValue(field, field.default)}
                                onChange={(e) =>
                                  updateField(index, {
                                    default:
                                      e.target.value === ""
                                        ? undefined
                                        : fieldPayload(field, e.target.value),
                                  })
                                }
                              />
                            )}
                          </label>
                        )}
                      </div>
                      {(
                        [
                          "visible_when",
                          "required_when",
                          "read_only_when",
                        ] as const
                      ).map((key, i) => (
                        <div key={key}>
                          <h3 className="panel-h3">
                            {
                              [
                                "Hiện trường khi",
                                "Bắt buộc khi",
                                "Chỉ đọc khi",
                              ][i]
                            }
                          </h3>
                          <ConditionEditor
                            fields={draft.fields.filter((_, j) => j !== index)}
                            value={field[key]}
                            onChange={(conditions) =>
                              updateField(index, { [key]: conditions })
                            }
                          />
                        </div>
                      ))}
                    </details>
                  </section>
                ))}
              </div>
              <Button
                size="small"
                onClick={() =>
                  setDraft({ ...draft, fields: [...draft.fields, newField()] })
                }
              >
                + Thêm trường
              </Button>
              <DocTypeRules childDocs={childDocs} doc={draft} set={setDraft} />
              {current && <SchemaComparison from={current} to={draft} />}
              {editing && (
                <label>
                  Ghi chú thay đổi
                  <input
                    className="control"
                    value={changeNote}
                    onChange={(e) => setChangeNote(e.target.value)}
                  />
                </label>
              )}
              <div className="form-actions">
                <Button type="primary" htmlType="submit" loading={busy}>
                  {editing ? "Cập nhật cấu trúc" : "Đăng ký Custom DocType"}
                </Button>
                {editing && <Button onClick={reset}>Hủy chỉnh sửa</Button>}
              </div>
            </fieldset>
          </form>
        </Tabs.TabPane>
        <Tabs.TabPane key="frappe" title="Import Frappe JSON">
          <p>
            Nhập schema DocType. Xem trước các ánh xạ và xung đột trước khi áp
            dụng. Để chuyển quyền, thêm openviet_role_map vào JSON và đối chiếu bảng quyền sau khi kiểm tra.
          </p>
          <textarea
            className="control control-mono"
            rows={14}
            aria-label="Frappe DocType JSON"
            readOnly={busy}
            value={frappe}
            onChange={(e) => {
              setFrappe(e.target.value);
              setReport(null);
            }}
          />
          <div className="panel-actions">
            <Button
              disabled={!isAdmin}
              loading={busy}
              onClick={() => void importFrappe(false)}
            >
              Kiểm tra / Dry run
            </Button>
            <Button
              type="primary"
              disabled={!isAdmin || !report?.dry_run_valid}
              loading={busy}
              onClick={() => void importFrappe(true)}
            >
              Áp dụng schema
            </Button>
          </div>
          {report && (
            <>
              <Alert
                type={report.dry_run_valid ? "success" : "error"}
                content={
                  report.dry_run_valid
                    ? "Schema đủ điều kiện nhập."
                    : "Schema có xung đột cần xử lý."
                }
              />
              {report.permission_plan?.length ? (
                <div className="wb-import-policy">
                  <table aria-label="Quyền sau khi nhập">
                    <caption>Quyền sau khi nhập</caption>
                    <thead>
                      <tr>
                        <th>Vai trò</th><th>Thao tác được phép</th>
                        <th>Phạm vi</th><th>Trường ẩn</th><th>Trường chỉ đọc</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.permission_plan.map((rule) => (
                        <tr key={rule.role}>
                          <th scope="row">{rule.role}{rule.required_capability && <small> ({rule.required_capability})</small>}</th>
                          <td>{[
                            rule.allow_read && "Đọc", rule.allow_create && "Tạo",
                            rule.allow_update && "Sửa", rule.allow_submit && "Gửi",
                            rule.allow_cancel && "Hủy", rule.print && "In",
                            rule.report && "Báo cáo", rule.export && "Xuất", rule.import && "Nhập",
                          ].filter(Boolean).join(", ") || "Từ chối"}</td>
                          <td>{!rule.allow_read ? "—" : rule.owner_only ? "Chỉ bản mình tạo" : "Theo quyền bản ghi"}</td>
                          <td>{rule.hidden_fields.join(", ") || "—"}</td>
                          <td>{rule.readonly_fields.join(", ") || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p>Quản trị viên giữ toàn quyền. Sao chép, sửa đổi sau hủy và chia sẻ đều tắt cho các vai trò trên. Không tự gán vai trò cho người dùng.</p>
                </div>
              ) : null}
              <pre className="wb-json-preview">
                {JSON.stringify(
                  {
                    warnings: report.warnings,
                    conflicts: report.conflicts,
                    permission_plan: report.permission_plan,
                    doctype: report.doctype,
                  },
                  null,
                  2,
                )}
              </pre>
            </>
          )}
        </Tabs.TabPane>
      </Tabs>
      <h2 className="panel-h2">Custom DocTypes ({custom.length})</h2>
      <div className="wb-schema-catalog">
        {custom.map((doc) => (
          <div className="wb-saved-view" key={doc.name}>
            <strong>{doc.label}</strong>
            <code>
              custom.{doc.name} · v{doc.version}
            </code>
            {doc.is_child && <Tag>Bảng con</Tag>}
            <div className="panel-actions">
              {!doc.is_child && (
                <Button
                  size="mini"
                  onClick={() =>
                    commands.execute(panelIdForDocType(doc.app, doc.name))
                  }
                >
                  Mở
                </Button>
              )}
              <Button size="mini" disabled={!isAdmin} onClick={() => edit(doc)}>
                Sửa
              </Button>
              <Button size="mini" onClick={() => void showHistory(doc.name)}>
                Lịch sử
              </Button>
              <Button
                size="mini"
                status="danger"
                disabled={!isAdmin || busy}
                onClick={() => void remove(doc)}
              >
                Xóa
              </Button>
            </div>
          </div>
        ))}
      </div>
      {history && (
        <details open>
          <summary>Lịch sử {history.name}</summary>
          {history.rows.map(row => <details key={row.version}>
            <summary>v{row.version} · {row.actor_id} · {new Date(row.created_at).toLocaleString("vi-VN")} · {row.change_note}</summary>
            {historyDoc && <SchemaComparison from={historyDoc} to={row.definition} />}
            <div className="panel-actions">
              <a download={row.name + "-v" + row.version + ".json"} href={"data:application/json;charset=utf-8," + encodeURIComponent(JSON.stringify(row.definition,null,2))}>Tải định nghĩa JSON</a>
              {isAdmin && historyDoc && historyDoc.version !== row.version &&
                <Button size="small" disabled={busy} onClick={() => {
                  edit({...row.definition, app:"custom", version:historyDoc.version});
                  setChangeNote("Khôi phục cấu trúc từ v" + row.version);
                  setNotice("Đã nạp v" + row.version + " vào bản nháp. Kiểm tra thay đổi rồi chọn Cập nhật cấu trúc để lưu phiên bản mới.");
                }}>Nạp v{row.version} để khôi phục</Button>}
            </div>
            <pre className="wb-json-preview">{JSON.stringify(row.definition,null,2)}</pre>
          </details>)}
        </details>
      )}
    </section>
  );
}
