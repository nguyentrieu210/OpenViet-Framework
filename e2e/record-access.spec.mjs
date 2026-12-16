import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { loginToWorkbench } from "./helpers.mjs";
const ADMIN = process.env.OVF_E2E_GRID_TOKEN || "";
const VIEWER = process.env.OVF_E2E_VIEWER_TOKEN || "";
const OTHER_TENANT = process.env.OVF_E2E_TOKEN || "";
const tag = Date.now().toString(36);
function subject(token) {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString())
    .sub;
}
async function api(request, token, method, path, data) {
  const response = await request.fetch(path, {
    method,
    headers: {
      Authorization: "Bearer " + token,
      ...(method === "POST" &&
      path.startsWith("/api/docs/") &&
      !path.endsWith("/shares")
        ? { "Idempotency-Key": randomUUID() }
        : {}),
    },
    ...(data === undefined ? {} : { data }),
  });
  const text = await response.text();
  expect(
    response.ok(),
    `${method} ${path}: ${response.status()} ${text.slice(0, 1000)}`,
  ).toBeTruthy();
  return text ? JSON.parse(text) : null;
}
const field = (name, field_type, extra = {}) => ({
  name,
  label: name,
  field_type,
  required: false,
  read_only: false,
  in_list_view: true,
  unique: false,
  ...extra,
});
const doc = (name, fields) => ({
  name,
  label: name,
  version: 1,
  is_child: false,
  is_submittable: false,
  fields,
});
async function openDoc(page, label) {
  await page.keyboard.press("Control+k");
  const palette = page.locator("dialog.command-dialog:not(.session-dialog)");
  await palette.locator("input").fill(label);
  await palette.getByRole("option").filter({ hasText: label }).first().click();
}

test("named role, owner-only access, Link scopes and document shares retain field masks and tenant isolation", async ({
  page,
  browser,
  request,
}) => {
  test.setTimeout(150000);
  test.skip(
    !ADMIN || !VIEWER || !OTHER_TENANT,
    "Requires isolated grid admin/viewer plus another tenant token",
  );
  const viewer = subject(VIEWER);
  const role = "qa_viewer_" + tag;
  const target = "QATarget" + tag;
  const source = "QAScope" + tag;
  await api(request, ADMIN, "POST", "/api/admin/roles", {
    name: role,
    label: "QA scoped viewer " + tag,
    capability_roles: ["viewer"],
    enabled: true,
    expected_revision: null,
  });
  await api(request, ADMIN, "PUT", "/api/admin/users", {
    user_id: viewer,
    display_name: "QA Scoped Viewer",
    roles: [role],
    status: "active",
    user_type: "system",
  });
  let viewerContext;
  try {
    await api(
      request,
      ADMIN,
      "POST",
      "/api/custom-doctypes",
      doc(target, [field("code", "text", { required: true, unique: true })]),
    );
    await api(
      request,
      ADMIN,
      "POST",
      "/api/custom-doctypes",
      doc(source, [
        field("subject", "text", { required: true }),
        field("reference", "link", { required: true, target_doctype: target }),
        field("secret", "text"),
      ]),
    );
    await api(request, ADMIN, "POST", `/api/docs/custom/${target}`, {
      data: { code: "A" },
    });
    await api(request, ADMIN, "POST", `/api/docs/custom/${target}`, {
      data: { code: "B" },
    });
    const allowed = await api(
      request,
      ADMIN,
      "POST",
      `/api/docs/custom/${source}`,
      {
        data: {
          subject: "Allowed record",
          reference: "A",
          secret: "private-masked-value",
        },
      },
    );
    const outside = await api(
      request,
      ADMIN,
      "POST",
      `/api/docs/custom/${source}`,
      {
        data: {
          subject: "Outside scope record",
          reference: "B",
          secret: "private-outside-value",
        },
      },
    );
    for (const name of [source, target])
      await api(request, ADMIN, "PUT", "/api/permissions", {
        app: "custom",
        doctype: name,
        role,
        allow_read: true,
        allow_create: false,
        allow_update: false,
        allow_submit: false,
        allow_cancel: false,
        hidden_fields: name === source ? ["secret"] : [],
        readonly_fields: [],
        owner_only: name === source,
      });
    expect(
      (
        await api(
          request,
          VIEWER,
          "GET",
          `/api/docs/custom/${source}?limit=100`,
        )
      ).total,
    ).toBe(0);
    await api(
      request,
      ADMIN,
      "POST",
      `/api/docs/custom/${source}/${outside.id}/shares`,
      {
        user_id: viewer,
        enabled: true,
        expires_at: null,
        expected_revision: null,
      },
    );
    const me = await api(request, VIEWER, "GET", "/api/auth/me");
    expect(me.roles).toContain(role);
    expect(me.capability_roles).toContain("viewer");
    expect(me.can_access_workbench).toBe(true);
    expect(
      (
        await api(
          request,
          VIEWER,
          "GET",
          `/api/docs/custom/${source}?limit=100`,
        )
      ).total,
    ).toBe(1);
    await loginToWorkbench(page, ADMIN);
    await page
      .getByRole("button", { name: "Developer Studio", exact: true })
      .click();
    await page
      .locator("#workbench-nav")
      .getByRole("button", { name: /Phân quyền RBAC/ })
      .click();
    await expect(
      page
        .locator("#perm-role option")
        .filter({ hasText: "QA scoped viewer " + tag }),
    ).toHaveCount(1);
    await page
      .getByLabel("Người dùng áp dụng phạm vi", { exact: true })
      .fill("QA Scoped Viewer");
    await page.locator('.ovf-lookup-menu:popover-open').getByRole("option",{name:/QA Scoped Viewer/}).click();
    await page
      .getByLabel("DocType áp dụng phạm vi", { exact: true })
      .selectOption("custom." + source);
    await page
      .getByLabel("Trường phạm vi", { exact: true })
      .selectOption("reference");
    await page.locator("input[name=scope-value]").fill("A");
    await page
      .getByRole("button", { name: "Thêm giá trị", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Lưu phạm vi dữ liệu", exact: true })
      .click();
    await expect(
      page.getByText("Đã lưu phạm vi dữ liệu.", { exact: true }),
    ).toBeVisible();
    const scopes = await api(
      request,
      ADMIN,
      "GET",
      "/api/admin/data-scopes?" + new URLSearchParams({ user_id: viewer }),
    );
    expect(
      scopes.find((item) => item.doctype === source).allowed_values,
    ).toEqual(["A"]);
    expect(
      (
        await api(
          request,
          VIEWER,
          "GET",
          `/api/docs/custom/${source}?limit=100`,
        )
      ).total,
    ).toBe(0);
    await openDoc(page, source);
    const row = page.locator(".wb-data-grid tr").filter({
      has: page.getByRole("cell", { name: "Allowed record", exact: true }),
    });
    await row.getByRole("button", { name: "Mở", exact: true }).click();
    await page
      .getByRole("tab", { name: "Trao đổi & Giao việc", exact: true })
      .click();
    const shares = page.locator("details").filter({
      has: page.getByText("Chia sẻ quyền xem chứng từ", { exact: true }),
    });
    await shares.locator("summary").click();
    await shares
      .getByLabel("Người nhận chia sẻ", { exact: true })
      .fill("QA Scoped Viewer");
    await shares.getByRole("option",{name:/QA Scoped Viewer/}).click();
    await shares
      .getByRole("button", { name: "Lưu chia sẻ", exact: true })
      .click();
    await expect(
      shares.getByText("Đã lưu chia sẻ chứng từ.", { exact: true }),
    ).toBeVisible();
    const permitted = await api(
      request,
      VIEWER,
      "GET",
      `/api/docs/custom/${source}?limit=100`,
    );
    expect(permitted.total).toBe(1);
    expect(permitted.items[0].id).toBe(allowed.id);
    expect(permitted.items[0].data.secret).toBeUndefined();
    const search = await api(
      request,
      VIEWER,
      "GET",
      "/api/search?" +
        new URLSearchParams({
          q: "private-masked-value",
          app: "custom",
          doctype: source,
        }),
    );
    expect(search.items).toEqual([]);
    for (const [token, id, method, data] of [
      [VIEWER, outside.id, "GET", undefined],
      [OTHER_TENANT, allowed.id, "GET", undefined],
      [
        VIEWER,
        allowed.id,
        "PATCH",
        {
          expected_version: allowed.version,
          data: { subject: "Unauthorized update" },
        },
      ],
    ]) {
      const denied = await request.fetch(`/api/docs/custom/${source}/${id}`, {
        method,
        headers: { Authorization: "Bearer " + token },
        ...(data ? { data } : {}),
      });
      expect([403, 404]).toContain(denied.status());
    }
    viewerContext = await browser.newContext();
    const viewerPage = await viewerContext.newPage();
    await loginToWorkbench(viewerPage, VIEWER);
    await expect(
      viewerPage.getByRole("button", { name: "Developer Studio", exact: true }),
    ).toHaveCount(0);
    await openDoc(viewerPage, source);
    await expect(viewerPage.locator(".wb-data-grid tbody tr")).toHaveCount(1);
    await expect(
      viewerPage.getByRole("columnheader", { name: /secret/ }),
    ).toHaveCount(0);
    await expect(
      viewerPage.getByRole("cell", { name: "Allowed record", exact: true }),
    ).toBeVisible();
    await shares.getByRole("button", { name: "Thu hồi", exact: true }).click();
    await expect(
      shares.getByText("Đã thu hồi chia sẻ.", { exact: true }),
    ).toBeVisible();
    expect(
      (
        await api(
          request,
          VIEWER,
          "GET",
          `/api/docs/custom/${source}?limit=100`,
        )
      ).total,
    ).toBe(0);
  } finally {
    await viewerContext?.close();
    await api(request, ADMIN, "PUT", "/api/admin/users", {
      user_id: viewer,
      display_name: "QA Viewer",
      roles: ["viewer"],
      status: "active",
      user_type: "system",
    });
  }
});
