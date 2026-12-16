import "../../../packages/workbench/src/gis/online.css";
import React,{useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {LocalProjectView} from '../../../packages/workbench/src/gis/LocalProjectView';
const url='/assets/store114v1.js';const mod=await import(/* @vite-ignore */ url);
const scope={organizationId:'test-org',projectId:'test-project'};
const owner=JSON.stringify(['test-tenant','test-user']),pass='synthetic-114-only';
const layers=[{...scope,id:'A',name:'Test layer',readable:true,processable:true,canExport:true,sourceId:'A',contentRevision:'base',schemaRevision:'s1',canAttributes:true,canGeometry:true,nativeCrs:4326,geometryType:'Point',fields:[{id:'name'}],featureCount:1}];
const base={...scope,id:'map',revision:1,config:{layers:[{layer_id:'A',visible:true}]}};
const feature={type:'Feature',id:'1',geometry:{type:'Point',coordinates:[106,11]},properties:{name:'original'}};
let writes=0,receipt='',failReply=false,denyAccess=false;
const client={
  deltaIdentity:async()=> 'test-tenant:test-user',
  readMap:async()=>{if(denyAccess)throw Error('Quyền đã đổi');return base;},
  catalog:async()=>({layers}),
  features:async()=>({features:[feature],next:null}),
  deltaReceipt:async(_l,id)=>receipt===id,
  sendDelta:async(l,id,items)=>{if(items.length!==1)throw Error('unexpected items');writes++;receipt=id;l.contentRevision='updated';if(failReply)throw Error('Mất phản hồi sau ghi');},
};
const signal=new AbortController().signal;
const copy=await mod.download(client,scope,base,owner,'Fixture 114',pass,signal,()=>{});
function Harness(){
 const [online,connect]=useState(false);
 const [show,setShow]=useState(true);
 const [session]=useState(()=>({id:copy.id,pass,nonce:crypto.randomUUID(),owner,viewer:'test-tenant:test-user'}));
 useEffect(()=>{window.test={connect,writes:()=>writes,fail:v=>failReply=v,deny:v=>denyAccess=v,
  stored:async()=>{const {store}=await mod.openCopy(copy.id,pass);return store.find('A','1').properties.name;}};},[]);
 return show?<LocalProjectView session={session} connected={online} scope={scope} gis={client} close={()=>setShow(false)}/>:<p>Đã về bản đồ dự án</p>;
}
createRoot(document.getElementById('root')).render(<Harness/>);
