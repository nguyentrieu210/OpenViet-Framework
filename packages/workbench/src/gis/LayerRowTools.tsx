import {density} from './density';
import {IconEdit,IconLock,IconMore,IconUnlock} from '@arco-design/web-react/icon';
import {useRef} from 'react';
import type {GisEditMode} from './GisMap';
import {editableDraft} from './mapGeometry';
import {labelField,rulesFor} from './mapLabels';
import {useGis} from './projectModel';
import type {LayerState} from './useProject';

export function indicators(row:LayerState){
  const {minZoom,maxZoom,filterField}=rulesFor(row);
  const opacity=row.ref?.style?.opacity??1;
  const d=density(row);
  return [d?.mode==='cluster'?'Cụm · đã tải':d?.mode==='heat'?'Nhiệt · đã tải':'',opacity<1?Math.round(opacity*100)+'%':'',minZoom>0||maxZoom<22?'Z'+minZoom+'–'+maxZoom:'',
    filterField?'Lọc':'' ].filter(Boolean).join(' · ');
}

export function LayerAlias({row,finish}:{row:LayerState;finish:()=>void}){
  const m=useGis();
  const {id,name}=row.meta;
  const done=useRef(false);
  function close(input:HTMLInputElement,save:boolean){
    if(done.current)return;
    done.current=true;
    const value=input.value.trim();
    if(save)m.changePref(id,{alias:value===name?'':value});
    finish();
  }
  return <input type="text" className="ovg-alias" aria-label="Tên hiển thị riêng" title="Tên riêng trên thiết bị này. Để trống để dùng tên gốc."
    autoFocus onFocus={e=>e.target.select()} maxLength={100} defaultValue={m.prefs.get(id)?.alias||name}
    onBlur={e=>close(e.currentTarget,true)} onKeyDown={e=>{
      e.stopPropagation();
      if(!e.nativeEvent.isComposing&&(e.key==='Escape'||e.key==='Enter')){
        e.preventDefault();close(e.currentTarget,e.key==='Enter');
      }
    }}/>;
}

export function LayerRowTools({row,disabled,more}:{row:LayerState;disabled:boolean;more:React.MouseEventHandler<HTMLButtonElement>}){
  const m=useGis();
  const {id,name,fields,geometryType,editable,canGeometry,canCreate}=row.meta;
  const pref=m.prefs.get(id);
  const locked=!!pref?.locked;
  const picking=!pref?.skip;
  const field=labelField(row)||!!row.ref?.display?.labelExpression;
  const visible=!!field&&!row.ref?.display?.labelHidden;
  const first=fields.find(f=>f.id==='name')??fields.find(f=>f.type==='text')??fields[0];
  const pen=m.layer===row&&!!m.drawing;
  const vertex=m.layer===row&&canGeometry&&m.feature&&editableDraft(m.feature.geometry);
  const create=canCreate&&['Point','LineString','Polygon'].includes(geometryType);
  const hint=locked?'Lớp đã khóa':!editable?'Lớp chỉ đọc':!row.visible?'Hiện lớp trước khi sửa':
    pen?'Dừng chỉnh sửa':vertex?'Sửa đỉnh đối tượng đang chọn':create?'Vẽ đối tượng mới':'Chọn đối tượng để sửa đỉnh';
  const style=()=>{m.activate(id,false);m.open('style')};
  function edit(){
    if(pen){if(window.confirm('Dừng chỉnh sửa và bỏ nét vẽ chưa lưu?'))m.cancel();return}
    if(!vertex)m.activate(id);
    m.draw(vertex?'edit':geometryType as GisEditMode);m.open('map');
  }
  return <>
    <span className="ovg-row-tools">
      <button type="button" aria-label={'Cho phép chọn '+name} aria-pressed={picking} disabled={disabled}
        title={picking?'Đang cho phép chọn trên bản đồ':'Bỏ qua khi chọn trên bản đồ'} onClick={()=>m.changePref(id,{skip:picking})}>
        <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" fill="none">
          <path d="M3 1.5 13.5 9 8.8 9.3 6 13.8Z"/>{!picking&&<path d="M2 14 14 2"/>}
        </svg>
      </button>
      <button type="button" aria-label={'Nhãn lớp '+name} aria-pressed={visible} disabled={disabled||!m.doc.allowed}
        title={!m.doc.allowed?'Bản đồ chỉ đọc':(visible?'Ẩn nhãn':'Hiện nhãn')+' · Chuột phải để chỉnh kiểu'}
        onContextMenu={e=>{e.preventDefault();e.stopPropagation();style()}}
        onClick={()=>field?m.restyle([id],{hidden:visible}):first?m.restyle([id],{field:first.id}):style()}>Aa</button>
      <button type="button" aria-label={'Chỉnh sửa '+name} aria-pressed={pen} title={hint}
        disabled={!pen&&(disabled||!row.visible||row.pending||!!row.error||(!vertex&&!create))} onClick={edit}><IconEdit/></button>
      <button type="button" aria-label={'Khóa chỉnh sửa '+name} aria-pressed={locked||!editable}
        title={locked?'Mở khóa trên thiết bị này':editable?'Khóa chỉnh sửa trên thiết bị này':'Lớp chỉ đọc'}
        disabled={disabled||(!editable&&!locked)} onClick={()=>m.changePref(id,{locked:!locked})}>
        {locked||!editable?<IconLock/>:<IconUnlock/>}
      </button>
    </span>
    <button type="button" className="ovg-row-more" aria-label={'Thao tác lớp '+name} aria-haspopup="menu"
      title="Thao tác lớp (Shift+F10)" disabled={disabled} onClick={more}><IconMore/></button>
  </>;
}
