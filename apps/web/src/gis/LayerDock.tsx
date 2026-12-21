import {useRef, useState, type ReactNode, type KeyboardEvent} from 'react';
import { IconArrowDown, IconArrowUp, IconCamera, IconClose, IconCloud, IconDown, IconEye,
  IconEyeInvisible, IconFilter, IconFolder, IconFolderAdd, IconPlus, IconPublic, IconRight,
  IconSearch, IconStorage, IconUpload, IconEdit, IconFolderDelete } from '@arco-design/web-react/icon';
import {normalizeSearchText} from '@openviet-framework/workbench';
import {BasemapPicker, type Terrain as Source} from '@openviet-framework/workbench/gis/map';
import type {LocalLayer} from './HostedGis';
import {LayerStyle, LayerSymbol} from './LayerStyle';
import './layerDock.css';

type Props = {
  ortho?:{visible:boolean;show:(v:boolean)=>void;opacity:number;setOpacity:(v:number)=>void;fit:()=>void};
  layers:LocalLayer[]; layer?:LocalLayer; pending:boolean;
  apply:(layers:LocalLayer[], focus?:string)=>void;
  info:()=>void; open:()=>void; onCloud:()=>void; onFlycam?:()=>void; close:()=>void;
  terrain:Source; changeTerrain:(value:Source)=>void;
  grid:boolean; changeGrid:(value:boolean)=>void; children:ReactNode;
};

function Tool({name,disabled,run,children}:{name:string;disabled?:boolean;run:()=>void;children:ReactNode}){
  return <button type="button" className="ld-tool" title={name} aria-label={name} disabled={disabled} onClick={run}>{children}</button>;
}

function Disclosure({title,icon,children,open=true}:{title:string;icon:ReactNode;children:ReactNode;open?:boolean}){
  const [expanded,set]=useState(open);
  return <section className="ld-section">
    <button type="button" className="ld-heading" aria-expanded={expanded} onClick={()=>set(!expanded)}>
      {expanded?<IconDown/>:<IconRight/>}{icon}{title}
    </button>
    {expanded && <div className="ld-links">{children}</div>}
  </section>;
}

export function LayerDock({ortho,layers,layer,pending,apply,info,open,onCloud,onFlycam,close,terrain,changeTerrain,grid,changeGrid,children}:Props) {
  const [filter,setFilter]=useState('');
  const [state,setStatus]=useState('all');
  const [collapsed,fold]=useState<string[]>([]);
  const [picked,pick]=useState<string[]>([]);
  const [editing,edit]=useState<'layer'|'group'|null>(null);
  const [name,setName]=useState('');
  const [editTarget,target]=useState('');
  const dock=useRef<HTMLElement>(null);
  const needle=normalizeSearchText(filter.trim());
  const visible=layers.filter(l=>normalizeSearchText((l.group??'')+' '+l.name).includes(needle) &&
    (state==='all'||l.visible===(state==='shown')));
  const matches=new Set(visible);
  const selection=layers.filter(l=>l===layer||picked.includes(l.id));
  const index=layer?layers.indexOf(layer):-1;
  const isOpen=(group:string)=>!!needle || state!=='all'|| !collapsed.includes(group);
  const choose=(l:LocalLayer,extend=false)=>{
    edit(null);
    pick(extend ? selection.map(item=>item.id) : []);
    apply(layers,l.id);
  };
  function show(rows:LocalLayer[],value:boolean,solo=false) {
    const next=layers.map(l=>rows.includes(l)?{...l,visible:value}:solo?{...l,visible:false}:l);
    const keep=next.find(l=>l.id===layer?.id);
    const focus=value && rows.length===1 ? rows[0] : keep?.visible ? keep : next.find(l=>l.visible);
    apply(next,focus?.id);
  }
  function move(step:number){
    if(index<0||!layer)return;
    const target=layers[index+step];
    if(!target)return;
    // Move past an adjacent group as a unit. Reordering must not silently reassign membership.
    const next=layers.slice();
    if(target.group===layer.group){
      next.splice(index,1);
      next.splice(index+step,0,layer);
    }else{
      const own=layer.group?layers.filter(l=>l.group===layer.group):[layer];
      const adjacent=target.group?layers.filter(l=>l.group===target.group):[target];
      const start=layers.indexOf(step<0?adjacent[0]:own[0]);
      const order=step<0?[...own,...adjacent]:[...adjacent,...own];
      next.splice(start,order.length,...order);
    }
    apply(next);
    pick([]);
  }
  function begin(mode:'layer'|'group',item=layer){
    target(item?.id??'');
    setName(mode==='layer'?item?.name??'':'');
    edit(mode);
  }
  function save(){
    const title=name.trim();
    if(!title||!layer)return;
    if(editing==='layer'){
      apply(layers.map(l=>l===layer?{...l,name:title}:l));
    }else{
      const members=layers.filter(l=>selection.includes(l)||l.group===title);
      const rest=layers.filter(l=>!members.includes(l));
      const insertion=rest.findIndex(l=>layers.indexOf(l)>index && (!l.group || l.group!==layer.group));
      rest.splice(insertion<0?rest.length:insertion,0,...members.map(l=>({...l,group:title})));
      apply(rest); fold(collapsed.filter(g=>g!==title));pick([]);
    }
    edit(null);setFilter('');setStatus('all');
  }
  function navigate(e:KeyboardEvent<HTMLButtonElement>,row:LocalLayer){
    if(e.key==='F2'){e.preventDefault();choose(row);begin('layer',row);return;}
    const order=visible.filter(l=>!l.group||isOpen(l.group));
    const i=order.indexOf(row);
    const position=({ArrowUp:i-1,ArrowDown:i+1,Home:0,End:order.length-1} as Record<string,number>)[e.key];
    if(position===undefined)return;
    e.preventDefault();e.stopPropagation();
    const next=order[position];
    if(!next)return;
    choose(next,e.shiftKey);
    dock.current?.querySelector<HTMLButtonElement>('[data-row="'+next.id+'"]')?.focus();
  }
  const groups=new Map<string,LocalLayer[]>();
  for(const l of layers)if(l.group)groups.set(l.group,[...groups.get(l.group)??[],l]);
  const row=(l:LocalLayer)=><div className="ld-row" data-active={selection.includes(l)} data-nested={!!l.group} key={l.id}>
    <input type="checkbox" checked={l.visible} aria-label={'Hiển thị '+l.name} title="Alt + bấm để chỉ hiện lớp này"
      onChange={e=>{const solo=(e.nativeEvent as MouseEvent).altKey;show([l],solo||e.target.checked,solo)}}/>
    <LayerStyle row={l} update={patch=>apply(layers.map(item=>item.id===l.id?{...item,...patch}:item))}/>
    <button type="button" className="ld-name" data-row={l.id} title={l.name+' · '+l.features.length+' đối tượng'} aria-pressed={selection.includes(l)}
      onClick={e=>choose(l,e.ctrlKey||e.metaKey||e.shiftKey)} onKeyDown={e=>navigate(e,l)}>{l.name}</button>
    <small>{l.features.length}</small>
    <Tool name={'Đóng lớp '+l.name} disabled={pending} run={()=>{
      const next=layers.filter(item=>item!==l);
      apply(next,l===layer?(next.find(item=>item.visible)??next[0])?.id:layer?.id);pick([]);
    }}><IconClose/></Tool>
  </div>;
  return <aside ref={dock} aria-label="Quản lý lớp" className="ld">
    <Disclosure title="Trình duyệt" icon={<IconFolder/>}>
      <button type="button" disabled={pending} onClick={open}><IconFolder/>Tệp trên máy<small>Vector · Dự án</small></button>
      {onFlycam && <button type="button" onClick={onFlycam}><IconCamera/>Ảnh Flycam<IconRight/></button>}
      <button type="button" onClick={onCloud}><IconCloud/>Tệp ứng dụng<IconRight/></button>
    </Disclosure>
    <div className="ld-heading"><IconStorage/>Lớp dữ liệu <small>{layers.length+(ortho?1:0)}</small>
      <Tool name="Ẩn quản lý lớp" run={close}><IconClose/></Tool>
    </div>
    <div className="ld-tools" role="toolbar" aria-label="Công cụ lớp">
      <Tool name="Thêm lớp" disabled={pending} run={open}><IconPlus/></Tool>
      <Tool name="Tạo nhóm từ lớp đã chọn" disabled={!layer} run={()=>begin('group')}><IconFolderAdd/></Tool>
      <Tool name="Bỏ nhóm" disabled={!layer?.group} run={()=>apply(layers.map(l=>l.group===layer?.group?{...l,group:undefined}:l))}><IconFolderDelete/></Tool>
      <i/>
      <Tool name="Hiện tất cả lớp" disabled={!layers.length&&!ortho} run={()=>{ortho?.show(true);if(layers.length)show(layers,true)}}><IconEye/></Tool>
      <Tool name="Ẩn tất cả lớp" disabled={!layers.length&&!ortho} run={()=>{ortho?.show(false);if(layers.length)show(layers,false)}}><IconEyeInvisible/></Tool>
      <i/>
      <Tool name="Đưa lớp lên" disabled={index<=0} run={()=>move(-1)}><IconArrowUp/></Tool>
      <Tool name="Đưa lớp xuống" disabled={index<0||index>=layers.length-1} run={()=>move(1)}><IconArrowDown/></Tool>
      <Tool name="Thông tin lớp" disabled={!layer} run={info}><IconStorage/></Tool>
      <Tool name="Đổi tên lớp" disabled={!layer} run={()=>begin('layer')}><IconEdit/></Tool>
    </div>
    {editing && layer && layer.id===editTarget && <form className="ld-edit" onSubmit={e=>{e.preventDefault();save();}}>
      <input autoFocus maxLength={96} aria-label={editing==='group'?'Tên nhóm':'Tên lớp'} placeholder={editing==='group'?'Tên nhóm':'Tên lớp'}
        value={name} onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')edit(null)}}/>
      <button type="submit" disabled={!name.trim()}>Lưu</button><Tool name="Hủy" run={()=>edit(null)}><IconClose/></Tool>
    </form>}
    <div className="ld-filter">
      <IconSearch/><input aria-label="Lọc lớp theo tên" type="search" placeholder="Lọc lớp theo tên…" value={filter} onChange={e=>setFilter(e.target.value)}/>
      <label data-active={state!=='all'} title="Lọc trạng thái lớp"><IconFilter/><select aria-label="Trạng thái lớp" value={state} onChange={e=>setStatus(e.target.value)}>
        <option value="all">Tất cả lớp</option><option value="shown">Đang hiện</option><option value="hidden">Đang ẩn</option>
      </select></label>
    </div>
    <div className="ld-tree" role="group" aria-label="Cây lớp">
      {ortho && normalizeSearchText('Bình đồ Flycam').includes(needle) && (state==='all'||ortho.visible===(state==='shown')) && (
        <div style={{display:'grid',gap:6,padding:8,background:'var(--surface-page)'}}>
          <label><input type="checkbox" checked={ortho.visible} onChange={e=>ortho.show(e.target.checked)}/> Bình đồ Flycam</label>
          <label>Độ đậm <input aria-label="Độ đậm ảnh" style={{width:'45%'}} type="range" min="0" max="100" value={ortho.opacity} onChange={e=>ortho.setOpacity(+e.target.value)}/> {ortho.opacity}%</label>
          <button type="button" onClick={ortho.fit}>Về vùng ảnh</button>
          <small>Lớp 2D tạm trên máy · không kèm trong tệp dự án</small>
        </div>
      )}
      {!layer?<button type="button" className="ld-drop" onClick={open} disabled={pending}><IconUpload/><b>Thêm lớp dữ liệu</b><span>GeoJSON, KML, GPX, CSV, Shapefile ZIP</span></button>:
        !visible.length?<button type="button" className="ld-clear" onClick={()=>{setFilter('');setStatus('all')}}>Không có lớp phù hợp · Xóa bộ lọc</button>:
        layers.map(l=>{
          if(!l.group)return matches.has(l)?row(l):null;
          const group=l.group,items=groups.get(group)!;
          if(items[0]!==l||!items.some(item=>matches.has(item)))return null;
          const all=items.every(item=>item.visible);
          return <div key={'g:'+group} className="ld-group">
            <div className="ld-row">
              <button type="button" className="ld-tool" aria-label={'Nhóm '+group} aria-expanded={isOpen(group)}
                onClick={()=>{setFilter('');setStatus('all');fold(isOpen(group)?[...collapsed,group]:collapsed.filter(g=>g!==group))}}>
                {isOpen(group)?<IconDown/>:<IconRight/>}
              </button>
              <input type="checkbox" aria-label={'Hiển thị nhóm '+group} checked={all} ref={el=>{if(el)el.indeterminate=!all&&items.some(l=>l.visible)}} onChange={()=>show(items,!all)}/>
              <IconFolder/><strong>{group}</strong><small>{items.length}</small>
            </div>
            {isOpen(group)&&items.filter(item=>matches.has(item)).map(row)}
          </div>;
        })}
    </div>
    {children && <section className="gis-panel ld-features">{children}</section>}
    <Disclosure title="Bản đồ nền" icon={<IconPublic/>}>
      <label className="ld-terrain">Nền 2D
        <BasemapPicker value={terrain} change={changeTerrain}/>
      </label>
      <small className="ld-disclosure">Chọn Google để tải ảnh vùng đang xem từ Google.</small>
      <label><input type="checkbox" checked={grid} onChange={e=>changeGrid(e.target.checked)}/>Lưới tọa độ<small>WGS 84</small></label>
    </Disclosure>
    <Disclosure title="Chú giải" icon={<IconStorage/>} open={false}>
      {!layers.some(l=>l.visible)&&<span>Chưa có lớp hiển thị</span>}
      {layers.filter(l=>l.visible).map(l=><div key={l.id}><LayerSymbol row={l}/><span>{l.name}</span><small>{l.features.length}</small></div>)}
    </Disclosure>
  </aside>;
}
