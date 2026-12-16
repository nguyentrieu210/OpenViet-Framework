import type {GisClient,GisLayer} from './api';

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
