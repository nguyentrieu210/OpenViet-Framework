import type {GisScope} from './api';
const id=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
export function projectRef(q:URLSearchParams):GisScope|null|undefined{
  const org=q.getAll('ovg_org'),project=q.getAll('ovg_project');
  if(!org.length&&!project.length)return;
  if(org.length!==1||project.length!==1||!id.test(org[0])||!id.test(project[0]))return null;
  return {organizationId:org[0].toLowerCase(),projectId:project[0].toLowerCase()};
}
export function projectLink(s:GisScope,erp=false){
  if(!id.test(s.organizationId)||!id.test(s.projectId))throw Error('Mã dự án không hợp lệ.');
  const q=new URLSearchParams({app:erp?'openviet_erp':'openviet_gis'});
  if(erp)q.set('module','gis-expenses');
  q.set('ovg_org',s.organizationId);q.set('ovg_project',s.projectId);
  return '/app?'+q;
}
export function legacyProject(path:string){
  const m=/^\/(?:devui\/)?(?:app\/)?organizations\/([^/]+)\/projects\/([^/]+)(?:\/(?:map|catalog|editing|queries|processing|cartography|collab|transfers))?\/?$/.exec(path);
  if(m&&id.test(m[1])&&id.test(m[2]))return projectLink({organizationId:m[1].toLowerCase(),projectId:m[2].toLowerCase()});
}
