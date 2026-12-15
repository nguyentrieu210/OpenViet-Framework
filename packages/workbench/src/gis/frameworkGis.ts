import {GisClient, GisError} from './api';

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
  const client=new GisClient(async (path,init)=>{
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
