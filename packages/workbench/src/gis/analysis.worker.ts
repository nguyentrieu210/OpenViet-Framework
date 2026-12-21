import {accelerator} from './studioGpu';
import {blank,type AnalysisResult,type Request} from './analysis';
import {readShape} from './mapGeometry';
import {exchange} from './displayCrs';
type Kernel={memory:WebAssembly.Memory;address():number;run(n:number):number;
  vn(x:number,y:number,c:number,tm3:number,inverse:number):number;
  grid(w:number,h:number,op:number,dx:number,dy:number):number};
async function load(){
  const r=await fetch(new URL('./localGeometry.wasm',import.meta.url));
  if(!r.ok)throw Error('Không tải được WASM.');
  const {instance}=await WebAssembly.instantiate(await r.arrayBuffer());
  return instance.exports as unknown as Kernel;
}
const kernel=load();
function layer(k:Kernel,req:Extract<Request,{mode:'layer'}>){
  const summary=blank(),enc=new TextEncoder(),dec=new TextDecoder(),address=k.address();
  for(const geometry of req.geometries){
    if(!geometry){summary.empty++;continue}
    const shape=readShape(geometry);
    if(!shape){summary.invalid++;continue}
    let n=0;
    for(const p of [shape.points,...shape.lines,...shape.polygons.flat()]){
      n+=p.length;
      if(n>20000)throw Error('Một hình vượt 20.000 đỉnh. Dùng PostGIS cho lớp này.');
      if(p.some(x=>x.length!==2))throw Error('Chỉ nhận lớp hai chiều.');
    }
    const bytes=enc.encode(JSON.stringify({op:'measure',items:[shape]}));
    if(bytes.length>4194304)throw Error('Hình quá lớn.');
    new Uint8Array(k.memory.buffer,address,bytes.length).set(bytes);
    const len=k.run(bytes.length);
    const out=JSON.parse(dec.decode(new Uint8Array(k.memory.buffer,address,len)));
    if(out.error==='invalid'||out.error==='input'){summary.invalid++;continue}
    if(out.error||!Number.isFinite(out.metres)||!Number.isFinite(out.squareMetres))throw Error('Hình vượt phạm vi đo. Dùng PostGIS cho lớp này.');
    summary.valid++;summary.metres+=out.metres;summary.area+=out.squareMetres;summary.vertices+=out.vertices;
  }
  return {summary,message:''};
}

async function grid(k:Kernel,req:Extract<Request,{mode:'grid'}>):Promise<AnalysisResult>{
  const {file,op,a,b}=req;
  const wide=((navigator as Navigator & {deviceMemory?:number}).deviceMemory??4)>=8;
  if(file.size>(wide?512:256)*1024*1024)throw Error('Tệp vượt '+(wide?512:256)+' MiB.');
  const {fromBlob,writeArrayBuffer}=await import('geotiff');
  const tif=await fromBlob(file),im=await tif.getImage();
  const w=im.getWidth(),h=im.getHeight(),bands=im.getSamplesPerPixel(),dir=im.getFileDirectory();
  const keys=im.getGeoKeys(),projected=keys?.ProjectedCSTypeGeoKey,code=projected??keys?.GeographicTypeGeoKey;
  const pair=op>=1&&op<=3,dem=op>=4;
  const samples=pair?[a-1,b-1]:[a-1];
  if(!w||!h||w>32768||w*h>(wide?16_000_000:8_000_000)||bands>32||im.getTileWidth()*Math.min(h,im.getTileHeight())*bands>32_000_000)
    throw Error('Ảnh quá lớn. Tối đa '+(wide?16:8)+' triệu ô, rộng 32.768 cột và 32 băng.');
  if(samples.some(i=>!Number.isInteger(i)||i<0||i>=bands)||pair&&a===b)throw Error('Kiểm tra số băng. Ảnh có '+bands+' băng, A và B phải khác nhau.');
  const tie=dir.getValue('ModelTiepoint');
  if(!Number.isInteger(code)||code<=0||code>=32767||!tie||tie.length!==6||tie[0]!==0||tie[1]!==0||
    dir.hasTag('ModelTransformation')||(await dir.loadValue('Orientation')??1)!==1)
    throw Error('Cần GeoTIFF có mã EPSG, lưới Bắc ở trên và gốc ở góc đầu ảnh.');
  const [x,y]=im.getOrigin(),[dx,sy]=im.getResolution(),dy=-sy;
  if(![x,y,dx,dy].every(Number.isFinite)||dx<=0||dy<=0)throw Error('Kích thước ô không hợp lệ.');
  const known=code===3857||exchange.some(c=>c.code===code&&c.meridian)||code>=32601&&code<=32660||code>=32701&&code<=32760;
  if(dem&&(!req.metres||!projected||w<3||h<3||
    (keys?.ProjLinearUnitsGeoKey??(known?9001:0))!==9001||(keys?.VerticalUnitsGeoKey??9001)!==9001))
    throw Error('DEM cần lưới chiếu mét từ 3 × 3 ô và cao độ theo mét.');
  const nd=im.getGDALNoData(),out=new Float32Array(w*h);
  const stride=Math.min(256,Math.floor(262144/w)-2);
  const compute=(req as {gpu?:boolean}).gpu===false?undefined:await accelerator(op,w,dx,dy).catch(()=>undefined);let gpuRows=0;
  let min=Infinity,max=-Infinity,mean=0,valid=0,m2=0;
  for(let row=0;row<h;row+=stride){
    const start=Math.max(0,row-1),end=Math.min(h,row+stride+1),height=end-start,n=w*height;
    const data=await im.readRasters({window:[0,start,w,end],samples,interleave:false});
    const address=k.address(),input=new Float64Array(k.memory.buffer,address,n*samples.length);
    for(let j=0;j<samples.length;j++){
      const band=data[j],missing=nd!==null&&band instanceof Float32Array?Math.fround(nd):nd;
      for(let i=0;i<n;i++)input[j*n+i]=band[i]===missing?NaN:band[i];
    }
    const resultGPU=await compute?.(input,n).catch(()=>undefined);
    if(resultGPU){new Float32Array(k.memory.buffer,address,n).set(resultGPU);gpuRows+=Math.min(stride,h-row)}else
    if(!k.grid(w,height,[0,1,1,2,3,4,5][op],dx,dy))throw Error('Vượt bộ nhớ dải ảnh.');
    const result=new Float32Array(k.memory.buffer,address+(row-start)*w*4,Math.min(stride,h-row)*w);
    out.set(result,row*w);
    for(const value of result)if(Number.isFinite(value)){
      min=Math.min(value,min);max=Math.max(value,max);
      const delta=value-mean;mean+=delta/++valid;m2+=delta*(value-mean);
    }
    self.postMessage({progress:Math.min(h,row+stride)+' / '+h+' dòng'});
  }
  if(!valid)throw Error('Không có ô hợp lệ. Kiểm tra NoData, băng hoặc vùng phẳng.');
  const scale=Math.min(1,480/w,260/h),pw=Math.max(1,Math.round(w*scale)),ph=Math.max(1,Math.round(h*scale));
  const preview=new ImageData(pw,ph);
  for(let j=0;j<ph;j++)for(let i=0;i<pw;i++){
    const value=out[Math.floor(j*h/ph)*w+Math.floor(i*w/pw)];
    if(!Number.isFinite(value))continue;
    const t=max===min?0.5:(value-min)/(max-min);
    preview.data.set(op===6?[value,value,value,255]:[22+205*t,70+152*t,143-95*t,255],4*(j*pw+i));
  }
  self.postMessage({progress:'Đang đóng gói GeoTIFF…'});
  const bytes=writeArrayBuffer(out,{width:w,height:h,BitsPerSample:[32],SampleFormat:[3],GDAL_NODATA:'nan',
    ModelPixelScale:[dx,dy,0],ModelTiepoint:[0,0,0,x,y,0],GTRasterTypeGeoKey:keys?.GTRasterTypeGeoKey??1,
    ...(projected?{GTModelTypeGeoKey:1,ProjectedCSTypeGeoKey:code}:{GTModelTypeGeoKey:2,GeographicTypeGeoKey:code})});
  const f=(v:number)=>v.toLocaleString('vi-VN',{maximumFractionDigits:5});
  return {image:new Blob([bytes],{type:'image/tiff'}),preview,message:(gpuRows?"WebGPU "+gpuRows+" dòng · ":"WASM · ")+w+' × '+h+' · EPSG:'+code+' · '+valid+' ô hợp lệ · '+(out.length-valid)+' ô trống · Min '+f(min)+' · Max '+f(max)+' · Trung bình '+f(mean)+' · Độ lệch chuẩn '+f(Math.sqrt(m2/valid))};
}
async function calculate(req:Request):Promise<AnalysisResult>{
  const k=await kernel;
  if(req.mode==='layer')return layer(k,req);
  if(req.mode==='grid')return grid(k,req);
  const ptr=k.address();
  if(!k.vn(req.x,req.y,req.central,+req.tm3,+req.inverse))throw Error('Ngoài múi hoặc sai tọa độ. Kiểm tra thứ tự Đông, Bắc và hệ đã chọn.');
  const view=new DataView(k.memory.buffer,ptr,16);
  const degree=req.inverse||!req.central;
  const f=(n:number)=>n.toFixed(degree?8:3);
  return {message:(req.inverse?'WGS84':'VN-2000')+' · '+(degree?'Kinh độ ':'Đông ')+f(view.getFloat64(0,true))+(degree?'° · Vĩ độ ':' m · Bắc ')+f(view.getFloat64(8,true))+(degree?'°':' m')};
}
self.onmessage=async({data})=>{
  try{self.postMessage({result:await calculate(data)})}
  catch(e){self.postMessage({error:e instanceof Error?e.message:'Không xử lý được dữ liệu.'})}
};
