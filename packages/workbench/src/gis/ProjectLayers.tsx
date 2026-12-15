import {groupPlan,belongs,cleanPath,invalidPath,pickLayers,treeRows,type GroupEdit} from './layerTree';
import {TreeActions,GroupDialog,type TreeMenu} from './LayerActions';
import {useEffect,useId,useMemo,useRef,useState} from 'react';
import {IconDown,IconFolder,IconSearch,IconSettings} from '@arco-design/web-react/icon';
import {normalizeSearchText} from '../registries';
import {useGis} from './projectModel';
import type {LayerState} from './useProject';
import {LayerTools,Swatch} from './LayerDock';
import {MapDocumentPanel} from './MapDocumentPanel';
import './projectLayers.css';

const kinds:Record<string,string>={Point:'Điểm',LineString:'Đường',Polygon:'Vùng'};
const types:Record<string,string>={text:'Văn bản',boolean:'Có/không',integer:'Số nguyên',float:'Số thực',date:'Ngày',datetime:'Ngày giờ'};
const inGroup=(row:LayerState,path:string)=>row.ref?.group===path||row.ref?.group?.startsWith(path+'/');
export function LayerTree(){
  const [state,setState]=useState('all');
  const [menu,openMenu]=useState<TreeMenu>();
  const m=useGis();
  const [searching,setSearching]=useState(false);
  const [filter,search]=useState('');
  const [closed,toggle]=useState<Set<string>>(new Set());
  const query=normalizeSearchText(filter);
  useEffect(()=>{openMenu(undefined);},[m.revision,filter,state,m.doc.base]);
  const dragged=useRef<string[]>([]);
  const branch=useRef('');
  const [dropError,report]=useState('');
  const [over,highlight]=useState('');
  const groups=useMemo(()=>{
    const tree=new Map<string,LayerState[]>();
    for(const row of m.layers){
      if(!row.meta.readable||!row.ref?.group)continue;
      const parts=row.ref.group.split('/');
      for(let i=1;i<=parts.length;i++){
        const key=parts.slice(0,i).join('/');
        if(!tree.has(key))tree.set(key,[]);
        tree.get(key)!.push(row);
      }
    }
    return tree;
  },[m.layers]);
  const filtered=!!query||state!=='all';
  const ordered=useMemo(()=>treeRows(m.layers),[m.layers]);
  const rows=ordered.filter(r=>(state==='all'||(state==='on'?r.visible:state==='off'?!r.visible:r.meta.editable))
    &&(!query||normalizeSearchText([r.meta.name,r.ref?.group,kinds[r.meta.geometryType]].join(' ')).includes(query)));
  const locked=m.loading||m.busy||m.doc.working||!!m.doc.pending;
  const hidden=(path:string)=>!filtered&&closed.has(path);
  const visible=rows.filter(r=>r.meta.readable&&!(r.ref?.group?.split('/').some((_,i,parts)=>hidden(parts.slice(0,i+1).join('/')))));
  const ids=visible.map(r=>r.meta.id);
  const [picked,pick]=useState<Set<string>>();
  const anchor=useRef('');
  const [dialog,edit]=useState<GroupEdit>();
  const [solo,remember]=useState<Set<string>>();
  const clear=()=>{pick(undefined);anchor.current=''};
  useEffect(()=>{clear();edit(undefined);remember(undefined)},[m.revision,m.doc.base]);
  useEffect(()=>{clear()},[filter,state]);
  const selected=ids.filter(id=>picked?.has(id));
  const active=m.layer?.meta.id;
  const batch=picked?selected:active&&ids.includes(active)?[active]:[];
  const targets=(id:string)=>selected.includes(id)?selected:[id];
  function select(id:string,e:{ctrlKey:boolean;metaKey:boolean;shiftKey:boolean}){
    const multi=e.ctrlKey||e.metaKey;
    if(!multi&&!e.shiftKey){
      clear();anchor.current=id;m.activate(id);return;
    }
    const next=pickLayers(ids,new Set(batch),anchor.current||active||'',id,e.shiftKey,multi);
    if(!e.shiftKey)anchor.current=id;
    pick(next);
    const focus=next.has(id)?id:[...next].pop();
    if(focus&&m.layers.some(r=>r.meta.id===focus&&r.visible)){m.choose(null);m.search('');m.setActive(focus)}
  }
  function context(e:React.MouseEvent<HTMLElement>|React.KeyboardEvent<HTMLElement>,row?:string,path?:string){
    e.preventDefault();e.stopPropagation();
    if(locked)return;
    const trigger=e.currentTarget.matches('button')?e.currentTarget:e.currentTarget.querySelector<HTMLElement>('button[draggable],button[aria-expanded]')??e.currentTarget;
    const box=trigger.getBoundingClientRect();
    const ids=path?(groups.get(path)??[]).map(r=>r.meta.id):row?targets(row):[];
    if(!ids.length)return;
    if(row&&!selected.includes(row)){pick(new Set([row]));}
    if(row)anchor.current=row;
    openMenu({ids,row,path,anchor:trigger,x:'clientX' in e?e.clientX:box.left,y:'clientY' in e?e.clientY:box.bottom});
  }
  function move(ids:string[],dir:number){
    const set=new Set(ids);
    const ordered=m.layers.filter(r=>r.meta.readable);
    const edge=dir<0?ordered.find(r=>set.has(r.meta.id)):ordered.slice().reverse().find(r=>set.has(r.meta.id));
    if(!edge)return;
    const other=ordered[ordered.indexOf(edge)+dir];
    if(other)m.orderLayers(set,other.meta.id,dir>0);
  }
  function key(e:React.KeyboardEvent<HTMLButtonElement>,row?:string,path?:string){
    if(e.key==='ContextMenu'||e.key==='F10'&&e.shiftKey){context(e,row,path);return}
    if(e.key==='Escape'){clear();return}
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'){
      e.preventDefault();e.stopPropagation();pick(new Set(ids));return;
    }
    if(path&&e.key==='F2'&&!filtered&&m.doc.allowed){
      e.preventDefault();edit({kind:'rename',from:path,ids:(groups.get(path)??[]).map(r=>r.meta.id)});return;
    }
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    const dir=e.key==='ArrowUp'?-1:1;
    if(e.altKey){
      if(!filtered&&e.key.startsWith('Arrow'))move(row?targets(row):(groups.get(path!)??[]).map(r=>r.meta.id),dir);
      return;
    }
    const list=Array.from(e.currentTarget.closest('.ovg-layer-dock')!.querySelectorAll<HTMLButtonElement>(
      e.shiftKey?'button[data-tree-layer]:enabled':'button[data-tree-layer]:enabled,button[data-tree-group]:enabled'));
    const next=list[e.key==='Home'?0:e.key==='End'?list.length-1:list.indexOf(e.currentTarget)+dir];
    if(next){
      if(e.shiftKey&&next.dataset.treeLayer){
        if(!anchor.current)anchor.current=row??active??'';
        select(next.dataset.treeLayer,e);
      }
      next.focus();
    }
  }
  function dragStart(e:React.DragEvent,keys:string[],from=''){
    branch.current=from;report('');
    dragged.current=keys;
    e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-ovg-layer','move');
    openMenu(undefined);
  }
  const endDrag=()=>{dragged.current=[];branch.current='';highlight('')};
  function allowDrop(e:React.DragEvent,id:string){
    if(!dragged.current.length||dragged.current.includes(id)||locked||filtered)return false;
    e.preventDefault();e.dataTransfer.dropEffect='move';return true;
  }
  function changeGroup(paths:Map<string,string>){
    m.regroup(paths);
    toggle(old=>new Set([...old].filter(path=>![...paths.values()].some(g=>belongs(g,path)))));
    clear();
  }
  return <>
    {dropError&&<p role="alert">{dropError} <button type="button" onClick={()=>report('')}>Đóng</button></p>}
    {menu&&!locked&&<TreeActions menu={menu} close={()=>openMenu(undefined)} edit={edit} filtered={filtered}
      isolate={keys=>{
        if(!solo)remember(new Set(m.layers.filter(r=>r.visible&&r.meta.readable).map(r=>r.meta.id)));
        m.choose(null);m.search('');m.visibility(new Set(keys));
      }}
      restore={solo?()=>{m.choose(null);m.visibility(solo);remember(undefined)}:undefined}/>}
    {dialog&&!locked&&<GroupDialog action={dialog} groups={[...groups.keys()]} close={()=>edit(undefined)} apply={changeGroup}/>}
    {m.scope.projectId?<LayerTools selected={batch.length} group={()=>edit({kind:'assign',ids:batch})} filter={searching} toggleFilter={()=>{setSearching(!searching);search('');setState('all')}} locked={locked} groups={filtered?[]:[...groups.keys()]} toggle={toggle}/>:<p>Mở dự án để quản lý lớp.</p>}
    {m.layers.length>0&&(!m.desktop||searching)&&<div className="gis-search"><IconSearch/><input type="search" aria-label="Tìm lớp" placeholder="Tìm lớp hoặc nhóm…" value={filter}
      onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){search('');setState('all');setSearching(false)}}}/>
      <select aria-label="Lọc lớp" value={state} onChange={e=>setState(e.target.value)}>
        <option value="all">Tất cả</option><option value="on">Đang hiện</option><option value="off">Đang ẩn</option>
        <option value="edit">Được sửa</option>
      </select></div>}
    {!rows.length&&filtered&&<small>Không có lớp phù hợp.</small>}
    {rows.map((row,index)=>{
      const parts=row.meta.readable?row.ref?.group?.split('/')??[]:[];
      const prev=rows[index-1];
      const paths=parts.map((_,i)=>parts.slice(0,i+1).join('/'));
      return <div key={row.meta.id}>
        {paths.map((path,i)=>{
          if((prev?.meta.readable&&inGroup(prev,path))||paths.slice(0,i).some(hidden))return null;
          const members=groups.get(path)??[];
          const count=members.filter(r=>r.visible).length;
          const all=count===members.length&&count>0;
          return <div className="ovg-group" key={path} style={{paddingLeft:i*10}}
            onContextMenu={e=>context(e,undefined,path)}
            data-drop={over==='group:'+path||undefined}
            onDragOver={e=>{
              if(!filtered&&!locked&&m.doc.allowed&&!invalidPath(path)&&dragged.current.length&&(branch.current?!belongs(path,branch.current):!dragged.current.every(id=>members.some(r=>r.meta.id===id)))){
                e.preventDefault();e.dataTransfer.dropEffect='move';highlight('group:'+path);
              }
            }}
            onDrop={e=>{
              if(over!=='group:'+path||invalidPath(path)||!m.doc.allowed||locked||filtered||!dragged.current.length)return;
              e.preventDefault();
              const from=branch.current,ids=dragged.current;
              try{
                changeGroup(from?groupPlan(m.layers,{kind:'rename',ids,from},path+'/'+from.split('/').pop()):
                  groupPlan(m.layers,{kind:'assign',ids},path));
              }catch(error){report(error instanceof Error?error.message:'Không thể chuyển nhóm.')}
              finally{endDrag()}
            }}>
            <input type="checkbox" aria-label={'Hiển thị nhóm '+path} disabled={locked||!members.length||filtered}
              ref={el=>{if(el)el.indeterminate=count>0&&!all;}} checked={all}
              onChange={()=>{m.choose(null);m.search('');m.showGroup(members,!all);}}/>
            <button type="button" data-tree-group={path} disabled={filtered} aria-expanded={!hidden(path)}
              draggable={!locked&&!filtered} onDragStart={e=>dragStart(e,members.map(r=>r.meta.id),path)} onDragEnd={endDrag}
              onKeyDown={e=>{if(!locked)key(e,undefined,path)}} onClick={()=>{
              const next=new Set(closed);if(!next.delete(path))next.add(path);toggle(next);
            }}><IconDown/><IconFolder/><strong>{parts[i]}</strong><small>{count}/{members.length}</small></button>
          </div>;
        })}
        {!paths.some(hidden)&&<div className="gis-layer" data-active={m.layer===row}
          data-picked={picked?.has(row.meta.id)||undefined}
          onContextMenu={e=>{if(row.meta.readable)context(e,row.meta.id)}}
          data-drop={over===row.meta.id||undefined}
          onDragOver={e=>{if(row.meta.readable&&allowDrop(e,row.meta.id))highlight(row.meta.id)}}
          onDrop={e=>{
            if(!row.meta.readable||!allowDrop(e,row.meta.id))return;
            const from=m.layers.findIndex(r=>dragged.current.includes(r.meta.id));
            const target=m.layers.indexOf(row);
            if(from>=0)m.orderLayers(new Set(dragged.current),row.meta.id,from<target);
            endDrag();
          }} style={{paddingLeft:7+parts.length*10}}>
          <input type="checkbox" aria-label={'Hiển thị '+row.meta.name} disabled={!row.meta.readable||locked}
            checked={row.visible} onChange={e=>{if(e.target.checked)m.activate(row.meta.id);
              else {m.show(row,false);if(m.layer===row)m.choose(null);}}}/>
          <label className="ovg-symbol"><Swatch row={row}/><input type="color" disabled={locked||!row.meta.readable} aria-label={'Màu '+row.meta.name} value={row.color} onChange={e=>m.paint(row.meta.id,e.target.value)}/></label>
          {m.desktop&&<button className="ovg-count" aria-label={'Xem đối tượng lớp '+row.meta.name} title="Danh sách đối tượng"
            disabled={locked||!row.meta.readable} onClick={()=>{clear();m.activate(row.meta.id);m.open('objects')}}>
            {row.meta.featureCount??row.features.length}</button>}
          <button disabled={locked||!row.meta.readable} onDoubleClick={e=>{if(!e.shiftKey&&!e.ctrlKey&&!e.metaKey){m.inspect(row.meta.id);m.open('details')}}}
            data-tree-layer={row.meta.id} aria-pressed={batch.includes(row.meta.id)}
            onClick={e=>select(row.meta.id,e)} title={row.meta.name}
            draggable={!locked&&!filtered} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown Shift+F10 Control+A"
            aria-description="Ctrl hoặc Shift để chọn nhiều lớp. Kéo hoặc dùng Alt và mũi tên để đổi thứ tự."
            onDragStart={e=>dragStart(e,targets(row.meta.id))} onDragEnd={endDrag}
            onKeyDown={e=>key(e,row.meta.id)}>
            <strong>{row.meta.name}</strong>
            <small>{!row.meta.readable?'Không thể đọc':[kinds[row.meta.geometryType]||row.meta.geometryType,
              row.meta.featureCount,row.meta.editable?'':'Chỉ đọc'].filter(v=>v!==null&&v!=='').join(' · ')}</small>
          </button>
          <button className="ovg-layer-settings" aria-label={'Thông tin lớp '+row.meta.name} title="Thông tin và ký hiệu lớp"
            disabled={locked||!row.meta.readable} onClick={()=>{clear();m.activate(row.meta.id);m.inspect(row.meta.id);m.open('details')}}>
            <IconSettings/>
          </button>
        </div>}

      </div>;
    })}
    {!m.desktop&&<MapDocumentPanel/>}
  </>;
}

export function LayerSettings({row}:{row:LayerState}){
  const m=useGis();
  const {meta,ref}=row;
  const [group,setGroup]=useState(ref?.group??'');
  useEffect(()=>setGroup(ref?.group??''),[ref?.group,m.doc.base]);
  const list=useId();
  const clean=cleanPath(group);
  const invalid=!!clean&&invalidPath(clean);
  const label=meta.fields.find(f=>f.id===ref?.display?.labelField)?.id??'';
  const groups=[...new Set(m.layers.flatMap(r=>r.ref?.group?[r.ref.group]:[]))];
  const style=ref?.style??{opacity:1,width:2,radius:5};
  const controls=([['opacity','Độ đậm',0,100],['width','Nét vẽ',1,12],['radius','Bán kính',2,20]] as const)
    .filter(([key])=>key==='opacity'||(key==='radius')===meta.geometryType.endsWith('Point'));
  return <div className="ovg-layer-editor">
    <button type="button" className="ovg-properties" aria-expanded={m.inspected===meta.id}
      onClick={()=>m.inspect(m.inspected===meta.id?'':meta.id)}><IconDown/>Thông tin và ký hiệu lớp</button>
    {m.inspected===meta.id&&<>
      <fieldset disabled={m.loading||m.busy||m.doc.working||!!m.doc.pending}>
        <label>Nhóm<span className="ovg-group-input"><input type="text" value={group} list={list} aria-label="Nhóm lớp"
          placeholder="Nhóm / nhóm con" onChange={e=>setGroup(e.target.value)}
          onKeyDown={e=>{if(e.key==='Enter'&&!invalid)m.configure(row,{group:clean});}}/>
          <datalist id={list}>{groups.map(s=><option key={s} value={s}/>)}</datalist>
          <button type="button" disabled={invalid||clean===(ref?.group??'')} onClick={()=>m.configure(row,{group:clean})}>Áp dụng</button></span></label>
        {invalid&&<small role="alert">Tối đa 4 cấp và 200 ký tự. Không để trống tên nhóm.</small>}
        <label>Nhãn<select aria-label="Trường nhãn" value={ref?.display?.labelHidden===true?'':label}
          onChange={e=>m.configure(row,{label:e.target.value})}>
          <option value="">Tắt nhãn</option>
          {meta.fields.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
        </select></label>
        {controls.map(([key,name,min,max])=>{
          const value=key==='opacity'?Math.round(style[key]*100):style[key];
          return <label key={key}>{name}<span className="ovg-style-slider">
            <input type="range" aria-label={name} min={min} max={max} value={value} step={key==='opacity'?1:0.5}
              onChange={e=>m.configure(row,{style:{[key]:Number(e.target.value)/(key==='opacity'?100:1)}})}/>
            <output>{value}{key==='opacity'?'%':' px'}</output>
          </span></label>;
        })}
        <small>{m.doc.allowed?'Lưu bản đồ để chia sẻ kiểu hiển thị.':'Chỉ xem trước trong phiên này.'}</small>
      </fieldset>
      <details><summary>Cấu trúc thuộc tính ({meta.fields.length})</summary>
        <dl>{meta.fields.map(f=><div key={f.id}><dt>{f.name}</dt><dd>{types[f.type]??f.type}{f.nullable?'':' · Bắt buộc'}</dd></div>)}</dl>
      </details>
      <details><summary>Nguồn dữ liệu</summary>
        <dl>{[['Hệ tọa độ','EPSG:'+meta.nativeCrs],['Đã tải',row.features.length+' / '+(meta.featureCount??'—')],
          ['Mã lớp',meta.id],['Mã nguồn',meta.sourceId],['Phiên bản',meta.contentRevision],['Cấu trúc',meta.schemaRevision]].map(([k,v])=>
          <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      </details>
    </>}
  </div>;
}
