import {useEffect,useRef,useState} from 'react';
import {GisError,type GisClient,type GisFeature,type GisLayer,type GisScope} from './api';
import type {LayerState} from './useProject';
import type {Write} from './projectModel';

type Item={bits:number;feature:GisFeature};
type Batch={id:string;stamp:string;layer:string;source:string;base:string;schema:string;items:Item[];sent:boolean};
const binary='AGFzbQEAAAABBwFgAn9/AX8DAgEABQMBABAGGQN/AUGAgMAAC38AQYCAwAALfwBBgIDAAAsHLAQGbWVtb3J5AgAEZm9sZAAACl9fZGF0YV9lbmQDAQtfX2hlYXBfYmFzZQMCCmIBYAEBf0EQIQICQAJAAkACQAJAIABFDQAgAEEIRg0EQRAhAiABQX9qDggDAwEBAQEEAgELIAEhAiABQX9qDggCAgAAAAADAQALQRAPCyAAQQdHQQN0DwsgASAAciECCyACCw==';
export async function fold(old:number,next:number){
  const {instance}=await WebAssembly.instantiate(Uint8Array.from(atob(binary),c=>c.charCodeAt(0)));
  return (instance.exports.fold as (a:number,b:number)=>number)(old,next);
}
function same(b:Batch,l:GisLayer){
  return l.readable&&b.layer===l.id&&b.source===l.sourceId&&b.base===l.contentRevision&&b.schema===l.schemaRevision;
}
export async function append(batch:Batch|undefined,l:GisLayer,action:Write,feature:GisFeature){
  if(batch&&(batch.sent||!same(batch,l)))throw Error('Hãy xử lý lô đang chờ trước.');
  const items=batch?.items.slice()??[];
  const i=items.findIndex(r=>r.feature.id===feature.id);
  const bits=await fold(items[i]?.bits??0,{save:1,move:2,add:7,remove:8}[action]);
  if(bits===16)throw Error('Mã đối tượng đã dùng trong lô.');
  if(!bits)items.splice(i,1);
  else if(i<0)items.push({bits,feature});
  else items[i]={bits,feature};
  if(!items.length)return undefined;
  if(items.length>100||new TextEncoder().encode(JSON.stringify(items)).length>4000000)
    throw Error('Lô đầy. Hãy đồng bộ trước.');
  return {id:crypto.randomUUID(),stamp:crypto.randomUUID(),layer:l.id,source:l.sourceId,base:l.contentRevision,schema:l.schemaRevision,items,sent:false};
}
// A read and conditional replacement share a single IndexedDB transaction across tabs.
export function journal(key:string,change?:{before?:Batch;after?:Batch}){
  return new Promise<Batch|undefined>((resolve,reject)=>{
    const req=indexedDB.open('ovg-local-delta',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('batches');
    req.onerror=req.onblocked=()=>reject(Error('Không mở được kho cục bộ.'));
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('batches',change?'readwrite':'readonly');
      const store=tx.objectStore('batches'),read=store.get(key);
      tx.oncomplete=()=>resolve(change?change.after:read.result);
      tx.onabort=()=>reject(Error('Kho đầy hoặc lô đã đổi ở tab khác. Hãy tải lại.'));
      read.onsuccess=()=>{
        if(!change)return;
        if(read.result?.stamp!==change.before?.stamp)return tx.abort();
        if(change.after)store.put(change.after,key);else store.delete(key);
      };
      db.close();
    };
  });
}
export function overlay(rows:LayerState[],b?:Batch){
  if(!b)return rows;
  return rows.map(row=>{
    if(!same(b,row.meta))return row;
    const edits=new Map(b.items.map(i=>[i.feature.id,i]));
    const features=row.features.flatMap(f=>{
      const item=edits.get(f.id);
      edits.delete(f.id);
      return item?.bits===8?[]:[item?.feature??f];
    });
    for(const item of edits.values())if(item.bits===7)features.push(item.feature);
    return {...row,features};
  });
}
export function useDelta(key:string|undefined,viewer:string|undefined,scope:GisScope,gis:GisClient,
  rows:LayerState[],connected:boolean,refresh:()=>void){
  const [batch,set]=useState<Batch>(),[message,note]=useState(''),[ready,enable]=useState(false);
  const [active,toggle]=useState(false),lock=useRef(false);
  const [online,network]=useState(navigator.onLine);
  const layer=rows.find(r=>r.meta.id===batch?.layer)?.meta;
  useEffect(()=>{
    if(!key)return;
    let live=true;
    journal(key).then(b=>{if(live){set(b);enable(true)}},()=>{if(live)note('Không mở được kho cục bộ.')});
    const update=()=>{network(navigator.onLine);if(navigator.onLine&&live&&key&&!lock.current)note('')};
    window.addEventListener('online',update);window.addEventListener('offline',update);
    return ()=>{live=false;window.removeEventListener('online',update);window.removeEventListener('offline',update)};
  },[key]);
  async function replace(before?:Batch,after?:Batch){
    if(!key||!ready)throw Error('Kho cục bộ chưa sẵn sàng.');
    await journal(key,{before,after});set(after);
  }
  async function save(l:GisLayer,a:Write,f:GisFeature){
    if(lock.current)throw Error('Đang đồng bộ.');
    await replace(batch,await append(batch,l,a,f));note('');
  }
  async function flush(){
    if(!batch||lock.current||!online||!connected||!layer)return;
    lock.current=true;toggle(true);
    let current=batch;
    try{
      const signal=AbortSignal.timeout(30000);
      if(await gis.deltaIdentity(signal)!==viewer)throw Error('Tài khoản đã đổi.');
      const now=await gis.resolveSource(scope,batch.layer,signal);
      if(now.sourceId!==batch.source||now.schemaRevision!==batch.schema)throw Error('Nguồn hoặc cấu trúc lớp đã đổi.');
      if(batch.sent){
        if(!await gis.deltaReceipt(now,batch.id,batch.base,batch.items,signal))throw Error('Chưa xác nhận được giao dịch. Không tự gửi lại.');
      }else{
        if(!same(batch,now))throw Error('Xung đột phiên bản. Bản cục bộ vẫn được giữ.');
        current={...batch,sent:true,stamp:crypto.randomUUID()};
        await replace(batch,current);
        await gis.sendDelta(now,batch.id,batch.items,signal);
      }
      await replace(current);note('');refresh();
    }catch(error){
      if(current!==batch&&error instanceof GisError&&[400,403,404,409,422].includes(error.status)){
        try{await replace(current,batch)}catch{note('Kiểm tra lại lô sau khi tải lại.');return}
      }
      note(error instanceof Error?error.message:'Chưa đồng bộ được.');
    }finally{lock.current=false;toggle(false)}
  }
  const latest=useRef(flush);latest.current=flush;
  useEffect(()=>{
    if(!batch||batch.sent||active||message||!connected||!online||!layer)return;
    const timer=setTimeout(()=>void latest.current(),batch.items.length>=100?0:3000);
    return ()=>clearTimeout(timer);
  },[batch,active,message,connected,online,!!layer]);
  useEffect(()=>{
    function sync(e:KeyboardEvent){
      if(batch&&(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();void latest.current()}
    }
    window.addEventListener('keydown',sync);
    return ()=>window.removeEventListener('keydown',sync);
  },[batch]);
  function download(){
    if(!batch||!layer?.readable||layer.sourceId!==batch.source)return;
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(batch)],{type:'application/json'}));
    a.download='delta-'+batch.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  }
  async function drop(){
    if(lock.current||!batch||!confirm('Bỏ bản cục bộ? Thao tác này không hoàn tác dữ liệu đã gửi.'))return;
    try{await replace(batch);note('');refresh()}catch{note('Hãy tải lại để kiểm tra lô.')}
  }
  return {batch,ready,active,save,flush,drop,download,online,message,available:!!layer?.readable};
}
