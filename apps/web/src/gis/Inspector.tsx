import {useMemo, useState, type ReactNode} from 'react';
import {IconCopy, IconEdit, IconLocation, IconScan, IconSearch, IconStorage} from '@arco-design/web-react/icon';
import {normalizeSearchText} from '@openviet-framework/workbench';
import {areaText, distanceText, measurePath, readShape, type LocalFeature, type XY} from '@openviet-framework/workbench/gis/map';
import type {LocalLayer} from './HostedGis';
import './inspector.css';

type Props = {
  projectStatus?:string; selection?:ReactNode;
  layer?:LocalLayer; feature?:LocalFeature; tab:'layer'|'feature';
  locate:()=>void; edit:()=>void; table:()=>void; editable:boolean; disabled:boolean;
};
const kinds:Record<string,string> = {
  Point:'Điểm', MultiPoint:'Tập điểm', LineString:'Đường', MultiLineString:'Tập đường', Polygon:'Vùng', MultiPolygon:'Tập vùng',
};
const format = new Intl.NumberFormat('vi-VN',{maximumFractionDigits:6});
const empty = (value:unknown) => value == null || (typeof value==='string' && !value.trim());
const coordinate = ([x,y]:XY) => x.toFixed(7)+', '+y.toFixed(7);
function text(value:unknown) {
  if (empty(value)) return '—';
  if (typeof value!=='object') return String(value);
  try { return JSON.stringify(value); } catch { return 'Dữ liệu lồng quá sâu'; }
}
function size(bytes:number) {
  return bytes>=1048576 ? format.format(Math.round(bytes/10485.76)/100)+' MiB' :
    bytes>=1024 ? format.format(Math.round(bytes/10.24)/100)+' KiB' : bytes+' B';
}

type Field = {
  name:string; kinds:Set<string>; filled:number; numeric:number; min:number; max:number; mean:number;
};

function analyze(features:LocalFeature[]) {
  let west=Infinity,east=-Infinity,south=Infinity,north=-Infinity;
  const types=new Map<string,number>(), fields=new Map<string,Field>();
  function add([x,y]:XY) {
    west=Math.min(west,x); east=Math.max(east,x);
    south=Math.min(south,y); north=Math.max(north,y);
  }
  for (const f of features) {
    const kind=f.geometry ? kinds[f.geometry.type] ?? f.geometry.type : 'Không có hình học';
    types.set(kind,(types.get(kind)??0)+1);
    const shape=readShape(f.geometry);
    shape?.points.forEach(add);
    shape?.lines.forEach(path=>path.forEach(add));
    shape?.polygons.forEach(polygon=>polygon.forEach(ring=>ring.forEach(add)));
    for (const [name,value] of Object.entries(f.properties)) {
      let field=fields.get(name);
      if (!field) {
        field={name,kinds:new Set(),filled:0,numeric:0,min:Infinity,max:-Infinity,mean:0};
        fields.set(name,field);
      }
      if (empty(value)) continue;
      field.filled++;
      if (typeof value==='number' && Number.isFinite(value)) {
        field.kinds.add('Số');
        field.numeric++;
        field.min=Math.min(value,field.min);
        field.max=Math.max(value,field.max);
        const difference=value-field.mean;
        field.mean=Number.isFinite(difference) ? field.mean+difference/field.numeric :
          field.mean*(1-1/field.numeric)+value/field.numeric;
      } else {
        field.kinds.add(typeof value==='string' ? 'Văn bản' : typeof value==='boolean' ? 'Logic' : 'JSON');
      }
    }
  }
  return {types,fields:Array.from(fields.values()),bounds:Number.isFinite(west)
    ? [coordinate([west,south]),coordinate([east,north])] : null};
}

function metrics(geometry:LocalFeature['geometry']) {
  const shape=readShape(geometry);
  if (!shape) return null;
  const points=shape.points.slice();
  let length=0,area=0,holes=0;
  for (const line of shape.lines) {
    line.forEach(p=>points.push(p));
    length+=measurePath(line,false).metres;
  }
  for (const polygon of shape.polygons) {
    holes+=polygon.length-1;
    for (const [i,ring] of polygon.entries()) {
      // Omit the repeated closing coordinate and include inner boundaries in perimeter.
      const open=ring.slice(0,-1);
      open.forEach(p=>points.push(p));
      const m=measurePath(open,true);
      area+=i===0 ? m.squareMetres : -m.squareMetres;
      length+=m.metres;
    }
  }
  return {points,holes,length,area,polygon:!!shape.polygons.length,line:!!shape.lines.length};
}

function Row({name,children}:{name:string; children:ReactNode}) {
  return <div><dt>{name}</dt><dd>{children}</dd></div>;
}

function Filter({name,query,set}:{name:string;query:string;set:(query:string)=>void}) {
  return <label className="gsi-filter">
    <IconSearch />
    <input type="search" aria-label={name} placeholder={name+'…'} value={query} onChange={e=>set(e.target.value)} />
  </label>;
}

function LayerDetails({layer,projectStatus}:{layer:LocalLayer;projectStatus?:string}) {
  const [query,setQuery]=useState('');
  const [limit,setLimit]=useState(50);
  const {types,fields,bounds}=useMemo(()=>analyze(layer.features),[layer.features]);
  const needle=normalizeSearchText(query.trim());
  const matches=needle ? fields.filter(f=>normalizeSearchText(f.name).includes(needle)) : fields;
  return <>
    <dl>
      <Row name="Hiển thị">{layer.visible?'Đang hiện':'Đang ẩn'}</Row>
      {layer.group && <Row name="Nhóm">{layer.group}</Row>}
      <Row name="Tệp nguồn">{layer.file.name}</Row>
      <Row name="Dung lượng gốc">{size(layer.file.size)}</Row>
      <Row name="Dự án">{projectStatus}</Row>
      <Row name="Đối tượng">{format.format(layer.features.length)}</Row>
      <Row name="Hình học">{[...types].map(([type,n])=><div key={type}>{type} · {format.format(n)}</div>)}</Row>
    </dl>
    {bounds && <>
      <h4>Phạm vi WGS 84 <small>Kinh độ, vĩ độ</small></h4>
      <dl className="gsi-coordinates">
        <Row name="Tây nam">{bounds[0]}</Row>
        <Row name="Đông bắc">{bounds[1]}</Row>
      </dl>
    </>}
    <h4>Trường dữ liệu <small>{matches.length} / {fields.length}</small></h4>
    {!!fields.length && <Filter name="Tìm trường dữ liệu" query={query} set={q=>{setQuery(q);setLimit(50);}} />}
    {matches.slice(0,limit).map(f=><div key={f.name} className="gsi-field">
      <div><b>{f.name || '(Không tên)'}</b><span>{[...f.kinds].join(' · ') || 'Chưa rõ'}</span></div>
      <small>{f.filled} có dữ liệu · {layer.features.length-f.filled} trống</small>
      {!!f.numeric && <div className="gsi-summary">
        <span>Nhỏ nhất <b>{format.format(f.min)}</b></span>
        <span>Lớn nhất <b>{format.format(f.max)}</b></span>
        <span>Trung bình <b>{format.format(f.mean)}</b></span>
      </div>}
      {!!f.numeric && f.numeric!==f.filled && <small>Thống kê trên {f.numeric} giá trị số.</small>}
    </div>)}
    {matches.length>limit && <button type="button" onClick={()=>setLimit(limit+50)}>Xem thêm trường</button>}
    {!matches.length && <p>{fields.length?'Không tìm thấy trường.':'Lớp chưa có thuộc tính.'}</p>}
  </>;
}

function FeatureDetails({feature}:{feature:LocalFeature}) {
  const [query,setQuery]=useState('');
  const [limit,setLimit]=useState(50);
  const [status,setStatus]=useState('');
  const shape=useMemo(()=>metrics(feature.geometry),[feature.geometry]);
  const values=useMemo(()=>Object.entries(feature.properties).map(([name,value])=>({name,value:text(value)})),[feature.properties]);
  const needle=normalizeSearchText(query.trim());
  const matches=needle ? values.filter(f=>normalizeSearchText(f.name+' '+f.value).includes(needle)) : values;

  async function copy(value:unknown) {
    try {
      await navigator.clipboard.writeText(typeof value==='string' ? value : JSON.stringify(value,null,2));
      setStatus('Đã sao chép.');
    } catch {
      setStatus('Không sao chép được. Hãy chọn văn bản và nhấn Ctrl+C.');
    }
  }
  return <>
    <dl>
      <Row name={feature.sourceId===undefined?'Số thứ tự':'ID nguồn'}>{feature.sourceId ?? feature.id}</Row>
      <Row name="Hình học">{feature.geometry ? kinds[feature.geometry.type] ?? feature.geometry.type : 'Không có'}</Row>
      {shape && <>
        <Row name="Số đỉnh">{format.format(shape.points.length)}</Row>
        {shape.line && <Row name="Chiều dài">{distanceText(shape.length)}</Row>}
        {shape.polygon && <>
          <Row name="Chu vi">{distanceText(shape.length)}</Row>
          <Row name="Diện tích">{shape.area>=0 ? areaText(shape.area) : 'Kiểm tra lại các vòng trong'}</Row>
          {!!shape.holes && <Row name="Vòng trong">{shape.holes}</Row>}
        </>}
        <Row name={shape.points.length===1?'Tọa độ WGS 84':'Đỉnh đầu WGS 84'}>
          <span>{coordinate(shape.points[0])}</span>
          <button type="button" title="Sao chép tọa độ" aria-label="Sao chép tọa độ"
            onClick={()=>copy(shape.points[0].slice(0,2).join(', '))}><IconCopy/></button>
        </Row>
      </>}
    </dl>
    {shape && shape.points.length>1 && <small>Đo trên mặt cầu, bỏ qua độ cao.</small>}
    <h4>Thuộc tính <small>{matches.length} / {values.length}</small></h4>
    {!!values.length && <>
      <Filter name="Lọc thuộc tính đối tượng" query={query} set={q=>{setQuery(q);setLimit(50);}} />
      <dl className="gsi-values">
        {matches.slice(0,limit).map(({name,value})=><Row key={name} name={name || '(Không tên)'}>
          <span>{value}</span>
          <button type="button" title={'Sao chép '+name} aria-label={'Sao chép '+name}
            onClick={()=>copy(feature.properties[name])}><IconCopy/></button>
        </Row>)}
      </dl>
      {matches.length>limit && <button type="button" onClick={()=>setLimit(limit+50)}>Xem thêm thuộc tính</button>}
      <button type="button" onClick={()=>copy(feature.properties)}><IconCopy/>Sao chép thuộc tính</button>
    </>}
    {!matches.length && <p>{values.length?'Không có thuộc tính phù hợp.':'Đối tượng chưa có thuộc tính.'}</p>}
    <div role="status" aria-live="polite">{status}</div>
  </>;
}

export default function Inspector({layer,selection,projectStatus,feature,tab,locate,edit,table,editable,disabled}:Props) {
  const detail=tab==='feature';
  if (!layer || (detail && !feature)) return <div className="gsi">
    <p>{detail?'Chọn một đối tượng trên bản đồ hoặc trong bảng thuộc tính.':'Chọn lớp để xem thông tin.'}</p>
  </div>;
  const p=feature?.properties;
  const title=detail ? text(p?.name ?? p?.ten ?? p?.title ?? feature?.sourceId ?? ('Đối tượng '+feature?.id)) : layer.name;
  return <section key={layer.id+(detail?':'+feature?.id:'')} className="gsi"
    aria-label={detail?'Thông tin đối tượng':'Thông tin lớp'} data-testid={detail?'gis-local-properties':'gis-layer-info'}>
    {selection}
    <div className="gsi-head">
      <b title={title}>{title}</b>
      {detail && <small>{layer.name}</small>}
      <div className="gsi-actions">
        <button type="button" disabled={disabled || !layer.visible || (detail?!feature?.geometry:!layer.parts)}
          aria-label={detail?'Đến đối tượng đã chọn':'Vừa lớp'} onClick={locate}>
          {detail?<IconLocation/>:<IconScan/>}{detail?'Đến đối tượng':'Vừa lớp'}
        </button>
        {detail && <button type="button" aria-label="Chỉnh sửa đỉnh" onClick={edit}
          disabled={disabled || !editable} title={editable?'Chỉnh sửa đỉnh':'Chọn hình đơn 2D không có lỗ trên bản đồ phẳng'}>
          <IconEdit/>Sửa đỉnh
        </button>}
        <button type="button" aria-label="Mở bảng thuộc tính" onClick={table} disabled={disabled}><IconStorage/>Bảng</button>
      </div>
    </div>
    {detail && feature ? <FeatureDetails feature={feature}/> : <LayerDetails layer={layer} projectStatus={projectStatus}/>}
  </section>;
}
