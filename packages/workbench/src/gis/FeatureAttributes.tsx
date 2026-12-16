import {useState} from 'react';
import {normalizeSearchText} from '../registries';
import type {GisFeature,GisLayer} from './api';

const text=(value:unknown)=>value==null||value===''?'—':typeof value==='object'?JSON.stringify(value):String(value);
export function FeatureAttributes({feature,layer}:{feature:GisFeature;layer:GisLayer}){
  const [query,search]=useState(''),[hideEmpty,hide]=useState(false),[message,report]=useState('');
  if(!layer.readable)return null;
  const needle=normalizeSearchText(query).trim();
  const fields=layer.fields.map(({id,name})=>({
    id,name,value:Object.hasOwn(feature.properties,id)?feature.properties[id]:null
  })).filter(({id,name,value})=>{
    if(hideEmpty&&(value==null||typeof value==='string'&&!value.trim()))return false;
    return !needle||normalizeSearchText(name+' '+id+' '+text(value)).includes(needle);
  });
  async function copy(id:boolean){
    if(!layer.readable||!layer.canExport)return;
    try{
      const value=id?feature.id:JSON.stringify(Object.fromEntries(fields.map(f=>[f.id,f.value])),null,2);
      await navigator.clipboard.writeText(value);
      report(id?'Đã sao chép FID.':'Đã sao chép '+fields.length+' trường.');
    }catch{report('Trình duyệt chưa cho phép sao chép.')}
  }
  return <section className="ovg-feature-values" aria-label="Thuộc tính đối tượng">
    <div className="ovg-value-search">
      <input type="search" aria-label="Tìm thuộc tính" placeholder="Tìm trường, giá trị…" value={query}
        onChange={e=>{search(e.target.value);report('')}}/>
      <label><input type="checkbox" checked={hideEmpty} onChange={e=>{hide(e.target.checked);report('')}}/>Ẩn trống</label>
    </div>
    {fields.length?<dl>{fields.map(({id,name,value})=><div key={id}>
      <dt title={id}>{name}</dt><dd>{text(value)}</dd>
    </div>)}</dl>:<p>{layer.fields.length?'Không có trường phù hợp.':'Chưa có trường thuộc tính.'}</p>}
    {layer.canExport&&<details className="ovg-tech">
      <summary>Sao chép dữ liệu · {fields.length}/{layer.fields.length} trường</summary>
      <button type="button" onClick={()=>void copy(true)}>Sao chép FID</button>
      <button type="button" disabled={!fields.length} title="Chỉ sao chép các trường đang hiển thị"
        onClick={()=>void copy(false)}>Sao chép thuộc tính JSON</button>
      {message&&<p role="status">{message}</p>}
    </details>}
  </section>;
}
