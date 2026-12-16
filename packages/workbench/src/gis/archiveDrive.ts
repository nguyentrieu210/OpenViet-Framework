import {DriveError,transferParts,type DriveCall} from '../components/driveTransfer';
import {maxArchive} from './archive';
export type Copy={name:string;id:string;size:number;revision:number;modified:string;owned:boolean;readers:string[];organization:boolean;folder:boolean;trashed:boolean};
type Library={items:Copy[];part_bytes?:number;max_bytes:number};
const base='/api/cloud/drive';
export function archiveDrive(token:string,user:string){
  const call:DriveCall=async(path,signal,init={})=>{
    if(!token)throw Error('Phiên Cloud đã hết hạn.');
    const res=await fetch(base+path,{...init,signal,redirect:'error',mode:'same-origin',cache:'no-store',
      headers:{...init.headers,Authorization:'Bearer '+token}});
    if(!res.ok)throw new DriveError(res.status===403?'Không còn quyền truy cập.':res.status===409?
      'Tệp đã thay đổi, hãy làm mới danh sách.':'Không thực hiện được thao tác trên Cloud. Hãy kiểm tra quyền và dung lượng.',res.status);
    return res;
  };
  async function list(signal:AbortSignal){
    const l:Library=await (await call('',signal)).json();
    if(!Array.isArray(l.items))throw Error('Kho Cloud chưa sẵn sàng.');
    return {...l,items:l.items.filter(i=>!i.folder&&!i.trashed&&/\.ovpg$/i.test(i.name)&&
      /^[a-zA-Z0-9_-]{1,128}$/.test(i.id)&&Number.isSafeInteger(i.revision)&&i.size>0&&i.size<=maxArchive)};
  }
  async function fresh(row:Copy,signal:AbortSignal){
    const f=(await list(signal)).items.find(i=>i.id===row.id);
    if(!f||f.revision!==row.revision||f.size!==row.size)throw Error('Bản sao đã thay đổi hoặc bị thu hồi.');
    return f;
  }
  async function read(row:Copy,signal:AbortSignal){
    await fresh(row,signal);
    const response=await call('/'+encodeURIComponent(row.id)+'/download',signal);
    const reader=response.body?.getReader();
    if(!reader)throw Error('Không có nội dung.');
    const parts:BlobPart[]=[];
    let total=0;
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.byteLength;
      if(total>row.size){await reader.cancel();throw Error('Vượt dung lượng khai báo.')}
      parts.push(value.slice());
    }
    if(total!==row.size)throw Error('Chưa nhận đủ nội dung.');
    await fresh(row,signal);
    return new Blob(parts);
  }
  async function save(blob:Blob,revision:number,signal:AbortSignal,progress:(s:string)=>void){
    const l=await list(signal);
    if(blob.size>l.max_bytes)throw Error('Vượt giới hạn tệp của tổ chức.');
    const operation=crypto.randomUUID();
    const name='GIS-'+new Date().toISOString().slice(0,19).replace(/[T:]/g,'-')+'-v'+revision+'-'+operation.slice(0,6)+'.ovpg';
    const file=new File([blob],name,{type:'application/json'});
    if(l.part_bytes&&Number.isSafeInteger(l.part_bytes)&&l.part_bytes>0){
      await transferParts({file,parent:null,operation},l.part_bytes,user,call,signal,{current:false},p=>progress(p.stage+' · '+p.percent+'%'));
    }else await call('?operation='+operation,signal,{method:'POST',headers:{'Content-Type':file.type,'x-filename-utf8':encodeURIComponent(name)},body:file});
    const saved=(await list(signal)).items.find(i=>i.name===name&&i.owned&&i.size===file.size&&!i.organization&&!i.readers?.length);
    if(!saved)throw Error('Chưa xác minh được bản sao riêng tư. Kiểm tra Cloud trước khi lưu lại.');
    return saved;
  }
  async function share(row:Copy,readers:string[],signal:AbortSignal){
    const file=await fresh(row,signal);
    if(!file.owned||file.organization)throw Error('Dùng Cloud để quản lý tệp dùng chung của cả tổ chức.');
    const change={action:'share',readers,organization:false};
    await call('/actions',signal,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({id:file.id,revision:file.revision,operation:crypto.randomUUID(),change})});
    const next=(await list(signal)).items.find(i=>i.id===file.id);
    if(!next?.owned||next.organization||JSON.stringify([...(next.readers??[])].sort())!==JSON.stringify([...readers].sort()))
      throw Error('Chưa xác nhận được danh sách người nhận. Hãy làm mới.');
  }
  return {list,read,save,share};
}
