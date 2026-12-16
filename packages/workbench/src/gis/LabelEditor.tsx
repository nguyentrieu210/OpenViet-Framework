import {LabelFormula} from './RuleEditor';
import {useState} from 'react';
import {IconCopy,IconEye,IconEyeInvisible,IconPalette} from '@arco-design/web-react/icon';
import {LabelOptions} from './LabelOptions';
import {labelField,hasLabels,labelStyle,type StylePatch} from './mapLabels';
import {useGis} from './projectModel';
import type {LayerState} from './useProject';

function Slider({title,min,max,value,unit='',set,step=1,mixed=false}:{
  title:string;min:number;max:number;value:number;unit?:string;step?:number;mixed?:boolean;set:(n:number)=>void
}){
  return <label>{title}<span className="ovg-style-slider">
    <input type="range" aria-label={title} min={min} max={max} step={step} value={value}
      aria-valuetext={mixed?'Nhiều giá trị':value+unit} onChange={e=>set(Number(e.target.value))}/>
    <output>{mixed?'—':value+unit}</output>
  </span></label>;
}

export function LabelEditor({row,apply,expanded}:{row:LayerState;apply?:(change:StylePatch)=>void;expanded?:boolean}){
  const m=useGis();
  const label=labelField(row),has=hasLabels(row);
  const style=labelStyle(row.ref?.display);
  const update=apply??((change:StylePatch)=>m.restyle([row.meta.id],change));
  const hidden=row.ref?.display?.labelHidden===true;
  const [copied,setCopied]=useState(false);
  return <>
    <label>Nhãn<span className="ovg-label-source">
      <select aria-label="Trường nhãn" value={row.ref?.display?.labelExpression?'__ov_expr__':label??''}
        onChange={e=>update({field:e.target.value,labelExpression:''})}>
        <option value="">Không đặt nhãn</option>
        {!!row.ref?.display?.labelExpression&&<option value="__ov_expr__" disabled>Theo biểu thức</option>}
        {row.meta.fields.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
      <button type="button" aria-label="Hiện nhãn" aria-pressed={has&&!hidden} disabled={!has}
        title={hidden?'Hiện nhãn':'Ẩn nhãn'} onClick={()=>update({hidden:!hidden})}>
        {hidden||!has?<IconEyeInvisible/>:<IconEye/>}
      </button>
    </span></label>
    <LabelFormula row={row} apply={update}/>
    <LabelOptions row={row} apply={update}/>
    <details open={expanded} className="ovg-label-design" onChange={()=>setCopied(false)}>
      <summary>Kiểu nhãn <span style={{color:style.labelColor}}>Aa</span></summary>
      <div className="ovg-label-options">
        <Slider title="Cỡ chữ" min={8} max={32} value={style.labelSize} unit=" px" set={labelSize=>update({labels:{labelSize}})}/>
        <label>Màu chữ<input type="color" value={style.labelColor} onChange={e=>update({labels:{labelColor:e.target.value}})}/></label>
        <Slider title="Ưu tiên" min={0} max={10} value={style.labelPriority} set={labelPriority=>update({labels:{labelPriority}})}/>
        {([['labelBackground','Nền nhãn'],['labelSelectedOnly','Chỉ đối tượng đã chọn'],['labelPartial','Đặt nhãn trong phần nhìn thấy']] as const).map(([key,title])=>
          <label key={key} className="ovg-label-flag">
            <input type="checkbox" checked={style[key]} onChange={e=>update({labels:{[key]:e.target.checked}})}/>{title}
          </label>)}
        <div className="ovg-label-copy">
          <button type="button" aria-label="Sao chép kiểu nhãn" onClick={()=>{m.copyLabel(style);setCopied(true)}}>
            <IconCopy/>{copied?'Đã chép':'Chép kiểu'}</button>
          <button type="button" aria-label="Dán kiểu nhãn" disabled={!m.copiedLabel} onClick={()=>update({labels:m.copiedLabel})}>Dán kiểu</button>
        </div>
      </div>
    </details>
  </>;
}

export function BatchStyle({ids,locked}:{ids:string[];locked:boolean}){
  const m=useGis();
  const [expanded,expand]=useState(false);
  const selection=new Set(ids);
  const rows=m.layers.filter(r=>r.meta.readable&&selection.has(r.meta.id));
  const labeled=rows.filter(hasLabels);
  const on=rows.filter(r=>r.visible).length;
  const shown=labeled.filter(r=>r.ref?.display?.labelHidden!==true).length;
  const update=(change:StylePatch)=>m.restyle(ids,change);
  const color=rows[0].color;
  const colors=rows.some(r=>r.color!==color);
  return <fieldset disabled={locked} aria-label="Thao tác hàng loạt" className="ovg-batch">
    <div className="ovg-batch-strip">
      <b>{ids.length} lớp đã chọn</b>
      <button type="button" aria-label="Hiện / ẩn lớp đã chọn" aria-pressed={!on?false:on===ids.length?true:'mixed'}
        title={on===ids.length?'Ẩn các lớp đã chọn':'Hiện các lớp đã chọn'} onClick={()=>{
          if(on===ids.length){m.choose(null);m.search('')}
          m.showGroup(rows,on!==ids.length);
        }}>{on?<IconEye/>:<IconEyeInvisible/>}</button>
      <button type="button" aria-label="Bật / tắt nhãn hàng loạt" disabled={!labeled.length}
        aria-pressed={!shown?false:shown===labeled.length?true:'mixed'}
        title={!labeled.length?'Chưa đặt trường nhãn':(shown===labeled.length?'Ẩn':'Hiện')+' nhãn cho '+labeled.length+' lớp'}
        onClick={()=>update({hidden:shown===labeled.length})}>Aa</button>
      <button type="button" aria-label="Ký hiệu hàng loạt" title="Ký hiệu hàng loạt"
        aria-expanded={expanded} onClick={()=>expand(!expanded)}><IconPalette/></button>
    </div>
    {expanded&&<div className="ovg-batch-settings">
      <label>Màu lớp<span><input type="color" aria-label="Màu lớp đã chọn" value={color} onChange={e=>update({color:e.target.value})}/>
        <button type="button" disabled={!colors} onClick={()=>update({color})}>Dùng màu lớp đầu</button></span></label>
      {([['opacity','Độ đậm',0,100,1],['width','Nét vẽ',1,12,2],['radius','Bán kính',2,20,5]] as const).map(([key,name,min,max,initial])=>{
        const values=rows.filter(r=>key==='opacity'||(key==='radius')===r.meta.geometryType.endsWith('Point'))
          .map(r=>r.ref?.style[key]??initial);
        if(!values.length)return null;
        const percent=key==='opacity';
        return <Slider key={key} title={name+' nhóm'} min={min} max={max} step={percent?1:.5}
          unit={percent?'%':' px'} value={percent?Math.round(values[0]*100):values[0]}
          mixed={values.some(n=>n!==values[0])} set={n=>update({[key]:n/(percent?100:1)})}/>;
      })}
      <button type="button" disabled={!m.copiedLabel} title="Giữ trường nhãn riêng của mỗi lớp"
        onClick={()=>update({labels:m.copiedLabel})}>Dán kiểu nhãn cho {ids.length} lớp</button>
      {!m.doc.allowed&&<small>Chỉ xem trước trong phiên này.</small>}
    </div>}
  </fieldset>;
}
