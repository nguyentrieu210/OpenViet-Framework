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
  const [menu,openMenu]=useState('');
  const m=useGis();
  const [searching,setSearching]=useState(false);
  const [filter,search]=useState('');
  const [closed,toggle]=useState<Set<string>>(new Set());
  const query=normalizeSearchText(filter);
  useEffect(()=>{openMenu('');},[m.revision,filter,state]);
  const dragged=useRef('');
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
  const rows=m.layers.filter(r=>(state==='all'||(state==='on'?r.visible:state==='off'?!r.visible:r.meta.editable))
    &&(!query||normalizeSearchText([r.meta.name,r.ref?.group,kinds[r.meta.geometryType]].join(' ')).includes(query)));
  const locked=m.loading||m.busy||m.doc.working||!!m.doc.pending;
  const hidden=(path:string)=>!filtered&&closed.has(path);
  return <>
    {m.scope.projectId?<LayerTools filter={searching} toggleFilter={()=>{setSearching(!searching);search('');setState('all')}} locked={locked} groups={filtered?[]:[...groups.keys()]} toggle={toggle}/>:<p>Mở dự án để quản lý lớp.</p>}
    {m.layers.length>0&&(!m.desktop||searching)&&<div className="gis-search"><IconSearch/><input type="search" aria-label="Tìm lớp" placeholder="Tìm lớp hoặc nhóm…" value={filter}
      onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){search('');setState('all');setSearching(false)}}}/>
      <select aria-label="Lọc lớp" value={state} onChange={e=>setState(e.target.value)}>
        <option value="all">Tất cả</option><option value="on">Đang hiện</option><option value="off">Đang ẩn</option>
        <option value="edit">Được sửa</option>
      </select></div>}
    {!rows.length&&filtered&&<small>Không có lớp phù hợp.</small>}
    {rows.map((row,index)=>{
      const parts=row.ref?.group?.split('/')??[];
      const prev=rows[index-1];
      const paths=parts.map((_,i)=>parts.slice(0,i+1).join('/'));
      return <div key={row.meta.id}>
        {paths.map((path,i)=>{
          if((prev&&inGroup(prev,path))||paths.slice(0,i).some(hidden))return null;
          const members=groups.get(path)??[];
          const count=members.filter(r=>r.visible).length;
          const all=count===members.length&&count>0;
          return <div className="ovg-group" key={path} style={{paddingLeft:i*10}}>
            <input type="checkbox" aria-label={'Hiển thị nhóm '+path} disabled={locked||!members.length||filtered}
              ref={el=>{if(el)el.indeterminate=count>0&&!all;}} checked={all}
              onChange={()=>{m.choose(null);m.search('');m.showGroup(members,!all);}}/>
            <button type="button" disabled={filtered} aria-expanded={!hidden(path)} onClick={()=>{
              const next=new Set(closed);if(!next.delete(path))next.add(path);toggle(next);
            }}><IconDown/><IconFolder/><strong>{parts[i]}</strong><small>{count}/{members.length}</small></button>
          </div>;
        })}
        {!paths.some(hidden)&&<div className="gis-layer" data-active={m.layer===row}
          onContextMenu={e=>{e.preventDefault();if(!locked&&row.meta.readable)openMenu(row.meta.id);}}
          data-drop={over===row.meta.id||undefined}
          onDragOver={e=>{
            if(!dragged.current||dragged.current===row.meta.id||locked||filtered)return;
            e.preventDefault();e.dataTransfer.dropEffect='move';highlight(row.meta.id);
          }}
          onDrop={e=>{
            if(!dragged.current||locked||filtered)return;
            e.preventDefault();
            const from=m.layers.findIndex(r=>r.meta.id===dragged.current);
            if(from>=0&&from!==index)m.reorder(dragged.current,index-from);
            dragged.current='';highlight('');
          }} style={{paddingLeft:7+parts.length*10}}>
          <input type="checkbox" aria-label={'Hiển thị '+row.meta.name} disabled={!row.meta.readable||locked}
            checked={row.visible} onChange={e=>{if(e.target.checked)m.activate(row.meta.id);
              else {m.show(row,false);if(m.layer===row)m.choose(null);}}}/>
          <label className="ovg-symbol"><Swatch row={row}/><input type="color" disabled={locked||!row.meta.readable} aria-label={'Màu '+row.meta.name} value={row.color} onChange={e=>m.paint(row.meta.id,e.target.value)}/></label>
          {m.desktop&&<button className="ovg-count" aria-label={'Xem đối tượng lớp '+row.meta.name} title="Danh sách đối tượng"
            disabled={locked||!row.meta.readable} onClick={()=>{m.activate(row.meta.id);m.open('objects')}}>
            {row.meta.featureCount??row.features.length}</button>}
          <button disabled={locked||!row.meta.readable} onDoubleClick={()=>{m.inspect(row.meta.id);m.open('details')}} onClick={()=>m.activate(row.meta.id)} title={row.meta.name}
            draggable={!locked&&!filtered} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
            aria-description="Kéo để đổi thứ tự hoặc dùng Alt và mũi tên lên, xuống."
            onDragStart={e=>{dragged.current=row.meta.id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('application/x-ovg-layer','move');}}
            onDragEnd={()=>{dragged.current='';highlight('');}}
            onKeyDown={e=>{
              if(e.key==='F10'&&e.shiftKey){e.preventDefault();openMenu(row.meta.id);return;}
              if(!filtered&&e.altKey&&['ArrowUp','ArrowDown'].includes(e.key)){
                e.preventDefault();m.reorder(row.meta.id,e.key==='ArrowUp'?-1:1);
              }
            }}>
            <strong>{row.meta.name}</strong>
            <small>{!row.meta.readable?'Không thể đọc':[kinds[row.meta.geometryType]||row.meta.geometryType,
              row.meta.featureCount,row.meta.editable?'':'Chỉ đọc'].filter(v=>v!==null&&v!=='').join(' · ')}</small>
          </button>
          <button className="ovg-layer-settings" aria-label={'Thông tin lớp '+row.meta.name} title="Thông tin và ký hiệu lớp"
            disabled={locked||!row.meta.readable} onClick={()=>{m.activate(row.meta.id);m.inspect(row.meta.id);m.open('details')}}>
            <IconSettings/>
          </button>
        </div>}
        {menu===row.meta.id&&<div role="menu" aria-label={'Thao tác · '+row.meta.name} className="ovg-row-menu"
          onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))openMenu('')}}
          onKeyDown={e=>{if(e.key==='Escape')openMenu('')}}>
          <button autoFocus role="menuitem" disabled={locked} onClick={()=>{openMenu('');m.activate(row.meta.id);m.open('table')}}>Bảng thuộc tính</button>
          {m.desktop&&<button role="menuitem" disabled={locked} onClick={()=>{openMenu('');m.activate(row.meta.id);m.open('objects')}}>Danh sách đối tượng</button>}
          <button role="menuitem" disabled={locked||!row.visible||!row.features.length} onClick={()=>{openMenu('');m.activate(row.meta.id);m.open('map');m.fitLayer(n=>n+1)}}>Phóng tới lớp</button>
          <button role="menuitem" disabled={locked} onClick={()=>{openMenu('');m.activate(row.meta.id);m.inspect(row.meta.id);m.open('details')}}>Thuộc tính và ký hiệu</button>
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
  const clean=group.split('/').map(s=>s.trim()).join('/');
  const invalid=!!clean&&(Array.from(clean).length>200||clean.split('/').length>4||clean.split('/').some(s=>!s));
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
