import {useState} from 'react';
import {IconLocation,IconUndo,IconCheck} from '@arco-design/web-react/icon';
import {isPosition,type XY} from './mapGeometry';
import {useGis} from './projectModel';

export function DigitizingPanel(){
  const {mountDigitizing,scope}=useGis();
  if(!scope.projectId)return <div className="ovg-advanced"><fieldset disabled><DigitizingForm enabled={false} add={()=>{}} snap={false} toggle={()=>{}} pointer={[0,0]}/></fieldset></div>;
  return <div className="ovg-advanced" ref={mountDigitizing}/>;
}

// Forward spherical calculation for short sketch offsets, not a survey adjustment.
export function along([lon,lat]:XY,metres:number,azimuth:number):XY{
  const rad=Math.PI/180,a=lat*rad,b=azimuth*rad,d=metres/6371008.8;
  const end=Math.asin(Math.sin(a)*Math.cos(d)+Math.cos(a)*Math.sin(d)*Math.cos(b));
  const delta=Math.atan2(Math.sin(b)*Math.sin(d)*Math.cos(a),Math.cos(d)-Math.sin(a)*Math.sin(end));
  return [((lon+delta/rad+540)%360)-180,end/rad];
}

const number=(raw:string)=>/^[+-]?(?:\d+[.,]?\d*|[.,]\d+)$/.test(raw.trim())?Number(raw.replace(',','.')):NaN;
type Input={enabled:boolean;previous?:XY;add:(p:XY)=>void;undo?:()=>void;snap:boolean;toggle:()=>void;pointer:XY};
export function DigitizingForm({enabled,previous,add,undo,snap,toggle,pointer}:Input){
  const [polar,setPolar]=useState(false);
  const [a,first]=useState(''),[b,second]=useState('');
  const offset=!!previous&&polar;
  const x=number(a),y=number(b);
  const point:XY=offset?along(previous,x,y):[x,y];
  const valid=enabled&&isPosition(point)&&(!offset||(x>0&&x<=20000000&&y>=0&&y<=360));
  const clear=()=>{first('');second('')};
  return <form onSubmit={e=>{e.preventDefault();if(valid){add(point);clear();}}}>
    <div className="ovg-constraint-tools">
      <button type="button" aria-pressed={!offset} disabled={!enabled} onClick={()=>{clear();setPolar(false)}}>X / Y</button>
      <button type="button" aria-pressed={offset} title="Khoảng cách gần đúng theo mặt cầu và phương vị từ hướng Bắc" disabled={!enabled||!previous} onClick={()=>{clear();setPolar(true)}}>d / α</button>
      <button type="button" aria-label="Bắt dính đỉnh" title="Bắt dính đỉnh (S)" aria-pressed={snap} onClick={toggle}><IconLocation/></button>
      <button type="button" aria-label="Hoàn tác đỉnh" title="Hoàn tác đỉnh" disabled={!undo} onClick={undo}><IconUndo/></button>
      <button type="submit" aria-label="Thêm đỉnh theo thông số" title="Thêm đỉnh theo thông số" disabled={!valid}><IconCheck/></button>
    </div>
    {enabled?<><label>{offset?'d (m)':'X'}<input inputMode="decimal" required value={a} placeholder={offset?'Khoảng cách':pointer[0].toFixed(7)}
      onChange={e=>first(e.target.value)}/></label>
    <label>{offset?'α (°)':'Y'}<input inputMode="decimal" required value={b} placeholder={offset?'Phương vị':pointer[1].toFixed(7)}
      onChange={e=>second(e.target.value)}/></label>
    <small>{offset?'Xấp xỉ trên mặt cầu · 0° là hướng Bắc':'Kinh độ / Vĩ độ · EPSG:4326'}</small></>:
      <><label>X<input disabled value={Number.isFinite(pointer[0])?pointer[0].toFixed(7):'—'}/></label>
        <label>Y<input disabled value={Number.isFinite(pointer[1])?pointer[1].toFixed(7):'—'}/></label>
        <small>Vẽ hoặc đo để nhập tọa độ</small></>}
  </form>;
}