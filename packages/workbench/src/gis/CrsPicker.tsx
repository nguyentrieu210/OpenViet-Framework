import {useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {catalog,searchCrs,type Crs} from './displayCrs';

export function CrsPicker({current,recent,choose,close}:{
  current:Crs;recent:number[];choose:(crs:Crs)=>void;close:()=>void
}){
  const box=useRef<HTMLDialogElement>(null);
  const [filter,search]=useState('');
  const [selected,pick]=useState(current);
  useLayoutEffect(()=>{const d=box.current!;d.showModal();return ()=>d.close()},[]);
  const rows=searchCrs(filter);
  const previous=filter?[]:recent.flatMap(code=>catalog.filter(c=>c.code===code));
  const option=(c:Crs)=><button key={c.code} type="button" aria-pressed={selected.code===c.code}
    onClick={()=>pick(c)} onDoubleClick={()=>choose(c)}>
    <span>{c.name}</span><code>EPSG:{c.code}</code>
    {c.areas&&<small>{c.areas}</small>}
  </button>;
  return createPortal(<dialog ref={box} aria-label="Hệ tọa độ hiển thị" className="ovg-crs" onCancel={close}>
    <header><strong>Hệ tọa độ hiển thị</strong><button aria-label="Đóng" onClick={close}>×</button></header>
    <input autoFocus type="search" aria-label="Tìm hệ tọa độ" placeholder="Mã EPSG, kinh tuyến trục hoặc tỉnh…" value={filter}
      onChange={e=>{search(e.target.value);const hits=searchCrs(e.target.value);if(hits.length===1)pick(hits[0])}}
      onKeyDown={e=>{if(e.key==='Enter'&&rows.length===1)choose(rows[0])}}/>
    <div>
      {previous.length>0&&<><h4>Dùng gần đây</h4>{previous.map(option)}</>}
      {rows.length===0&&<p>Không tìm thấy hệ tọa độ.</p>}
      {[[false,'Địa lý và bản đồ nền'],[true,'VN-2000 và UTM']].map(([projected,title])=>{
        const list=rows.filter(c=>!!c.meridian===projected&&!previous.includes(c));
        return list.length?<section key={String(title)}><h4>{title}</h4>{list.map(option)}</section>:null;
      })}
    </div>
    <p><b>{selected.name}</b> · {selected.code===4326?'Kinh độ, vĩ độ (°)':'Đông, Bắc (m)'}<br/>
    Chỉ đổi số đọc tọa độ. Đối chiếu mã EPSG với hồ sơ gốc trước khi chọn theo địa danh.</p>
    <footer><button onClick={close}>Hủy</button><button disabled={!rows.includes(selected)} onClick={()=>choose(selected)}>Áp dụng</button></footer>
  </dialog>,document.body);
}
