import { queryFieldName, type DataFilter } from "./dataQuery";
import type { DocumentRecord, FieldMetadata, RegisteredDocType } from "./types";
export type SpecialView = "calendar" | "kanban" | "gantt" | "tree";
export interface ViewConfig {
  title: string; app: string; doctype: string; view: SpecialView; title_field: string;
  start_field: string; end_field: string; status_field: string; parent_field: string;
  identity_field: string; progress_field: string; timezone: string;
}
export interface PublishedView { key: string; version: number; payload: ViewConfig }
export const VIEW_LABELS: Record<SpecialView, string> = { calendar: "Lịch", kanban: "Kanban", gantt: "Gantt", tree: "Cây" };
export const VIEW_TIMEZONES = ["UTC", "Asia/Ho_Chi_Minh", "Asia/Singapore", "Asia/Tokyo", "America/New_York", "Europe/London"];
export function dayNumber(key: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const date = new Date(0); date.setUTCHours(0, 0, 0, 0); date.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toISOString().slice(0, 10) === key ? Math.floor(date.getTime() / 86400000) : null;
}
export function dayKey(day: number): string { return new Date(day * 86400000).toISOString().slice(0, 10); }
export function calendarDate(value: unknown, field: FieldMetadata | undefined, timezone: string): string | null {
  if (typeof value !== "string") return null;
  if (field?.field_type === "date") return dayNumber(value) === null ? null : value;
  if (field?.field_type !== "datetime" || !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return null;
  const instant = new Date(value); if (Number.isNaN(instant.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
  const part = (type: string) => parts.find(p => p.type === type)?.value || "";
  return part("year") + "-" + part("month") + "-" + part("day");
}
export function zonedMidnight(key: string, timezone: string): string {
  const day = dayNumber(key); if (day === null) throw new Error("Ngày không hợp lệ");
  const target = day * 86400000;
  let guess = target;
  const formatter = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  for (let i = 0; i < 4; i++) {
    const parts = formatter.formatToParts(new Date(guess));
    const p = (type: string) => Number(parts.find(part => part.type === type)?.value || 0);
    const date = new Date(0); date.setUTCFullYear(p("year"), p("month") - 1, p("day")); date.setUTCHours(p("hour") % 24, p("minute"), p("second"), 0);
    const delta = target - date.getTime(); if (!delta) break; guess += delta;
  }
  return new Date(guess).toISOString();
}
export function monthWindow(month: string): { from: string; until: string; days: string[]; firstWeekday: number } {
  const from = month + "-01"; const start = dayNumber(from);
  if (start === null) throw new Error("Tháng không hợp lệ");
  const first = new Date(start * 86400000);
  const next = new Date(first); next.setUTCMonth(next.getUTCMonth() + 1);
  const end = Math.floor(next.getTime() / 86400000);
  return { from, until: dayKey(end), days: Array.from({ length: end - start }, (_, i) => dayKey(start + i)), firstWeekday: (first.getUTCDay() + 6) % 7 };
}
/** Two disjoint server queries cover starts-in-window and events spanning its left boundary. */
export function dateWindowQueries(config: ViewConfig, field: FieldMetadata, from: string, until: string): DataFilter[][] {
  const boundary = (day: string) => field.field_type === "date" ? day : zonedMidnight(day, config.timezone);
  const start = queryFieldName(config.start_field);
  const queries: DataFilter[][] = [[{ field: start, op: "gte", value: boundary(from) }, { field: start, op: "lt", value: boundary(until) }]];
  if (config.end_field) queries.push([{ field: start, op: "lt", value: boundary(from) }, { field: queryFieldName(config.end_field), op: "gte", value: boundary(from) }]);
  queries.push([{ field: start, op: "is_null" }]);
  return queries;
}
export interface TreeNode { record: DocumentRecord; children: TreeNode[]; orphan: boolean; cycle: boolean }
export function buildRecordTree(records: DocumentRecord[], config: ViewConfig): TreeNode[] {
  const nodes = records.map(record => ({ record, children: [] as TreeNode[], orphan: false, cycle: false }));
  const byReference = new Map<string, TreeNode>();
  for (const node of nodes) {
    const identity = node.record.data[config.identity_field];
    if (config.identity_field && identity != null && identity !== "") byReference.set(String(identity), node);
  }
  for (const node of nodes) {
    if (node.record.doc_no) byReference.set(node.record.doc_no, node);
  }
  for (const node of nodes) byReference.set(node.record.id, node);
  const parentOf = (node: TreeNode) => {
    const value = node.record.data[config.parent_field];
    return value == null || value === "" ? undefined : byReference.get(String(value));
  };
  const cycleIds = new Set<string>();
  for (const node of nodes) {
    const path: string[] = []; const seen = new Set<string>(); let cursor: TreeNode | undefined = node;
    while (cursor) {
      const id = cursor.record.id;
      if (seen.has(id)) { for (const member of path.slice(path.indexOf(id))) cycleIds.add(member); break; }
      seen.add(id); path.push(id); cursor = parentOf(cursor);
    }
  }
  const roots: TreeNode[] = [];
  for (const node of nodes) {
    const parent = parentOf(node); node.cycle = cycleIds.has(node.record.id);
    const raw = node.record.data[config.parent_field]; node.orphan = raw != null && raw !== "" && !parent;
    if (parent && !node.cycle) parent.children.push(node); else roots.push(node);
  }
  return roots;
}

export function emptyConfig(doc: RegisteredDocType,fields:FieldMetadata[],view?:SpecialView): ViewConfig {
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

type Gallery = Omit<ViewConfig,'view'> & {view:'gallery'; image_field:string};
export type DisplayView = {key:string; label:string; payload:ViewConfig|Gallery};

// Build these locally from readable fields only. Published views remain server-owned.
export function displayViews(doc:RegisteredDocType, fields:FieldMetadata[], published:PublishedView[]):DisplayView[] {
  const readable=fields.filter(f=>!f.mask_preview);
  const visible=published.filter(({payload:c})=>
    c.app===doc.app && c.doctype===doc.name &&
    [c.title_field,c.start_field,c.end_field,c.status_field,c.parent_field,c.identity_field,c.progress_field]
      .every(name=>!name||readable.some(f=>f.name===name)));
  const views:DisplayView[]=visible.map(({key,payload})=>({key,payload,label:VIEW_LABELS[payload.view]+' · '+payload.title}));
  const {statuses,dates}=viewChoices(doc,readable);
  const auto:DisplayView[]=[];
  const prefer=(items:FieldMetadata[],names:string[])=>names.map(name=>items.find(f=>f.name===name)).find(Boolean)??items[0];
  const base=emptyConfig(doc,readable,'kanban');
  const status=prefer(statuses,['status','state','stage','progress']);
  if(status && !visible.some(v=>v.payload.view==='kanban')){
    auto.push({key:'auto:kanban',label:'Kanban',payload:{...base,title:status.label,status_field:status.name}});
  }
  const start=prefer(dates,['start_date','start_at','start','due_date','date']);
  if(start && !visible.some(v=>v.payload.view==='calendar')){
    const endName=({start_date:'end_date', start_at:'end_at', start:'end'} as Record<string,string>)[start.name];
    const end=dates.find(f=>f.name===endName&&f.field_type===start.field_type);
    auto.push({key:'auto:calendar',label:'Lịch',payload:{...base,view:'calendar',title:start.label,
      status_field:'',start_field:start.name,end_field:end?.name??''}});
  }
  const image=readable.find(f=>f.field_type==='image');
  if(image)auto.push({key:'auto:gallery',label:'Thư viện ảnh',payload:{...base,view:'gallery',
    title:image.label,status_field:'',image_field:image.name}});
  return [...auto,...views];
}

// Use only fields that the current user may read. Mirror the server's view prerequisites.
export function viewChoices(doc: Pick<RegisteredDocType,'app'|'name'>,fields: FieldMetadata[]) {
  const titles=fields.filter(f=>!['json','geolocation','table','attach','image'].includes(f.field_type));
  const dates=fields.filter(f=>['date','datetime'].includes(f.field_type));
  const periods=dates.filter(f=>dates.some(end=>end.name!==f.name&&end.field_type===f.field_type));
  const statuses=fields.filter(f=>f.field_type==='select'&&f.options?.length);
  const parents=fields.filter(f=>f.field_type==='link'&&(f.target_doctype===doc.name||f.target_doctype===doc.app+'.'+doc.name));
  const types:SpecialView[]=[];
  if(dates.length)types.push('calendar');
  if(statuses.length)types.push('kanban');
  if(periods.length)types.push('gantt');
  if(parents.length)types.push('tree');
  return {titles,dates,periods,statuses,parents,types};
}
