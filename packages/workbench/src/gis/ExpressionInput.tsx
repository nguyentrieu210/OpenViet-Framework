import {useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {GisLayer,GisFeature} from './api';
import {formula} from './expressions';
import './expressions.css';
const groups=[
  ['Hình học','$area','$perimeter','$length','$x','$y','$centroid_x','$centroid_y','$area_ellipsoid','$length_ellipsoid','$perimeter_ellipsoid'],
  ['Số','round(, 2)','abs()','floor()','ceil()','sqrt()','power(, 2)','to_real()'],
  ['Văn bản','upper()','lower()','trim()','concat(, )','replace(, , )','substr(, 1, 3)','to_string()'],
  ['Điều kiện','if(, , )','coalesce(, )','nullif(, )','CASE WHEN  THEN  ELSE  END'],
  ['Ngày giờ','year()','month()','day()','format_date(, )','now()'],
];

type Props={title:string;layer:GisLayer;expression:string;setExpression:(s:string)=>void;sample?:GisFeature[];spatial?:boolean};
export function ExpressionInput({title,layer,expression,setExpression,sample,spatial=false}:Props){
  const area=useRef<HTMLTextAreaElement>(null);
  const [index,choose]=useState(0);
  const result=useMemo(()=>{
    if(!sample||!expression.trim())return;
    try{
      const run=formula(expression,layer.fields.map(f=>f.id),spatial);
      const item=sample[index];
      if(!item)return {value:'Chưa có dòng mẫu'};
      const v=run(item.properties);
      return {value:v===null?'NULL':(typeof v==='number'?'Số':typeof v==='boolean'?'Logic':'Văn bản')+' · '+JSON.stringify(v).slice(0,130)};
    }catch(e){return {error:e instanceof Error?e.message:'Biểu thức sai.'}}
  },[sample,layer,expression,index,spatial]);
  const caretPosition=useRef<number|null>(null);
  useLayoutEffect(()=>{
    const caret=caretPosition.current;
    if(caret===null)return;
    caretPosition.current=null;
    area.current?.focus();
    area.current?.setSelectionRange(caret,caret);
  });
  function insert(text:string){
    const el=area.current!;
    const start=el.selectionStart;
    let caret=text.indexOf('(')+1;
    if(!caret)caret=text.startsWith('CASE ')?10:text.length;
    const next=expression.slice(0,start)+text+expression.slice(el.selectionEnd);
    if(next.length>500)return;
    setExpression(next);
    caretPosition.current=start+caret;
  }
  return <>
        <label className="ovg-expression">{title}
          <textarea ref={area} value={expression} maxLength={500} spellCheck={false}
            onChange={e=>{setExpression(e.target.value);}} aria-label={title} placeholder={!spatial?'Chèn trường hoặc hàm…':layer.geometryType==='Polygon'?'round($area, 2)':"concat('Lô ', \"ma\")"}/>
        </label>
        <div className="ovg-insert">
          <select aria-label="Chèn trường" value="" onChange={e=>insert('"'+e.target.value.replaceAll('"','""')+'"')}>
            <option value="" disabled>+ Trường</option>
            {layer.fields.map(f=><option key={f.id} value={f.id}>{f.name} · {f.id}</option>)}
          </select>
          <select aria-label="Chèn hàm hoặc hình học" value="" onChange={e=>insert(e.target.value)}>
            <option value="" disabled>+ Hàm và hình học</option>
            {groups.slice(spatial?0:1).map(([name,...list])=><optgroup key={name} label={name}>
              {list.map(v=><option key={v} value={v}>{v}</option>)}</optgroup>)}
          </select>
          {spatial&&<small>EPSG:{layer.nativeCrs} · {layer.nativeCrs===4326?'Độ dài (m), diện tích (m²)':'Theo đơn vị hệ gốc. Dùng _ellipsoid để tính theo mét.'}</small>}
        </div>
        {sample&&<div className="ovg-expression-sample">
          <select aria-label="Dòng mẫu" value={index} onChange={e=>choose(+e.target.value)}>
            {sample.slice(0,50).map((f,i)=><option key={f.id} value={i}>Dòng {i+1}</option>)}
          </select><span role={result?.error?'alert':undefined}>{result?.error??result?.value??'Xem thử'}</span>
        </div>}
  </>;
}
