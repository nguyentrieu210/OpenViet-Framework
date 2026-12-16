import {useEffect,useMemo,useRef,useState,type PointerEvent} from 'react';
import {displaySet,symbolLegend} from './symbolLegend';
import {GisError} from './api';
import {mapViewLayer,useGis} from './projectModel';
import {arrange,atlas,confirmPins,element,initial,kinds,lens,loadInk,papers,position,scale,groundScale,size,valid,
  type Ink,type Item,type Kind,type Page,type Sheet} from './printPlan';
import {picture,vertexCount} from './printRender';
import {download,fontNotice,paperPrint,png,vector} from './printDownload';
import './print.css';

type Draft={sheet:Sheet;fixed:string[];groups:string[][]};
type Tab={now:Draft;past:Draft[];future:Draft[];saved?:Sheet};
const tab=(sheet:Sheet,saved?:Sheet):Tab=>({now:{sheet,fixed:[],groups:[]},past:[],future:[],saved});
const msg=(e:unknown)=>e instanceof Error?e.message:'Không xử lý được bố cục.';
const mm=(value:number)=>+value.toFixed(3);

export default function PrintStudio({close}:{close:()=>void}){
  const m=useGis(),modal=useRef<HTMLDialogElement>(null),request=useRef<AbortController|null>(null);
  const [tabs,setTabs]=useState(()=>[tab(initial(lens(m.doc.live.current)))]),[index,focus]=useState(0);
  const [catalog,list]=useState<Sheet[]>([]),[busy,spin]=useState(false),[error,fail]=useState(''),[note,tell]=useState('');
  const [selected,select]=useState<string[]>([]),[guides,guide]=useState(false),[kind,choose]=useState<Kind>('text');
  const [ink,draw]=useState<Ink[]>([]),[source,pick]=useState(''),[field,by]=useState(''),[filter,search]=useState('');
  const [rev,flip]=useState(false),[frame,seek]=useState(0),[crs,code]=useState<3857|4326>(3857);
  const [clear,transparent]=useState(false),[crop,trim]=useState(false),[library,browse]=useState('');
  const [omit,exclude]=useState<string[]>([]);
  const drag=useRef<{x:number;y:number;start:Draft;ids:string[]}|null>(null);
  const t=tabs[index],d=t.now,s=d.sheet,p=s.document,[w,h]=size(p),maps=p.items.filter(i=>i.camera);
  const ids=selected.filter(id=>p.items.some(i=>i.id===id));
  const chosen=p.items.filter(i=>ids.includes(i.id)),item=chosen.at(-1);
  const cover=ink.find(l=>l.meta.id===source);
  const mode=!!cover;
  const layers=m.themes.ordered.filter(l=>l.meta.readable&&l.meta.canExport&&l.visible);
  async function work(fn:(signal:AbortSignal)=>Promise<void>){
    request.current?.abort();const c=new AbortController();request.current=c;
    spin(true);fail('');tell('');
    try{await fn(c.signal)}
    catch(e){if(!c.signal.aborted){if(e instanceof GisError&&e.status===401)m.expire();else fail(e instanceof GisError&&e.status===409?'Trang đã thay đổi. Mở lại hoặc lưu bản sao.':msg(e))}}
    finally{if(!c.signal.aborted)spin(false)}
  }
  const load=()=>work(async signal=>{
    draw([]);pick('');
    const all=await m.gis.sheets(m.scope,signal);
    signal.throwIfAborted();list(all);if(!all.some(r=>r.id===library))browse('');
    const selected=layers.filter(l=>!omit.includes(l.meta.id));
    const loaded=await loadInk(m.gis,m.scope,selected.map(l=>({meta:l.meta,color:l.color,title:m.layerTitles.get(l.meta.id)})),signal);
    const next=loaded.map((layer,index)=>{
      const marked=new Set(m.selection.filter(hit=>hit.layerId===layer.meta.id).map(hit=>hit.featureId));
      if(m.selected?.layerId===layer.meta.id)marked.add(m.selected.featureId);
      const base={...selected[index],features:layer.features};
      const row=displaySet(layer.meta.id===m.filteredLayerId?{...base,features:layer.features.filter(m.rowMatches)}:base);
      return {...layer,marked,features:row.features,view:mapViewLayer(row,[]),legend:symbolLegend(row,base)};
    });
    vertexCount(next);signal.throwIfAborted();draw(next);seek(0);
  });
  useEffect(()=>{
    if(!modal.current!.open)modal.current!.showModal();void load();
    return ()=>request.current?.abort();
  },[omit]);
  function replace(entry:Tab){setTabs(tabs.map((v,k)=>k===index?entry:v))}
  function change(next:Draft){
    if(!valid(next.sheet.document)){fail('Kiểm tra kích thước, tọa độ, số lượng và liên kết khung.');return}
    fail('');tell('');
    replace({now:next,past:[...t.past.slice(-79),d],future:[],saved:t.saved});
  }
  const update=(patch:Partial<Page>,extra:Partial<Draft>={})=>change({...d,...extra,sheet:{...s,document:{...p,...patch}}});
  function history(back:boolean){
    const a=back?t.past:t.future,now=a.at(-1);
    if(!now)return;
    select([]);replace({...t,now, ...back?{past:t.past.slice(0,-1),future:[...t.future,d]}:{past:[...t.past,d],future:t.future.slice(0,-1)}});
  }
  function switchTo(k:number){focus(k);select([]);seek(0);trim(false);fail('');tell('')}
  function open(entry:Sheet,existing=false){
    if(!valid(entry.document)){fail('Mẫu không hợp lệ.');return}
    const found=tabs.findIndex(v=>v.now.sheet.id&&v.now.sheet.id===entry.id);
    if(found>=0&&existing){
      if(tabs[found].saved!==tabs[found].now.sheet&&!confirm('Thay bản đang sửa bằng bản đã lưu?'))return;
      setTabs(tabs.map((v,k)=>k===found?tab(entry,entry):v));switchTo(found);return;
    }
    if(tabs.length>=50){fail('Tối đa 50 trang đang mở.');return}
    setTabs([...tabs,tab(entry,existing?entry:undefined)]);switchTo(tabs.length);
  }
  function save(copy:boolean){
    void work(async signal=>{
      const out=await m.gis.saveSheet(m.scope,copy?{...s,id:'',name:(s.name.slice(0,106)+' · Bản sao')}:s,signal);
      signal.throwIfAborted();if(!valid(out.document))throw Error('Máy chủ trả về mẫu không hợp lệ.');
      list([out,...catalog.filter(v=>v.id!==out.id)]);
      replace({...tab(out,out),now:{...d,sheet:out}});
      tell('Đã lưu trang · phiên bản '+out.revision);browse(out.id);
    });
  }
  function resize(patch:Partial<Page>){
    const next={...p,...patch},[nw,nh]=size(next);
    if(!['A4','A3'].includes(next.paper))next.dpi=150;
    const items=p.items.map(i=>position(next,i,{x:i.x*nw/w,y:i.y*nh/h,w:i.w*nw/w,h:i.h*nh/h},d.fixed.includes(i.id)));
    if(p.items.some(i=>i.locked)){fail('Mở khóa vật phẩm trước khi đổi khổ.');return}
    update({...next,items});
  }
  function patch(i:Item,v:Partial<Item>){
    update({items:p.items.map(r=>r===i?position(p,i,v,d.fixed.includes(i.id)):r)});
  }
  function add(){
    const i=element(kind,lens(m.doc.live.current),item?.camera?item.id:maps[0].id);
    const offset=p.items.length%8*4;
    update({items:[...p.items,{...i,x:i.x+offset,y:i.y+offset}]});select([i.id]);
  }
  function pickIds(id:string,more:boolean){
    const group=d.groups.find(g=>g.includes(id))??[id];
    const next=!more?group:ids.includes(id)?ids.filter(k=>!group.includes(k)):[...new Set([...ids,...group])];
    select(next);return next;
  }
  const isLocked=chosen.some(i=>i.locked);
  function start(e:PointerEvent<HTMLButtonElement>,i:Item){
    if(mode||busy)return;
    const next=ids.includes(i.id)&&!e.shiftKey?ids:pickIds(i.id,e.shiftKey);
    if(e.shiftKey||p.items.some(j=>next.includes(j.id)&&j.locked))return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current={x:e.clientX,y:e.clientY,start:d,ids:next};
  }
  function move(e:PointerEvent<HTMLButtonElement>,end:boolean){
    const info=drag.current;if(!info)return;
    const box=e.currentTarget.parentElement!.getBoundingClientRect();
    const snap=(v:number)=>guides?Math.round(v/5)*5:mm(v);
    const all=info.start.sheet.document.items,group=all.filter(i=>info.ids.includes(i.id));
    const dx=Math.max(...group.map(i=>-i.x),Math.min(...group.map(i=>w-i.x-i.w),snap((e.clientX-info.x)*w/box.width)));
    const dy=Math.max(...group.map(i=>-i.y),Math.min(...group.map(i=>h-i.y-i.h),snap((e.clientY-info.y)*h/box.height)));
    const items=all.map(i=>group.includes(i)?{...i,x:i.x+dx,y:i.y+dy}:i);
    const now={...d,sheet:{...s,document:{...p,items}}};
    if(end){
      drag.current=null;
      if(dx||dy)replace({now,past:[...t.past.slice(-79),info.start],future:[],saved:t.saved});
      else replace({...t,now:info.start});
    }else replace({...t,now});
  }
  function align(axis:'x'|'y',spread=false){
    const positions=arrange(chosen,axis,spread);
    update({items:p.items.map(i=>positions.find(r=>r.id===i.id)??i)});
  }
  const plan=useMemo(()=>{
    try{
      if(cover)return {pages:atlas(cover.features,field,filter,rev).map(({f,title})=>({title,feature:f}))};
      return {pages:[{title:s.name,feature:undefined}]};
    }catch(e){return {pages:[],warning:msg(e)}}
  },[cover,field,filter,rev,s.name]);
  const pages=plan.pages,total=pages.length,at=Math.min(frame,Math.max(0,total-1));
  const cut=crop&&chosen.length===1?item:undefined;
  function render(k:number){
    return picture(p,ink,{...pages[k],index:k,total,transparent:clear,crs,crop:cut});
  }
  const preview=useMemo(()=>{
    try{return total?{svg:render(at)}:{problem:plan.warning??'Không có đối tượng phù hợp.'}}
    catch(e){return {problem:msg(e)}}
  },[plan,p,at,cut,crs,clear,ink]);
  function output(format:'png'|'svg'|'pdf'|'server-pdf'|'server-png'|'book'){
    void work(async signal=>{
      await confirmPins(m.gis,m.scope,ink,signal);
      const name=pages[at].title||'Bản đồ',width=cut?.w??w,height=cut?.h??h;
      if(format==='server-pdf'||format==='server-png'){
        const ext=format==='server-pdf'?'pdf':'png';
        const r=await m.gis.standardPrint(m.scope,s,ink.map(l=>l.meta),ext,signal);
        signal.throwIfAborted();download(r.file,s.name+'-standard.'+ext);
        tell('1 : '+r.scale+' · '+r.note+' · SHA-256 '+r.digest);return;
      }
      if(format==='pdf'||format==='book'){
        if(format==='book'&&tabs.some(v=>size(v.now.sheet.document).join()!==[w,h].join()))throw Error('Chọn cùng khổ và hướng cho các trang.');
        const count=format==='pdf'?total:tabs.length;
        const maps= format==='pdf'?p.items.filter(i=>i.camera).length*count:
          tabs.reduce((n,v)=>n+v.now.sheet.document.items.filter(i=>i.camera).length,0);
        if(vertexCount(ink)*maps>1000000||maps*ink.reduce((n,l)=>n+l.features.length,0)>50000)throw Error('Giảm số trang hoặc lớp trước khi in.');
        const images=format==='pdf'?pages.map((_,k)=>render(k)):tabs.map(({now},k)=>
          picture(now.sheet.document,ink,{index:k,total:count,title:now.sheet.name,crs,transparent:clear}));
        await paperPrint(images,width,height,signal);return;
      }
      const file=format==='svg'?await vector(render(at)):await png(render(at),width,height,p.dpi);
      signal.throwIfAborted();download(file,name+'.'+format);
    });
  }
  function quit(){
    if(tabs.some(v=>v.saved!==v.now.sheet&&(v.past.length||v.now.sheet.id))&&!confirm('Đóng các trang chưa lưu?'))return;
    request.current?.abort();close();
  }
  const locked=item&&d.fixed.includes(item.id);
  return <dialog className="ovg-create ovg-process ovg-paper" ref={modal} aria-label="Bố cục in" onCancel={e=>{e.preventDefault();quit()}}>
    <header><h2>Bố cục in</h2><small>{busy?'Đang xử lý…':ink.length+' lớp vector · '+w+' × '+h+' mm'}</small>
      <button disabled={busy||!t.past.length} onClick={()=>history(true)}>Hoàn tác</button>
      <button disabled={busy||!t.future.length} onClick={()=>history(false)}>Làm lại</button>
      <button disabled={busy||!s.name.trim()||!m.doc.allowed} onClick={()=>save(false)}>Lưu trang</button>
      {s.id&&<button disabled={busy||!s.name.trim()||!m.doc.allowed} onClick={()=>save(true)}>Lưu bản sao</button>}
      <button onClick={quit} aria-label="Đóng bố cục">✕</button></header>
    <fieldset disabled={busy} className="ovg-paper-body">
      <div className="ovg-inspector">
        <b>Trang dự án</b>
        <select aria-label="Trang đã lưu" value={library} onChange={e=>browse(e.target.value)}><option value="">Chọn trang đã lưu…</option>
          {catalog.map(r=><option key={r.id} value={r.id}>{r.name} · v{r.revision}</option>)}</select>
        <div><button disabled={!library} onClick={()=>open(catalog.find(v=>v.id===library)!,true)}>Mở</button><button onClick={()=>void load()}>Làm mới</button></div>
        {tabs.map((v,k)=><button key={k} aria-pressed={index===k} onClick={()=>switchTo(k)}>{k+1} · {v.now.sheet.name}</button>)}
        <div><button onClick={()=>open(initial(lens(m.doc.live.current)))}>+ Trang</button>
          <button disabled={tabs.length<2} onClick={()=>{if(t.saved!==s&&!confirm('Đóng trang chưa lưu?'))return;setTabs(tabs.filter(v=>v!==t));switchTo(0)}}>Đóng trang</button></div>
        <b>Vật phẩm</b>
        <div><select aria-label="Vật phẩm mới" value={kind} onChange={e=>choose(e.target.value as Kind)}>
          {Object.entries(kinds).map(([k,name])=><option key={k} value={k}>{name}</option>)}</select>
          <button onClick={add}>Thêm</button></div>
        {p.items.map((i,j)=><button key={i.id} aria-pressed={ids.includes(i.id)} onClick={e=>pickIds(i.id,e.shiftKey)}>
          {j+1} · {kinds[i.kind]} {i.locked?' · khóa':''}</button>)}
        <small>Shift để chọn nhiều mục</small>
        <b>Lớp có quyền xuất</b>
        {ink.some(r=>r.view?.style?.density)&&<small>Bản in dùng từng điểm gốc thay cho cụm và mật độ.</small>}
        {layers.map(l=><label key={l.meta.id}><input type="checkbox" checked={!omit.includes(l.meta.id)}
          onChange={e=>exclude(e.target.checked?omit.filter(id=>id!==l.meta.id):[...omit,l.meta.id])}/>{m.layerTitles.get(l.meta.id)}{l.meta.id===m.filteredLayerId&&<small> · Theo kết quả tìm kiếm</small>}</label>)}
      </div>
      <div className="ovg-board">
        <div><label><input type="checkbox" checked={guides} onChange={e=>guide(e.target.checked)}/>Lưới 5 mm</label>
        {mode&&<><button disabled={!at} onClick={()=>seek(at-1)}>‹</button> {at+1}/{total}
          <button disabled={at+1>=total} onClick={()=>seek(at+1)}>›</button></>}</div>
        {preview.svg?<div className="ovg-print-preview" style={{aspectRatio:(cut?.w??w)+' / '+(cut?.h??h),
          width:'min(100%, '+(cut?.w??w)/(cut?.h??h)*65+'vh)'}}>
          <div dangerouslySetInnerHTML={{__html:preview.svg}}/>
          {!cut&&!mode&&guides&&<div className="ovg-guides" style={{backgroundSize:500/w+'% '+500/h+'%'}}/>}
          {!cut&&!mode&&p.items.map((i,j)=><button type="button" key={i.id} title={kinds[i.kind]} aria-label={'Chọn '+kinds[i.kind]+' '+(j+1)}
            style={{left:i.x/w*100+'%',top:i.y/h*100+'%',width:i.w/w*100+'%',height:i.h/h*100+'%'}}
            data-chosen={ids.includes(i.id)} onPointerDown={e=>start(e,i)} onPointerMove={e=>move(e,false)}
            onPointerCancel={()=>{if(drag.current)replace({...t,now:drag.current.start});drag.current=null}}
            onPointerUp={e=>move(e,true)} onClick={e=>{if(!e.detail)pickIds(i.id,e.shiftKey)}}/>)}
        </div>:<p>{preview.problem}</p>}
        <div><button disabled={!preview.svg} onClick={()=>output('svg')}>SVG</button>
        <button disabled={!preview.svg} onClick={()=>output('png')}>PNG</button>
        <button disabled={!preview.svg} onClick={()=>output('pdf')}>{mode?'In atlas PDF':'In / PDF'}</button>
        {tabs.length>1&&!mode&&!cut&&<button onClick={()=>output('book')}>In tất cả trang</button>}</div>
      </div>
      <div className="ovg-inspector">
        <b>Giấy và trang</b>
        <input aria-label="Tên trang" maxLength={120} value={s.name} onChange={e=>change({...d,sheet:{...s,name:e.target.value}})}/>
        <div><select aria-label="Khổ giấy" value={p.paper} onChange={e=>resize({paper:e.target.value as Page['paper']})}>
          {Object.keys(papers).map(k=><option key={k}>{k}</option>)}</select>
          <button aria-pressed={p.landscape} onClick={()=>resize({landscape:!p.landscape})}>{p.landscape?'Ngang':'Dọc'}</button>
          <select aria-label="DPI" value={p.dpi} onChange={e=>update({dpi:+e.target.value as 150|300})}>
            <option value="150">150 dpi</option>{['A3','A4'].includes(p.paper)&&<option value="300">300 dpi</option>}</select></div>
        <label>Lưới tọa độ<select aria-label="Lưới tọa độ" value={crs} onChange={e=>code(+e.target.value as 4326|3857)}>
          <option value="3857">EPSG:3857</option><option value="4326">WGS 84</option></select></label>
        {item&&<>
          <b>{chosen.length>1?chosen.length+' vật phẩm':kinds[item.kind]}</b>
          <div><button onClick={()=>update({items:p.items.map(i=>chosen.includes(i)?{...i,locked:!isLocked}:i)})}>{isLocked?'Mở khóa':'Khóa'}</button>
            <button disabled={isLocked} onClick={()=>{
              const rest=p.items.filter(i=>!chosen.includes(i));
              if(!rest.some(i=>i.camera)||rest.some(i=>i.map_id&&ids.includes(i.map_id))){fail('Cần giữ khung chính và khung đang được liên kết.');return}
              update({items:rest},{groups:d.groups.filter(g=>!g.some(k=>ids.includes(k)))});select([]);
            }}>Bỏ mục</button></div>
          {chosen.length>1?<><div>
            <button onClick={()=>change({...d,groups:[...d.groups.filter(g=>!g.some(k=>ids.includes(k))),ids]})}>Nhóm</button>
            <button onClick={()=>change({...d,groups:d.groups.filter(g=>!g.some(k=>ids.includes(k)))})}>Tách nhóm</button></div>
            <div><button disabled={isLocked} onClick={()=>align('x')}>Căn trái</button><button disabled={isLocked} onClick={()=>align('y')}>Căn trên</button></div>
            <div><button disabled={isLocked||ids.length<3} onClick={()=>align('x',true)}>Đều ngang</button>
              <button disabled={isLocked||ids.length<3} onClick={()=>align('y',true)}>Đều dọc</button></div></>:
          <fieldset className="ovg-fields" disabled={isLocked}>
            {(['x','y','w','h'] as const).map(k=><label key={k}>{{x:'X',y:'Y',w:'Rộng',h:'Cao'}[k]}
              <input type="number" step=".5" value={mm(item[k])} onChange={e=>patch(item,{[k]:+e.target.value})}/></label>)}
            <label>Màu<input type="color" value={item.color} onChange={e=>patch(item,{color:e.target.value})}/></label>
            <label><input type="checkbox" checked={item.border} onChange={e=>patch(item,{border:e.target.checked})}/>Viền</label>
            {item.kind==='text'&&<><textarea aria-label="Nội dung" maxLength={500} value={item.text} onChange={e=>patch(item,{text:e.target.value})}/>
              <small>{'{title} {page} {pages} {date} {crs} {grid_crs} {scale} {ground_scale} {date}'}</small></>}
            {!item.camera&&<label>Cỡ chữ<input type="number" min={2} max={40} value={item.font_size} onChange={e=>patch(item,{font_size:+e.target.value})}/></label>}
            {item.map_id&&<select aria-label="Liên kết khung" value={item.map_id} onChange={e=>patch(item,{map_id:e.target.value})}>
              {maps.map((r,k)=><option key={r.id} value={r.id}>Bản đồ {k+1}</option>)}</select>}
            {item.camera&&<>
              <label>Xoay °<input aria-label="Xoay khung" type="number" min="-180" max="180" value={mm(item.camera.bearing)}
                onChange={e=>patch(item,{camera:{...item.camera!,bearing:+e.target.value}})}/></label>
              <label><input type="checkbox" checked={item.grid} onChange={e=>patch(item,{grid:e.target.checked})}/>Lưới</label>
              <small>Tỷ lệ in và thước theo EPSG:3857. Tại tâm khung, tỷ lệ mặt đất xấp xỉ 1 : {Math.round(groundScale(item)).toLocaleString('vi-VN')}.</small>
              <label>1 : <input key={item.id+'-'+Math.round(scale(item))} aria-label="Mẫu số tỷ lệ" type="number" disabled={locked}
                defaultValue={Math.round(scale(item))} onBlur={e=>{const value=+e.target.value;if(value>0&&value!==Math.round(scale(item)))patch(item,{camera:{...item.camera!,zoom:item.camera!.zoom+Math.log2(scale(item)/value)}})}}/></label>
              <label><input type="checkbox" checked={!!locked} onChange={e=>change({...d,fixed:e.target.checked?[...d.fixed,item.id]:d.fixed.filter(id=>id!==item.id)})}/>Cố định</label>
              <button onClick={()=>patch(item,{camera:lens(m.doc.live.current)})}>Lấy góc nhìn</button>
              <button disabled={locked} onClick={()=>patch(item,{camera:{...item.camera!,zoom:item.camera!.zoom+1}})}>Phóng ×2</button>
            </>}
          </fieldset>}
        </>}
        <b>Atlas</b>
        <select aria-label="Lớp phủ atlas" value={cover?.meta.id??''} onChange={e=>{pick(e.target.value);by('');search('');seek(0)}}>
          <option value="">Trang đơn</option>{ink.map(l=><option key={l.meta.id} value={l.meta.id}>{l.title??l.meta.name}</option>)}</select>
        {cover&&<>
          <select aria-label="Tiêu đề atlas" value={field} onChange={e=>{by(e.target.value);seek(0)}}>
            <option value="">Mã đối tượng</option>{cover.meta.fields.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select>
          <input aria-label="Lọc atlas" placeholder="Lọc theo tiêu đề…" value={filter} onChange={e=>{search(e.target.value);seek(0)}}/>
          <label><input type="checkbox" checked={rev} onChange={e=>{flip(e.target.checked);seek(0)}}/>Giảm dần</label>
          <small>Khung đầu bám vùng phủ. Bỏ qua đối tượng thiếu hình học.</small></>}
        <label><input type="checkbox" checked={clear} onChange={e=>transparent(e.target.checked)}/>Nền trong SVG, PNG</label>
        <label><input type="checkbox" disabled={chosen.length!==1} checked={!!cut} onChange={e=>trim(e.target.checked)}/>Cắt theo mục chọn</label>
        <details><summary>In chuẩn trên máy chủ</summary>
          <p>Mẫu riêng dùng toàn bộ lớp, kể cả đối tượng đã lọc khỏi bản đồ. Tỷ lệ tự động.</p>
          <div>{(['pdf','png'] as const).map(ext=><button key={ext} disabled={!m.doc.allowed||!ink.length||!s.name.trim()||mode||!!cut}
            onClick={()=>output('server-'+ext as 'server-pdf'|'server-png')}>Tạo {ext.toUpperCase()}</button>)}</div></details>
        <small>Lưu theo từng trang. Nhóm, khóa tỷ lệ, lưới căn và atlas dùng trong phiên.</small>
        <details><summary>Phông DejaVu Sans</summary><small style={{whiteSpace:'pre-wrap'}}>{fontNotice}</small></details>
      </div>
    </fieldset>
    {error?<div role="alert">{error}</div>:note?<div role="status">{note}</div>:null}
  </dialog>;
}
