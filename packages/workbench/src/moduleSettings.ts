import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {erpFetch} from './api';
import type {BusinessWorkspace} from './WorkspaceDock';

type Snapshot={company:string;enabled:string[];pins:string[];version:number;pin_version:number};
export type ModuleSettings=Pick<Snapshot,'company'|'enabled'|'pins'> & {
  installed:readonly BusinessWorkspace[];busy:boolean;error:string;
  setEnabled:(ids:string[])=>Promise<boolean>;setPins:(ids:string[])=>Promise<boolean>;reload:()=>void;
};
type Resource={key:string;snapshot?:Snapshot;busy:boolean;error:string};
const none:readonly BusinessWorkspace[]=[];
export function useModuleSettings(installed:readonly BusinessWorkspace[], company:string, user:string, token:string, active:boolean){
  const key=JSON.stringify([user,company]);
  const [state,set]=useState<Resource>();
  const [rev,refresh]=useState(0);
  const scope=state?.key===key?state:undefined;
  const snapshot=scope?.snapshot;
  const generation=useRef(0);
  const pending=useRef(false);
  const reload=useCallback(()=>refresh(n=>n+1),[]);
  const request=useCallback(async (signal:AbortSignal, change?:{kind:'enabled'|'pins';version:number;ids:string[]})=>{
    const pins=change?.kind==='pins';
    const url='/api/erp/'+(pins?'module-pins':'modules')+'?company='+encodeURIComponent(company);
    const headers=new Headers({Authorization:'Bearer '+token,'X-OVF-Company':company});
    if(change)headers.set('Content-Type','application/json');
    const response=await erpFetch(url,{method:change?'PUT':'GET',signal:AbortSignal.any([signal,AbortSignal.timeout(12000)]),
      cache:'no-store',headers,body:change?JSON.stringify({version:change.version,[change.kind]:change.ids}):undefined});
    if(!response.ok)throw Error(String(response.status));
    const data:Snapshot=await response.json();
    if(data.company!==company || !Number.isSafeInteger(data.version) || !Number.isSafeInteger(data.pin_version) ||
       !Array.isArray(data.enabled) || !Array.isArray(data.pins))throw Error('Invalid module settings');
    return data;
  },[company,token]);
  useEffect(()=>{
    ++generation.current;
    pending.current=false;
    if(!company || !token){set(undefined);return}
    if(!active)return;
    const controller=new AbortController();
    async function read(){
      if(pending.current || controller.signal.aborted)return;
      const sequence=++generation.current;
      try{
        const snapshot=await request(controller.signal);
        if(!controller.signal.aborted && sequence===generation.current)set({key,snapshot,busy:false,error:''});
      }catch{
        if(!controller.signal.aborted && sequence===generation.current)
          set(prev=>({key,snapshot:prev?.key===key?prev.snapshot:undefined,busy:false,error:'Không tải được phân hệ công ty.'}));
      }
    }
    void read();
    const focus=()=>{if(!document.querySelector('dialog[open]'))void read()};
    window.addEventListener('focus',focus);
    return ()=>{controller.abort();window.removeEventListener('focus',focus);generation.current++};
  },[company,key,request,token,rev,installed.length,active]);
  const save=useCallback(async (kind:'enabled'|'pins',ids:string[])=>{
    if(pending.current||!snapshot)return false;
    pending.current=true;
    const id=++generation.current;
    set({key,snapshot,busy:true,error:''});
    const version=kind==='pins'?snapshot.pin_version:snapshot.version;
    try {
      const next=await request(new AbortController().signal,{kind,version,ids});
      if(id!==generation.current)return false;
      set({key,snapshot:next,busy:false,error:''});
      return true;
    } catch(e){
      if(id!==generation.current)return false;
      const conflict=e instanceof Error && e.message==='409';
      set({key,snapshot,busy:false,error:conflict?'Cấu hình đã thay đổi. Tải lại trước khi lưu.':'Không thể lưu thay đổi. Kiểm tra quyền hoặc thử lại.'});
      if(conflict && kind==='pins')reload();
      return false;
    } finally{if(id===generation.current)pending.current=false}
  },[key,snapshot,request,reload]);
  const settings=useMemo<ModuleSettings|undefined>(()=>snapshot?{
    installed,company,enabled:snapshot.enabled,pins:snapshot.pins,busy:!!scope?.busy,error:scope?.error??'',
    setEnabled:ids=>save('enabled',ids),setPins:ids=>save('pins',ids),reload
  }:undefined,[snapshot,installed,company,scope?.busy,scope?.error,save,reload]);
  const visible=useMemo(()=>{
    if(!snapshot)return none;
    const allowed=installed.filter(item=>snapshot.enabled.includes(item.id));
    return [...snapshot.pins.flatMap(id=>allowed.filter(w=>w.id===id)),...allowed.filter(w=>!snapshot.pins.includes(w.id))];
  },[snapshot,installed]);
  return {settings,visible,error:scope?.error,reload};
}

export function moduleAllowsDocument(settings:ModuleSettings|undefined, app:string,name:string){
  if(!settings)return true;
  const owners=settings.installed.filter(item=>item.documents?.some(doc=>doc.app===app && doc.name===name));
  return !owners.length || owners.some(item=>settings.enabled.includes(item.id));
}
