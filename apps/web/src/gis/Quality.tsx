import {useMemo, useState} from 'react';
import {IconDownload, IconLocation, IconLeft, IconRight} from '@arco-design/web-react/icon';
import {csvCell, downloadBlob} from '@openviet-framework/workbench';
import {readShape, type LocalFeature, type XY} from '@openviet-framework/workbench/gis/map';
import type {LocalLayer} from './HostedGis';
import './quality.css';

type Props = {
  layer?:LocalLayer; choose:(s:{layerId:string;featureId:string},locate:boolean)=>void; disabled:boolean;
};

const titles = {
  missing:'Thiếu hình học', id:'Trùng ID nguồn', point:'Trùng tọa độ điểm',
  vertex:'Trùng đỉnh', crossing:'Vùng tự cắt',
};
type Kind = keyof typeof titles;
type Issue = {feature:LocalFeature; kind:Kind; message:string};
const pageSize=40;
const pairLimit=200_000;
const key=([x,y]:XY)=>x+','+y;
const turn=([ax,ay]:XY,[bx,by]:XY,[cx,cy]:XY)=>Math.sign((bx-ax)*(cy-ay)-(by-ay)*(cx-ax));

function intersects(a:XY,b:XY,c:XY,d:XY) {
  for (let k=0;k<2;k++) {
    if (Math.max(a[k],b[k])<Math.min(c[k],d[k]) || Math.max(c[k],d[k])<Math.min(a[k],b[k])) return false;
  }
  return turn(a,b,c)*turn(a,b,d)<=0 && turn(c,d,a)*turn(c,d,b)<=0;
}

// Work on the imported XY coordinates only. Bound the potentially quadratic
// ring check separately so exhausted budgets never hide other diagnostics.
function inspect(features:LocalFeature[]) {
  const sourceIds=new Map<string|number,LocalFeature>();
  const pointIds=new Map<string,LocalFeature>();
  const issues=new Map<LocalFeature,Map<Kind,Issue>>();
  const counts=new Map<Kind,number>();
  let budget=pairLimit, skipped=0, wrapped=0;
  function report(feature:LocalFeature,kind:Kind,message:string) {
    const problems=issues.get(feature) ?? new Map<Kind,Issue>();
    if (problems.has(kind)) return;
    problems.set(kind,{feature,kind,message});
    counts.set(kind,(counts.get(kind) ?? 0)+1);
    issues.set(feature,problems);
  }
  function duplicate(f:LocalFeature,first:LocalFeature,kind:'id'|'point') {
    if (f===first) {
      report(f,kind,'Nhiều điểm cùng vị trí trong một đối tượng.');
      return;
    }
    report(f,kind,'Trùng với đối tượng #'+first.id+'.');
    report(first,kind,'Trùng với đối tượng #'+f.id+'.');
  }
  function checkPath(f:LocalFeature,path:XY[],ring:boolean) {
    const seen=new Map<string,number>();
    const n=path.length-1;
    let antimeridian=false;
    for (let i=0;i<=n;i++) {
      if (i && Math.abs(path[i-1][0]-path[i][0])>180) antimeridian=true;
      const xy=key(path[i]);
      const first=seen.get(xy);
      if (first===undefined) seen.set(xy,i);
      else if (!(first===0 && i===n && n>=3)) {
        report(f,'vertex','Đỉnh '+(first+1)+' và '+(i+1)+' cùng vị trí.');
      }
    }
    if (!ring) return;
    if (antimeridian) { wrapped++; return; }
    // Adjacent edges, including the closing pair, share a vertex by design.
    if (n*(n-3)/2>budget) { skipped++; return; }
    for (let i=0;i<n;i++) {
      for (let j=i+2;j<n;j++) {
        if (i===0 && j===n-1) continue;
        budget--;
        if (!intersects(path[i],path[i+1],path[j],path[j+1])) continue;
        report(f,'crossing','Cạnh '+(i+1)+' và '+(j+1)+' cắt hoặc chạm nhau.');
        return;
      }
    }
  }
  for (const f of features) {
    if (f.sourceId!==undefined) {
      const first=sourceIds.get(f.sourceId);
      if (first) duplicate(f,first,'id');
      else sourceIds.set(f.sourceId,f);
    }
    const shape=readShape(f.geometry);
    if (!shape) { report(f,'missing','Không có vị trí để hiển thị.'); continue; }
    for (const point of shape.points) {
      const xy=key(point);
      const first=pointIds.get(xy);
      if (first) duplicate(f,first,'point');
      else pointIds.set(xy,f);
    }
    for (const path of shape.lines) checkPath(f,path,false);
    for (const polygon of shape.polygons) for (const ring of polygon) checkPath(f,ring,true);
  }
  // One result per kind per feature; keep layer order even for duplicate pairs.
  const rows=features.flatMap(f=>Array.from(issues.get(f)?.values() ?? []));
  return {rows,counts,affected:issues.size,skipped,wrapped};
}

function safe(value:unknown) {
  const raw=String(value ?? '').replace(/\0/g,'');
  return csvCell(/^[\s\p{Cc}\p{Cf}]*[=+@＝＋－＠-]/u.test(raw) ? "'"+raw : raw);
}

function exportIssues(rows:Issue[],name:string) {
  const lines=[['Đối tượng','ID nguồn','Loại vấn đề','Chi tiết'].map(safe).join(',')];
  for (const {feature,kind,message} of rows) {
    lines.push([feature.id,feature.sourceId,titles[kind],message].map(safe).join(','));
  }
  const file=name.replace(/\.[^.]+$/,'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,100);
  downloadBlob(new Blob(['\ufeff',lines.join('\r\n')],{type:'text/csv;charset=utf-8'}),(file || 'lop')+'-kiem-tra.csv');
}

function Results({layer,choose,disabled}:Props & {layer:LocalLayer}) {
  const {rows,counts,affected,skipped,wrapped}=useMemo(()=>inspect(layer.features),[layer.features]);
  const [filter,setFilter]=useState<Kind|''>('');
  const [index,setIndex]=useState(0);
  const kind=filter && counts.has(filter) ? filter : '';
  const matches=kind ? rows.filter(row=>row.kind===kind) : rows;
  const pages=Math.ceil(matches.length/pageSize);
  const page=Math.max(0,Math.min(index,pages-1));
  const start=page*pageSize;
  return <>
    <div className="gq-top">
      <b title={layer.name}>{layer.name}</b>
      <div role="status">
        <strong>{rows.length} vấn đề</strong> · {affected}/{layer.features.length} đối tượng
      </div>
      {skipped>0 && <p className="gq-warning">{skipped} vòng chưa kiểm tra tự cắt do giới hạn 200.000 cặp cạnh mỗi lớp.</p>}
      {wrapped>0 && <p className="gq-warning">Bỏ qua kiểm tra tự cắt cho {wrapped} vòng qua kinh tuyến 180°.</p>}
      {!layer.visible && <p>Bật lớp để đi tới đối tượng.</p>}
      <div className="gq-tools">
        <select aria-label="Loại vấn đề" value={kind} onChange={e=>{setFilter(e.target.value as Kind|'');setIndex(0);}}>
          <option value="">Tất cả ({rows.length})</option>
          {Array.from(counts,([code,count])=><option key={code} value={code}>{titles[code]} ({count})</option>)}
        </select>
        <button type="button" disabled={disabled || !matches.length} onClick={()=>exportIssues(matches,layer.name)}
          title="Xuất tất cả kết quả khớp bộ lọc"><IconDownload/> Xuất lỗi CSV</button>
      </div>
    </div>
    {!rows.length ? <p>{layer.features.length ? 'Không phát hiện vấn đề trong phạm vi đã kiểm tra.' : 'Lớp chưa có đối tượng.'}</p> :
      <table aria-label="Kết quả kiểm tra lớp">
        <thead><tr><th>Đối tượng</th><th>Vấn đề</th></tr></thead>
        <tbody>{matches.slice(start,start+pageSize).map(({feature,kind,message})=>{
          const locate=!!feature.geometry;
          const select=()=>{if (!disabled && layer.visible) choose({layerId:layer.id,featureId:feature.id},locate);};
          return <tr key={feature.id+':'+kind} onClick={select} aria-disabled={disabled || !layer.visible}>
            <td><button type="button" disabled={disabled || !layer.visible} data-testid="gis-quality-issue"
              aria-label={(locate?'Đi tới':'Chọn')+' đối tượng '+feature.id+' · '+titles[kind]}
              onClick={e=>{e.stopPropagation();select();}}>
              {locate && <IconLocation/>}#{feature.id}
            </button></td>
            <td><b>{titles[kind]}</b><small>{message}</small></td>
          </tr>;
        })}</tbody>
      </table>}
    {pages>1 && <div className="gq-pages">
      <button type="button" aria-label="Trang lỗi trước" disabled={!page} onClick={()=>setIndex(page-1)}><IconLeft/></button>
      {start+1}–{Math.min(start+pageSize,matches.length)} / {matches.length}
      <button type="button" aria-label="Trang lỗi sau" disabled={page===pages-1} onClick={()=>setIndex(page+1)}><IconRight/></button>
    </div>}
    <details>
      <summary>Phạm vi kiểm tra</summary>
      <p>Kiểm tra ID nguồn, hình học trống, điểm và đỉnh trùng chính xác theo kinh độ, vĩ độ. Kiểm tra tự cắt trong từng vòng của vùng, không so sánh giữa các vòng.</p>
      <p>Mỗi đối tượng hiện một dòng cho mỗi loại vấn đề. Kết quả tự cập nhật khi chỉnh sửa.</p>
    </details>
  </>;
}

export default function Quality({layer,choose,disabled}:Props) {
  return <section className="ov-gq" data-testid="gis-quality" aria-label="Kiểm tra chất lượng lớp">
    {layer ? <Results key={layer.id} layer={layer} choose={choose} disabled={disabled}/> : <p>Chọn một lớp để kiểm tra.</p>}
  </section>;
}
