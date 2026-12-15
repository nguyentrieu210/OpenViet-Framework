import {density} from './density';
import {numericField} from './classification';
import type {LayerState} from './useProject';
import type {StylePatch} from './mapLabels';

export function DensityEditor({row,apply}:{row:LayerState;apply:(p:StylePatch)=>void}){
  if(!row.meta.geometryType.endsWith('Point'))return null;
  const d=density(row);
  const slider=(name:string,v:number,lo:number,hi:number,set:(n:number)=>void,step=1)=>
    <label>{name}<span className="ovg-style-slider"><input type="range" aria-label={name} value={v} min={lo} max={hi}
      step={step} onChange={e=>set(e.target.valueAsNumber)}/><output>{v}</output></span></label>;
  return <>
    <label>Hiển thị điểm<select aria-label="Hiển thị điểm" value={d?.mode??'single'} onChange={e=>apply({density:
      e.target.value==='heat'?{mode:'heat',intensity:1,radius:20,weight:''}:e.target.value==='cluster'?
      {mode:'cluster',radius:50,minimum:2,limit:14}:null})}>
      <option value="single">Điểm đơn</option><option value="cluster">Gom cụm</option><option value="heat">Bản đồ nhiệt</option>
    </select></label>
    {d&&<>
      {slider('Bán kính gom (px)',d.radius,d.mode==='heat'?2:10,d.mode==='heat'?80:200,radius=>apply({density:{...d,radius}}))}
      {d.mode==='cluster'?<>
        {slider('Số điểm tối thiểu',d.minimum,2,100,minimum=>apply({density:{...d,minimum}}))}
        {slider('Gom đến mức zoom',d.limit,0,21,limit=>apply({density:{...d,limit}}))}
      </>:<>
        {slider('Cường độ',d.intensity,.1,5,intensity=>apply({density:{...d,intensity}}),.1)}
        <label>Trọng số<select aria-label="Trọng số" value={d.weight} onChange={e=>apply({density:{...d,weight:e.target.value}})}>
          <option value="">Đồng đều</option>{row.meta.fields.filter(numericField).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
        </select></label>
        <small>Mật độ tương đối trên WebGL. Chỉ tính trọng số dương.</small>
      </>}
      <small>Chỉ tính điểm đã tải trên bản đồ 2D. Khi biên tập và in sẽ hiện từng điểm.</small>
    </>}
  </>;
}
