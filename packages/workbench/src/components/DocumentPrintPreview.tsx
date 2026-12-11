import { principalHasRole } from "../roles";
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Alert, Button } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import { displayValue, responseJson, downloadBlob } from "../dataQuery";
import type {
  DocumentRecord,
  FieldMetadata,
  RegisteredDocType,
} from "../types";
interface Format {
  title: string;
  app: string;
  doctype: string;
  fields: string[];
  page_size?: string;
  landscape?: boolean;
  letterhead?: string;
  footer?: string;
}
interface Template {
  kind: string;
  key: string;
  version: number;
  payload: Format;
}
export function DocumentPrintPreview({
  doc,
  record,
  fields,
  onClose,
}: {
  doc: RegisteredDocType;
  record: DocumentRecord;
  fields: FieldMetadata[];
  onClose: () => void;
}) {
  const { metadata, authToken, principal } = useWorkbench();
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(fields.map((f) => f.name));
  const [size, setSize] = useState("A4");
  const [landscape, setLandscape] = useState(false);
  const [heading, setHeading] = useState("");
  const [footer, setFooter] = useState("");
  const [title, setTitle] = useState(doc.label);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [templateKey, setTemplateKey] = useState("");
  const [saveKey, setSaveKey] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState<DocumentRecord | null>(null);
  const endpoint = `/api/docs/${encodeURIComponent(doc.app)}/${encodeURIComponent(doc.name)}/${record.id}`;
  const admin = principalHasRole(principal, "admin");
  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setSource(null);
    void fetch(endpoint + '/print-source', {
      headers: { Authorization: 'Bearer ' + authToken }, signal: controller.signal,
    }).then(response => responseJson<DocumentRecord>(response)).then(value => {
      if (!controller.signal.aborted) setSource(value);
    }).catch(error => {
      if (!controller.signal.aborted) setError(String(error));
    });
    return () => controller.abort();
  }, [endpoint, authToken]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/member-content/print_format", {
      headers: { Authorization: "Bearer " + authToken },
      signal: controller.signal,
    })
      .then((res) => responseJson<Template[]>(res))
      .then((list) =>
        setTemplates(
          list.filter(
            (t) =>
              t.payload?.app === doc.app && t.payload?.doctype === doc.name,
          ),
        ),
      )
      .catch((e) => {
        if (!controller.signal.aborted) setError(String(e));
      });
    return () => controller.abort();
  }, [authToken, doc.app, doc.name]);
  function loadTemplate(key: string) {
    setTemplateKey(key);
    const template = templates.find((t) => t.key === key);
    if (!template) return;
    const data = template.payload;
    setSelected(
      data.fields.filter((name) => fields.some((f) => f.name === name)),
    );
    setSize(
      ["A4", "A5", "Letter"].includes(data.page_size ?? "")
        ? data.page_size!
        : "A4",
    );
    setLandscape(data.landscape === true);
    setHeading(data.letterhead ?? "");
    setFooter(data.footer ?? "");
    setTitle(data.title);
    setSaveKey(template.key);
  }
  async function saveTemplate() {
    if (!admin) return;
    const key = saveKey.trim();
    if (!/^[a-z0-9_-]{1,80}$/.test(key)) {
      setError("Mã mẫu chỉ gồm chữ thường, số, dấu gạch ngang/gạch dưới.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const prior = templates.find((t) => t.key === key);
      const payload: Format = {
        title,
        app: doc.app,
        doctype: doc.name,
        fields: selected,
        page_size: size,
        landscape,
        letterhead: heading,
        footer,
      };
      const saved = await responseJson<Template>(
        await fetch("/api/site-content/print_format/" + key, {
          method: "PUT",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            expected_version: prior?.version ?? null,
            payload,
            publish: true,
          }),
        }),
      );
      setTemplates((prev) => [
        ...prev.filter((t) => t.key !== key),
        { ...saved, key, payload },
      ]);
      setTemplateKey(key);
      setNotice("Đã lưu mẫu in dùng chung cho doanh nghiệp.");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function downloadServerPdf() {
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch(endpoint + '/print.pdf', {
        method: "POST",
        headers: { Authorization: "Bearer " + authToken, "Content-Type": "application/json" },
        body: JSON.stringify({ format_key: templateKey || undefined, expected_version: source?.version,
          fields: visible.map(field => field.name), title, page_size: size, landscape, letterhead: heading, footer }),
      });
      if (!response.ok) { await responseJson(response); return; }
      downloadBlob(await response.blob(), (record.doc_no || doc.name + "-" + record.id) + ".pdf");
      setNotice("Đã tải PDF được tạo trên máy chủ từ bản ghi được phép đọc.");
    } catch (error) { setError(String(error)); } finally { setBusy(false); }
  }
  async function printBrowser() {
    setBusy(true); setError(''); setNotice('');
    try {
      const latest = await responseJson<DocumentRecord>(await fetch(endpoint + '/print-source', {
        headers: { Authorization: 'Bearer ' + authToken },
      }));
      if (!source || latest.version !== source.version || JSON.stringify(latest.data) !== JSON.stringify(source.data)) {
        setSource(latest);
        setNotice('Dữ liệu hoặc quyền in đã thay đổi. Kiểm tra lại bản xem trước rồi in.');
        return;
      }
      window.print();
    } catch (error) {
      setSource(null);
      setError(String(error));
    } finally {
      setBusy(false);
    }
  }
  const printable = fields.filter(field => source && Object.hasOwn(source.data, field.name));
  const visible = printable.filter(field => selected.includes(field.name));
  return createPortal(
    <div className="ovf-print-host">
      <dialog
        ref={dialog}
        className="wb-print-dialog"
        onCancel={(e) => {
          e.preventDefault();
          onClose();
        }}
        onClose={onClose}
      >
        <div className="wb-print-controls no-print">
          <div className="panel-title-row">
            <h2>Xem trước bản in</h2>
            <Button onClick={onClose}>Đóng</Button>
          </div>
          <p>
            {source && <>In dữ liệu của bản đã lưu · v{source.version}. </>}Trong hộp thoại in có
            thể chọn lưu thành PDF.
          </p>
          {error && <Alert type="error" content={error} />}{" "}
          {notice && <Alert type="success" content={notice} />}
          <div className="form-grid">
            <label>
              Mẫu in
              <select
                className="control"
                value={templateKey}
                onChange={(e) => loadTemplate(e.target.value)}
              >
                <option value="">Tùy chỉnh</option>
                {templates.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.payload.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Tiêu đề
              <input
                className="control"
                value={title}
                maxLength={200}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              Khổ giấy
              <select
                className="control"
                value={size}
                onChange={(e) => setSize(e.target.value)}
              >
                <option>A4</option>
                <option>A5</option>
                <option>Letter</option>
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={landscape}
                onChange={(e) => setLandscape(e.target.checked)}
              />
              Giấy ngang
            </label>
            <label>
              Đầu trang
              <textarea
                className="control"
                rows={2}
                maxLength={2000}
                value={heading}
                onChange={(e) => setHeading(e.target.value)}
              />
            </label>
            <label>
              Chân trang
              <textarea
                className="control"
                rows={2}
                maxLength={2000}
                value={footer}
                onChange={(e) => setFooter(e.target.value)}
              />
            </label>
          </div>
          <details>
            <summary>Trường hiển thị ({visible.length})</summary>
            <div className="wb-role-picker">
              {printable.map((f) => (
                <label key={f.name}>
                  <input
                    type="checkbox"
                    checked={selected.includes(f.name)}
                    onChange={(e) =>
                      setSelected((prev) =>
                        e.target.checked
                          ? [...prev, f.name]
                          : prev.filter((name) => name !== f.name),
                      )
                    }
                  />
                  {f.label}
                </label>
              ))}
            </div>
          </details>
          {admin && (
            <div className="panel-actions">
              <input
                className="control"
                aria-label="Mã mẫu in"
                placeholder="Mã mẫu in"
                value={saveKey}
                onChange={(e) => setSaveKey(e.target.value)}
              />
              <Button
                size="small"
                loading={busy}
                disabled={!saveKey.trim() || !selected.length}
                onClick={() => void saveTemplate()}
              >
                Lưu / xuất bản mẫu in
              </Button>
            </div>
          )}
          <Button type="primary" loading={busy} disabled={!visible.length}
            onClick={() => void downloadServerPdf()}>Tải PDF từ máy chủ</Button>
          <Button
            disabled={busy || !visible.length}
            onClick={() => void printBrowser()}
          >
            In / Lưu PDF
          </Button>
        </div>
        <style>
          {"@page { size: " +
            size +
            (landscape ? " landscape" : " portrait") +
            "; margin: 12mm; }"}
        </style>
        {source && <article className="wb-print-page">
          <header className="wb-print-letterhead">{heading}</header>
          <h1>{title}</h1>
          <div className="wb-print-meta">
            {source.doc_no ?? ""} ·{" "}
            {new Date(source.updated_at).toLocaleDateString("vi-VN")} ·{" "}
            {source.status === "submitted"
              ? "Đã duyệt"
              : source.status === "cancelled"
                ? "Đã hủy"
                : "Bản nháp"}
          </div>
          {visible
            .filter((f) => f.field_type !== "table")
            .map((f) => (
              <div className="wb-print-field" key={f.name}>
                <strong>{f.label}</strong>
                <span>{displayValue(source.data[f.name])}</span>
              </div>
            ))}
          {visible
            .filter((f) => f.field_type === "table")
            .map((f) => {
              const rows = source.data[f.name];
              const child = f.child_doctype
                ? metadata.resolveLinkTarget(doc.app, f.child_doctype)
                : undefined;
              if (!Array.isArray(rows) || !child) return null;
              const columns = child.fields.filter((col) =>
                rows.some(
                  (row) =>
                    row &&
                    typeof row === "object" &&
                    Object.prototype.hasOwnProperty.call(row, col.name),
                ),
              );
              return (
                <section key={f.name}>
                  <h2>{f.label}</h2>
                  <table>
                    <thead>
                      <tr>
                        <th>STT</th>
                        {columns.map((col) => (
                          <th key={col.name}>{col.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, i) => (
                        <tr key={i}>
                          <td>{i + 1}</td>
                          {columns.map((col) => (
                            <td key={col.name}>
                              {displayValue(row[col.name])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              );
            })}
          <footer className="wb-print-footer">{footer}</footer>
        </article>}
      </dialog>
    </div>,
    document.body,
  );
}
