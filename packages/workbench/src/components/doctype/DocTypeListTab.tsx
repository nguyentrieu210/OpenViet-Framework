import {useDocumentFetch} from '../../WorkbenchContext';
import {useGridEditing, type GridAccess} from './GridEditing';
import {moveColumn, visibleColumns} from './grid';
import {ListPopover} from './DocumentOverlays';
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Spin, Tag } from "@arco-design/web-react";
import {
  IconFilter,IconSettings,IconDown,IconMore,IconEye,IconCopy,IconEdit,IconSearch,IconClose,IconLineHeight,
  IconUp,
  IconList,
  IconDownload,
  IconRefresh,
} from "@arco-design/web-react/icon";
import type {
  DocumentRecord,
  FieldMetadata,
  ListResult,
  RegisteredDocType,
} from "../../types";
import {
  csvCell,
  metadataFieldName, type DataFilter,
  queryFieldName,

  downloadBlob,
  normalizeListQuery,
  type ListQuery,
} from "../../dataQuery";
import { useWorkbench } from "../../WorkbenchContext";
import { DocumentViews } from "../DocumentViews";
import { FilterEditor, filterLabels } from "../FilterEditor";
import {cellLabel,widget,stateNames} from './presentation';
import { statusTagColor } from "./formHelpers";

interface Props extends GridAccess {
  baseId: string;
  doc: RegisteredDocType;
  tenantId?: string;
  studioMode?: boolean;
  query: ListQuery;
  onQueryChange: (query: ListQuery) => void;
  preferenceKey: string;
  revision:number;
  listLoading: boolean;
  listError: string;
  listResult: ListResult | null;
  listColumns: FieldMetadata[];
  showDocNoColumn: boolean;
  showWorkflowColumn: boolean;
  workflowStateLabel: (state?: string) => string;
  onRefresh: () => void;
  onCreateNew?: () => void;
  previewId?: string;
  openPanels?: React.ReactNode;
  listMenu?: (close:()=>void)=>React.ReactNode;
  onOpenRecord: (record: DocumentRecord) => void;
}
interface SavedView {
  name: string;
  query: ListQuery;
  columns: string[];
}
const statusLabels: Record<string, string> = {
  draft: "Nháp",
  submitted: "Đã duyệt",
  cancelled: "Đã hủy",
};
function readStorage<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}
export function DocTypeListTab({
  baseId,
  doc,
  tenantId,
  studioMode,
  query,
  onQueryChange,
  preferenceKey,
  revision,
  listLoading,
  listError,
  listResult,
  listColumns,
  showDocNoColumn,
  showWorkflowColumn,
  workflowStateLabel,
  onRefresh,
  onCreateNew,
  onOpenRecord,
  previewId, openPanels, listMenu,
  ...access
}: Props) {
  const documentFetch = useDocumentFetch();
  const { authToken } = useWorkbench();
  const defaultColumns = listColumns.some((f) => f.in_list_view)
    ? listColumns.filter((f) => f.in_list_view).map((f) => f.name)
    : listColumns.slice(0, 3).map((f) => f.name);
  const [selectedColumns, setSelectedColumns] = useState<string[]>(() => {
    const raw = readStorage<unknown>(
      preferenceKey + ":columns",
      defaultColumns,
    );
    return Array.isArray(raw)
      ? raw.filter((v): v is string => typeof v === "string")
      : defaultColumns;
  });
  const [search, setSearch] = useState(query.q);
  const [savedTab,setSavedTab]=useState(false);
  const [viewName, setViewName] = useState("");
  const [saved, setSaved] = useState<SavedView[]>(() => {
    const raw = readStorage<unknown>(preferenceKey + ":views", []);
    return Array.isArray(raw)
      ? raw
          .filter(
            (v) => v && typeof v.name === "string" && Array.isArray(v.columns),
          )
          .slice(0, 20)
      : [];
  });
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  useEffect(() => setSearch(query.q), [query.q]);
  useEffect(() => {
    if (search === query.q) return;
    const timer = window.setTimeout(
      () => onQueryChange({ ...query, q: search, offset: 0 }),
      // Keep a longer pause for very broad one- and two-character queries.
      search.trim().length === 0 ? 0 : search.trim().length < 3 ? 350 : 180,
    );
    return () => window.clearTimeout(timer);
  }, [search, query, onQueryChange]);
  useEffect(() => {
    try {
      localStorage.setItem(
        preferenceKey + ":columns",
        JSON.stringify(selectedColumns),
      );
    } catch {
      /* Storage can be unavailable. */
    }
  }, [preferenceKey, selectedColumns]);
  const columns = useMemo(
    () => visibleColumns(listColumns, selectedColumns),
    [listColumns, selectedColumns],
  );
  const rows = listResult?.items ?? [];
  const [density,setDensity]=useState(()=>readStorage<boolean>(preferenceKey+':compact',false)===true);
  const [target,choose]=useState<DocumentRecord|null>(null);
  const [peek,inspect]=useState(false);
  const menu=useRef<HTMLDivElement>(null);
  const origin=useRef<HTMLButtonElement|null>(null);
  const rowButtons=useRef<HTMLTableSectionElement>(null);
  const names = columns.map(col => col.name);
  const dragged = useRef('');
  const [dropTarget, setDropTarget] = useState('');
  const grid = useGridEditing({
    ...access, doc, rows, fields: listColumns, queryKey: JSON.stringify(query),
    disabled: listLoading || !!listError || search !== query.q, exporting, exportSelected: exportPage,
  });
  function move(name: string, target: string) {
    setSelectedColumns(moveColumn(names, name, target));
  }
  const clickTimer = useRef<number>(undefined);
  const cancelClick = () => window.clearTimeout(clickTimer.current);
  useEffect(()=>cancelClick,[listResult,grid.locked,listLoading]);
  const [quickFilter,setQuickFilter]=useState<DataFilter>();
  function showMenu(row:DocumentRecord,button:HTMLButtonElement,source?:EventTarget,x?:number,y?:number){
    cancelClick();
    const name=source instanceof Element ? source.closest<HTMLElement>('td[data-field]')?.dataset.field : undefined;
    const col=columns.find(c=>c.name===name && !c.mask_preview &&
      ['text','integer','decimal','select','date','boolean','datetime','time'].includes(c.field_type));
    const value=col && row.data[col.name];
    const field=col && queryFieldName(col.name);
    setQuickFilter(field && query.filters.length<20 && (value==null || ['string','boolean','number'].includes(typeof value))
      && !query.filters.some(f=>f.field===field && (f.op==='eq'||f.op==='is_null'))
      ? value==null ? {field,op:'is_null'} : {field,op:'eq',value} : undefined);
    const popup=menu.current;
    if(!popup||listLoading)return;
    choose(row);inspect(false);origin.current=button;
    const rect=button.getBoundingClientRect();
    popup.style.left=Math.max(8,Math.min(x??rect.right-220,window.innerWidth-248))+'px';
    popup.style.top=Math.max(8,Math.min(y??rect.bottom+3,window.innerHeight-218))+'px';
    popup.showPopover();
    requestAnimationFrame(()=>popup.querySelector('button')?.focus({preventScroll:true}));
  }
  function closeMenu(){
    menu.current?.hidePopover();
    origin.current?.focus({preventScroll:true});
  }
  useEffect(()=>{
    menu.current?.hidePopover();choose(null);inspect(false);
  },[listResult,listLoading]);
  function onRowKey(e:React.KeyboardEvent<HTMLTableRowElement>,row:DocumentRecord,index:number){
    if (grid.selectionKey(e,row,index)) return;
    const button=e.currentTarget.querySelector<HTMLButtonElement>('.doc-row-more')!;
    if((e.key==='F10'&&e.shiftKey)||e.key==='ContextMenu'){
      e.preventDefault();showMenu(row,button,e.target);return;
    }
    if(e.target!==e.currentTarget)return;
    if(e.key==='Enter'){e.preventDefault();onOpenRecord(row);return;}
    const destination={ArrowDown:index+1,ArrowUp:index-1,Home:0,End:rows.length-1}[e.key];
    if(destination!==undefined){
      e.preventDefault();
      rowButtons.current?.rows[Math.max(0,Math.min(rows.length-1,destination))]?.focus();
    }
  }
  const filtered=!!(query.q||query.status!=='all'||query.filters.length);
  const statusHeading=columns.some(c=>c.label==='Trạng thái')?'Trạng thái phiếu':'Trạng thái';
  const titleKey=columns.find(c=>c.name===doc.title_field)?.name??columns.find(c=>c.field_type==='text')?.name;
  function menuKey(e:React.KeyboardEvent){
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();closeMenu();return;}
    const buttons=[...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
    const i=buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next={ArrowDown:(i+1)%buttons.length,ArrowUp:(i-1+buttons.length)%buttons.length,Home:0,End:buttons.length-1}[e.key];
    if(next!==undefined){e.preventDefault();buttons[next]?.focus();}
  }

  function update(patch: Partial<ListQuery>) {
    onQueryChange({ ...query, ...patch, offset: 0 });
  }
  function sort(field: string) {
    update({
      sort_by: field,
      sort_dir:
        query.sort_by === field && query.sort_dir === "asc" ? "desc" : "asc",
    });
  }
  async function exportPage(subset = rows) {
    setExporting(true);
    setError("");
    try {
      const response = await documentFetch(`/api/docs/${encodeURIComponent(doc.app)}/${encodeURIComponent(doc.name)}/export/page`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + authToken, 'Content-Type': 'application/json' },
        body: JSON.stringify(subset.map(row => row.id)),
      });
      const allowed = await response.json();
      if (!response.ok) throw new Error(allowed.message || `HTTP ${response.status}`);
      downloadPage(allowed as DocumentRecord[], subset !== rows);
    } catch (error) {
      setError(String(error));
    } finally {
      setExporting(false);
    }
  }
  function downloadPage(authorizedRows: DocumentRecord[], selected: boolean) {
    const header = [
      ...(showDocNoColumn ? ["Số chứng từ"] : []),
      ...columns.map((f) => f.label),
      statusHeading,
      ...(showWorkflowColumn ? ["Quy trình"] : []),
    ].map((v) => csvCell(v));
    const content = authorizedRows.map((row) =>
      [
        ...(showDocNoColumn ? [csvCell(row.doc_no)] : []),
        ...columns.map((f) => csvCell(row.data[f.name], f.field_type)),
        csvCell(statusLabels[row.status]),
        ...(showWorkflowColumn
          ? [csvCell(workflowStateLabel(row.workflow_state))]
          : []),
      ].join(","),
    );
    downloadBlob(
      new Blob(["\uFEFF" + [header.join(","), ...content].join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
      doc.name + (selected ? "-selected.csv" : "-page.csv"),
    );
  }
  async function exportAll() {
    setExporting(true);
    setError("");
    try {
      const res = await documentFetch("/api/reports/export.csv", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + authToken,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          app: doc.app,
          doctype: doc.name,
          columns: [
            ...(showDocNoColumn ? ["doc_no"] : []),
            ...columns.map((f) => queryFieldName(f.name)),
            "status",
            ...(showWorkflowColumn ? ["workflow_state"] : []),
            "updated_at",
          ],
          q: query.q,
          filters: query.filters,
          status_filter: query.status === "all" ? null : query.status,
          sort_by: query.sort_by,
          sort_dir: query.sort_dir,
        }),
      });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.message || "HTTP " + res.status);
      }
      downloadBlob(await res.blob(), doc.name + "-all.csv");
    } catch (e) {
      setError(String(e));
    } finally {
      setExporting(false);
    }
  }
  function storeViews(next: SavedView[]) {
    try {
      localStorage.setItem(preferenceKey + ":views", JSON.stringify(next));
      setSaved(next);
      setError("");
    } catch {
      setError("Trình duyệt không cho lưu chế độ xem.");
    }
  }
  function saveView() {
    const name = viewName.trim();
    if (!name) return;
    storeViews(
      [
        ...saved.filter((v) => v.name !== name),
        { name, query: { ...query, offset: 0 }, columns: names },
      ].slice(-20),
    );
    setNotice("Đã lưu chế độ xem trên trình duyệt này.");
    setViewName("");
  }
  const total = listResult?.total ?? 0;
  const page = Math.floor(query.offset / query.limit) + 1;
  const pages = Math.max(1, Math.ceil(total / query.limit));
  return (
    <>
      <DocumentViews {...access} revision={revision} gridLocked={grid.locked} doc={doc} fields={listColumns} query={query} onOpenRecord={onOpenRecord} controls={(picker,visual,configure)=>
      <div inert={grid.locked} className="wb-grid-toolbar" role="group" aria-label="Công cụ danh sách">
        {picker}
        <label className="doc-search"><IconSearch aria-hidden="true"/>
        <input
          type="search"
          className="control control-inline wb-grid-search"
          aria-label="Tìm tất cả bản ghi"
          placeholder="Tìm kiếm…" title="Tìm phiếu (Ctrl + Shift + F)"
          maxLength={200}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape' && search) {
              e.preventDefault(); e.stopPropagation(); setSearch(''); update({q:''});
            } else if (e.key === 'ArrowDown' && !visual && search===query.q && !listLoading) {
              e.preventDefault(); rowButtons.current?.rows[0]?.focus();
            } else if (e.key === "Enter" && search !== query.q) {
              e.preventDefault();
              update({ q: search });
            }
          }}
        />
        </label>
        <select
          id={baseId + "-status"}
          className="control control-inline"
          aria-label="Trạng thái"
          value={query.status}
          onChange={(e) => update({ status: e.target.value })}
        >
          <option value="all">Tất cả trạng thái</option>
          <option value="draft">Nháp</option>
          <option value="submitted">Đã duyệt</option>
          <option value="cancelled">Đã hủy</option>
        </select>
        <div className="wb-grid-tools">

          <ListPopover label="Lọc" wide trigger={<><IconFilter/>Lọc{query.filters.length>0&&<b>{query.filters.length}</b>}</>} onOpen={()=>setSavedTab(false)}>
            {close=><>
              <div className="doc-filter-tabs">
                <button type="button" aria-pressed={!savedTab} onClick={()=>setSavedTab(false)}>Bộ lọc</button>
                <button type="button" aria-pressed={savedTab} onClick={()=>setSavedTab(true)}>Đã lưu{saved.length?' ('+saved.length+')':''}</button>
              </div>
              <div hidden={savedTab}>
                <FilterEditor embedded app={doc.app} fields={listColumns} value={query.filters}
                  onApply={filters=>{update({filters});close();}}/>
              </div>
              <div hidden={!savedTab}>
          <div className="wb-filter-body">
            <div className="panel-actions">
              <input
                className="control"
                aria-label="Tên chế độ xem"
                placeholder="Tên chế độ xem"
                maxLength={80}
                value={viewName}
                onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)saveView();}}
                onChange={(e) => setViewName(e.target.value)}
              />
              <Button
                size="small"
                disabled={!viewName.trim()}
                onClick={saveView}
              >
                Lưu chế độ xem
              </Button>
            </div>
            {saved.map((view) => (
              <div className="wb-saved-view" key={view.name}>
                <Button
                  size="small"
                  onClick={() => {
                    close();
                    onQueryChange(normalizeListQuery(view.query));
                    setSelectedColumns(
                      view.columns.filter((n) =>
                        listColumns.some((f) => f.name === n),
                      ),
                    );
                  }}
                >
                  {view.name}
                </Button>
                <Button
                  size="mini"
                  status="danger"
                  aria-label={"Xóa chế độ xem " + view.name}
                  onClick={() =>
                    storeViews(saved.filter((v) => v.name !== view.name))
                  }
                >
                  Xóa
                </Button>
              </div>
            ))}
          </div>
              </div>
            </>}
          </ListPopover>
          {filtered&&<button type="button" title="Xóa bộ lọc" aria-label="Xóa bộ lọc" className="doc-clear" onClick={()=>{
            setSearch('');update({q:'',filters:[],status:'all'});
          }}><IconClose/></button>}
          {!visual&&<ListPopover label="Cột" trigger={<><IconList/>Cột</>}>
            {()=>(
            <div className="wb-column-picker-content">
              <strong>Hiển thị cột</strong>
              {[...columns, ...listColumns.filter(col=>!names.includes(col.name))].map((col, i) => (
                <div className="doc-col-order" key={col.name}>
                  <label>
                    <input type="checkbox" checked={i < names.length} disabled={i===0 && names.length===1}
                      onChange={e=>setSelectedColumns(e.target.checked ? [...names,col.name] : names.filter(n=>n!==col.name))}/>
                    {col.label}
                  </label>
                  {i < names.length && <>
                    <button type="button" aria-label={'Đưa '+col.label+' lên'} disabled={!i}
                      onClick={()=>move(col.name,names[i-1])}><IconUp/></button>
                    <button type="button" aria-label={'Đưa '+col.label+' xuống'} disabled={i===names.length-1}
                      onClick={()=>move(col.name,names[i+1])}><IconDown/></button>
                  </>}
                </div>
              ))}
              <label><input type="checkbox" checked={density} onChange={e=>{
                setDensity(e.target.checked);
                try{localStorage.setItem(preferenceKey+':compact',JSON.stringify(e.target.checked));}catch{/* private session */}
              }}/><IconLineHeight/>Dòng thu gọn</label>
              <Button
                size="mini"
                onClick={() => {
                  setSelectedColumns(defaultColumns);
                  setDensity(false);
                  try{localStorage.removeItem(preferenceKey+':compact');}catch{/* private session */}
                }}
              >
                Mặc định
              </Button>
            </div>
            )}
          </ListPopover>}
          {openPanels}
          <Button size="small" icon={<IconRefresh/>} title="Làm mới" aria-label="Làm mới" onClick={onRefresh} loading={listLoading}/>
          <ListPopover label="Thao tác khác" trigger={<IconMore/>}>
            {close=><div className="doc-more-actions">
              {!visual&&<button type="button" onClick={()=>{close();void exportPage();}} disabled={listLoading||exporting||!rows.length}><IconDownload/>Xuất CSV trang này</button>}
              <button type="button" onClick={()=>{close();void exportAll();}} disabled={exporting||!columns.length}><IconDownload/>Xuất tất cả</button>
              {listMenu?.(close)}
              {configure&&<button type="button" onClick={()=>{close();configure();}}><IconSettings/>Cấu hình chế độ xem</button>}
            </div>}
          </ListPopover>
          {onCreateNew&&<Button size="small" type="primary" title="Tạo mới (Alt + N)" onClick={onCreateNew}>
            + Tạo mới
          </Button>}
        </div>
        {!!query.filters.length && <div className="doc-filter-chips" role="group" aria-label="Điều kiện đang lọc">
          {query.filters.map((f,i)=>{
            const col=listColumns.find(c=>c.name===metadataFieldName(f.field) && !c.mask_preview);
            const values=Array.isArray(f.value)?f.value:[f.value];
            const text=col ? [col.label,filterLabels[f.op].toLowerCase(),
              values.filter(v=>v!=null).map(v=>cellLabel(doc.app,col,v)).join(', ')].join(' ').trim() : 'Điều kiện '+(i+1);
            return <button type="button" key={i} title={text} aria-label={'Bỏ lọc '+text}
              onClick={()=>update({filters:query.filters.filter((_,index)=>i!==index)})}>
              <span>{text}</span><IconClose/>
            </button>;
          })}
        </div>}
      </div>}>
      {(listError || error) && (
        <Alert
          type="error"
          className="panel-alert"
          content={listError || error}
        />
      )}
      {notice && (
        <Alert
          type="success"
          content={notice}
          closable
          onClose={() => setNotice("")}
        />
      )}
      {grid.actions}
      <div ref={menu} popover="auto" role={peek?'dialog':'menu'} aria-label={peek?'Xem nhanh':'Thao tác trên phiếu'}
        className={'doc-pop doc-row-menu'+(peek?' doc-quick':'')} onKeyDown={menuKey}
        onBlur={e=>{if(e.relatedTarget instanceof Node&&!e.currentTarget.contains(e.relatedTarget))e.currentTarget.hidePopover();}}>
        {target&&(peek?<div>
          <header><strong>{target.doc_no||doc.label}</strong><button type="button" aria-label="Đóng xem nhanh" onClick={closeMenu}><IconClose/></button></header>
          <dl>{columns.map(c=><div key={c.name}><dt>{c.label}</dt><dd>{cellLabel(doc.app,c,target.data[c.name])}</dd></div>)}
            <div><dt>{statusHeading}</dt><dd>{stateNames[target.status]}</dd></div></dl>
          <button type="button" onClick={()=>{closeMenu();onOpenRecord(target);}}><IconEdit/>Mở phiếu</button>
        </div>:<>
          <button type="button" role="menuitem" onClick={()=>{closeMenu();onOpenRecord(target);}}><IconEdit/>Mở phiếu<kbd>Enter</kbd></button>
          <button type="button" role="menuitem" onClick={()=>{
            inspect(true);
            const el=menu.current!;
            el.style.left=Math.max(8,Math.min(parseFloat(el.style.left),innerWidth-354))+'px';
            el.style.top=Math.max(8,Math.min(parseFloat(el.style.top),innerHeight-400))+'px';
            requestAnimationFrame(()=>el.querySelector('button')?.focus());
          }}><IconEye/>Xem nhanh</button>
          {quickFilter&&<button type="button" role="menuitem" onClick={()=>{
            closeMenu();update({filters:[...query.filters,quickFilter]});
          }}><IconFilter/>Lọc theo giá trị này</button>}
          {target.doc_no&&<button type="button" role="menuitem" onClick={async()=>{
            closeMenu();setNotice('');setError('');
            try{await navigator.clipboard.writeText(target.doc_no!);setNotice('Đã sao chép mã phiếu.');}
            catch{setError('Trình duyệt chưa cho phép sao chép. Chọn mã phiếu và nhấn Ctrl + C.');}
          }}><IconCopy/>Sao chép mã phiếu</button>}
        </>)}
      </div>
      {listLoading && !listResult ? (
        <div className="panel-center">
          <Spin tip="Đang tải dữ liệu..." />
        </div>
      ) : (
        <div className="schema-table-wrap" aria-busy={listLoading}>
          {total>0&&<div className="doc-mobile-sort" inert={grid.locked}>{grid.checkAll}
            <label>Sắp xếp
              <select value={query.sort_by} onChange={event=>sort(event.target.value)}>
                <option value="updated_at">Cập nhật</option>
                {showDocNoColumn&&<option value="doc_no">Số chứng từ</option>}
                {columns.filter(c=>!widget(c).unsortable).map(c=>
                  <option key={c.name} value={queryFieldName(c.name)}>{c.label}</option>)}
              </select>
            </label>
            <button type="button" onClick={()=>sort(query.sort_by)}>
              {query.sort_dir==="asc"?<><IconUp/>Tăng dần</>:<><IconDown/>Giảm dần</>}
            </button>
          </div>}
          <table className="schema-table wb-data-grid" data-preview={!!previewId || undefined} data-compact={density}>
            <caption className="visually-hidden">
              {doc.label}
              {studioMode ? " · " + tenantId : ""}
            </caption>
            <thead inert={grid.locked}>
              <tr>
                <th scope="col" className="doc-grid-check">{grid.checkAll}</th>
                {showDocNoColumn && (
                  <th scope="col">
                    <button
                      className="wb-sort-header"
                      onClick={() => sort("doc_no")}
                    >
                      Số chứng từ
                    </button>
                  </th>
                )}
                {columns.map((col) => (
                  <th
                    scope="col"
                    key={col.name}
                    draggable={columns.length>1}
                    title="Kéo để đổi vị trí cột"
                    data-drop={dropTarget===col.name || undefined}
                    onDragStart={e=>{
                      dragged.current=col.name;
                      e.dataTransfer.effectAllowed='move';
                      e.dataTransfer.setData('text/plain',col.label);
                    }}
                    onDragOver={e=>{
                      if(!dragged.current)return;
                      e.preventDefault();
                      setDropTarget(col.name);
                    }}
                    onDrop={e=>{
                      if(!dragged.current)return;
                      e.preventDefault();
                      move(dragged.current,col.name);
                      dragged.current=''; setDropTarget('');
                    }}
                    onDragEnd={()=>{dragged.current='';setDropTarget('');}}
                    aria-sort={
                      query.sort_by === queryFieldName(col.name)
                        ? query.sort_dir === "desc"
                          ? "descending"
                          : "ascending"
                        : "none"
                    }
                  >
                    <button
                      className="wb-sort-header"
                      disabled={widget(col).unsortable}
                      onClick={() => sort(queryFieldName(col.name))}
                    >
                      {col.label}
                      {query.sort_by === queryFieldName(col.name) ? (
                        query.sort_dir === "desc" ? (
                          <IconDown />
                        ) : (
                          <IconUp />
                        )
                      ) : (
                        " ↕"
                      )}
                    </button>
                  </th>
                ))}
                <th scope="col">{statusHeading}</th>
                {showWorkflowColumn && <th scope="col">Quy trình</th>}
                {studioMode && <th scope="col">Phiên bản</th>}
                <th scope="col">
                  <button
                    className="wb-sort-header"
                    onClick={() => sort("updated_at")}
                  >
                    Cập nhật ↕
                  </button>
                </th>
                <th scope="col" aria-label="Thao tác"><span>Thao tác</span></th>
              </tr>
            </thead>
            <tbody ref={rowButtons}>
              {!rows.length ? (
                <tr>
                  <td colSpan={columns.length + 4 + Number(showDocNoColumn) + Number(showWorkflowColumn) + Number(!!studioMode)} className="table-empty-cell">
                    <div className="doc-empty"><span>
                    {listError?'Không tải được danh sách.':filtered?'Không có bản ghi phù hợp.':'Chưa có bản ghi.'}</span>
                    {!filtered&&!listError&&onCreateNew&&<button className="doc-clear" onClick={onCreateNew}>Tạo bản ghi đầu tiên</button>}
                    </div>
                  </td>
                </tr>
              ) : (
                rows.map((row,index) => (
                  <tr key={row.id} aria-current={previewId===row.id || undefined} tabIndex={listLoading?-1:0} data-selected={grid.isSelected(row)||undefined}
                    onKeyDown={e=>{if(!listLoading&&!grid.locked)onRowKey(e,row,index);}}
                    onClick={e=>{
                      cancelClick();
                      const el = e.target as Element;
                      if(listLoading||grid.locked||el.closest('button,input,.doc-grid-check')||window.getSelection()?.toString())return;
                      if(el.closest('[data-editable]')) {
                        if(e.detail===1)clickTimer.current=window.setTimeout(()=>onOpenRecord(row),280);
                      } else onOpenRecord(row);
                    }}
                    onContextMenu={e=>{
                      if(e.shiftKey||listLoading||grid.locked)return;
                      e.preventDefault();showMenu(row,e.currentTarget.querySelector<HTMLButtonElement>('.doc-row-more')!,e.target,e.clientX,e.clientY);
                    }}>
                    {grid.checkRow(row,index)}
                    {showDocNoColumn && (
                      <td data-label="Số chứng từ" className="doc-number">
                        <code>{row.doc_no ?? "—"}</code>
                      </td>
                    )}
                    {columns.map(col=>grid.cell(row,col,titleKey))}
                    <td data-label={statusHeading}>
                      <Tag color={statusTagColor(row.status)} size="small">
                        {statusLabels[row.status]}
                      </Tag>
                    </td>
                    {showWorkflowColumn && (
                      <td data-label="Quy trình">{workflowStateLabel(row.workflow_state)}</td>
                    )}
                    {studioMode && <td data-label="Phiên bản">v{row.version}</td>}
                    <td data-label="Cập nhật"><time dateTime={row.updated_at}>{new Date(row.updated_at).toLocaleString("vi-VN",{day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit"})}</time></td>
                    <td className="doc-actions" inert={grid.locked}>
                      <Button
                        size="mini"
                        disabled={listLoading}
                        onClick={() => onOpenRecord(row)}
                      >
                        Mở
                      </Button>
                      <button type="button" className="doc-row-more" aria-label={'Thao tác dòng '+(index+1)}
                        aria-haspopup="menu" disabled={listLoading} onClick={e=>showMenu(row,e.currentTarget)}><IconMore/></button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
      {total>0&&<div inert={grid.locked} className="wb-pagination" aria-label="Phân trang">
        <span aria-live="polite">
          {total ? query.offset + 1 : 0}–
          {Math.min(query.offset + rows.length, total)} / {total} bản ghi
        </span>
        <label>
          Số dòng{" "}
          <select
            className="control control-inline"
            aria-label="Số dòng mỗi trang"
            value={query.limit}
            onChange={(e) => update({ limit: Number(e.target.value) })}
          >
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <Button
          size="small"
          disabled={listLoading || query.offset === 0}
          onClick={() => onQueryChange({ ...query, offset: 0 })}
        >
          Đầu
        </Button>
        <Button
          size="small"
          disabled={listLoading || query.offset === 0}
          onClick={() =>
            onQueryChange({
              ...query,
              offset: Math.max(0, query.offset - query.limit),
            })
          }
        >
          Trước
        </Button>
        <span>
          Trang {page}/{pages}
        </span>
        <Button
          size="small"
          disabled={listLoading || query.offset + query.limit >= total}
          onClick={() =>
            onQueryChange({ ...query, offset: query.offset + query.limit })
          }
        >
          Sau
        </Button>
        <Button
          size="small"
          disabled={listLoading || query.offset + query.limit >= total}
          onClick={() =>
            onQueryChange({ ...query, offset: (pages - 1) * query.limit })
          }
        >
          Cuối
        </Button>
      </div>}
      </DocumentViews>
    </>
  );
}
