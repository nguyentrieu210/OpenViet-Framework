import { expect, test } from "@playwright/test";
import { loginToWorkbench as login } from "./helpers.mjs";

const ADMIN_TOKEN = process.env.OVF_E2E_TOKEN || "";
const GRID_TOKEN = process.env.OVF_E2E_GRID_TOKEN || "";
const VIEWER_TOKEN = process.env.OVF_E2E_VIEWER_TOKEN || "";
const GRID_CODE = "WB" + Date.now().toString(36);

test.describe("Enterprise workbench shell", () => {
  test("business/studio, tabs, sidebar, themes and mobile navigation", async ({
    page,
  }) => {
    test.skip(!ADMIN_TOKEN, "CI requires an admin token");
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await login(page, ADMIN_TOKEN);
    const shell = page.locator(".ovf-workbench");
    await expect(shell).toHaveAttribute("data-mode", "business");
    await expect(
      page
        .locator("#workbench-nav")
        .getByRole("button", { name: /DocType Builder/ }),
    ).toHaveCount(0);
    if (process.env.OVF_QA_SCREENSHOTS)
      await page.screenshot({
        path: process.env.OVF_QA_SCREENSHOTS + "/business-home.jpg",
        type: "jpeg",
        quality: 75,
      });

    const nav = page.locator("#workbench-nav");
    const category = nav.getByRole("button", { name: "Danh mục", exact: true });
    await category.click();
    const grid=page.locator(".wb-data-grid:visible");
    await expect(grid).toBeVisible();
    await category.click();
    await expect(grid).toHaveCount(1);
    await expect(page.locator(".dv-tab:visible").filter({hasText:"Danh mục"})).toHaveCount(0);
    await page
      .getByRole("button", { name: "+ Tạo mới", exact: true })
      .first()
      .click();
    const code = page.locator('input[name="category_code"]');
    await code.fill("UNSAVED-DRAFT");
    await page.keyboard.press("Escape");
    await expect(code).toBeHidden();
    const reopenDraft=async()=>{
      await category.click();
      await page.getByRole("button",{name:"+ Tạo mới",exact:true}).first().click();
      await expect(code).toHaveValue("UNSAVED-DRAFT");
      await page.keyboard.press("Escape");
      await expect(code).toBeHidden();
    };
    await page
      .getByRole("button", { name: "Developer Studio", exact: true })
      .click();
    await expect(shell).toHaveAttribute("data-mode", "studio");
    await expect(
      nav.getByRole("button", { name: /DocType Builder/ }),
    ).toBeVisible();
    await category.click();
    const categoryTab=page.locator(".dv-tab:visible").filter({hasText:"Danh mục"});
    await expect(categoryTab).toHaveCount(1);
    for(const action of ["Maximize","Restore"]){
      await categoryTab.click({button:"right"});
      await page.getByRole("menuitem",{name:action,exact:true}).click({timeout:5000});
    }
    if (process.env.OVF_QA_SCREENSHOTS)
      await page.screenshot({
        path: process.env.OVF_QA_SCREENSHOTS + "/studio-form.jpg",
        type: "jpeg",
        quality: 75,
      });
    await page
      .getByRole("button", { name: "Business Workbench", exact: true })
      .click();
    await reopenDraft();
    await page.keyboard.press("Control+k");
    const palette = page.locator("dialog.command-dialog:not(.session-dialog)");
    await palette.locator("input").fill("DocType Builder");
    await expect(palette.getByRole("option")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(palette).not.toBeVisible();

    const separator = page.getByRole("separator", {
      name: "Thay đổi chiều rộng điều hướng",
    });
    await separator.focus();
    await expect(separator).toBeFocused();
    await page.keyboard.press("End");
    await expect(separator).toHaveAttribute("aria-valuenow", "360");
    await page.keyboard.press("Home");
    await expect(separator).toHaveAttribute("aria-valuenow", "180");
    await page
      .getByRole("button", { name: "Thu gọn thanh điều hướng" })
      .click();
    await expect(nav).not.toBeVisible();
    await page.getByRole("button", { name: "Mở thanh điều hướng" }).click();
    await expect(nav).toBeVisible();
    await reopenDraft();

    await expect(page.getByRole("button", { name: "Cài đặt giao diện" })).toHaveCount(0);
    await page.getByRole("button", { name: "Chuyển sang giao diện tối" }).click();
    await expect(shell).toHaveAttribute("data-theme", "dark");
    await expect(grid).toBeVisible();
    const colors=await grid.evaluate(el=>{
      const style=getComputedStyle(el);
      return ["--surface-card","--text-primary"].map(name=>style.getPropertyValue(name).trim());
    });
    expect(colors.every(Boolean)).toBe(true);
    expect(colors[0]).not.toBe(colors[1]);
    if (process.env.OVF_QA_SCREENSHOTS)
      await page.screenshot({
        path: process.env.OVF_QA_SCREENSHOTS + "/dark-form.jpg",
        type: "jpeg",
        quality: 75,
      });
    await reopenDraft();
    await page.reload();
    await expect(shell).toHaveAttribute("data-theme", "dark");
    await page.getByRole("button", { name: "Chuyển sang giao diện sáng" }).click();
    await expect(shell).toHaveAttribute("data-theme", "light");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(nav).not.toBeVisible();
    await page.getByRole("button", { name: "Menu điều hướng" }).click();
    await expect(nav).toBeVisible();
    if (process.env.OVF_QA_SCREENSHOTS)
      await page.screenshot({
        path: process.env.OVF_QA_SCREENSHOTS + "/mobile-nav.jpg",
        type: "jpeg",
        quality: 75,
      });
    await category.click();
    await expect(nav).not.toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBeTruthy();
    expect(errors).toEqual([]);
  });

  test("viewer does not see Studio and server-backed data grid filters and exports", async ({
    page,
  }) => {
    test.skip(
      !GRID_TOKEN || !VIEWER_TOKEN,
      "CI requires isolated grid admin and viewer tokens",
    );
    await login(page, GRID_TOKEN);
    const nav = page.locator("#workbench-nav");
    await nav.getByRole("button", { name: "Danh mục", exact: true }).click();
    await page
      .getByRole("button", { name: "+ Tạo mới", exact: true })
      .first()
      .click();
    await page.locator('input[name="category_code"]').fill(GRID_CODE);
    await page.locator('input[name="category_name"]').fill("Grid QA Category");
    await page.getByRole("button", { name: "Lưu bản nháp" }).click();
    await expect(page.getByText("Đã tạo chứng từ mới")).toBeVisible();
    await expect(page.locator('.doc-create-form:visible')).toHaveCount(0);
    await expect(page.locator('.wb-data-grid tbody')).toBeVisible();
    await expect(
      page.getByRole("cell", { name: GRID_CODE, exact: true }),
    ).toBeVisible();
    if (process.env.OVF_QA_SCREENSHOTS)
      await page.screenshot({
        path: process.env.OVF_QA_SCREENSHOTS + "/data-grid.jpg",
        type: "jpeg",
        quality: 75,
      });
    const search = page.getByRole("searchbox", { name: "Tìm tất cả bản ghi" });
    await search.fill("impossible-search-value");
    await expect(page.getByText("Không có bản ghi phù hợp.")).toBeVisible();
    await search.fill(GRID_CODE);
    await expect(
      page.getByRole("cell", { name: GRID_CODE, exact: true }),
    ).toBeVisible();
    await page.getByText("Cột", { exact: true }).click();
    const checkboxes = page.locator(
      ".wb-column-picker-content input[type=checkbox]",
    );
    await expect(checkboxes.first()).toBeChecked();
    const firstColumn=page.locator('.wb-column-picker-content').getByRole('checkbox',{name:'Mã danh mục',exact:true});
    await firstColumn.uncheck();
    await expect(firstColumn).not.toBeChecked();
    await page.getByRole("button", { name: "Mặc định", exact: true }).click();
    await page.getByText("Cột", { exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Thao tác khác", exact: true }).click();
    await page.getByRole("button", { name: "Xuất CSV trang này", exact: true }).click();
    expect((await download).suggestedFilename()).toMatch(/Category-page.csv$/);
    await page.context().clearCookies();
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await login(page, VIEWER_TOKEN);
    await expect(
      page.getByRole("button", { name: "Developer Studio", exact: true }),
    ).toHaveCount(0);
    await expect(page.locator(".ovf-workbench")).toHaveAttribute(
      "data-mode",
      "business",
    );
  });
});
