import {expect,test} from "@playwright/test";
import {loginToWorkbench} from "./helpers.mjs";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {load,reconcile} from "../scripts/service-apps.mjs";

const root=process.env.OVF_SERVICE_APPS_DIR;
test("install ERP, GIS, CAD, 3D and GIS Server, isolate another organization and stop independently", async ({page,request})=>{
  test.setTimeout(180000);
  const entries=await load(root);
  const actions=[];
  const run=async(e,args)=>{actions.push([e.id,args[0]]);return args[0]==="ps" ? "container" : "";};
  async function state(entry,on,phase="ready"){
    const path=join(root,"desired",entry.key);
    await expect.poll(async()=>JSON.parse(await readFile(path,"utf8")).enabled,{timeout:13000}).toBe(on);
    await reconcile(entry,run,async()=>phase);
  }
  const [erp,gis,cad,viewer,server]=entries;
  expect(entries.map(e=>e.id)).toEqual(["openviet_erp","openviet_gis","openviet_cad","openviet_3d","openviet_gis_server"]);
  const auth=token=>({Authorization:"Bearer "+token});
  const admin=auth(process.env.OVF_E2E_TOKEN);
  const other=auth(process.env.OVF_E2E_GRID_TOKEN);
  const runtime="/api/marketplace/service-apps";
  const items=async headers=>(await request.get(runtime,{headers})).json();
  expect(await items(other)).toEqual([]);
  expect((await request.get(runtime)).status()).toBe(401);
  const catalog=await (await request.get("/api/marketplace/catalog")).json();
  for(const entry of entries){
    const pkg=catalog.find(p=>p.app_id===entry.id);
    const data={app_id:entry.id,version:pkg.version,digest:pkg.digest,accept_capabilities:["metadata"]};
    expect((await request.post("/api/marketplace/install",{headers:other,data})).status()).toBe(409);
    expect((await request.post("/api/marketplace/install",{headers:admin,data:{...data,digest:"0".repeat(64)}})).status()).toBe(409);
    if((await items(admin)).find(x=>x.app_id===entry.id)?.enabled)
      expect((await request.delete("/api/admin/apps/"+entry.id,{headers:admin})).ok()).toBeTruthy();
    await state(entry,false);
  }
  await loginToWorkbench(page,process.env.OVF_E2E_TOKEN);
  await page.goto("/admin");
  await page.locator("#workbench-nav").getByRole("button",{name:/Quản trị nền tảng/}).click({timeout:10000});
  await page.getByRole("tab",{name:/Ứng dụng & Nâng cấp/}).click({timeout:10000});
  const card=entry=>page.locator('[data-ovf-service="'+entry.id+'"]');
  for(const entry of entries){
    if(entry===gis) await page.goto("/marketplace");
    await card(entry).getByRole("button",{name:/Cài ứng dụng|Bật ứng dụng/}).click();
    await state(entry,true,entry===gis||entry===server?"setup":"ready");
    await page.getByRole("button",{name:"Kiểm tra dịch vụ"}).click();
    if(entry===gis||entry===server){
      await expect(card(entry).getByText("Khởi tạo GIS",{exact:true})).toBeVisible();
      const setup=runtime+"/gis-setup"+(entry===server?"?app="+entry.id:"");
      expect((await request.post(setup,{headers:other})).ok()).toBe(false);
      const grant=await (await request.post(setup,{headers:admin})).json();
      if(entry===server)expect(grant.url).toMatch(/^https:\/\/maps\.example\.test\/__ovf\/setup#[0-9a-f-]+$/);
      else expect(grant.url).toMatch(/^https:\/\/gis\.example\.test\/__ovf\/setup#[0-9a-f-]+$/);
      await state(entry,true);
      await page.getByRole("button",{name:"Kiểm tra dịch vụ"}).click();
    }
    const origin=entry===server?"https://maps.example.test":"https://"+entry.id.slice(9)+".example.test";
    expect((await items(admin)).find(x=>x.app_id===entry.id)).toMatchObject({status:"ready",origin});
    const href=[erp,gis,cad].includes(entry) ? "/app?app="+entry.id : origin;
    await expect(card(entry).getByRole("link")).toHaveAttribute("href",href);
    await state(entry,true);
    expect(actions.filter(([id,action])=>id===entry.id && action==="up")).toHaveLength(1);
  }
  await page.goto("/apps");
  await expect(card(gis).getByRole("link")).toBeVisible();
  for (const entry of [erp,cad,viewer,server]) await expect(card(entry).getByRole("link")).toBeVisible();
  await page.goto("/marketplace");
  page.once("dialog",d=>d.accept());
  await card(gis).getByRole("button",{name:"Tắt ứng dụng"}).click();
  await state(gis,false);
  await state(erp,true);
  const status=await items(admin);
  expect(status.find(x=>x.app_id===gis.id)).toMatchObject({enabled:false,origin:null});
  expect(status.find(x=>x.app_id===erp.id)).toMatchObject({enabled:true,status:"ready"});
  expect(await items(other)).toEqual([]);
  for (const entry of [server,cad,viewer,erp]) {
    await state(entry,true);
    expect((await items(admin)).find(x=>x.app_id===entry.id)).toMatchObject({enabled:true,status:"ready"});
    expect((await request.delete("/api/admin/apps/"+entry.id,{headers:admin})).ok()).toBeTruthy();
    await state(entry,false);
  }
});
