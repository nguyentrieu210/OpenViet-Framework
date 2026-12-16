export type PendingFile = {
  file:File;
  operation:string;
  parent:string|null;
  resumeKey?:string;
  started?:boolean;
};
export type Progress = {name:string; stage:string; percent:number; paused:boolean};
export type DriveCall = (path:string,signal:AbortSignal,init?:RequestInit)=>Promise<Response>;
export class DriveError extends Error {
  constructor(message:string,readonly status:number){super(message);}
}

async function hash(bytes:ArrayBuffer){
  const value=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(value),n=>n.toString(16).padStart(2,'0')).join('');
}

export function clearResume(job:PendingFile){
  if(!job.resumeKey)return;
  try{localStorage.removeItem(job.resumeKey);}catch{/* storage disabled */}
}

function wait(ms:number,signal:AbortSignal){
  return new Promise<void>((resolve,reject)=>{
    signal.throwIfAborted();
    const stop=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},ms);
    signal.addEventListener('abort',stop,{once:true});
  });
}

type State={next:number;complete:boolean};
export async function transferParts(job:PendingFile,partBytes:number,scope:string,call:DriveCall,
  signal:AbortSignal,paused:{current:boolean},update:(p:Progress)=>void){
  const {file,parent}=job;
  const n=Math.ceil(file.size/partBytes);
  const chunk=(i:number)=>file.slice(i*partBytes,(i+1)*partBytes);
  const report=(stage:string,percent:number)=>update({name:file.name,stage,percent,paused:paused.current});
  async function checkpoint(stage:string,percent:number){
    signal.throwIfAborted();
    if(paused.current){
      report('Đã tạm dừng',percent);
      while(paused.current)await wait(180,signal);
    }
    report(stage,percent);
  }
  const hashes:string[]=[];
  for(let i=0;i<n;i++){
    await checkpoint('Kiểm tra tệp',Math.floor(i/n*100));
    hashes.push(await hash(await chunk(i).arrayBuffer()));
  }
  const body=JSON.stringify({name:file.name,size:file.size,content_type:file.type||'application/octet-stream',parent,hashes});
  // No file bytes, paths or access tokens are persisted. Reselecting the same
  // content in the same account and folder can resume even after a reload.
  job.resumeKey='ovf:upload:'+await hash(new TextEncoder().encode(scope+'\n'+body).buffer);
  try{
    const old=localStorage.getItem(job.resumeKey);
    if(old&&/^[a-f0-9-]{36}$/.test(old))job.operation=old;
    localStorage.setItem(job.resumeKey,job.operation);
  }catch{/* session-only recovery */}
  const base='/uploads/'+job.operation;
  let attempts=0,percent=0;
  for(;;){
    try{
      await checkpoint('Đang tải lên',percent);
      const state:State=await (await call(base,signal,{method:'POST',headers:{'Content-Type':'application/json'},body})).json();
      job.started=true;
      if(!Number.isInteger(state.next)||state.next<0||state.next>n)throw Error('Invalid upload position');
      if(!state.complete){
        for(let i=state.next;i<n;i++){
          percent=Math.floor(i*partBytes/file.size*100);
          await checkpoint('Đang tải lên',percent);
          const ack:State=await (await call(base+'/parts/'+i,signal,{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:chunk(i)})).json();
          if(!(ack.next>i&&ack.next<=n))throw Error('Invalid upload acknowledgement');
          attempts=0;
        }
        await checkpoint('Đang hoàn tất',100);
        await call(base+'/finish',signal,{method:'POST'});
      }
      clearResume(job);return;
    }catch(err){
      if(signal.aborted)throw err;
      if(err instanceof DriveError&&err.status<500&&![408,429].includes(err.status)){
        if(job.started&&[400,404,409].includes(err.status)){
          await call(base,signal,{method:'DELETE'}).catch(()=>{});
        }
        clearResume(job);throw err;
      }
      if(++attempts>3)throw err;
      report('Đang kết nối lại',percent);
      await wait(err instanceof DriveError&&err.status===429?22000:1000*2**(attempts-1),signal);
    }
  }
}

export function sizeLabel(bytes:number){
  if(bytes<1024)return bytes+' B';
  const exp=Math.min(3,Math.floor(Math.log2(bytes)/10));
  return Number((bytes/1024**exp).toFixed(2))+' '+['B','KiB','MiB','GiB'][exp];
}
