import React, { useEffect, useId, useRef, useState } from "react";
import { Alert, Button } from "@arco-design/web-react";
import { responseJson } from "../dataQuery";
import type { LinkOption, RegisteredDocType } from "../types";
import { useWorkbench } from "../WorkbenchContext";
import { useTenantDirectory } from "./RecordAccessPanels";

const reasonText = {
  allowed: "Thành viên có quyền đọc bản ghi này theo thiết lập hiện tại.",
  directory_inactive: "Tài khoản hoặc tư cách thành viên trong tổ chức đang bị đình chỉ.",
  no_active_grants: "Không xác định được quyền đang hiệu lực cho tài khoản này.",
  record_security: "Thiết lập phạm vi dữ liệu hoặc chia sẻ của thành viên không hợp lệ.",
  document_unavailable: "Bản ghi hoặc DocType hiện không khả dụng.",
  cedar_policy: "Chính sách Cedar không cho phép vai trò hiện tại đọc bản ghi này.",
  doc_type_permission: "Quy tắc DocType không cấp quyền đọc cho thành viên này.",
  data_scope: "Bản ghi nằm ngoài phạm vi dữ liệu của thành viên.",
  ownership: "Quy tắc giới hạn theo chủ sở hữu. Thành viên không sở hữu và chưa được chia sẻ bản ghi này.",
};

interface Diagnosis {
  allowed: boolean;
  reason: keyof typeof reasonText;
  audit_id: string;
}

const uuidPattern =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const uuid = new RegExp(`^${uuidPattern}$`);

export function ReadPermissionDiagnosis({
  docTypes,
}: {
  docTypes: RegisteredDocType[];
}) {
  const { authToken } = useWorkbench();
  const { users, error: directoryError } = useTenantDirectory(true, true);
  const [docKey, setDocKey] = useState("");
  const [userId, setUserId] = useState("");
  const [documentId, setDocumentId] = useState("");
  const [options, setOptions] = useState<LinkOption[]>([]);
  const [result, setResult] = useState<Diagnosis | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  const id = useId();
  const doc =
    docTypes.find((item) => `${item.app}.${item.name}` === docKey) ?? docTypes[0];
  const app = doc?.app;
  const doctype = doc?.name;

  useEffect(() => {
    setResult(null);
    setError("");
    setBusy(false);
    return () => activeRequest.current?.abort();
  }, [authToken]);

  useEffect(() => {
    setOptions([]);
    const query = documentId.trim();
    if (!authToken || !app || !doctype || query.length < 2 || uuid.test(query)) {
      return;
    }
    const controller = new AbortController();
    const search = new URLSearchParams({ q: query, limit: "20" });
    const timer = window.setTimeout(() => {
      void fetch(
        `/api/docs/${encodeURIComponent(app)}/${encodeURIComponent(doctype)}/lookup?${search}`,
        {
          headers: { Authorization: `Bearer ${authToken}` },
          signal: controller.signal,
        },
      )
        .then((response) => responseJson<LinkOption[]>(response))
        .then((rows) => {
          if (!controller.signal.aborted) setOptions(rows);
        })
        .catch(() => {
          if (!controller.signal.aborted) setOptions([]);
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [app, authToken, documentId, doctype]);

  async function diagnose(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!doc || !authToken || !userId || !uuid.test(documentId) || busy) return;
    const controller = new AbortController();
    activeRequest.current?.abort();
    activeRequest.current = controller;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch("/api/admin/permissions/read-diagnosis", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          app: doc.app,
          doctype: doc.name,
          user_id: userId,
          document_id: documentId,
        }),
        signal: controller.signal,
      });
      const decision = await responseJson<Diagnosis>(response);
      if (!controller.signal.aborted) setResult(decision);
    } catch (failure) {
      if (!controller.signal.aborted) setError(String(failure));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <form className="doc-form" onSubmit={(event) => void diagnose(event)}>
      <fieldset className="form-section" disabled={busy}>
        <legend className="form-section-title">Kiểm tra quyền đọc bản ghi</legend>
        <div className="form-grid">
          <div className="field-group">
            <label className="field-label" htmlFor={`${id}-user`}>
              Thành viên
            </label>
            <select
              id={`${id}-user`}
              className="control"
              required
              value={userId}
              onChange={(event) => {
                setUserId(event.target.value);
                setResult(null);
              }}
            >
              <option value="">Chọn thành viên</option>
              {users.map((user) => (
                <option value={user.user_id} key={user.user_id}>
                  {user.display_name} ({user.user_id}){user.status === "suspended" ? " · Đình chỉ" : ""}
                </option>
              ))}
            </select>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`${id}-doctype`}>
              DocType
            </label>
            <select
              id={`${id}-doctype`}
              className="control"
              value={doc ? `${doc.app}.${doc.name}` : ""}
              onChange={(event) => {
                setDocKey(event.target.value);
                setDocumentId("");
                setResult(null);
              }}
            >
              {docTypes.map((item) => (
                <option key={`${item.app}.${item.name}`} value={`${item.app}.${item.name}`}>
                  {item.label} ({item.app})
                </option>
              ))}
            </select>
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor={`${id}-document`}>
              Bản ghi
            </label>
            <input
              id={`${id}-document`}
              className="control"
              list={`${id}-records`}
              required
              pattern={uuidPattern}
              title="Chọn bản ghi từ gợi ý hoặc nhập UUID"
              placeholder="Tìm bản ghi hoặc nhập UUID"
              value={documentId}
              onChange={(event) => {
                setDocumentId(event.target.value);
                setResult(null);
              }}
            />
            <datalist id={`${id}-records`}>
              {options.map((option) => (
                <option value={option.id} key={option.id} label={option.label} />
              ))}
            </datalist>
          </div>
        </div>
        <div className="form-actions">
          <Button
            type="primary"
            htmlType="submit"
            loading={busy}
            disabled={!doc || !userId || !uuid.test(documentId)}
          >
            Kiểm tra quyền đọc
          </Button>
        </div>
        {(directoryError || error) && (
          <Alert type="error" content={directoryError || error} />
        )}
        {result && (
          <Alert
            type={result.allowed ? "success" : "warning"}
            content={
              <>
                {reasonText[result.reason]} Mã nhật ký <code>{result.audit_id}</code>
              </>
            }
          />
        )}
      </fieldset>
    </form>
  );
}
