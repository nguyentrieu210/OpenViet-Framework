import test from 'node:test';
import assert from 'node:assert/strict';
import {expect} from '@playwright/test';
import {session} from './session.mjs';

async function studio(t){
  const {page,button,service}=await session(t);
  const rows=[];
  await page.route('**/cartography/designer',r=>{
    const req=r.request();
    if(req.method()==='GET')return r.fulfill({json:{items:rows}});
    assert.equal(req.headers()['x-openvietgis-csrf'],'csrf-local-gis-test');
    const entry={...req.postDataJSON(),id:crypto.randomUUID(),revision:1};rows.push(entry);
    return r.fulfill({json:entry,status:201});
  });
  await button('Dự án').click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  const dialog=page.locator('dialog.ovg-paper');
  await expect(dialog.getByText(/2 lớp vector/)).toBeVisible();
  const btn=name=>dialog.getByRole('button',{name,exact:true}),input=name=>dialog.getByLabel(name,{exact:true});
  return {page,dialog,btn,input,rows,service,preview:dialog.locator('.ovg-print-preview')};
}

test('OUTPUT-03 · linked north, graticule, labels and undo on the same frame',async t=>{
  const {btn,input,preview}=await studio(t);
  await btn('1 · Bản đồ').click();await input('Xoay khung').fill('37');
  await expect(preview.locator('g[transform*="rotate(-37)"]')).toHaveCount(1);
  await input('Lưới').check();await input('Lưới tọa độ').selectOption('4326');
  await expect(preview).toContainText('°');await expect(preview).toContainText('EPSG:3857');
  await expect(preview).toContainText('Điểm khảo sát');
  await btn('Hoàn tác').click();await expect(preview).not.toContainText('°');
  await btn('Làm lại').click();await expect(preview).toContainText('°');
});

test('OUTPUT-03 · filtered classes, atlas, polygon label and zoom follow the same display settings',async t=>{
  const {page,button,service}=await session(t);
  await page.route('**/cartography/designer',r=>r.fulfill({json:{items:[]}}));
  const dlg=page.locator('.ovg-layer-dialog');
  const tab=name=>dlg.getByRole('button',{name,exact:true}).click();
  const layers=page.locator('[data-tree-layer]');
  await layers.first().dblclick();
  await tab('Ký hiệu');
  await dlg.getByLabel('Kiểu ký hiệu').selectOption('category');
  await dlg.getByLabel('Màu nhóm Mốc A',{exact:true}).fill('#bf4411');
  await tab('Bộ lọc');
  await dlg.getByLabel('Trường lọc').selectOption('name');
  await dlg.getByLabel('Giá trị lọc').fill('Mốc A');
  await tab('Hiển thị');
  const min=dlg.getByLabel('Zoom tối thiểu',{exact:true});
  await min.press('Home');
  for(let j=0;j<9;j++)await min.press('ArrowRight');
  await tab('OK');
  await expect(page.locator('.ovg-layer-dock .ovg-class-legend small')).toHaveText(['1','0']);
  await expect(page.locator('.ovg-layer-dock .ovg-class-legend span')).toHaveText(['Mốc A','Mốc B']);
  await layers.last().dblclick();
  await tab('Nhãn');
  await dlg.getByLabel('Trường nhãn',{exact:true}).selectOption('name');
  await tab('OK');
  await button('Dự án').click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  const d=page.locator('dialog.ovg-paper'),preview=d.locator('.ovg-print-preview');
  const atlas=d.getByLabel('Lớp phủ atlas',{exact:true});
  await atlas.selectOption(service.layers[0].wire.id);
  await expect(preview.locator('circle[fill="#bf4411"]')).toHaveCount(1);
  await expect(preview).toContainText('Mốc A');
  await expect(preview).not.toContainText('Mốc B');
  await d.getByLabel('Tiêu đề atlas',{exact:true}).selectOption('name');
  await expect(preview).toContainText('Mốc A · 1/1');
  await atlas.selectOption(service.layers[1].wire.id);
  await expect(preview.locator('text[text-anchor="middle"]').filter({hasText:'Khu khảo sát'})).toHaveCount(1);
  await atlas.selectOption('');
  await d.getByRole('button',{name:'1 · Bản đồ',exact:true}).click();
  const scale=d.getByLabel('Mẫu số tỷ lệ');
  await scale.fill('20000000');await scale.blur();
  await expect(preview).not.toContainText('Điểm khảo sát');
  await scale.fill('10000');await scale.blur();
  await expect(preview).toContainText('Điểm khảo sát');
  await expect(preview).not.toContainText('Mốc B');
});

test('OUTPUT-03 · DOCK-09 thứ tự, tên riêng, bộ lọc tìm kiếm và atlas',async t=>{
  const {page,button,service}=await session(t);
  await page.route('**/cartography/designer',r=>r.fulfill({json:{items:[]}}));
  const layers=page.locator('[data-tree-layer]'),a='Trạm đo',b='Ranh giới';
  await button('Chủ đề bản đồ').click();await button('Vẽ trên '+b).click();
  await button('Chủ đề bản đồ').click();
  await layers.first().press('F2');
  const input=page.getByLabel('Tên hiển thị riêng',{exact:true});
  await input.fill(a);await input.press('Enter');
  await button('Xem').click();
  await page.getByRole('menuitem',{name:'Chú giải',exact:true}).click();
  const legend=page.locator('.ovg-legend'),labels=legend.locator(':scope > button > span');
  await expect(labels).toHaveText([b,a]);
  await legend.getByLabel('Thứ tự chú giải').selectOption('tree');
  await expect(labels).toHaveText([a,b]);
  await expect(layers.locator('strong')).toHaveText([a,b]);
  await button('Xem đối tượng lớp Điểm khảo sát').click();
  const panel=page.locator('.ovg-objects');
  await panel.getByLabel('Tìm đối tượng',{exact:true}).fill('Mốc B');
  const limit=panel.getByLabel('Chỉ hiện kết quả trên lớp này');
  const open=async()=>{
    await button('Dự án').click();
    await page.getByRole('menuitem',{name:'Bố cục in'}).click();
    await expect(page.locator('.ovg-print-preview')).toContainText(a);
  };
  const d=page.locator('dialog.ovg-paper'),preview=d.locator('.ovg-print-preview');
  const atlas=d.getByLabel('Lớp phủ atlas',{exact:true});
  await open();
  await expect(preview.locator('text').filter({hasText:/^(Trạm đo|Ranh giới)$/})).toHaveText([b,a]);
  await expect(preview.locator('g[stroke] circle')).toHaveCount(2);
  await page.keyboard.press('Escape');await expect(d).toHaveCount(0);
  await limit.check();await open();
  await expect(d).toContainText('Theo kết quả tìm kiếm');
  await expect(preview.locator('g[stroke] circle')).toHaveCount(1);
  await atlas.selectOption(service.layers[0].wire.id);
  await d.getByLabel('Tiêu đề atlas',{exact:true}).selectOption('name');
  await expect(preview).toContainText('Mốc B · 1/1');
  await page.keyboard.press('Escape');await expect(d).toHaveCount(0);
  await panel.getByLabel('Tìm đối tượng',{exact:true}).fill('zzz');
  await button('Dự án').click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  await expect(preview).toContainText(b);
  await expect(preview).not.toContainText(a);
  await expect(preview.locator('g[stroke] circle')).toHaveCount(0);
});

test('OUTPUT-03 · viền quy tắc trên vùng có họa tiết ở cây, bản in và chú giải',async t=>{
  const {page,button}=await session(t);
  await page.route('**/cartography/designer',r=>r.fulfill({json:{items:[]}}));
  await page.locator('[data-tree-layer]').last().dblclick();
  const dlg=page.locator('.ovg-layer-dialog');
  await dlg.getByRole('button',{name:'Ký hiệu',exact:true}).click();
  await dlg.getByLabel('Kiểu tô',{exact:true}).selectOption('diagonal-cross');
  await dlg.locator('summary').filter({hasText:'Ký hiệu theo quy tắc'}).click();
  await button('+ Quy tắc').click();
  await dlg.getByLabel('Viền',{exact:true}).fill('#ba3470');
  await button('Dùng quy tắc').click();
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  await expect(page.locator('.ovg-layer-dock .ovg-class-legend rect[stroke="#ba3470"]')).toHaveCount(1);
  await button('Dự án').click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  const preview=page.locator('.ovg-print-preview');
  await expect(preview.locator('rect[stroke="#ba3470"]')).toHaveCount(1);
  await expect(preview.locator('path[stroke="#ba3470"]')).toHaveCount(1);
  await expect(preview.locator('pattern')).toHaveCount(2);
});

test('OUTPUT-03 · collision priority follows the layer order for tied polygon labels',async t=>{
  const {page,button,service}=await session(t);
  const [first,second]=service.layers;
  first.wire.source.schema.geometry_family='Polygon';
  first.items=[{...structuredClone(second.items[0]),feature_id:'duplicate',attributes:{name:'Vùng trùng'}}];
  first.wire.source.feature_count=1;
  await page.reload();
  await page.route('**/cartography/designer',r=>r.fulfill({json:{items:[]}}));
  const layer=page.locator('[data-tree-layer]'),dlg=page.locator('.ovg-layer-dialog');
  async function label(index,prioritize=false){
    await layer.nth(index).dblclick();
    await dlg.getByRole('button',{name:'Nhãn',exact:true}).click();
    await dlg.getByLabel('Trường nhãn',{exact:true}).selectOption('name');
    if(prioritize)await dlg.getByLabel('Ưu tiên',{exact:true}).press('End');
    await dlg.getByRole('button',{name:'OK',exact:true}).click();
  }
  async function check(name){
    await button('Dự án').click();
    await page.getByRole('menuitem',{name:'Bố cục in'}).click();
    await expect(page.locator('.ovg-print-preview text[text-anchor="middle"]').filter({hasText:/^(Vùng trùng|Khu khảo sát)$/})).toHaveText([name]);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.ovg-paper')).toHaveCount(0);
  }
  await label(0);await label(1);
  await check('Vùng trùng');
  await label(1,true);
  await check('Khu khảo sát');
});

test('OUTPUT-03 · print labels respect selected features without dropping geometry',async t=>{
  const {page,button,service}=await session(t);
  service.layers[0].items[0].geometry.coordinates=[108.4415,11.9405];
  await page.reload();
  await page.route('**/cartography/designer',r=>r.fulfill({json:{items:[]}}));
  const dlg=page.locator('.ovg-layer-dialog');
  await page.locator('[data-tree-layer]').first().dblclick();
  await dlg.getByRole('button',{name:'Nhãn',exact:true}).click();
  await dlg.getByLabel('Trường nhãn',{exact:true}).selectOption('name');
  await dlg.getByLabel('Chỉ đối tượng đã chọn').check();
  await dlg.getByRole('button',{name:'OK',exact:true}).click();
  await page.getByTestId('gis-map-canvas').click();
  await expect(button('Xem đối tượng lớp Điểm khảo sát')).toHaveText('2/1');
  await button('Dự án').click();
  await page.getByRole('menuitem',{name:'Bố cục in'}).click();
  const preview=page.locator('.ovg-print-preview');
  await expect(preview.locator('g[stroke] circle')).toHaveCount(2);
  await expect(preview).toContainText('Mốc A');
  await expect(preview).not.toContainText('Mốc B');
});
