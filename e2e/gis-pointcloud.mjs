import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {expect} from '@playwright/test';
import {session} from './parity/session.mjs';

// LAS 1.2 format 1, 1 cm scale, GeoKey EPSG:32648. Rows: [x, y, z, class, intensity] relative to origin.
function las(rows,origin=[0,0,0]){
  const keys=Buffer.from(new Uint16Array([1,1,0,1,3072,0,1,32648]).buffer),offset=227+54+keys.length;
  const b=Buffer.alloc(offset+rows.length*28);
  b.write('LASF');b[24]=1;b[25]=2;b.writeUInt16LE(227,94);b.writeUInt32LE(offset,96);b.writeUInt32LE(1,100);
  b[104]=1;b.writeUInt16LE(28,105);b.writeUInt32LE(rows.length,107);
  for(let j=0;j<3;j++){b.writeDoubleLE(0.01,131+j*8);b.writeDoubleLE(origin[j],155+j*8)}
  b.write('LASF_Projection',229);b.writeUInt16LE(34735,245);b.writeUInt16LE(keys.length,247);keys.copy(b,281);
  rows.forEach(([x,y,z,cls,intensity],i)=>{
    const at=offset+i*28;
    [x,y,z].forEach((v,j)=>b.writeInt32LE(Math.round(v*100),at+j*4));
    b.writeUInt16LE(intensity,at+12);b[at+14]=1|1<<3;b[at+15]=cls;
  });
  return b;
}
async function open(t){
  const s=await session(t);
  await s.button('Xem').click();await s.page.getByRole('menuitem',{name:'Đám mây điểm và lưới'}).click();
  const input=s.page.getByLabel('Mở dữ liệu 3D');
  const panel=s.page.locator('.ovg-spatial-review').filter({has:input});
  const load=(name,buffer)=>input.setInputFiles({name,mimeType:'application/octet-stream',buffer});
  return {...s,panel,load,status:panel.locator('strong[role=status]')};
}

test('SPEC 032 SC-002 · ASPRS legend counts, hidden class, filters kept after Lọc vùng',async t=>{
  const {page,button,panel,load,status}=await open(t);
  const rows=[];
  for(let i=0;i<40;i++)rows.push([i,0,i/10,2,100+i]);
  for(let i=0;i<10;i++)rows.push([i,5,10+i,5,300]);
  for(let i=0;i<25;i++)rows.push([i,10,20,6,500+i]);
  for(let i=0;i<5;i++)rows.push([i,15,-1,9,50]);
  await load('four.las',las(rows));
  await expect(status).toHaveText('LAS · 80 hiển thị · 80 trong vùng / 80');
  await expect(panel).toContainText('EPSG:32648');
  await page.getByLabel('Tô màu điểm').selectOption('class');
  const legend=panel.locator('.ovg-cloud-legend label');
  await expect(legend).toHaveText(['2 · Mặt đất · 40','5 · Thực vật cao · 10','6 · Nhà, công trình · 25','9 · Mặt nước · 5']);
  await legend.filter({hasText:'6 · Nhà'}).getByRole('checkbox').uncheck();
  await expect(status).toContainText('55 hiển thị');
  // Inclusive ends: z 0–15 keeps ground and 6 vegetation points; intensity 120–300 keeps ground 120–139.
  await page.getByLabel('Độ cao nhỏ nhất').fill('0');await page.getByLabel('Độ cao lớn nhất').fill('15');
  await page.getByLabel('Cường độ nhỏ nhất').fill('120');await page.getByLabel('Cường độ lớn nhất').fill('300');
  await button('Áp dụng lọc').click();
  await expect(status).toContainText('26 hiển thị');
  await page.getByLabel('Vùng dữ liệu 3D').fill('0 0 30 20');await button('Lọc vùng').click();
  await expect(status).toHaveText('LAS · 17 hiển thị · 71 trong vùng / 80');
  await expect(legend).toHaveText(['2 · Mặt đất · 31','5 · Thực vật cao · 10','6 · Nhà, công trình · 25','9 · Mặt nước · 5']);
  await expect(legend.filter({hasText:'6 · Nhà'}).getByRole('checkbox')).not.toBeChecked();
  await page.getByLabel('Cường độ nhỏ nhất').fill('400');await button('Áp dụng lọc').click();
  await expect(panel.getByRole('alert')).toHaveText('Cường độ: giá trị nhỏ nhất lớn hơn lớn nhất.');
  await expect(status).toContainText('17 hiển thị');
});

// Ground strip along y=20, a 4 x 4 m roof at 8 m across it, observers A (0,20,2) and B (40,20,5); UTM 48N around 500000, 1200000.
const origin=[500000,1200000,0],rows=[];
for(let x=0;x<=40;x+=0.5)rows.push([x,20,0,2,100]);
for(let x=18;x<=22;x+=0.5)for(let y=18;y<=22;y+=0.5)rows.push([x,y,8,6,200]);
rows.push([0,20,2,1,300],[40,20,5,1,300]);
// Screen position of a point as CloudScene draws it at the reset view (yaw 0, pitch 0.62, zoom 1), in CSS pixels.
async function spot(canvas,[x,y,z]){
  const [w,h]=await canvas.evaluate(el=>[el.clientWidth,el.clientHeight]);
  const lo=[0,1,2].map(j=>Math.min(...rows.map(r=>r[j]))),hi=[0,1,2].map(j=>Math.max(...rows.map(r=>r[j])));
  const c=lo.map((v,j)=>(v+hi[j])/2),scale=.84*Math.min(w,h)/Math.hypot(...hi.map((v,j)=>v-lo[j]));
  return {x:w/2+scale*(x-c[0]),y:h/2-scale*((y-c[1])*Math.cos(.62)+(z-c[2])*Math.sin(.62))};
}
async function picked(t){
  const s=await open(t),canvas=s.panel.locator('canvas');
  await s.load('roof.las',las(rows,origin));
  await expect(s.status).toHaveText('LAS · 164 hiển thị · 164 trong vùng / 164');
  await s.panel.getByRole('checkbox',{name:'Chọn điểm',exact:true}).check();
  await canvas.click({position:{x:4,y:4}});
  await expect(s.panel.getByRole('alert')).toHaveText('Không trúng điểm nào trong 6 px.');
  await canvas.click({position:await spot(canvas,[0,20,2])});
  await canvas.click({position:await spot(canvas,[40,20,5])});
  await expect(s.panel.getByRole('alert')).toHaveCount(0);
  const legend=s.panel.locator('.ovg-cloud-legend label');
  return {...s,canvas,hide:code=>legend.filter({hasText:code+' · '}).getByRole('checkbox').uncheck()};
}

test('SPEC 032 SC-003 · picked points give SD, HD and ΔH to 0.01 m; profile CSV without hidden classes',async t=>{
  const {page,button,panel,hide}=await picked(t);
  await expect(panel.getByLabel('Kết quả đo')).toHaveText('2 điểm đã chọn · SD 40.112 m · HD 40.000 m · ΔH 3.000 m');
  await panel.getByLabel('Bề rộng hành lang').fill('0,05');await button('Mặt cắt').click();
  await expect(panel.getByRole('alert')).toHaveText('Bề rộng hành lang 0,1–1000 m.');
  await panel.getByLabel('Bề rộng hành lang').fill('2');await button('Mặt cắt').click();
  await expect(panel.getByRole('img',{name:'Mặt cắt 128 điểm'})).toBeVisible();
  await hide(6);
  await expect(panel.getByRole('img',{name:'Mặt cắt 83 điểm'})).toBeVisible();
  const [download]=await Promise.all([page.waitForEvent('download'),button('Tải CSV mặt cắt').click()]);
  assert.equal(download.suggestedFilename(),'mat-cat.csv');
  const [head,...lines]=(await readFile(await download.path(),'utf8')).trim().split('\n');
  assert.equal(head,'station_m,offset_m,height_m,classification,longitude,latitude');
  const table=lines.map(l=>l.split(',').map(Number));
  assert.equal(table.length,83);
  assert.ok(table.every((r,i)=>r[3]!==6&&Math.abs(r[1])<=1&&(!i||r[0]>=table[i-1][0])));
  assert.deepEqual([table[0][0],table.at(-1)[0]],[0,40]);
  assert.ok(table.every(r=>r[4]>104.99&&r[4]<105.01&&r[5]>10.8&&r[5]<10.9),lines[0]);
});

test('SPEC 032 SC-004 · line of sight blocked by the roof within 0.5 m, green then red; visible; unknown',async t=>{
  const {page,button,panel,canvas,hide}=await picked(t);
  await button('Tầm nhìn').click();
  const result=panel.getByLabel('Kết quả tầm nhìn');
  await expect(result).toContainText('Bị chắn tại lý trình');
  const station=Number((await result.textContent()).match(/lý trình ([\d.]+) m/)[1]);
  assert.ok(Math.abs(station-18)<=0.5,String(station));
  await expect(result).toContainText('độ cao 8.000');
  // The line is drawn over the points: sample it before the roof and after it.
  const a=await spot(canvas,[0,20,2]),b=await spot(canvas,[40,20,5]);
  const pixel=f=>canvas.evaluate((el,[x,y])=>[...el.getContext('2d').getImageData(Math.floor(x),Math.floor(y),1,1).data],
    [(a.x+(b.x-a.x)*f)*devicePixel,(a.y+(b.y-a.y)*f)*devicePixel]);
  const devicePixel=await page.evaluate(()=>devicePixelRatio);
  await expect.poll(async()=>{const [r,g]=await pixel(.25);return g>r+60}).toBe(true);
  await expect.poll(async()=>{const [r,g]=await pixel(.75);return r>g+60}).toBe(true);
  await hide(6);
  await expect(result).toHaveText('Thấy được');
  await expect.poll(async()=>{const [r,g]=await pixel(.75);return g>r+60}).toBe(true);
  await hide(2);
  await expect(result).toHaveText('Chưa xác định: 79/79 mẫu không có điểm');
  await expect.poll(async()=>{const [r,g,b]=await pixel(.5);return Math.abs(r-g)<20&&Math.abs(g-b)<20&&r>60}).toBe(true);
});

test('SPEC 032 SC-004 · OBJ with quads and negative indices opens; more than 100 000 triangles refused',async t=>{
  const {panel,load,status}=await open(t);
  const obj='v 0 0 0\nv 2 0 0\nv 2 3 0\nv 0 3 0\nv 0 0 4\nv 2 3 4\nf -6 -5 -4 -3\nf 1/1 2/2 5/3\nf 3//1 4//1 6//1\n';
  await load('model.obj',Buffer.from(obj));
  await expect(status).toHaveText('OBJ → GLB · tọa độ cục bộ · 6 hiển thị · 6 trong vùng / 6');
  await expect(panel).toContainText('Z 0.00 – 4.00');
  await load('big.obj',Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\n'+'f 1 2 3\n'.repeat(100001)));
  await expect(panel.getByRole('alert')).toHaveText('OBJ vượt quá 100 000 tam giác.');
});
