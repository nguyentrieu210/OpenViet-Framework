import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {IconArrowDown, IconArrowUp, IconCheck, IconClose, IconPlus, IconDownload, IconFilter, IconLeft, IconLocation, IconRight, IconSearch} from '@arco-design/web-react/icon';
import {csvCell, downloadBlob, normalizeSearchText} from '@openviet-framework/workbench';
import {targetKey,type SelectionChange,type GisSelection,type LocalFeature} from '@openviet-framework/workbench/gis/map';
import type {LocalLayer} from './HostedGis';
import {createPortal} from 'react-dom';
import {FieldSheet} from './FieldSheet';
import type {Patch} from './fieldMath';
import './attributeTable.css';

interface TableProps {
  layers: LocalLayer[];
  layer?: LocalLayer;
  selected: GisSelection | null;
  choose: (target: GisSelection | null, locate?: boolean, retain?:boolean) => void;
  marked:ReadonlySet<string>;
  bulk:(field:string,patch:Patch)=>boolean;
  pick:(hits:GisSelection[],how:SelectionChange)=>void;
  update: (featureId: string, key: string, value: Scalar) => boolean;
  activate?: (id: string) => void;
  close: () => void;
  disabled: boolean;
}

type Row = {layer: LocalLayer; feature: LocalFeature};
type Column = {id: string; title: string; value: (row: Row) => unknown};
type Order = {id: string; direction: 'ascending' | 'descending'};
const targetOf=({layer,feature}:Row)=>({layerId:layer.id,featureId:feature.id});
const PAGE = 100;
const collator = new Intl.Collator('vi', {numeric: true, sensitivity: 'base'});

function text(value: unknown) {
  if (value == null) return '';
  if (typeof value !== 'object') return String(value);
  try { return JSON.stringify(value); } catch { return 'Dữ liệu lồng nhau quá sâu'; }
}

function columnsOf(rows: Row[], combined: boolean) {
  const fields = new Set<string>();
  for (const row of rows) for (const key of Object.keys(row.feature.properties)) fields.add(key);
  const columns: Column[] = [{id:'fid', title:'FID', value:row=>row.feature.sourceId ?? row.feature.id}];
  if (combined) columns.push({id:'layer',title:'Lớp',value:row=>row.layer.name});
  columns.push({id:'shape',title:'Hình học',value:row=>row.feature.geometry?.type});
  for (const key of fields) {
    columns.push({id:'field:'+key, title:key || '(Không tên)', value:({feature})=>
      Object.hasOwn(feature.properties,key) ? feature.properties[key] : undefined});
  }
  return columns;
}

function safeCell(value: unknown) {
  // Preserve actual negative numbers. Treat strings and headers as untrusted spreadsheet input.
  if (typeof value === 'number') return csvCell(value,'decimal');
  const raw = text(value).replace(/\0/g,'');
  return csvCell(/^[\s\u0001-\u001f\u200b-\u200f\ufeff]*[=+@＝＋－＠-]/.test(raw) ? "'"+raw : raw);
}

function exportCsv(rows: Row[], columns: Column[], name: string) {
  const lines = [columns.map(column=>safeCell(column.title)).join(',')];
  for (const row of rows) lines.push(columns.map(column=>safeCell(column.value(row))).join(','));
  const file = name.replace(/\.(geojson|json)$/i,'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,120);
  downloadBlob(new Blob(['\ufeff',lines.join('\r\n')],{type:'text/csv;charset=utf-8'}),(file||'thuoc-tinh')+'.csv');
}

type Scalar = string | number | boolean | null;
type Kind = 'string' | 'number' | 'boolean' | 'null';
type Editing = {feature: LocalFeature; key?: string};

function validKey(key: string) {
  return key.length <= 64 && key === key.trim() && /^[\p{L}_][\p{L}\p{M}\p{N}_ -]*$/u.test(key)
    && !/^(id|fid|objectid|oid|globalid|__.*|prototype|constructor)$/i.test(key)
    && !Object.hasOwn(Object.prototype, key);
}

function editableValue(value: unknown) {
  if (value == null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
  return typeof value === 'string' && value.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(value);
}

function parseScalar(kind: Kind, raw: string): Scalar | undefined {
  if (kind === 'null') return null;
  if (kind === 'boolean') return raw === 'true';
  if (kind === 'string') return editableValue(raw) ? raw : undefined;
  const decimal = raw.trim().replace(',', '.');
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(decimal)) return;
  const n = Number(decimal);
  if (n === 0 && /[1-9]/.test(decimal.split(/[eE]/)[0])) return;
  return editableValue(n) ? n : undefined;
}

function AttributeEditor({edit, layer, update, finish}: {
  edit: Editing; layer: LocalLayer; update: TableProps['update']; finish: () => void;
}) {
  const adding = edit.key === undefined;
  const initial = adding ? undefined : edit.feature.properties[edit.key!];
  const [name,setName] = useState(edit.key ?? '');
  const [kind,setKind] = useState<Kind>(() => {
    const sample = initial ?? layer.features.find(f=>Object.hasOwn(f.properties,name) && f.properties[name]!=null)?.properties[name];
    if (typeof sample === 'number') return 'number';
    if (typeof sample === 'boolean') return 'boolean';
    return 'string';
  });
  const [value,setValue] = useState(text(initial));
  const [error,setError] = useState('');
  function save() {
    if (!validKey(name)) return setError('Tên trường không hợp lệ hoặc dành riêng.');
    if (adding && layer.features.some(f=>Object.hasOwn(f.properties,name))) {
      return setError('Đã có cột này. Nhấp đúp vào ô để sửa.');
    }
    const next = parseScalar(kind,value);
    if (next === undefined) return setError(kind==='number'?'Số không hợp lệ hoặc vượt giới hạn.':'Văn bản không hợp lệ.');
    if (next !== initial && !update(edit.feature.id,name,next)) return setError('Chưa lưu được. Hãy kiểm tra lại.');
    finish();
  }
  return <form className="ov-at-edit" aria-label={adding?'Thêm thuộc tính':'Sửa '+name}
    onSubmit={e=>{e.preventDefault();save();}}
    onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}
    onKeyDown={e=>{
      e.stopPropagation();
      if (e.nativeEvent.isComposing) return;
      if (e.key==='Escape') {e.preventDefault();finish();}
      if (e.key==='Enter' && !(e.target instanceof HTMLButtonElement)) {e.preventDefault();save();}
    }}>
    {adding && <input autoFocus aria-label="Tên trường" placeholder="Tên trường" maxLength={64} value={name}
      onChange={e=>{setName(e.target.value);setError('');}}/>}
    {initial == null && <select aria-label="Kiểu dữ liệu" value={kind} onChange={e=>{
      setKind(e.target.value as Kind);setValue('');setError('');
    }}>
      <option value="string">Văn bản</option><option value="number">Số</option>
      <option value="boolean">Đúng/sai</option><option value="null">NULL</option>
    </select>}
    {kind==='boolean' ? <select aria-label="Giá trị thuộc tính" autoFocus={!adding} value={value || 'false'}
      onChange={e=>{setValue(e.target.value);setError('');}}>
      <option value="true">Đúng</option><option value="false">Sai</option>
    </select> : kind!=='null' && <input aria-label="Giá trị thuộc tính" autoFocus={!adding} value={value}
      placeholder={kind==='number'?'Nhập số':'Giá trị'} maxLength={4096} inputMode={kind==='number'?'decimal':'text'}
      onFocus={e=>e.target.select()} onChange={e=>{setValue(e.target.value);setError('');}}/>}
    <button type="submit" title="Lưu thuộc tính (Enter)" aria-label="Lưu thuộc tính"><IconCheck/></button>
    <button type="button" title="Hủy sửa (Esc)" aria-label="Hủy sửa thuộc tính" onClick={finish}><IconClose/></button>
    {error && <span role="alert">{error}</span>}
  </form>;
}

export function AttributeTable(props: TableProps) {
  const {layers,layer,activate,close,disabled} = props;
  const [sheet,openSheet]=useState(false);
  const [combined,combine] = useState(false);
  const [term,search] = useState('');
  const [onlySelected,filter] = useState(false);
  const scope=combined?'':layer?.id;
  const rows=useMemo(()=>layers.flatMap(l=>
    (combined ? l.visible : l.id===scope) ? l.features.map(feature=>({layer:l,feature})) : []),[layers,scope,combined]);
  const columns=useMemo(()=>columnsOf(rows,combined),[rows,combined]);
  const [field,setField]=useState('');
  const [order,sort]=useState<Order>();
  const [page,setPage]=useState(0);
  const [columnPage,setColumnPage]=useState(0);
  const {selected,marked}=props;
  const query=normalizeSearchText(term);
  const searchColumn=columns.find(c=>c.id===field);
  const results=useMemo(()=>{
    const filtered=rows.filter(row=>{
      const {feature,layer}=row;
      if (onlySelected && !marked.has(targetKey(targetOf(row)))) return false;
      if (!query) return true;
      if (searchColumn) return normalizeSearchText(text(searchColumn.value(row))).includes(query);
      return [feature.sourceId??feature.id,feature.geometry?.type,combined?layer.name:null,...Object.values(feature.properties)]
        .some(value=>normalizeSearchText(text(value)).includes(query));
    });
    const column=columns.find(c=>c.id===order?.id);
    if (!column || !order) return filtered;
    const sign=order.direction==='ascending'?1:-1;
    return filtered.sort((a,b)=>{
      const x=column.value(a),y=column.value(b);
      if (x==null || y==null) return x==null ? (y==null ? 0 : 1) : -1;
      return sign*(typeof x==='number' && typeof y==='number'?x-y:collator.compare(text(x),text(y)));
    });
  },[rows,onlySelected,marked,query,searchColumn,combined,columns,order]);
  const viewport=useRef<HTMLDivElement>(null);
  const last=Math.max(0,Math.ceil(results.length/PAGE)-1);
  const currentPage=Math.min(page,last);
  const start=currentPage*PAGE;
  const pageRows=results.slice(start,start+PAGE);
  // Keep very wide, sparse layers from creating an unbounded DOM.
  const lastColumn=Math.ceil((columns.length-1)/50)-1;
  const columnStart=Math.min(columnPage,lastColumn)*50+1;
  const shown=[columns[0],...columns.slice(columnStart,columnStart+50)];
  const tooWide=columns.length*results.length>1_000_000;
  const selectedIndex=selected ? results.findIndex(row=>row.layer.id===selected.layerId && row.feature.id===selected.featureId) : -1;
  const [edit,setEdit]=useState<Editing>();
  const writable = !disabled && !combined && !!layer?.visible;
  useLayoutEffect(()=>{if(!writable)openSheet(false)},[writable]);
  const target = writable && selectedIndex>=start && selectedIndex<start+PAGE ? results[selectedIndex]?.feature : undefined;
  const editing = edit && target===edit.feature ? edit : undefined;
  useLayoutEffect(()=>{
    if (edit && !editing) setEdit(undefined);
  },[edit,editing]);
  const finish = ()=>setEdit(undefined);
  useLayoutEffect(()=>{
    setPage(0); setColumnPage(0); setField(''); sort(undefined);
    search(''); filter(false);openSheet(false);
  },[scope]);
  useLayoutEffect(()=>{
    if (viewport.current) viewport.current.scrollTop=0;
  },[currentPage,query,onlySelected,order,field,scope]);
  useEffect(()=>{
    if (selectedIndex>=0) setPage(Math.floor(selectedIndex/PAGE));
  },[selectedIndex,selected?.layerId,selected?.featureId]);
  useLayoutEffect(()=>{
    const area=viewport.current, row=area?.querySelector<HTMLElement>('tr[data-current=true]');
    if (!area||!row) return;
    const offset=row.getBoundingClientRect().top-area.getBoundingClientRect().top;
    if (offset<30 || offset+row.offsetHeight>area.clientHeight) area.scrollTop+=offset-30;
  },[currentPage,selectedIndex,selected?.layerId,selected?.featureId]);
  function select({layer,feature}:Row,locate=false){
    if (!editing && !disabled && layer.visible) props.choose({layerId:layer.id,featureId:feature.id},locate&&!!feature.geometry,true);
  }
  const candidates=results.filter(row=>row.layer.visible).map(targetOf);
  const selectedRows=results.filter(row=>marked.has(targetKey(targetOf(row))));
  const subset=marked.size?selectedRows:results;
  const allChecked=!!candidates.length&&candidates.every(r=>marked.has(targetKey(r)));
  function sortBy(id:string){
    setPage(0);
    sort(order?.id!==id ? {id,direction:'ascending'} : order.direction==='ascending' ? {id,direction:'descending'} : undefined);
  }
  return <section className="ov-at" aria-label="Dữ liệu thuộc tính">
    {sheet&&writable&&layer&&subset.length>0&&createPortal(<FieldSheet key={layer.id} valid={validKey} cell={safeCell}
      fields={columns.filter(c=>c.id.startsWith('field:')&&c.id.length>6).map(c=>c.id.slice(6))}
      layerName={layer.name} scope={marked.size?'Đã chọn trong kết quả':query?'Tất cả kết quả lọc':'Cả lớp'}
      rows={subset.map(row=>row.feature)} close={()=>openSheet(false)} apply={props.bulk}/>,viewport.current!.closest('.ov-local-gis')??document.body)}
    {editing && layer ? <div className="ov-at-context">
      <strong>FID {editing.feature.sourceId ?? editing.feature.id}</strong>
      {editing.key===undefined
        ? <AttributeEditor edit={editing} layer={layer} update={props.update} finish={finish}/>
        : <><strong>{editing.key}</strong><span>Enter để lưu · Esc để hủy</span>
          <button type="button" aria-label="Hủy chỉnh sửa" onClick={finish}><IconClose/></button></>}
    </div> : <div className="ov-at-tools">
      <select aria-label="Lớp của bảng thuộc tính" value={scope??''} disabled={disabled||!layers.length}
        onChange={e=>{const id=e.target.value;combine(!id);if(id&&layer?.id!==id)activate?.(id);}}>
        <option value="">Tất cả lớp đang hiển thị</option>
        {layers.map(l=><option key={l.id} value={l.id} disabled={!activate&&l.id!==scope}>{l.name}{!l.visible?' (ẩn)':''}</option>)}
      </select>
      <select aria-label="Trường cần lọc" value={searchColumn?.id??''} onChange={e=>{setField(e.target.value);setPage(0);}}>
        <option value="">Mọi trường</option>
        {columns.map(c=><option value={c.id} key={c.id}>{c.title}</option>)}
      </select>
      <label><IconSearch/><input type="search" value={term} aria-label="Tìm thuộc tính" placeholder="Tìm thuộc tính…"
        onChange={e=>{search(e.target.value);setPage(0);}}/></label>
      <button type="button" title="Chỉ hiện đối tượng đã chọn" aria-label="Chỉ hiện đối tượng đã chọn" aria-pressed={onlySelected}
        onClick={()=>{filter(!onlySelected);setPage(0);}}><IconFilter/></button>
      <button type="button" title="Phóng tới đối tượng" aria-label="Phóng tới đối tượng"
        disabled={disabled||selectedIndex<0||!results[selectedIndex]?.feature.geometry||!results[selectedIndex]?.layer.visible}
        onClick={()=>select(results[selectedIndex],true)}><IconLocation/></button>
      <button type="button" aria-label="Thêm trường" disabled={!target}
        title={target?'Thêm trường cho đối tượng đã chọn':'Chọn một dòng trong lớp hiện tại để thêm trường'}
        onClick={()=>target && setEdit({feature:target})}><IconPlus/>Thêm trường</button>
      <button type="button" aria-label="Xử lý thuộc tính" title="Tính trường, gán hàng loạt và thống kê"
        disabled={!writable||!subset.length} onClick={()=>openSheet(true)}>ƒx</button>
      <button type="button" title="Xuất các dòng đã lọc" aria-label="Xuất CSV" disabled={disabled||!results.length||tooWide}
        onClick={()=>exportCsv(results,columns,combined?'cac-lop':layer?.name??'')}><IconDownload/>CSV</button>
      <button type="button" title="Đóng bảng thuộc tính" aria-label="Đóng bảng thuộc tính" onClick={close}><IconClose/></button>
    </div>}
    <div className="ov-at-view" ref={viewport}>
      <table aria-label="Bảng thuộc tính">
        <thead><tr><th scope="col" className="ov-at-mark"><input type="checkbox" aria-label="Chọn tất cả kết quả lọc"
          disabled={disabled||!!editing||!candidates.length} checked={allChecked}
          ref={el=>{if(el)el.indeterminate=!allChecked&&candidates.some(r=>marked.has(targetKey(r)))}}
          onChange={()=>props.pick(candidates,allChecked?'remove':'add')}/></th>{shown.map(c=>{
          const dir=order?.id===c.id?order.direction:undefined;
          return <th key={c.id} scope="col" aria-sort={dir??'none'}>
            <button type="button" disabled={!!editing} onClick={()=>sortBy(c.id)} title={'Sắp xếp theo '+c.title}>
              <span>{c.title}</span>{dir==='ascending'?<IconArrowUp/>:dir==='descending'?<IconArrowDown/>:null}
            </button></th>;
        })}</tr></thead>
        <tbody>{pageRows.map((row,i)=>
          <tr key={JSON.stringify([row.layer.id,row.feature.id])} aria-selected={marked.has(targetKey(targetOf(row)))} data-current={start+i===selectedIndex}
            tabIndex={editing||disabled||!row.layer.visible?-1:0} aria-disabled={disabled||!row.layer.visible}
            onClick={e=>{
              if(disabled||editing||!row.layer.visible)return;
              if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)props.pick([targetOf(row)],e.altKey?'remove':e.shiftKey?'add':'toggle');
              else select(row);
            }} onDoubleClick={()=>select(row,true)}
            onKeyDown={e=>{
              if(e.key==='Enter'||e.key===' '){e.preventDefault();select(row,e.key==='Enter');}
            }}>
            <td className="ov-at-mark"><input type="checkbox" aria-label={'Chọn dòng '+(start+i+1)}
              disabled={disabled||!!editing||!row.layer.visible} checked={marked.has(targetKey(targetOf(row)))}
              onClick={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}
              onChange={()=>props.pick([targetOf(row)],'toggle')}/></td>
            {shown.map(c=>{const value=c.value(row),label=value==null?'—':text(value);
              const key=c.id.slice(6);
              const editable=writable && c.id.startsWith('field:') && validKey(key) && editableValue(value);
              const active=editing?.feature===row.feature && editing.key===key;
              function begin(){
                if (editing || !editable) return;
                select(row);
                setEdit({feature:row.feature,key});
              }
              return <td key={c.id} title={active?undefined:label} data-number={typeof value==='number'||undefined}
                data-editable={editable||undefined} data-editing={active||undefined}
                tabIndex={editable && !editing ? (selectedIndex===start+i ? 0 : -1) : undefined}
                onDoubleClick={editable?e=>{e.stopPropagation();begin();}:undefined}
                onKeyDown={editable?e=>{
                  if (e.key==='Enter' || e.key==='F2') {e.preventDefault();e.stopPropagation();begin();}
                }:undefined}>
                {active && layer ? <AttributeEditor edit={editing} layer={layer} update={props.update} finish={finish}/> : label}
              </td>;
            })}
          </tr>)}</tbody>
      </table>
      {!results.length&&<div className="ov-at-empty">{!layers.length?'Mở lớp để xem thuộc tính.':onlySelected&&!selected?'Chưa chọn đối tượng.':'Không có dòng phù hợp.'}</div>}
    </div>
    <div className="ov-at-footer" inert={!!editing}>
      <span aria-live="polite">{results.length?start+1:0}–{start+pageRows.length} / {results.length.toLocaleString('vi-VN')} dòng</span>
      {writable && !editing && !tooWide && shown.length>2 && <span>Nhấp đúp để sửa ô</span>}
      {tooWide&&<span>Thu hẹp kết quả để xuất CSV.</span>}
      {lastColumn>0&&<>
        <button type="button" aria-label="Nhóm cột trước" disabled={columnPage===0} onClick={()=>setColumnPage(columnPage-1)}><IconLeft/></button>
        Cột {columnStart}–{columnStart+shown.length-2}
        <button type="button" aria-label="Nhóm cột sau" disabled={columnPage>=lastColumn} onClick={()=>setColumnPage(columnPage+1)}><IconRight/></button>
      </>}
      <button type="button" aria-label="Trang thuộc tính trước" disabled={!currentPage} onClick={()=>setPage(currentPage-1)}><IconLeft/></button>
      <button type="button" aria-label="Trang thuộc tính sau" disabled={currentPage>=last} onClick={()=>setPage(currentPage+1)}><IconRight/></button>
    </div>
  </section>;
}
