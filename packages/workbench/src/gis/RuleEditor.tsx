import {useMemo,useState} from 'react';
import {ExpressionInput} from './ExpressionInput';
import {formula} from './expressions';
import {renderer,rulePlan,type Renderer,type SymbolRule} from './styleRules';
import type {StylePatch} from './mapLabels';
import type {LayerState} from './useProject';

type Props={row:LayerState;apply:(patch:StylePatch)=>void};
export function LabelFormula({row,apply}:Props){
  const current=row.ref?.display?.labelExpression;
  const source=typeof current==='string'?current:'';
  const [draft,edit]=useState<string>();
  const value=draft??source;
  const problem=useMemo(()=>{
    if(!value.trim())return '';
    try{formula(value,row.meta.fields.map(f=>f.id),false);return ''}
    catch(e){return e instanceof Error?e.message:'Chưa đọc được biểu thức.'}
  },[row.meta,value]);
  return <details className="ovg-expression-box"><summary>Nhãn theo biểu thức{source?' · Đang dùng':''}</summary>
    <ExpressionInput title="Biểu thức nhãn" layer={row.meta} sample={row.features} expression={value} setExpression={edit}/>
    <div><button type="button" disabled={!!problem||value.trim()===source}
      onClick={()=>{apply({labelExpression:value.trim()});edit(undefined)}}>Dùng biểu thức</button>
    <button type="button" disabled={!source&&!value} onClick={()=>{apply({labelExpression:''});edit(undefined)}}>Về trường nhãn</button></div>
  </details>;
}
const empty:Renderer={rules:[],data:{}};
export function RuleEditor({row,apply}:Props){
  const current=renderer(row);
  const [draft,edit]=useState<Renderer>();
  const [active,pick]=useState(0);
  const [channel,choose]=useState<'color'|'size'|'opacity'>('color');
  const spec=draft??current??empty;
  const rules=spec.rules,rule=rules[active],point=row.meta.geometryType.endsWith('Point');
  const result=useMemo(()=>{
    try{
      const plan=rulePlan(row,spec);
      const sample=row.features.slice(0,100);
      const counts=rules.map(()=>0);
      let failed=0;
      for(const f of sample){
        try{
          const k=plan.match(f.properties);
          plan.paint(f.properties,row.color);
          if(k>=0)counts[k]++;
        }catch{failed++}
      }
      if(rules.some(r=>!r.title.trim()))throw Error('Cần tên quy tắc.');
      return {counts,size:sample.length,failed};
    }catch(e){return {error:e instanceof Error?e.message:'Quy tắc chưa hợp lệ.'}}
  },[spec,row]);
  function patch(v:Partial<SymbolRule>){
    edit({...spec,rules:rules.map((r,i)=>i===active?{...r,...v}:r)});
  }
  function shift(j:number){
    const next=rules.slice();
    next.splice(active,1);next.splice(j,0,rule);edit({...spec,rules:next});pick(j);
  }
  function add(){
    const when=row.meta.fields.length?'"'+row.meta.fields[0].id.replaceAll('"','""')+'" IS NOT NULL':'TRUE';
    const next={title:'Quy tắc '+(rules.length+1),when,color:row.color,opacity:1,size:point?6:2,outline:'#ffffff'};
    edit({...spec,rules:[...rules,next]});pick(rules.length);
  }
  const set=(s:string)=>{
    const data={...spec.data};
    if(s)data[channel]=s;else delete data[channel];
    edit({...spec,data});
  };
  return <details className="ovg-expression-box"><summary>Ký hiệu theo quy tắc{current?' · Đang dùng':''}</summary>
    <small>Dùng quy tắc đầu tiên khớp. Các dòng khác giữ kiểu lớp.</small>
    {rules.map((r,k)=><button type="button" key={k} aria-pressed={k===active} onClick={()=>pick(k)}>
      <i style={{background:r.color,borderColor:r.outline}}/>{k+1} · {r.title} {result.counts&&'('+result.counts[k]+')'}</button>)}
    <div><button type="button" onClick={add} disabled={rules.length>=12}>+ Quy tắc</button>
      {rule&&<>
        <button type="button" disabled={!active} aria-label="Ưu tiên hơn" onClick={()=>shift(active-1)}>↑</button>
        <button type="button" disabled={active===rules.length-1} aria-label="Ưu tiên thấp hơn" onClick={()=>shift(active+1)}>↓</button>
        <button type="button" onClick={()=>{edit({...spec,rules:rules.filter((_,i)=>i!==active)});pick(0)}}>Bỏ</button>
      </>}</div>
    {rule&&<>
      <input type="text" aria-label="Tên quy tắc" maxLength={60} value={rule.title} onChange={e=>patch({title:e.target.value})}/>
      <ExpressionInput title="Điều kiện ký hiệu" expression={rule.when} setExpression={when=>patch({when})} layer={row.meta} sample={row.features}/>
      <div><label>Màu<input type="color" value={rule.color} onChange={e=>patch({color:e.target.value})}/></label>
        <label>Viền<input type="color" value={rule.outline} onChange={e=>patch({outline:e.target.value})}/></label></div>
      <label>{point?'Bán kính':'Nét'} · {rule.size} px<input type="range" min={point?2:1} max={point?20:12} value={rule.size} onChange={e=>patch({size:+e.target.value})}/></label>
      <label>Độ đậm · {Math.round(rule.opacity*100)}%<input type="range" min="0" max="100" value={Math.round(100*rule.opacity)} onChange={e=>patch({opacity:+e.target.value/100})}/></label>
    </>}
    <details className="ovg-expression-box"><summary>Ghi đè theo thuộc tính ({Object.keys(spec.data).length})</summary>
      <select aria-label="Thuộc tính ký hiệu" value={channel} onChange={e=>choose(e.target.value as typeof channel)}>
        <option value="color">Màu · #RRGGBB</option><option value="size">{point?'Bán kính · 2–20':'Nét · 1–12'}</option>
        <option value="opacity">Độ đậm · 0–1</option></select>
      <ExpressionInput title="Giá trị ký hiệu" expression={spec.data[channel]??''} setExpression={set} layer={row.meta} sample={row.features}/>
    </details>
    {result.error?<small role="alert">{result.error}</small>:<small>{result.size} dòng mẫu · {result.failed} lỗi dùng kiểu mặc định</small>}
    <div><button type="button" disabled={!!result.error||!draft}
       onClick={()=>{apply({symbols:rules.length||Object.keys(spec.data).length?spec:null});edit(undefined)}}>Dùng quy tắc</button>
      <button type="button" disabled={!current&&!draft} onClick={()=>{apply({symbols:null});edit(undefined);pick(0)}}>Xóa quy tắc</button></div>
  </details>;
}
