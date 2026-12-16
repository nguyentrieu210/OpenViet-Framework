import { useCallback, useEffect, useMemo, useState, type ComponentType, type PropsWithChildren } from 'react';
import { erpFetch, hostedErp } from './api';
import { MetadataRegistry } from './registries';
import type { BusinessWorkspace } from './WorkspaceDock';
import type { AppManifest, DocTypePermissionRule, PrincipalInfo, RegisteredDocType } from './types';

export interface ErpModule {
  home: React.FunctionComponent;
  boundary: ComponentType<PropsWithChildren<{onScope:(company:string)=>void}>>;
  tools: React.FunctionComponent;
  workspaces: readonly BusinessWorkspace[];
}
export type LoadErp = (enabled:string[]) => Promise<ErpModule>;
type Ready = ErpModule & { principal:PrincipalInfo };
type Directory = {company:string; metadata:MetadataRegistry; permissions:DocTypePermissionRule[]};
const empty = new MetadataRegistry([],[]);

export function useHostedErp(loader:LoadErp|undefined, scope:string|undefined, token:string, principal:PrincipalInfo|null) {
  const available = hostedErp && !!loader && !!token && !!principal;
  const active = available && scope==='openviet_erp';
  const [opened,visit] = useState(false);
  const [product,setProduct] = useState<Ready>();
  const [company,onScope] = useState('');
  const [directory,setDirectory] = useState<Directory>();
  const [failure,fail] = useState(false);
  const [revision,bump] = useState(0);
  const retry = useCallback(()=>{fail(false);bump(n=>n+1)},[]);
  useEffect(()=>{if(active)visit(true)},[active]);
  const get = useCallback(async <T,>(path:string,signal:AbortSignal):Promise<T>=>{
    const res=await erpFetch(path,{signal,cache:'no-store',headers:{Authorization:'Bearer '+token}});
    if(!res.ok)throw Error('ERP '+res.status);
    return res.json();
  },[token]);
  const user=principal?.user_id,tenant=principal?.tenant_id;
  useEffect(()=>{
    if(!opened || !loader || !available)return;
    const controller=new AbortController();
    const signal=controller.signal;
    void Promise.all([get<PrincipalInfo>('/api/auth/me',signal),get<string[]>('/api/erp/apps',signal)])
      .then(async ([member,ids])=>{
        if(member.tenant_id!==tenant || member.user_id!==user || member.can_access_workbench===false || !Array.isArray(ids))throw Error();
        const bundle=await loader(ids);
        if(!bundle.workspaces.length)throw Error();
        if(!signal.aborted)setProduct({...bundle,principal:member});
      }).catch(()=>{if(!signal.aborted)fail(true)});
    return ()=>controller.abort();
  },[available,opened,user,tenant,loader,get,revision]);
  useEffect(()=>{
    if(!company || !product)return;
    const controller=new AbortController(),signal=controller.signal;
    setDirectory(undefined);
    async function optional<T>(path:string):Promise<T[]>{
      try{return await get<T[]>(path,signal)}catch{return []}
    }
    void Promise.all([get<AppManifest[]>('/api/apps',signal),optional<RegisteredDocType>('/api/custom-doctypes'),
      optional<DocTypePermissionRule>('/api/permissions')]).then(([apps,custom,permissions])=>{
        if(signal.aborted)return;
        const docs=apps.flatMap(app=>app.doctypes.map(doc=>({...doc,app:app.id})));
        if(custom.length)apps=[...apps,{id:'custom',label:'Tùy chỉnh',description:'',version:1,dependencies:[],doctypes:custom}];
        setDirectory({company,permissions,metadata:new MetadataRegistry(apps,[...docs,...custom])});
      }).catch(()=>{if(!signal.aborted)fail(true)});
    return ()=>controller.abort();
  },[company,product,get,revision]);
  const ready=!!company && directory?.company===company;
  const metadata=ready ? directory.metadata : empty;
  const docs=useMemo(()=>metadata.getDocTypes(),[metadata]);
  const apps=useMemo(()=>metadata.getApps(),[metadata]);
  return {available,active,opened,product,company,onScope,ready,metadata,docs,apps,
    permissions:ready ? directory.permissions : [],failure,retry};
}
