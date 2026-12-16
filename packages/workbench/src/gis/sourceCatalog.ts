import type {GisLayer,GisClient} from './api';
type Page=Awaited<ReturnType<GisClient['projectSources']>>;
export const sourceMime='application/x-openviet-project-layer';

// Retain the cursor and row IDs even for retired records. Commit a page atomically.
export function collectSources(){
  const ids=new Set<string>(),cursors=new Set<string>();
  let count=0;
  return (page:Page)=>{
    const {sources,next}=page;
    if(sources.length>100||next&&(!sources.length||cursors.has(next)))
      throw Error('Trang nguồn không hợp lệ hoặc không tiến triển.');
    const incoming=new Set(sources.map(s=>s.id));
    if(incoming.size!==sources.length||sources.some(s=>ids.has(s.id)))throw Error('Mã nguồn dữ liệu bị trùng.');
    const rows=sources.filter(s=>s.active);
    if(count+rows.length>1000||ids.size+sources.length>5000||cursors.size>=50)
      throw Error('Đã tới giới hạn tra cứu nguồn của dự án.');
    if(next)cursors.add(next);
    for(const s of sources)ids.add(s.id);
    count+=rows.length;
    return rows;
  };
}

export function sameSource(a:GisLayer,b:GisLayer){
  return a.organizationId===b.organizationId&&a.projectId===b.projectId&&a.id===b.id&&
    a.sourceId===b.sourceId&&a.schemaRevision===b.schemaRevision&&a.contentRevision===b.contentRevision&&
    a.nativeCrs===b.nativeCrs&&b.processable&&b.readable;
}
