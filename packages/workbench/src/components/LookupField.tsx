import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { IconCheck, IconDown, IconSearch } from '@arco-design/web-react/icon';
import { normalizeSearchText } from '../registries';
import { useWorkbench } from '../WorkbenchContext';
import type { TenantUserRecord } from '../types';
import './lookup.css';

type Option = {value:string; label:string; hint?:string; aliases?:string};
type Props = {
  value:string; options:Option[]; onChange:(value:string)=>void;
  label?:string; placeholder:string; required?:boolean; disabled?:boolean; readOnly?:boolean;
  id?:string; name?:string; className?:string; invalid?:boolean; describedBy?:string;
  commitOnly?:boolean;onFinish?:()=>void;
  loading?:boolean; remote?:boolean; onSearch?:(text:string)=>void; allowText?:boolean;
};

export function LookupField({value,options,onChange,label,placeholder,required,disabled,readOnly,
  id,name,className='control',invalid,describedBy,loading,remote,onSearch,allowText,commitOnly,onFinish}:Props) {
  const input=useRef<HTMLInputElement>(null);
  const popup=useRef<HTMLDivElement>(null);
  const listId=useId();
  const original=useRef(value);
  const [query,setQuery]=useState<string>();
  const [index,setIndex]=useState(0);
  const [remember,setRemember]=useState<Option>();
  const open=query!==undefined && !disabled && !readOnly;
  const selected=options.find(o=>o.value===value) ?? (remember?.value===value ? remember : undefined);
  const visible=selected?.label || (value.startsWith('identity:')?'Thành viên':value);
  const match=normalizeSearchText(query??'');
  const rows=remote || onSearch ? options : options.filter(o=>normalizeSearchText(o.label+' '+(o.hint??'')+' '+o.value+' '+(o.aliases??'')).includes(match));
  const active=Math.min(index,rows.length-1);
  const showMenu=open && (rows.length>0 || !!query?.trim());
  function choose(option:Option){
    setRemember(option);
    onChange(option.value);
    onFinish?.();
    setQuery(undefined);
  }
  useLayoutEffect(()=>{
    const node=popup.current;
    const field=input.current;
    if(!node || !field || !showMenu)return;
    const position=()=>{
      const box=field.getBoundingClientRect();
      const above=innerHeight-box.bottom<190 && box.top>innerHeight-box.bottom;
      const width=Math.min(innerWidth-20,Math.max(box.width,245));
      Object.assign(node.style,{
        width:width+'px',left:Math.max(8,Math.min(innerWidth-width-8,box.left))+'px',
        top:above?'auto':box.bottom+4+'px',bottom:above?innerHeight-box.top+4+'px':'auto',
        maxHeight:Math.min(246,Math.max(55,(above?box.top:innerHeight-box.bottom)-12))+'px',
      });
    };
    position();
    node.showPopover();
    window.addEventListener('scroll',position,true);
    window.addEventListener('resize',position);
    return ()=>{
      node.hidePopover();
      window.removeEventListener('scroll',position,true);
      window.removeEventListener('resize',position);
    };
  },[showMenu]);
  useEffect(()=>{
    const box=popup.current;
    const item=box?.querySelector<HTMLElement>('[data-active]');
    if(!showMenu||!box||!item)return;
    if(item.offsetTop<box.scrollTop)box.scrollTop=item.offsetTop;
    else if(item.offsetTop+item.offsetHeight>box.scrollTop+box.clientHeight)
      box.scrollTop=item.offsetTop+item.offsetHeight-box.clientHeight;
  },[showMenu,active]);
  const start=()=>{
    if(disabled||readOnly||open)return;
    original.current=value;
    setQuery('');setIndex(0);onSearch?.('');
  };
  return <div className="ovf-lookup">
    <input ref={input} id={id} name={name} className={className} type="text" autoComplete="off" spellCheck={false}
      role="combobox" aria-label={label} aria-expanded={showMenu} aria-controls={listId} aria-autocomplete="list"
      aria-activedescendant={open&&active>=0?listId+'-'+active:undefined}
      aria-invalid={invalid||undefined} aria-describedby={describedBy}
      placeholder={open&&visible?visible:placeholder} required={required && !(open && value)} disabled={disabled} readOnly={readOnly}
      value={open?query:visible} onFocus={e=>{
        // Programmatic initial focus should not cover the next row of a new form.
        if(allowText && onSearch && e.currentTarget.closest('.doc-create-form'))original.current=value;
        else start();
      }} onClick={start} onBlur={()=>{setQuery(undefined);onFinish?.();}}
      onChange={e=>{
        const text=e.target.value;
        setQuery(text);setIndex(0);onSearch?.(text);
        if(!commitOnly)onChange(allowText?text:'');
      }}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return;
        if(e.key==='ArrowDown'||e.key==='ArrowUp'){
          e.preventDefault();e.stopPropagation();
          if(!open){start();return;}
          if(rows.length)setIndex((active+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length);
        } else if(open && e.key==='Escape'){
          e.preventDefault();e.stopPropagation();setQuery(undefined);
          if(value!==original.current)onChange(original.current);
          if(onFinish)onFinish();else onSearch?.(original.current);
        } else if(open && e.key==='Enter'){
          e.preventDefault();e.stopPropagation();
          if(!loading && rows[active])choose(rows[active]);
        } else if(open && e.key==='Tab' && !allowText && query && rows.length===1)choose(rows[0]);
        else if(open && e.key==='Backspace' && !query && value)onChange('');
      }}/>
    {!readOnly && (open?<IconSearch/>:<IconDown/>)}
    <div id={listId} ref={popup} popover="manual" role="listbox" className="ovf-lookup-menu"
      onMouseDown={e=>e.preventDefault()}>
      {loading ? <small>Đang tìm…</small> : !rows.length ? <small>{allowText&&!onSearch?'Dùng giá trị vừa nhập':'Không tìm thấy kết quả'}</small> :
        rows.map((row,i)=><div role="option" key={row.value} id={listId+'-'+i} data-active={i===active||undefined}
          aria-selected={row.value===value} onClick={()=>choose(row)}>
          <span>{row.label}</span>{row.hint && <small>{row.hint}</small>}{row.value===value && <IconCheck/>}
        </div>)}
    </div>
  </div>;
}

export function MemberLookup({users,label,value,onChange,disabled,id}:{
  users:TenantUserRecord[];id?:string;label:string;value:string;onChange:(id:string)=>void;disabled?:boolean;
}){
  const {principal,displayName,authToken}=useWorkbench();
  const [directory,setDirectory]=useState<{user_id:string;name:string}[]>([]);
  useEffect(()=>{
    setDirectory([]);
    if(users.length || !authToken)return;
    const controller=new AbortController();
    void fetch('/api/team-chat?directory=true',{signal:controller.signal,cache:'no-store',
      headers:{Authorization:'Bearer '+authToken}})
      .then(r=>r.ok?r.json():null)
      .then(data=>{if(!controller.signal.aborted && Array.isArray(data?.people))setDirectory(data.people);})
      .catch(()=>{});
    return ()=>controller.abort();
  },[authToken,users.length]);
  const people=users.length?users.map(u=>({user_id:u.user_id,name:u.display_name, status:u.status, email:u.email})):directory;
  const options=people.map(person=>{
    const {user_id,name}=person;
    const self=user_id===principal?.user_id;
    const title=(self && displayName)||name;
    return {value:user_id,label:title && !title.startsWith('identity:') ? title : user_id.startsWith('identity:')?'Thành viên':user_id,
      hint:'status' in person && person.status==='suspended' ? 'Tạm ngừng' : self ? 'Bạn' :
        'email' in person && person.email ? String(person.email) : !user_id.startsWith('identity:') && title!==user_id ? user_id : undefined};
  });
  return <LookupField id={id} label={label} value={value} options={options} onChange={onChange} required disabled={disabled}
    placeholder={options.length?'Tìm thành viên…':'Nhập mã thành viên'} allowText={!options.length}/>;
}
