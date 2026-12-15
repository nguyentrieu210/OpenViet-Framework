import {useDocumentFetch} from '../WorkbenchContext';
import React, { useEffect, useState } from "react";
import { Alert, Button } from "@arco-design/web-react";
import { responseJson } from "../dataQuery";
import type { FieldType, RegisteredDocType } from "../types";

export interface FormLayout {
  revision: number | null;
  schema_version: number;
  stale: boolean;
  custom_fields?: { name: string; label: string; field_type: FieldType }[];
  fields: Record<string, { position?: number; label?: string | null; section?: string | null }>;
}

export function formLayoutUrl(app: string, doc: string): string {
  return "/api/form-layouts/" + encodeURIComponent(app) + "/" + encodeURIComponent(doc);
}

export function FormLayoutEditor({ doc, layout, token, onSaved }: {
  doc: RegisteredDocType;
  layout: FormLayout;
  token: string;
  onSaved: (layout: FormLayout) => void;
}) {
  const documentFetch = useDocumentFetch();
  const [fields, setFields] = useState(layout.fields);
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState("text");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => setFields(layout.fields), [layout]);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const sanitized = Object.fromEntries(Object.entries(fields).map(([name, field]) => [
        name, { position: field.position, label: field.label?.trim() || null, section: field.section?.trim() || null },
      ]));
      const response = await documentFetch(formLayoutUrl(doc.app, doc.name), {
        method: "PUT",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ expected_revision: layout.revision, schema_version: layout.schema_version, fields: sanitized,
          add_fields: code ? [{name: "custom_" + code.trim(), label: label.trim(), field_type: kind}] : [] }),
      });
      onSaved(await responseJson<FormLayout>(response));
      setCode(""); setLabel("");
      setNotice("Đã lưu tùy biến biểu mẫu.");
    } catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  }
  return <form onSubmit={event => void save(event)} className="panel-page">
    <p>Đặt nhãn hoặc nhóm trường xuất hiện trên biểu mẫu của tổ chức. Để trống để dùng cấu hình chuẩn.</p>
    {layout.stale && <Alert type="warning" content="Schema đã đổi. Biểu mẫu đang dùng cấu hình chuẩn. Nhập lại tùy biến phù hợp với phiên bản hiện tại." />}
    {error && <Alert type="error" content={error} />}
    {notice && <p role="status">{notice}</p>}
    <fieldset className="form-fieldset" disabled={busy}>
      <legend>Tùy biến trường</legend>
      {doc.fields.map(field => <div className="form-grid" key={field.name}>
        <label>Nhãn {field.name}
          <input className="control" maxLength={120} placeholder={field.label} value={fields[field.name]?.label ?? ""}
            onChange={event => setFields(old => ({ ...old, [field.name]: { ...old[field.name], label: event.target.value } }))} />
        </label>
        <label>Nhóm {field.name}
          <input className="control" maxLength={120} placeholder={field.section ?? ""} value={fields[field.name]?.section ?? ""}
            onChange={event => setFields(old => ({ ...old, [field.name]: { ...old[field.name], section: event.target.value } }))} />
        </label>
        <label>Thứ tự {field.name}
          <input className="control" type="number" min={0} max={65535} value={fields[field.name]?.position ?? ""}
            onChange={event => { const position = event.target.value === "" ? undefined : event.target.valueAsNumber;
              setFields(old => ({ ...old, [field.name]: { ...old[field.name], position } })); }} />
        </label>
      </div>)}
    </fieldset>
    {doc.app !== "custom" && <fieldset className="form-fieldset" disabled={busy}>
      <legend>Thêm trường riêng của tổ chức</legend>
      <p>Áp dụng cho DocType chuẩn tích hợp sẵn. Trường mới là tùy chọn, giữ nguyên khi khôi phục bố cục. Sau khi lưu, tải lại Studio để cập nhật danh sách trường trong màn hình phân quyền.</p>
      <div className="form-grid">
        <label>Mã trường sau custom_<input className="control" value={code} maxLength={93} pattern="[a-zA-Z0-9_]+" placeholder="lot_number"
          required={!!label} onChange={e => setCode(e.target.value)} /></label>
        <label>Nhãn trường mới<input className="control" maxLength={120} value={label} placeholder="Số lô" required={!!code} onChange={e => setLabel(e.target.value)} /></label>
        <label>Kiểu dữ liệu mới<select className="control" value={kind} onChange={e => setKind(e.target.value)}>
          {["text","textarea","integer","boolean","date","phone","email","url"].map(value => <option key={value}>{value}</option>)}
        </select></label>
      </div>
    </fieldset>}
    <div className="panel-actions">
      <Button type="primary" htmlType="submit" loading={busy}>Lưu tùy biến</Button>
      <Button disabled={busy} onClick={() => setFields({})}>Khôi phục cấu hình chuẩn</Button>
    </div>
  </form>;
}
