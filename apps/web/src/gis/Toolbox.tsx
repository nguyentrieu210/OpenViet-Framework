import {useState} from 'react';
import {normalizeSearchText} from '@openviet-framework/workbench';
import type {Operation} from './vectorOps';

// Trusted tools are registered in the application bundle. Preferences contain only IDs.
const groups=[
  {id:'vector',title:'Phân tích vector',actions:[
    ['buffer','Vùng đệm'],['intersect','Giao cắt'],['clip','Cắt theo vùng'],['union','Hợp nhất vùng'],['centroid','Tâm hình học']]},
  {id:'quality',title:'Kiểm tra dữ liệu',actions:[['quality','Chất lượng lớp']]},
] as const;
type Plugin=typeof groups[number]['id'];

export function usePlugins(owner:string){
  const key='ovf:gis:plugins:v1:'+owner;
  const [disabled,set]=useState<Plugin[]>(()=>{
    try{
      const values=JSON.parse(localStorage.getItem(key)??'[]');
      if(Array.isArray(values))return groups.filter(g=>values.includes(g.id)).map(g=>g.id);
    }catch{}
    return [];
  });
  function toggle(id:Plugin){
    const next=disabled.includes(id)?disabled.filter(v=>v!==id):[...disabled,id];
    set(next);
    try{localStorage.setItem(key,JSON.stringify(next))}catch{}
  }
  return {disabled,toggle};
}
export default function Toolbox({plugins,run,ready,toggle}:{plugins:ReturnType<typeof usePlugins>;
  run:(action:Operation|'quality')=>void;ready:boolean;toggle:(id:Plugin)=>void}){
  const [q,search]=useState('');
  const visible=groups.map(g=>({...g,actions:g.actions.filter(([,name])=>
    normalizeSearchText(g.title+' '+name).includes(normalizeSearchText(q.trim())))})).filter(g=>g.actions.length);
  return <section className="gis-toolbox" aria-label="Hộp công cụ GIS">
    <input type="search" placeholder="Tìm công cụ…" aria-label="Tìm công cụ GIS" value={q} onChange={e=>search(e.target.value)}/>
    {!ready && <p>Mở lớp dữ liệu để chạy công cụ.</p>}
    {!visible.length && <p>Không có công cụ phù hợp.</p>}
    {visible.map(group=>{
      const off=plugins.disabled.includes(group.id);
      return <div key={group.id}>
        <label>{group.title}<input type="checkbox" role="switch" aria-label={'Bật plugin '+group.title}
          checked={!off} onChange={()=>toggle(group.id)}/></label>
        {!off && group.actions.map(([id,title])=>
          <button key={id} type="button" disabled={!ready} onClick={()=>run(id)}>{title}<span aria-hidden="true">›</span></button>)}
      </div>;
    })}
  </section>;
}
