import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { mockGis } from './gis-fixtures.mjs';

const { chromium, expect } = createRequire(import.meta.url)('@playwright/test');
const dist = new URL('../apps/web/dist-gis/', import.meta.url);
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const file = /^\/assets\/[\w.-]+$/.test(path) ? path.slice(1) : 'index.html';
  try {
    const data = await readFile(new URL(file, dist));
    res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' :
      file.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8');
    res.end(data);
  } catch { res.writeHead(404).end(); }
});
const browser = await chromium.launch();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const page = await browser.newPage({ viewport: {width: 1360, height: 850} });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.setDefaultTimeout(5000);
const fixture = await mockGis(page);
// A Rust changeset replaces the entire attribute object. These distinct server
// values must survive a single-field edit, including a reverted input.
const pointLayer = fixture.layers[0];
const pointSchema = pointLayer.wire.source.schema;
const extra = { empty: '', spaces: '   ', absent: null, code: '', approved: false, amount: '1234567890123456.78' };
pointSchema.fields = [...pointSchema.fields, ...[
  ['empty', 'Chuỗi rỗng', 'text'], ['spaces', 'Khoảng trắng', 'text'],
  ['absent', 'Ghi chú', 'text'], ['code', 'Mã cũ', 'text'],
  ['approved', 'Đã duyệt', 'boolean'], ['amount', 'Diện tích', 'decimal'],
].map(([field_id, name, type], i) => ({ field_id, name, type, nullable: field_id !== 'code', ordinal: i + 1 }))];
for (const item of pointLayer.items) Object.assign(item.attributes, extra);
const button = name => page.getByRole('button', { name, exact: true });
const click = name => button(name).click();
const base = 'http://127.0.0.1:' + server.address().port;
const route = base + '/app/organizations/' + fixture.projects[0].organization_id +
  '/projects/' + fixture.projects[0].id + '/map';
try {
  await page.goto(base + '/app');
  await expect(page).toHaveURL(route);
  await expect(page.getByTestId('gis-map-canvas')).toBeVisible();
  const shell = page.locator('.shell.ovf-workbench');
  await expect(shell).toHaveCount(1);
  await expect(shell.locator('.ovf-dockview')).toHaveCount(1);
  await expect(shell.locator('.ovf-dockview .ovf-dockview')).toHaveCount(0);
  for (const selector of ['.topbar', '.wb-activity', '#workbench-nav', '#workbench-main', '.statusbar']) {
    await expect(shell.locator(selector)).toBeVisible();
  }
  await expect(shell.locator('#workbench-main [role="toolbar"]').getByLabel('Dự án', {exact:true})).toBeVisible();
  await expect(page.locator('.gis-top, .gis-rail, .gis-bottom')).toHaveCount(0);
  const mapTool=page.getByRole('toolbar',{name:'Công cụ bản đồ'});
  const canvas=page.getByTestId('gis-map-canvas');
  await expect(button('Mốc A')).toBeVisible();
  await expect(mapTool).toBeVisible();
  await click('Vừa lớp hiện tại');
  await click('Chọn hình chữ nhật');
  const rect=await canvas.boundingBox();
  await page.mouse.move(rect.x+5,rect.y+5);
  await page.mouse.down();
  await page.mouse.move(rect.x+rect.width-5,rect.y+rect.height-5,{steps:6});
  await page.mouse.up();
  await expect(page.locator('.ovg-picked option:not(:disabled)')).toHaveCount(2);
  await click('Vừa vùng chọn');
  await click('Bỏ chọn');
  await click('Đo khoảng cách');
  await canvas.click({position:{x:101,y:102}});
  await canvas.click({position:{x:203,y:204}});
  await expect(page.getByTestId('gis-measurement')).toContainText('≈');
  await click('Chọn đối tượng');
  await page.reload();
  await expect(button('Mốc A')).toBeVisible();
  console.log('PASS shared project toolbar, rectangle, zoom to selection, measure');
  // Saved map and immutable history are distinct from edits to a feature.
  const doc=page.getByRole('region',{name:'Cấu hình bản đồ dự án'});
  const angle=page.getByLabel('Góc xoay bản đồ');
  const border=page.getByLabel('Hiển thị Ranh giới');
  await click('Tùy chọn bản đồ');
  // Before the first save, reloading restores the catalog defaults.
  await border.uncheck();
  page.once('dialog',dialog=>dialog.accept());
  await click('Tải lại cấu hình');
  await expect(border).toBeChecked();
  await angle.fill('29.5');
  await angle.press('Enter');
  await click('Lấy góc nhìn');
  await border.uncheck();
  await click('Đưa lớp xuống');
  await page.getByLabel('Màu Điểm khảo sát').fill('#c4457d');
  fixture.loseReceipt=true;
  await click('Lưu bản đồ');
  await expect(doc).toContainText('Đã lưu bản đồ · v1');
  expect(fixture.history).toHaveLength(1);
  expect(fixture.writes).toHaveLength(0);
  expect(fixture.history[0].after_configuration.default_viewpoint.bearing).toEqual(29.5);
  await page.reload();
  await expect(button('Mốc A')).toBeVisible();
  await expect(border).not.toBeChecked();
  await expect(page.getByLabel('Màu Điểm khảo sát')).toHaveValue('#c4457d');
  await expect(angle).toHaveValue('29.5');
  await expect(page.locator('.gis-layer strong').first()).toHaveText('Ranh giới');
  await border.check();
  await click('Lưu bản đồ');
  await expect(doc).toContainText('Đã lưu bản đồ · v2');
  await click('Lịch sử bản đồ');
  await expect(button('Áp dụng phiên bản 1')).toBeVisible();
  page.once('dialog', dialog=>dialog.accept());
  await click('Áp dụng phiên bản 1');
  await expect(border).not.toBeChecked();
  expect(fixture.history).toHaveLength(2);
  fixture.mapConflict=true;
  await click('Lưu bản đồ');
  await expect(doc.getByRole('alert')).toContainText('Bản nháp được giữ lại');
  await expect(border).not.toBeChecked();
  await expect(button('Lưu bản đồ')).toBeDisabled();
  fixture.mapConflict=false;
  page.once('dialog',dialog=>dialog.accept());
  await click('Tải lại cấu hình');
  await expect(border).toBeChecked();
  await click('Lịch sử bản đồ');
  await click('Tùy chọn bản đồ');
  await click('Bỏ góc nhìn');
  await click('Mốc A');
  await click('Đưa lớp lên');
  await click('Lưu bản đồ');
  await expect(doc).toContainText('Đã lưu bản đồ · v3');
  expect(fixture.history[0].after_configuration.default_viewpoint).toEqual(null);
  await page.reload();
  await expect(button('Mốc A')).toBeVisible();
  console.log('PASS shared configuration, lost receipt, visibility, order, camera, immutable history and preserved conflict draft');
  await click('Thu gọn thanh điều hướng');
  await click('Mở thanh điều hướng');
  await click('Mốc A');
  await expect(button('Sửa thuộc tính')).toBeVisible();
  await click('Phóng to');
  await click('Vừa bản đồ');
  if (process.env.GIS_SCREENSHOT) await page.screenshot({ path: process.env.GIS_SCREENSHOT });
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('listbox', { name: 'Danh sách lệnh' })).toBeVisible();
  await page.keyboard.press('Escape');
  await click('Bảng dữ liệu');
  const table = page.getByRole('table');
  await expect(table.getByRole('row')).toHaveCount(3);
  const search = page.getByLabel('Tìm đối tượng').first();
  await search.fill('moc b');
  await expect(table.getByRole('row')).toHaveCount(2);
  await expect(table).toContainText('Mốc B');
  const column = page.getByLabel('Tìm theo thuộc tính').first();
  await column.selectOption('amount');
  await expect(table.getByRole('row')).toHaveCount(1);
  await column.selectOption('name');
  await expect(table.getByRole('row')).toHaveCount(2);
  await page.getByLabel('Chỉ hiện kết quả trên lớp này').first().check();
  await search.press('Escape');
  await expect(table.getByRole('row')).toHaveCount(3);
  await click('Bản đồ');
  await click('Sửa hình học');
  await click('Nhập tọa độ');
  await page.getByLabel('Kinh độ').fill('108.437');
  await page.getByRole('button', { name: /Đổi đỉnh|Dùng điểm/ }).click();
  await click('Áp dụng');
  await click('Lưu thay đổi');
  await expect(button('Sửa thuộc tính')).toBeVisible();
  expect(fixture.writes[0].operations[0].geometry.coordinates[0]).toBeCloseTo(108.437, 5);
  await click('Sửa thuộc tính');
  const name = page.getByLabel(/^Tên/);
  await name.fill('Mốc AA');
  await click('Cài đặt giao diện');
  await expect(button('Đặt lại bố cục')).toBeDisabled();
  await page.getByRole('radio', {name:'Tối'}).check();
  await expect(shell).toHaveAttribute('data-theme', 'dark');
  await page.keyboard.press('Escape');
  await expect(name).toHaveValue('Mốc AA');
  await click('Cài đặt giao diện');
  await page.getByRole('radio', {name:'Sáng'}).check();
  await page.keyboard.press('Escape');
  await page.getByLabel('Chuỗi rỗng').fill('tạm');
  await page.getByLabel('Chuỗi rỗng').clear();
  await click('Lưu thay đổi');
  await click('Mốc AA');
  expect(fixture.writes[1].operations[0].properties).toEqual({ name: 'Mốc AA', ...extra });
  expect(pointLayer.items[0].attributes).toEqual({ name: 'Mốc AA', ...extra });
  await click('Thêm đối tượng');
  await click('Nhập tọa độ');
  await page.getByLabel('Kinh độ').fill('108.44');
  await page.getByLabel('Vĩ độ').fill('11.941');
  await click('Dùng điểm');
  await click('Áp dụng');
  await name.fill('Mốc C');
  await page.getByLabel(/^Mã cũ/).fill('C');
  await page.getByLabel('Khoảng trắng').fill('  ');
  await click('Lưu thay đổi');
  await click('Mốc C');
  expect(fixture.writes[2].operations[0].properties).toEqual({
    name: 'Mốc C', code: 'C', empty: null, spaces: '  ', absent: null, approved: null, amount: null,
  });
  await click('Xóa');
  await click('Xác nhận xóa');
  await expect(button('Mốc C')).toHaveCount(0);
  await click('Mốc B');
  await click('Sửa thuộc tính');
  fixture.conflict = true;
  await name.fill('Không ghi đè');
  await click('Lưu thay đổi');
  page.once('dialog', dialog => dialog.accept());
  await click('Tải lại dữ liệu');
  await expect(button('Mốc B')).toBeVisible();
  expect(fixture.writes.map(w => w.operations[0].op_type)).toEqual(['update', 'update', 'create', 'delete']);
  const log=page.locator('.ovg-journal');
  let attempts=0;
  const source=pointLayer.wire.source;
  const last={organization_id:pointLayer.wire.organization_id,project_id:pointLayer.wire.project_id,
    source_id:source.id,id:'00000000-0000-4000-8000-000000000104',operation_id:fixture.writes.at(-1).operation_id,
    status:'committed',base_content_revision:'b'.repeat(64),resulting_content_revision:source.content_revision,
    created_at:'2026-12-15T08:00:00Z',operation_count:1,summary:'Xóa đối tượng',actor_display_snapshot:'An',
    reverted_from_changeset_id:null,operations:[]};
  await page.route('**/sources/*/changesets?limit=200',r=>r.fulfill({json:{items:[last]}}));
  await page.route('**/changesets/'+last.id,r=>r.fulfill({json:{...last,operations:[
    {ordinal:0,feature_id:'marker_c',op_type:'delete',before_properties:fixture.writes[2].operations[0].properties,
      after_properties:null,before_geometry:fixture.writes[2].operations[0].geometry,after_geometry:null}
  ]}}));
  await page.route('**/changesets/'+last.id+'/revert',r=>{
    attempts++;
    return r.fulfill({status:409,json:{code:'STALE_CONTENT_REVISION'}});
  });
  await click('Lịch sử chỉnh sửa lớp');
  await expect(log.locator('table')).toContainText('Mốc C');
  await log.getByText('Hình học · EPSG:4326').click();
  await expect(log.locator('pre').first()).toContainText('108.44');
  await log.getByRole('button',{name:'Hoàn tác',exact:true}).click();
  await log.getByRole('button',{name:'Hủy',exact:true}).click();
  expect(attempts).toBe(0);
  await log.getByRole('button',{name:'Hoàn tác',exact:true}).click();
  await click('Xác nhận hoàn tác');
  await expect(log.getByRole('alert')).toContainText('đã thay đổi');
  await click('Tải lại lớp');
  await expect(log).toHaveCount(0);
  expect(attempts).toBe(1);
  await click('Dự án mới');
  await page.getByLabel('Tên dự án').fill('Đo đạc mới');
  await click('Tạo dự án');
  await expect(page.getByLabel('Dự án', {exact: true})).toHaveValue(/2001$/);
  await click('Lớp mới');
  await page.getByLabel('Tên lớp').fill('Điểm mốc mới');
  await click('Tạo lớp');
  await expect(page.getByTitle('Điểm mốc mới', {exact:true})).toBeVisible();
  // Finish the background polygon request while typing a point on the first layer.
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/layers/*000005/features?*', async request => {
    await pending;
    await request.fallback();
  }, { times: 1 });
  await page.goto(route);
  await click('Mốc B');
  await click('Thêm đối tượng');
  await click('Nhập tọa độ');
  await page.getByLabel('Kinh độ').fill('108.443');
  await expect(page.getByText('Đang tải bản đồ…', {exact:true})).toBeVisible();
  release();
  await expect(page.getByText('Đang chỉnh sửa', {exact:true})).toBeVisible();
  await expect(page.getByLabel('Kinh độ')).toHaveValue('108.443');
  await click('Hủy thao tác');
  fixture.readOnly = true;
  await page.goto(route);
  await click('Mốc B');
  await expect(button('Sửa thuộc tính')).toHaveCount(0);
  await expect(button('Lưu bản đồ')).toHaveCount(0);
  await click('Lịch sử chỉnh sửa lớp');
  await expect(log).toContainText('Chỉ xem lịch sử');
  await expect(log.getByRole('button',{name:'Hoàn tác',exact:true})).toHaveCount(0);
  await click('Đóng lịch sử');
  console.log('PASS edit history detail, conflict guard and read-only view');
  await page.setViewportSize({width: 390, height: 844});
  const mapWidth = async () => (await page.getByTestId('gis-map-canvas').boundingBox())?.width ?? 0;
  await click('Menu điều hướng');
  await click('Bản đồ');
  await expect.poll(mapWidth).toBeGreaterThan(350);
  await page.reload();
  await click('Menu điều hướng');
  await click('Bản đồ');
  await expect(button('Menu điều hướng')).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(mapWidth).toBeGreaterThan(350);
  if (process.env.GIS_MOBILE_SCREENSHOT) await page.screenshot({path: process.env.GIS_MOBILE_SCREENSHOT});
  await expect(page.getByTestId('gis-map-canvas')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({width:1360,height:850});
  await page.reload();
  await expect(page.getByTestId('gis-map-canvas')).toBeVisible();
  await expect(button('Mốc B')).toBeVisible();
  await expect(shell.locator('.gis-inspect')).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  await page.goto(route.replace('000002/map','000099/map'));
  await expect(page.getByRole('status')).toContainText('không tồn tại');
  await expect(page.getByTestId('gis-map-canvas')).toHaveCount(0);
  await page.goto(route);
  await page.locator('.session-pill').click();
  await click('Đăng xuất');
  await expect(page.getByRole('link', { name: /OpenViet ID/ })).toBeVisible();
  expect(errors).toEqual([]);
  console.log('PASS GIS Workbench Chromium — deep link, map, CRUD, conflict, project and layer creation, reader, mobile, invalid scope, logout');
} catch (error) {
  console.error(errors, (await page.locator('body').innerText()).slice(-1000));
  throw error;
} finally {
  await browser.close();
  server.close();
}
