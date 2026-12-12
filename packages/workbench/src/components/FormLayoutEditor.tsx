import React, { useEffect, useState } from "react";
import { Alert, Button } from "@arco-design/web-react";
import { responseJson } from "../dataQuery";
import type { RegisteredDocType } from "../types";

export interface FormLayout {
  revision: number | null;
  schema_version: number;
  stale: boolean;
  fields: Record<string, { label?: string | null; section?: string | null }>;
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
  const [fields, setFields] = useState(layout.fields);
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
        name, { label: field.label?.trim() || null, section: field.section?.trim() || null },
      ]));
      const response = await fetch(formLayoutUrl(doc.app, doc.name), {
        method: "PUT",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ expected_revision: layout.revision, schema_version: layout.schema_version, fields: sanitized }),
      });
      onSaved(await responseJson<FormLayout>(response));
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
      </div>)}
    </fieldset>
    <div className="panel-actions">
      <Button type="primary" htmlType="submit" loading={busy}>Lưu tùy biến</Button>
      <Button disabled={busy} onClick={() => setFields({})}>Khôi phục cấu hình chuẩn</Button>
    </div>
  </form>;
}
