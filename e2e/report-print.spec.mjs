import { expect, test } from "@playwright/test";
import { isolatedQaAdmin, loginToWorkbench } from "./helpers.mjs";

test("print styling hides the shell chrome and keeps the report result", async ({
  page,
  request,
}) => {
  const { token } = isolatedQaAdmin("report-print");
  test.skip(!token, "Needs OVF_AUTH_SECRET of the disposable development server");
  const code = "PRN" + Date.now().toString(36).toUpperCase();
  const created = await request.post("/api/docs/demo/Category", {
    headers: { Authorization: "Bearer " + token },
    data: { data: { category_code: code, category_name: "Print " + code, active: true } },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  await loginToWorkbench(page, token);
  const studio = page.getByRole("button", { name: "Developer Studio", exact: true });
  if (await studio.isVisible()) await studio.click();
  await page
    .locator("#workbench-nav")
    .getByRole("button", { name: /Báo cáo & Dashboard/ })
    .click();
  await page
    .getByLabel("DocType báo cáo", { exact: true })
    .selectOption("demo.Category");
  await page.getByRole("button", { name: "Chạy báo cáo", exact: true }).click();
  const result = page.locator(".wb-report-builder").getByText(code).first();
  await expect(result).toBeVisible();
  const chrome = [".topbar", "#workbench-nav", ".statusbar"];
  for (const selector of chrome) await expect(page.locator(selector)).toBeVisible();
  await page.emulateMedia({ media: "print" });
  for (const selector of [...chrome, ".wb-activity", ".dv-tabs-and-actions-container", ".no-print"]) {
    for (const element of await page.locator(selector).all()) await expect(element).toBeHidden();
  }
  await expect(result).toBeVisible();
});
