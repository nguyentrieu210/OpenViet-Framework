import {SymbolKey} from './SymbolKey';
import {glyph} from './mapLabels';
import {useMemo,useState} from 'react';
import {displaySet,symbolLegend} from './symbolLegend';
import {classesFor,distribution,generate,numericField,type Classes} from './classification';
import type {StylePatch} from './mapLabels';
import type {LayerState} from './useProject';
import './classification.css';

const ranges={equal:'Khoảng đều',quantile:'Phân vị',jenks:'Ngắt tự nhiên (Jenks)',stddev:'Độ lệch chuẩn',pretty:'Số tròn'};

export function ClassificationEditor({row,apply}:{row:LayerState;apply:(patch:StylePatch)=>void}){
  const c=classesFor(row);
  const [error,report]=useState('');
  const numeric=row.meta.fields.filter(numericField);
  const fields=c&&c.mode!=='category'?numeric:row.meta.fields;
  function change(mode:Classes['mode']|'single',field?:string,steps=5){
    report('');
    if(mode==='single'){apply({classes:null});return}
    const pool=mode==='category'?row.meta.fields:numeric;
    const candidates=field?[field]:[...new Set([c?.field,...pool.map(f=>f.id)])];
    for(const id of candidates){
      if(!id)continue;
      const next=generate(row,mode,id,steps);
      if(next){apply({classes:next});return}
    }
    report(mode==='category'?'Cần từ 1 đến 32 giá trị khác nhau.':'Trường chưa có giá trị số hợp lệ.');
  }
  return <>
    <label>Kiểu ký hiệu<select aria-label="Kiểu ký hiệu" value={c?.mode??'single'}
      onChange={e=>change(e.target.value as Classes['mode']|'single')}>
      <option value="single">Ký hiệu đơn</option>
      <option value="category" disabled={!row.features.length||!row.meta.fields.length}>Phân loại theo giá trị</option>
      {Object.entries(ranges).map(([value,title])=>
        <option key={value} value={value} disabled={!row.features.length||!numeric.length}>{title}</option>)}
    </select></label>
    {error&&<small role="alert">{error}</small>}
    {c&&<>
      <label>Trường phân loại<select aria-label="Trường phân loại" value={c.field}
        onChange={e=>change(c.mode,e.target.value,Math.max(2,c.edges.length-1))}>
        {fields.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
      </select></label>
      <div className="ovg-class-tools">
        {c.mode!=='category'&&<label>Số khoảng<select aria-label="Số khoảng" value={c.edges.length-1}
          onChange={e=>change(c.mode,c.field,Number(e.target.value))}>
          {c.edges.length===2&&<option disabled value="1">1</option>}
          {[2,3,4,5,6,7,8,9].map(n=><option key={n}>{n}</option>)}
        </select></label>}
        <button type="button" title="Tính lại trên các đối tượng đã tải và đặt lại màu" onClick={()=>change(c.mode,c.field,Math.max(2,c.edges.length-1))}>Phân loại lại</button>
      </div>
      <div className="ovg-classes" role="group" aria-label="Bảng màu">
        {distribution(row,c).map(({color,count,name},i)=><div key={i}>
          <input type="color" aria-label={'Màu nhóm '+name} value={color}
            onChange={e=>apply({classes:{...c,colors:c.colors.map((v,j)=>i===j?e.target.value:v)}})}/>
          <span title={name}>{name}</span><small>{count}</small>
        </div>)}
      </div>
      <small>Đã tải {row.features.length} / {row.meta.featureCount??'—'} đối tượng. Giá trị mới ngoài bảng dùng màu cuối.</small>
    </>}
  </>;
}

export function ClassLegend({row,items=row.features,indent=0}:{row:LayerState;items?:LayerState['features'];indent?:number}){
  const {entries,variable}=useMemo(()=>symbolLegend(displaySet({...row,features:items}),row),[row,items]);
  if(!entries.length)return null;
  const custom=glyph(row);
  const partial=row.next||row.meta.featureCount!==row.features.length;
  const note=[partial?'Mẫu đã tải':'',variable?'Ký hiệu thay đổi theo dữ liệu':''].filter(Boolean).join(' · ');
  return <div className="ovg-classes ovg-class-legend" role="list" aria-label={'Chú giải '+row.meta.name}
    style={{marginLeft:indent+20}} title="Đếm theo bộ lọc hiển thị trên dữ liệu đã tải">
    {note&&<em>{note}</em>}
    {entries.map(({name,count,color,outline,opacity,size},i)=>{
      const point=row.meta.geometryType.endsWith('Point'),line=row.meta.geometryType.endsWith('LineString');
      const diameter=Math.min(16,Math.max(6,size*2));
      return <div role="listitem" key={i} data-color={color}>
        {custom?<svg width="18" height="16" viewBox="0 0 20 18" style={{color,opacity}} aria-hidden>
          <SymbolKey glyph={custom} kind={row.meta.geometryType} outline={outline} size={size}/></svg>:<i data-shape={row.meta.geometryType} style={{color,opacity,borderColor:outline,
          width:point?diameter:undefined,height:point?diameter:line?Math.min(9,size):undefined}}/>}
        <span title={name}>{name}</span><small>{count}</small>
      </div>;
    })}
  </div>;
}
