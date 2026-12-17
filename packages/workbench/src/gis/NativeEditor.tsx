import {useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {IconClose} from '@arco-design/web-react/icon';
import {GisError,coordinateText,typedCoordinates,type GisFeature,type GisLayer} from './api';
import {useGis} from './projectModel';
import {describe} from './useProject';
import './editHistory.css';

// SPEC 086 FR-010: a VN-2000 feature is read and written in its stored EPSG; the browser applies no coordinate operation.
export function NativeEditor({layer,id,disabled}:{layer:GisLayer;id:string;disabled:boolean}){
  const [open,toggle]=useState(false);
  return <>
    <button type="button" disabled={disabled} onClick={()=>toggle(true)}>Sửa tọa độ gốc</button>
    {open&&createPortal(<Editor layer={layer} id={id} close={()=>toggle(false)}/>,document.body)}
  </>;
}

function Editor({layer,id,close}:{layer:GisLayer;id:string;close:()=>void}){
  const {gis,refresh,choose,expire}=useGis();
  const dialog=useRef<HTMLDialogElement>(null);
  const request=useRef<AbortController|null>(null);
  // One id per dialog: resending after a lost receipt replays the same changeset instead of writing twice.
  const operation=useRef(crypto.randomUUID());
  const title=useId();
  const [feature,load]=useState<GisFeature>();
  const [text,setText]=useState('');
  const [busy,wait]=useState('Đang đọc tọa độ gốc…');
  const [error,warn]=useState('');
  const [removing,confirm]=useState(false);
  const shape=feature?.geometry;
  const typed=!!shape&&['Point','LineString','Polygon'].includes(shape.type);
  const unit=layer.nativeCrs===4756?'kinh độ, vĩ độ (độ)':'E, N (mét)';
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    run(async signal=>{
      const f=await gis.nativeFeature(layer,id,signal);
      load(f);
      if(f.geometry)setText(coordinateText(f.geometry.type,f.geometry.coordinates));
    });
    return ()=>{request.current?.abort();request.current=null;el.close();};
  },[]);
  async function run(job:(signal:AbortSignal)=>Promise<void>,writing?:string){
    if(request.current)return;
    const task=new AbortController();
    request.current=task;
    if(writing)wait(writing);
    warn('');
    try{await job(task.signal);}
    catch(e){
      if(task.signal.aborted)return;
      if(e instanceof GisError&&e.status===401){close();expire();return;}
      warn(writing&&(!(e instanceof GisError)||!e.status||e.status===408||e.status>=500)
        ?'Chưa nhận được biên nhận. Bấm lại để gửi đúng thao tác này, hoặc đóng và tải lại lớp.':describe(e));
    }finally{
      if(!task.signal.aborted){wait('');request.current=null;}
    }
  }
  function done(){close();choose(null);refresh();}
  const save=()=>run(async signal=>{
    const geometry={type:shape!.type,coordinates:typedCoordinates(shape!.type,text)};
    await gis.nativeSave(layer,{...feature!,geometry},operation.current,signal);
    done();
  },'Đang ghi tọa độ gốc…');
  const remove=()=>run(async signal=>{
    await gis.remove(layer,layer,id,operation.current,signal);
    done();
  },'Đang xóa…');
  return <dialog ref={dialog} className="ovg-journal" aria-labelledby={title}
    onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <header><h2 id={title}>Tọa độ gốc · {layer.name} · EPSG:{layer.nativeCrs}</h2>
      <button aria-label="Đóng tọa độ gốc" disabled={!!busy} onClick={close}><IconClose/></button>
    </header>
    <section style={{flex:1,overflow:'auto',padding:16,display:'grid',gap:8,alignContent:'start'}}>
      <p>Đọc và ghi đúng hệ lưu trữ của lớp, không đổi hệ tọa độ.</p>
      {typed&&<label style={{display:'grid',gap:4}}>Tọa độ {unit}. Mỗi dòng một đỉnh «x y»; các vòng đa giác cách nhau một dòng trống.
        <textarea rows={12} spellCheck={false} value={text} disabled={!!busy} onChange={e=>setText(e.target.value)}/></label>}
      {feature&&!typed&&<p>Hình học {shape?.type??'trống'} chưa sửa được bằng chữ ở đây.</p>}
    </section>
    {busy&&<p role="status" style={{margin:'6px 16px'}}>{busy}</p>}
    {error&&<p role="alert">{error}</p>}
    <footer>
      <span/>
      {typed&&<button className="ovg-confirm" disabled={!!busy} onClick={save}>Lưu tọa độ</button>}
      {layer.canDelete&&feature&&(removing
        ?<button disabled={!!busy} onClick={remove}>Xác nhận xóa</button>
        :<button disabled={!!busy} onClick={()=>confirm(true)}>Xóa</button>)}
    </footer>
  </dialog>;
}
