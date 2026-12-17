import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {createLazPerf} from 'laz-perf';
import {collector,lasHeader,lasCloud,vertex} from '../src/gis/cloudLoad.ts';

// pointCloud.ts imports its sibling without an extension, as the bundler expects.
registerHooks({resolve(name,ctx,next){return next(name==='./displayCrs'?name+'.ts':name,ctx)}});

const strides={1:28,3:34,6:30,7:36};
function vlr(user,id,payload){
  const b=Buffer.alloc(54+payload.length);
  b.write(user,2);b.writeUInt16LE(id,18);b.writeUInt16LE(payload.length,20);payload.copy(b,54);
  return b;
}
const geoKeys=keys=>Buffer.from(new Uint16Array([1,1,0,keys.length,...keys.flatMap(([key,value])=>[key,0,1,value])]).buffer);
// Synthetic LAS: point i has z=i, class i%32, return i%7+1, intensity 3i; noise in the flag bits around them.
function las(minor,format,n,vlrs=[]){
  const wide=format>=6,head=minor===4?375:227,stride=strides[format],meta=Buffer.concat(vlrs),offset=head+meta.length;
  const b=Buffer.alloc(offset+n*stride);
  b.write('LASF');b[24]=1;b[25]=minor;b.writeUInt16LE(head,94);b.writeUInt32LE(offset,96);b.writeUInt32LE(vlrs.length,100);
  b[104]=format;b.writeUInt16LE(stride,105);b.writeUInt32LE(minor===4?0:n,107);
  if(minor===4)b.writeBigUInt64LE(BigInt(n),247);
  for(let j=0;j<3;j++)b.writeDoubleLE(0.01,131+j*8);
  meta.copy(b,head);
  for(let i=0;i<n;i++){
    const at=offset+i*stride;
    b.writeInt32LE(i*100,at);b.writeInt32LE(-i*100,at+4);b.writeInt32LE(i*100,at+8);b.writeUInt16LE(i*3,at+12);
    if(wide){b[at+14]=(i%7+1)|3<<4;b[at+15]=0xf0;b[at+16]=i%32}
    else{b[at+14]=(i%7+1)|2<<3|0xc0;b[at+15]=i%32|0xe0}
  }
  return b;
}
const view=b=>new DataView(b.buffer,b.byteOffset,b.length);
const decode=(b,limit=100000)=>lasCloud(b.buffer.slice(b.byteOffset,b.byteOffset+b.length),limit,'',undefined,()=>assert.fail('no LAZ'));
function histogram(values){
  const h=new Map();for(const v of values)h.set(v,(h.get(v)??0)+1);
  return [...h].sort((a,b)=>a[0]-b[0]);
}

test('SPEC 032 FR-001 · LAS 1.2 formats 1 and 3, LAS 1.4 formats 6 and 7 keep class, return and intensity',async()=>{
  for(const [minor,format] of [[2,1],[2,3],[4,6],[4,7]]){
    const c=await decode(las(minor,format,40));
    assert.equal(c.kind,'LAS');assert.equal(c.points.length,120);
    for(let i=0;i<40;i++){
      assert.deepEqual([c.points[i*3+2],c.classes[i],c.returns[i],c.intensity[i]],[i,i%32,i%7+1,i*3],'format '+format+' point '+i);
    }
    assert.equal(c.epsg,undefined);
  }
});
test('SPEC 032 FR-001 · sampling keeps each attribute with its own point',async()=>{
  const c=await decode(las(4,6,1000),100);
  assert.equal(c.points.length,300);assert.equal(c.inside,1000);
  for(let k=0;k<100;k++){
    const i=Math.round(c.points[k*3+2]);
    assert.deepEqual([c.classes[k],c.returns[k],c.intensity[k]],[i%32,i%7+1,i*3]);
  }
  // The old collector and vertex signatures still work for XYZ-only callers (EXT-08).
  const b=las(2,1,3),h=lasHeader(view(b)),out=collector(h.count,100,'x');
  for(let i=0;i<3;i++)vertex(view(b),h.offset+h.stride*i,h,out);
  const xyz=out.finish();assert.deepEqual([...xyz.points],[0,0,0,1,-1,1,2,-2,2]);assert.equal(xyz.classes,undefined);
});
test('SPEC 032 FR-001 · EPSG from GeoKey 3072, or 2048 for model type 2, and from the root WKT authority',async()=>{
  const proj=k=>vlr('LASF_Projection',34735,geoKeys(k));
  assert.equal((await decode(las(2,1,3,[proj([[1024,1],[3072,32648]])]))).epsg,32648);
  assert.equal((await decode(las(2,3,3,[proj([[1024,2],[2048,4326]])]))).epsg,4326);
  assert.equal((await decode(las(2,1,3,[proj([[2048,4326],[3072,9210]])]))).epsg,9210);
  assert.equal((await decode(las(2,1,3,[proj([[3072,32767]])]))).epsg,undefined);
  // A user-defined projection on a VN-2000 base: the geographic base is not the CRS of the points.
  assert.equal((await decode(las(2,1,3,[proj([[1024,1],[3072,32767],[2048,4756]])]))).epsg,undefined);
  assert.equal((await decode(las(2,1,3,[proj([[1024,1],[2048,4756]])]))).epsg,undefined);
  assert.equal((await decode(las(2,1,3,[proj([[1024,2],[2048,4756],[3072,32648]])]))).epsg,4756);
  const wkt1='PROJCS["VN-2000 / UTM zone 48N",GEOGCS["VN-2000",AUTHORITY["EPSG","4756"]],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AUTHORITY["EPSG","3405"]]';
  assert.equal((await decode(las(4,6,3,[vlr('LASF_Projection',2112,Buffer.from(wkt1+'\0'))]))).epsg,3405);
  const wkt2='PROJCRS["VN-2000 / TM-3 105-45",BASEGEOGCRS["VN-2000",ID["EPSG",4756]],ID["EPSG",9210]]';
  assert.equal((await decode(las(4,7,3,[vlr('other',1,Buffer.alloc(8)),vlr('LASF_Projection',2112,Buffer.from(wkt2))]))).epsg,9210);
  // Compound CRS: the horizontal part, not the vertical one written last; no root code means none, never a nested one.
  const wkt=t=>decode(las(4,6,3,[vlr('LASF_Projection',2112,Buffer.from(t+'\0'))])).then(c=>c.epsg);
  const utm='PROJCS["WGS 84 / UTM zone 48N",GEOGCS["WGS 84",DATUM["WGS_1984",AUTHORITY["EPSG","6326"]],AUTHORITY["EPSG","4326"]],AUTHORITY["EPSG","32648"]]';
  assert.equal(await wkt('COMPD_CS["UTM 48N + EGM96",'+utm+',VERT_CS["EGM96 height",VERT_DATUM["EGM96",2005,AUTHORITY["EPSG","5171"]],AUTHORITY["EPSG","5773"]]]'),32648);
  assert.equal(await wkt('COMPOUNDCRS["x",PROJCRS["a [b]",BASEGEOGCRS["VN-2000",ID["EPSG",4756]],ID["EPSG",9210,URI["urn:ogc:def:crs:EPSG::9210"]]],VERTCRS["h",ID["EPSG",5773]],ID["EPSG",9999]]'),9210);
  assert.equal(await wkt('PROJCS["custom TM",GEOGCS["VN-2000",AUTHORITY["EPSG","4756"]],UNIT["metre",1,AUTHORITY["EPSG","9001"]]]'),undefined);
  // A VLR running past the point offset is refused.
  const bad=las(2,1,3,[proj([[3072,32648]])]);bad.writeUInt16LE(400,227+20);
  await assert.rejects(decode(bad));
});
// The fixtures come from the OpenVietGis checkout the parity suite uses; plain CI runs without it.
const legacy=process.env.OVF_LEGACY_GIS||'../legacy-gis';
test('SPEC 032 FR-001 · LAZ and COPC of 0c49d376 match PDAL 2.9.2 class, return and intensity',
  {skip:!existsSync(legacy)&&'needs OVF_LEGACY_GIS or ../legacy-gis'},async()=>{
  const fixture=name=>execFileSync('git',['-C',legacy,'show','0c49d376:apps/frontend/src/fixtures/point-cloud/'+name],{maxBuffer:2000000});
  const classes=[[2,1656],[3,5135],[4,10307],[5,32904],[15,1656],[16,5135],[17,10307],[18,32900]];
  for(const [name,kind,sum] of [['ellipsoid-1.4.laz','LAZ',4915100000],['ellipsoid.copc.laz','COPC',19150000]]){
    const b=fixture(name);
    const c=await lasCloud(b.buffer.slice(b.byteOffset,b.byteOffset+b.length),100000,'',undefined,()=>createLazPerf());
    assert.equal(c.kind,kind);assert.equal(c.points.length,300000);assert.equal(c.epsg,3857);
    assert.deepEqual(histogram(c.classes),classes);
    assert.deepEqual(histogram(c.returns),[[1,50002],[2,49998]]);
    assert.equal(c.intensity.reduce((a,v)=>a+v,0),sum);
  }
});

test('SPEC 032 FR-002 FR-003 · legend counts, inclusive filter ends, hidden classes, invalid ranges',async()=>{
  const {ASPRS,asprs,classCounts,span,visibleMask}=await import('../src/gis/pointCloud.ts');
  assert.equal(ASPRS.length,19);assert.deepEqual(asprs(6),['Nhà, công trình','#e2533a']);assert.equal(asprs(40)[0],'Lớp 40 (người dùng)');
  assert.deepEqual(classCounts(Uint8Array.from([6,2,2,9,6,2,40])),[[2,3],[6,2],[9,1],[40,1]]);
  const cloud={points:Float64Array.from([0,0,1, 0,0,2, 0,0,3, 0,0,4]),classes:Uint8Array.from([2,6,2,5]),intensity:Uint16Array.from([10,20,30,40]),count:4,inside:4,kind:'LAS'};
  assert.deepEqual([...visibleMask(cloud,{hidden:[]}).mask],[1,1,1,1]);
  assert.deepEqual(visibleMask(cloud,{hidden:[6]}),{mask:Uint8Array.from([1,0,1,1]),shown:3});
  assert.deepEqual([...visibleMask(cloud,{hidden:[],height:[2,3]}).mask],[0,1,1,0]);
  assert.deepEqual([...visibleMask(cloud,{hidden:[2],intensity:[20,40]}).mask],[0,1,0,1]);
  // A source without classes or intensity (GLB, NetCDF) is filtered by height only.
  assert.equal(visibleMask({...cloud,classes:undefined,intensity:undefined},{hidden:[6],intensity:[99,99]}).shown,4);
  assert.equal(span('',' ','Độ cao'),undefined);
  assert.deepEqual(span('1,5','2','Độ cao'),[1.5,2]);assert.deepEqual(span('','2','Độ cao'),[-Infinity,2]);assert.deepEqual(span('3','3','x'),[3,3]);
  assert.throws(()=>span('3','2','Cường độ'),/Cường độ: giá trị nhỏ nhất lớn hơn lớn nhất/);
  for(const bad of [['a','2'],['Infinity','2'],['1','1e999']])assert.throws(()=>span(...bad,'Độ cao'),/nhập số hữu hạn/);
});

test('SPEC 032 FR-004 · picking, SD/HD/ΔH, polyline, polygon area, self-intersection, CRS frames',async()=>{
  const {pick,measure,area,frame}=await import('../src/gis/pointCloud.ts');
  // Three points within 6 px: the nearest to the viewer wins over the nearest to the cursor; hidden points never.
  const xy=Float32Array.from([10,10, 14,10, 11,11, 40,40]),depth=Float32Array.from([1,5,1,9]);
  assert.equal(pick(xy,depth,Uint8Array.from([1,1,1,1]),10,10,6),1);
  assert.equal(pick(xy,depth,Uint8Array.from([1,0,1,1]),10,10,6),0);
  assert.equal(pick(xy,depth,Uint8Array.from([1,1,1,1]),25,25,6),-1);
  const m=measure([[500000,1200000,10],[500030,1200040,25]],32648);
  assert.equal(m.unit,'m');assert.ok(Math.abs(m.sd-Math.hypot(30,40,15))<1e-9);
  assert.ok(Math.abs(m.hd-50)<1e-9);assert.equal(m.dh,15);assert.equal(m.area,undefined);
  const line=measure([[0,0,0],[3,4,0],[3,4,12]],undefined);
  assert.equal(line.unit,'đơn vị nguồn');assert.deepEqual([line.sd,line.hd,line.dh],[17,5,12]);
  const square=measure([[0,0,1],[10,0,1],[10,10,2],[0,10,2]],9210,true);
  assert.equal(square.area,100);assert.equal(square.legs.length,4);assert.ok(Math.abs(square.hd-40)<1e-9);
  assert.throws(()=>measure([[0,0,0],[10,10,0],[10,0,0],[0,10,0]],9210,true),/tự cắt/);
  assert.throws(()=>area([[0,0],[1,0],[0,0]]),/trùng đỉnh/);
  assert.throws(()=>measure([[0,0,0]],9210),/2–500/);
  // Geographic: 0.001° of latitude at the equator is 110.574 m on the WGS 84 ellipsoid (tangent plane).
  const g=measure([[105,0,0],[105,0.001,0],[105.001,0.001,0]],4326,true);
  assert.equal(frame(4326),'geographic');assert.equal(frame(4756),'geographic');assert.equal(frame(3405),'metric');assert.equal(frame(2154),'source');
  assert.ok(Math.abs(g.legs[0].hd-110.574)<0.01,String(g.legs[0].hd));assert.ok(Math.abs(g.area-110.574*111.319/2)<1);
  assert.throws(()=>measure([[500000,1200000,0],[500001,1200000,0]],4326),/kinh độ, vĩ độ/);
  // Web Mercator near Hà Nội (21°): the same points as longitude, latitude give the same metres, not grid units 1/cos(21°) larger.
  const R=6378137,D=Math.PI/180,merc=([lon,lat,h])=>[R*lon*D,R*Math.log(Math.tan(Math.PI/4+lat*D/2)),h];
  const ll=[[105.8,21,3],[105.8004,21.0003,10],[105.8,21.0004,5]],w=measure(ll.map(merc),3857,true),e=measure(ll,4326,true);
  assert.equal(frame(3857),'metric');assert.equal(w.unit,'m');
  for(const k of ['sd','hd','dh','area'])assert.ok(Math.abs(w[k]-e[k])<1e-6*Math.max(1,e[k]),k+' '+w[k]+' '+e[k]);
  const [p,q]=ll.slice(0,2).map(merc);
  assert.ok(Math.abs(w.legs[0].hd/Math.hypot(q[0]-p[0],q[1]-p[1])/Math.cos(21*D)-1)<0.01);
});
const scene=(rows,cls)=>({points:Float64Array.from(rows.flat()),classes:Uint8Array.from(cls),count:rows.length,inside:rows.length,kind:'LAS'});
test('SPEC 032 FR-005 · corridor selection, station order, CSV and bounds',async()=>{
  const {profile,profileCsv,visibleMask}=await import('../src/gis/pointCloud.ts');
  const {inversion,exchange}=await import('../src/gis/displayCrs.ts');
  const rows=[[500020,1200001,3],[500005,1199999.5,1],[500030,1200003,9],[499999,1200000,5],[500012,1200000,7],[500040,1200000,2]];
  const c=scene(rows,[2,2,2,2,6,1]),a=[500000,1200000,0],b=[500040,1200000,0];
  const all=profile(c,visibleMask(c,{hidden:[]}).mask,a,b,4,32648);
  assert.equal(all.length,40);
  assert.deepEqual(all.rows.map(r=>[r.station,r.offset,r.classification]),[[5,-0.5,2],[12,0,6],[20,1,2],[40,0,1]]);
  const shown=profile(c,visibleMask(c,{hidden:[6]}).mask,a,b,4,32648).rows;
  assert.ok(!shown.some(r=>r.classification===6));
  const csv=profileCsv(shown,await inversion(exchange.find(e=>e.code===32648))).trim().split('\n');
  assert.equal(csv[0],'station_m,offset_m,height_m,classification,longitude,latitude');
  assert.equal(csv.length,4);assert.match(csv[1],/^5\.000,-0\.500,1\.000,2,105\.\d{8},10\.8\d{7}$/);
  assert.equal(profileCsv(shown).split('\n')[1],'5.000,-0.500,1.000,2,,');
  for(const w of [0.05,1001,NaN])assert.throws(()=>profile(c,visibleMask(c,{hidden:[]}).mask,a,b,w,32648),/0,1–1000/);
  assert.throws(()=>profile(c,visibleMask(c,{hidden:[]}).mask,a,[500000,1200000,9],4,32648),/trùng nhau/);
  // Web Mercator at 21°: 40 grid units are about 40·cos(21°) m; a 2 m corridor takes 1.07 grid units (1.00 m) aside, not 1.08.
  const k=Math.cos(21*Math.PI/180),y=6378137*Math.log(Math.tan(Math.PI/4+21*Math.PI/360));
  const m=scene([[10,y+1.07,0],[20,y-1.08,0],[30,y,0]],[2,2,2]),s=profile(m,visibleMask(m,{hidden:[]}).mask,[0,y,0],[40,y,0],2,3857);
  assert.ok(Math.abs(s.length/(40*k)-1)<1e-3,String(s.length));
  assert.deepEqual(s.rows.map(r=>r.x),[10,30]);
});
test('SPEC 032 FR-009 · line of sight visible, blocked at the first roof sample, unknown without points',async()=>{
  const {lineOfSight,visibleMask}=await import('../src/gis/pointCloud.ts');
  const rows=[],cls=[];
  for(let x=0;x<=40;x+=0.5){rows.push([x,20,0]);cls.push(2)}
  for(let x=18;x<=22;x+=0.5)for(let y=18;y<=22;y+=0.5){rows.push([x,y,8]);cls.push(6)}
  const c=scene(rows,cls),a=[0,20,2],b=[40,20,5],mask=f=>visibleMask(c,f).mask;
  const blocked=lineOfSight(c,mask({hidden:[]}),a,b,32648);
  assert.equal(blocked.state,'blocked');assert.ok(Math.abs(blocked.station-18)<=0.5,String(blocked.station));
  assert.equal(blocked.height,8);assert.equal(blocked.samples,80);assert.ok(Math.abs(blocked.fraction-blocked.station/40)<1e-12);
  assert.deepEqual(lineOfSight(c,mask({hidden:[6]}),a,b,32648),{state:'visible',length:40,samples:80,unknown:0});
  const none=lineOfSight(c,mask({hidden:[2,6]}),a,b,32648);
  assert.deepEqual([none.state,none.unknown],['unknown',79]);
  // A gap in the ground leaves samples unknown; a roof behind them still blocks.
  assert.equal(lineOfSight(c,mask({hidden:[2]}),a,b,32648).state,'blocked');
  assert.throws(()=>lineOfSight(c,mask({hidden:[]}),a,[0,20,9],32648),/trùng nhau/);
});

test('SPEC 032 FR-011 · OBJ to GLB read back by glb(): quads, negative indices, limits',async()=>{
  const hook=registerHooks({resolve(name,ctx,next){return next(name==='./cloudLoad'?name+'.ts':name,ctx)}});
  const {objToGlb}=await import('../src/gis/objGlb.ts'),{glb}=await import('../src/gis/cloudMesh.ts');hook.deregister();
  // A unit cube: two quads with relative (negative) indices, one triangle with v/vt/vn references, comments and blank lines.
  const obj=['# cube','v 0 0 0','v 1 0 0','v 1 1 0','v 0 1 0','v 0 0 1','v 1 0 1','v 1 1 1','v 0 1 1','',
    'f -8 -7 -6 -5','f 5/1/1 6/2/1 7/3/1 8/4/1','vn 0 0 1','f 1//1 2//1 6//1'].join('\n');
  const bytes=objToGlb(obj),v=new DataView(bytes);
  const doc=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,v.getUint32(12,true))));
  assert.equal(doc.meshes.length,1);assert.equal(doc.buffers[0].uri,undefined);
  assert.equal(doc.accessors[1].count,15);assert.deepEqual([doc.accessors[0].min,doc.accessors[0].max],[[0,0,0],[1,1,1]]);
  const c=glb(v,100);
  assert.equal(c.count,8);assert.deepEqual([...c.points.subarray(18,21)],[1,1,1]);
  for(const [bad,reason] of [
    ['v 0 0 0\nv 1 0 0\nf 1 2 3','ngoài khoảng'],['v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 0','ngoài khoảng'],
    ['v 0 0 0\nv 1 0 0\nv 0 1 0\nf -4 1 2','ngoài khoảng'],['v 0 0 NaN\nv 1 0 0\nv 0 1 0\nf 1 2 3','Đỉnh OBJ'],
    ['v 0 0 1e39\nf 1 1 1','Đỉnh OBJ'],['v 0 0 0\nf 1 1','ít nhất 3'],['v 0 0 0','không có mặt'],['','rỗng'],
    ['v 0 0 0\nv 1 0 0\nv 0 1 0\n'+'f 1 2 3\n'.repeat(100001),'100 000 tam giác'],[' '.repeat(10*1024*1024+1),'10 MiB']
  ])assert.throws(()=>objToGlb(bad),new RegExp(reason),bad.slice(0,30));
  assert.doesNotThrow(()=>objToGlb('v 0 0 0\nv 1 0 0\nv 0 1 0\n'+'f 1 2 3\n'.repeat(100000)));
});
