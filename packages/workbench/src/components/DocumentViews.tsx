import {DocumentDialog} from './doctype/DocumentOverlays';
import React, { useEffect, useMemo, useState } from "react";
import { Alert, Button } from "@arco-design/web-react";
import { useWorkbench } from "../WorkbenchContext";
import { principalHasRole } from "../roles";
import { displayValue, queryParams, type ListQuery } from "../dataQuery";
import { request } from "../websiteContent";
import type { DocumentRecord, FieldMetadata, ListResult, RegisteredDocType } from "../types";
import { viewChoices, buildRecordTree, calendarDate, dateWindowQueries, dayNumber, monthWindow, VIEW_LABELS, VIEW_TIMEZONES, type PublishedView, type SpecialView, type TreeNode, type ViewConfig } from "../documentViews";
import "../documentViews.css";
const MAX_VIEW_RECORDS = 2000;
function emptyConfig(doc: RegisteredDocType,fields:FieldMetadata[],view?:SpecialView): ViewConfig {
  const {types,titles,dates,periods,statuses,parents}=viewChoices(doc,fields);
  const kind=view??types[0]??'calendar';
  const start=kind==='gantt'?periods[0]:kind==='calendar'?dates[0]:undefined;
  return {
    title:'', app:doc.app, doctype:doc.name, view:kind,
    title_field:(titles.find(f=>f.name===doc.title_field)??titles.find(f=>f.field_type==='text')??titles[0])?.name??'',
    start_field:start?.name??'',
    end_field:kind==='gantt'?periods.find(f=>f.field_type===start?.field_type&&f!==start)?.name??'':'',
    status_field:kind==='kanban'?statuses[0]?.name??'':'',
    parent_field:kind==='tree'?parents[0]?.name??'':'',
    identity_field:'',progress_field:'',timezone:'Asia/Ho_Chi_Minh'
  };
}
function ViewEditor({ doc, fields, configs, onSaved,close }: { close:()=>void; doc: RegisteredDocType; fields: FieldMetadata[]; configs: PublishedView[]; onSaved: (config: PublishedView) => void }) {
  const { authToken } = useWorkbench();
  const {types,titles,dates,periods,statuses,parents}=viewChoices(doc,fields);
  const [config, setConfig] = useState(() => !types.length&&configs[0]?configs[0].payload:emptyConfig(doc,fields));
  const [key, setKey] = useState(()=> !types.length&&configs[0]?configs[0].key:'view-'+crypto.randomUUID()); const [version, setVersion] = useState<number | null>(!types.length&&configs[0]?configs[0].version:null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const update = (patch: Partial<ViewConfig>) => setConfig(old => ({ ...old, ...patch }));
  const start=dates.find(field=>field.name===config.start_field);
  const ends=dates.filter(field=>field.field_type===start?.field_type&&field!==start);
  const allowed=types.includes(config.view)&&titles.some(f=>f.name===config.title_field)&&(
    config.view==='kanban'?statuses.some(f=>f.name===config.status_field):
    config.view==='tree'?parents.some(f=>f.name===config.parent_field):
    !!start&&(!config.end_field?config.view==='calendar':ends.some(f=>f.name===config.end_field))
  );
  const picker = (name: keyof ViewConfig, label: string, allowed: FieldMetadata[]) => <label>{label}<select className="control" value={String(config[name])} onChange={e => {
    const next=e.target.value;
    if(name!=='start_field'){update({[name]:next});return;}
    const options=dates.filter(f=>f.name!==next&&f.field_type===dates.find(d=>d.name===next)?.field_type);
    update({start_field:next,end_field:options.some(f=>f.name===config.end_field)?config.end_field:
      config.view==='gantt'?options[0]?.name??'':''});
  }}><option value="">Chọn…</option>{allowed.map(field => <option key={field.name} value={field.name}>{field.label}</option>)}</select></label>;
  async function save(publish = true) {
    setBusy(true); setError("");
    try {
      const row = await request<PublishedView>("/api/site-content/doctype_view/" + encodeURIComponent(key), authToken, { method: "PUT", body: JSON.stringify({ expected_version: version, payload: config, publish }) });
      setVersion(row.version); onSaved(publish ? { ...row, payload: config } : { ...row, payload: config, withdrawn: true } as PublishedView);
    } catch (e) { setError(String(e)); } finally { setBusy(false); }
  }
  return <DocumentDialog title="Cấu hình chế độ xem" busy={busy} close={close}><div className="wb-view-editor">
    {error && <Alert type="error" content={error} />}
    {!!configs.length&&<label>Mở cấu hình<select className="control" value={version===null?'':key} onChange={e=>{
      const row=configs.find(item=>item.key===e.target.value);
      setConfig(row?.payload??emptyConfig(doc,fields));
      setKey(row?.key??'view-'+crypto.randomUUID());
      setVersion(row?.version??null);setError('');
    }}>
      {!!types.length&&<option value="">Tạo mới</option>}
      {configs.map(row=><option key={row.key} value={row.key}>{row.payload.title}</option>)}
    </select></label>}
    <div className="form-grid">
      <label>Tên chế độ xem<input className="control" value={config.title} onChange={e=>update({title:e.target.value})}
        placeholder={VIEW_LABELS[config.view]+' · '+doc.label} maxLength={120}/></label>
      <label>Loại chế độ xem<select className="control" value={config.view} onChange={e=>{
        const fresh=emptyConfig(doc,fields,e.target.value as SpecialView);
        setConfig({...fresh,title:config.title,title_field:config.title_field||fresh.title_field});
      }}>
        {!types.includes(config.view)&&<option disabled value={config.view}>Không còn phù hợp</option>}
        {types.map(view=><option key={view} value={view}>{VIEW_LABELS[view]}</option>)}
      </select></label>
      {picker('title_field','Trường tiêu đề',titles)}
      {config.view==='calendar'&&picker('start_field','Ngày bắt đầu',dates)}
      {config.view==='gantt'&&picker('start_field','Ngày bắt đầu',periods)}
      {config.view==='gantt'&&picker('end_field','Ngày kết thúc',ends)}
      {config.view==='kanban'&&picker('status_field','Trường cột Kanban',statuses)}
      {config.view==='tree'&&picker('parent_field','Trường cha',parents)}
    </div>
    <details className="doc-view-extras">
      <summary>Nâng cao</summary>
      <div className="form-grid">
        <label>Mã cấu hình<input className="control" value={key} disabled={version!==null} onChange={e=>setKey(e.target.value)} maxLength={80}/></label>
        {['calendar','gantt'].includes(config.view)&&<label>Múi giờ<select className="control" value={config.timezone} onChange={e=>update({timezone:e.target.value})}>
          {VIEW_TIMEZONES.map(zone=><option key={zone}>{zone}</option>)}
        </select></label>}
        {config.view==='calendar'&&!!ends.length&&picker('end_field','Ngày kết thúc',ends)}
        {config.view==='gantt'&&picker('progress_field','Tiến độ 0–100',fields.filter(f=>['decimal','integer'].includes(f.field_type)))}
        {config.view==='tree'&&picker('identity_field','Khóa cha bổ sung',fields.filter(f=>f.unique))}
      </div>
    </details>
    <p>Người có quyền đọc {doc.label} sẽ thấy chế độ xem này sau khi xuất bản.</p>
    <div className="panel-actions">
      {version!==null&&<Button status="danger" disabled={busy} onClick={()=>void save(false)}>Ngừng chia sẻ chế độ xem</Button>}
      <Button disabled={busy} onClick={close}>Hủy</Button>
      <Button type="primary" aria-label="Lưu và xuất bản chế độ xem" loading={busy} disabled={!key.trim()||!config.title.trim()||!allowed} onClick={()=>void save()}>Xuất bản</Button>
    </div>
  </div></DocumentDialog>;
}
export function DocumentViews({ doc, fields, query, onOpenRecord, children,controls,gridLocked }: { gridLocked:boolean; controls:(configure?:(()=>void))=>React.ReactNode; doc: RegisteredDocType; fields: FieldMetadata[]; query: ListQuery; onOpenRecord: (record: DocumentRecord) => void; children: React.ReactNode }) {
  const { authToken, principal, lastRealtimeEvent } = useWorkbench();
  const [configs, setConfigs] = useState<PublishedView[]>([]); const [selected, setSelected] = useState("");
  const [records, setRecords] = useState<DocumentRecord[]>([]); const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7)); const [revision, setRevision] = useState(0); const [moving, setMoving] = useState("");
  const [editing,setEditing]=useState(false);
  const admin = principalHasRole(principal, "admin")&&(configs.length>0||viewChoices(doc,fields).types.length>0);
  useEffect(() => {
    const abort = new AbortController();
    void request<PublishedView[]>("/api/member-content/doctype_view", authToken, { signal: abort.signal })
      .then(rows => { if (!abort.signal.aborted) setConfigs(rows.filter(row => row.payload.app === doc.app && row.payload.doctype === doc.name)); })
      .catch(e => { if (!abort.signal.aborted) setError(String(e)); });
    return () => abort.abort();
  }, [authToken, doc.app, doc.name]);
  const chosen = configs.find(config => config.key === selected);
  const config = chosen?.payload;
  const window = useMemo(() => monthWindow(month), [month]);
  const visibleConfig = !config || [config.title_field, config.start_field, config.end_field, config.status_field, config.parent_field, config.identity_field, config.progress_field].filter(Boolean).every(name => fields.some(field => field.name === name));
  const queryKey = JSON.stringify({ ...query, offset: 0, limit: 100 });
  const realtime = lastRealtimeEvent?.app === doc.app && lastRealtimeEvent?.doctype === doc.name ? lastRealtimeEvent : null;
  useEffect(() => {
    if (!config || !visibleConfig) { setRecords([]); return; }
    const controller = new AbortController();
    setBusy(true); setError(""); setRecords([]);
    const current: ListQuery = JSON.parse(queryKey);
    const dateField = fields.find(field => field.name === config.start_field);
    const windows = ["calendar", "gantt"].includes(config.view) && dateField ? dateWindowQueries(config, dateField, window.from, window.until) : [[]];
    const run = async () => {
      const found = new Map<string, DocumentRecord>();
      for (const filters of windows) {
        let offset = 0;
        while (true) {
          const params = queryParams({ ...current, filters: [...current.filters, ...filters], limit: 100, offset });
          const page = await request<ListResult>("/api/docs/" + encodeURIComponent(doc.app) + "/" + encodeURIComponent(doc.name) + "?" + params, authToken, { signal: controller.signal });
          if (page.total > MAX_VIEW_RECORDS) throw new Error("Kết quả vượt 2.000 bản ghi cho chế độ xem trực quan. Thu hẹp bộ lọc hoặc tháng hiển thị; chưa hiển thị một phần dữ liệu.");
          for (const row of page.items) found.set(row.id, row);
          if (found.size > MAX_VIEW_RECORDS) throw new Error("Kết quả vượt 2.000 bản ghi. Hãy thu hẹp bộ lọc.");
          offset += page.items.length;
          if (!page.items.length || offset >= page.total) break;
        }
      }
      if (!controller.signal.aborted) setRecords([...found.values()]);
    };
    void run().catch(e => { if (!controller.signal.aborted) setError(String(e)); }).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [authToken, doc.app, doc.name, config, queryKey, fields, window.from, window.until, revision, realtime, visibleConfig]);
  async function moveCard(record: DocumentRecord, value: string) {
    if (!config || moving || record.data[config.status_field] === value) return;
    setMoving(record.id); setError(""); setNotice("");
    try {
      await request("/api/docs/" + encodeURIComponent(doc.app) + "/" + encodeURIComponent(doc.name) + "/" + record.id, authToken, { method: "PATCH", body: JSON.stringify({ expected_version: record.version, data: { [config.status_field]: value } }) });
      setRevision(n => n + 1); setNotice("Đã cập nhật cột. Quyền ghi và điều kiện trường được máy chủ kiểm tra.");
    } catch (e) { setError(String(e)); } finally { setMoving(""); }
  }
  const title = (record: DocumentRecord) => displayValue(record.data[config?.title_field || ""]) || record.doc_no || record.id;
  const dateField = fields.find(field => field.name === config?.start_field);
  const endField = fields.find(field => field.name === config?.end_field);
  const events = config ? records.map(record => {
    const start = calendarDate(record.data[config.start_field], dateField, config.timezone);
    const end = config.end_field ? calendarDate(record.data[config.end_field], endField, config.timezone) || start : start;
    return { record, start, end, invalid: !start || !end || end < start };
  }) : [];
  const roots = useMemo(() => config?.view === "tree" ? buildRecordTree(records, config) : [], [config, records]);
  const tree = (nodes: TreeNode[], depth = 0): React.ReactNode => <ul>{nodes.map(node => <li key={node.record.id}>{node.children.length && depth < 40 ? <details open={depth < 2}><summary><button type="button" onClick={event => { event.preventDefault(); onOpenRecord(node.record); }}>{title(node.record)}</button> <small>{node.children.length} nhánh</small></summary>{tree(node.children, depth + 1)}</details> : <button type="button" onClick={() => onOpenRecord(node.record)}>{title(node.record)}</button>}{node.cycle && <small className="wb-view-warning">Liên kết cha tạo vòng lặp</small>}{node.orphan && <small className="wb-view-warning">Cha không nằm trong kết quả được phép xem</small>}{depth >= 40 && node.children.length > 0 && <small>Nhánh sâu hơn: mở bản ghi để xem liên kết cha/con.</small>}</li>)}</ul>;
  return <section className="wb-document-views">
    {controls(admin?()=>setEditing(true):undefined)}
    {configs.length>0&&<div className="doc-views-line" inert={gridLocked}><div className="wb-view-toolbar">{configs.length>0 && <label>Kiểu hiển thị<select className="control control-inline" aria-label="Kiểu hiển thị" value={selected} onChange={e => { setSelected(e.target.value); setError(""); setNotice(""); }}><option value="">Bảng</option>{configs.map(row => <option key={row.key} value={row.key}>{VIEW_LABELS[row.payload.view]} · {row.payload.title}</option>)}</select></label>}
      {config && ["calendar", "gantt"].includes(config.view) && <label>Tháng hiển thị<input className="control control-inline" type="month" value={month} onChange={e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) setMonth(e.target.value); }} /><small>{config.timezone}; ngày kết thúc được hiển thị bao gồm ngày đó.</small></label>}
      {config && <Button loading={busy} onClick={() => setRevision(n => n + 1)}>Làm mới chế độ xem</Button>}
    </div>
    </div>}
    {admin && editing && <ViewEditor close={()=>setEditing(false)} doc={doc} fields={fields} configs={configs} onSaved={row => { setEditing(false);const withdrawn = "withdrawn" in row; setConfigs(old => [...old.filter(c => c.key !== row.key), ...(withdrawn ? [] : [row])]); setSelected(withdrawn ? "" : row.key); }} />}
    {!config ? children : !visibleConfig ? <Alert type="warning" content="Chế độ xem sử dụng trường bạn không được phép đọc. Chọn bảng hoặc một cấu hình khác." /> : <>
      {error && <Alert type="error" content={error} />}{notice && <Alert type="success" content={notice} />}
      {busy ? <p role="status">Đang tải toàn bộ kết quả của chế độ xem…</p> : !error && <>
        <p className="wb-view-count">{records.length} bản ghi trong phạm vi bộ lọc{["calendar", "gantt"].includes(config.view) ? " và tháng đã chọn" : ""}.</p>
        {events.some(event => event.invalid) && ["calendar", "gantt"].includes(config.view) && <Alert type="warning" content="Một số bản ghi thiếu ngày hợp lệ hoặc ngày kết thúc trước ngày bắt đầu; danh sách cần sửa hiển thị bên dưới." />}
        {config.view === "calendar" && <div className="wb-calendar" role="grid" aria-label={config.title}>{["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map(day => <div className="wb-calendar-heading" role="columnheader" key={day}>{day}</div>)}{Array.from({ length: window.firstWeekday }, (_, i) => <div className="wb-calendar-empty" key={"empty" + i} />)}{window.days.map(day => <div className="wb-calendar-day" role="gridcell" aria-label={day} key={day}><time dateTime={day}>{Number(day.slice(-2))}</time>{events.filter(event => !event.invalid && event.start! <= day && event.end! >= day).map(event => <button key={event.record.id} onClick={() => onOpenRecord(event.record)} title={event.start + " → " + event.end}>{title(event.record)}</button>)}</div>)}</div>}
        {config.view === "kanban" && <div className="wb-kanban">{["", ...(fields.find(field => field.name === config.status_field)?.options || [])].map(value => <section key={value} className="wb-kanban-column" aria-label={"Cột " + (value || "Chưa chọn")} onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const id = event.dataTransfer.getData("application/x-ovf-record"); const record = records.find(row => row.id === id); if (record && record.status === "draft") void moveCard(record, value); }}><h3>{value || "Chưa chọn"} <span>{records.filter(row => String(row.data[config.status_field] || "") === value).length}</span></h3>{records.filter(row => String(row.data[config.status_field] || "") === value).map(record => <article key={record.id} draggable={record.status === "draft" && !moving} onDragStart={event => event.dataTransfer.setData("application/x-ovf-record", record.id)}><button className="wb-kanban-title" onClick={() => onOpenRecord(record)}>{title(record)}</button><small>{record.doc_no || record.id.slice(0, 8)} · {record.status}</small><label className="visually-hidden" htmlFor={"kanban-" + record.id}>Chuyển cột {title(record)}</label><select id={"kanban-" + record.id} value={String(record.data[config.status_field] || "")} disabled={record.status !== "draft" || Boolean(moving) || fields.find(field => field.name === config.status_field)?.read_only} onChange={event => void moveCard(record, event.target.value)}><option value="">Chưa chọn</option>{fields.find(field => field.name === config.status_field)?.options?.map(option => <option key={option}>{option}</option>)}</select></article>)}</section>)}</div>}
        {config.view === "gantt" && <div className="wb-gantt"><div className="wb-gantt-header"><strong>Công việc</strong><div style={{ gridTemplateColumns: "repeat(" + window.days.length + ", 1fr)" }}>{window.days.map(day => <span key={day}>{day.slice(-2)}</span>)}</div></div>{events.filter(event => !event.invalid).map(event => {
          const first = dayNumber(window.from)!; const start = Math.max(0, dayNumber(event.start!)! - first); const end = Math.min(window.days.length - 1, dayNumber(event.end!)! - first);
          const progress = config.progress_field ? Number(event.record.data[config.progress_field]) : null;
          return <div className="wb-gantt-row" key={event.record.id}><button onClick={() => onOpenRecord(event.record)}>{title(event.record)}</button><div className="wb-gantt-track"><button className="wb-gantt-bar" style={{ left: start / window.days.length * 100 + "%", width: (end - start + 1) / window.days.length * 100 + "%" }} title={title(event.record) + ": " + event.start + " → " + event.end} onClick={() => onOpenRecord(event.record)}>{progress !== null && Number.isFinite(progress) && <span style={{ width: Math.max(0, Math.min(100, progress)) + "%" }} />}{event.start} → {event.end}</button></div></div>;
        })}</div>}
        {config.view === "tree" && <div className="wb-record-tree" aria-label={config.title}>{tree(roots)}</div>}
        {["calendar", "gantt"].includes(config.view) && events.some(event => event.invalid) && <div><h3>Bản ghi cần kiểm tra ngày</h3>{events.filter(event => event.invalid).map(event => <Button key={event.record.id} onClick={() => onOpenRecord(event.record)}>{title(event.record)}</Button>)}</div>}
      </>}
    </>}
  </section>;
}
