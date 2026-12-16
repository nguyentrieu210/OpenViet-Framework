import type {Photo} from './photos';
export type Mark={id:string;role:'control'|'check';x:number;y:number;lon:number;lat:number};
type Solver=(rows:[number,number,number,number][])=>{apply:(x:number,y:number)=>number[]};
export function assess(marks:Mark[],solve:Solver){
  const controls=marks.filter(m=>m.role==='control'),checks=marks.filter(m=>m.role==='check');
  if(controls.length<3||!checks.length)throw Error('Cần ít nhất 3 điểm khống chế và 1 điểm kiểm độc lập.');
  if(new Set(marks.map(m=>m.id)).size!==marks.length||new Set(marks.map(m=>[m.x,m.y].join())).size!==marks.length||
    new Set(marks.map(m=>[m.lon,m.lat].join())).size!==marks.length)throw Error('Điểm kiểm và điểm khống chế phải khác nhau.');
  const model=solve(controls.map(m=>[m.x,m.y,m.lon,m.lat]));
  function residual(m:Mark){
    const [u,v]=model.apply(m.x,m.y),rad=Math.PI/180;
    const h=Math.sin((v-m.lat)*rad/2)**2+Math.cos(m.lat*rad)*Math.cos(v*rad)*Math.sin((u-m.lon)*rad/2)**2;
    return {...m,meters:12742017.6*Math.asin(Math.sqrt(Math.min(1,h)))};
  }
  const error=(rows:Mark[])=>Math.sqrt(rows.reduce((s,m)=>s+residual(m).meters**2,0)/rows.length);
  return {controlRms:error(controls),checkRms:error(checks),marks:marks.map(residual)};
}
export async function audit(photos:Photo[],hash:(b:Blob)=>Promise<string>,signal:AbortSignal){
  const seen=new Map<string,number>(),names=new Set<string>();
  const rows=[];
  for(const [i,p] of photos.entries()){
    signal.throwIfAborted();
    const key=p.sha256 ?? await hash(p.file);
    signal.throwIfAborted();
    rows.push({index:i,name:p.name||p.file.name,size:p.link?.size??p.file.size,position:p.position??null,issue:p.error??null,
      sha256:key,duplicate:key?seen.get(key)??null:null,sameName:names.has(p.name||p.file.name)});
    names.add(p.name||p.file.name);
    if(key&&!seen.has(key))seen.set(key,i);
  }
  return rows;
}

export type Marker = {
  id: string;
  role: 'control' | 'check';
  xyz: [number, number, number];
  observations: [number, number, number][];
};
export type Reference = { mode: 'relative' | 'gps' | 'gcp'; epsg: number; height: string; focal: number };
export function checkMarkers(marks: Marker[], count: number) {
  const ids = new Set<string>();
  for (const m of marks) {
    if (
      !/^[A-Za-z0-9_-]{1,128}$/.test(m.id) ||
      ids.has(m.id) ||
      !['control', 'check'].includes(m.role) ||
      !Array.isArray(m.xyz) ||
      m.xyz.length !== 3 ||
      !m.xyz.every(Number.isFinite) ||
      !Array.isArray(m.observations)
    )
      throw Error('Kiểm tra tên, vai trò, tọa độ và mã mốc trùng.');
    ids.add(m.id);
    const seen = new Set<number>();
    for (const [i, x, y] of m.observations) {
      if (
        !Number.isInteger(i) ||
        i < 0 ||
        i >= count ||
        seen.has(i) ||
        ![x, y].every((n) => Number.isFinite(n) && n >= 0)
      )
        throw Error('Dấu đo sai hoặc trùng ảnh.');
      seen.add(i);
    }
  }
}
export function parseMarks(text: string) {
  const rows = text
    .trim()
    .split(/\r?\n/)
    .map((s) => s.split(/[,;\t]/).map((v) => v.trim()));
  if (rows[0]?.join(',').toLowerCase() === 'id,role,x,y,z') rows.shift();
  const result = rows.map((row) => {
    const [id, role, x, y, z] = row;
    if (row.length !== 5 || row.some((v) => !v)) throw Error('Mỗi hàng cần đủ id,role,x,y,z.');
    return { id, role: role.toLowerCase(), xyz: [+x, +y, +z], observations: [] } as Marker;
  });
  if (!result.length) throw Error('Chưa có mốc.');
  checkMarkers(result, 0);
  return result;
}
