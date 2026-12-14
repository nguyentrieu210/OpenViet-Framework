import {useState} from 'react';
import { IconClose } from '@arco-design/web-react/icon';
import {useWorkbench} from '../WorkbenchContext';
import {principalHasRole} from '../roles';
import {normalizeSearchText} from '../registries';
import {useTenantDirectory} from './RecordAccessPanels';

export function ShareReaders({initial,member}:{initial:string[];member:string}){
  const {principal}=useWorkbench();
  const admin=principalHasRole(principal,'admin');
  const {users,error}=useTenantDirectory(admin);
  const [readers,setReaders]=useState(initial);
  const [query,setQuery]=useState('');
  const [invalid,setInvalid]=useState('');
  const active=users.filter(u=>u.user_id!==member&&u.user_type!=='website');
  const needle=normalizeSearchText(query.trim());
  const matches=active.filter(u=>!readers.includes(u.user_id)&&normalizeSearchText([u.display_name,u.email,u.user_id].join(' ')).includes(needle)).slice(0,6);
  const label=(id:string)=>{
    const user=active.find(u=>u.user_id===id);
    if(!user?.display_name)return id;
    return active.some(u=>u!==user&&u.display_name===user.display_name)
      ?user.display_name+' · '+(user.email||id):user.display_name;
  };
  function add(id:string){
    if(!id||id===member||readers.includes(id)||/\s/.test(id))return setInvalid('Chọn một thành viên khác.');
    if(readers.length>=32)return setInvalid('Đã chọn đủ 32 thành viên.');
    setReaders([...readers,id]);setQuery('');setInvalid('');
  }
  const lookup=admin&&!error;
  return <div className="ov-readers">
    <input type="hidden" name="readers" value={readers.join('\n')}/>
    <label>{lookup?'Tìm thành viên trong tổ chức':'Mã thành viên'}
      <input name="lookup" value={query} autoComplete="off" className="control" placeholder={lookup?'Tên, email hoặc mã thành viên':'Dán mã từ mục Được chia sẻ'}
        onChange={e=>{setQuery(e.target.value);setInvalid('');}}
        onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(matches.length===1)add(matches[0].user_id);else if(!lookup)add(query.trim());}}}/>
    </label>
    {query.trim()&&<div className="ov-reader-options">
      {matches.map(u=><button key={u.user_id} type="button" onClick={()=>add(u.user_id)}>
        <b>{u.display_name}</b><small>{u.email||u.user_id}</small></button>)}
      {!matches.length&&<button type="button" onClick={()=>add(query.trim())}>Thêm bằng mã thành viên</button>}
    </div>}
    {invalid&&<small role="alert">{invalid}</small>}
    <div className="ov-reader-chips">{readers.map(id=>
      <button key={id} title={id} type="button" aria-label={'Bỏ '+label(id)} onClick={()=>setReaders(readers.filter(r=>r!==id))}>{label(id)} <IconClose/></button>)}</div>
    <small>Người được chọn có thể xem và tải xuống. Gỡ người nhận và bỏ chọn cả tổ chức để chuyển về riêng tư.</small>
  </div>;
}
