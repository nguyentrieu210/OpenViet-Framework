import {useEffect,useImperativeHandle,useRef,useState,type Ref} from 'react';
import {IconLocation,IconSettings,IconUndo,IconRedo,IconCheck,IconLock,IconUnlock,IconClose} from '@arco-design/web-react/icon';
import {isPosition,project,type XY} from './mapGeometry';
import {gridReading,gridEndpoint,edgeDirection,type AngleFrame,along,axisPoint,constrained,decimal,inverse,validLock,type Direction,type Locks} from './sketchConstraints';
import {useGis} from './projectModel';

export function DigitizingPanel(){
  const {mountDigitizing,scope}=useGis();
  if(!scope.projectId)return <div className="ovg-advanced"><fieldset disabled><DigitizingForm enabled={false} add={()=>{}} snap={false} toggle={()=>{}} pointer={[0,0]}/></fieldset></div>;
  return <div className="ovg-advanced" ref={mountDigitizing}/>;
}

type Key='x'|'y'|'distance'|'azimuth';
const names:Record<Key,string>={x:'X',y:'Y',distance:'d (m)',azimuth:'α (°)'};
export type InputHandle={focus:(key:string)=>void;shortcut:(key:string,how:'lock'|'relative')=>void};
type Input={construction?:boolean;setConstruction?:(value:boolean)=>void;enabled:boolean;previous?:XY;prior?:XY;add:(p:XY)=>void;undo?:()=>void;redo?:()=>void;
  snap:boolean;toggle:()=>void;pointer:XY;locks?:Locks;lock?:(value:Locks)=>void;warning?:string;
  configureSnap?:()=>void;controls?:Ref<InputHandle>;focusMap?:()=>void};

export function DigitizingForm({enabled,previous,prior,add,undo,redo,snap,toggle,pointer,
  construction,setConstruction,locks={},lock=()=>{},warning,controls,focusMap,configureSnap}:Input){
  const [axes,setAxes]=useState({x:false,y:false});
  const [polar,setPolar]=useState(false);
  const [frame,chooseFrame]=useState<AngleFrame>('bearing');
  const [values,setValues]=useState<Partial<Record<Key,string>>>({});
  const [requested,request]=useState<Key>();
  const form=useRef<HTMLFormElement>(null);
  const offset=!!previous&&polar;
  const delta=!!previous&&!polar&&(axes.x||axes.y);
  const axisModes={relativeX:delta&&axes.x,relativeY:delta&&axes.y};
  const relative=(k:Key)=>delta&&(k==='x'||k==='y')&&axes[k];
  const keys:Key[]=offset?['distance','azimuth']:['x','y'];
  const value=(key:Key)=>locks[key]!=null?String(locks[key]):values[key]??'';
  const read=(key:Key)=>decimal(value(key));
  const hasPrior=!!previous&&!!prior&&!!edgeDirection(prior,previous);
  const basis=frame==='relative'&&!hasPrior?'grid':frame;
  const reference=basis==='relative'?prior:undefined;
  const segment=previous&&(basis==='bearing'?inverse(previous,pointer):gridReading(previous,pointer,reference));
  const polarPoint=basis==='bearing'?along:gridEndpoint;
  const point=offset?polarPoint(previous,read('distance'),read('azimuth'),reference)
    :axisPoint(pointer,previous,{...axisModes,x:read('x'),y:read('y')});
  const valid=enabled&&!locks.picking&&point&&isPosition(point)&&
    (!delta||(axes.x?read('x')!==0:read('x')!==previous[0])||(axes.y?read('y')!==0:read('y')!==previous[1]))&&
    keys.every(k=>relative(k)||validLock(k,read(k),basis));
  const clear=()=>{setValues({});lock({})};
  const mode=(next:boolean,shift=false)=>{
    if(next!==offset||axes.x!==shift||axes.y!==shift){clear();setPolar(next);setAxes({x:shift,y:shift})}
  };
  function switchAxis(key:'x'|'y'){
    if(!previous)return;
    const next={x:!polar&&axes.x,y:!polar&&axes.y};
    next[key]=!next[key];
    setPolar(false);setAxes(next);
    setValues(polar?{}:{...values,[key]:undefined});
    // Keep the other axis and its units. Never reuse degrees as metres.
    lock({repeat:locks.repeat,x:key==='x'?undefined:locks.x,y:key==='y'?undefined:locks.y,
      relativeX:next.x,relativeY:next.y});
    focusMap?.();
  }
  function switchAngle(next:AngleFrame){
    const keep=offset&&basis!=='bearing'&&next!=='bearing';
    setValues(keep?{distance:values.distance}:{});
    lock({frame:next,distance:keep?locks.distance:undefined,repeat:locks.repeat});
    setAxes({x:false,y:false});setPolar(true);chooseFrame(next);
  }
  function sample(key:Key){
    if(key==='distance'||key==='azimuth')return segment?.[key]??NaN;
    const i=key==='x'?0:1;
    return previous&&relative(key)?project(pointer)[i]-project(previous)[i]:pointer[i];
  }
  function allowed(key:Key,n:number){
    return relative(key)?!!axisPoint(pointer,previous,{...axisModes,[key]:n}):validLock(key,n,basis);
  }
  const keyOf=(key:string):Key=>key==='d'?'distance':key==='a'?'azimuth':key==='x'?'x':'y';
  useImperativeHandle(controls,()=>({focus(key){
    const k=keyOf(key);
    const target=k==='distance'||k==='azimuth';
    if(!enabled||(target&&!previous))return;
    if(target!==offset||(!target&&delta&&axes.x&&axes.y&&locks.x==null&&locks.y==null))mode(target);
    request(k);
  },shortcut(letter,how){
    if(!enabled||locks.picking)return;
    const key=keyOf(letter);
    if(how==='relative'){
      if(key==='x'||key==='y')switchAxis(key);
      else if(key==='azimuth'&&hasPrior)switchAngle(basis==='relative'?'grid':'relative');
      return;
    }
    const target=key==='distance'||key==='azimuth';
    if(target&&!previous)return;
    const n=sample(key);
    if(locks[key]==null&&!allowed(key,n))return;
    if(target!==offset){
      setValues({});setPolar(target);setAxes({x:false,y:false});
    }
    toggleLock(key,n);
  }}));
  useEffect(()=>{
    if(!requested)return;
    const input=form.current?.querySelector<HTMLInputElement>('input[name="'+requested+'"]');
    input?.focus();input?.select();request(undefined);
  },[requested]);
  useEffect(()=>{setValues({});if(!previous){setPolar(false);setAxes({x:false,y:false});chooseFrame('bearing')}else if(!hasPrior&&frame==='relative')chooseFrame('grid')},[previous,hasPrior]);
  useEffect(()=>{if(locks.direction){setAxes({x:false,y:false});setPolar(true);setValues(old=>({distance:old.distance}))}},[locks.direction]);
  function toggleLock(key:Key,n=read(key)){
    if(locks[key]!=null){
      lock({...locks,[key]:undefined});setValues(old=>({...old,[key]:undefined}));focusMap?.();return;
    }
    if(!allowed(key,n))return;
    const cartesian=key==='x'||key==='y';
    const next:Locks=cartesian
      ?{...axisModes,x:locks.x,y:locks.y,repeat:locks.repeat}
      :{frame:basis,distance:locks.distance,azimuth:locks.azimuth,direction:locks.direction,reference:locks.reference,repeat:locks.repeat};
    next[key]=n;
    if(key==='azimuth'){next.direction=undefined;next.reference=undefined}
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
    delta?axes.x&&axes.y?'ΔX Đông / ΔY Bắc · m · EPSG:3857':axes.x?'ΔX · m chiếu / Y · vĩ độ':'X · kinh độ / ΔY · m chiếu':offset?'Phương vị từ Bắc · 0° đến dưới 360°':'Kinh độ / Vĩ độ · EPSG:4326';
  return <form ref={form} onSubmit={e=>{e.preventDefault();if(valid&&point){add(point);setValues({})}}}
    onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();clear();focusMap?.()}}}>
    <div className="ovg-constraint-tools">
      <button type="button" aria-pressed={!offset&&!delta} disabled={!enabled} onClick={()=>mode(false)}>X / Y</button>
      <button type="button" aria-label="Tọa độ tương đối" title="Độ lệch từ đỉnh trước (m chiếu)" aria-pressed={delta&&axes.x&&axes.y}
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
        <select aria-label="Quy ước góc" value={basis} title="Đổi góc theo cạnh trước (Shift+A)" onChange={e=>switchAngle(e.target.value as AngleFrame)}>
          <option value="bearing">Cầu · từ Bắc ↻</option>
          <option value="grid">EPSG:3857 · từ Đông ↺</option>
          <option value="relative" disabled={!hasPrior}>EPSG:3857 · từ cạnh trước ↺</option>
        </select>
      </div>}
      {keys.map(key=>{
        const text=value(key),held=locks[key]!=null,ok=allowed(key,read(key));
        const placeholder=relative(key)?sample(key).toFixed(3):key==='distance'?'Khoảng cách':key==='azimuth'?(basis==='bearing'?'Phương vị':'Góc phẳng'):pointer[key==='x'?0:1].toFixed(7);
        const title=(held?'Mở khóa ':'Khóa ')+(relative(key)?'Δ':'')+names[key];
        const letter=key==='distance'?'D':key==='azimuth'?'A':key.toUpperCase();
        return <div key={key} className="ovg-constraint-row">
          <label>{relative(key)?'Δ':''}{names[key]}<input name={key} inputMode="decimal" value={text} placeholder={placeholder}
            readOnly={held} aria-invalid={!!text&&!ok}
            onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(delta&&valid)form.current?.requestSubmit();else toggleLock(key)}}}
            onChange={e=>{
              if(key==='azimuth'&&locks.direction)lock({frame:basis,distance:locks.distance,repeat:locks.repeat});
              setValues({...values,[key]:e.target.value});
            }}/></label>
          {(key==='x'||key==='y')&&previous&&<button type="button" aria-label={'Độ lệch '+letter} aria-pressed={relative(key)}
            title={'Đổi tọa độ và độ lệch '+letter+' (Shift+'+letter+')'} onClick={()=>switchAxis(key)}>Δ</button>}
          <button type="button" title={title+' (Ctrl+'+letter+')'} aria-label={title} aria-pressed={held} disabled={!held&&!ok} onClick={()=>toggleLock(key)}>
            {held?<IconLock/>:<IconUnlock/>}
          </button>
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
