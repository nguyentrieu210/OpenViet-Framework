import { expect, test } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { loginToWorkbench } from "./helpers.mjs";
const TOKEN = process.env.OVF_E2E_TOKEN || "";
const tenant = TOKEN ? JSON.parse(Buffer.from(TOKEN.split(".")[1], "base64url").toString()).tenant_id : "";
const suffix = Date.now().toString(36);
const doctype = "QAView" + suffix;
const label = "QA Views " + suffix;
const month = new Date().toISOString().slice(0, 7);
const previous = new Date(month + "-01T00:00:00Z"); previous.setUTCMonth(previous.getUTCMonth() - 1);
const before = previous.toISOString().slice(0, 7);
const headers = { Authorization: "Bearer " + TOKEN };
async function api(request, method, path, data) {
  const response = await request.fetch(path, { method, headers, ...(data === undefined ? {} : { data }) });
  const text = await response.text();
  expect(response.ok(), method + " " + path + ": " + response.status() + " " + text.slice(0, 500)).toBeTruthy();
  return text ? JSON.parse(text) : null;
}
async function openDoc(page) {
  await page.keyboard.press("Control+k");
  const palette = page.locator("dialog.command-dialog:not(.session-dialog)");
  await palette.locator("input").fill(label);
  await palette.getByRole("option").filter({ hasText: label }).first().click();
}
test.describe("Published CMS and configured views", () => {
  test.describe.configure({ mode: "serial", timeout: 120000 });
  test.beforeAll(async ({ request }) => {
    test.skip(!TOKEN, "Requires disposable authenticated QA tenant");
    await api(request, "POST", "/api/custom-doctypes", { name: doctype, label, version: 1, title_field: "title", naming_series: "VIEW-.####", fields: [
      { name: "code", label: "Code", field_type: "text", required: true, unique: true },
      { name: "title", label: "Title", field_type: "text", required: true, in_list_view: true },
      { name: "start", label: "Start", field_type: "date" }, { name: "end", label: "End", field_type: "date" },
      { name: "stage", label: "Stage", field_type: "select", options: ["Open", "Done"] },
      { name: "progress", label: "Progress", field_type: "integer" },
      { name: "parent", label: "Parent", field_type: "link", target_doctype: doctype },
      { name: "note", label: "Ghi chú", field_type: "textarea" },
    ] });
    const root = await api(request, "POST", "/api/docs/custom/" + doctype, { data: { code: "ROOT", title: "Root " + suffix, start: month + "-01", end: month + "-02", stage: "Open", progress: 50, note: "Đặng Nguyễn · dữ liệu tiếng Việt\n".repeat(180) } });
    expect(root.doc_no).toBeTruthy();
    const rows = Array.from({ length: 102 }, (_, index) => ({ code: "ROW" + index, title: "Seed " + suffix + " " + index, start: month + "-10", end: month + "-12", stage: "Open", parent: index === 100 ? root.id : index === 101 ? root.doc_no : "ROOT" }));
    rows.push({ code: "SPAN", title: "Prior month span " + suffix, start: before + "-28", end: month + "-03", stage: "Open" });
    rows.push({ code: "UNSCHEDULED", title: "Unscheduled " + suffix, stage: "Open" });
    const imported = await api(request, "POST", "/api/docs/custom/" + doctype + "/import/apply", { batch_id: randomUUID(), rows });
    expect(imported.applied_rows).toBe(104);
    for (const kind of ["kanban", "gantt", "tree"]) {
      await api(request, "PUT", "/api/site-content/doctype_view/qa-" + kind + "-" + suffix, { expected_version: null, publish: true, payload: {
        title: kind + " " + suffix, app: "custom", doctype, view: kind, title_field: "title", start_field: "start", end_field: "end", status_field: "stage", parent_field: "parent", identity_field: "code", progress_field: "progress", timezone: "Asia/Ho_Chi_Minh",
      } });
    }
  });
  test("theme, menu, nested visual page and blog publish actual public routes", async ({ page, request, browser }) => {
    const themes = await api(request, "GET", "/api/site-content/theme");
    await api(request, "PUT", "/api/site-content/theme/main", { expected_version: themes.find(row => row.key === "main")?.version ?? null, publish: true, payload: { title: "QA Theme " + suffix, brand_name: "Brand old " + suffix, primary_color: "#254f8d", background_color: "#ffffff", text_color: "#172b3a", font: "sans", max_width: "wide", home_slug: "qa-visual-" + suffix } });
    const menus = await api(request, "GET", "/api/site-content/menu");
    await api(request, "PUT", "/api/site-content/menu/main", { expected_version: menus.find(row => row.key === "main")?.version ?? null, publish: true, payload: { title: "QA Menu " + suffix, items: [{ label: "Tin tức " + suffix, url: "/blog/" + tenant, children: [] }] } });
    await loginToWorkbench(page, TOKEN); await page.goto("/website");
    await page.getByRole("tab", { name: "Giao diện", exact: true }).click();
    await page.locator(".ovf-site-content-list").getByRole("button").filter({ hasText: "QA Theme " + suffix }).click();
    // The editor focuses the first enabled input on the next animation frame.
    await expect(page.getByLabel("Tiêu đề",{exact:true})).toBeFocused();
    const brand=page.getByLabel("Tên thương hiệu", { exact: true });
    await expect(brand).toHaveValue("Brand old " + suffix);
    await brand.fill("Brand new " + suffix);
    await expect(page.locator(".ovf-theme-sample h2")).toHaveText("Brand new " + suffix);
    await page.getByRole("button", { name: "Lưu bản nháp", exact: true }).click();
    await expect(page.locator(".ovf-site-success")).toContainText("Đã lưu bản nháp");
    expect((await (await request.get("/api/public/" + tenant + "/site")).json()).theme.payload.brand_name).toBe("Brand old " + suffix);
    await page.getByRole("button", { name: "Xuất bản", exact: true }).click();
    await expect(page.locator(".ovf-site-success")).toContainText("Đã xuất bản");
    expect((await (await request.get("/api/public/" + tenant + "/site")).json()).theme.payload.brand_name).toBe("Brand new " + suffix);
    await page.getByRole("tab", { name: "Trang website", exact: true }).click();
    await page.getByRole("button", { name: "Tạo mới", exact: true }).click();
    await page.getByLabel("Đường dẫn / mã", { exact: true }).fill("qa-visual-" + suffix);
    await page.getByLabel("Tiêu đề", { exact: true }).fill("Visual page " + suffix);
    await page.getByLabel("Loại khối mới", { exact: true }).selectOption("section");
    await page.getByRole("button", { name: "Thêm khối", exact: true }).click();
    await page.getByLabel("Nội dung khối 3.1.1", { exact: true }).fill("Left column " + suffix);
    await page.getByLabel("Nội dung khối 3.2.1", { exact: true }).fill("<script>window.cmsUnsafe=true</script>");
    await page.getByRole("button", { name: "Xuất bản", exact: true }).click();
    await expect(page.locator(".ovf-site-success")).toContainText("Đã xuất bản");
    const publicPage = await browser.newPage({ baseURL: process.env.OVF_E2E_BASE_URL || "http://127.0.0.1:4173" });
    await publicPage.goto("/site/" + tenant + "/qa-visual-" + suffix);
    await expect(publicPage.locator(".ovf-published-brand")).toHaveText("Brand new " + suffix);
    await expect(publicPage.getByRole("link", { name: "Tin tức " + suffix })).toBeVisible();
    await expect(publicPage.locator(".ovf-site-columns")).toContainText("Left column " + suffix);
    await expect(publicPage.getByText("<script>window.cmsUnsafe=true</script>", { exact: true })).toBeVisible();
    expect(await publicPage.evaluate(() => window.cmsUnsafe)).toBeUndefined();
    expect(await publicPage.locator(".ovf-published-site").evaluate(node => getComputedStyle(node).getPropertyValue("--site-primary").trim())).toBe("#254f8d");
    await page.getByRole("tab", { name: "Bài viết", exact: true }).click();
    await page.getByLabel("Đường dẫn / mã", { exact: true }).fill("qa-post-" + suffix);
    await page.getByLabel("Tiêu đề", { exact: true }).fill("Post " + suffix);
    await page.getByLabel("Tác giả", { exact: true }).fill("QA Publisher");
    await page.getByRole("button", { name: "Lưu bản nháp", exact: true }).click();
    await expect(page.locator(".ovf-site-success")).toContainText("Đã lưu bản nháp");
    expect((await request.get("/api/public/" + tenant + "/blog/qa-post-" + suffix)).status()).toBe(404);
    await page.getByRole("button", { name: "Xuất bản", exact: true }).click();
    await expect(page.locator(".ovf-site-success")).toContainText("Đã xuất bản");
    await publicPage.goto("/blog/" + tenant);
    await expect(publicPage.getByRole("link", { name: "Post " + suffix, exact: true })).toBeVisible();
    await publicPage.getByRole("link", { name: "Post " + suffix, exact: true }).click();
    await expect(publicPage.getByRole("heading", { name: "Post " + suffix, exact: true })).toBeVisible();
    await expect(publicPage.getByText("Nội dung bài viết.", { exact: true })).toBeVisible();
    await publicPage.close();
  });
  test("calendar pages all rows, Kanban persists, Gantt/tree open record and server creates PDF", async ({ page, request }) => {
    await loginToWorkbench(page, TOKEN); await openDoc(page);
    await page.getByRole("button",{name:"Thao tác khác",exact:true}).click();
    await page.getByRole("button",{name:"Cấu hình chế độ xem",exact:true}).click();
    await page.locator(".wb-view-editor summary").click();
    await page.getByLabel("Mã cấu hình", { exact: true }).fill("qa-calendar-" + suffix);
    await page.locator(".wb-view-editor").getByLabel("Tên chế độ xem", { exact: true }).fill("Calendar " + suffix);
    await page.locator(".wb-view-editor").getByRole("combobox", { name: "Trường tiêu đề", exact: true }).selectOption("title");
    await page.locator(".wb-view-editor").getByRole("combobox", { name: "Ngày bắt đầu", exact: true }).selectOption("start");
    await page.locator(".wb-view-editor").getByRole("combobox", { name: "Ngày kết thúc", exact: true }).selectOption("end");
    await page.getByRole("button", { name: "Lưu và xuất bản chế độ xem", exact: true }).click();
    await expect(page.getByLabel("Kiểu hiển thị", { exact: true })).toHaveValue("qa-calendar-" + suffix);
    await expect(page.locator(".wb-view-count")).toContainText("105 bản ghi");
    await expect(page.locator(".wb-calendar-day").filter({ has: page.locator('time[datetime="' + month + '-01"]') }).getByRole("button", { name: "Prior month span " + suffix, exact: true })).toBeVisible();
    await expect(page.locator('.wb-calendar-day[aria-label="' + month + '-10"]').getByRole("button", { name: "Seed " + suffix + " 101", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Unscheduled " + suffix, exact: true })).toBeVisible();
    await page.getByLabel("Kiểu hiển thị", { exact: true }).selectOption("qa-kanban-" + suffix);
    await expect(page.locator(".wb-kanban-column").filter({ has: page.getByRole("heading", { name: /^Open/ }) }).getByRole("button", { name: "Root " + suffix, exact: true })).toBeVisible();
    await page.getByLabel("Chuyển cột Root " + suffix, { exact: true }).selectOption("Done");
    await expect(page.locator('.wb-kanban-column[aria-label="Cột Done"]').getByRole("button", { name: "Root " + suffix, exact: true })).toBeVisible();
    const root = (await api(request, "GET", "/api/docs/custom/" + doctype + "?q=" + encodeURIComponent("Root " + suffix))).items[0];
    expect(root.data.stage).toBe("Done");
    await page.getByLabel("Kiểu hiển thị", { exact: true }).selectOption("qa-gantt-" + suffix);
    await expect(page.locator(".wb-gantt-row").getByRole("button", { name: "Root " + suffix, exact: true })).toBeVisible();
    await page.getByLabel("Kiểu hiển thị", { exact: true }).selectOption("qa-tree-" + suffix);
    const branches = page.locator(".wb-record-tree details").filter({ has: page.getByRole("button", { name: "Root " + suffix, exact: true }) });
    await expect(branches.getByRole("button", { name: "Seed " + suffix + " 100", exact: true })).toBeVisible();
    await expect(branches.getByRole("button", { name: "Seed " + suffix + " 101", exact: true })).toBeVisible();
    await page.locator(".wb-record-tree").getByRole("button", { name: "Root " + suffix, exact: true }).click();
    await page.getByRole("button", { name: "In chứng từ", exact: true }).click();
    const dialog = page.locator("dialog.wb-print-dialog");
    await expect(dialog).toBeVisible();
    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Tải PDF từ máy chủ", exact: true }).click();
    const file = await download; const stream = await file.createReadStream(); const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    const bytes = Buffer.concat(chunks); expect(bytes.subarray(0, 4).toString()).toBe("%PDF"); expect(bytes.length).toBeGreaterThan(10000);
    expect(file.suggestedFilename()).toMatch(/\.pdf$/);
    const stale = await request.post("/api/docs/custom/" + doctype + "/" + root.id + "/print.pdf", { headers, data: { expected_version: -1 } });
    expect(stale.status()).toBe(409);
    await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
  });
});

// This flow needs the provisioned package, not the serial CMS and view fixtures.
test.describe("Signed Marketplace applications", () => {
  test("public signed package downloads, installs actual metadata app and preserves data when disabled", async ({ page, request, browser }) => {
    test.skip(!TOKEN, "Requires disposable authenticated QA tenant");
    test.setTimeout(120000);
    const appId = process.env.OVF_E2E_MARKETPLACE_APP || "qa_market_notes";
    const catalog = await (await request.get("/api/marketplace/catalog")).json();
    const app = catalog.find(item => item.app_id === appId);
    expect(app, "Run e2e/provision-marketplace-fixture.mjs and configure API before this suite").toBeTruthy();
    const response = await request.get("/api/marketplace/packages/" + appId + "/" + app.version);
    expect(response.ok()).toBeTruthy();
    const envelope = await response.json(); const payload = Buffer.from(envelope.payload_base64, "base64");
    expect(createHash("sha256").update(payload).digest("hex")).toBe(app.digest);
    expect(JSON.parse(payload.toString()).app.id).toBe(appId);
    const publicPage = await browser.newPage({ baseURL: process.env.OVF_E2E_BASE_URL || "http://127.0.0.1:4173" });
    await publicPage.goto("/");
    await publicPage.getByRole("button", { name: "Sáng", exact: true }).click();
    await publicPage.getByRole("searchbox", { name: "Tìm ứng dụng" }).fill(app.title);
    await publicPage.getByRole("button", { name: "Chi tiết " + app.title, exact: true }).click();
    await expect(publicPage.getByRole("heading", { name: app.title, exact: true })).toBeVisible(); await publicPage.close();
    const installed = (await api(request, "GET", "/api/marketplace/status")).installed.find(row => row.app_id === appId);
    if (installed?.enabled) await api(request, "DELETE", "/api/admin/apps/" + appId);
    await loginToWorkbench(page, TOKEN); await page.goto("/marketplace");
    const card = page.locator(".ovf-package-card").filter({ has: page.getByRole("heading", { name: app.title, exact: true }) });
    await expect(card).toBeVisible();
    expect((await request.get("/api/docs/" + appId + "/Note", { headers })).status()).toBe(403);
    const bypass = await request.post("/api/admin/apps", { headers, data: { app_id: appId, enabled: true, settings: {} } }); expect(bypass.ok()).toBe(false);
    await card.getByRole("button", { name: "Kiểm tra điều kiện cài đặt", exact: true }).click();
    await expect(card.getByRole("status")).toContainText("Chưa đủ điều kiện cài đặt");
    const consent = card.getByRole("checkbox");
    await consent.check();
    await card.getByRole("button", { name: "Kiểm tra điều kiện cài đặt", exact: true }).click();
    await expect(card.getByRole("status")).toContainText("Đủ điều kiện cài đặt");
    expect((await request.get("/api/docs/" + appId + "/Note", { headers })).status()).toBe(403);
    await card.getByRole("button", { name: /Cài ứng dụng|Bật ứng dụng|Cập nhật phiên bản/ }).click();
    await expect(page.locator(".ovf-site-success")).toContainText("Đã cài phiên bản");
    const tenantApps = await api(request, "GET", "/api/apps");
    expect(tenantApps.find(candidate => candidate.id === appId)?.version).toBe(app.version);
    await expect(card.getByText(/Đã cài .*Đang bật/)).toBeVisible();
    await expect(card.getByRole("button", { name: /^(Cài ứng dụng|Bật ứng dụng|Cập nhật phiên bản)$/ })).toHaveCount(0);
    const record = await api(request, "POST", "/api/docs/" + appId + "/Note", { data: { title: "Signed package data " + suffix } });
    await card.getByRole("button", { name: "Tắt ứng dụng", exact: true }).click();
    await expect(page.locator(".ovf-site-success")).toContainText("Đã tắt ứng dụng");
    expect((await api(request, "GET", "/api/apps")).some(candidate => candidate.id === appId)).toBe(false);
    expect((await request.get("/api/docs/" + appId + "/Note/" + record.id, { headers })).status()).toBe(403);
    // Disabling refreshes the catalog. Consent is scoped to the current card.
    const enable = card.getByRole("button", { name: "Bật ứng dụng", exact: true });
    await expect(enable).toBeVisible();
    await expect(consent).not.toBeChecked();
    await expect(enable).toBeDisabled();
    await consent.check();
    await expect(enable).toBeEnabled();
    await enable.click();
    await expect(page.locator(".ovf-site-success")).toContainText("Đã cài phiên bản");
    await expect(card.getByText(/Đã cài .*Đang bật/)).toBeVisible();
    expect((await api(request, "GET", "/api/docs/" + appId + "/Note/" + record.id)).data.title).toBe("Signed package data " + suffix);
  });
});
