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
