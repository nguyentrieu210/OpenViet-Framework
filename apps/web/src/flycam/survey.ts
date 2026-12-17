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
  /** Survey one-sigma in metres, from the table's optional σ column. */
  sigma?: number;
};
export type Reference = {
  mode: 'relative' | 'gps' | 'gcp';
  epsg: number;
  height: string;
  focal: number;
  /** Height kind of the marker set; absent in projects saved before it existed. */
  heightKind?: 'ellipsoidal' | 'orthometric';
};
export const utmEpsg = (epsg: number) =>
  Number.isInteger(epsg) && [326, 327].includes(Math.floor(epsg / 100)) && epsg % 100 >= 1 && epsg % 100 <= 60;
/** Marker CRS: WGS 84 or VN-2000 geographic (lon, lat), a VN-2000 zone or WGS 84 / UTM. */
export function gcpCrs(epsg: number): 'geographic' | 'projected' | undefined {
  if (!Number.isInteger(epsg)) return;
  if (epsg === 4326 || epsg === 4756) return 'geographic';
  const vn2000 = epsg === 3405 || epsg === 3406 || (epsg >= 5896 && epsg <= 5899) || (epsg >= 9205 && epsg <= 9218);
  if (vn2000 || utmEpsg(epsg)) return 'projected';
}
/** The browser similarity fit works in WGS 84 / UTM metres only. */
export function similarityCrs(epsg: number, height: string) {
  if (utmEpsg(epsg) && height.trim()) return;
  throw Error(
    gcpCrs(epsg) && !utmEpsg(epsg)
      ? `EPSG:${epsg} chỉ dùng cho bước “Tối ưu camera” trên Flycam desktop. Căn chỉnh trên trình duyệt cần WGS84/UTM.`
      : 'Chọn WGS84/UTM và khai báo hệ cao.',
  );
}
export const validReference = (r: Reference) =>
  ['relative', 'gps', 'gcp'].includes(r?.mode) &&
  typeof r.height === 'string' &&
  (r.heightKind === undefined || ['ellipsoidal', 'orthometric'].includes(r.heightKind));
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
      !Array.isArray(m.observations) ||
      (m.sigma !== undefined && !(m.sigma >= 0.001 && m.sigma <= 100))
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
const columns: Record<string, string> = {
  id: 'id',
  role: 'role',
  x: 'x',
  e: 'x',
  lon: 'x',
  y: 'y',
  n: 'y',
  lat: 'y',
  z: 'z',
  h: 'z',
  sigma: 'sigma',
  σ: 'sigma',
};
/** GCP table in the marker CRS `epsg`: comma, semicolon or tab rows. A header row
 * (it has an `id` column) names the columns in any order; without one the order is
 * id,role,x,y,z[,σ]. Geographic x is longitude. Errors name the line. */
export function parseMarks(text: string, epsg = 32648) {
  const crs = gcpCrs(epsg);
  if (!crs) throw Error('Hệ tọa độ mốc phải là 4326, 4756, múi VN-2000 hoặc WGS84/UTM.');
  const lines = text
    .split(/\r?\n/)
    .map((s, i) => ({ s, line: i + 1 }))
    .filter((r) => r.s.trim());
  if (!lines.length) throw Error('Chưa có mốc.');
  const sep = lines[0].s.includes('\t') ? '\t' : lines[0].s.includes(';') ? ';' : ',';
  const split = (s: string) => s.split(sep).map((v) => v.trim());
  // Semicolon and tab tables may use a decimal comma.
  const num = (v = '') => (v ? Number(sep === ',' ? v : v.replace(',', '.')) : NaN);
  let at: Record<string, number> = { id: 0, role: 1, x: 2, y: 3, z: 4, sigma: 5 };
  const head = split(lines[0].s).map((v) => columns[v.toLowerCase()]);
  const headed = head.includes('id');
  if (headed) {
    at = {};
    const { line } = lines.shift()!;
    head.forEach((k, i) => {
      if (k && k in at) throw Error(`Cột ${k} lặp lại ở dòng ${line}.`);
      if (k) at[k] = i;
    });
    const missing = ['role', 'x', 'y', 'z'].filter((k) => !(k in at));
    if (missing.length) throw Error(`Thiếu cột ${missing.join(', ')} ở dòng ${line}.`);
  }
  const ids = new Set<string>();
  const result = lines.map(({ s, line }) => {
    const row = split(s);
    const fail = (why: string) => Error(`Lỗi ở dòng ${line}: ${why}`);
    if (!headed && (row.length < 5 || row.length > 6))
      throw fail('cần id,role,x,y,z và σ (tùy chọn).');
    const cell = (k: string) => (k in at ? row[at[k]] : undefined);
    const [id = '', role = ''] = [cell('id'), cell('role')?.toLowerCase()];
    const xyz: Marker['xyz'] = [num(cell('x')), num(cell('y')), num(cell('z'))];
    const sigma = cell('sigma') ? num(cell('sigma')) : undefined;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || ids.has(id)) throw fail('mã mốc trống, sai ký tự hoặc trùng.');
    if (role !== 'control' && role !== 'check') throw fail('vai trò là control hoặc check.');
    if (!xyz.every(Number.isFinite)) throw fail('tọa độ phải là số.');
    if (crs === 'geographic' && (Math.abs(xyz[0]) > 180 || Math.abs(xyz[1]) > 90))
      throw fail('kinh độ hoặc vĩ độ ngoài phạm vi; cột x/lon là kinh độ.');
    if (sigma !== undefined && !(sigma >= 0.001 && sigma <= 100)) throw fail('σ phải từ 0,001 đến 100 m.');
    ids.add(id);
    return { id, role, xyz, observations: [], ...(sigma === undefined ? {} : { sigma }) } as Marker;
  });
  if (!result.length) throw Error('Chưa có mốc.');
  checkMarkers(result, 0);
  return result;
}
