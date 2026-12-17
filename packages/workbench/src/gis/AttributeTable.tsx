import {useLayoutEffect,useRef,useState} from 'react';
import {GisError,type AttributeOptions} from './api';
import {RecordLinks} from './LayerProfiles';
import {useTableTools} from './TableTools';
import {useGis} from './projectModel';
import {collectIds,combineIds,expression,formatAttribute,modes,originals,rectangle,type Clause,type QueryMode,type Result} from './attributeQuery';
import {queryPolygon} from './mapSelection';
import './attributeTable.css';

const labels:Record<string,string>={eq:'=',neq:'≠',gt:'>',gte:'≥',lt:'<',lte:'≤',contains:'Chứa',null:'Là NULL',present:'Có giá trị'};
const blank:Clause={field:'',op:'eq',raw:'',negate:false};

export function AttributeTable({back}:{back:()=>void}){
  const m=useGis(),row=m.layer!,layer=row.meta;
  const [clauses,setClauses]=useState([blank]),[join,setJoin]=useState<'and'|'or'>('and');
  const [location,place]=useState(''),[box,bounds]=useState(''),[predicate,relate]=useState('intersects');
  const [order,sort]=useState({sort:'',descending:false});
  const [page,set]=useState<Result>();
  const [mode,action]=useState<QueryMode>('replace');
  const [detail,form]=useState(false),[index,move]=useState(0);
  const [pending,loading]=useState(false),[error,warn]=useState('');
  const ctrl=useRef<AbortController|null>(null);
  const selected=new Set(m.selection.filter(s=>s.layerId===layer.id).map(s=>s.featureId));
  const references=m.layers.map(l=>l.meta).filter(r=>r.readable&&r.processable&&r.id!==layer.id);
  const ref=references.find(r=>r.id===location);
  const keyOf=(o:typeof order)=>JSON.stringify([clauses,join,location,box,predicate,o,ref?.contentRevision,ref?.schemaRevision]);
  const key=keyOf(order);
  const selectionKey=JSON.stringify([...selected].sort());
  const suspended=m.busy||m.loading||!row.visible||!layer.readable;
  const locked=pending||suspended;
  const tools=useTableTools(page,selected,locked);
  const active=page?.rows[index];

  function options():AttributeOptions{
    const filter=expression(layer.fields,clauses,join);
    if(!location)return {...order,filter};
    if(location==='box')return {...order,filter,spatial:rectangle(box,predicate)};
    if(location==='polygon')return {...order,filter,spatial:queryPolygon(box,predicate)};
    if(!ref)throw Error('Lớp tham chiếu không còn khả dụng.');
    return {...order,filter,reference:ref,spatial:{predicate,reference_layer_id:ref.id}};
  }
  function stop(){ctrl.current?.abort();ctrl.current=null;loading(false)}
  function invalidate(){stop();set(undefined);move(0);warn('')}
  async function perform(job:(signal:AbortSignal)=>Promise<void>){
    if(suspended)return;
    ctrl.current?.abort();
    const c=new AbortController();
    ctrl.current=c;loading(true);warn('');
    try{await job(c.signal)}
    catch(e){
      if(c.signal.aborted)return;
      if(e instanceof GisError){
        if(e.status===401)m.expire();
        if(e.status===403)m.revokeWindow(layer.id);
        if([401,403,409,502].includes(e.status))set(undefined);
      }
      warn(e instanceof Error?e.message:'Không đọc được bảng thuộc tính.');
    }finally{if(ctrl.current===c){ctrl.current=null;loading(false)}}
  }
  function run(offset=0,next=order,renew=false){
    const previous=renew?undefined:page;
    if(renew)set(undefined);
    void perform(async signal=>{
      const result=await m.gis.attributePage(m.scope,layer,{...options(),...next,offset,fingerprint:previous?.fingerprint},signal);
      signal.throwIfAborted();
      if(previous&&result.total!==previous.total)throw new GisError(409,'Số dòng đã thay đổi. Chạy lại truy vấn.');
      set(result);move(0);
    });
  }
  useLayoutEffect(()=>{
    if(!suspended)run(0,order,true);
    return ()=>ctrl.current?.abort();
  },[]);
  useLayoutEffect(()=>{
    if(suspended)invalidate();
    return ()=>ctrl.current?.abort();
  },[suspended]);
  const last=useRef(key);
  useLayoutEffect(()=>{
    if(last.current!==key){last.current=key;invalidate()}
  },[key]);
  const selection=useRef(selectionKey);
  useLayoutEffect(()=>{
    if(selection.current!==selectionKey){selection.current=selectionKey;stop()}
  },[selectionKey]);

  async function commit(ids:Set<string>,signal:AbortSignal,center?:string){
    const full=await originals(m.gis,m.scope,layer,row.features,ids,signal);
    signal.throwIfAborted();
    m.selectRows(layer.id,ids,full,center);
  }
  function apply(){
    if(!page)return;
    void perform(async signal=>{
      const base=mode==='invert'?{}:options();
      const read=(offset:number,fingerprint?:string)=>m.gis.attributePage(m.scope,layer,{...base,offset,fingerprint},signal);
      const first=mode==='invert'?await read(0):page;
      const ids=await collectIds(first,offset=>read(offset,first.fingerprint),signal);
      await commit(combineIds(selected,ids,mode),signal);
    });
  }
  function pick(id:string,open=false){
    const next=new Set(selected);
    if(next.has(id)&&!open)next.delete(id);else next.add(id);
    void perform(signal=>commit(next,signal,open?id:undefined));
  }
  const open=(id:string)=><button type="button" disabled={locked} onClick={()=>pick(id,true)}>{id}</button>;
  const mark=(id:string)=><input type="checkbox" aria-label={'Chọn dòng '+id} disabled={locked}
    checked={selected.has(id)} onChange={()=>pick(id)}/>;
  function changeOrder(id:string){
    const next={sort:id,descending:order.sort===id&&!order.descending};
    last.current=keyOf(next);
    sort(next);run(0,next,true);
  }
  return <section className="gis-panel ovg-table ovg-query" aria-label="Truy vấn toàn lớp">
    <form onSubmit={e=>{e.preventDefault();run(0,order,true)}}>
      <button type="button" onClick={back}>‹ Đã tải</button>
      <strong>{layer.name}</strong>
      {clauses.map((c,i)=>{
        const f=layer.fields.find(x=>x.id===c.field),n=i?' '+(i+1):'';
        const patch=(p:Partial<Clause>)=>setClauses(clauses.map((x,j)=>j===i?{...x,...p}:x));
        return <span className="ovg-clause" key={i}>
          {i===1&&<select aria-label="Kết hợp điều kiện" value={join} onChange={e=>setJoin(e.target.value==='or'?'or':'and')}>
            <option value="and">Tất cả (AND)</option><option value="or">Ít nhất một (OR)</option>
          </select>}
          <select aria-label={'Trường lọc'+n} value={c.field} onChange={e=>{
            const type=layer.fields.find(x=>x.id===e.target.value)?.type;
            patch({field:e.target.value,raw:type==='boolean'?'true':'',op:type==='text'?'contains':'eq',negate:false});
          }}>
            <option value="">{i?'Chọn trường':'Mọi dòng'}</option>
            {layer.fields.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          {f&&<>
            <select aria-label={'Điều kiện'+n} value={c.op} onChange={e=>patch({op:e.target.value})}>
              {['eq','neq',...(f.type!=='boolean'?['gt','gte','lt','lte']:[]),...(f.type==='text'?['contains']:[]),
                ...(f.nullable?['null','present']:[])].map(id=><option key={id} value={id}>{labels[id]}</option>)}
            </select>
            {c.op!=='null'&&c.op!=='present'&&(f.type==='boolean'?<select aria-label={'Giá trị lọc'+n} value={c.raw} onChange={e=>patch({raw:e.target.value})}>
              <option value="true">Có</option><option value="false">Không</option></select>:
              <input aria-label={'Giá trị lọc'+n} value={c.raw} onChange={e=>patch({raw:e.target.value})} placeholder={c.op==='contains'?'Phân biệt hoa thường':'Giá trị'}/>)}
            <label title="Phủ định"><input type="checkbox" aria-label={'Phủ định'+n} checked={c.negate} onChange={e=>patch({negate:e.target.checked})}/>NOT</label>
          </>}
          {clauses.length>1&&<button type="button" aria-label={'Xóa điều kiện'+n} onClick={()=>setClauses(clauses.filter((_,j)=>j!==i))}>×</button>}
        </span>;
      })}
      <button type="button" disabled={clauses.length>=6||clauses.some(c=>!c.field)} onClick={()=>setClauses([...clauses,blank])}>+ Điều kiện</button>
      <select aria-label="Lọc theo vị trí" value={location} onChange={e=>{place(e.target.value);bounds('')}}>
        <option value="">Mọi vị trí</option><option value="box">Khung WGS 84</option><option value="polygon">Đa giác WGS 84</option>
        {references.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
      {!!location&&<select aria-label="Quan hệ không gian" value={predicate} onChange={e=>relate(e.target.value)}>
        <option value="intersects">Giao</option><option value="within">Nằm trong</option><option value="contains">Bao chứa</option>
      </select>}
      {location==='box'&&<input aria-label="Khung WGS 84" placeholder="Tây Nam Đông Bắc" value={box} onChange={e=>bounds(e.target.value)}/>}
      {location==='polygon'&&<textarea aria-label="Đa giác WGS 84" rows={3} maxLength={16000} placeholder="Kinh độ Vĩ độ, mỗi đỉnh một dòng" value={box} onChange={e=>bounds(e.target.value)}/>}
      <button type="submit" disabled={locked}>Truy vấn</button>
      {pending&&<button type="button" onClick={stop}>Hủy tải</button>}
    </form>
    {error&&<span role="alert">{error}</span>}
    {page&&<>
      <div className="ovg-query-actions">
        <button disabled={locked||!page.offset} onClick={()=>run(page.offset-100)}>Trang trước</button>
        <output>{page.total?page.offset+1:0}–{page.offset+page.rows.length} / {page.total}</output>
        <button disabled={locked||!page.more} onClick={()=>run(page.offset+100)}>Trang sau</button>
        <button aria-pressed={detail} onClick={()=>form(!detail)}>{detail?'Dạng bảng':'Dạng phiếu'}</button>
        <select aria-label="Phép chọn" value={mode} onChange={e=>action(e.target.value as QueryMode)} disabled={locked}>
          {Object.entries(modes).map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select>
        <button disabled={locked} onClick={apply}>Áp dụng</button>
        <button disabled={locked||!selected.size} onClick={()=>m.selectRows(layer.id,new Set(),[])}>Bỏ chọn ({selected.size})</button>
        {tools.actions}
      </div>
      {!page.total?<p>Không có kết quả.</p>:detail&&active?<article>
        <div className="ovg-query-actions">
          <button disabled={!index} onClick={()=>move(index-1)}>Dòng trước</button>
          {mark(active.id)}{open(active.id)}{tools.edit(active)}
          <button disabled={index+1===page.rows.length} onClick={()=>move(index+1)}>Dòng sau</button>
        </div>
        <dl>{tools.visible.map(f=><div key={f.id}><dt>{f.name}</dt><dd>{formatAttribute(active.properties[f.id])}</dd></div>)}{tools.virtual&&<div><dt>{tools.virtual.title}</dt><dd>{tools.virtual.value(active)}</dd></div>}</dl>
        <RecordLinks row={row} item={active}/>
      </article>:<table className="ovg-query-grid">
        <thead><tr><th aria-label="Chọn"/>{[{name:'Mã',id:'',width:145},...tools.visible].map(f=><th key={f.id} style={{minWidth:f.width,width:f.width}}
          aria-sort={order.sort===f.id?(order.descending?'descending':'ascending'):'none'}>
          <button disabled={locked} onClick={()=>changeOrder(f.id)}>{f.name}{order.sort===f.id&&(order.descending?' ↓':' ↑')}</button>
        </th>)}{tools.virtual&&<th title="Trường ảo">ƒx {tools.virtual.title}</th>}</tr></thead>
        <tbody>{page.rows.map((r,i)=><tr key={r.id} data-picked={selected.has(r.id)} data-active={r.id===m.feature?.id}
          onClick={e=>{move(i);if(!locked&&!(e.target as Element).closest('input,button')&&!window.getSelection()?.toString())pick(r.id,true)}}>
          <td>{mark(r.id)}</td><td>{tools.edit(r)}{open(r.id)}</td>
          {tools.visible.map(f=><td key={f.id} style={{maxWidth:f.width}} title={formatAttribute(r.properties[f.id])}>{formatAttribute(r.properties[f.id])}</td>)}
          {tools.virtual&&<td>{tools.virtual.value(r)}</td>}
        </tr>)}</tbody>
      </table>}
    </>}
  </section>;
}
