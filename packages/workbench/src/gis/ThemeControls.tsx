import {useState} from 'react';
import {IconUp,IconDown,IconDelete,IconSave,IconClose} from '@arco-design/web-react/icon';
import {useGis} from './projectModel';
import {shift,type Theme} from './mapThemes';
import './themes.css';

export function ThemeControls({close}:{close:()=>void}){
  const m=useGis(),t=m.themes;
  const [name,setName]=useState('');
  const [confirm,ask]=useState<{theme:Theme;remove:boolean}>();
  const locked=m.busy||m.loading||m.doc.working||!!m.doc.pending;
  const ids=t.ordered.map(row=>row.meta.id);
  function apply(theme:Theme){
    if(locked)return;
    ask(undefined);
    if(!m.applyTheme(theme)){t.report('Quyền hoặc cấu trúc lớp đã thay đổi. Chưa áp dụng.');return}
    m.choose(null);
    if(!t.order(theme.pins.map(p=>p.id)))return;
    t.report('Đã áp dụng '+theme.name+' cho bản đồ chính.');
  }
  return <section className="ovg-themes" aria-label="Chủ đề và thứ tự vẽ">
    <header><strong>Chủ đề cá nhân</strong>
      <button type="button" aria-label="Đóng chủ đề" onClick={close}><IconClose/></button>
    </header>
    <form onSubmit={e=>{e.preventDefault();if(!locked&&t.save(name)){setName('');ask(undefined)}}}>
      <input value={name} onChange={e=>setName(e.target.value)} maxLength={60} placeholder="Tên chủ đề mới" aria-label="Tên chủ đề mới"/>
      <button type="submit" disabled={locked||!name.trim()}>Lưu</button>
    </form>
    {t.themes.map(theme=><div key={theme.name}>
      <button type="button" disabled={locked} aria-label={'Áp dụng chủ đề '+theme.name} onClick={()=>apply(theme)} title={theme.name}>
        <span>{theme.name}</span><small>{theme.pins.filter(p=>p.visible).length}/{theme.pins.length}</small>
      </button>
      <button type="button" title="Ghi đè bằng bản đồ chính" aria-label={'Cập nhật chủ đề '+theme.name} disabled={locked}
        onClick={()=>ask({theme,remove:false})}><IconSave/></button>
      <button type="button" title="Xóa chủ đề" aria-label={'Xóa chủ đề '+theme.name} disabled={locked}
        onClick={()=>ask({theme,remove:true})}><IconDelete/></button>
    </div>)}
    {confirm&&<div className="ovg-theme-confirm"><span>{confirm.remove?'Xóa':'Ghi đè'} “{confirm.theme.name}”?</span>
      <button type="button" onClick={()=>ask(undefined)}>Hủy</button>
      <button type="button" disabled={locked} onClick={()=>{
        if(confirm.remove)t.remove(confirm.theme.name);
        else t.save(confirm.theme.name,true);
        ask(undefined);
      }}>{confirm.remove?'Xóa':'Ghi đè'}</button></div>}
    {t.message&&<p role="status">{t.message}</p>}
    <small>Lưu trên thiết bị này. {m.doc.allowed?'Kiểu và lớp đang hiện được chia sẻ khi lưu bản đồ.':'Chỉ xem trước trong phiên này.'}</small>
    <header><strong>Thứ tự vẽ</strong>
      <button type="button" disabled={!t.custom||locked} onClick={()=>t.order([])}>Theo cây lớp</button>
    </header>
    {t.ordered.map((row,i)=><div key={row.meta.id} data-draw-layer={row.meta.id}>
      <span title={row.meta.name}>{m.prefs.get(row.meta.id)?.alias||row.meta.name}</span>
      <button type="button" disabled={locked||!i} aria-label={'Vẽ trên '+row.meta.name}
        onClick={()=>t.order(shift(ids,i,-1))}><IconUp/></button>
      <button type="button" disabled={locked||i===ids.length-1} aria-label={'Vẽ dưới '+row.meta.name}
        onClick={()=>t.order(shift(ids,i,1))}><IconDown/></button>
    </div>)}
  </section>;
}
