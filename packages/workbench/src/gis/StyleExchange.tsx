import {useEffect,useRef,useState} from 'react';
import type {LayerState} from './useProject';
import type {StylePatch} from './mapLabels';
import {glyphOptions} from './mapLabels';
import {decode,encode,type Format} from './styleExchange';
import {useGis} from './projectModel';
type Proposal={warnings:string[];name:string;colors:string[];detail:string;patch?:StylePatch;file?:string;fmt?:Format};
export function StyleExchange({row,apply}:{row:LayerState;apply:(v:StylePatch)=>void}){
  const m=useGis();
  const [preview,set]=useState<Proposal>(),[issue,warn]=useState(''),[working,wait]=useState(false);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  useEffect(()=>{set(undefined);warn('')},[row.ref]);
  function reset(){set(undefined);warn('')}
  function error(e:unknown){warn(e instanceof Error?e.message:'Không đọc được kiểu.')}
  async function input(file:File){
    reset();wait(true);
    try{
      if(file.size>524288)throw Error('Tối đa 512 KiB.');
      const {style,patch,warnings}=decode(await file.text(),row);
      const {base,options}=glyphOptions(row.meta.geometryType);
      const symbol=(options as Record<string,string>)[patch.glyph??base];
      set({name:file.name,warnings,patch,colors:patch.classes?.colors??[style.color],
        detail:symbol+' · '+(row.meta.geometryType.endsWith('Point')?'Bán kính '+style.radius:'Nét '+style.width)+' px · Đậm '+Math.round(style.opacity*100)+'%'});
    }catch(e){error(e)}finally{wait(false)}
  }
  function prepare(fmt:Format){
    reset();
    try{
      const {text,warnings}=encode(row,fmt);
      set({name:'ky-hieu.'+fmt,warnings,file:text,fmt,colors:[row.color],detail:new Blob([text]).size+' byte'});
    }catch(e){error(e)}
  }
  async function save(v:Proposal){
    if(!v.file||!v.fmt||!row.meta.canExport)return;
    const c=new AbortController();
    request.current=c;wait(true);warn('');
    try{
      const live=await m.gis.resolveSource(m.scope,row.meta.id,c.signal);
      c.signal.throwIfAborted();
      if(!live.canExport||!live.readable||live.sourceId!==row.meta.sourceId||live.schemaRevision!==row.meta.schemaRevision||
         live.contentRevision!==row.meta.contentRevision)throw Error('Quyền hoặc dữ liệu đã đổi. Tải lại trước khi xuất.');
      const a=document.createElement('a'),url=URL.createObjectURL(new Blob([v.file],{type:v.fmt==='ovstyle'?'application/json':'application/xml'}));
      a.download=v.name;a.href=url;a.click();
      setTimeout(()=>URL.revokeObjectURL(url),30000);reset();
    }catch(e){if(!c.signal.aborted)error(e)}finally{if(!c.signal.aborted)wait(false)}
  }
  return <div className="ovg-style-io">
    <strong>Nhập kiểu</strong>
    <input aria-label="Chọn tệp kiểu" type="file" accept=".qml,.sld,.lyrx,.ovstyle" disabled={working} onChange={e=>{
      const f=e.target.files?.[0];e.target.value='';if(f)void input(f);
    }}/>
    <small>QML, SLD, LYRX (ArcGIS Pro) hoặc mẫu OpenViệt · Tối đa 512 KiB</small>
    <strong>Xuất kiểu đang xem</strong>
    <div>{(['qml','sld','ovstyle'] as const).map(fmt=><button key={fmt} disabled={working||!row.meta.canExport}
      onClick={()=>prepare(fmt)}>{fmt==='ovstyle'?'Mẫu OpenViệt':fmt.toUpperCase()}</button>)}</div>
    <small>{row.meta.canExport?'Mẫu OpenViệt giữ quy tắc và nhãn. Chỉ dùng lại trên lớp có các trường tương ứng.':'Cần quyền xuất lớp.'}</small>
    {preview&&<aside>
      <div><strong>{preview.name}</strong>{preview.colors.map((v,i)=><i key={i} title={v} style={{backgroundColor:v}}/>)}{preview.detail}</div>
      {preview.warnings.length>0&&<ul>{preview.warnings.map(w=><li key={w}>{w}</li>)}</ul>}
      <div><button className="gis-primary" disabled={working} onClick={()=>{
        if(preview.patch){apply(preview.patch);reset()}else void save(preview);
      }}>{preview.patch?'Dùng kiểu này':'Tải kiểu'}</button><button disabled={working} onClick={reset}>Bỏ qua</button></div>
    </aside>}
    {issue&&<small role="alert">{issue}</small>}
  </div>;
}
