import {useEffect,useMemo,useId,useLayoutEffect,useRef,useState} from 'react';
import {IconClose,IconRefresh,IconDelete} from '@arco-design/web-react/icon';
import {normalizeSearchText} from '../registries';
import {useAppearance} from '../components/Appearance';
import {chromeOptions,type Chrome} from './layoutProfiles';
import {combo,defaults,initial,parseSettings,problem,selectionDefault,titles,type Settings} from './shortcuts';
import './gisPreferences.css';

function read(key:string){
  try{return localStorage.getItem(key)}catch{return undefined}
}
export function useGisPreferences(storage:string){
  const [raw,set]=useState(()=>read(storage));
  useEffect(()=>{
    function sync(e:StorageEvent){
      if(e.key===storage||e.key===null)set(read(storage));
    }
    const reload=()=>set(read(storage));
    window.addEventListener('storage',sync);
    window.addEventListener('ovg-settings',reload);
    return ()=>{window.removeEventListener('storage',sync);window.removeEventListener('ovg-settings',reload)};
  },[storage]);
  function save(previous:string|null|undefined,settings:Settings){
    if(previous===undefined)throw Error('Trình duyệt đang chặn lưu tùy chọn.');
    if(previous!==read(storage))throw Error('Tùy chọn đã đổi ở cửa sổ khác. Đóng và mở lại để xem.');
    const next=JSON.stringify({version:1,...settings});
    try{localStorage.setItem(storage,next)}catch{throw Error('Không thể lưu tùy chọn trên thiết bị này.')}
    set(next);
    window.dispatchEvent(new Event('ovg-settings'));
  }
  return {raw,settings:useMemo(()=>parseSettings(raw??null),[raw]),save};
}

type Props={profile:ReturnType<typeof useGisPreferences>;chrome:Chrome;change:(next:Partial<Chrome>)=>void;close:()=>void};
export function GisPreferences({profile,chrome,change,close}:Props){
  const dialog=useRef<HTMLDialogElement>(null);
  const label=useId();
  const appearance=useAppearance();
  const [{raw,settings},update]=useState(()=>({raw:profile.raw,settings:profile.settings}));
  const original=useRef(profile.settings);
  const {keys,color}=settings;
  const [tools,edit]=useState(chrome);
  const [filter,search]=useState('');
  const [error,warn]=useState('');
  const [editing,record]=useState('');
  const [tab,switchTab]=useState<'keys'|'display'>('keys');
  const rows=Object.entries(titles).filter(([id,name])=>normalizeSearchText(name+' '+(keys[id]??'')).includes(normalizeSearchText(filter)));
  useLayoutEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    el.querySelector('input')?.focus();
    return ()=>el.close();
  },[]);
  function assign(id:string,value:string){
    const message=problem(keys,id,value);
    warn(message);
    if(message)return;
    record('');
    update({raw,settings:{...settings,keys:{...keys,[id]:value}}});
  }
  const nextColor=(color:string)=>update({raw,settings:{...settings,color}});
  return <dialog data-section={tab} className="ovg-create ovg-personal" ref={dialog} aria-labelledby={label}
    onCancel={e=>{e.preventDefault();if(editing){record('');warn('')}else close()}}>
    <header><h2 id={label}>Phím tắt và giao diện</h2>
      <button aria-label="Đóng tùy chọn" onClick={close}><IconClose/></button>
    </header>
    <nav aria-label="Tùy chọn cá nhân">
      <button aria-pressed={tab==='keys'} onClick={()=>{switchTab('keys');warn('')}}>Phím tắt</button>
      <button aria-pressed={tab==='display'} onClick={()=>{switchTab('display');warn('')}}>Màu và thanh công cụ</button>
    </nav>
    {tab==='keys'?<>
      <div className="ovg-key-search">
        <input type="search" aria-label="Tìm lệnh hoặc phím" placeholder="Tìm lệnh hoặc phím…" value={filter} onChange={e=>search(e.target.value)}/>
        <button onClick={()=>{update({raw,settings:{...settings,keys:initial().keys}});warn('')}}>Đặt lại phím</button>
      </div>
      <div className="ovg-key-list">
        {!rows.length&&<span>Không có lệnh phù hợp.</span>}
        {rows.map(([id,name])=><div key={id}>
          <span>{name}</span>
          <button className="ovg-combo" aria-label={'Phím cho '+name} aria-pressed={editing===id}
            onClick={()=>{record(id);warn('')}} onBlur={()=>record('')}
            onKeyDown={e=>{
              if(editing!==id||e.key==='Tab'||e.key==='Escape'||e.nativeEvent.isComposing)return;
              e.preventDefault();e.stopPropagation();
              if(e.repeat||['Control','Alt','Meta','Shift'].includes(e.key))return;
              assign(id,e.key==='Backspace'||e.key==='Delete'?'':combo(e));
            }}>{editing===id?'Nhấn phím…':keys[id]||'Chưa gán'}</button>
          <button aria-label={'Gỡ phím '+name} title="Gỡ phím" disabled={!keys[id]} onClick={()=>assign(id,'')}><IconDelete/></button>
          <button aria-label={'Đặt lại '+name} title={'Mặc định · '+(defaults[id]??'Chưa gán')} disabled={(keys[id]??'')===(defaults[id]??'')}
            onClick={()=>assign(id,defaults[id]??'')}><IconRefresh/></button>
        </div>)}
      </div>
      <small>Chọn ô rồi nhấn phím. Space để kéo bản đồ. F7 trên dòng lớp mở Kiểu lớp.</small>
    </>:<div className="ovg-key-list ovg-profile-display">
      <div><label htmlFor={label+'-color'}>Màu đối tượng đang chọn</label>
        <input type="color" id={label+'-color'} value={color} onChange={e=>nextColor(e.target.value)}/>
        <button aria-label="Đặt lại màu chọn" title="Đặt lại màu chọn" onClick={()=>nextColor(selectionDefault)}><IconRefresh/></button>
      </div>
      {appearance&&<div><span>Màu chủ đề dùng chung</span>
        <button disabled={tools!==chrome||settings!==original.current} title="Áp dụng thay đổi trước khi mở giao diện Framework" onClick={()=>{close();appearance.openColors()}}>Mở giao diện Framework</button></div>}
      <div><label htmlFor={label+'-size'}>Biểu tượng công cụ</label>
        <select id={label+'-size'} value={tools.icons} onChange={e=>edit({...tools,icons:e.target.value as Chrome['icons']})}>
          <option value="small">Nhỏ</option><option value="medium">Vừa</option><option value="large">Lớn</option>
        </select>
      </div>
      <label><input type="checkbox" checked={tools.project} onChange={e=>edit({...tools,project:e.target.checked})}/> Thanh dự án GIS</label>
      <label><input type="checkbox" checked={tools.layers} onChange={e=>edit({...tools,layers:e.target.checked})}/> Thanh lớp và số hóa</label>
      <button onClick={()=>edit({...chromeOptions(),bands:undefined,palettes:undefined})}>Đặt lại thanh công cụ</button>
    </div>}
    {error&&<div role="alert">{error}</div>}
    <footer><small>Riêng cho tài khoản trên thiết bị này.<br/>Thanh công cụ theo dự án.</small>
      <button onClick={close}>Hủy</button>
      <button className="ovg-apply" onClick={()=>{
        try{
          if(settings!==original.current)profile.save(raw,settings);
          if(tools!==chrome)change(tools);
          close();
        }catch(e){warn(e instanceof Error?e.message:'Không lưu được tùy chọn.')}
      }}>Áp dụng</button>
    </footer>
  </dialog>;
}
