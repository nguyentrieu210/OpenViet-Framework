import "../../../packages/workbench/src/gis/online.css";
import React,{useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {GisClient} from '../../../packages/workbench/src/gis/api';
import {LocalProjectView} from '../../../packages/workbench/src/gis/LocalProjectView';
const url='/assets/store114v1.js';const mod=await import(/* @vite-ignore */ url);
const mockScope={organizationId:'10000000-0000-4000-8000-000000000001',projectId:'10000000-0000-4000-8000-000000000002'};
const mockOwner=JSON.stringify(['test-tenant','test-user']),pass='synthetic-114-only';
const layers=[{...mockScope,id:'A',name:'Test layer',readable:true,processable:true,canExport:true,sourceId:'A',contentRevision:'base',schemaRevision:'s1',canAttributes:true,canGeometry:true,nativeCrs:4326,geometryType:'Point',fields:[{id:'name'}],featureCount:1}];
const mockBase={...mockScope,id:'map',revision:1,config:{layers:[{layer_id:'A',visible:true}]}};
const feature={type:'Feature',id:'1',geometry:{type:'Point',coordinates:[106,11]},properties:{name:'original'}};
let writes=0,receipt='',failReply=false,denyAccess=false,sentName='';
const mockClient={
  deltaIdentity:async()=> 'test-tenant:test-user',
  readMap:async()=>{if(denyAccess)throw Error('Quyền đã đổi');return mockBase;},
  catalog:async()=>({layers}),
  features:async()=>({features:[feature],next:null}),
  deltaReceipt:async(_l,id)=>receipt===id,
  sendDelta:async(l,id,items)=>{if(items.length!==1)throw Error('unexpected items');writes++;sentName=items[0].feature.properties.name;receipt=id;l.contentRevision='updated';if(failReply)throw Error('Mất phản hồi sau ghi');},
};
const signal=new AbortController().signal;
const real=location.search==='?postgis=1';
const realClient=new GisClient();
const context=real?await fetch('/fixture-114/context').then(r=>{if(!r.ok)throw Error('Missing isolated fixture context');return r.json();}):null;
const scope=context?.scope??mockScope,owner=context?.owner??mockOwner;
const client=real?realClient:mockClient;
const viewer=real?await realClient.deltaIdentity(signal):'test-tenant:test-user';
const base=real?await realClient.readMap(scope,signal):mockBase;
const copy=await mod.download(client,scope,base,owner,'Fixture 114',pass,signal,()=>{});
function Harness(){
 const [online,connect]=useState(false);
 const [show,setShow]=useState(true);
 const [session,setSession]=useState(()=>({id:copy.id,pass,nonce:crypto.randomUUID(),owner,viewer}));
 useEffect(()=>{window.test={connect,writes:()=>writes,fail:v=>failReply=v,deny:v=>denyAccess=v,
  sentName:()=>sentName,
  reopen:()=>{setSession(s=>({...s,nonce:crypto.randomUUID()}));setShow(true);},
  lockSave:()=>new Promise(resolve=>{navigator.locks.request('ovg113:'+copy.id,()=>new Promise(release=>{window.test.releaseSave=release;resolve();}));}),
  saveWaiting:async()=>Boolean((await navigator.locks.query()).pending?.some(x=>x.name==='ovg113:'+copy.id)),
  stored:async()=>{const {store}=await mod.openCopy(copy.id,pass);return store.find(context?.layer??'A',context?.feature??'1').properties.name;}};},[]);
 return show?<LocalProjectView key={session.nonce} session={session} connected={online} scope={scope} gis={client} close={()=>setShow(false)}/>:<p>Đã về bản đồ dự án</p>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
