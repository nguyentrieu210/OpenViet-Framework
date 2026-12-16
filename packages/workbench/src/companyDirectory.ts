import {useEffect,useState} from 'react';
import {erpFetch} from './api';
import type {PrincipalInfo} from './types';
import {principalHasRole} from './roles';

type Company={code:string;name:string;parent:string|null;version:number};
export function companyTree(rows:Company[]){
  const children=new Map<string|null,Company[]>();
  for(const row of rows){
    if(!children.has(row.parent))children.set(row.parent,[]);
    children.get(row.parent)!.push(row);
  }
  const result:Array<Company & {depth:number}>=[];
  const visit=(parent:string|null,depth:number)=>{
    for(const child of children.get(parent)??[]){
      result.push({...child,depth});
      visit(child.code,depth+1);
    }
  };
  visit(null,0);
  return result;
}

export function companySelectionKey(principal: PrincipalInfo|null|undefined) {
  return 'ovf:ledger:'+JSON.stringify([principal?.tenant_id,principal?.user_id]);
}
export function rememberedCompany(key:string){
  try{return sessionStorage.getItem(key)??''}catch{return ''}
}
export function selectedCompany<T extends Company>(rows:T[],code:string){
  return rows.find(c=>c.code===code)??rows.find(c=>c.code==='OVF-VN')??rows[0];
}

// Resolve the same company as the ERP boundary without mounting business workspaces.
type Catalog={key:string;company?:Company;installed:string[];admin:boolean;error?:string};
export function useStoreCompany(principal:PrincipalInfo|null,token:string,bound:string,active:boolean){
  const key=companySelectionKey(principal);
  const [state,set]=useState<Catalog>();
  const [revision,retry]=useState(0);
  useEffect(()=>{
    if(!active || !token || !principal)return;
    const controller=new AbortController();
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]);
    async function get(path:string){
      const result=await erpFetch('/api/'+path,{signal,cache:'no-store',headers:{Authorization:'Bearer '+token}});
      if(!result.ok)throw Error('ERP unavailable');
      return result.json();
    }
    void Promise.all([get('accounting/companies'),get('erp/apps'),get('auth/me')]).then(([rows,installed,me])=>{
      if(controller.signal.aborted)return;
      if(companySelectionKey(me)!==key || me.can_access_workbench===false || !Array.isArray(installed))throw Error();
      const company=selectedCompany(companyTree(rows),bound||rememberedCompany(key));
      set({key,company,installed,admin:principalHasRole(me,'admin'),
        error:company?undefined:'Bạn chưa được cấp quyền vào công ty nào.'});
    }).catch(()=>{
      if(!controller.signal.aborted)set({key,installed:[],admin:false,error:'Không tải được ứng dụng ERP của công ty.'});
    });
    return ()=>controller.abort();
  },[key,token,bound,active,revision,!!principal]);
  const catalog=state?.key===key && (!bound||state?.company?.code===bound||state?.error)?state:undefined;
  return {catalog,reload:()=>retry(i=>i+1)};
}
