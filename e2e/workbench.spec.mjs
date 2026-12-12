import { expect, test } from "@playwright/test";
import { isolatedQaAdmin, loginToWorkbench } from "./helpers.mjs";
import { waitForQaOutboxIdle } from '../scripts/outbox-quiescence.mjs';

const ADMIN_TOKEN = process.env.OVF_E2E_TOKEN || "";

test.describe("OpenViet-Framework Workbench E2E", () => {
  test("survey expense template previews without saving and publishes guarded approval", async ({ page, request }) => {
    const { token } = isolatedQaAdmin('survey-workflow-admin');
    test.skip(!token, "Requires an isolated development QA identity");
    const name = "QASurveyWorkflow" + Date.now().toString(36);
    const headers = { Authorization: "Bearer " + token };
    const created = await request.post("/api/custom-doctypes", { headers, data: {
      name, label: "QA Survey Workflow", version: 1,
      fields: [{ name: "title", label: "Title", field_type: "text", required: true }],
    } });
    expect(created.ok()).toBeTruthy();
    await loginToWorkbench(page, token);
    await page.getByRole("button", { name: "Developer Studio", exact: true }).click();
    await page.locator("#workbench-nav").getByRole("button", { name: /Workflow Designer/ }).click();
    await page.getByRole("combobox", { name: "DocType quy trình" }).selectOption("custom." + name);
    await page.getByRole("button", { name: "Mẫu chi khảo sát", exact: true }).click();
    await expect(page.getByText(/Đã nạp mẫu để xem trước/)).toBeVisible();
    const readSchema = async () => {
      const response = await request.get("/api/custom-doctypes", { headers });
      expect(response.ok()).toBeTruthy();
      return (await response.json()).find((doc) => doc.name === name);
    };
    expect((await readSchema()).workflow ?? null).toBeNull();
    await page.getByRole("button", { name: "Lưu Workflow", exact: true }).click();
    await expect(page.getByText(/Đã lưu workflow/)).toBeVisible();
    const saved = await readSchema();
    expect(saved.version).toBe(2);
    expect(saved.workflow.transitions).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "approve", forbid_creator: true }),
      expect.objectContaining({ action: "request_changes", forbid_creator: true, require_comment: true, to_state: "draft" }),
    ]));
  });

  test("authenticates through the entry page, runs CRUD and opens admin panels", async ({
    page,
  }) => {
    const admin = isolatedQaAdmin("alice").token || ADMIN_TOKEN;
    test.setTimeout(90000);
    const tag = Date.now().toString(36);
    const code = "E2E" + tag;
    const categoryTitle = "Playwright Category " + tag;
    const backupLabel = "E2E Snapshot " + tag;
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    // Authenticate through the shared entry before rendering business data.
    test.skip(!admin, "A development QA identity must be provided");
    await loginToWorkbench(page, admin);
    await expect(
      page.locator("#workbench-nav").getByRole("button", { name: /Danh mục/ }),
    ).toBeVisible();
    await expect(page.locator(".session-pill")).toContainText("alice");

    // 2. Open Command Palette with Ctrl+K and navigate to Danh mục (Category)
    await page.keyboard.press("Control+k");
    const palette = page.locator("dialog.command-dialog:not(.session-dialog)");
    await expect(palette).toBeVisible();
    await palette.locator("input").fill("Danh mục");
    await palette
      .getByRole("option", { name: /Danh mục/ })
      .first()
      .click();

    // 3. Create a real Category record and verify it appears in the List tab
    await page.getByRole("button", { name: "+ Tạo mới" }).first().click();
    await page.locator('input[name="category_code"]').fill(code);
    await page.locator('input[name="category_name"]').fill(categoryTitle);
    const originalResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === "/api/docs/demo/Category" &&
      response.request().method() === "POST");
    await page.getByRole("button", { name: "Lưu bản nháp" }).click();
    const original = await (await originalResponse).json();

    await expect(page.getByText("Đã tạo chứng từ mới")).toBeVisible();
    // Saving invalidates the hidden list. The count becomes authoritative on activation.
    const listTab = page.getByRole("tab", { name: /^Danh sách/ }).first();
    await listTab.click();
    await expect(listTab).toHaveText(/Danh sách \(\d+\)/);
    await expect(
      page.getByRole("cell", { name: code, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("cell", { name: categoryTitle, exact: true }),
    ).toBeVisible();
    await page.getByRole("row").filter({ has: page.getByRole("cell", { name: code, exact: true }) })
      .getByRole("button", { name: "Mở", exact: true }).click();
    await page.getByRole("button", { name: "Nhân bản thành bản nháp", exact: true }).click();
    await expect(page.locator('input[name="category_code"]')).toHaveValue("");
    await page.locator('input[name="category_code"]').fill(code + "COPY");
    await page.locator('input[name="category_name"]').fill("Bản sao QA " + tag);
    const copyResponse = page.waitForResponse((response) =>
      new URL(response.url()).pathname === `/api/docs/demo/Category/${original.id}/copy` &&
      response.request().method() === "POST");
    await page.getByRole("button", { name: "Lưu bản nháp" }).click();
    const copiedResponse = await copyResponse;
    expect(copiedResponse.status()).toBe(201);
    const copy = await copiedResponse.json();
    const auditResponse = await page.request.get(`/api/docs/demo/Category/${copy.id}/audit`, {
      headers: { Authorization: "Bearer " + admin },
    });
    expect(auditResponse.ok()).toBeTruthy();
    const audit = await auditResponse.json();
    expect(JSON.parse(audit[0].comment)).toMatchObject({
      operation: "copy", source_document_id: original.id, source_version: original.version,
    });

    // Studio tools are deliberately separate from business navigation.
    await page
      .getByRole("button", { name: "Developer Studio", exact: true })
      .click();
    // 4. Open DocType Builder & RBAC Permissions panels
    await page
      .locator("#workbench-nav")
      .getByRole("button", { name: /DocType Builder/ })
      .click();
    await expect(
      page.getByRole("heading", { name: /DocType Builder/ }).first(),
    ).toBeVisible();

    await page
      .locator("#workbench-nav")
      .getByRole("button", { name: /Phân quyền RBAC/ })
      .click();
    await expect(
      page.getByRole("heading", { name: /Phân quyền DocType/ }).first(),
    ).toBeVisible();

    // 5. Open v1.1.0 Platform Panels: Report Builder, Workflow Designer, Notifications & Jobs, Plugin Manager
    await page
      .locator("#workbench-nav")
      .getByRole("button", { name: /Báo cáo & Dashboard/ })
      .click();
    await expect(
      page.getByRole("heading", { name: /Report & Dashboard Builder/ }).first(),
    ).toBeVisible();
    await page
      .getByLabel("DocType báo cáo", { exact: true })
      .selectOption("demo.Category");
    await page.getByLabel("Tìm kiếm", { exact: true }).fill(categoryTitle);
    await page.getByRole("button", { name: "Chạy báo cáo", exact: true }).click();
    await expect(page.getByText("Tổng bản ghi: 1")).toBeVisible();

    await page
      .locator("#workbench-nav")
      .getByRole("button", { name: /Workflow Designer/ })
      .click();
    await expect(
      page.getByRole("heading", { name: /Workflow Designer/ }).first(),
    ).toBeVisible();

    await page
      .locator("#workbench-nav")
      .getByRole("button", { name: /Thông báo & Jobs/ })
      .click();
    await expect(
      page.getByRole("heading", { name: /Notification Center/ }).first(),
    ).toBeVisible();

    await page
      .locator("#workbench-nav")
      .getByRole("button", { name: /Plugin Manager/ })
      .click();
    await expect(
      page.getByRole("heading", { name: /Wasmtime Plugin Manager/ }).first(),
    ).toBeVisible();
    await page.getByRole("button", { name: "Chạy hook validate" }).click();
    await expect(page.getByText(/sample-audit-tagger invoked/)).toBeVisible();

    // 6. Open v1.2.0 Platform Admin Panel: Identity Users, App Installer/Upgrade, Backup & Restore
    await page
      .locator("#workbench-nav")
      .getByRole("button", { name: /Quản trị nền tảng/ })
      .click();
    await expect(
      page.getByRole("heading", { name: /Quản trị nền tảng/ }).first(),
    ).toBeVisible();
    await page.getByLabel("User ID").fill("e2e_user");
    await page.getByLabel("Họ và tên").fill("E2E Tester");
    await page.getByRole("button", { name: "Lưu người dùng" }).click();
    await expect(page.getByText(/Đã lưu người dùng e2e_user/)).toBeVisible();

    await page
      .getByText(/Ứng dụng & Nâng cấp/)
      .first()
      .click();
    await page
      .getByRole("button", {
        name: /^(Cài đặt ứng dụng|Đồng bộ lại|Nâng cấp ngay)$/,
      })
      .first()
      .click();
    await expect(
      page.getByText(/Đã cài đặt\/đồng bộ ứng dụng demo/),
    ).toBeVisible();

    await page.getByRole("tab", { name: /Sao lưu & Khôi phục/ }).click();
    await page.getByLabel("Nhãn bản sao lưu").fill(backupLabel);
    await waitForQaOutboxIdle(new URL(page.url()).origin, admin);
    const backupResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/admin/backups" &&
        response.request().method() === "POST",
      { timeout: 60000 },
    );
    const emitted = page.waitForRequest(
      (request) =>
        new URL(request.url()).pathname === "/api/admin/backups" &&
        request.method() === "POST",
      { timeout: 5000 },
    );
    await page
      .getByRole("button", { name: "Tạo bản sao lưu", exact: true })
      .click();
    await emitted;
    const backup = await backupResponse;
    expect(backup.ok(), await backup.text()).toBeTruthy();
    await expect(
      page.getByText(`Đã tạo bản sao lưu "${backupLabel}"`),
    ).toBeVisible();
    const restoreResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname.endsWith("/restore") &&
        response.request().method() === "POST",
      { timeout: 60000 },
    );
    await page
      .getByRole("row")
      .filter({
        has: page.getByRole("cell", { name: backupLabel, exact: true }),
      })
      .getByRole("button", { name: "Khôi phục", exact: true })
      .click();
    const restored = await restoreResponse;
    expect(restored.ok(), await restored.text()).toBeTruthy();
    await expect(page.getByText(/Khôi phục thành công/)).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
