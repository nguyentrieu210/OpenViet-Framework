import {GisClient, GisError,type GisScope} from './api';

type Session = {setup:boolean; organization_id:string|null; user_id:string; tenant_id:string};
export function frameworkGis(token:()=>string, tenant:string, user:string) {
  const request=(path:string,init:RequestInit={})=>{
    if(!path.startsWith('/api/v1/') || path.includes('..')) throw Error('Invalid GIS path');
    const headers=new Headers(init.headers);
    headers.set('Authorization','Bearer '+token());
    return fetch('/gis'+path,{...init,headers,credentials:'omit',mode:'same-origin',cache:'no-store',redirect:'error'});
  };
  async function session(signal:AbortSignal, initialize=false):Promise<Session> {
    const res=await request('/api/v1/session/'+(initialize?'initialize':'start'),{
      method:'POST',signal,headers:{'Content-Type':'application/json'},
      body:JSON.stringify(initialize?{tenant_id:tenant,confirm:true}:{})
    });
    if(!res.ok)throw new GisError(res.status,res.status===403?'Bạn chưa được cấp quyền GIS trong tổ chức này.':
        res.status===401?'Phiên làm việc đã hết hạn.':'Chưa kết nối được máy chủ GIS.');
    if(initialize)return session(signal);
    const data:Session=await res.json();
    if(data.user_id!==user||data.tenant_id!==tenant||(!data.setup&&!data.organization_id))
      throw new GisError(403,'Phiên GIS không thuộc tài khoản hoặc tổ chức đang chọn.');
    return data;
  }
  type Catalog=Awaited<ReturnType<GisClient['catalog']>>;
  let last:{key:string;catalog:Catalog}|undefined;
  const key=(scope:GisScope)=>JSON.stringify([scope.organizationId,scope.projectId]);
  class SessionClient extends GisClient {
    override async deltaIdentity(signal:AbortSignal){const s=await session(signal);return s.tenant_id+":"+s.user_id}
    override async catalog(scope:GisScope,signal?:AbortSignal){
      const catalog=await super.catalog(scope,signal);
      if(!signal?.aborted)last={key:key(scope),catalog};
      return catalog;
    }
    async checkAccess(scope:GisScope,signal:AbortSignal){
      const before=last;
      if(!before||before.key!==key(scope))return;
      const fresh=await super.catalog(scope,signal);
      if(signal.aborted||before!==last)return;
      const byId=new Map(fresh.layers.map(row=>[row.id,row]));
      const reduced=before.catalog.layers.some(row=>{
        if(!row.readable)return false;
        const now=byId.get(row.id);
        return !now?.readable||row.canCreate&&!now.canCreate||row.canDelete&&!now.canDelete||
          row.canAttributes&&!now.canAttributes||row.canGeometry&&!now.canGeometry;
      });
      if(reduced||before.catalog.edit&&!fresh.edit)
        throw new GisError(403,'Quyền dự án đã thay đổi. Mở lại để cập nhật quyền.');
    }
  }
  const client=new SessionClient(async (path,init)=>{
    let res=await request(String(path),init);
    // Only replay reads. An interrupted write must be reconciled by its operation ID.
    if(res.status===401 && init?.method==='GET'){
      try{await session(init.signal??new AbortController().signal);}
      catch{return res;}
      res=await request(String(path),init);
    }
    return res;
  });
  return {session,client};
}
