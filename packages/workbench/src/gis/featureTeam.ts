import {useEffect,useRef,useState} from 'react';
import type {GisClient,GisLayer,GisScope} from './api';

export type TeamAction=
 | {kind:'comment';body:string}
 | {kind:'task';user:string;title:string;due:string}
 | {kind:'status';id:string;revision:number;status:'todo'|'in_progress'|'done'}
 | {kind:'review';change:string;user:string}
 | {kind:'decision';id:string;status:'approved'|'changes_requested';note:string};

async function latest(gis:GisClient,layer:GisLayer,id:string,signal:AbortSignal){
  const entry=(await gis.editHistory(layer,signal)).find(r=>r.result===layer.contentRevision);
  if(!entry)return;
  const change=await gis.changeDetails(layer,entry,signal);
  if(change.operations.some(op=>op.feature===id))return change;
}
export async function thread(gis:GisClient,layer:GisLayer,id:string,signal:AbortSignal){
  const [team,change]=await Promise.all([gis.team(layer,id,signal),latest(gis,layer,id,signal).catch(()=>null)]);
  return {...team,change,reviews:team.reviews.filter(r=>r.change===change?.id)};
}

export type EditLock=Awaited<ReturnType<GisClient['editLocks']>>[number];
/** Lease token for a sync, only when this tab holds every existing feature the batch changes. */
export function leaseFor(token:string|undefined,held:ReadonlySet<string>,items:{bits:number;feature:{id:string}}[]){
  const existing=items.filter(i=>i.bits!==7);
  return token&&existing.length>0&&existing.every(i=>held.has(i.feature.id))?token:undefined;
}
/** Names of the other accounts in a presence frame, once per account. */
export function presenceNames(packet:unknown):string[]{
  const p=packet as {type?:unknown;self_id?:unknown;users?:unknown}|null;
  if(p?.type!=='presence'||!Array.isArray(p.users))return [];
  const users=p.users.filter((u):u is {id:unknown;actor:unknown;name:string}=>typeof u?.name==='string'&&u.name!=='');
  const me=users.find(u=>u.id===p.self_id)?.actor;
  return [...new Set(users.filter(u=>u.actor!==me).map(u=>u.name))];
}
/** Acquire, renew every 15 s and release edit leases so `wanted` stays leased under one tab token. */
export function useEditLocks(gis:GisClient,scope:GisScope,layer:GisLayer|undefined,wanted:string[]){
  const [token]=useState(()=>crypto.randomUUID());
  const [locks,setLocks]=useState<EditLock[]>([]),[held,setHeld]=useState<ReadonlySet<string>>(()=>new Set());
  const [fenced,setFenced]=useState(false);
  const own=useRef<{layer?:GisLayer;ids:Set<string>}>({ids:new Set()}),queue=useRef(Promise.resolve());
  const key=wanted.join('\n');
  useEffect(()=>{
    if(!scope.projectId)return;
    const ctl=new AbortController();
    gis.leaseTokens(scope,ctl.signal).then(setFenced,()=>setFenced(false));
    return ()=>ctl.abort();
  },[gis,scope.organizationId,scope.projectId]);
  useEffect(()=>{
    if(!scope.projectId)return;
    let live=true;
    const drop=(l:GisLayer,id:string)=>{own.current.ids.delete(id);return gis.unlockFeature(l,id,token).catch(()=>{})};
    // Ticks run one after another, so a late answer never undoes a newer one.
    const tick=()=>{queue.current=queue.current.then(async()=>{
      if(!live)return;
      const was=own.current;
      // Release before reading the list, so a lease this tab gave up is not shown as someone else's.
      if(was.layer&&was.layer.sourceId!==layer?.sourceId)for(const id of [...was.ids])await drop(was.layer,id);
      own.current.layer=layer;
      if(layer){
        for(const id of [...own.current.ids])if(!wanted.includes(id))await drop(layer,id);
        for(const id of wanted){
          // 409 means someone else holds it; offline keeps the local draft and syncs without a token.
          try{await gis.lockFeature(layer,id,token);own.current.ids.add(id)}catch{own.current.ids.delete(id)}
          if(!live)return;
        }
      }
      // A list that fails to load is cleared, never kept: stale leases must not block a local save (FR-003).
      const list=await gis.editLocks(scope).catch(()=>[]);
      if(!live)return;
      setLocks(list);
      setHeld(new Set(own.current.ids));
    })};
    tick();
    const timer=setInterval(tick,15000);
    return ()=>{live=false;clearInterval(timer)};
  },[gis,scope.organizationId,scope.projectId,layer?.sourceId,key]);
  useEffect(()=>()=>{
    const {layer:l,ids}=own.current;
    if(l)for(const id of ids)void gis.unlockFeature(l,id,token).catch(()=>{});
    own.current={ids:new Set()};
  },[gis]);
  const mine=(source:string,id:string)=>held.has(id)&&own.current.layer?.sourceId===source;
  // A lease not renewed within its 45 s has lapsed; the server, not this clock, still decides on sync.
  return {token:fenced?token:undefined,held,locks,
    holder:(source:string,id:string)=>mine(source,id)?undefined:
      locks.find(l=>l.source===source&&l.feature===id&&Date.parse(l.expires)>Date.now())};
}
/** Other accounts that have the project open, from the SPEC 058 presence socket. */
export function usePresence(gis:GisClient,scope:GisScope){
  const [names,setNames]=useState<string[]>([]);
  useEffect(()=>{
    if(!scope.projectId||typeof WebSocket!=='function'||!/^https?:$/.test(location.protocol))return;
    let socket:WebSocket|undefined,retry:ReturnType<typeof setTimeout>|undefined,delay=1000,stopped=false;
    const connect=()=>{
      socket=new WebSocket(gis.presenceUrl(scope,location));
      socket.onopen=()=>{delay=1000};
      socket.onmessage=e=>{try{setNames(presenceNames(JSON.parse(String(e.data))))}catch{/* Ignore malformed frames. */}};
      socket.onclose=e=>{
        setNames([]);
        if(stopped||e.code===1008)return;
        retry=setTimeout(connect,delay);delay=Math.min(60000,delay*2);
      };
    };
    connect();
    return ()=>{stopped=true;clearTimeout(retry);socket?.close()};
  },[gis,scope.organizationId,scope.projectId]);
  return names;
}
