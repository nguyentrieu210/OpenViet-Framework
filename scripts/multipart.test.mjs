import {test} from "node:test";
import assert from "node:assert/strict";
import {planParts,partRequest,transfer,limit,partBytes} from "../deploy/service-apps/multipart.mjs";

const org="https://objects.example.test", root="/organizations/a/projects/b/cloud-uploads";
const file=new File([new Uint8Array(17*1024*1024)],"test.tif");
const session={id:"abc",revision:2,state:"uploading",filename:file.name,total_bytes:file.size,part_count:2};
const memory=()=>{
 const map=new Map();
 return {getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k),map};
};
const signed=p=>({method:"PUT",url:org+"/signed?sig=private",headers:{"content-length":String(p.size),
 "x-amz-checksum-sha256":p.checksum_sha256},expires_in_seconds:300});
test("part layout is safe above 4 GiB and stops at 64 GiB",()=>{
 assert.equal(planParts(limit).length,4096);
 assert.equal(planParts(32*1024**3+7).at(-1).size,7);
 assert.equal(planParts(limit).at(-1).offset,limit-partBytes);
 for(const n of [0,-1,limit+1,NaN,3.5])assert.throws(()=>planParts(n));
});
test("signed request must bind destination, size, method and checksum",()=>{
 const p={size:7,checksum_sha256:"valid"};
 for(const diff of [{method:"GET"},{headers:{}},{url:"https://untrusted.test/"},{expires_in_seconds:901},
  {headers:{...signed(p).headers,authorization:"bad"}},{headers:{...signed(p).headers,"content-length":"6"}}]){
   assert.throws(()=>partRequest({...signed(p),...diff},p,org));
 }
});
test("reselect, verify exact hashes, skip confirmed parts and commit only once",async()=>{
 const storage=memory(), put=[], calls=[];
 let plan,interrupted=true;
 const api=async(path,body)=>{
   calls.push(path);
   if(path===root){plan=body.parts;return session;}
   if(path.endsWith("/resume")){assert.deepEqual(body.parts,plan);return session;}
   if(path===root+"/abc")return session;
   if(path.endsWith("/complete")){assert.deepEqual(body,{revision:2});return {...session,state:"committed"};}
   return signed(plan[Number(path.split("/").at(-2))-1]);
 };
 const send=async(url,opts)=>{
   assert.equal(opts.credentials,"omit");assert.equal(opts.redirect,"error");assert.equal(opts.referrerPolicy,"no-referrer");
   put.push(opts.body.size);
   if(put.length===2 && interrupted)throw Error("offline");
   return new Response(null);
 };
 const options={api,send,file,root,actor:"alice",origin:org,storage,signal:new AbortController().signal};
 await assert.rejects(transfer(options));
 assert.ok(!JSON.stringify([...storage.map]).includes("private"));
 assert.ok(!calls.some(x=>x.endsWith("/complete")));
 interrupted=false;
 const result=await transfer({...options,resume:"abc"});
 assert.equal(result.state,"committed");
 assert.deepEqual(put,[partBytes,file.size-partBytes,file.size-partBytes]);
 assert.equal(calls.filter(x=>x===root).length,1);
 assert.ok(calls.includes(root+"/abc/resume"));
});
test("do not retry or abort a provider mutation whose outcome is unknown",async()=>{
 let attempts=0;
 const api=async()=>{attempts++;return {...session,provider_outcome_unknown:true};};
 await assert.rejects(transfer({api,file,root,actor:"a",origin:org,storage:memory(),signal:new AbortController().signal,resume:"abc"}));
 assert.equal(attempts,1);
});

test("pause during transfer keeps the first confirmed part and does not commit", async()=>{
 const controller=new AbortController(),storage=memory();
 let plan,sent=0;
 const api=async(path,body)=>{
   if(path===root){plan=body.parts;return session}
   assert.ok(path.endsWith("/presign"));
   return signed(plan[Number(path.split("/").at(-2))-1]);
 };
 const send=async()=>{sent++;return new Response(null)};
 await assert.rejects(transfer({file,api,send,storage,actor:"a",origin:org,root,signal:controller.signal,
   progress:(phase,n)=>{if(phase==="send"&&n===partBytes)controller.abort()}
 }),{name:"AbortError"});
 assert.equal(sent,1);
 assert.deepEqual([...storage.map.values()],["1"]);
});

test("lost response is read back without a second completion request",async()=>{
 let plan,attempts=0;
 const api=async(path,body)=>{
  if(path===root){plan=body.parts;return session}
  if(path.endsWith("/complete")){attempts++;throw Error("timeout")}
  if(path===root+"/abc")return {...session,state:"committed"};
  return signed(plan[Number(path.split("/").at(-2))-1]);
 };
 const result=await transfer({file,api,send:async()=>new Response(null),root,actor:"a",origin:org,
  storage:memory(),signal:new AbortController().signal});
 assert.equal(attempts,1);assert.equal(result.state,"committed");
});

test("expired sessions and mismatched plans never send parts",async()=>{
 let sends=0;
 const options={file,root,actor:"alice",origin:org,resume:session.id,storage:memory(),signal:new AbortController().signal,
  send:async()=>{sends++;return new Response(null)}};
 await assert.rejects(transfer({...options,api:async()=>({...session,expires_at:"2000-01-01T00:00:00Z"})}));
 await assert.rejects(transfer({...options,api:async path=>{
   if(path.endsWith("/resume"))throw Error("plan mismatch");
   return session;
 }}),/plan mismatch/);
 assert.equal(sends,0);
});
