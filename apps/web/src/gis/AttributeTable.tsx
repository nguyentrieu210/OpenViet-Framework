import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {IconArrowDown, IconArrowUp, IconClose, IconDownload, IconFilter, IconLeft, IconLocation, IconRight, IconSearch} from '@arco-design/web-react/icon';
import {csvCell, downloadBlob, normalizeSearchText} from '@openviet-framework/workbench';
import type {GisSelection, LocalFeature} from '@openviet-framework/workbench/gis/map';
import type {LocalLayer} from './HostedGis';
import './attributeTable.css';

interface TableProps {
  layers: LocalLayer[];
  layer?: LocalLayer;
  selected: GisSelection | null;
  choose: (target: GisSelection | null, locate?: boolean) => void;
  activate?: (id: string) => void;
  close: () => void;
  disabled: boolean;
}

type Row = {layer: LocalLayer; feature: LocalFeature};
type Column = {id: string; title: string; value: (row: Row) => unknown};
type Order = {id: string; direction: 'ascending' | 'descending'};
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

export function AttributeTable(props: TableProps) {
  const {layers,layer,activate,close,disabled} = props;
  const [combined,combine] = useState(false);
  const [height,resize] = useState(250);
  const [max,limit] = useState(500);
  const host = useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    const parent=host.current?.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver(([entry])=>{
      if (entry.contentRect.height) limit(Math.max(130,Math.floor(entry.contentRect.height*.68)));
    });
    observer.observe(parent);
    return ()=>observer.disconnect();
  },[]);
  const current = Math.min(max,height);
  const change = (value:number)=>resize(Math.min(max,Math.max(130,Math.round(value))));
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
  const selected=props.selected;
  const query=normalizeSearchText(term);
  const searchColumn=columns.find(c=>c.id===field);
  const results=useMemo(()=>{
    const filtered=rows.filter(row=>{
      const {feature,layer}=row;
      if (onlySelected && !(selected?.layerId===layer.id && selected.featureId===feature.id)) return false;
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
  },[rows,onlySelected,selected,query,searchColumn,combined,columns,order]);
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
  useLayoutEffect(()=>{
    setPage(0); setColumnPage(0); setField(''); sort(undefined);
    search(''); filter(false);
  },[scope]);
  useLayoutEffect(()=>{
    if (viewport.current) viewport.current.scrollTop=0;
  },[currentPage,query,onlySelected,order,field,scope]);
  useEffect(()=>{
    if (selectedIndex>=0) setPage(Math.floor(selectedIndex/PAGE));
  },[selectedIndex,selected?.layerId,selected?.featureId]);
  useLayoutEffect(()=>{
    const area=viewport.current, row=area?.querySelector<HTMLElement>('tr[aria-selected=true]');
    if (!area||!row) return;
    const offset=row.getBoundingClientRect().top-area.getBoundingClientRect().top;
    if (offset<30 || offset+row.offsetHeight>area.clientHeight) area.scrollTop+=offset-30;
  },[currentPage,selectedIndex,selected?.layerId,selected?.featureId]);
  function select({layer,feature}:Row,locate=false){
    if (!disabled && layer.visible) props.choose({layerId:layer.id,featureId:feature.id},locate&&!!feature.geometry);
  }
  function sortBy(id:string){
    setPage(0);
    sort(order?.id!==id ? {id,direction:'ascending'} : order.direction==='ascending' ? {id,direction:'descending'} : undefined);
  }
  return <section ref={host} className="ov-at" aria-label="Dữ liệu thuộc tính" style={{height:current}}>
    <div className="ov-at-grip" role="separator" tabIndex={0} aria-label="Chiều cao bảng thuộc tính"
      aria-orientation="horizontal" aria-valuemin={130} aria-valuemax={max} aria-valuenow={current}
      onPointerDown={e=>{if(e.button===0){e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);}}}
      onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)&&host.current)change(host.current.getBoundingClientRect().bottom-e.clientY);}}
      onDoubleClick={()=>change(250)}
      onKeyDown={e=>{
        if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
        e.preventDefault();
        change(e.key==='Home'?130:e.key==='End'?max:current+(e.key==='ArrowUp'?16:-16));
      }}/>
    <div className="ov-at-tools">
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
      <button type="button" title="Xuất các dòng đã lọc" aria-label="Xuất CSV" disabled={disabled||!results.length||tooWide}
        onClick={()=>exportCsv(results,columns,combined?'cac-lop':layer?.name??'')}><IconDownload/>CSV</button>
      <button type="button" title="Đóng bảng thuộc tính" aria-label="Đóng bảng thuộc tính" onClick={close}><IconClose/></button>
    </div>
    <div className="ov-at-view" ref={viewport}>
      <table aria-label="Bảng thuộc tính">
        <thead><tr>{shown.map(c=>{
          const dir=order?.id===c.id?order.direction:undefined;
          return <th key={c.id} scope="col" aria-sort={dir??'none'}>
            <button type="button" onClick={()=>sortBy(c.id)} title={'Sắp xếp theo '+c.title}>
              <span>{c.title}</span>{dir==='ascending'?<IconArrowUp/>:dir==='descending'?<IconArrowDown/>:null}
            </button></th>;
        })}</tr></thead>
        <tbody>{pageRows.map((row,i)=>
          <tr key={JSON.stringify([row.layer.id,row.feature.id])} aria-selected={start+i===selectedIndex}
            tabIndex={disabled||!row.layer.visible?-1:0} aria-disabled={disabled||!row.layer.visible}
            onClick={()=>select(row)} onDoubleClick={()=>select(row,true)}
            onKeyDown={e=>{
              if(e.key==='Enter'||e.key===' '){e.preventDefault();select(row,e.key==='Enter');}
            }}>
            {shown.map(c=>{const value=c.value(row),label=value==null?'—':text(value);
              return <td key={c.id} title={label} data-number={typeof value==='number'||undefined}>{label}</td>;
            })}
          </tr>)}</tbody>
      </table>
      {!results.length&&<div className="ov-at-empty">{!layers.length?'Mở lớp để xem thuộc tính.':onlySelected&&!selected?'Chưa chọn đối tượng.':'Không có dòng phù hợp.'}</div>}
    </div>
    <div className="ov-at-footer">
      <span aria-live="polite">{results.length?start+1:0}–{start+pageRows.length} / {results.length.toLocaleString('vi-VN')} dòng</span>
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
