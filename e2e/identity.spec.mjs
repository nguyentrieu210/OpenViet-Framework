import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { loginToWorkbench } from "./helpers.mjs";

const BASE_URL = process.env.OVF_E2E_BASE_URL || "http://127.0.0.1:4173";
const ADMIN_TOKEN = process.env.OVF_E2E_TOKEN || "";
const IDENTITY = "https://identity.test";
const PRINCIPAL = {
  user_id: "identity-test-user",
  tenant_id: "11111111-1111-4111-8111-111111111111",
  roles: ["viewer"],
  capability_roles: ["viewer"],
  user_type: "system",
  can_access_workbench: true,
};
function fixtureToken(exp = Math.floor(Date.now() / 1000) + 1800) {
  return [
    Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString(
      "base64url",
    ),
    Buffer.from(JSON.stringify({ sub: PRINCIPAL.user_id, exp })).toString(
      "base64url",
    ),
    "browser-fixture-not-a-real-signature",
  ].join(".");
}

/**
 * Deterministic browser protocol fixture, NOT a Rauthy end-to-end test.
 * Signature, tenant and role validation are covered by Rust verifier tests;
 * the live suite below exercises the actual server with a CLI-issued dev token.
 */
async function installIdentityFixture(page, options = {}) {
  const state = { exchanges: [], authorizations: [], meCalls: 0 };
  const accessToken = fixtureToken(options.exp);
  const config = {
    auth_mode: options.developer ? "hs256_dev" : "oidc_jwks",
    oidc_pkce_enabled: !options.developer,
    provider_name: "OpenViet ID",
    google_provider_id: options.googleProvider || null,
    issuer: IDENTITY,
    client_id: "openviet-web",
    authorize_url: IDENTITY + "/authorize",
    token_url: IDENTITY + "/token",
    registration_url: IDENTITY + "/register",
    password_reset_url: IDENTITY + "/reset",
    account_url: IDENTITY + "/account",
    end_session_url: null,
    allow_developer_login: Boolean(options.developer),
    scopes: "openid profile email",
  };
  const json = (route, body, status = 200) =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
      headers: { "access-control-allow-origin": new URL(BASE_URL).origin },
    });
  await page.route("**/api/health", (route) =>
    json(route, {
      status: "ok",
      mode: "development",
      platform: "OpenVietFramework",
      apps: 1,
      doctypes: 1,
      documents_enabled: true,
      storage_backend: "memory",
      auth_mode: config.auth_mode,
    }),
  );
  await page.route("**/api/auth/config", (route) => json(route, config));
  await page.route("**/api/apps", (route) =>
    json(route, [
      {
        id: "demo",
        label: "Ứng dụng mẫu",
        version: 1,
        dependencies: [],
        description: "Danh mục thử nghiệm",
        doctypes: [],
      },
    ]),
  );
  // The launcher now loads tenant app links. Keep this protocol fixture fully isolated
  // from the live backend, which correctly rejects its unsigned synthetic token.
  await page.route("**/api/ai/connection", route => json(route, {
    provider: "openai", model: "fixture", vision: false, can_connect: false, organization: false, personal: false,
  }));
  await page.route("**/api/work-queue**", route => json(route, []));
  await page.route("**/api/notifications**", route => json(route, []));
  await page.route("**/api/events", route => route.fulfill({ status: 204 }));
  for (const path of ["doctypes", "custom-doctypes", "permissions**"]) {
    await page.route("**/api/" + path, route => json(route, []));
  }
  await page.route("**/api/member-content/**", (route) => json(route, []));
  await page.route("**/api/marketplace/service-apps", (route) => json(route, []));
  await page.route("**/api/auth/me", (route) => {
    state.meCalls += 1;
    if (options.invalid)
      return json(
        route,
        { error: "unauthorized", message: "Phiên đăng nhập đã hết hạn." },
        401,
      );
    if (options.pending)
      return json(
        route,
        {
          error: "identity_access_pending",
          message: "Tài khoản chưa được cấp không gian làm việc.",
        },
        403,
      );
    return json(route, PRINCIPAL);
  });
  await page.route(IDENTITY + "/authorize**", (route) => {
    const url = new URL(route.request().url());
    state.authorizations.push(Object.fromEntries(url.searchParams));
    const callback = new URL(url.searchParams.get("redirect_uri"));
    callback.searchParams.set("code", "browser-fixture-code");
    if (!options.missingState)
      callback.searchParams.set(
        "state",
        options.badState ? "unexpected-state" : url.searchParams.get("state"),
      );
    return route.fulfill({
      status: 200,
      contentType: "text/html",
      body:
        "<!doctype html><title>Test identity provider</title><script>location.replace(" +
        JSON.stringify(callback.href) +
        ")</script>",
    });
  });
  await page.route(IDENTITY + "/token", (route) => {
    const fields = Object.fromEntries(
      new URLSearchParams(route.request().postData() || ""),
    );
    state.exchanges.push(fields);
    return json(
      route,
      options.idOnly
        ? { id_token: accessToken, token_type: "Bearer", expires_in: 1800 }
        : { access_token: accessToken, token_type: "Bearer", expires_in: 1800 },
    );
  });
  await page.route(IDENTITY + "/register", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<h1>Provider registration</h1>",
    }),
  );
  await page.route(IDENTITY + "/reset", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<h1>Provider password recovery</h1>",
    }),
  );
  await page.route(IDENTITY + "/account", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<h1>Provider account</h1>",
    }),
  );
  return { state, config, accessToken };
}

async function startLogin(page, next = "/apps") {
  await page.goto("/login?next=" + encodeURIComponent(next));
  await page
    .getByRole("button", { name: "Tiếp tục đăng nhập", exact: true })
    .click();
}

test.describe("Identity browser protocol (deterministic fixture)", () => {
  test("anonymous protected routes lead to login and keep business UI out of the page", async ({
    page,
  }) => {
    await installIdentityFixture(page);
    for (const path of ["/app", "/studio", "/apps", "/account"]) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { name: "Đăng nhập", exact: true }),
      ).toBeVisible();
      await expect(page.locator(".ovf-workbench")).toHaveCount(0);
      await expect(page).toHaveURL(/\/login(?:\?|$)/);
    }
    await expect(
      page.getByText("Đăng nhập phát triển", { exact: true }),
    ).toHaveCount(0);
    await expect(
      page.getByText("Máy chủ kết nối", { exact: true }),
    ).toHaveCount(0);
  });

  test("registration and recovery hand off to the configured identity provider", async ({
    page,
  }) => {
    await installIdentityFixture(page);
    await page.goto("/signup");
    await expect(
      page.locator('a[href="' + IDENTITY + '/register"]'),
    ).toBeVisible();
    await expect(page.locator("input[type=password]")).toHaveCount(0);
    await page.locator('a[href="' + IDENTITY + '/register"]').click();
    await expect(
      page.getByRole("heading", { name: "Provider registration" }),
    ).toBeVisible();
    await page.goto(BASE_URL + "/forgot-password");
    await page.locator('a[href="' + IDENTITY + '/reset"]').click();
    await expect(
      page.getByRole("heading", { name: "Provider password recovery" }),
    ).toBeVisible();
  });

  test("PKCE login uses a fixed callback, matches the verifier, exchanges only once and opens the launcher", async ({
    page,
  }) => {
    const { state } = await installIdentityFixture(page);
    await startLogin(page);
    await expect(
      page.getByRole("heading", { name: "Ứng dụng của bạn", exact: true }),
    ).toBeVisible();
    expect(state.authorizations).toHaveLength(1);
    expect(state.exchanges).toHaveLength(1);
    const authorization = state.authorizations[0];
    const exchange = state.exchanges[0];
    expect(authorization.response_type).toBe("code");
    expect(authorization.code_challenge_method).toBe("S256");
    expect(authorization.redirect_uri).toBe(BASE_URL + "/auth/callback");
    expect(exchange.redirect_uri).toBe(authorization.redirect_uri);
    expect(exchange.grant_type).toBe("authorization_code");
    expect(exchange.code_verifier.length).toBeGreaterThanOrEqual(43);
    expect(
      createHash("sha256").update(exchange.code_verifier).digest("base64url"),
    ).toBe(authorization.code_challenge);
    expect(exchange.client_secret).toBeUndefined();
    await expect(
      page.getByText("Đăng nhập phát triển", { exact: true }),
    ).toHaveCount(0);
  });

  test("a valid identity without tenant membership waits for access and cannot open Workbench", async ({
    page,
  }) => {
    await installIdentityFixture(page, { pending: true });
    await startLogin(page);
    await expect(
      page.getByRole("heading", {
        name: "Chờ cấp quyền truy cập",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(".ovf-workbench")).toHaveCount(0);
    await page.goto("/app");
    await expect(
      page.getByRole("heading", {
        name: "Chờ cấp quyền truy cập",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(".ovf-workbench")).toHaveCount(0);
    await expect(
      page.getByRole("button", {
        name: "Kiểm tra quyền truy cập",
        exact: true,
      }),
    ).toBeVisible();
  });

  test("callback state mismatch is rejected before exchanging a code", async ({
    page,
  }) => {
    const { state } = await installIdentityFixture(page, { badState: true });
    await startLogin(page);
    await expect(page.getByRole("alert").first()).toBeVisible();
    expect(state.exchanges).toHaveLength(0);
    await expect(page.locator(".ovf-workbench")).toHaveCount(0);
    expect(
      await page.evaluate(() => sessionStorage.getItem("ovf:session:token")),
    ).toBeNull();
  });

  test("callback with missing state is rejected and cannot silently authenticate", async ({
    page,
  }) => {
    const { state } = await installIdentityFixture(page, {
      missingState: true,
    });
    await startLogin(page);
    await expect(page.getByRole("alert").first()).toBeVisible();
    expect(state.exchanges).toHaveLength(0);
    await expect(page.locator(".ovf-workbench")).toHaveCount(0);
  });

  test("ID-token-only response cannot become an API bearer session", async ({
    page,
  }) => {
    const { state } = await installIdentityFixture(page, { idOnly: true });
    await startLogin(page);
    await expect(page.getByRole("alert").first()).toBeVisible();
    expect(state.exchanges).toHaveLength(1);
    expect(state.meCalls).toBe(0);
    expect(
      await page.evaluate(() => sessionStorage.getItem("ovf:session:token")),
    ).toBeNull();
    await expect(page.locator(".ovf-workbench")).toHaveCount(0);
  });

  test("external return URLs are replaced by the local launcher", async ({
    page,
  }) => {
    await installIdentityFixture(page);
    await startLogin(page, "https://untrusted.example/steal");
    await expect(
      page.getByRole("heading", { name: "Ứng dụng của bạn", exact: true }),
    ).toBeVisible();
    await expect(page).toHaveURL(BASE_URL + "/apps");
  });

  test("logout clears the browser token and subsequent private navigation requires login", async ({
    page,
  }) => {
    await installIdentityFixture(page);
    await startLogin(page);
    await expect(
      page.getByRole("heading", { name: "Ứng dụng của bạn", exact: true }),
    ).toBeVisible();
    await page.goto("/account");
    await expect(
      page.getByRole("heading", { name: "Tài khoản của tôi", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Đăng xuất", exact: true }).click();
    expect(
      await page.evaluate(() => sessionStorage.getItem("ovf:session:token")),
    ).toBeNull();
    await page.goto("/app");
    await expect(
      page.getByRole("heading", { name: "Đăng nhập", exact: true }),
    ).toBeVisible();
  });

  test("invalid stored credentials are removed instead of opening the launcher", async ({
    page,
  }) => {
    const { accessToken } = await installIdentityFixture(page, {
      invalid: true,
    });
    await page.addInitScript(
      (token) => sessionStorage.setItem("ovf:session:token", token),
      accessToken,
    );
    await page.goto("/apps");
    await expect(
      page.getByRole("heading", { name: "Đăng nhập", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("alert").first()).toBeVisible();
    expect(
      await page.evaluate(() => sessionStorage.getItem("ovf:session:token")),
    ).toBeNull();
    await expect(page.locator(".ovf-workbench")).toHaveCount(0);
  });

  test("temporary configuration failure offers retry and then resumes sign-in", async ({
    page,
  }) => {
    const { config } = await installIdentityFixture(page);
    let failed = true;
    await page.route("**/api/auth/config", (route) =>
      route.fulfill({
        status: failed ? 503 : 200,
        contentType: "application/json",
        body: JSON.stringify(failed ? { error: "unavailable" } : config),
      }),
    );
    await page.goto("/login");
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page.locator(".ovf-workbench")).toHaveCount(0);
    failed = false;
    await page
      .getByRole("button", { name: "Kiểm tra lại", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Tiếp tục đăng nhập", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("expired stored tokens are removed before sending them to a protected API", async ({
    page,
  }) => {
    const { state, accessToken } = await installIdentityFixture(page, {
      exp: Math.floor(Date.now() / 1000) - 60,
    });
    await page.addInitScript(
      (token) => sessionStorage.setItem("ovf:session:token", token),
      accessToken,
    );
    await page.goto("/apps");
    await expect(
      page.getByRole("heading", { name: "Đăng nhập", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("alert").first()).toBeVisible();
    expect(state.meCalls).toBe(0);
    expect(
      await page.evaluate(() => sessionStorage.getItem("ovf:session:token")),
    ).toBeNull();
  });

  test("a viewer cannot enter Studio by navigating directly", async ({
    page,
  }) => {
    await installIdentityFixture(page);
    await startLogin(page, "/studio");
    await expect(
      page.getByRole("heading", {
        name: "Bạn chưa có quyền vào Studio",
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.locator(".ovf-workbench")).toHaveCount(0);
  });

  test("Desktop checks a new server without credentials and clears the old session before switching", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.__TAURI_INTERNALS__ = {
        invoke: async () => ({ default_api_url: "" }),
      };
    });
    const { config } = await installIdentityFixture(page);
    const target = "https://new-api.test";
    const requests = [];
    await page
      .context()
      .addCookies([
        {
          name: "probe-cookie",
          value: "must-not-be-forwarded",
          url: target,
          secure: true,
          sameSite: "None",
        },
      ]);
    await page.route(target + "/api/**", async (route) => {
      requests.push({
        path: new URL(route.request().url()).pathname,
        headers: await route.request().allHeaders(),
      });
      const body = route.request().url().endsWith("/auth/config")
        ? config
        : {
            status: "ok",
            mode: "development",
            documents_enabled: true,
            storage_backend: "memory",
            auth_mode: "oidc_jwks",
          };
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify(body),
        headers: { "access-control-allow-origin": new URL(BASE_URL).origin },
      });
    });
    await startLogin(page);
    await expect(
      page.getByRole("heading", { name: "Ứng dụng của bạn", exact: true }),
    ).toBeVisible();
    await page.goto("/account");
    await page.getByText("Máy chủ kết nối", { exact: true }).click();
    await page.getByLabel("Địa chỉ máy chủ", { exact: true }).fill(target);
    await page
      .getByRole("button", { name: "Kiểm tra và kết nối", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Đăng nhập", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Tiếp tục đăng nhập", exact: true }),
    ).toBeVisible();
    expect(
      requests.some((request) => request.path === "/api/health"),
    ).toBeTruthy();
    expect(
      requests.every(
        (request) =>
          request.headers.authorization === undefined &&
          request.headers.cookie === undefined,
      ),
    ).toBeTruthy();
    expect(
      await page.evaluate(() => sessionStorage.getItem("ovf:session:token")),
    ).toBeNull();
    expect(
      await page.evaluate(() => localStorage.getItem("ovf:api_base_url")),
    ).toBe(target);
    await expect(page.locator(".ovf-workbench")).toHaveCount(0);
  });

  test("the launcher and business overview stay usable at narrow widths", async ({ page }) => {
    await installIdentityFixture(page);
    const doc = { app: "demo", label: "Đề nghị thanh toán", name: "Claim", version: 1, fields: [] };
    const doctypes = [doc, { ...doc, is_child: true, name: "Row", label: "Dòng con" }];
    await page.route("**/api/apps", route => route.fulfill({
      json: [{ id: "demo", label: "Ứng dụng mẫu", version: 1, dependencies: [], doctypes }],
    }));
    await page.route("**/api/doctypes", route => route.fulfill({ json: doctypes }));
    await page.route("**/api/events", route => route.fulfill({ status: 204 }));
    await page.route("**/api/custom-doctypes", route => route.fulfill({ json: [] }));
    await page.route("**/api/permissions**", route => route.fulfill({ json: [] }));
    await startLogin(page);
    const app = page.getByRole("link", { name: "Mở Ứng dụng mẫu" });
    await expect(app).toBeVisible();
    await page.getByRole("button", { name: "Dạng danh sách" }).click();
    await expect(app).toHaveAttribute("href", "/app?app=demo");
    await expect(page.locator(".ov-directory")).toHaveAttribute("data-list", "true");
    const search = page.getByLabel("Tìm ứng dụng");
    await search.fill("khong khop");
    await expect(app).toHaveCount(0);
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await search.fill("ung dung");
    await expect(app).toBeVisible();
    await page.setViewportSize({ width: 360, height: 780 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("link", { name: "Mở không gian làm việc" }).click();
    await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
    await page.getByRole("button", { name: "Menu điều hướng" }).click();
    const home = page.locator("#workbench-nav");
    const filter = home.getByRole("searchbox");
    await filter.fill("de nghi");
    await expect(home.getByText(doc.label)).toBeVisible();
    await expect(home.getByText("Dòng con")).toHaveCount(0);
    await filter.fill("không khớp");
    await expect(home.getByText(doc.label)).toHaveCount(0);
    await filter.press("Escape");
    await expect(filter).toBeFocused();
    await expect(home.getByText(doc.label)).toBeVisible();
    expect(await home.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  });

  test("mobile login offers keyboard-accessible real sign-in without horizontal overflow", async ({
    page,
  }) => {
    await installIdentityFixture(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/login");
    const button = page.getByRole("button", {
      name: "Tiếp tục đăng nhập",
      exact: true,
    });
    await expect(button).toBeVisible();
    await button.focus();
    await expect(button).toBeFocused();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBeTruthy();
    if (process.env.OVF_QA_SCREENSHOTS)
      await page.screenshot({
        path: process.env.OVF_QA_SCREENSHOTS + "/identity-login-mobile.jpg",
        type: "jpeg",
        quality: 80,
      });
  });
});

test.describe("Identity live API", () => {
  test("real API verifies development entry, launcher and account before opening the shared Workbench", async ({
    page,
  }) => {
    test.skip(!ADMIN_TOKEN, "OVF_E2E_TOKEN must be provided by CI or caller");
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/login");
    await page.getByText("Đăng nhập phát triển", { exact: true }).click();
    await page
      .getByLabel("Mã truy cập phát triển", { exact: true })
      .fill(ADMIN_TOKEN);
    await page
      .getByRole("button", { name: "Xác minh và đăng nhập", exact: true })
      .click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
    await page.getByRole("button", { name: "Ứng dụng của tôi", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Ứng dụng của bạn", exact: true }),
    ).toBeVisible();
    if (process.env.OVF_QA_SCREENSHOTS)
      await page.screenshot({
        path: process.env.OVF_QA_SCREENSHOTS + "/identity-launcher.jpg",
        type: "jpeg",
        quality: 80,
      });
    await page.goto("/account");
    await expect(
      page.getByRole("heading", { name: "Tài khoản của tôi", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("alice", { exact: true }).first(),
    ).toBeVisible();
    await page.goto("/apps");
    await page
      .getByRole("link", { name: "Mở không gian làm việc", exact: true })
      .click();
    await expect(page.locator(".ovf-workbench")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("real development verifier rejects a fabricated token", async ({
    page,
  }) => {
    test.skip(
      !ADMIN_TOKEN,
      "Live development identity requires the configured test API",
    );
    await page.goto("/login");
    await page.getByText("Đăng nhập phát triển", { exact: true }).click();
    await page
      .getByLabel("Mã truy cập phát triển", { exact: true })
      .fill("not.a.verified-token");
    await page
      .getByRole("button", { name: "Xác minh và đăng nhập", exact: true })
      .click();
    await expect(page.getByRole("alert").first()).toBeVisible();
    await expect(page.locator(".ovf-workbench")).toHaveCount(0);
    expect(
      await page.evaluate(() => sessionStorage.getItem("ovf:session:token")),
    ).toBeNull();
  });

  test("switching between account, applications and Workbench preserves an unsaved form", async ({
    page,
  }) => {
    test.skip(
      !ADMIN_TOKEN,
      "Live development identity requires the configured test API",
    );
    await loginToWorkbench(page, ADMIN_TOKEN);
    await page
      .locator("#workbench-nav")
      .getByRole("button", { name: "Danh mục", exact: true })
      .click();
    await page
      .getByRole("button", { name: "+ Tạo mới", exact: true })
      .first()
      .click();
    await page.locator('input[name="category_code"]').fill("IDENTITY-UNSAVED");
    // SPA navigation preserves the one mounted Dockview instance.
    await page
      .getByRole("button", { name: "Ứng dụng của tôi", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Ứng dụng của bạn", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Mở không gian làm việc", exact: true })
      .click();
    await expect(page.locator('input[name="category_code"]')).toHaveValue(
      "IDENTITY-UNSAVED",
    );
  });
});


test("configured Google entry preserves PKCE and uses only the configured provider hint", async ({ page }) => {
  const { state } = await installIdentityFixture(page, { googleProvider: "google-upstream-id" });
  await page.goto("/login");
  await page.getByRole("button", { name: "Tiếp tục với Google", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
  expect(state.authorizations).toHaveLength(1);
  expect(state.authorizations[0].idp_hint).toBe("google-upstream-id");
  expect(state.authorizations[0].code_challenge_method).toBe("S256");
  expect(new URL(state.authorizations[0].redirect_uri).pathname).toBe("/auth/callback");
});

test("My work opens the selected document, filters assignments and restores the personal layout", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await installIdentityFixture(page);
  const doc = { app: "demo", name: "Claim", label: "Đề nghị thanh toán", fields: [], version: 1 };
  const rows = ["Khảo sát", "Đo đạc", "Hoàn tất", "Đã giao"].map((body, i) => ({
    id: "assignment" + i, document_id: "22222222-2222-4222-8222-22222222222" + i,
    app: doc.app, doctype: doc.name, body, doc_no: "KS-0" + i,
    status: i === 2 ? "submitted" : "draft", created_at: new Date().toISOString(),
    created_by: i === 3 ? PRINCIPAL.user_id : "Sender", assignee_user_id: "User",
  }));
  const respond = json => route => route.fulfill({ json });
  await page.route("**/api/apps", respond([{ id: "demo", label: "Demo", version: 1, dependencies: [], doctypes: [doc] }]));
  await page.route("**/api/doctypes", respond([doc]));
  for (const path of ["custom-doctypes", "permissions**", "docs/**/attachments"]) {
    await page.route("**/api/" + path, respond([]));
  }
  await page.route("**/api/events", route => route.fulfill({ status: 204 }));
  await page.route("**/api/work-queue?sent=false", respond(rows.slice(0, 3)));
  await page.route("**/api/work-queue?sent=true", respond(rows.slice(3)));
  for (const row of rows) {
    await page.route("**/api/docs/demo/Claim/" + row.document_id, respond({
      ...row, id: row.document_id, version: 1, data: { title: "Phiếu " + row.body, amount_vnd: "12450000" },
    }));
  }
  await startLogin(page, "/app");
  const button = name => page.getByRole("button", { name });
  const layout = async name => {
    await button("Bố cục").click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  };
  await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
  await layout("Việc của tôi");
  await expect(page.locator(".wh-row")).toHaveCount(2);
  await expect(page.locator(".wh-detail")).toContainText("12.450.000");
  await button(/Đo đạc/).click();
  await expect(page.locator(".wh-detail")).toContainText("Phiếu Đo đạc");
  await button("Tìm việc").click();
  await page.getByPlaceholder("Tìm việc, mã phiếu, người gửi…").fill("khao sat");
  await expect(page.locator(".wh-row")).toHaveCount(1);
  await expect(page.locator(".wh-detail")).toContainText("Phiếu Khảo sát");
  await button("Tìm việc").click();
  await button("Đã gửi").click();
  await expect(page.locator(".wh-detail")).toContainText("Phiếu Đã giao");
  await button("Đã hoàn thành").click();
  await expect(page.locator(".wh-detail")).toContainText("Phiếu Hoàn tất");
  await layout("Đa nhiệm");
  await expect(page.locator(".wh-recents")).toBeVisible();
  await layout("Trang chủ");
  await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
  await layout("Việc của tôi");
  await expect(page.locator(".wh-detail")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 780 });
  await expect(page.locator(".wh-detail")).toHaveCount(0);
  await button(/Đo đạc/).click();
  await expect(page.locator(".wh-detail")).toContainText("Phiếu Đo đạc");
  await expect(button("Mở phiếu")).toBeVisible();
  await button("Về danh sách").click();
  await expect(page.locator(".wh-row")).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test("AI navigation switches by intent, uses ready tenant services and keeps a single Dockview tab", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await installIdentityFixture(page);
  const respond = json => route => route.fulfill({ json });
  const doc = { app: "erp_core", name: "Ledger", label: "Sổ cái", version: 1,
    fields: [{ name: "title", label: "Tiêu đề", field_type: "text", in_list_view: true }] };
  await page.route("**/api/apps", respond([{ id: "erp_core", label: "OpenViet ERP", version: 1, dependencies: [], doctypes: [doc] }]));
  await page.route("**/api/doctypes", respond([doc]));
  await page.route("**/api/doctypes/erp_core/Ledger", respond(doc));
  await page.route("**/api/docs/erp_core/Ledger**", respond({ total: 0, items: [], offset: 0, limit: 20 }));
  await page.route("**/api/form-layouts/**", respond({ fields: {} }));
  for (const path of ["custom-doctypes", "permissions**", "saved-views**", "marketplace/catalog"]) {
    await page.route("**/api/" + path, respond([]));
  }
  await page.route("**/api/events", route => route.fulfill({ status: 204 }));
  await page.route("**/api/marketplace/service-apps", respond([
    { app_id: "openviet_gis", enabled: true, status: "ready", origin: "https://gis.example.test" },
  ]));
  await page.context().route("https://gis.example.test/**", route => route.fulfill({ body: "GIS" }));
  await startLogin(page, "/app");
  const button = name => page.getByRole("button", { name, exact: true });
  await button("OpenViet AI").click();
  const input = page.getByRole("textbox", { name: "Nhập lệnh AI" });
  await expect(input).toBeFocused();
  const send = async text => { await input.fill(text); await input.press("Enter"); };
  await send("cho tôi xem bảng lương nhân viên");
  await expect(page).toHaveURL(/\/app\?app=erp_core$/);
  await expect(page.getByRole("region", { name: "Không gian nghiệp vụ" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Trang chủ Framework" })).not.toBeVisible();
  const ledger = page.locator(".dv-tab").filter({ hasText: "Sổ cái" });
  await expect(ledger).toHaveCount(0);
  await send("mo so cai");
  await expect(ledger).toBeVisible();
  await page.getByText("Cột", { exact: true }).click();
  const column = page.locator(".wb-column-picker-content input[type=checkbox]").first();
  await column.uncheck();
  await expect(column).not.toBeChecked();
  await page.getByText("Cột", { exact: true }).click();
  await send("mo so cai");
  await expect(ledger).toHaveCount(1);
  await button("OpenViet AI").click();
  await expect(page.locator(".ovf-surface:not([hidden]) .dv-tab").filter({ hasText: "OpenViet AI" })).toHaveCount(1);
  await send("mở ERP hoặc GIS");
  await expect(page.getByText("Bạn muốn mở mục nào?")).toBeVisible();
  await send("xóa hóa đơn ERP");
  await expect(page.getByText(/Không có dữ liệu nào được thay đổi/)).toBeVisible();
  await send("mở https://other.example.test");
  await send("xyzabc");
  await expect(page.getByText(/Chưa tìm thấy đích/)).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
  await input.fill("chuyển sang OpenVietGIS");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".wh-detail")).toHaveCount(0);
  await expect(input).toHaveValue("chuyển sang OpenVietGIS");
  await page.setViewportSize({ width: 1360, height: 860 });
  await expect(input).toHaveValue("chuyển sang OpenVietGIS");
  const popup = page.waitForEvent("popup");
  await send("tôi muốn xem bản đồ địa chính");
  const gis = await popup;
  await expect(gis).toHaveURL("https://gis.example.test/");
  await gis.close();
  await button("Về Framework").first().click();
  await expect(page).toHaveURL(/\/app$/);
  await button("Mở OpenViet ERP").click();
  await expect(ledger).toBeVisible();
  await expect(column).not.toBeVisible();
  await button("Chợ ứng dụng").click();
  await expect(page).toHaveURL(/\/catalog$/);
  expect(errors).toEqual([]);
});

test("AI navigation on mobile excludes stopped services and arbitrary links", async ({ page }) => {
  await installIdentityFixture(page);
  for (const path of ["custom-doctypes", "permissions**", "doctypes"]) {
    await page.route("**/api/" + path, route => route.fulfill({ json: [] }));
  }
  await page.route("**/api/events", route => route.fulfill({ status: 204 }));
  await page.route("**/api/marketplace/service-apps", route => route.fulfill({ json: [
    { app_id: "openviet_erp", enabled: false, status: "stopped", origin: "https://erp.example.test" },
    { app_id: "openviet_gis", enabled: true, status: "ready", origin: "javascript:void(0)" },
  ] }));
  await page.setViewportSize({ width: 390, height: 844 });
  await startLogin(page, "/app");
  await page.getByRole("button", { name: "Menu điều hướng" }).click();
  await page.getByRole("button", { name: "OpenViet AI" }).click();
  const input = page.getByRole("textbox", { name: "Nhập lệnh AI" });
  await input.fill("chuyển sang GIS");
  await input.press("Enter");
  await expect(page.getByText(/Chưa tìm thấy đích/)).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
  await input.fill("mở thông báo");
  await input.press("Enter");
  await expect(page.locator(".dv-tab").filter({ hasText: "Thông báo" })).toBeVisible();
});

test("Cloud hands a file to GIS and resumes an interrupted WebP publication",async({page,context})=>{
  test.setTimeout(90000);
  await installIdentityFixture(page);
  const origin="https://maps.example.test",store="https://objects.example.test";
  for(const path of ["custom-doctypes","permissions**","doctypes","cloud/providers"]){
    await page.route("**/api/"+path,r=>r.fulfill({json:[]}));
  }
  await page.route("**/api/cloud/files**",r=>r.fulfill({json:{items:[]}}));
  await page.route("**/api/marketplace/service-apps",r=>r.fulfill({json:[{
    app_id:"openviet_gis_server",enabled:true,digest:"gis-qa",status:"ready",origin
  }]}));
  const {readFile}=await import("node:fs/promises");
  const load=name=>readFile(new URL("../deploy/service-apps/"+name,import.meta.url),"utf8");
  const html=(await load("gis-server.html")).replace("__STORAGE__",store)
    .replace("__FRAMEWORK__",new URL(BASE_URL).origin).replace("__TENANT__","qa");
  const script=await load("multipart.mjs");
  const uploads=[],layers=[],sent=[];
  let parts;
  await context.route(origin+"/**",async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;
    expect(req.headers().authorization).toBeUndefined();
    const ok=json=>route.fulfill({json});
    if(path==="/__ovf/publish")return route.fulfill({contentType:"text/html",body:html,
      headers:{"content-security-policy":"default-src 'none'; connect-src 'self' "+store+"; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'"}});
    if(path==="/__ovf/multipart.mjs")return route.fulfill({contentType:"text/javascript",body:script});
    if(path.endsWith("/me"))return ok({id:"alice",display_name:"Alice"});
    if(path.endsWith("/me/organizations"))return ok([{id:"org",slug:"ovf-qa",name:"QA"}]);
    if(path.endsWith("/projects"))return ok([{id:"map",name:"Map"}]);
    if(path.endsWith("/auth/csrf"))return ok({token:"qa"});
    if(path.endsWith("/cloud-storage/quota"))return ok({uploads_enabled:true,available_bytes:64*1024**3,reserved_bytes:0});
    if(path.endsWith("/raster/layers"))return ok({items:layers});
    if(req.method()==="POST")expect(req.headers()["x-openvietgis-csrf"]).toBe("qa");
    if(path.endsWith("/cloud-uploads")){
      if(req.method()==="GET")return ok({items:uploads});
      expect(uploads).toHaveLength(0);
      const data=req.postDataJSON();parts=data.parts;
      expect(parts).toHaveLength(2);
      uploads.push({id:"one",filename:data.filename,part_count:2,total_bytes:17*1024**2,revision:2,state:"uploading",
        expires_at:new Date(Date.now()+3600000).toISOString(),created_at:new Date().toISOString()});
      return ok(uploads[0]);
    }
    if(path.endsWith("/one"))return ok(uploads[0]);
    if(path.endsWith("/resume")){expect(req.postDataJSON().parts).toEqual(parts);return ok(uploads[0]);}
    if(path.endsWith("/presign")){
      const p=parts[Number(path.split("/").at(-2))-1];
      return ok({url:store+"/part/"+p.number,method:"PUT",expires_in_seconds:120,
        headers:{"content-length":String(p.size),"x-amz-checksum-sha256":p.checksum_sha256}});
    }
    if(path.endsWith("/complete")){
      expect(sent).toEqual([1,2,2]);uploads[0].state="committed";return ok(uploads[0]);
    }
    if(path.endsWith("/from-cloud-upload")){
      expect(req.postDataJSON()).toMatchObject({upload_id:"one",render:"rgb"});
      layers.push({id:"xyz",name:"Field",webp:{format:"pmtiles",tile_format:"webp",tiles:82}});
      return ok(layers[0]);
    }
    return route.abort();
  });
  await context.route(store+"/**",async route=>{
    const req=route.request(),i=Number(req.url().split("/").pop());
    const headers={"access-control-allow-origin":origin,"access-control-allow-methods":"PUT",
      "access-control-allow-headers":"x-amz-checksum-sha256,content-type"};
    if(req.method()==="OPTIONS")return route.fulfill({status:204,headers});
    expect(req.headers().authorization).toBeUndefined();
    expect(req.headers().cookie).toBeUndefined();
    expect(req.headers()["x-amz-checksum-sha256"]).toBe(parts[i-1].checksum_sha256);
    sent.push(i);
    return route.fulfill({status:sent.length===2?503:200,headers,body:""});
  });
  await startLogin(page,"/app");
  await page.getByRole("button",{name:"OpenVietCloud",exact:true}).click();
  const opened=page.waitForEvent("popup");
  page.once("dialog",dialog=>dialog.accept());
  await page.getByLabel("Chọn ảnh flycam").setInputFiles({name:"Field.tif",mimeType:"image/tiff",buffer:Buffer.alloc(17*1024**2,5)});
  const popup=await opened;
  await expect(popup.locator("#layer")).toHaveValue("Field");
  await popup.locator("#submit").click();
  await expect(popup.locator("#status")).toContainText("từ chối phần 2",{timeout:25000});
  await expect(popup.locator("#sessions")).toContainText("Tiếp tục");
  await popup.locator("#submit").click();
  await expect(popup.locator("#sessions")).toContainText("Đã lưu",{timeout:25000});
  expect(layers).toEqual([]);
  popup.on("dialog",d=>d.accept(d.type()==="prompt"?"Field":undefined));
  await popup.locator("#sessions").getByText("Xuất bản",{exact:true}).click();
  await expect(popup.getByLabel("XYZ Field")).toHaveValue(/\.webp$/);
  await expect(popup.getByText("TileJSON")).toHaveAttribute("href",/xyz\/tilejson$/);
  await expect(popup.locator("#layers")).toContainText("82 ô ảnh");
});

test("AI navigation opens one shared Cloud tab and supports scoped search, preview and upload", async ({ page }) => {
  await installIdentityFixture(page);
  await page.route("**/api/cloud/providers",route=>route.fulfill({json:[]}));
  for (const path of ["custom-doctypes", "permissions**", "doctypes", "marketplace/service-apps"]) {
    await page.route("**/api/" + path, route => route.fulfill({ json: [] }));
  }
  await page.route("**/api/events", route => route.fulfill({ status: 204 }));
  const id = "12345678-1234-1234-1234-123456789abc";
  const doc = { app: "demo", doctype: "Note", id, title: "Đề nghị", doc_no: "HT-01" };
  const files = [{ ...doc, document_id: id, filename: "Report.txt", size_bytes: 3, content_type: "text/plain", created_at: new Date().toISOString(), created_by: "alice" }];
  await page.route("**/api/cloud/files**", route => {
    const q = new URL(route.request().url()).searchParams.get("q");
    return route.fulfill({ json: { items: files.filter(row => row.filename.includes(q)) } });
  });
  await page.route("**/api/attachments/*/download", route => route.fulfill({ contentType: "text/plain", body: "abc" }));
  await page.route("**/api/search?**", route => route.fulfill({ json: { items: [doc] } }));
  await page.route("**/api/docs/demo/Note/*/attachments", route => {
    const filename = decodeURIComponent(route.request().headers()["x-filename-utf8"]);
    files.push({ ...files[0], id: "another", filename });
    return route.fulfill({ status: 201, json: files[1] });
  });
  await startLogin(page, "/app");
  const button = name => page.getByRole("button", { name, exact: true });
  await button("OpenViet AI").click();
  const command = page.getByRole("textbox", { name: "Nhập lệnh AI" });
  await command.fill("mở kho tệp dùng chung");
  await command.press("Enter");
  await expect(page.getByRole("button", { name: /^Report\.txt/ })).toBeVisible();
  await button("OpenVietCloud").click();
  await expect(page.locator(".dv-tab").filter({ hasText: "OpenVietCloud" })).toHaveCount(1);
  await page.getByPlaceholder("Tìm theo tên tệp").fill("no-such-file");
  await expect(page.getByText("Không tìm thấy tệp phù hợp.")).toBeVisible();
  await page.getByPlaceholder("Tìm theo tên tệp").fill("Report");
  await page.getByRole("button", { name: /^Report\.txt/ }).click();
  await expect(button("Tải xuống")).toBeVisible();
  await button("Đóng xem trước").click();
  await button("Tải lên").click();
  await page.getByPlaceholder(/Tìm tên hoặc mã phiếu/).fill("HT-01");
  await page.getByRole("button", { name: /HT-01/ }).click();
  await page.getByLabel("Chọn tệp tải lên").setInputFiles({ name: "Đề nghị.txt", mimeType: "text/plain", buffer: Buffer.from("abc") });
  await expect(page.getByRole("button", { name: /^Đề nghị\.txt/ })).toBeVisible();
});

test("Business workspaces share one shell and retain separate drafts during app and scope changes", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await installIdentityFixture(page);
  const respond = json => route => route.fulfill({ json });
  const docs = ["Ledger", "Personnel"].map((name, i) => ({
    app: "erp_core", name, label: i ? "Hồ sơ nhân viên" : "Sổ cái", version: 1,
    fields: [{ name: "title", label: "Tiêu đề", field_type: "text", in_list_view: true }],
  }));
  await page.route("**/api/apps", respond([{ id: "erp_core", label: "OpenViet ERP", version: 1, dependencies: [], doctypes: docs }]));
  await page.route("**/api/doctypes", respond(docs));
  for (const doc of docs) {
    await page.route("**/api/doctypes/erp_core/" + doc.name, respond(doc));
    await page.route("**/api/docs/erp_core/" + doc.name + "**", respond({ total: 0, items: [], offset: 0, limit: 20 }));
  }
  for (const path of ["custom-doctypes", "permissions**", "saved-views**", "marketplace/service-apps", "notifications**"]) {
    await page.route("**/api/" + path, respond([]));
  }
  await page.route("**/api/form-layouts/**", respond({ fields: {} }));
  await page.route("**/api/events", route => route.fulfill({ status: 204 }));
  await startLogin(page, "/app");
  const button = name => page.getByRole("button", { name, exact: true });
  const dock = page.locator(".ovf-surface:visible");
  const field = dock.locator('input[name="title"]:visible');
  const nav = label => page.locator("#workbench-nav").getByRole("button", { name: label, exact: true });
  await button("Mở OpenViet ERP").click();
  await nav("Sổ cái").click();
  await expect(dock).toHaveAttribute("data-workspace", "doctype:erp_core:Ledger");
  await button("+ Tạo mới").first().click();
  await field.fill("Nháp kế toán");
  await nav("Hồ sơ nhân viên").click();
  await expect(dock).toHaveAttribute("data-workspace", "doctype:erp_core:Personnel");
  await expect(dock.getByRole("tab", { name: "Sổ cái" })).toHaveCount(0);
  await button("+ Tạo mới").first().click();
  await field.fill("Nháp nhân sự");
  await button("Về Framework").click();
  await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
  await button("Mở OpenViet ERP").click();
  await expect(field).toHaveValue("Nháp nhân sự");
  await nav("Sổ cái").click();
  await expect(field).toHaveValue("Nháp kế toán");
  await expect(page.locator(".ovf-workbench")).toHaveCount(1);
  await expect(page.locator(".wb-activity")).toHaveCount(1);
  await expect(page.locator("#workbench-main")).toHaveCount(1);
  await expect(dock).toHaveCount(1);
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("AI connection and image review only send confirmed inputs and clear the key field", async ({ page }) => {
  await installIdentityFixture(page);
  const button = name => page.getByRole("button", { name, exact: true });
  const state = { provider: "openai", model: "test-vision", vision: true, organization: true, personal: false, can_connect: true };
  const calls = [];
  const credential = "dummy-value-for-browser-test";
  await page.route("**/api/ai/connection", route => {
    const req = route.request();
    if (req.method() === "PUT") {
      expect(req.postDataJSON()).toEqual({ api_key: credential });
      state.personal = true;
    }
    if (req.method() === "DELETE") state.personal = false;
    return route.fulfill({ json: state });
  });
  await page.route("**/api/ai/check", route => {
    expect(route.request().postDataJSON()).toEqual({ source: "personal" });
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/ai/table", route => {
    calls.push(route.request().postDataJSON());
    return route.fulfill({ json: { answer: "Đã kiểm tra ảnh", proposal: [],
      events: [{ tool: "images.validate", status: "completed", extra: credential }] } });
  });
  await startLogin(page, "/app");
  await button("OpenViet AI").click();
  await button("Kết nối AI").click();
  const key = page.getByLabel("API key OpenAI cá nhân");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill(credential);
  await button("Kiểm tra và kết nối").click();
  await expect(key).toHaveCount(0);
  await page.locator(".ovf-ai-account").filter({ hasText: "Khóa cá nhân" }).getByText("Kiểm tra", { exact: true }).click();
  await expect(page.getByText(/Kiểm tra thành công/)).toBeVisible();
  await button("Kết nối AI").click();
  const input = page.getByLabel("Nhập lệnh AI");
  await input.fill("Mở kho tệp");
  const png = await button("OpenViet AI").screenshot();
  const photo = { name: "test.png", mimeType: "image/png", buffer: png };
  const pick = page.getByLabel("Chọn ảnh", { exact: true });
  await expect(pick).toBeHidden();
  await pick.setInputFiles([photo, photo]);
  await button("Gỡ ảnh 2").click();
  await button("Gỡ ảnh 1").click();
  await expect(input).toHaveValue("Mở kho tệp");
  expect(calls).toHaveLength(0);
  await pick.setInputFiles(photo);
  await page.getByLabel("Nguồn xử lý").selectOption("personal");
  await page.getByLabel("Yêu cầu OpenAI").fill("Đọc ảnh");
  await button("Xem dữ liệu gửi").click();
  expect(calls).toHaveLength(0);
  await button("Gửi OpenAI").click();
  await expect(page.getByText("Đã kiểm tra ảnh")).toBeVisible();
  expect(calls).toEqual([{ source: "personal", mode: "ask", prompt: "Đọc ảnh",
    images: [{ mime: "image/png", data: png.toString("base64") }] }]);
  await page.getByText(/Hoạt động ·/).click();
  await expect(page.getByText(/Kiểm tra tệp ảnh/)).toBeVisible();
  await expect(page.locator("body")).not.toContainText(credential);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(credential);
  await button("Kết nối AI").click();
  await button("Ngắt kết nối").click();
  await expect(page.getByText("Đã ngắt kết nối cá nhân.")).toBeVisible();
  await expect(key).toHaveValue("");
});

test("AI artifacts require confirmation, export only selected cells and revoke downloads", async ({ page }) => {
  await installIdentityFixture(page);
  const docs = [
    { app: "erp_core", name: "ExpenseClaim", label: "Phiếu chi", version: 1, fields: [
      { name: "title", label: "Tiêu đề", field_type: "text", in_list_view: true },
      { name: "items", label: "Khoản chi", field_type: "table", child_doctype: "ExpenseItem" },
    ] },
    { app: "erp_core", name: "ExpenseItem", label: "Chi tiết", is_child: true, version: 1,
      fields: [{ name: "description", label: "Nội dung", field_type: "text" }] },
  ];
  const respond = json => route => route.fulfill({ json });
  await page.route("**/api/apps", respond([{ id: "erp_core", label: "OpenViet ERP", version: 1, dependencies: [], doctypes: docs }]));
  await page.route("**/api/doctypes", respond(docs));
  await page.route("**/api/doctypes/erp_core/ExpenseClaim", respond(docs[0]));
  await page.route("**/api/docs/erp_core/ExpenseClaim**", respond({ total: 0, items: [], offset: 0, limit: 20 }));
  await page.route("**/api/form-layouts/**", respond({ fields: {} }));
  await page.route("**/api/saved-views**", respond([]));
  await page.route("**/api/ai/connection", route => route.fulfill({ status: 404 }));
  const calls = [];
  await page.route("**/api/ai/artifacts", route => {
    calls.push(route.request().postDataJSON());
    return route.fulfill({ contentType: "text/csv; charset=utf-8", body: "Nội dung\nMục hai\n" });
  });
  const b = name => page.getByRole("button", { name, exact: true });
  await startLogin(page, "/app");
  await b("Mở OpenViet ERP").click();
  await page.locator("#workbench-nav").getByRole("button", { name: "Phiếu chi" }).click();
  await b("+ Tạo mới").first().click();
  await page.getByText("Dán bảng từ Excel", {exact:true}).click();
  await page.getByLabel("Dữ liệu bảng cần dán").fill("Mục một\nMục hai");
  await b("Thêm các dòng đã dán").click();
  await b("Trợ lý bảng").click();
  await page.getByLabel("Từ dòng").fill("2");
  const prompt = page.getByLabel("Lệnh trên vùng chọn");
  for (const format of ["Excel", "Word", "PDF", "PowerPoint", "ZIP", "CSV"]) {
    await prompt.fill("tạo file " + format);
    await prompt.press("Enter");
    await expect(b("Tạo " + format)).toBeVisible();
    if (format !== "CSV") await b("Hủy").click();
  }
  expect(calls).toHaveLength(0);
  await b("Tạo CSV").click();
  const link = page.getByRole("link", {name: "Tải xuống", exact: true});
  await expect(link).toHaveAttribute("download", "openviet.csv");
  expect(calls).toEqual([{ format: "csv", app: "erp_core", doctype: "ExpenseClaim", table: "items",
    column: "description", first_row: 2, cells: ["Mục hai"], column_label: "Nội dung" }]);
  const url = await link.getAttribute("href");
  const downloading = page.waitForEvent("download");
  await link.click();
  expect((await downloading).suggestedFilename()).toBe("openviet.csv");
  await page.getByLabel("Từ dòng").fill("1");
  await expect(link).toHaveCount(0);
  expect(await page.evaluate(async blob => fetch(blob).then(() => true, () => false), url)).toBe(false);
});
