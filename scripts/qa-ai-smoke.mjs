import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFile} from "node:fs/promises";

const base="http://127.0.0.1:8080/api/ai/";
const token=process.env.OVF_E2E_TOKEN;
const query={app:"demo",doctype:"ApprovalRequest",table:"items",column:"description",first_row:3,cells:["Mẫu thử","Ô thứ hai"]};
const headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
async function post(path,data,credentials=headers){
  return fetch(base+path,{method:"POST",headers:credentials,body:JSON.stringify(data)});
}
assert.equal((await fetch(base+"connection")).status,401);
const status=await fetch(base+"connection",{headers});
assert.equal(status.status,200);
const config=await status.json();
assert.equal(config.can_connect,true);
assert.equal(config.organization,false);
assert.equal(config.personal,false);
assert.equal(config.vision,true);
assert.equal((await post("check",{source:"personal"})).status,503);
assert.equal((await post("check",{source:"organization"})).status,503);
assert.equal((await post("table",{mode:"ask",source:"personal",prompt:"Đếm",...query})).status,503);
assert.equal((await post("table",{mode:"ask",prompt:"Đếm",...query})).status,400);
assert.equal((await fetch(base+"connection",{headers,method:"DELETE"})).status,200);
console.log("OpenViet AI account, authentication, explicit source and no-key behavior passed");

