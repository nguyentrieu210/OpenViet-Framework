import {useMemo,useState} from 'react';
import {inOrder,nameKey,legalName,readThemes,snapshot,type Theme} from './mapThemes';
import type {LayerState} from './useProject';

function read(key?:string):{themes:Theme[];order:string[]}{
  try{
    const parsed=key&&JSON.parse(localStorage.getItem(key)??'null');
    const order=parsed?.order;
    return {themes:readThemes(parsed?.themes),order:Array.isArray(order)&&order.length<=100&&order.every(id=>typeof id==='string')?order:[]};
  }catch{return {themes:[],order:[]}}
}
export function useMapThemes(scope:string|undefined,layers:LayerState[]){
  const key=scope&&scope+':themes:1';
  const [prefs,set]=useState(()=>read(key));
  const [message,report]=useState('');
  const readable=useMemo(()=>layers.filter(r=>r.meta.readable),[layers]);
  const ordered=useMemo(()=>inOrder(readable,prefs.order,r=>r.meta.id),[readable,prefs.order]);
  function update(next:typeof prefs){
    if(!key){report('Thiếu phiên dự án để lưu cấu hình.');return false}
    try{
      const current=read(key);
      if(JSON.stringify(current)!==JSON.stringify(prefs)){
        set(current);report('Cấu hình từ cửa sổ khác vừa được nạp. Hãy kiểm tra lại.');return false;
      }
      localStorage.setItem(key,JSON.stringify(next));
      set(next);report('');return true;
    }catch{report('Không lưu được cấu hình trên thiết bị này.');return false}
  }
  function save(name:string,replace=false){
    name=name.trim().normalize('NFC');
    if(!legalName(name)){report('Nhập tên hợp lệ, tối đa 60 ký tự.');return false}
    const exists=prefs.themes.some(t=>nameKey(t.name)===nameKey(name));
    if(exists&&!replace){report('Đã có chủ đề cùng tên.');return false}
    if(!exists&&prefs.themes.length>=20){report('Tối đa 20 chủ đề cá nhân.');return false}
    try{
      const theme=snapshot(name,ordered);
      if(!readThemes([theme]).length){report('Cấu hình ký hiệu không hợp lệ.');return false}
      const ok=update({...prefs,themes:exists?prefs.themes.map(t=>nameKey(t.name)===nameKey(name)?theme:t):[...prefs.themes,theme]});
      if(ok)report('Đã lưu '+name+'.');
      return ok;
    }catch(e){report((e as Error).message);return false}
  }
  return {ordered,save,themes:prefs.themes,custom:!!prefs.order.length,message,report,
    order:(order:string[])=>update({...prefs,order}),
    remove:(name:string)=>update({...prefs,themes:prefs.themes.filter(t=>t.name!==name)})};
}
