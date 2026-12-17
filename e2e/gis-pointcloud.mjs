import test from 'node:test';
import {expect} from '@playwright/test';
import {session} from './parity/session.mjs';

// LAS 1.2 format 1, 1 cm scale, GeoKey EPSG:32648. Rows: [x, y, z, class, intensity].
function las(rows){
  const keys=Buffer.from(new Uint16Array([1,1,0,1,3072,0,1,32648]).buffer),offset=227+54+keys.length;
  const b=Buffer.alloc(offset+rows.length*28);
  b.write('LASF');b[24]=1;b[25]=2;b.writeUInt16LE(227,94);b.writeUInt32LE(offset,96);b.writeUInt32LE(1,100);
  b[104]=1;b.writeUInt16LE(28,105);b.writeUInt32LE(rows.length,107);
  for(let j=0;j<3;j++)b.writeDoubleLE(0.01,131+j*8);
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
