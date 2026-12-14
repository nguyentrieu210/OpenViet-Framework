import {expect,test} from "@playwright/test";
import {loginToWorkbench} from "./helpers.mjs";
import {readFile} from "node:fs/promises";

test('Direct Cloud API isolates files without document permissions and denies stale updates',async({request})=>{
  const auth=token=>({Authorization:'Bearer '+token});
  const headers=auth(process.env.OVF_E2E_TOKEN);
  const other=auth(process.env.OVF_E2E_GRID_TOKEN);
  const root='/api/cloud/drive';
  const id=crypto.randomUUID();
  const raw=Buffer.from('Cloud fixture');
  const upload=()=>request.post(root+'?operation='+id,{headers:{...headers,'x-filename-utf8':encodeURIComponent('Tệp kiểm thử.txt'),'content-type':'text/plain'},data:raw});
  expect((await request.get(root)).status()).toBe(401);
  expect((await upload()).status()).toBe(201);
  expect((await upload()).status()).toBe(201);
  const list=await (await request.get(root,{headers})).json();
  const files=list.items.filter(item=>item.id===id);
  expect(files).toHaveLength(1);
  expect(files[0]).toMatchObject({name:'Tệp kiểm thử.txt',owned:true,organization:false,revision:1});
  const download=root+'/'+id+'/download';
  const file=await request.get(download,{headers});
  expect(file.headers()['x-content-type-options']).toBe('nosniff');
  expect(await file.body()).toEqual(raw);
  expect((await request.get(download,{headers:other})).ok()).toBeFalsy();
  const apply=(revision,action)=>request.post(root+'/actions',{headers,data:{revision,id,operation:crypto.randomUUID(),change:{action}}});
  expect((await apply(1,'trash')).status()).toBe(204);
  expect((await apply(1,'restore')).status()).toBe(409);
  expect((await request.get(download,{headers})).ok()).toBeFalsy();
  expect((await apply(2,'purge')).status()).toBe(204);
});

test("Cloud routes attachments and hands a copy to a ready GIS Server",async({page,request,context,baseURL})=>{
  const auth=token=>({Authorization:"Bearer "+token});
  const headers=auth(process.env.OVF_E2E_TOKEN);
  const other=auth(process.env.OVF_E2E_GRID_TOKEN);
  const stores=await (await request.get("/api/cloud/providers",{headers})).json();
  expect(stores.some(p=>p.id==="primary")).toBeTruthy();
  expect((await request.get("/api/cloud/providers")).status()).toBe(401);
  expect(stores.some(p=>p.id==="nas")).toBeTruthy();
  expect((await (await request.get("/api/cloud/providers",{headers:other})).json()).some(p=>p.id==="nas")).toBeFalsy();
  const name="Ortho-"+Date.now();
  const note=await request.post("/api/docs/demo/Note",{headers,data:{data:{title:name,content:"QA"}}});
  expect(note.ok(),await note.text()).toBeTruthy();
  const doc=await note.json();
  const url="/api/docs/demo/Note/"+doc.id+"/attachments";
  const rejected=await request.post(url,{headers:{...headers,"x-filename":"bad.tif","x-cloud-provider":"missing"},data:Buffer.from("bad")});
  expect(rejected.status()).toBe(400);
  await loginToWorkbench(page,process.env.OVF_E2E_TOKEN);
  await page.getByRole("button",{name:"OpenVietCloud",exact:true}).click();
  await page.getByRole("button",{name:"Tệp ứng dụng",exact:true}).click();
  await page.getByRole("button",{name:"Tải lên",exact:true}).click();
  await page.getByPlaceholder(/Tìm tên hoặc mã phiếu/).fill(name);
  await page.locator(".ovf-upload").getByRole("button",{name:new RegExp(name)}).click();
  await page.locator(".ovf-provider select").selectOption("nas");
  const body=Buffer.from("II*\0synthetic");
  await page.getByLabel("Chọn tệp tải lên").setInputFiles({name:name+".tif",mimeType:"image/tiff",buffer:body});
  await expect(page.locator(".ovf-cloud-row").filter({hasText:name})).toContainText("NAS test");
  const {items}=await (await request.get("/api/cloud/files?q="+name,{headers})).json();
  expect(items[0].provider).toBe("nas");
  expect(items[0]).not.toHaveProperty("storage_key");
  const download="/api/attachments/"+items[0].id+"/download";
  expect(await (await request.get(download,{headers})).body()).toEqual(body);
  expect((await request.get(download,{headers:other})).ok()).toBeFalsy();
  await expect(page.getByText("Xuất bản bản đồ",{exact:true})).toHaveCount(0);
  const origin="https://maps.example.test";
  // The integration test below uses GIS fixtures. The installer has its own live Framework test.
  await page.route("**/api/marketplace/service-apps",route=>route.fulfill({json:[{
    app_id:"openviet_gis_server",status:"ready",enabled:true,digest:"release",origin
  }]}));
  const html=(await readFile(new URL("../deploy/service-apps/gis-server.html",import.meta.url),"utf8"))
    .replace("__FRAMEWORK__",new URL(baseURL).origin).replace("__TENANT__","qa");
  let published=false;
  await context.route(origin+"/**",async route=>{
    const r=route.request(), path=new URL(r.url()).pathname;
    expect(r.headers().authorization).toBeUndefined();
    if(path==="/__ovf/publish")return route.fulfill({contentType:"text/html",body:html});
    if(path.endsWith("/me"))return route.fulfill({json:{display_name:"QA"}});
    if(path.endsWith("/me/organizations"))return route.fulfill({json:[{id:"org",slug:"ovf-qa",name:"Fixture"}]});
    if(path.endsWith("/projects"))return route.fulfill({json:[{id:"project",name:"Map"}]});
    if(path.endsWith("/auth/csrf"))return route.fulfill({json:{token:"fixture-csrf"}});
    if(path.endsWith("/raster/layers")){
      if(r.method()==="POST"){
        expect(r.headers()["x-openvietgis-csrf"]).toBe("fixture-csrf");
        expect(r.postDataBuffer().includes(body)).toBeTruthy();
        published=true;
        return route.fulfill({status:201,json:{id:"abc"}});
      }
      return route.fulfill({json:{items:published?[{id:"abc",name}]:[]}});
    }
    return route.abort();
  });
  await page.reload();
  await page.getByRole("button",{name:"OpenVietCloud",exact:true}).click();
  await page.getByRole("button",{name:"Tệp ứng dụng",exact:true}).click();
  page.once("dialog",dialog=>dialog.accept());
  const popup=page.waitForEvent("popup");
  await page.locator(".ovf-cloud-row").filter({hasText:name}).getByText("Xuất bản bản đồ").click();
  const receiver=await popup;
  await expect(receiver.locator("#layer")).toHaveValue(name);
  await receiver.locator("#submit").click();
  await expect(receiver.getByLabel("XYZ "+name)).toHaveValue(/abc\/tiles\/\{z\}\/\{x\}\/\{y\}.png/);
});
