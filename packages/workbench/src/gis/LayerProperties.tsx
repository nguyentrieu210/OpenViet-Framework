import {displayTitles} from './layerPreferences';
import {useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {IconClose,IconInfoCircle,IconStorage,IconPalette,IconList,IconTags,IconFilter,IconEye} from '@arco-design/web-react/icon';
import {useGis} from './projectModel';
import type {LayerState} from './useProject';
import {cleanPath,invalidPath} from './layerTree';
import {glyph,glyphOptions,patchStyle,rulesFor,matchesRule,type StylePatch} from './mapLabels';
import {Swatch} from './LayerDock';
import {ProfileEditor} from './LayerProfiles';
import {DensityEditor} from './DensityEditor';
import {StyleExchange} from './StyleExchange';
import {RuleEditor} from './RuleEditor';
import {LabelEditor} from './LabelEditor';
import {ClassificationEditor} from './ClassificationEditor';
import {classesFor} from './classification';
import './layerProperties.css';

const kinds:Record<string,string>={Point:'Điểm',LineString:'Đường',Polygon:'Vùng',MultiPoint:'Đa điểm',MultiLineString:'Đa đường',MultiPolygon:'Đa vùng'};
const types:Record<string,string>={text:'Văn bản',boolean:'Có/không',integer:'Số nguyên',float:'Số thực',date:'Ngày',datetime:'Ngày giờ',timestamp:'Thời điểm'};
const pages=[['Thông tin',IconInfoCircle],['Nguồn dữ liệu',IconStorage],['Ký hiệu',IconPalette],['Nhãn',IconTags],['Trường dữ liệu',IconList],['Bộ lọc',IconFilter],['Hiển thị',IconEye]] as const;
type Page=typeof pages[number][0];
type Editor={row:LayerState;apply:(change:StylePatch)=>void};

function SymbolEditor({row,apply}:Editor){
  const style=row.ref?.style??{opacity:1,width:2,radius:5};
  const choice=glyphOptions(row.meta.geometryType);
  const controls=([['opacity','Độ đậm',0,100],['width','Nét vẽ',1,12],['radius','Bán kính',2,20]] as const)
    .filter(([key])=>key==='opacity'||(key==='radius')===row.meta.geometryType.endsWith('Point'));
  return <>
    <DensityEditor row={row} apply={apply}/>
    <label>{choice.label}<select aria-label={choice.label} value={glyph(row)??choice.base}
      onChange={e=>apply({glyph:e.target.value})}>
      {Object.entries(choice.options).map(([k,v])=><option key={k} value={k}>{v}</option>)}
    </select></label>
    <RuleEditor key={'rules-'+row.meta.id} row={row} apply={apply}/>
    <ClassificationEditor key={row.meta.id} row={row} apply={apply}/>
    {!classesFor(row)&&<label>Màu<span className="ovg-color-pick"><input type="color" aria-label="Màu ký hiệu" value={row.color}
      onChange={e=>apply({color:e.target.value})}/><output>{row.color}</output></span></label>}
    {controls.map(([key,name,min,max])=>{
      const value=key==='opacity'?Math.round(style[key]*100):style[key];
      return <label key={key}>{name}<span className="ovg-style-slider">
        <input type="range" aria-label={name} min={min} max={max} value={value} step={key==='opacity'?1:.5}
          onChange={e=>apply({[key]:Number(e.target.value)/(key==='opacity'?100:1)})}/>
        <output>{value}{key==='opacity'?'%':' px'}</output>
      </span></label>;
    })}
  </>;
}

function GroupInput({value,set}:{value:string;set:(path:string)=>void}){
  const m=useGis();
  const list=useId();
  const groups=[...new Set(m.layers.flatMap(r=>r.meta.readable&&r.ref?.group?[r.ref.group]:[]))];
  return <>
    <input type="text" disabled={!m.doc.allowed} value={value} list={list} aria-label="Nhóm lớp" placeholder="Nhóm / nhóm con"
      onChange={e=>set(e.target.value)}/>
    <datalist id={list}>{groups.map(s=><option key={s} value={s}/>)}</datalist>
  </>;
}
const invalid='Tối đa 4 cấp và 200 ký tự. Không để trống tên nhóm.';
function DisplayOptions({row,apply:edit,page}:Editor&{page:'quick'|'Bộ lọc'|'Hiển thị'}){
  const rule=rulesFor(row),meta=row.meta;
  return <>
          {page!=='Hiển thị'&&<>
            <label>Trường lọc<select value={rule.filterField} onChange={e=>edit({rules:{filterField:e.target.value}})}>
              <option value="">Tất cả đối tượng</option>
              {meta.fields.map(f=><option value={f.id} key={f.id}>{f.name}</option>)}
            </select></label>
            <label>Điều kiện<select aria-label="Điều kiện lọc" disabled={!rule.filterField} value={rule.filterOp}
              onChange={e=>edit({rules:{filterOp:e.target.value as typeof rule.filterOp}})}>
              <option value="equals">Bằng</option><option value="contains">Chứa</option>
              <option value="not_equals">Khác</option><option value="not_empty">Không rỗng</option>
            </select></label>
            {rule.filterOp!=='not_empty'&&<label>Giá trị lọc<input type="text" disabled={!rule.filterField} maxLength={256}
              value={rule.filterValue} onChange={e=>edit({rules:{filterValue:e.target.value}})}/></label>}
            <p>{row.features.filter(f=>matchesRule(f.properties,rule)).length} / {row.features.length} đối tượng đã tải phù hợp. Áp dụng cho bản đồ và bố cục in tùy chỉnh. Dữ liệu nguồn giữ nguyên.</p>
            <button disabled={!rule.filterField} onClick={()=>edit({rules:{filterField:'',filterValue:'',filterOp:'equals'}})}>Xóa bộ lọc</button>
          </>}
          {page!=='Bộ lọc'&&<>
            {([['minZoom','Zoom tối thiểu',0,21],['maxZoom','Zoom tối đa',1,22]] as const).map(([key,title,min,max])=>
              <label key={key}>{title}<span className="ovg-style-slider"><input type="range" min={min} max={max} value={rule[key]}
                aria-label={title} onChange={e=>{const value=Number(e.target.value);edit({rules:{[key]:value,...(page==='quick'?key==='minZoom'?{maxZoom:Math.max(rule.maxZoom,value)}:{minZoom:Math.min(rule.minZoom,value)}:{})}})}}/><output>{rule[key]}</output></span></label>)}
            <p>Áp dụng cho bản đồ 2D và từng khung in tùy chỉnh.</p>
            <button onClick={()=>edit({rules:{minZoom:0,maxZoom:22}})}>Hiện ở mọi mức zoom</button>
          </>}
  </>;
}
export function StylePanel(){
  const m=useGis(),row=m.layer;
  const [group,setGroup]=useState('');
  useEffect(()=>setGroup(row?.ref?.group??''),[row?.meta.id,row?.ref?.group,m.doc.base]);
  if(!row?.meta.readable)return <p className="gis-empty">Chọn một lớp để chỉnh kiểu.</p>;
  const clean=m.doc.allowed?cleanPath(group):row.ref?.group??'',bad=!!clean&&invalidPath(clean);
  const apply=(patch:StylePatch)=>m.restyle([row.meta.id],patch);
  return <section className="gis-panel ovg-quick-style" aria-label="Chỉnh nhanh kiểu lớp">
    <div className="gis-section"><Swatch row={row}/><strong>{row.meta.name}</strong>
      <button type="button" disabled={m.busy} onClick={()=>m.showProperties(row.meta.id)}>Thuộc tính lớp…</button></div>
    <div className="ovg-layer-editor">
      <fieldset disabled={m.loading||m.busy||m.doc.working||!!m.doc.pending}>
        <label>Nhóm<span className="ovg-group-input" onKeyDown={e=>{if(e.key==='Enter'&&!bad)apply({group:clean})}}>
          <GroupInput value={group} set={setGroup}/>
          <button type="button" disabled={!!bad||clean===(row.ref?.group??'')} onClick={()=>apply({group:clean})}>Áp dụng</button></span></label>
        {bad&&<small role="alert">{invalid}</small>}
        <SymbolEditor row={row} apply={apply}/>
        <LabelEditor key={row.meta.id} row={row}/>
        <details className="ovg-expression-box"><summary>Lọc và mức zoom</summary><DisplayOptions row={row} apply={apply} page="quick"/></details>
        <small>{m.doc.allowed?'Lưu bản đồ để chia sẻ kiểu hiển thị.':'Chỉ xem trước trong phiên này.'}</small>
      </fieldset>
    </div>
  </section>;
}

export function LayerProperties(){
  const m=useGis();
  const row=m.layers.find(l=>l.meta.id===m.properties&&l.meta.readable);
  useEffect(()=>{if(!row)m.showProperties('')},[row,m.showProperties]);
  return row?<PropertiesDialog key={row.meta.id} row={row}/>:null;
}

function PropertiesDialog({row}:{row:LayerState}){
  const m=useGis(),id=useId();
  const dialog=useRef<HTMLDialogElement>(null);
  const [page,select]=useState<Page>('Thông tin');
  const [pending,set]=useState(row);
  const [group,setGroup]=useState(row.ref?.group??'');
  const [applied,notify]=useState(false);
  const {meta}=row;
  const title=displayTitles(m.layers.filter(r=>r.meta.readable).map(r=>r.meta),m.prefs).get(meta.id)??meta.name;
  const rule=rulesFor(pending);
  const clean=cleanPath(group),bad=!!clean&&invalidPath(clean)?invalid:
    rule.minZoom>rule.maxZoom?'Zoom tối thiểu phải nhỏ hơn hoặc bằng zoom tối đa.':'';
  const dirty=pending.ref!==row.ref||clean!==(row.ref?.group??'');
  const close=()=>m.showProperties('');
  const edit=(patch:StylePatch)=>{set(old=>patchStyle(old,patch));notify(false)};
  const locked=m.loading||m.busy||m.doc.working||!!m.doc.pending;
  function commit(done:boolean){
    if(bad||locked)return;
    if(dirty){
      const next=patchStyle(pending,{group:clean});
      m.applyLayer(next);
      set(next);setGroup(clean);notify(true);
    }
    if(done)close();
  }
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    return ()=>el.close();
  },[]);
  const info=page==='Nguồn dữ liệu'?
    [['Hệ tọa độ','EPSG:'+meta.nativeCrs],['Mã lớp',meta.id],['Mã nguồn',meta.sourceId],['Phiên bản',meta.contentRevision],['Cấu trúc',meta.schemaRevision]]:
    [['Tên lớp',meta.name],['Hình học',kinds[meta.geometryType]??meta.geometryType],['Hệ tọa độ','EPSG:'+meta.nativeCrs],
      ['Đối tượng đã tải',row.features.length+' / '+(meta.featureCount??'—')],['Quyền dữ liệu',meta.editable?'Có quyền sửa':'Chỉ đọc']];
  return createPortal(<dialog ref={dialog} className="gis-panel ovg-layer-dialog" aria-labelledby={id}
    onCancel={e=>{e.preventDefault();close()}}>
    <header><Swatch row={pending}/><h2 id={id}>Thuộc tính lớp · {title}</h2>
      <button type="button" onClick={close} aria-label="Đóng thuộc tính lớp"><IconClose/></button></header>
    <div className="ovg-property-body">
      <nav aria-label="Mục thuộc tính lớp">{pages.map(([title,Icon])=>
        <button key={title} type="button" aria-pressed={page===title} onClick={()=>select(title)}><Icon/>{title}</button>)}</nav>
      <section aria-label={page}>
        <h3>{page}</h3>
        {(page==='Nguồn dữ liệu'||page==='Thông tin')&&<dl>{info.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        {page==='Trường dữ liệu'&&(meta.fields.length?<table><thead><tr><th>Tên</th><th>Mã</th><th>Kiểu dữ liệu</th><th>Bắt buộc</th></tr></thead>
          <tbody>{meta.fields.map(f=><tr key={f.id}><td>{f.name}</td><td>{f.id}</td><td>{types[f.type]??f.type}</td><td>{f.nullable?'Không':'Có'}</td></tr>)}</tbody></table>:<p>Lớp chưa khai báo trường.</p>)}
        {page!=='Nguồn dữ liệu'&&<div className="ovg-layer-editor"><fieldset disabled={locked}>
          {page==='Thông tin'&&<label>Nhóm lớp<GroupInput value={group} set={s=>{setGroup(s);notify(false)}}/></label>}
          {page==='Ký hiệu'&&<SymbolEditor row={pending} apply={edit}/>}
          {(page==='Bộ lọc'||page==='Hiển thị')&&<DisplayOptions row={pending} apply={edit} page={page}/>}
          {page==='Trường dữ liệu'&&<details className="ovg-subform"><summary>Biểu mẫu và liên kết</summary>
            <ProfileEditor row={pending} apply={edit} relations/></details>}
          {page==='Hiển thị'&&<details className="ovg-subform"><summary>Thông tin bản đồ</summary>
            <ProfileEditor row={pending} apply={edit} relations={false}/></details>}
          {page==='Ký hiệu'&&<details className="ovg-subform"><summary>Trao đổi kiểu</summary>
            <StyleExchange row={pending} apply={edit}/></details>}
          {page==='Nhãn'&&<LabelEditor row={pending} apply={edit} expanded/>}
        </fieldset></div>}
      </section>
    </div>
    <footer>
      <small role={bad?'alert':'status'}>{bad||(!m.doc.allowed?'Chỉ xem trước trong phiên này.':applied?'Đã áp dụng vào bản đồ.':'Lưu bản đồ để ghi thay đổi vào dự án.')}</small>
      <button disabled={locked||!!bad||!dirty} onClick={()=>commit(false)}>Áp dụng</button>
      <button disabled={locked||!!bad} className="gis-primary" onClick={()=>commit(true)}>OK</button>
      <button onClick={close}>Hủy</button>
    </footer>
  </dialog>,document.body);
}
