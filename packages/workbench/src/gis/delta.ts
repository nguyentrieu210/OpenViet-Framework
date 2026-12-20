import {useEffect,useRef,useState} from 'react';
import {GisError,type GisClient,type GisFeature,type GisLayer,type GisScope} from './api';
import type {LayerState} from './useProject';
import type {Write} from './projectModel';

type Item={bits:number;feature:GisFeature};
type Batch={id:string;stamp:string;layer:string;source:string;base:string;schema:string;items:Item[];sent:boolean;hold?:string};
const binary='AGFzbQEAAAABBwFgAn9/AX8DAgEABQMBABAGGQN/AUGAgMAAC38AQYCAwAALfwBBgIDAAAsHLAQGbWVtb3J5AgAEZm9sZAAACl9fZGF0YV9lbmQDAQtfX2hlYXBfYmFzZQMCCmIBYAEBf0EQIQICQAJAAkACQAJAIABFDQAgAEEIRg0EQRAhAiABQX9qDggDAwEBAQEEAgELIAEhAiABQX9qDggCAgAAAAADAQALQRAPCyAAQQdHQQN0DwsgASAAciECCyACCw==';
export async function fold(old:number,next:number){
  const {instance}=await WebAssembly.instantiate(Uint8Array.from(atob(binary),c=>c.charCodeAt(0)));
  return (instance.exports.fold as (a:number,b:number)=>number)(old,next);
}
function same(b:Batch,l:GisLayer){
  return l.readable&&b.layer===l.id&&b.source===l.sourceId&&b.base===l.contentRevision&&b.schema===l.schemaRevision;
}
export function writable(layer:GisLayer,action:Write){
  return layer.readable&&({add:layer.canCreate,save:layer.canAttributes,move:layer.canGeometry,remove:layer.canDelete})[action];
}
function allowed(layer:GisLayer,item:Item){
  switch(item.bits){
    case 1:return writable(layer,'save');
    case 2:return writable(layer,'move');
    case 3:return writable(layer,'save')&&writable(layer,'move');
    case 7:return writable(layer,'add');
    case 8:return writable(layer,'remove');
    default:return false;
  }
}
export async function append(batch:Batch|undefined,l:GisLayer,action:Write,feature:GisFeature){
  if(!writable(l,action))throw Error('Không có quyền thực hiện thao tác này.');
  if(batch&&(batch.hold||batch.sent||!same(batch,l)))throw Error('Hãy xử lý lô đang chờ trước.');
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
  rows:LayerState[],connected:boolean,refresh:()=>void,reconcile:(update:(rows:LayerState[])=>LayerState[])=>void,revoke:(id:string)=>void,lease:(items:Item[])=>string|undefined=()=>undefined){
  const [batch,set]=useState<Batch>(),[message,note]=useState(''),[ready,enable]=useState(false);
  const [active,toggle]=useState(false),lock=useRef(false);
  const [online,network]=useState(navigator.onLine);
  const [exportRefused,denyExport]=useState(false),[checking,setChecking]=useState(false);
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
    await journal(key,{before,after});set(after);if(!after)denyExport(false);
  }
  async function save(l:GisLayer,a:Write,f:GisFeature){
    if(lock.current)throw Error('Đang đồng bộ.');
    await replace(batch,await append(batch,l,a,f));note('');
  }
  async function probe(b:Batch,signal:AbortSignal){
    if(await gis.deltaIdentity(signal)!==viewer)throw new GisError(403,'Tài khoản đã đổi.','IDENTITY_CHANGED');
    const now=await gis.resolveSource(scope,b.layer,signal);
    if(now.sourceId!==b.source||now.schemaRevision!==b.schema)
      throw new GisError(409,'Nguồn hoặc cấu trúc lớp đã đổi.','SOURCE_CHANGED');
    return now;
  }
  function hideUnavailable(b:Batch,error:unknown){
    if(error instanceof GisError&&([401,404].includes(error.status)||error.status===403&&
        error.code!=='WRITE_DENIED'||error.code==='SOURCE_CHANGED'))revoke(b.layer);
  }
  async function flush(){
    if(!batch||lock.current||!online||!connected||!layer?.readable)return;
    lock.current=true;toggle(true);
    let current=batch,verifiedSource=false;
    try{
      const signal=AbortSignal.timeout(30000);
      const now=await probe(batch,signal);
      verifiedSource=true;
      if(!now.canExport)denyExport(true);
      let revision:string|undefined;
      if(batch.sent){
        if(!await gis.deltaReceipt(now,batch.id,batch.base,batch.items,signal))throw Error('Chưa xác nhận được giao dịch. Không tự gửi lại.');
      }else{
        if(!same(batch,now))throw new GisError(409,'Xung đột phiên bản. Bản cục bộ vẫn được giữ.');
        if(!batch.items.every(item=>allowed(now,item)))throw new GisError(403,'Quyền chỉnh sửa đã thay đổi. Chưa gửi bản nháp.','WRITE_DENIED');
        current={...batch,hold:undefined,sent:true,stamp:crypto.randomUUID()};
        await replace(batch,current);
        revision=await gis.sendDelta(now,batch.id,batch.items,signal,lease(batch.items));
      }
      // Only a direct commit proves the displayed base advanced by exactly this batch.
      // Recovery receipts may describe an older revision. Re-read those from the server.
      const result=revision;
      const count=now.featureCount===null?null:now.featureCount+batch.items.reduce((n,i)=>n+(i.bits===7?1:i.bits===8?-1:0),0);
      await replace(current);note('');
      if(!result||!same(batch,layer)||rows.some(r=>r.meta.sourceId===batch.source&&
        (r.meta.id!==batch.layer||r.pending||batch.items.some(i=>i.bits===8&&i.feature.id===r.next)))){
        refresh();
        return;
      }
      reconcile(latest=>overlay(latest,batch).map(row=>same(batch,row.meta)
        ?{...row,meta:{...now,contentRevision:result,featureCount:count}}:row));
    }catch(error){
      // A failed receipt probe never makes a sent batch eligible to post again.
      // Missing history is not missing layer access. A receipt may become available later.
      if(!verifiedSource)hideUnavailable(batch,error);
      if(verifiedSource&&error instanceof GisError&&[401,403].includes(error.status)){
        try{
          const check=await probe(batch,AbortSignal.timeout(8000));
          if(!check.canExport)denyExport(true);
        }catch{revoke(batch.layer)}
      }
      if(!batch.sent&&error instanceof GisError&&[400,401,403,404,409,422].includes(error.status)){
        const hold=error.status===403&&current!==batch?'Máy chủ từ chối ghi. Kiểm tra lại quyền chỉnh sửa.':error.message;
        try{await replace(current,{...batch,hold,stamp:crypto.randomUUID()})}
        catch{note('Kiểm tra lại lô sau khi tải lại.');return}
        note('');return;
      }
      note(error instanceof Error?error.message:'Chưa đồng bộ được.');
    }finally{lock.current=false;toggle(false)}
  }
  const latest=useRef(flush);latest.current=flush;
  useEffect(()=>{
    if(!batch||batch.hold||batch.sent||active||message||!connected||!online||!layer)return;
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
  const canDownload=!exportRefused&&!!(batch&&layer?.readable&&layer.canExport&&layer.sourceId===batch.source&&layer.schemaRevision===batch.schema&&online&&connected&&!active);
  async function download(){
    if(!batch||!key||!canDownload||lock.current)return;
    lock.current=true;toggle(true);setChecking(true);
    try{
      const current=await probe(batch,AbortSignal.timeout(15000));
      if(!current.canExport){denyExport(true);throw Error('Không có quyền xuất bản nháp.')}
      if((await journal(key))?.stamp!==batch.stamp)throw Error('Lô đã thay đổi. Hãy tải lại.');
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob([JSON.stringify(batch)],{type:'application/json'}));
      a.download='delta-'+batch.id+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    }catch(error){
      hideUnavailable(batch,error);
      note(error instanceof Error?error.message:'Chưa xác minh được quyền xuất.');
    }finally{lock.current=false;toggle(false);setChecking(false)}
  }
  async function drop(){
    if(lock.current||!batch||!confirm('Bỏ bản cục bộ? Thao tác này không hoàn tác dữ liệu đã gửi.'))return;
    try{await replace(batch);note('');refresh()}catch{note('Hãy tải lại để kiểm tra lô.')}
  }
  return {batch,ready,active,save,flush,drop,download,canDownload,checking,online,message:message||batch?.hold||'',available:!!layer?.readable};
}
