import {useDocumentFetch} from '../WorkbenchContext';
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Button, Spin } from "@arco-design/web-react";
import type { AttachmentRecord } from "../types";
import {IconAttachment,IconPlus,IconDownload,IconDelete,IconRefresh} from '@arco-design/web-react/icon';
import { AttachmentPreview } from "./AttachmentPreview";

interface AttachmentsSectionProps {
  app: string;
  doctype: string;
  documentId: string;
  authToken: string;
  compact?: boolean;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AttachmentsSection({
  app,
  doctype,
  documentId,
  authToken,
  compact,
}: AttachmentsSectionProps) {
  const documentFetch = useDocumentFetch();
  const [items, setItems] = useState<AttachmentRecord[]>([]);
  const [preview, setPreview] = useState<AttachmentRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await documentFetch(
        `/api/docs/${encodeURIComponent(app)}/${encodeURIComponent(doctype)}/${documentId}/attachments`,
        { headers: { Authorization: `Bearer ${authToken}` } },
      );
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      setItems(Array.isArray(body) ? body : []);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [app, doctype, documentId, authToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const res = await documentFetch(
        `/api/docs/${encodeURIComponent(app)}/${encodeURIComponent(doctype)}/${documentId}/attachments`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${authToken}`,
            "x-filename-utf8": encodeURIComponent(file.name),
            "content-type": file.type || "application/octet-stream",
          },
          body: file,
        },
      );
      const body = await res.json();
      if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
      await load();
    } catch (err) {
      setError(String(err));
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (att: AttachmentRecord) => {
    setError("");
    try {
      const res = await documentFetch(`/api/attachments/${att.id}/download`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) throw new Error(`Không tải được tệp (HTTP ${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = att.filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(String(err));
    }
  };

  const handleDelete = async (att: AttachmentRecord) => {
    setError("");
    try {
      const res = await documentFetch(`/api/attachments/${att.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || `HTTP ${res.status}`);
      }
      await load();
    } catch (err) {
      setError(String(err));
    }
  };

  const filePicker = React.useRef<HTMLInputElement>(null);
  if (compact) return <section className="doc-files">
    {preview && <AttachmentPreview key={preview.id} id={preview.id} token={authToken}
      filename={preview.filename} onClose={()=>setPreview(null)}/>}
    <div className="doc-flow-line">
      <IconAttachment/><strong>Tệp đính kèm</strong>
      {!!items.length && <small>{items.length}</small>}
      <input hidden ref={filePicker} type="file" onChange={e=>void handleUpload(e)}/>
      <button type="button" aria-label="Làm mới tệp" title="Làm mới tệp" disabled={loading} onClick={()=>void load()}><IconRefresh/></button>
      <button type="button" aria-label="Đính kèm tệp" title="Đính kèm tệp (tối đa 5 MiB)" disabled={uploading}
        onClick={()=>filePicker.current?.click()}><IconPlus/></button>
    </div>
    {uploading && <small role="status">Đang tải lên…</small>}
    {error && <Alert type="error" content={error}/>}
    {items.map(file=><div className="doc-flow-line" key={file.id}>
      <button type="button" className="doc-file-link" title={file.filename} onClick={()=>setPreview(file)}>{file.filename}</button>
      <small>{formatBytes(file.size_bytes)}</small>
      <button type="button" title="Tải xuống" aria-label={'Tải xuống '+file.filename} onClick={()=>void handleDownload(file)}><IconDownload/></button>
      <button type="button" title="Xóa tệp" aria-label={'Xóa '+file.filename}
        onClick={()=>{if(window.confirm('Xóa tệp '+file.filename+'?'))void handleDelete(file);}}><IconDelete/></button>
    </div>)}
  </section>;

  return (
    <div>
      {preview && (
        <AttachmentPreview
          key={preview.id}
          id={preview.id}
          token={authToken}
          filename={preview.filename}
          onClose={() => setPreview(null)}
        />
      )}
      <div className="list-toolbar">
        <div className="list-filters">
          <label className="arco-btn arco-btn-primary arco-btn-size-small">
            <span>
              {uploading ? "Đang tải lên..." : "+ Đính kèm tệp (tối đa 5 MiB)"}
            </span>
            <input
              type="file"
              onChange={(e) => void handleUpload(e)}
              disabled={uploading}
              style={{ display: "none" }}
            />
          </label>
        </div>
        <Button size="small" onClick={() => void load()} loading={loading}>
          Làm mới
        </Button>
      </div>

      {error && <Alert type="error" className="panel-alert" content={error} />}

      {loading && items.length === 0 ? (
        <div className="panel-center">
          <Spin tip="Đang tải tệp đính kèm..." />
        </div>
      ) : (
        <div className="schema-table-wrap">
          <table className="schema-table">
            <caption>
              Tệp đính kèm cách ly theo tenant (SHA-256 + nosniff)
            </caption>
            <thead>
              <tr>
                <th scope="col">Tên tệp</th>
                <th scope="col">MIME</th>
                <th scope="col">Dung lượng</th>
                <th scope="col">SHA-256</th>
                <th scope="col">Người tải</th>
                <th scope="col">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="table-empty-cell">
                    Chưa có tệp đính kèm nào cho bản ghi này.
                  </td>
                </tr>
              ) : (
                items.map((att) => (
                  <tr key={att.id}>
                    <td>
                      <strong>{att.filename}</strong>
                    </td>
                    <td>
                      <code>{att.content_type}</code>
                    </td>
                    <td>{formatBytes(att.size_bytes)}</td>
                    <td>
                      <code>{att.sha256_hex.slice(0, 12)}…</code>
                    </td>
                    <td>{att.created_by}</td>
                    <td>
                      <div className="panel-actions">
                        <Button size="mini" onClick={() => setPreview(att)}>
                          Xem trước
                        </Button>
                        <Button
                          size="mini"
                          onClick={() => void handleDownload(att)}
                        >
                          Tải xuống
                        </Button>
                        <Button
                          size="mini"
                          status="danger"
                          onClick={() => void handleDelete(att)}
                        >
                          Xóa
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
