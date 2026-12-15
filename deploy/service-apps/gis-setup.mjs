// Run as a dedicated unprivileged user, never with Docker access.
// The GIS TLS ingress proxies exactly /__ovf/setup to this loopback listener.
import { createHash } from 'node:crypto';
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const json = async path => JSON.parse(await readFile(path,"utf8"));
const page = `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Khởi tạo OpenViet GIS</title>
<style>body{font:16px/1.55 system-ui;max-width:36rem;margin:10vh auto;padding:2rem;color:#162f37}
button{background:#075f54;color:white;border:0;padding:.8rem 1.1rem;border-radius:.4rem;font:inherit;cursor:pointer}</style>
<h1>Khởi tạo OpenViet GIS</h1><p id="message" role="status">Đang kiểm tra tài khoản…</p>
<button hidden id="confirm">Xác nhận chủ sở hữu</button>
<script>
(async()=>{
const note=document.getElementById("message"),btn=document.getElementById("confirm");
try {
  const key="ovf-setup",hash=location.hash.slice(1);
  if(hash){history.replaceState(null,"",location.pathname);sessionStorage.setItem(key,hash)}
  const ticket=sessionStorage.getItem(key);
  if(!ticket)throw Error();
  const r=await fetch("/api/v1/me",{cache:"no-store"});
  if(r.status===401&&hash){location.replace("/api/v1/auth/login/rauthy?return_to=%2F__ovf%2Fsetup");return}
  if(!r.ok)throw Error();
  const me=await r.json();
  note.textContent="Xác nhận tài khoản "+me.display_name+" ("+(me.email_snapshot||me.id)+") sẽ sở hữu tổ chức GIS tại "+location.host+". Nếu sai tài khoản, hãy quay về App Manager.";
  btn.hidden=false;
  btn.onclick=async()=>{
    btn.disabled=true;
    try {
      const res=await fetch(location.pathname,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({ticket,user:me.id})});
      if(!res.ok)throw Error();
      sessionStorage.removeItem(key);location.replace("/app");
    } catch {note.textContent="Chưa khởi tạo được. Quay lại App Manager để kiểm tra và cấp lại yêu cầu."}
  };
} catch { note.textContent="Cần đăng nhập OpenViet ID rồi mở lại từ App Manager." }
})();
</script></html>`;
export function server(cfg) {
  let last;
  return createServer(async (req,res) => {
    const send=(code,body="",mime="text/html; charset=utf-8")=>{
      const storage=cfg.storageOrigin && new URL(cfg.storageOrigin).protocol==="https:" ?
        " "+new URL(cfg.storageOrigin).origin : "";
      res.writeHead(code,{"Cache-Control":"no-store","Content-Type":mime,"X-Content-Type-Options":"nosniff",
        "Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'none'; connect-src 'self'"+storage+"; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"});
      res.end(body);
    };
    if(cfg.app==="openviet_gis_server" && (req.url==="/" || req.url==="/__ovf/publish" || req.url==="/__ovf/multipart.mjs")){
      if(req.method!=="GET")return send(405);
      try {
        const lease=await json(cfg.prefix);
        const age=Date.now()/1000-lease.issued_at;
        if(lease.enabled!==true || lease.digest!==cfg.digest || !Number.isSafeInteger(lease.revision) ||
          !Number.isSafeInteger(lease.issued_at) || age < -5 || age > 40)return send(403);
        if(req.url==="/__ovf/multipart.mjs"){
          if(!cfg.storageOrigin)return send(404);
          return send(200,await readFile(new URL("./multipart.mjs",import.meta.url),"utf8"),"text/javascript; charset=utf-8");
        }
        const html=await readFile(new URL("./gis-server.html",import.meta.url),"utf8");
        return send(200,html.replace("__TENANT__",cfg.tenant).replace("__FRAMEWORK__",cfg.frameworkOrigin)
          .replace("__STORAGE__",cfg.storageOrigin ? new URL(cfg.storageOrigin).origin : ""));
      } catch {return send(503)}
    }
    if(req.url!=="/__ovf/setup") return send(404);
    if(req.method==="GET")return send(200,cfg.app==="openviet_gis_server"?page.replace('location.replace("/app")','location.replace("/")'):page);
    if(req.method!=="POST" || req.headers.origin!==cfg.origin || req.headers["content-type"]!=="application/json") return send(403);
    const cookie=req.headers.cookie?.split(";").map(s=>s.trim()).find(s=>s.startsWith("ovg_session="));
    if(!cookie)return send(401);
    try {
      let body="";
      for await(const chunk of req){body+=chunk;if(body.length>512)return send(413)}
      const {ticket,user}=JSON.parse(body);
      const grantPath=cfg.prefix+".setup", grant=await json(grantPath);
      const valid=record=>record.digest===cfg.digest && Number.isSafeInteger(record.issued_at)
        && record.issued_at<=Date.now()/1000+5;
      if(!valid(grant)||Date.now()/1000-grant.issued_at>180||typeof ticket!=="string"||ticket!==grant.ticket)return send(403);
      const call=async (path,options={})=>{
        const r=await fetch("http://127.0.0.1:"+cfg.port+"/api/v1/"+path,
          {...options,headers:{Cookie:cookie,...options.headers},redirect:"error",signal:AbortSignal.timeout(5000)});
        if(!r.ok) throw Error("GIS rejected initialization");
        return r.json();
      };
      const me=await call("me");
      if(!user||me.id!==user||me.identity_provider!=="rauthy")return send(403);
      // Optional installation pin for a pre-verified owner. Match the exact Rauthy
      // issuer/subject tuple from the authenticated server, never a name or typed email.
      if(cfg.ownerIdentityKey!==undefined){
        if(typeof cfg.issuer!=='string'||!cfg.issuer||typeof cfg.ownerIdentityKey!=='string'||
          !/^[a-f0-9]{64}$/.test(cfg.ownerIdentityKey)||me.status!=='active')return send(403);
        const links=await call("me/identity-links");
        if(!Array.isArray(links))return send(403);
        const matching=links.filter(link=>link.issuer===cfg.issuer);
        if(matching.length!==1||matching[0].email_verified!==true||
          typeof matching[0].subject!=='string'||!matching[0].subject)return send(403);
        const identity=createHash('sha256').update(JSON.stringify([cfg.issuer,matching[0].subject])).digest('hex');
        if(identity!==cfg.ownerIdentityKey)return send(403);
      }
      const csrf=await call("auth/csrf");
      const lease=await json(cfg.prefix);
      if(!valid(lease)||Date.now()/1000-lease.issued_at>15||lease.enabled!==true||
        !Number.isSafeInteger(lease.revision)||lease.revision!==grant.revision)return send(403);
      // One listener per origin. GIS also serializes initialization in its database.
      const claimed=await json(grantPath);
      if(claimed.ticket!==ticket||!valid(claimed)||last===ticket)return send(403);
      last=ticket;
      await call("bootstrap/initialize",{method:"POST",
        headers:{"x-openvietgis-csrf":csrf.token,"Authorization":"Bearer "+cfg.bootstrap,"Content-Type":"application/json"},
        body:JSON.stringify({organization_name:cfg.name,organization_slug:"ovf-"+cfg.tenant})});
      send(201);
    } catch {send(409)}
  });
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const root=process.argv[2];
  for(const item of await json(join(root,"setup","sites.json"))){
    server({...item,prefix:join(root,"desired",item.tenant+"-"+(item.app || "openviet_gis"))}).listen(item.setupPort,"127.0.0.1");
  }
}
