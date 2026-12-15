import {useState} from 'react';
import {useGis} from './projectModel';
import {snapOptions,tolerance,type SnapOptions} from './snapOptions';

function Limit({name,unit,value,fallback,apply}:{name:string;unit:SnapOptions['unit'];value?:number;fallback?:number;apply:(n?:number)=>void}){
  const [entry,set]=useState<string>();
  const pixel=unit==='pixel';
  const parsed=tolerance(unit,Number(entry?.replace(',','.')));
  const invalid=entry!==undefined&&parsed===undefined&&!(fallback&&!entry);
  return <input aria-label={name} inputMode="decimal" aria-invalid={invalid} placeholder={String(fallback??'')}
    title={pixel?'4 đến 25 pixel':'0,1 đến 1.000 mét chiếu'} value={entry??value??''}
    onChange={e=>set(e.target.value)}
    onKeyDown={e=>{
      if(e.key==='Enter')e.currentTarget.blur();
      if(e.key==='Escape')set(undefined);
    }}
    onBlur={()=>{if(entry!==undefined&&!invalid)apply(parsed);set(undefined)}}/>;
}

export function SnapPanel(){
  const {snapping:options,setSnapping,layers,layer}=useGis();
  const {scope,target,unit,perLayer,selected}=options;
  const rows=layers.filter(r=>r.meta.readable&&r.visible);
  const update=(patch:Partial<SnapOptions>)=>setSnapping(prev=>snapOptions({...prev,...patch}));
  return <section className="gis-panel ovg-snap-settings">
    <label><input type="checkbox" checked={options.enabled} onChange={e=>update({enabled:e.target.checked})}/>Bật bắt dính (S)</label>
    <label>Phạm vi<select value={scope} onChange={e=>update({scope:e.target.value as SnapOptions['scope']})}>
      <option value="all">Các lớp đang hiện</option><option value="active">Lớp hiện tại</option><option value="selected">Chọn từng lớp</option>
    </select></label>
    <label>Điểm bắt<select value={target} onChange={e=>update({target:e.target.value as SnapOptions['target']})}>
      <option value="smart">Thông minh</option><option value="both">Ưu tiên đỉnh, sau đó cạnh</option><option value="vertex">Chỉ đỉnh</option><option value="edge">Chỉ cạnh</option>
      <option value="midpoint">Trung điểm</option><option value="intersection">Giao điểm</option>
      <option value="perpendicular">Chân vuông góc</option>
    </select></label>
    <label><input type="checkbox" checked={!!options.draft} onChange={e=>update({draft:e.target.checked})}/>Bắt vào nét đang vẽ</label>
    {target==='perpendicular'&&<small>Đặt đỉnh đầu rồi trỏ gần chân vuông góc trên cạnh cần bắt.</small>}
    {target==='smart'&&<small>Ưu tiên đỉnh, trung điểm, giao điểm và chân vuông góc trước cạnh.</small>}
    <label>Đơn vị<select value={unit} onChange={e=>update({unit:e.target.value as SnapOptions['unit']})}>
      <option value="pixel">Pixel màn hình</option><option value="mercator">Mét chiếu EPSG:3857</option>
    </select></label>
    <label>Ngưỡng chung<Limit key={unit} name="Ngưỡng chung" unit={unit} value={options[unit]} apply={n=>update({[unit]:n})}/></label>
    <small>{unit==='pixel'?'Từ 4 đến 25 pixel.':'Từ 0,1 đến 1.000 m theo phép chiếu, có sai khác với khoảng cách mặt đất.'}</small>
    <strong>Ngưỡng theo lớp</strong>
    {rows.map(({meta})=>{
      const on=scope==='all'||(scope==='active'?layer?.meta.id===meta.id:selected.includes(meta.id));
      return <div key={meta.id} className="ovg-snap-layer">
        <label><input type="checkbox" disabled={scope!=='selected'} checked={on}
          onChange={e=>update({selected:e.target.checked?[...selected,meta.id]:selected.filter(id=>id!==meta.id)})}/>{meta.name}</label>
        <Limit key={unit} name={'Ngưỡng '+meta.name} unit={unit} value={perLayer[meta.id]?.[unit]} fallback={options[unit]}
          apply={n=>update({perLayer:{...perLayer,[meta.id]:{...perLayer[meta.id],[unit]:n}}})}/>
      </div>;
    })}
    <small>Bỏ trống để dùng ngưỡng chung. Chỉ bắt dính vào dữ liệu đang hiện đã tải.</small>
    <button type="button" onClick={()=>setSnapping(snapOptions())}>Đặt lại bắt dính</button>
  </section>;
}
