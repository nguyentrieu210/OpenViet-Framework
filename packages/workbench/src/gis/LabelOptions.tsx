import {useState} from 'react';
import {ExpressionInput} from './ExpressionInput';
import {formula} from './expressions';
import {labelStyle,type StylePatch} from './mapLabels';
import {adjustments,atScale,bands,bind,displayBytes,validPosition,type Adjustment,type Band} from './labelPlan';
import type {LayerState} from './useProject';
import {useGis} from './projectModel';
import './labelOptions.css';

type Props={row:LayerState;apply:(change:StylePatch)=>void};
const errorText=(e:unknown)=>e instanceof Error?e.message:'Kiểm tra lại nhãn.';
const numeric=(n:number)=>Number.isFinite(n)?n:'';
function capacity(row:LayerState,change:Record<string,unknown>){
  return displayBytes({...row.ref?.display,...change})>16000?'Cấu hình lớp vượt 16.000 byte. Giảm số nhãn hoặc độ dài biểu thức.':'';
}
function Ranges({row,apply}:Props){
  const {coverage}=useGis();
  const [draft,setDraft]=useState<Band[]>(),[index,choose]=useState(0);
  const fields=row.meta.fields,keys=fields.map(f=>f.id);
  let saved:Band[]=[],bad='';
  try{saved=bands(row.ref?.display?.labelRules,keys,formula)}catch(e){bad=errorText(e)}
  const list=draft??saved;
  const at=Math.min(index,list.length-1),active=list[at];
  const edit=(change:Partial<Band>)=>setDraft(list.map((b,k)=>k===at?{...b,...change}:b));
  let sorted:Band[]=[],error='';
  try{
    sorted=bands(list,keys,formula);
    if(sorted.length)error=capacity(row,{labelRules:sorted});
  }catch(e){error=errorText(e)}
  const current=coverage&&atScale(saved,coverage.zoom);
  function add(){
    const base=labelStyle(row.ref?.display);
    const last=list.at(-1);
    const min=last?.max??0;
    choose(list.length);
    setDraft([...list,{min:min<24?min:0,max:min>0?24:12,size:base.labelSize,color:base.labelColor,
      field:fields.find(f=>f.id===row.ref?.display?.labelField)?.id??keys[0]??'',expression:''}]);
  }
  return <details className="ovg-label-options-extra"><summary>Nhãn theo mức zoom{saved.length?' · '+saved.length+' dải':''}</summary>
    {bad&&<small role="alert">{bad} Dải cũ đang tắt.</small>}
    {coverage&&<small>Hiện tại Z{coverage.zoom.toFixed(2)}{saved.length&&!current?' · Ngoài dải nhãn':''}</small>}
    <div className="ovg-band-tabs">{list.map((b,i)=><button key={i} type="button" aria-pressed={i===at} onClick={()=>choose(i)}>
      {numeric(b.min)}–{numeric(b.max)}{b===current?' •':''}</button>)}
      <button type="button" disabled={list.length>=8} onClick={add}>+ Dải zoom</button></div>
    {active&&<>
      <div className="ovg-band-row">{(['min','max','size'] as const).map((k,i)=><label key={k}>
        {['Từ zoom','Đến zoom','Cỡ (px)'][i]}<input type="number" min={i===2?8:0} max={i===2?32:24} step={i===2?1:'any'}
          value={numeric(active[k])} onChange={e=>edit({[k]:e.target.valueAsNumber})}/></label>)}
        <input type="color" aria-label="Màu nhãn dải" value={active.color} onChange={e=>edit({color:e.target.value})}/></div>
      <select aria-label="Nội dung dải" value={active.field} onChange={e=>edit({field:e.target.value,expression:''})}>
        {fields.map(f=><option value={f.id} key={f.id}>{f.name}</option>)}<option value="">Biểu thức</option>
      </select>
      {!active.field&&<ExpressionInput key={at} title="Biểu thức dải" layer={row.meta} sample={row.features}
        expression={active.expression} setExpression={expression=>edit({expression})}/>}
      <small>Nhãn chỉ hiện trong các dải đã đặt. Mốc cuối thuộc dải kế tiếp.</small>
    </>}
    {error&&<small role="alert">{error}</small>}
    <div className="ovg-band-tabs">
      {draft&&<button className="gis-primary" type="button" disabled={!!error} onClick={()=>{
        apply({labelRules:sorted});setDraft(undefined);choose(0);
      }}>Dùng các dải</button>}
      {active&&<button type="button" onClick={()=>{setDraft(list.filter((_,k)=>k!==at));choose(0)}}>Bỏ dải</button>}
      {draft&&<button type="button" onClick={()=>setDraft(undefined)}>Hủy sửa dải</button>}
      {bad&&<button type="button" onClick={()=>{apply({labelRules:[]});setDraft(undefined)}}>Xóa cấu hình lỗi</button>}
    </div>
  </details>;
}

function OneLabel({row,items,id,apply}:Props&{items:Adjustment[];id:string}){
  const item=items.find(v=>v.id===id);
  const [text,setText]=useState(item?.text??''),[hidden,hide]=useState(!!item?.hidden);
  const [angle,rotate]=useState(item?.rotation??0),[line,link]=useState(!!item?.callout);
  const [lon,x]=useState(item?.position?.[0].toString()??''),[lat,y]=useState(item?.position?.[1].toString()??'');
  const point=lon||lat?[Number(lon),Number(lat)]:undefined;
  const position=lon&&lat&&validPosition(point)?point:undefined;
  const rest=items.filter(v=>v.id!==id);
  const next=bind(row,[...rest,{id,text:text.trim()||undefined,hidden,rotation:angle,position,callout:!!position&&line}]);
  const error=point&&!position?'Nhập đủ kinh độ và vĩ độ WGS 84 hợp lệ.':
    !Number.isFinite(angle)||Math.abs(angle)>180?'Góc xoay từ −180 đến 180°.':
    rest.length>=500?'Tối đa 500 nhãn riêng.':capacity(row,{labelOverrides:next});
  return <>
    <input type="text" aria-label="Nội dung nhãn riêng" placeholder="Theo nhãn của lớp" maxLength={150} value={text} onChange={e=>setText(e.target.value)}/>
    <div className="ovg-band-row">
      <label>Kinh độ<input type="number" step="any" value={lon} onChange={e=>x(e.target.value)}/></label>
      <label>Vĩ độ<input type="number" step="any" value={lat} onChange={e=>y(e.target.value)}/></label>
      <label>Xoay (°)<input type="number" min="-180" max="180" value={numeric(angle)} onChange={e=>rotate(e.target.valueAsNumber)}/></label>
    </div>
    <div className="ovg-band-tabs">
      <label><input type="checkbox" checked={hidden} onChange={e=>hide(e.target.checked)}/>Ẩn nhãn này</label>
      <label><input type="checkbox" disabled={!position} checked={!!position&&line} onChange={e=>link(e.target.checked)}/>Đường dẫn</label>
    </div>
    <small>WGS 84 · Bỏ trống tọa độ để đặt tự động. Nội dung nhãn riêng được chia sẻ khi lưu bản đồ.</small>
    {error&&<small role="alert">{error}</small>}
    <div className="ovg-band-tabs">
      <button type="button" disabled={!!error} className="gis-primary" onClick={()=>apply({labelOverrides:next})}>Dùng nhãn riêng</button>
      {item&&<button type="button" onClick={()=>apply({labelOverrides:rest.length?bind(row,rest):null})}>Bỏ nhãn riêng</button>}
    </div>
  </>;
}

export function LabelOptions({row,apply}:Props){
  const m=useGis();
  const [choice,pick]=useState(''),[expanded,expand]=useState(false);
  const items=adjustments(row);
  const current=m.selected?.layerId===row.meta.id?m.selected.featureId:'';
  const id=expanded&&[choice,current].find(key=>key&&row.features.some(f=>f.id===key))||'';
  return <>
    <Ranges row={row} apply={apply}/>
    <details className="ovg-label-options-extra" onToggle={e=>{if(e.currentTarget.open)expand(true)}}><summary>Nhãn từng đối tượng{items?.length?' · '+items.length:''}</summary>
      {!items?<><small role="alert">Nhãn cũ không còn khớp phiên bản nguồn hoặc không hợp lệ.</small>
        <button type="button" onClick={()=>apply({labelOverrides:null})}>Bỏ cấu hình cũ</button></>:<>
        <select aria-label="Đối tượng đặt nhãn" value={id} onChange={e=>pick(e.target.value)}>
          <option value="">Chọn đối tượng đã tải…</option>
          {expanded&&row.features.map((f,i)=><option key={f.id} value={f.id}>{i+1} · {String(f.properties.name??f.id).slice(0,64)}</option>)}
        </select>
        {id&&<OneLabel key={JSON.stringify([id,items.find(a=>a.id===id)])} row={row} id={id} items={items} apply={apply}/>}
      </>}
    </details>
  </>;
}
