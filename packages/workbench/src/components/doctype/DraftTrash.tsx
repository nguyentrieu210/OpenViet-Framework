import {useDocumentFetch} from '../../WorkbenchContext';
import { useEffect, useState } from "react";
import { Alert, Button, Spin } from "@arco-design/web-react";
import type { DocumentRecord } from "../../types";

type Entry = Pick<DocumentRecord, "id" | "version" | "doctype_version"> & { deleted_at: string };
type Page = { items: Entry[]; next: string | null };

export function DraftTrash({ path, token, onRestored }: {
  path: string;
  token: string;
  onRestored: (record: DocumentRecord) => void;
}) {
  const documentFetch = useDocumentFetch();
  const [page, setPage] = useState<Page>();
  const [cursor, setCursor] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setPage(undefined);
    setError("");
    void (async () => {
      try {
        const response = await documentFetch(path + "/trash" + (cursor ? "?after=" + cursor : ""), {
          headers: { Authorization: "Bearer " + token }, signal: controller.signal,
        });
        if (!response.ok) throw new Error("Không thể đọc thùng rác (" + response.status + ")");
        const result = await response.json();
        if (!controller.signal.aborted) setPage(result);
      } catch (err) {
        if (!controller.signal.aborted) setError(String(err));
      }
    })();
    return () => controller.abort();
  }, [path, token, cursor, refresh]);

  async function restore(entry: Entry) {
    setSaving(true);
    setError("");
    try {
      const response = await documentFetch(path + "/" + entry.id + "/restore", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ expected_version: entry.version }),
      });
      if (!response.ok) throw new Error(response.status === 409
        ? "Hãy kiểm tra mã trùng, phiên bản bản nháp hoặc cấu trúc DocType đã thay đổi."
        : "Không thể khôi phục bản nháp (" + response.status + ")");
      onRestored(await response.json());
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  return <section className="panel" aria-label="Bản nháp đã xóa">
    <div className="panel-actions">
      <Button size="small" disabled={saving} onClick={() => { setCursor(""); setRefresh(v => v + 1); }}>Tải lại từ đầu</Button>
      {page?.next && <Button size="small" disabled={saving} onClick={() => setCursor(page.next!)}>Trang tiếp</Button>}
    </div>
    {error && <Alert type="error" content={error} />}
    {!page && !error && <Spin />}
    {page?.items.length === 0 && <p>Không có bản nháp đã xóa.</p>}
    {page?.items.map(entry => <div className="record-banner" key={entry.id}>
      <code>{entry.id}</code>
      <span>v{entry.version} · Xóa lúc {new Date(entry.deleted_at).toLocaleString("vi-VN")}</span>
      <Button type="primary" size="small" disabled={saving} onClick={() => void restore(entry)}>Khôi phục bản nháp</Button>
    </div>)}
  </section>;
}
