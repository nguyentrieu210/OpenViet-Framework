// Explicit local capacity exercise. Streams generated data into a loopback
// checksum sink, never out to a bucket. No multi-GiB allocation or disk output.
import {transfer,partBytes,limit} from "../deploy/service-apps/multipart.mjs";
import {createServer} from "node:http";
import {createHash} from "node:crypto";
import {once} from "node:events";
import assert from "node:assert/strict";

const size=Number(process.argv[2]||32)*1024**3;
assert.ok(Number.isSafeInteger(size)&&size>0&&size<=limit);
const block=new Blob([new Uint8Array(partBytes)]);
const file={name:"capacity.tif",size,slice(start,end){
  assert.ok(start>=0&&end<=size&&end-start<=partBytes);
  return new Blob([new Uint32Array([start/partBytes]),block]).slice(0,end-start);
}};
const sink=createServer(async(req,res)=>{
  const hash=createHash("sha256");
  let length=0;
  for await(const bytes of req){hash.update(bytes);length+=bytes.length;}
  if(length!==Number(req.headers["content-length"])||hash.digest("base64")!==req.headers["x-amz-checksum-sha256"])
    return res.writeHead(400).end();
  count++;sent+=length;peak=Math.max(peak,process.memoryUsage().rss);
  res.writeHead(204).end();
});
let count=0,sent=0,peak=0,parts,interrupted=false;
const started=Date.now(),origin="https://sink.example.invalid",root="/cloud-uploads";
const record={id:"qa",total_bytes:size,state:"uploading",revision:2};
const api=async(path,input)=>{
  if(path===root){parts=input.parts;record.part_count=parts.length;return record;}
  if(path===root+"/qa")return record;
  if(path.endsWith("/resume")){assert.deepEqual(input.parts,parts);return record;}
  if(path.endsWith("/complete")){assert.equal(count,parts.length);assert.equal(sent,size);return {...record,state:"committed"};}
  const p=parts[Number(path.split("/").at(-2))-1];
  return {method:"PUT",url:origin+"/part",expires_in_seconds:120,headers:{"content-length":String(p.size),"x-amz-checksum-sha256":p.checksum_sha256}};
};
const data=new Map(),storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
sink.listen(0,"127.0.0.1");
await once(sink,"listening");
try{
  const send=async(_,opts)=>{
    if(count===Math.floor(parts.length/2)&&!interrupted){interrupted=true;throw Error("disconnect");}
    return fetch("http://127.0.0.1:"+sink.address().port,opts);
  };
  const ctx={api,send,file,root,actor:"qa",origin,storage,signal:new AbortController().signal};
  await assert.rejects(transfer(ctx),/Mất kết nối/);
  const resumedAt=count;
  await transfer({...ctx,resume:"qa"});
  console.log(JSON.stringify({count,sent,resumedAt,peakRssMiB:Math.ceil(peak/1024**2),seconds:(Date.now()-started)/1000}));
}finally{sink.close()}
