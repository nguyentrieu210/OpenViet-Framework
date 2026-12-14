import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { Alert, Button, Tag } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import { principalHasRole } from "../roles";
import { responseJson } from "../dataQuery";
import type { TenantUserRecord } from "../types";
import {IconUserAdd, IconPlus, IconClose, IconRefresh, IconSend, IconHistory} from '@arco-design/web-react/icon';
import { AttachmentsSection } from './AttachmentsSection';
import { DocumentSharesPanel } from "./RecordAccessPanels";
interface Activity {
  id: string;
  kind: string;
  body: string | null;
  assignee_user_id?: string | null;
  created_by: string;
  created_at: string;
}
const timelineLabels: Record<string, string> = {
  "audit:create": "Tạo hồ sơ",
  "audit:update": "Cập nhật hồ sơ",
  "audit:submit": "Nộp hồ sơ",
  "audit:cancel": "Hủy hồ sơ",
};
export function DocumentActivityPanel({
  owner,
  app,
  doctype,
  id,
  form, history, version,
}: {
  owner: string;
  app: string;
  doctype: string;
  id: string;
  form?: React.ReactNode;
  history?: React.ReactNode;
  version?: number;
}) {
  const { authToken, principal, lastRealtimeEvent, displayName } = useWorkbench();
  const [items, setItems] = useState<Activity[]>([]);
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<"comment" | "assignment">("comment");
  const [assignment,setAssignment] = useState("");
  const [assigning, setAssigning] = useState(false);
  const [assignee, setAssignee] = useState("");
  const [users, setUsers] = useState<TenantUserRecord[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const loadRequest = useRef(0);
  const datalist = useId();
  const endpoint =
    "/api/docs/" +
    encodeURIComponent(app) +
    "/" +
    encodeURIComponent(doctype) +
    "/" +
    encodeURIComponent(id);
  const canAssign =
    principalHasRole(principal, "editor") ||
    principalHasRole(principal, "admin");
  const load = useCallback(async () => {
    const requestId = ++loadRequest.current;
    setItems([]);
    setError("");
    try {
      const entries = await responseJson<Activity[]>(
        await fetch(endpoint + "/timeline", {
          headers: { Authorization: "Bearer " + authToken },
        }),
      );
      if (requestId === loadRequest.current) setItems(Array.isArray(entries) ? entries : []);
    } catch (e) {
      if (requestId === loadRequest.current) setError(String(e));
    }
  }, [endpoint, authToken]);
  useEffect(() => {
    void load();
  }, [load,version]);
  useEffect(() => {
    if (
      lastRealtimeEvent?.app === app &&
      lastRealtimeEvent.doctype === doctype &&
      (!lastRealtimeEvent.document_id || lastRealtimeEvent.document_id === id)
    )
      void load();
  }, [load, lastRealtimeEvent, app, doctype, id]);
  useEffect(() => {
    if (!principalHasRole(principal, "admin")) return;
    const controller = new AbortController();
    void fetch("/api/admin/users", {
      headers: { Authorization: "Bearer " + authToken },
      signal: controller.signal,
    })
      .then((res) => responseJson<TenantUserRecord[]>(res))
      .then((rows) => setUsers(rows.filter((row) => row.status === "active")))
      .catch(() => {});
    return () => controller.abort();
  }, [authToken, principal]);
  async function submit(e: React.FormEvent, action = kind) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await responseJson(
        await fetch(endpoint + "/activity", {
          method: "POST",
          headers: {
            Authorization: "Bearer " + authToken,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            kind: action,
            body: (form && action==='assignment' ? assignment : body).trim(),
            assignee_user_id:
              action === "assignment" ? assignee.trim() : undefined,
          }),
        }),
      );
      if(form && action==='assignment') {
        setAssignment(""); setAssigning(false);
      } else setBody("");
      if(action==='assignment')setAssignee("");
      setNotice(
        action === "assignment"
          ? "Đã giao việc và tạo thông báo cho người nhận."
          : "Đã lưu bình luận.",
      );
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  if (form) {
    const person = (user: string) => (user===principal?.user_id && displayName) ||
      users.find(u=>u.user_id===user)?.display_name || (user.startsWith('identity:')?'Thành viên':user);
    const assignments = [...new Set(items.flatMap(item => item.kind==='assignment' && item.assignee_user_id ? [item.assignee_user_id] : []))];
    return <div className="doc-flow">
      <div className="doc-flow-form">{form}</div>
      <aside aria-label="Thông tin liên quan">
        {(canAssign || !!assignments.length) && <section>
          <div className="doc-flow-line">
            <IconUserAdd/><strong>Giao việc</strong>
            <small>{assignments.map(person).join(', ')}</small>
            {canAssign && <button type="button" title="Giao việc" aria-label="Giao việc" aria-expanded={assigning}
              onClick={()=>setAssigning(!assigning)}>{assigning?<IconClose/>:<IconPlus/>}</button>}
          </div>
          {canAssign && assigning && <form onSubmit={e=>void submit(e,'assignment')}>
            <input className="control" list={datalist} aria-label="Người nhận việc" placeholder="Người nhận việc" required
              value={assignee} onChange={e=>setAssignee(e.target.value)}/>
            <datalist id={datalist}>{users.map(u=><option key={u.user_id} value={u.user_id}>{u.display_name}</option>)}</datalist>
            <textarea className="control" rows={2} aria-label="Nội dung giao việc" placeholder="Nội dung giao việc" required
              maxLength={4000} value={assignment} onChange={e=>setAssignment(e.target.value)}/>
            <Button size="small" htmlType="submit" type="primary" disabled={busy||!assignment.trim()||!assignee.trim()}>Xác nhận giao việc</Button>
          </form>}
        </section>}
        <AttachmentsSection compact app={app} doctype={doctype} documentId={id} authToken={authToken}/>
        <DocumentSharesPanel owner={owner} app={app} doctype={doctype} id={id}/>
      </aside>
      <section className="doc-conversation" aria-label="Trao đổi và lịch sử">
        {error && <Alert type="error" content={error}/>}
        {notice && <Alert type="success" closable content={notice} onClose={()=>setNotice('')}/>}
        <form onSubmit={e=>void submit(e,'comment')}>
          <textarea className="control" aria-label="Nội dung trao đổi" rows={2} placeholder="Viết bình luận…"
            value={body} maxLength={4000} onChange={e=>setBody(e.target.value)}
            onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&body.trim()&&!busy)e.currentTarget.form?.requestSubmit();}}/>
          <button type="submit" aria-label="Gửi bình luận" title="Gửi bình luận (Ctrl + Enter)" disabled={!body.trim()||busy}><IconSend/></button>
        </form>
        <div className="doc-flow-line">
          <IconHistory/><strong>Hoạt động</strong>
          <button type="button" aria-label="Làm mới hoạt động" title="Làm mới" onClick={()=>void load()}><IconRefresh/></button>
        </div>
        <ol>{items.map(item=><li key={item.id}>
          <div><b>{person(item.created_by)}</b>{' '}
            {item.kind==='assignment' ? 'đã giao việc cho '+person(item.assignee_user_id??'') :
             item.kind==='comment' ? 'đã bình luận' : timelineLabels[item.kind] || 'đã cập nhật phiếu'}
            <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString('vi-VN',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</time>
          </div>
          {item.body && <p>{item.body}</p>}
        </li>)}</ol>
        {!items.length && !error && <small>Chưa có hoạt động.</small>}
        {items.length===200 && <small>200 hoạt động gần nhất</small>}
        {history}
      </section>
    </div>;
  }
  return (
    <div className="wb-activity-panel">
      <div className="panel-title-row">
        <h2 className="panel-h2">Trao đổi & Giao việc</h2>
        <Button size="small" onClick={() => void load()}>
          Làm mới
        </Button>
      </div>
      {error && <Alert type="error" content={error} />}{" "}
      {notice && <Alert type="success" content={notice} />}
      <form onSubmit={submit}>
        <div className="panel-actions">
          <select
            className="control control-inline"
            aria-label="Loại hoạt động"
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            <option value="comment">Bình luận</option>
            {canAssign && <option value="assignment">Giao việc</option>}
          </select>
          {kind === "assignment" && (
            <>
              <input
                className="control"
                list={datalist}
                aria-label="Người nhận việc"
                placeholder="Mã người nhận"
                required
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
              />
              <datalist id={datalist}>
                {users.map((u) => (
                  <option key={u.user_id} value={u.user_id}>
                    {u.display_name}
                  </option>
                ))}
              </datalist>
            </>
          )}
        </div>
        <textarea
          className="control"
          aria-label="Nội dung trao đổi"
          required
          rows={3}
          maxLength={4000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={
            kind === "assignment"
              ? "Nội dung và yêu cầu công việc"
              : "Viết bình luận..."
          }
        />
        <Button
          type="primary"
          htmlType="submit"
          loading={busy}
          disabled={!body.trim()}
        >
          {kind === "assignment" ? "Giao việc" : "Gửi bình luận"}
        </Button>
      </form>
      <h3>Dòng thời gian</h3>
      <ol className="wb-activity-feed">
        {items.map((item) => (
          <li key={item.id}>
            <header>
              <strong>
                {users.find((u) => u.user_id === item.created_by)
                  ?.display_name ?? item.created_by}
              </strong>
              <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString("vi-VN")}</time>
              {item.kind.startsWith("audit:") && <Tag>{timelineLabels[item.kind] || item.kind.slice(6)}</Tag>}
              {item.kind === "assignment" && (
                <Tag>
                  Giao cho{" "}
                  {users.find((u) => u.user_id === item.assignee_user_id)
                    ?.display_name ?? item.assignee_user_id}
                </Tag>
              )}
            </header>
            {item.body && <p>{item.body}</p>}
          </li>
        ))}
      </ol>
      <DocumentSharesPanel owner={owner} app={app} doctype={doctype} id={id} />
      {!items.length && (
        <p className="mono-muted">Chưa có hoạt động trên chứng từ này.</p>
      )}
      {items.length === 200 && (
        <p className="field-hint">
          Đang hiển thị tối đa 200 hoạt động gần nhất.
        </p>
      )}
    </div>
  );
}
