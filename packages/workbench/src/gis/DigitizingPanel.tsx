import {useEffect,useImperativeHandle,useRef,useState,type Ref} from 'react';
import {IconLocation,IconSettings,IconUndo,IconRedo,IconCheck,IconLock,IconUnlock,IconClose} from '@arco-design/web-react/icon';
import {isPosition,type XY} from './mapGeometry';
import {gridReading,gridEndpoint,edgeDirection,type AngleFrame,along,relativeXY,constrained,decimal,inverse,validLock,type Direction,type Locks} from './sketchConstraints';
import {useGis} from './projectModel';

export function DigitizingPanel(){
  const {mountDigitizing,scope}=useGis();
  if(!scope.projectId)return <div className="ovg-advanced"><fieldset disabled><DigitizingForm enabled={false} add={()=>{}} snap={false} toggle={()=>{}} pointer={[0,0]}/></fieldset></div>;
  return <div className="ovg-advanced" ref={mountDigitizing}/>;
}

type Key='x'|'y'|'distance'|'azimuth';
const names:Record<Key,string>={x:'X',y:'Y',distance:'d (m)',azimuth:'α (°)'};
export type InputHandle={focus:(key:string)=>void};
type Input={construction?:boolean;setConstruction?:(value:boolean)=>void;enabled:boolean;previous?:XY;prior?:XY;add:(p:XY)=>void;undo?:()=>void;redo?:()=>void;
  snap:boolean;toggle:()=>void;pointer:XY;locks?:Locks;lock?:(value:Locks)=>void;warning?:string;
  configureSnap?:()=>void;controls?:Ref<InputHandle>;focusMap?:()=>void};

export function DigitizingForm({enabled,previous,prior,add,undo,redo,snap,toggle,pointer,
  construction,setConstruction,locks={},lock=()=>{},warning,controls,focusMap,configureSnap}:Input){
  const [relative,setRelative]=useState(false);
  const [polar,setPolar]=useState(false);
  const [frame,chooseFrame]=useState<AngleFrame>('bearing');
  const [values,setValues]=useState<Partial<Record<Key,string>>>({});
  const [requested,request]=useState<Key>();
  const form=useRef<HTMLFormElement>(null);
  const offset=!!previous&&polar;
  const delta=!!previous&&relative&&!polar;
  const keys:Key[]=offset?['distance','azimuth']:['x','y'];
  const value=(key:Key)=>values[key]??(locks[key]!=null?String(locks[key]):'');
  const read=(key:Key)=>decimal(value(key));
  const hasPrior=!!previous&&!!prior&&!!edgeDirection(prior,previous);
  const basis=frame==='relative'&&!hasPrior?'grid':frame;
  const reference=basis==='relative'?prior:undefined;
  const segment=previous&&(basis==='bearing'?inverse(previous,pointer):gridReading(previous,pointer,reference));
  const polarPoint=basis==='bearing'?along:gridEndpoint;
  const point:XY=delta?(relativeXY(previous,read('x'),read('y'))??[NaN,NaN]):offset?polarPoint(previous,read('distance'),read('azimuth'),reference):[read('x'),read('y')];
  const valid=enabled&&!locks.picking&&isPosition(point)&&(delta?read('x')!==0||read('y')!==0:keys.every(k=>validLock(k,read(k),basis)));
  const clear=()=>{setValues({});lock({})};
  const mode=(next:boolean,shift=false)=>{
    if(next!==offset||shift!==delta){clear();setPolar(next);setRelative(shift)}
  };
  useImperativeHandle(controls,()=>({focus(key){
    const k=key==='d'?'distance':key==='a'?'azimuth':key==='x'?'x':'y';
    const polar=k==='distance'||k==='azimuth';
    if(polar&&!previous)return;
    mode(polar);request(k);
  }}));
  useEffect(()=>{
    if(!requested)return;
    const input=form.current?.querySelector<HTMLInputElement>('input[name="'+requested+'"]');
    input?.focus();input?.select();request(undefined);
  },[requested]);
  useEffect(()=>{setValues({});if(!previous){setPolar(false);setRelative(false);chooseFrame('bearing')}else if(!hasPrior&&frame==='relative')chooseFrame('grid')},[previous,hasPrior]);
  useEffect(()=>{if(locks.direction){setRelative(false);setPolar(true);setValues(old=>({distance:old.distance}))}},[locks.direction]);
  function toggleLock(key:Key){
    if(locks[key]!=null){lock({...locks,[key]:undefined});return}
    if(!validLock(key,read(key),basis))return;
    const next={...locks,frame:offset?basis:undefined,[key]:read(key)};
    if(key==='azimuth'){next.direction=undefined;next.reference=undefined;next.picking=false}
    if(key==='x'||key==='y'){next.distance=undefined;next.azimuth=undefined;next.direction=undefined;next.reference=undefined;next.picking=false}
    lock(next);focusMap?.();
  }
  function direction(next?:Direction,pick=false){
    const relative=next==='parallel'||next==='perpendicular';
    const reference=relative&&!pick?locks.reference:undefined;
    if(next&&!polar){setValues({});setPolar(true)}
    lock({frame:basis,direction:next,distance:locks.distance,reference,repeat:locks.repeat,picking:relative&&!reference&&(pick||!prior)});
    focusMap?.();
  }
  const relation=locks.direction==='parallel'||locks.direction==='perpendicular';
  const hint=locks.picking?'Bấm vào cạnh chuẩn trên bản đồ.':relation?locks.reference?'Theo cạnh đã chọn':'Theo đoạn vừa vẽ':
    delta?'ΔX Đông / ΔY Bắc · m · EPSG:3857':offset?'Phương vị từ Bắc · 0° đến dưới 360°':'Kinh độ / Vĩ độ · EPSG:4326';
  return <form ref={form} onSubmit={e=>{e.preventDefault();if(valid){add(point);setValues({})}}}
    onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();clear();focusMap?.()}}}>
    <div className="ovg-constraint-tools">
      <button type="button" aria-pressed={!offset&&!delta} disabled={!enabled} onClick={()=>mode(false)}>X / Y</button>
      <button type="button" aria-label="Tọa độ tương đối" title="Độ lệch từ đỉnh trước (m chiếu)" aria-pressed={delta}
        disabled={!enabled||!previous} onClick={()=>mode(false,true)}>ΔXY</button>
      <button type="button" aria-pressed={offset} title="Khoảng cách trên mặt cầu và phương vị từ hướng Bắc" disabled={!enabled||!previous} onClick={()=>mode(true)}>d / α</button>
      <button type="button" aria-label="Bắt dính đỉnh" title="Bắt dính đỉnh (S)" aria-pressed={snap} onClick={toggle}><IconLocation/></button>
      {configureSnap&&<button type="button" aria-label="Thiết lập bắt dính" title="Thiết lập bắt dính" onClick={configureSnap}><IconSettings/></button>}
      <button type="button" data-command="gis:edit.undo" aria-label="Hoàn tác đỉnh" title="Hoàn tác đỉnh (Ctrl+Z)" disabled={!undo} onClick={undo}><IconUndo/></button>
      <button type="button" data-command="gis:edit.redo" aria-label="Làm lại đỉnh" title="Làm lại đỉnh (Ctrl+Y)" disabled={!redo} onClick={redo}><IconRedo/></button>
      <button type="submit" aria-label="Thêm đỉnh theo thông số" title="Thêm đỉnh theo thông số" disabled={!valid}><IconCheck/></button>
    </div>
    {enabled?<>
      {offset&&<div className="ovg-constraint-row">
        <select aria-label="Quy ước góc" value={basis} onChange={e=>{const next=e.target.value as AngleFrame;setValues({});lock({frame:next});chooseFrame(next)}}>
          <option value="bearing">Cầu · từ Bắc ↻</option>
          <option value="grid">EPSG:3857 · từ Đông ↺</option>
          <option value="relative" disabled={!hasPrior}>EPSG:3857 · từ cạnh trước ↺</option>
        </select>
      </div>}
      {keys.map(key=>{
        const text=value(key),held=locks[key]!=null,ok=delta?Number.isFinite(read(key)):validLock(key,read(key),basis);
        const placeholder=delta?'Mét chiếu':key==='distance'?'Khoảng cách':key==='azimuth'?(basis==='bearing'?'Phương vị':'Góc phẳng'):pointer[key==='x'?0:1].toFixed(7);
        const title=(held?'Mở khóa ':'Khóa ')+names[key];
        return <div key={key} className="ovg-constraint-row">
          <label>{delta?'Δ':''}{names[key]}<input name={key} inputMode="decimal" value={text} placeholder={placeholder}
            readOnly={held} aria-invalid={!!text&&!ok}
            onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(delta)form.current?.requestSubmit();else toggleLock(key)}}}
            onChange={e=>{
              if(key==='azimuth'&&locks.direction)lock({frame:basis,distance:locks.distance,repeat:locks.repeat});
              setValues({...values,[key]:e.target.value});
            }}/></label>
          {!delta&&<button type="button" title={title} aria-label={title} aria-pressed={held} disabled={!ok} onClick={()=>toggleLock(key)}>
            {held?<IconLock/>:<IconUnlock/>}
          </button>}
        </div>;
      })}
      <div className="ovg-constraint-row">
        <select aria-label="Hướng đoạn vẽ" disabled={!previous} value={locks.direction??''} onChange={e=>{
          const v=e.target.value;
          direction(v==='parallel'||v==='perpendicular'?v:Number(v)||undefined);
        }}>
          <option value="">Tự do</option><option value="parallel">Song song</option><option value="perpendicular">Vuông góc</option>
          {[90,45,30,22.5,18,15,10,5,1,.5,.1].map(step=><option key={step} value={step}>Bước {step}°</option>)}
        </select>
        <button type="button" disabled={!relation} aria-pressed={!!locks.picking} title="Chọn cạnh chuẩn" aria-label="Chọn cạnh chuẩn"
          onClick={()=>direction(locks.direction,true)}><IconLocation/></button>
        {setConstruction&&<button type="button" disabled={!previous} aria-pressed={!!construction}
          aria-label="Đường dựng" title="Kéo dài hướng đoạn đang vẽ, không ghi vào lớp"
          onClick={()=>setConstruction(!construction)}>Dựng</button>}
        <button type="button" title="Giữ khóa cho các đỉnh sau" aria-label="Giữ khóa" aria-pressed={!!locks.repeat}
          onClick={()=>lock({...locks,repeat:!locks.repeat})}>Giữ</button>
        <button type="button" title="Xóa khóa (Esc)" aria-label="Xóa khóa" disabled={!constrained(locks)&&!locks.repeat} onClick={clear}><IconClose/></button>
      </div>
      <small role={warning?'alert':undefined}>{warning||(!locks.picking&&segment&&offset&&!relation
        ?segment.distance.toFixed(2)+(basis==='bearing'?' m · ':' m chiếu · ')+segment.azimuth.toFixed(2)+'°':hint)}</small>
    </>:null}
  </form>;
}
