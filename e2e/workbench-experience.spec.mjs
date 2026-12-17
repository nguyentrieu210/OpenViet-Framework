import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loginToWorkbench } from "./helpers.mjs";

const TOKEN = process.env.OVF_E2E_TOKEN || "";
const tag = Date.now().toString(36);
const dataName = "QAData" + tag;
const childName = "QALine" + tag;
const importName = "QAImport" + tag;
const flowName = "QAFlow" + tag;
const dataLabel = "QA Data " + tag;
const headers = { Authorization: "Bearer " + TOKEN };
const field = (name, type, extra = {}) => ({
  name,
  label: name,
  field_type: type,
  required: false,
  read_only: false,
  in_list_view: false,
  unique: false,
  ...extra,
});
const schema = (name, fields, extra = {}) => ({
  name,
  label: name,
  version: 1,
  is_submittable: false,
  is_child: false,
  fields,
  ...extra,
});
async function json(request, method, url, data, timeout = 30_000) {
  const response = await request.fetch(url, {
    method,
    timeout,
    headers,
    ...(data === undefined ? {} : { data }),
  });
  const text = await response.text();
  expect(
    response.ok(),
    `${method} ${url}: ${response.status()} ${text.slice(0, 1200)}`,
  ).toBeTruthy();
  return text ? JSON.parse(text) : null;
}
async function openDoc(page, label) {
  await page.keyboard.press("Control+k");
  const palette = page.locator("dialog.command-dialog:not(.session-dialog)");
  await palette.locator("input").fill(label);
  await palette.getByRole("option").filter({ hasText: label }).first().click();
}
async function studio(page, name) {
  const button = page.getByRole("button", {
    name: "Developer Studio",
    exact: true,
  });
  if (await button.isVisible()) await button.click();
  await page.locator("#workbench-nav").getByRole("button", { name }).click();
}
async function downloadText(download) {
  const stream = await download.createReadStream();
  let text = "";
  for await (const chunk of stream) text += chunk.toString("utf8");
  return text;
}

test.describe("Workbench complete data experience", () => {
  test.describe.configure({ mode: "serial", timeout: 120_000 });
  test.beforeAll(async ({ request }) => {
    // The PostgreSQL fixture writes 1005 audited rows before UI assertions begin.
    test.setTimeout(180_000);
    test.skip(!TOKEN, "Run against an isolated QA tenant with OVF_E2E_TOKEN");
    await json(
      request,
      "POST",
      "/api/custom-doctypes",
      schema(
        childName,
        [
          field("description", "text", { required: true }),
          field("quantity", "decimal", {
            required: true,
            precision: 18,
            scale: 2,
          }),
        ],
        { is_child: true },
      ),
    );
    await json(
      request,
      "POST",
      "/api/custom-doctypes",
      schema(
        dataName,
        [
          field("code", "text", {
            required: true,
            unique: true,
            in_list_view: true,
          }),
          field("title", "text", { required: true, in_list_view: true }),
          field("amount", "decimal", {
            required: true,
            precision: 24,
            scale: 2,
            in_list_view: true,
          }),
          field("category", "select", { options: ["A", "B"], default: "A" }),
          field("status", "select", {
            options: ["open", "closed"],
            default: "open",
          }),
          field("contact", "email"),
          field("payload", "json"),
          field("occurred_at", "datetime"),
          field("note", "textarea"),
          field("lines", "table", { child_doctype: childName }),
        ],
        { label: dataLabel, title_field: "title" },
      ),
    );
    await json(
      request,
      "POST",
      "/api/custom-doctypes",
      schema(importName, [
        field("code", "text", {
          required: true,
          unique: true,
          in_list_view: true,
        }),
        field("amount", "decimal", {
          required: true,
          precision: 24,
          scale: 2,
          in_list_view: true,
        }),
        field("contact", "email"),
      ]),
    );
    await json(
      request,
      "POST",
      "/api/custom-doctypes",
      schema(flowName, [
        field("subject", "text", { required: true, in_list_view: true }),
        field("amount", "decimal", { required: true, precision: 18, scale: 2 }),
        field("lines", "table", { child_doctype: childName }),
      ]),
    );
    const rows = Array.from({ length: 1005 }, (_, index) => ({
      code: "QA" + String(index + 1).padStart(4, "0"),
      title: `seed-${tag}-${index + 1}`,
      amount: String(index + 1) + ".00",
      category: index < 1000 ? "A" : "B",
      status: index % 2 ? "closed" : "open",
    }));
    const imported = await json(
      request,
      "POST",
      `/api/docs/custom/${dataName}/import/apply`,
      { batch_id: randomUUID(), rows },
      120_000,
    );
    expect(imported.failed_rows).toBe(0);
    expect(imported.applied_rows).toBe(1005);
  });

  test("searches all records, pages on the server, filters typed fields and exports the complete result", async ({
    page,
  }) => {
    await loginToWorkbench(page, TOKEN);
    await openDoc(page, dataLabel);
    const pagination = page
      .locator(".wb-pagination")
      .filter({ hasText: "bản ghi" });
    await expect(pagination).toContainText("/ 1005 bản ghi");
    await expect(page.locator(".wb-data-grid tbody tr")).toHaveCount(25);
    const nextRequest = page.waitForRequest(
      (r) =>
        r.url().includes(`/api/docs/custom/${dataName}?`) &&
        new URL(r.url()).searchParams.get("offset") === "25",
    );
    await pagination.getByRole("button", { name: "Sau", exact: true }).click();
    await nextRequest;
    await expect(pagination).toContainText("26–50 / 1005");
    const search = page.getByRole("searchbox", { name: "Tìm tất cả bản ghi" });
    await search.fill(`seed-${tag}-1005`);
    await expect(page.locator(".wb-data-grid tbody tr")).toHaveCount(1);
    await expect(
      page.getByRole("cell", { name: "QA1005", exact: true }),
    ).toBeVisible();
    await search.fill("");
    await expect(pagination).toContainText("/ 1005 bản ghi");
    const openFilter=()=>page.getByRole("button",{name:"Lọc",exact:true}).click();
    const filter=page.getByRole("dialog",{name:"Lọc",exact:true});
    await openFilter();
    await filter
      .getByRole("button", { name: "+ Điều kiện", exact: true })
      .click();
    await filter
      .getByLabel("Trường lọc 1", { exact: true })
      .selectOption("amount");
    await filter.getByLabel("Điều kiện 1", { exact: true }).selectOption("gte");
    await filter.getByLabel("Giá trị lọc 1", { exact: true }).fill("1000.00");
    await filter.getByRole("button", { name: "Áp dụng bộ lọc" }).click();
    await expect(pagination).toContainText("/ 6 bản ghi");
    await page.getByRole("button", { name: /^amount/ }).click();
    await expect(page.locator(".wb-data-grid tbody tr").first()).toContainText(
      "QA1000",
    );
    await openFilter();
    await filter
      .getByLabel("Trường lọc 1", { exact: true })
      .selectOption("data.status");
    await filter.getByLabel("Giá trị lọc 1", { exact: true }).fill("closed");
    await filter.getByRole("button", { name: "Áp dụng bộ lọc" }).click();
    await expect(pagination).toContainText("/ 502 bản ghi");
    await openFilter();
    await filter.getByRole("button", { name: "Xóa bộ lọc" }).click();
    await expect(pagination).toContainText("/ 1005 bản ghi");
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button",{name:"Thao tác khác",exact:true}).click();
    await page
      .getByRole("button", { name: "Xuất tất cả", exact: true })
      .click();
    const csv = await downloadText(await downloadPromise);
    expect(csv.split(/\r?\n/).filter(Boolean)).toHaveLength(1006);
    expect(csv).toContain("QA1005");
  });

  test("aggregates all 1005 rows, persists multiple metrics and loads a published dashboard", async ({
    page,
    request,
  }) => {
    await loginToWorkbench(page, TOKEN);
    await studio(page, /Báo cáo & Dashboard/);
    await page
      .getByLabel("DocType báo cáo", { exact: true })
      .selectOption("custom." + dataName);
    await page.getByLabel("Tìm kiếm", { exact: true }).fill("seed-" + tag);
    await page
      .getByLabel("Nhóm báo cáo theo", { exact: true })
      .selectOption("category");
    await page.getByRole("button", { name: "+ Chỉ tiêu", exact: true }).click();
    await page
      .getByLabel("Phép tổng hợp 2", { exact: true })
      .selectOption("sum");
    await page
      .getByLabel("Trường tổng hợp 2", { exact: true })
      .selectOption("amount");
    await page
      .getByLabel("Tên chỉ tiêu 2", { exact: true })
      .fill("total_amount");
    await page.getByRole("button", { name: "+ Chỉ tiêu", exact: true }).click();
    await page
      .getByLabel("Phép tổng hợp 3", { exact: true })
      .selectOption("max");
    await page
      .getByLabel("Trường tổng hợp 3", { exact: true })
      .selectOption("amount");
    await page
      .getByLabel("Tên chỉ tiêu 3", { exact: true })
      .fill("largest_amount");
    const responsePromise = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/reports/run") && r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Chạy báo cáo", exact: true })
      .click();
    const body = await (await responsePromise).json();
    expect(body.total_records).toBe(1005);
    expect(body.aggregates_complete).toBe(true);
    expect(body.rows.find((row) => row.category === "A").count).toBe(1000);
    expect(
      Number(body.rows.find((row) => row.category === "A").total_amount),
    ).toBe(500500);
    expect(
      Number(body.rows.find((row) => row.category === "A").largest_amount),
    ).toBe(1000);
    expect(body.rows.find((row) => row.category === "B").count).toBe(5);
    expect(
      Number(body.rows.find((row) => row.category === "B").total_amount),
    ).toBe(5015);
    expect(
      Number(body.rows.find((row) => row.category === "B").largest_amount),
    ).toBe(1005);
    await page
      .getByLabel("Mã báo cáo", { exact: true })
      .fill("qa_report_" + tag);
    await page
      .getByLabel("Tên báo cáo", { exact: true })
      .fill("QA report " + tag);
    await page
      .getByRole("button", { name: "Lưu báo cáo", exact: true })
      .click();
    await expect(
      page.getByText("Đã lưu báo cáo QA report " + tag, { exact: true }),
    ).toBeVisible();
    const reports = await json(request, "GET", "/api/reports");
    const saved = reports.find((r) => r.name === "qa_report_" + tag);
    expect(saved.query_options.aggregates).toHaveLength(3);
    await page.getByRole("tab", { name: "Dashboard", exact: true }).click();
    await page
      .getByLabel("Báo cáo thêm vào dashboard", { exact: true })
      .selectOption(saved.id);
    await page.getByRole("button", { name: "+ Thêm thẻ", exact: true }).click();
    await expect(page.locator(".wb-dashboard-widget")).toContainText("500500");
    await page
      .getByText("Lưu bố cục cho doanh nghiệp", { exact: true })
      .click();
    await page
      .getByLabel("Tên dashboard", { exact: true })
      .fill("QA Dashboard " + tag);
    await page
      .getByLabel("Mã dashboard", { exact: true })
      .fill("qa_dashboard_" + tag);
    await page
      .getByRole("button", { name: "Lưu / xuất bản dashboard", exact: true })
      .click();
    await expect(
      page.getByText("Đã lưu dashboard dùng chung.", { exact: true }),
    ).toBeVisible();
    const layouts = await json(request, "GET", "/api/member-content/dashboard");
    expect(
      layouts.find((item) => item.key === "qa_dashboard_" + tag).payload
        .widgets[0].report_id,
    ).toBe(saved.id);
  });

  test("previews CSV, applies only valid rows, retries idempotently and preserves XLSX decimal strings", async ({
    page,
    request,
  }) => {
    await loginToWorkbench(page, TOKEN);
    await openDoc(page, importName);
    await page.getByRole('button',{name:'Thao tác khác',exact:true}).click();
    await page.getByRole('button',{name:'Nhập CSV / XLSX',exact:true}).click();
    const csv =
      "source_code,total,email\nIMP1,12.50,valid@example.com\nIMP2,20.00,broken-email\nIMP3,30.00,\n";
    await page.locator(".wb-import-panel input[type=file]").setInputFiles({
      name: "qa.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
    await page
      .getByLabel("Ánh xạ source_code", { exact: true })
      .selectOption("code");
    await page
      .getByLabel("Ánh xạ total", { exact: true })
      .selectOption("amount");
    await page
      .getByLabel("Ánh xạ email", { exact: true })
      .selectOption("contact");
    await page
      .getByRole("button", { name: "Kiểm tra dữ liệu", exact: true })
      .click();
    await expect(
      page.getByText(/Kiểm tra: 3 dòng · 2 hợp lệ · 0 đã nhập · 1 lỗi/),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: "Nhập dữ liệu đã kiểm tra",
        exact: true,
      }),
    ).toBeDisabled();
    await page.getByLabel(/Nhập những dòng hợp lệ/).check();
    await page
      .getByRole("button", { name: "Nhập dữ liệu đã kiểm tra", exact: true })
      .click();
    await expect(
      page.getByText(/Kết quả nhập: 3 dòng · .*2 đã nhập · 1 lỗi/),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Thử lại cùng lô", exact: true })
      .click();
    await expect(
      page.getByText(/Kết quả nhập: 3 dòng · .*2 đã nhập · 1 lỗi/),
    ).toBeVisible();
    expect(
      (await json(request, "GET", `/api/docs/custom/${importName}?limit=100`))
        .total,
    ).toBe(2);
    await page
      .getByRole("button", { name: "Chọn lô khác", exact: true })
      .click();
    const fixture =
      process.env.OVF_E2E_XLSX_FIXTURE ||
      fileURLToPath(
        new URL("../crates/server/tests/fixtures/import.xlsx", import.meta.url),
      );
    await page
      .locator(".wb-import-panel input[type=file]")
      .setInputFiles(fixture);
    await expect(
      page.getByLabel("Sheet cần nhập", { exact: true }),
    ).toHaveValue("Import");
    await page
      .getByRole("button", { name: "Kiểm tra dữ liệu", exact: true })
      .click();
    await expect(page.getByText(/Kiểm tra: 1 dòng · 1 hợp lệ/)).toBeVisible();
    await page
      .getByRole("button", { name: "Nhập dữ liệu đã kiểm tra", exact: true })
      .click();
    await expect(
      page.getByText(/Kết quả nhập: 1 dòng · .*1 đã nhập · 0 lỗi/),
    ).toBeVisible();
    const list = await json(
      request,
      "GET",
      `/api/docs/custom/${importName}?limit=100`,
    );
    expect(list.total).toBe(3);
    expect(
      list.items.find((item) => item.data.code === "001").data.amount,
    ).toBe("9007199254740993.01");
  });

  test("edits structured fields and child rows, clears merged PATCH fields, prints escaped saved data and opens global search records", async ({
    page,
    request,
  }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await loginToWorkbench(page, TOKEN);
    await openDoc(page, dataLabel);
    await page
      .getByRole("button", { name: "+ Tạo mới", exact: true })
      .first()
      .click();
    await page.locator("input[name=code]").fill("FORM");
    await page.locator("input[name=title]").fill("Unique form " + tag);
    await page.locator("input[name=amount]").fill("123.45");
    await page.locator("input[name=contact]").fill("person@example.com");
    await page
      .locator("textarea[name=payload]")
      .fill('{"items":[1,2],"active":true}');
    await page.locator("input[name=occurred_at]").fill("2026-12-09T08:30");
    await page
      .locator("textarea[name=note]")
      .fill('<img src=x onerror="window.qaInjected=true">');
    await page.getByText("Dán bảng từ Excel", { exact: true }).click();
    await page
      .getByLabel("Dữ liệu bảng cần dán", { exact: true })
      .fill("First\t1.25\nSecond\t2.50");
    await page
      .getByRole("button", { name: "Thêm các dòng đã dán", exact: true })
      .click();
    await page.getByRole("button", { name: "Trợ lý bảng", exact: true }).click();
    const assistant = page.getByRole("region", { name: "Trợ lý bảng" });
    await assistant.getByLabel("Cột dữ liệu").selectOption("quantity");
    await assistant.getByRole("button", { name: "Tính tổng" }).click();
    await expect(assistant.getByRole("status")).toHaveText("Tổng bằng 3,75");
    await assistant.getByLabel("Cột dữ liệu").selectOption("description");
    await assistant.getByLabel("Từ dòng").fill("2");
    await assistant.getByRole("button", { name: "Lập kế hoạch" }).click();
    const range = page.locator(".child-table td[data-ai-selected]");
    await expect(range).toHaveCount(1);
    await expect(range.locator("input[name=description]")).toHaveValue("Second");
    await assistant.getByLabel("Lệnh trên vùng chọn").fill("Viết hoa");
    await assistant.getByLabel("Lệnh trên vùng chọn").press("Enter");
    await expect(assistant.locator("ins")).toHaveText("SECOND");
    const descriptions = page.locator(".child-table input[name=description]");
    await expect(descriptions.last()).toHaveValue("Second");
    await assistant.getByRole("button", { name: "Chuyển sang chỉnh sửa" }).click();
    await assistant.getByRole("button", { name: "Áp dụng vào bản nháp" }).click();
    await expect(descriptions.first()).toHaveValue("First");
    await expect(descriptions.last()).toHaveValue("SECOND");
    await assistant.getByRole("button", { name: "Hoàn tác" }).click();
    await expect(descriptions.last()).toHaveValue("Second");
    await assistant.getByRole("button", { name: "Viết hoa" }).click();
    await descriptions.first().fill("Changed");
    await expect(assistant.getByRole("status")).toContainText("Bảng đã đổi");
    await expect(assistant.getByRole("button", { name: "Áp dụng vào bản nháp" })).toHaveCount(0);
    await descriptions.first().fill("First");
    await assistant.getByRole("button", { name: "Về bảng", exact:true }).click();
    await expect(range).toHaveCount(0);
    await expect(assistant).toHaveCount(0);
    await expect(page.locator(".doc-create-form").getByRole("button", {name:"Trợ lý bảng",exact:true})).toBeVisible();
    await page
      .getByRole("button", { name: "Đưa dòng 2 lên", exact: true })
      .click();
    const savedPromise = page.waitForResponse(
      (r) =>
        r.url().endsWith(`/api/docs/custom/${dataName}`) &&
        r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Lưu bản nháp", exact: true })
      .click();
    const record = await (await savedPromise).json();
    await expect(
      page.getByText("Đã tạo chứng từ mới", { exact: true }),
    ).toBeVisible();
    expect(record.data.lines.map((row) => row.description)).toEqual([
      "Second",
      "First",
    ]);
    expect(record.data.payload).toEqual({ items: [1, 2], active: true });
    await page.locator('.wb-data-grid tbody tr').filter({hasText:'Unique form '+tag}).locator('.doc-subject').click();
    await page
      .getByRole("button", { name: "In chứng từ", exact: true })
      .click();
    const print = page.locator("dialog.wb-print-dialog");
    await expect(print).toBeVisible();
    await expect(print.locator(".wb-print-page")).toContainText(
      '<img src=x onerror="window.qaInjected=true">',
    );
    expect(await page.evaluate(() => Boolean(window.qaInjected))).toBe(false);
    await expect(print.locator(".wb-print-page img")).toHaveCount(0);
    await print.getByText("Lưu mẫu in", { exact: true }).click();
    await print
      .getByLabel("Mã mẫu in", { exact: true })
      .fill("qa_print_" + tag);
    await print
      .getByRole("button", { name: "Lưu / xuất bản mẫu in", exact: true })
      .click();
    await expect(
      print.getByText("Đã lưu mẫu in dùng chung cho doanh nghiệp.", {
        exact: true,
      }),
    ).toBeVisible();
    await page.emulateMedia({ media: "print" });
    await expect(print.locator(".wb-print-controls")).not.toBeVisible();
    await expect(print.locator(".wb-print-page")).toBeVisible();
    expect((await page.pdf()).length).toBeGreaterThan(1000);
    await page.emulateMedia({ media: "screen" });
    // Chromium can briefly return to a paper-sized viewport before the dialog closes.
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 740, height: desktop.height });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.setViewportSize(desktop);
    await print.getByRole("button", { name: "Đóng", exact: true }).click();
    await expect(page.locator("input[name=contact]")).toBeVisible({ timeout: 10000 });
    await expect(page.locator("input[name=contact]")).toHaveValue("person@example.com");
    await page.locator("input[name=contact]").fill("");
    await page.locator("textarea[name=payload]").fill("");
    await page.getByRole("button", { name: "Xóa dòng 2", exact: true }).click();
    await page.getByRole("button", { name: "Xóa dòng 1", exact: true }).click();
    await page.locator('.document-panel[data-detail]').getByRole("button",{name:"Lưu",exact:true}).click();
    await expect(
      page.getByText("Đã cập nhật bản nháp", { exact: true }),
    ).toBeVisible();
    const cleared = await json(
      request,
      "GET",
      `/api/docs/custom/${dataName}/${record.id}`,
    );
    expect(cleared.data.contact ?? null).toBeNull();
    expect(cleared.data.payload ?? null).toBeNull();
    expect(cleared.data.lines).toEqual([]);
    await page.getByRole('button',{name:'Đóng chi tiết',exact:true}).click();
    await expect(page.locator('.document-panel[data-detail]')).toHaveCount(0);
    await page.keyboard.press("Control+k");
    const palette = page.locator("dialog.command-dialog:not(.session-dialog)");
    await palette.locator("input").fill("Unique form " + tag);
    await palette
      .getByRole("option")
      .filter({ hasText: "Chứng từ" })
      .first()
      .click();
    await expect(page.locator('.wb-data-grid:visible')).toHaveCount(1);
    await expect(page.locator('.document-panel[data-detail]:visible')).toHaveCount(1);
    await expect(page.locator("input[name=code]:visible")).toHaveValue("FORM");
    expect(errors).toEqual([]);
  });

  test("preserves child metadata when editing a DocType and persists real workflow transition conditions", async ({
    page,
    request,
  }) => {
    await loginToWorkbench(page, TOKEN);
    await studio(page, /DocType Builder/);
    const row = page
      .locator(".wb-schema-catalog .wb-saved-view")
      .filter({ has: page.getByText(flowName, { exact: true }) });
    await row.getByRole("button", { name: "Sửa", exact: true }).click();
    await expect(page.getByLabel("Kiểu trường 3", { exact: true })).toHaveValue(
      "table",
    );
    await page
      .getByLabel("Nhãn DocType", { exact: true })
      .fill("QA workflow " + tag);
    await page
      .getByRole("button", { name: "Cập nhật cấu trúc", exact: true })
      .click();
    await expect(
      page.getByText(new RegExp("Đã lưu custom." + flowName)),
    ).toBeVisible();
    const doc = (await json(request, "GET", "/api/custom-doctypes")).find(
      (item) => item.name === flowName,
    );
    expect(
      doc.fields.find((field) => field.name === "lines").child_doctype,
    ).toBe(childName);
    await studio(page, /Workflow Designer/);
    await page
      .getByLabel("DocType quy trình", { exact: true })
      .selectOption("custom." + flowName);
    await page
      .getByRole("button", { name: "Nạp mẫu 4 bước", exact: true })
      .click();
    await page
      .getByLabel("Mã thao tác 1", { exact: true })
      .fill("request_review");
    await page
      .getByLabel("Từ trạng thái 1", { exact: true })
      .selectOption("draft");
    await page
      .getByLabel("Đến trạng thái 1", { exact: true })
      .selectOption("pending_review");
    const transition = page.locator(".wb-schema-field:visible").first();
    await transition.locator("summary").click();
    await transition
      .getByRole("button", { name: "+ Điều kiện", exact: true })
      .click();
    await transition
      .getByLabel("Trường điều kiện 1", { exact: true })
      .selectOption("amount");
    await transition
      .getByLabel("Phép so sánh 1", { exact: true })
      .selectOption("gte");
    await transition
      .getByLabel("Giá trị điều kiện 1", { exact: true })
      .fill("100.00");
    await page
      .getByRole("button", { name: "Lưu Workflow", exact: true })
      .click();
    await expect(page.getByText(/Đã lưu workflow/)).toBeVisible();
    const updated = (await json(request, "GET", "/api/custom-doctypes")).find(
      (item) => item.name === flowName,
    );
    expect(updated.workflow.transitions[0]).toMatchObject({
      action: "request_review",
      from_state: "draft",
      to_state: "pending_review",
      conditions: [{ field: "amount", op: "gte", value: "100.00" }],
    });
    expect(
      updated.fields.find((field) => field.name === "lines").child_doctype,
    ).toBe(childName);
    await openDoc(page, "QA workflow " + tag);
    await page
      .getByRole("button", { name: "+ Tạo mới", exact: true })
      .first()
      .click();
    await page
      .locator("input[name=subject]:visible")
      .fill("Validation fixture");
    await page.locator("input[name=amount]:visible").fill("100.00");
    await page
      .getByRole("button", { name: "Kiểm định phía máy chủ", exact: true })
      .click();
    await expect(
      page.getByText("Hợp lệ theo kiểm định máy chủ", { exact: true }),
    ).toBeVisible();
  });

  test("maps a real server 422 onto the field, the indexed child cell and the summary", async ({
    page,
  }) => {
    await loginToWorkbench(page, TOKEN);
    await openDoc(page, dataLabel);
    await page
      .getByRole("button", { name: "+ Tạo mới", exact: true })
      .first()
      .click();
    await page.locator("input[name=code]").fill("INVALID" + tag);
    await page.getByRole("button", { name: "+ Thêm dòng", exact: true }).click();
    // Compact child cells carry the column label only; the row is the table row.
    const cell = (name) => page.locator(`.child-table input[name=${name}]`).first();
    await cell("quantity").fill("1.25");
    const responsePromise = page.waitForResponse(
      (r) =>
        r.url().endsWith(`/api/docs/custom/${dataName}`) &&
        r.request().method() === "POST",
    );
    await page
      .getByRole("button", { name: "Lưu bản nháp", exact: true })
      .click();
    const response = await responsePromise;
    expect(response.status()).toBe(422);
    const { errors } = await response.json();
    expect(errors.map((error) => error.field)).toEqual(
      expect.arrayContaining(["title", "amount", "lines[0].description"]),
    );
    const summary = page.locator(".error-summary");
    await expect(summary).toContainText(
      `Kiểm tra lại ${errors.length} mục trước khi lưu`,
    );
    await expect(page.locator("input[name=title]")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expect(cell("description")).toHaveAttribute("aria-invalid", "true");
    const cellError = errors.find(
      (error) => error.field === "lines[0].description",
    );
    await expect(page.locator(".child-table .field-error").first()).toContainText(
      cellError.message,
    );
    await summary.getByRole("button", { name: "title", exact: true }).click();
    await expect(page.locator("input[name=title]")).toBeFocused();
  });
});
