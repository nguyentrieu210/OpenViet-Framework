import {useId, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {IconClose} from '@arco-design/web-react/icon';
import {gisPalette} from '@openviet-framework/workbench/gis/map';
import type {LocalLayer} from './HostedGis';

type Style = NonNullable<LocalLayer['style']>;
type Props = {row:LocalLayer; update:(patch:Pick<LocalLayer,'color'|'style'>)=>void};

export function LayerSymbol({row}:{row:LocalLayer}) {
  const kind = row.features.find(f => f.geometry)?.geometry?.type ?? '';
  const width = row.style?.width ?? 2;
  const radius = row.style?.radius ?? 5;
  return <svg className="ld-symbol" viewBox="0 0 22 22" aria-hidden="true" style={{color:row.color}}>
    <g opacity={row.style?.opacity ?? 1} fill="currentColor" stroke="currentColor">
      {kind.includes('Point') ? <circle cx="11" cy="11" r={Math.min(9, radius)} /> :
        kind.includes('Line') ? <path d="M3 16L9 7L14 13L19 5" fill="none" strokeWidth={width} strokeLinejoin="round" /> :
        <rect x="4" y="5" width="14" height="12" rx="1" fillOpacity=".38" strokeWidth={width} />}
    </g>
  </svg>;
}

function Range({name, value, min, max, step, unit, change}:{
  name:string; value:number; min:number; max:number; step:number; unit:string; change:(value:number)=>void;
}) {
  const text = value.toLocaleString('vi-VN') + unit;
  return <label className="ld-style-range">
    {name}
    <input type="range" aria-label={name} aria-valuetext={text} value={value} min={min} max={max} step={step}
      onChange={event => change(event.currentTarget.valueAsNumber)} />
    <span>{text}</span>
  </label>;
}

export function LayerStyle({row,update}:Props) {
  const id = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open,setOpen] = useState(false);
  const title = 'Kiểu hiển thị ' + row.name;
  const {opacity=1,width=2,radius=5,label=''} = row.style ?? {};
  const apply = (patch:Style) => update({color:row.color,style:{...row.style,...patch}});
  const fields = useMemo(() => {
    const names = new Set<string>();
    if (open) for (const feature of row.features) {
      for (const [key,value] of Object.entries(feature.properties)) {
        if (key && value != null && typeof value !== 'object') names.add(key);
      }
    }
    return [...names].sort((a,b) => a.localeCompare(b,'vi'));
  }, [open,row.features]);

  useLayoutEffect(() => {
    const node = popup.current, button = anchor.current;
    if (!open || !node || !button) return;
    function position() {
      const box = button!.getBoundingClientRect();
      if (!box.width) { node!.hidePopover(); return; }
      const left = Math.max(8,Math.min(innerWidth - node!.offsetWidth - 8,box.right + 6));
      const top = Math.max(8,Math.min(innerHeight - node!.offsetHeight - 8,box.top - 4));
      node!.style.left = left + 'px';
      node!.style.top = top + 'px';
    }
    position();
    node.querySelector('input')?.focus({preventScroll:true});
    window.addEventListener('resize',position);
    window.addEventListener('scroll',position,true);
    return () => {
      window.removeEventListener('resize',position);
      window.removeEventListener('scroll',position,true);
    };
  },[open]);

  return <>
    <button ref={anchor} type="button" className="ld-style-trigger" aria-label={title} title={title}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={id} popoverTarget={id}>
      <LayerSymbol row={row} />
    </button>
    <div id={id} className="ld-style" ref={popup} popover="auto" role="dialog" aria-label={title}
      onToggle={event => setOpen(event.newState === 'open')}>
      {open && <>
        <div className="ld-style-header">
          <b title={row.name}>{row.name}</b>
          <button type="button" className="ld-tool" aria-label="Đóng kiểu hiển thị" popoverTarget={id}
            popoverTargetAction="hide"><IconClose /></button>
        </div>
        <label className="ld-style-color">Màu
          <input type="color" aria-label={'Màu '+row.name} value={row.color}
            onChange={event => update({color:event.target.value,style:row.style})} />
          <span>{row.color.toUpperCase()}</span>
        </label>
        <Range name="Độ đậm" value={Math.round(opacity*100)} min={10} max={100} step={1} unit="%"
          change={v => apply({opacity:v/100})} />
        <Range name="Độ rộng nét" value={width} min={0.5} max={6} step={0.5} unit=" px" change={v => apply({width:v})} />
        <Range name="Bán kính điểm" value={radius} min={2} max={12} step={1} unit=" px" change={v => apply({radius:v})} />
        <label className="ld-style-label">Trường nhãn
          <select aria-label="Trường nhãn" value={label} disabled={!fields.length}
            onChange={event => apply({label:event.target.value || undefined})}>
            <option value="">{fields.length ? 'Không hiện nhãn' : 'Chưa có thuộc tính'}</option>
            {fields.map(field => <option key={field} value={field}>{field}</option>)}
          </select>
        </label>
        <button type="button" className="ld-style-reset" onClick={() =>
          update({color:gisPalette[(Number(row.id)-1)%gisPalette.length] ?? row.color,style:undefined})}>
          Đặt lại kiểu
        </button>
      </>}
    </div>
  </>;
}
