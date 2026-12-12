// Browser client for the OpenVietGIS SPEC 103 ledger. Only the GIS API may
// create, commit or release an upload. No signed URL is persisted.
export const partBytes=16*1024**2;
export const limit=64*1024**3;

export function planParts(size){
  if(!Number.isSafeInteger(size)||size<1||size>limit)throw Error("Ảnh phải lớn hơn 0 byte và không quá 64 GiB.");
  return Array.from({length:Math.ceil(size/partBytes)},(_,i)=>({
    number:i+1,offset:i*partBytes,size:Math.min(partBytes,size-i*partBytes)
  }));
}

export function partRequest(signed,part,origin){
  const invalid=()=>Error("Địa chỉ hoặc chữ ký phần tải lên không hợp lệ.");
  let url;
  try{url=new URL(signed.url)}catch{throw invalid()}
  if(signed.method!=="PUT"||url.protocol!=="https:"||url.origin!==origin||url.username||url.password||url.hash||
     !Number.isInteger(signed.expires_in_seconds)||signed.expires_in_seconds<1||signed.expires_in_seconds>900)
    throw invalid();
  const entries=Object.entries(signed.headers||{});
  const headers=Object.fromEntries(entries.map(([k,v])=>[k.toLowerCase(),v]));
  if(entries.length!==2||headers["content-length"]!==String(part.size)||
     headers["x-amz-checksum-sha256"]!==part.checksum_sha256)throw invalid();
  return {url:signed.url,headers:{"x-amz-checksum-sha256":part.checksum_sha256}};
}

async function checksum(data){
  const hash=await crypto.subtle.digest("SHA-256",data);
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}
function read(storage,k){try{return storage?.getItem(k)}catch{return null}}
function remember(storage,k,v){try{if(v===null)storage?.removeItem(k);else storage?.setItem(k,String(v))}catch{/* Resend all parts after a restart. */}}
function available(session){
  if(session.provider_outcome_unknown||session.state==="completing"||session.state==="pending")
    throw Error("Kho chưa xác nhận kết quả. Làm mới danh sách trước khi thao tác tiếp.");
  if(session.state!=="uploading"||Date.parse(session.expires_at)<=Date.now())
    throw Error("Phiên đã dừng hoặc hết hạn. Kiểm tra phiên và hủy để giải phóng dung lượng.");
}

export async function transfer({api,send=fetch,file,root,actor,origin,storage,signal,resume,progress=()=>{},onSession=()=>{}}){
  const layout=planParts(file.size);
  const path=id=>root+"/"+encodeURIComponent(id);
  signal.throwIfAborted();
  let session;
  if(resume){
    session=await api(path(resume));
    available(session);
    if(session.total_bytes!==file.size||session.part_count!==layout.length)
      throw Error("Kích thước ảnh hoặc số phần không khớp phiên đã chọn.");
  }
  const parts=[];
  for(const {number,offset,size} of layout){
    signal.throwIfAborted();
    const bytes=await file.slice(offset,offset+size).arrayBuffer();
    if(bytes.byteLength!==size)throw Error("Không đọc được đủ dữ liệu của ảnh.");
    parts.push({number,size,checksum_sha256:await checksum(bytes)});
    progress("hash",offset+size,file.size);
  }
  signal.throwIfAborted();
  const scope="ovf-multipart/v1/"+actor+root+"/";
  const identity=await checksum(new TextEncoder().encode(JSON.stringify([file.name,parts])));
  const pending=scope+"start/"+identity;
  if(session){
    session=await api(path(resume)+"/resume",{revision:session.revision,parts});
  }else{
    const key=read(storage,pending)||crypto.randomUUID();
    remember(storage,pending,key);
    session=await api(root,{idempotency_key:key,filename:file.name,parts,ttl_seconds:86400});
    remember(storage,pending,null);
  }
  if(!session.id||(resume&&session.id!==resume)||session.total_bytes!==file.size||session.part_count!==parts.length)
    throw Error("Phản hồi phiên tải lên không khớp ảnh.");
  onSession(session);
  available(session);
  const url=path(session.id);
  // A checkpoint is only a hint. /resume verifies the complete plan, and
  // /complete verifies the provider's parts before committing quota.
  const marker=scope+session.id;
  const index=Number(read(storage,marker));
  const confirmed=resume&&Number.isInteger(index)&&index>=0&&index<=parts.length?index:0;
  progress("send",Math.min(file.size,confirmed*partBytes),file.size);
  for(const part of parts.slice(confirmed)){
    signal.throwIfAborted();
    const signature=await api(url+"/parts/"+part.number+"/presign",{});
    signal.throwIfAborted();
    const signed=partRequest(signature,part,origin);
    const offset=(part.number-1)*partBytes;
    const body=file.slice(offset,offset+part.size);
    if(body.size!==part.size)throw Error("Tệp đã thay đổi trong khi tải.");
    let response;
    try{
      response=await send(signed.url,{method:"PUT",body,headers:signed.headers,credentials:"omit",
        cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",signal});
    }catch{
      signal.throwIfAborted();
      throw Error("Mất kết nối ở phần "+part.number+". Chọn tiếp tục để gửi lại phần này.");
    }
    await response.body?.cancel().catch(()=>{});
    if(!response.ok)throw Error("Kho từ chối phần "+part.number+" (HTTP "+response.status+").");
    remember(storage,marker,part.number);
    progress("send",offset+part.size,file.size);
  }
  signal.throwIfAborted();
  progress("commit",file.size,file.size);
  // Never blindly repeat a completion after a lost acknowledgement.
  let result;
  try{result=await api(url+"/complete",{revision:session.revision})}
  catch(error){
    const current=await api(url);
    if(current.state==="uploading")remember(storage,marker,null);
    if(current.state!=="committed")throw error;
    result=current;
  }
  if(result.id!==session.id||result.state!=="committed"||result.total_bytes!==file.size)
    throw Error("Chưa xác nhận đủ dữ liệu. Kiểm tra lại phiên trước khi xuất bản.");
  remember(storage,marker,null);
  return result;
}
