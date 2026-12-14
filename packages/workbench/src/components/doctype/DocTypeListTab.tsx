import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Spin, Tag } from "@arco-design/web-react";
import {
  IconDown,IconMore,IconEye,IconLaunch,IconCopy,IconEdit,IconSearch,IconClose,IconLineHeight,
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
  queryFieldName,

  downloadBlob,
  normalizeListQuery,
  type ListQuery,
} from "../../dataQuery";
import { useWorkbench } from "../../WorkbenchContext";
import { DocumentViews } from "../DocumentViews";
import { FilterEditor } from "../FilterEditor";
import {cellLabel,widget,stateNames} from './presentation';
import { statusTagColor } from "./formHelpers";

interface Props {
  baseId: string;
  doc: RegisteredDocType;
  tenantId?: string;
  studioMode?: boolean;
  query: ListQuery;
  onQueryChange: (query: ListQuery) => void;
  preferenceKey: string;
  listLoading: boolean;
  listError: string;
  listResult: ListResult | null;
  listColumns: FieldMetadata[];
  showDocNoColumn: boolean;
  showWorkflowColumn: boolean;
  workflowStateLabel: (state?: string) => string;
  onRefresh: () => void;
  onCreateNew?: () => void;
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
}: Props) {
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
    () => listColumns.filter((f) => selectedColumns.includes(f.name)),
    [listColumns, selectedColumns],
  );
  const rows = listResult?.items ?? [];
  const [density,setDensity]=useState(()=>readStorage<boolean>(preferenceKey+':compact',false)===true);
  const [target,choose]=useState<DocumentRecord|null>(null);
  const [peek,inspect]=useState(false);
  const menu=useRef<HTMLDivElement>(null);
  const origin=useRef<HTMLButtonElement|null>(null);
  const {openDocument}=useWorkbench();
  const rowButtons=useRef<HTMLTableSectionElement>(null);
  function showMenu(row:DocumentRecord,button:HTMLButtonElement,x?:number,y?:number){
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
    const button=e.currentTarget.querySelector<HTMLButtonElement>('.doc-row-more')!;
    if((e.key==='F10'&&e.shiftKey)||e.key==='ContextMenu'){
      e.preventDefault();showMenu(row,button);return;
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
  async function exportPage() {
    setExporting(true);
    setError("");
    try {
      const response = await fetch(`/api/docs/${encodeURIComponent(doc.app)}/${encodeURIComponent(doc.name)}/export/page`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + authToken, 'Content-Type': 'application/json' },
        body: JSON.stringify(rows.map(row => row.id)),
      });
      const allowed = await response.json();
      if (!response.ok) throw new Error(allowed.message || `HTTP ${response.status}`);
      downloadPage(allowed as DocumentRecord[]);
    } catch (error) {
      setError(String(error));
    } finally {
      setExporting(false);
    }
  }
  function downloadPage(authorizedRows: DocumentRecord[]) {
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
      doc.name + "-page.csv",
    );
  }
  async function exportAll() {
    setExporting(true);
    setError("");
    try {
      const res = await fetch("/api/reports/export.csv", {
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
        { name, query: { ...query, offset: 0 }, columns: selectedColumns },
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
      <div className="wb-grid-toolbar" role="group" aria-label="Công cụ danh sách">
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
            if (e.key === "Enter" && !e.nativeEvent.isComposing && search !== query.q) {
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
          <details className="wb-column-picker" onBlur={e=>{if(e.relatedTarget instanceof Node&&!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false;}}
           onKeyDown={e=>{if(e.key==='Escape'){e.currentTarget.open=false;e.currentTarget.querySelector('summary')?.focus();}}}>
            <summary>
              <IconList aria-hidden="true" /> Cột
            </summary>
            <div className="wb-column-picker-content">
              <strong>Hiển thị cột</strong>
              {listColumns.map((col) => (
                <label key={col.name}>
                  <input
                    type="checkbox"
                    checked={selectedColumns.includes(col.name)}
                    onChange={(e) =>
                      setSelectedColumns((prev) =>
                        e.target.checked
                          ? [...prev, col.name]
                          : prev.filter((n) => n !== col.name),
                      )
                    }
                  />
                  {col.label}
                </label>
              ))}
              <label><input type="checkbox" checked={density} onChange={e=>{
                setDensity(e.target.checked);
                try{localStorage.setItem(preferenceKey+':compact',JSON.stringify(e.target.checked));}catch{/* private session */}
              }}/><IconLineHeight/>Dòng thu gọn</label>
              <Button
                size="mini"
                onClick={() => setSelectedColumns(defaultColumns)}
              >
                Mặc định
              </Button>
            </div>
          </details>
          <Button
            size="small"
            icon={<IconDownload />}
            onClick={() => void exportPage()}
            disabled={listLoading || exporting || !rows.length}
            title="Xuất trang đang xem"
          >
            CSV
          </Button>
          <Button
            size="small"
            onClick={() => void exportAll()}
            loading={exporting}
            disabled={!columns.length}
          >
            Xuất tất cả
          </Button>
          <Button
            size="small"
            icon={<IconRefresh />}
            onClick={onRefresh}
            loading={listLoading}
          >
            Làm mới
          </Button>
          {onCreateNew&&<Button size="small" type="primary" title="Tạo mới (Alt + N)" onClick={onCreateNew}>
            + Tạo mới
          </Button>}
        </div>
      </div>
      <DocumentViews doc={doc} fields={listColumns} query={query} onOpenRecord={onOpenRecord} controls={<>
      <div className="wb-query-controls">
        <FilterEditor
          app={doc.app}
          fields={listColumns}
          value={query.filters}
          onApply={(filters) => update({ filters })}
        />
        <details className="wb-filter-editor">
          <summary>Chế độ xem đã lưu</summary>
          <div className="wb-filter-body">
            <div className="panel-actions">
              <input
                className="control"
                aria-label="Tên chế độ xem"
                placeholder="Tên chế độ xem"
                maxLength={80}
                value={viewName}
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
            {!saved.length && (
              <p className="mono-muted">
                Lưu bộ lọc, sắp xếp và cột cho lần làm việc sau trên trình duyệt
                này.
              </p>
            )}
          </div>
        </details>
        {filtered&&<button type="button" className="doc-clear" onClick={()=>{
          setSearch('');update({q:'',filters:[],status:'all'});
        }}><IconClose/>Xóa bộ lọc</button>}
      </div></>}>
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
          {openDocument&&<button type="button" role="menuitem" onClick={()=>{closeMenu();openDocument(doc.app,doc.name,target.id);}}>
            <IconLaunch/>Mở riêng trong Workbench</button>}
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
          <div className="doc-mobile-sort">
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
          </div>
          <table className="schema-table wb-data-grid" data-compact={density}>
            <caption className="visually-hidden">
              {doc.label}
              {studioMode ? " · " + tenantId : ""}
            </caption>
            <thead>
              <tr>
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
                <th scope="col">Thao tác</th>
              </tr>
            </thead>
            <tbody ref={rowButtons}>
              {!rows.length ? (
                <tr>
                  <td colSpan={columns.length + 6} className="table-empty-cell">
                    {listError?'Không tải được danh sách.':filtered?'Không có bản ghi phù hợp.':'Chưa có bản ghi.'}
                    {!filtered&&!listError&&onCreateNew&&<button className="doc-clear" onClick={onCreateNew}>Tạo bản ghi đầu tiên</button>}
                  </td>
                </tr>
              ) : (
                rows.map((row,index) => (
                  <tr key={row.id} tabIndex={listLoading?-1:0}
                    onKeyDown={e=>{if(!listLoading)onRowKey(e,row,index);}}
                    onClick={e=>{
                      if(listLoading||(e.target as Element).closest('button')||window.getSelection()?.toString())return;
                      onOpenRecord(row);
                    }}
                    onContextMenu={e=>{
                      if(e.shiftKey||listLoading)return;
                      e.preventDefault();showMenu(row,e.currentTarget.querySelector<HTMLButtonElement>('.doc-row-more')!,e.clientX,e.clientY);
                    }}>
                    {showDocNoColumn && (
                      <td data-label="Số chứng từ" className="doc-number">
                        <code>{row.doc_no ?? "—"}</code>
                      </td>
                    )}
                    {columns.map((col) => (
                      <td
                        key={col.name}
                        data-label={col.label} data-type={col.field_type}
                        className={widget(col).numeric?'wb-numeric-cell':col.name===titleKey?'doc-subject':undefined}
                      >
                        <span>{cellLabel(doc.app,col,row.data[col.name])}</span>
                      </td>
                    ))}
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
                    <td className="doc-actions">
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
      <div className="wb-pagination" aria-label="Phân trang">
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
      </div>
      </DocumentViews>
    </>
  );
}
