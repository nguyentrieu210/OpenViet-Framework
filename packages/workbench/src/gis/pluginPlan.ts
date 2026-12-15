import type {GisClient} from './api';
export type PluginAction={kind:'register';key:string}|{kind:'activate';target:string}
  |{kind:'deactivate';id:string}|{kind:'transition';id:string;before:string;target:string};
export type Registry=Awaited<ReturnType<GisClient['plugins']>>;
export function pluginPlan(r:Registry){
  return r.official.map(o=>{
    const manifest=r.manifests.find(m=>m.key===o.key&&m.version===o.version);
    const active=r.active.find(a=>a.key===o.key);
    const current=r.manifests.find(m=>m.key===o.key&&m.id===active?.manifest);
    const actions:{label:string;action:PluginAction}[]=[];
    if(!manifest)actions.push({label:'Đăng ký cho tổ chức',action:{kind:'register',key:o.key}});
    if(active?.status==='active')
      actions.push({label:'Tắt trong dự án',action:{kind:'deactivate',id:active.id}});
    if(manifest?.enabled){
      if(active&&active.manifest!==manifest.id&&current)
        actions.push({label:'Chuyển phiên bản',action:{kind:'transition',id:active.id,before:active.manifest,target:manifest.id}});
      else if(!active||active.status==='disabled')
        actions.push({label:'Bật trong dự án',action:{kind:'activate',target:manifest.id}});
    }
    return {o,manifest,active,current,actions};
  });
}
