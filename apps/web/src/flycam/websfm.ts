import {reserve} from '../../../../packages/workbench/src/perf';
import { stageRoot, readPart, writePart, type Key } from './recovery';
import type { Features, Reconstruction } from './geometry';
import type { Progress } from './desktop';
import type { Result } from './results';
import { machine, type Params } from './project';
import type { Photo } from './photos';

export type Products = {
  files: Record<string,Blob>;
  report: Pick<Result,'cameras'|'points'|'grid'|'orthoGrid'|'dense'|'faces'|'dsmRange'|'coverage'|'observed'>;
};
type Output = {rec: Reconstruction; features: Features[];product?:Products;resources?:import("./desktop").StageResources[];usedGpu:boolean};
type Milestone = {
  id: string; step: string; usedGpu: boolean;
  resources: import('./desktop').StageResources[];
};
type Runtime = (request: {
  storage?: {
    pilot?:unknown;savePilot?:(value:unknown)=>Promise<void>;
    job: string; revision: string;
    pack: (token: string, name: string, build: () => Promise<Blob>, report: (progress: Progress) => void) => Promise<Blob>;
    root: string; last?: Milestone; save: (mark: Milestone, label: string) => Promise<void> };
  limit?: number;
  checkpoint?: (index: number, signature: string, data?: unknown) => Promise<unknown>;
  survey?:Params['profile']['survey'];names:string[];files:File[];epsg:number;gpu:boolean;ram:number;threads:number;signal:AbortSignal;full:boolean;
  notify:(p:Progress)=>void;stage:(step:string)=>void;
})=>Promise<Output>;

// A separate realm gives each flight its own Pinia state and worker pool. Only
// files, a private scratch directory name and scoped callbacks enter it.
export async function websfm(
  photos: Photo[],params:Params,signal:AbortSignal,notify:(p:Progress)=>void,
  lap:(step:string)=>void,full:boolean,job?:Key,
){
  const pos=photos.find(p=>p.position?.altitude!=null)?.position;
  if(full&&!pos)throw Error('WebSfM cần GPS có độ cao.');
  const epsg=pos?(pos.latitude<0?32700:32600)+Math.min(60,Math.floor((pos.longitude+180)/6)+1):32648;
  const frame=document.createElement('iframe');
  frame.hidden=true;
  frame.title='WebSfM';
  const budget=machine(params.profile);
  const lease=reserve('flycam',Math.min(photos.length,budget.threads),budget.ram,params.profile.accelerator!=='cpu');

  try{
    signal.throwIfAborted();
    notify({label:'Đang nạp WebSfM 209',percent:2});
    await new Promise<void>((resolve,reject)=>{
      const abort=()=>reject(signal.reason);
      signal.addEventListener('abort',abort,{once:true});
      frame.onload=()=>{signal.removeEventListener('abort',abort);resolve()};
      frame.onerror=()=>{signal.removeEventListener('abort',abort);reject(Error('Không tải được WebSfM. Vui lòng kiểm tra đường truyền.'))};
      frame.src='/assets/websfm-192/run-209.html';
      document.body.append(frame);
    });
    signal.throwIfAborted();
    const child=frame.contentWindow as Window & {runFlight?:Runtime;flycamRevision?:number};
    if(!child.runFlight || child.flycamRevision!==209)throw Error('Chưa nạp đúng lõi WebSfM 209. Mở lại Flycam trong tab mới.');
    notify({label:'WebSfM 209 · Đã nạp lõi',percent:2});
    let cacheFailed = false;
    let savedCount = 0;
    const original=params.profile.survey;
    const automatic=original?.auto ?? (original?.rows===undefined && original?.ai===undefined);
    const signature = JSON.stringify([203, full, epsg, params.profile.side, photos.map(p => p.sha256), ...(original ? [original] : [])]);
    const last = job && photos.every(p => !!p.sha256)
      ? await readPart<{ signature: string; mark: Milestone }>(job, 'flight-stage') : undefined;
    const prior=last?.signature===signature ? last.mark : undefined;
    const legacy=prior && !(prior.resources[0] as {decision?:unknown})?.decision;
    const survey={...original,auto:automatic && !legacy};
    const pilotKey=JSON.stringify([209,signature,lease.ram,lease.threads,lease.gpu]);
    const savedPilot=job && survey.auto && !prior && photos.every(p=>p.sha256)
      ? await readPart<{key:string;value:unknown}>(job,'unit:pilot') : undefined;
    const data=await child.runFlight({
      storage: job ? {
        pilot:savedPilot?.key===pilotKey?savedPilot.value:undefined,
        savePilot:async value=>{
          try{await writePart(job,'unit:pilot',{key:pilotKey,value},'Đã lưu đánh giá mẫu')}
          catch{notify({label:'Chưa lưu được đánh giá mẫu',percent:5})}
        },
        root: stageRoot(job), job: job.id, revision: job.revision,
        pack: async (token, name, build, report) => {
          signal.throwIfAborted();
          const part = 'unit:pack:' + token + ':' + name;
          const saved = await readPart<Blob>(job, part);
          if (saved?.size) {
            report({ label: 'Dùng lại ' + name, percent: 97 });
            return saved;
          }
          const blob = await build();
          try {
            await writePart(job, part, blob, 'Đã đóng gói ' + name);
            report({ label: 'Đã đóng gói ' + name, percent: 97 });
          } catch {
            report({ label: 'Không lưu được mốc ' + name, percent: 97 });
          }
          return blob;
        },
        last: last?.signature === signature ? last.mark : undefined,
        save: async (mark, label) => {
          await writePart(job, 'flight-stage', { signature, mark }, 'Đã xong · ' + label, ['unit:']);
          notify({label: 'Đã lưu bước · ' + label, percent: 0});
        },
      } : undefined,
      survey, limit: params.profile.side,
      checkpoint: job ? async (i, signature, data) => {
        const digest = photos[i]?.sha256;
        if (!digest || cacheFailed) return;
        const part = 'features:202:' + digest;
        try {
          if (!data) {
            const saved = await readPart<{signature: string; data: unknown}>(job, part);
            if (saved?.signature === signature) {
              savedCount++;
              return saved.data;
            }
            return;
          }
          await writePart(job, part, { signature, data: structuredClone(data) },
            'Đã lưu điểm ' + (++savedCount) + '/' + photos.length + ' ảnh', [], false, 'relaxed');
        } catch {
          cacheFailed = true;
          notify({ label: 'Không lưu được mốc tìm điểm. Giữ tab mở để xử lý tiếp.', percent: 6 });
        }
      } : undefined,
      names:photos.map(p=>p.name || p.file.name),
      files:photos.map((p,i)=>new File([p.file],String(i).padStart(8,'0')+'.jpg',{type:'image/jpeg',lastModified:p.file.lastModified})),
      gpu:lease.gpu,threads:lease.threads,ram:lease.ram,epsg,signal,notify,full,
      stage:(s)=>lap(s==='detect'?'features':s==='match'?'matching':s==='sparse'?'align':s),
    });
    signal.throwIfAborted();
    const {rec,features,product}=data;
    if(rec.images.length!==photos.length||!rec.points.length||!Number.isFinite(rec.camera.focal)||rec.camera.focal<=0)
      throw Error('Kết quả camera WebSfM không hợp lệ.');
    for(const [i,image] of rec.images.entries()){
      if(Number.parseInt(image.name,10)!==i)throw Error('Sai thứ tự ảnh WebSfM.');
      image.name=photos[i].name ?? photos[i].file.name;
    }
    if(full&&(!product?.files['ortho.tif']?.size||!product.report.orthoGrid))throw Error('WebSfM chưa tạo được Ortho.');
    return {rec,features,product,usedGpu:data.usedGpu,resources:data.resources};
  }catch(e){
    signal.throwIfAborted();
    const detail=String((e as Error)?.message || e);
    if(/storage is full|quotaexceeded|disk full|no space left/i.test(detail))
      throw Error('WebSfM 209 · Không đủ dung lượng lưu tạm trên máy. Kiểm tra dung lượng ổ đĩa và bộ nhớ trang web trước khi chạy lại.');
    throw Error('WebSfM 209 · '+detail.slice(0,300));
  }finally{frame.remove();lease.release()}
}
