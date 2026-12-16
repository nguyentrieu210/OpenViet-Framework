import {ClassLegend} from './ClassificationEditor';
import {renderer} from './styleRules';
import {classesFor} from './classification';
import {LayerRowTools,LayerAlias,indicators} from './LayerRowTools';
import {BatchStyle} from './LabelEditor';
import {groupPlan,belongs,invalidPath,pickLayers,treeRows,type GroupEdit} from './layerTree';
import {TreeActions,GroupDialog,DetachDialog,type TreeMenu} from './LayerActions';
import {useEffect,useMemo,useRef,useState} from 'react';
import {IconDown,IconFolder,IconSearch,IconSettings} from '@arco-design/web-react/icon';
import {normalizeSearchText} from '../registries';
import {outsideScale} from './symbolLegend';
import {useFrameFilter,useGis} from './projectModel';
import type {LayerState} from './useProject';
import {LayerTools,Swatch} from './LayerDock';
import {MapDocumentPanel} from './MapDocumentPanel';
import './projectLayers.css';

const kinds:Record<string,string>={Point:'Điểm',LineString:'Đường',Polygon:'Vùng'};
const inGroup=(row:LayerState,path:string)=>row.ref?.group===path||row.ref?.group?.startsWith(path+'/');
export function LayerTree(){
  const [state,setState]=useState('all');
  const [menu,openMenu]=useState<TreeMenu>();
  const m=useGis();
  const [searching,setSearching]=useState(false);
  const [filter,search]=useState('');
  const [folded,fold]=useState<Set<string>>(new Set());
  const [closed,toggle]=useState<Set<string>>(new Set());
  const selectionCounts=useMemo(()=>{
    const counts=new Map<string,number>();
    for(const {layerId} of m.selection)counts.set(layerId,(counts.get(layerId)??0)+1);
    return counts;
  },[m.selection]);
  const [alias,rename]=useState('');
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
  const inFrame=useFrameFilter(state==='view'&&!m.alternate);
  useEffect(()=>{if(m.alternate&&state==='view')setState('all')},[m.alternate,state]);
  const filtered=!!query||state!=='all';
  const ordered=useMemo(()=>treeRows(m.layers),[m.layers]);
  const rows=ordered.filter(r=>(state==='all'||(state==='view'?r.visible&&r.meta.readable&&inFrame?.has(r.meta.id):state==='on'?r.visible:state==='off'?!r.visible:r.meta.editable))
    &&(!query||normalizeSearchText([r.meta.name,m.prefs.get(r.meta.id)?.alias,r.ref?.group,kinds[r.meta.geometryType]].join(' ')).includes(query)));
  const locked=m.loading||m.busy||m.doc.working||!!m.doc.pending;
  const hidden=(path:string)=>!filtered&&closed.has(path);
  const visible=rows.filter(r=>r.meta.readable&&!(r.ref?.group?.split('/').some((_,i,parts)=>hidden(parts.slice(0,i+1).join('/')))));
  const ids=visible.map(r=>r.meta.id);
  const [picked,pick]=useState<Set<string>>();
  const anchor=useRef('');
  const [removing,detach]=useState<string[]>();
  const [dialog,edit]=useState<GroupEdit>();
  const [solo,remember]=useState<Set<string>>();
  const clear=()=>{pick(undefined);anchor.current=''};
  useEffect(()=>{clear();detach(undefined);edit(undefined);remember(undefined)},[m.revision,m.doc.base]);
  useEffect(()=>{clear()},[filter,state]);
  const selected=ids.filter(id=>picked?.has(id));
  const active=m.layer?.meta.id;
  const batch=picked?selected:active&&ids.includes(active)?[active]:[];
  const targets=(id:string)=>selected.includes(id)?selected:[id];
  function isolate(keys:string[]){
    if(!solo)remember(new Set(m.layers.filter(r=>r.visible&&r.meta.readable).map(r=>r.meta.id)));
    m.choose(null);m.search('');m.visibility(new Set(keys));
  }
  function restore(){
    if(solo){m.choose(null);m.visibility(solo);remember(undefined)}
  }
  function select(id:string,e:{ctrlKey:boolean;metaKey:boolean;shiftKey:boolean}){
    const multi=e.ctrlKey||e.metaKey;
    if(!multi&&!e.shiftKey){
      clear();anchor.current=id;m.activate(id,false);return;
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
    const trigger=e.currentTarget.matches('button')?e.currentTarget:e.currentTarget.querySelector<HTMLElement>('button[data-tree-layer],button[data-tree-group]')??e.currentTarget;
    const box=trigger.getBoundingClientRect();
    const ids=path?(groups.get(path)??[]).map(r=>r.meta.id):row?targets(row):[];
    if(!ids.length)return;
    if(row&&!selected.includes(row)){pick(new Set([row]));}
    if(row)anchor.current=row;
    openMenu({ids,row,path,anchor:trigger,x:e.type==='contextmenu'&&'clientX' in e?e.clientX:box.left,y:e.type==='contextmenu'&&'clientY' in e?e.clientY:box.bottom});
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
    if(row&&m.desktop&&!e.nativeEvent.isComposing&&!e.shiftKey&&!e.altKey&&!e.ctrlKey&&!e.metaKey&&['F2','F7'].includes(e.key)){
      e.preventDefault();e.stopPropagation();
      if(e.key==='F2')rename(row);
      else {clear();m.activate(row,false);m.open('style')}
      return;
    }
    if(row&&e.key==='Enter'&&e.altKey){e.preventDefault();m.showProperties(row);return}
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
  function changeGroup(paths:Map<string,string>,from?:string,to?:string){
    m.regroup(paths,from,to);
    toggle(old=>new Set([...old].filter(path=>![...paths.values()].some(g=>belongs(g,path)))));
    clear();
  }
  return <>
    {dropError&&<p role="alert">{dropError} <button type="button" onClick={()=>report('')}>Đóng</button></p>}
    {menu&&!locked&&<TreeActions detach={detach} menu={menu} close={()=>openMenu(undefined)} edit={edit} filtered={filtered}
      rename={rename} isolate={isolate} restore={solo?restore:undefined}/>}
    {removing&&!locked&&<DetachDialog ids={removing} close={applied=>{
      detach(undefined);if(applied){clear();remember(undefined)}
    }}/>}
    {dialog&&!locked&&<GroupDialog action={dialog} groups={[...groups.keys()]} close={()=>edit(undefined)} apply={changeGroup}/>}
    {m.scope.projectId?<LayerTools selected={batch.length} group={()=>edit({kind:'assign',ids:batch})} filter={searching} toggleFilter={()=>{setSearching(!searching);search('');setState('all')}} locked={locked} groups={filtered?[]:[...groups.keys()]} toggle={toggle}/>:<p>Mở dự án để quản lý lớp.</p>}
    {batch.length>1&&<BatchStyle ids={batch} locked={locked}/>}
    {m.layers.length>0&&(!m.desktop||searching)&&<div className="gis-search"><IconSearch/><input type="search" aria-label="Tìm lớp" placeholder="Tìm lớp hoặc nhóm…" value={filter}
      onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){search('');setState('all');setSearching(false)}}}/>
      <select aria-label="Lọc lớp" value={state} onChange={e=>setState(e.target.value)}>
        <option value="all">Tất cả</option><option value="on">Đang hiện</option><option value="off">Đang ẩn</option>
        <option value="edit">Được sửa</option>
        {m.desktop&&!m.alternate&&<option value="view">Trong khung 2D</option>}
      </select></div>}
    {!rows.length&&filtered&&<small>{state==='view'&&!inFrame?'Đang xác định vùng nhìn…':state==='view'?'Không có hình đã tải phù hợp trong khung.':'Không có lớp phù hợp.'}</small>}
    {rows.map((row,index)=>{
      const parts=row.meta.readable?row.ref?.group?.split('/')??[]:[];
      const prev=rows[index-1];
      const {id,name,featureCount,readable}=row.meta;
      const display=readable&&m.prefs.get(id)?.alias||name;
      const count=featureCount??(row.features.length?row.features.length+'+':'—');
      const chosen=selectionCounts.get(id)??(m.selected?.layerId===id?1:0);
      const classified=classesFor(row)||!!renderer(row)?.rules.length;
      const distant=readable&&outsideScale(row,m.coverage?.zoom);
      const indicator=readable?indicators(row):'';
      const paths=parts.map((_,i)=>parts.slice(0,i+1).join('/'));
      return <div key={row.meta.id}>
        {paths.map((path,i)=>{
          if((prev?.meta.readable&&inGroup(prev,path))||paths.slice(0,i).some(hidden))return null;
          const members=groups.get(path)??[];
          const count=members.filter(r=>r.visible).length;
          const exclusive=m.exclusive.has(path);
          const all=count>0&&(exclusive||count===members.length);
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
                  groupPlan(m.layers,{kind:'assign',ids},path),from||undefined,from?path+'/'+from.split('/').pop():undefined);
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
            }}><IconDown/><IconFolder/><strong>{parts[i]}</strong><small title={exclusive?'Chỉ hiện một lớp trong nhóm':undefined}>{exclusive?'◉ ':''}{count}/{members.length}</small></button>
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
          }} style={{paddingLeft:Math.min(4,parts.length)*9+4}}>
          {classified&&<button type="button" className="ovg-class-toggle" aria-label={'Chú giải lớp '+name}
            aria-expanded={!folded.has(id)} onClick={()=>fold(old=>{
              const next=new Set(old);if(!next.delete(id))next.add(id);return next;
            })}><IconDown/></button>}
          <input type="checkbox" aria-label={'Hiển thị '+row.meta.name} disabled={!row.meta.readable||locked}
            title="Alt + nhấp để cô lập hoặc khôi phục lớp"
            checked={row.visible} onChange={e=>{
              if((e.nativeEvent as MouseEvent).altKey){
                if(solo&&row.visible&&!m.layers.some(r=>r!==row&&r.visible))restore();else isolate([id]);
                return;
              }
              if(e.target.checked)m.activate(row.meta.id);
              else {m.show(row,false);if(m.layer===row)m.choose(null);}}}/>
          <label className="ovg-symbol" title={classified?'Chỉnh bảng màu lớp':m.desktop?'Chỉnh nhanh kiểu lớp · Nhấp đúp mở thuộc tính · Shift + nhấp chọn màu':'Chọn màu'}>
            <Swatch row={row}/><input type="color"
            onClick={e=>{
              if(!classified&&(!m.desktop||e.shiftKey))return;
              e.preventDefault();
              if(e.detail<=1){clear();m.activate(id,false);m.open('style')}
            }}
            onDoubleClick={e=>{if(m.desktop&&!e.shiftKey)m.showProperties(id)}} disabled={locked||!row.meta.readable} aria-label={'Màu '+row.meta.name} value={row.color} onChange={e=>m.paint(row.meta.id,e.target.value)}/></label>
          {m.desktop&&<button className="ovg-count" aria-label={'Xem đối tượng lớp '+row.meta.name} title={readable?'Đã chọn '+chosen+' · Đã tải '+row.features.length+' · Tổng '+(featureCount??'chưa rõ'):'Không thể đọc'}
            disabled={locked||!row.meta.readable} onClick={()=>{clear();m.activate(row.meta.id);m.open('objects')}}>
            {readable?count+(chosen?'/'+chosen:''):'—'}</button>}
          {alias===id&&readable?<LayerAlias row={row} finish={()=>rename('')}/>:
          <button disabled={locked||!row.meta.readable} onDoubleClick={e=>{if(!e.shiftKey&&!e.ctrlKey&&!e.metaKey){m.showProperties(row.meta.id)}}}
            data-tree-layer={row.meta.id} data-out-of-scale={distant||undefined} aria-pressed={batch.includes(row.meta.id)}
            onClick={e=>select(row.meta.id,e)} title={row.meta.name}
            draggable={!locked&&!filtered} aria-keyshortcuts="F2 F7 Alt+Enter Alt+ArrowUp Alt+ArrowDown Shift+F10 Control+A"
            aria-description="Ctrl hoặc Shift để chọn nhiều lớp. Kéo hoặc dùng Alt và mũi tên để đổi thứ tự."
            onDragStart={e=>dragStart(e,targets(row.meta.id))} onDragEnd={endDrag}
            onKeyDown={e=>key(e,row.meta.id)}>
            <strong title={readable?[display,kinds[row.meta.geometryType]||row.meta.geometryType,
              'EPSG:'+row.meta.nativeCrs,count+' đối tượng',m.prefs.get(id)?.locked?'Đã khóa':row.meta.editable?'Có thể sửa':'Chỉ đọc',indicator,distant?'Ngoài tỷ lệ':''].filter(Boolean).join(' · '):undefined}>{display}</strong>
            <small>{!row.meta.readable?'Không thể đọc':[kinds[row.meta.geometryType]||row.meta.geometryType,
              row.meta.featureCount,row.meta.editable?'':'Chỉ đọc'].filter(v=>v!==null&&v!=='').join(' · ')}</small>
          </button>}
          {m.desktop&&readable&&alias!==id&&<>
            {indicator&&<span className="ovg-rule" title={indicator}>{indicator}</span>}
            <LayerRowTools row={row} disabled={locked} more={e=>context(e,id)}/>
          </>}
          <button className="ovg-layer-settings" aria-label={'Kiểu lớp '+row.meta.name} title="Chỉnh nhanh kiểu lớp"
            disabled={locked||!row.meta.readable} onClick={()=>{clear();m.activate(row.meta.id,false);m.open('style')}}>
            <IconSettings/>
          </button>
        </div>}
        {classified&&!folded.has(id)&&!paths.some(hidden)&&<ClassLegend row={row} items={id===m.filteredLayerId?m.rows:undefined} indent={Math.min(4,parts.length)*9+8}/>}
      </div>;
    })}
    {!m.desktop&&<MapDocumentPanel/>}
  </>;
}
