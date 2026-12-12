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
const formats={
  xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pptx:"application/vnd.openxmlformats-officedocument.presentationml.presentation",
  csv:"text/csv",pdf:"application/pdf",zip:"application/zip"
};
for (const [format,type] of Object.entries(formats)){
 const res=await post("artifacts",{...query,format,title:"Dữ liệu thử",column_label:"Mô tả"});
 if (!res.ok) console.log(format,res.status, (await res.text()).slice(0,150));
 assert.equal(res.status,200);
 assert.equal(res.headers.get("Content-Type").split(";")[0],type);
 assert.ok(res.headers.get("Content-Disposition").includes("openviet."+format));
 const data=Buffer.from(await res.arrayBuffer());
 if (format==="pdf")assert.ok(data.toString("ascii",0,5)==="%PDF-");
 else if(format==="csv") assert.ok(data.toString().includes("Mẫu thử"));
 else{
 const checked=spawnSync("python3",["-c",
 "import io,sys,zipfile,xml.etree.ElementTree as ET\nz=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))\nassert z.testzip() is None and len(z.namelist())>0\nfor name in z.namelist():\n if name.endswith(('.xml','.rels')):ET.fromstring(z.read(name))\n"],{input:data});
 assert.equal(checked.status,0,String(checked.stderr));
 }
 console.log("File response verified",format,data.length);
}
assert.equal((await post("artifacts",{...query,format:"pdf"},{})).status,401);
for(const extra of [{first_row:0},{column:"unknown"},{format:"exe"},{api_key:"fake"},{cells:Array(101).fill("a")}]){
 const res=await post("artifacts",{...query,format:"xlsx",...extra});
 assert.ok(res.status>=400&&res.status<500,"expected rejection "+res.status);
}
console.log("Artifact auth, type, bounds and column restrictions passed");
