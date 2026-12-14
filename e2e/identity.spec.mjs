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
  await page.route("**/api/cloud/drive",route=>route.fulfill({json:{items:[],max_bytes:5242880,quota:262144000}}));
  if (!options.firstVisit) await page.addInitScript(() => {
    if (!localStorage.getItem("ovf:appearance:v1")) localStorage.setItem("ovf:appearance:v1", "light");
  });
  const state = { exchanges: [], authorizations: [], meCalls: 0 };
  const accessToken = fixtureToken(options.exp);
  const config = {
    auth_mode: options.developer ? "hs256_dev" : "oidc_jwks",
    oidc_pkce_enabled: !options.developer,
    provider_name: "OpenViet ID",
    google_provider_id: options.googleProvider || null,
    organizations_enabled: Boolean(options.organizations),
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
  await page.route("**/api/marketplace/catalog", route => json(route, []));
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
  await page.route("**/api/team-chat**", route => json(route, { rooms: [], people: [], messages: [] }));
  await page.route("**/api/work-inbox", route => json(route, []));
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
    return json(route, options.portalOnly ? { ...PRINCIPAL, can_access_workbench: false } : options.editor ? {...PRINCIPAL,roles:['editor'],capability_roles:['editor']} : PRINCIPAL);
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

  test("external return URLs are replaced by the canonical home", async ({
    page,
  }) => {
    await installIdentityFixture(page);
    await startLogin(page, "https://untrusted.example/steal");
    await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
    await expect(page).toHaveURL(BASE_URL + "/");
  });

  test("one home before and after login, including legacy links and browser history", async ({ page }) => {
    await installIdentityFixture(page);
    const home = page.getByRole("region", { name: "Trang chủ Framework" });
    await page.goto("/");
    await expect(home).toHaveCount(1);
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
    await page.getByRole("button", { name: "Tiếp tục đăng nhập", exact: true }).click();
    await expect(page).toHaveURL(BASE_URL + "/");
    await expect(page.locator(".ovf-workbench")).toBeVisible();
    await expect(home).toHaveCount(1);
    for (const alias of ["/app", "/app?unknown=1", "/catalog"]) {
      await page.goto(alias);
      await expect(page).toHaveURL(BASE_URL + "/");
      await expect(home).toHaveCount(1);
    }
    await page.getByRole("button", { name: "Mở Việc của tôi" }).click();
    await expect(page).toHaveURL(BASE_URL + "/work");
    await page.goBack();
    await expect(page).toHaveURL(BASE_URL + "/");
    await expect(home).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(BASE_URL + "/work");
    await page.getByRole("button", { name: "Mở trang chủ", exact: true }).click();
    await expect(page).toHaveURL(BASE_URL + "/");
    await expect(home).toHaveCount(1);
  });

  test("developer sign-in uses the same home and respects an explicit library link", async ({ page }) => {
    const { accessToken } = await installIdentityFixture(page, { developer: true });
    await page.goto("/login");
    await page.getByText("Đăng nhập phát triển", { exact: true }).click();
    await page.getByLabel("Mã truy cập phát triển", { exact: true }).fill(accessToken);
    await page.getByTestId("identity-token-submit").click();
    await expect(page).toHaveURL(BASE_URL + "/");
    await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
    await page.goto("/login?next=%2Fapps");
    await expect(page.getByRole("heading", { name: "Ứng dụng của bạn" })).toBeVisible();
    await expect(page).toHaveURL(BASE_URL + "/");
  });

  test("sign-in preserves an explicit work queue destination", async ({ page }) => {
    await installIdentityFixture(page);
    await startLogin(page, "/app?view=workspace&token=discard");
    await expect(page).toHaveURL(BASE_URL + "/app?view=workspace");
    await expect(page.locator(".ovf-workbench")).toBeVisible();
    await expect(page.locator(".ovf-store")).toHaveCount(0);
  });

  test("portal-only users keep their own sign-in destination", async ({ page }) => {
    await installIdentityFixture(page, { portalOnly: true });
    await startLogin(page, "/");
    await expect(page).toHaveURL(BASE_URL + "/portal");
    await expect(page.locator(".ovf-workbench")).toHaveCount(0);
  });

  test("sign-in restores document links without auxiliary query parameters", async ({ page }) => {
    await installIdentityFixture(page);
    const link = "/app?app=demo&doctype=Claim&record=11111111-1111-4111-8111-111111111111";
    await startLogin(page, link + "&token=discard");
    await expect(page).toHaveURL(BASE_URL + link);
    await expect(page.locator(".ovf-workbench")).toBeVisible();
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
    const search = page.getByRole("searchbox", { name: "Tìm ứng dụng", exact: true });
    await search.fill("khong khop");
    await expect(app).toHaveCount(0);
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await search.fill("ung dung");
    await expect(app).toBeVisible();
    await page.setViewportSize({ width: 360, height: 780 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Menu điều hướng" }).click();
    await page.locator("#workbench-nav").getByRole("button", { name: "Trang chủ", exact: true }).click();
    await expect(page).toHaveURL(BASE_URL + "/");
    await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
    await page.goBack();
    await page.getByRole("link", { name: "Mở không gian làm việc" }).click();
    await expect(page).toHaveURL(BASE_URL + "/work");
    await expect(page.getByRole("region", { name: "Việc của tôi" })).toBeVisible();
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
    await page.addInitScript(()=>localStorage.setItem('ovf:appearance:v1','light'));
    await page.goto("/login");
    await page.getByText("Đăng nhập phát triển", { exact: true }).click();
    await page
      .getByLabel("Mã truy cập phát triển", { exact: true })
      .fill(ADMIN_TOKEN);
    await page
      .getByRole("button", { name: "Xác minh và đăng nhập", exact: true })
      .click();
    await expect(page).toHaveURL(BASE_URL + "/");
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
    const account = page.getByRole("dialog", { name: "Tài khoản của tôi" });
    await account.getByText("Thông tin chi tiết", { exact: true }).click();
    await expect(account.getByText("alice", { exact: true }).first()).toBeVisible();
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
    await page.keyboard.press('Escape');
    // SPA navigation preserves the draft after dismissing its modal.
    await page
      .getByRole("button", { name: "Ứng dụng của tôi", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Ứng dụng của bạn", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Mở không gian làm việc", exact: true })
      .click();
    await expect(page.getByRole('region',{name:'Việc của tôi'})).toBeVisible();
    await page.getByRole('button',{name:'Mở Demo App',exact:true}).click();
    await page.locator('#workbench-nav').getByRole('button',{name:'Danh mục',exact:true}).click();
    await page.getByRole('button',{name:'+ Tạo mới',exact:true}).first().click();
    await expect(page.locator('input[name="category_code"]')).toHaveValue(
      "IDENTITY-UNSAVED",
    );
  });
});


test("configured Google entry preserves PKCE and uses only the configured provider hint", async ({ page }) => {
  const { state } = await installIdentityFixture(page, { googleProvider: "google-upstream-id" });
  await page.goto("/login");
  await page.getByRole("button", { name: "Tiếp tục với Google", exact: true }).click();
  await expect(page).toHaveURL(BASE_URL + "/");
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

  await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
  await button("Mở Việc của tôi").click();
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
  await expect(page.locator(".ovf-dockview")).toHaveCount(0);
  await expect(page).toHaveURL(BASE_URL + "/work");
  await page.goto("/app?view=workspace");
  await expect(page.locator(".ovf-work-page:visible")).toHaveCount(1);
  await expect(page.locator(".wh-detail:visible")).toContainText("12.450.000");
  await expect(page.locator(".dv-tab:visible")).toHaveCount(0);
  await page.getByRole("button", {name:"Mở trang chủ",exact:true}).click();
  const intro = page.getByRole("region", { name: "Trang chủ Framework" });
  await expect(intro.getByRole("heading", { name: "OpenViệt", exact: true })).toBeVisible();
  await expect(intro.locator(".ovf-ecosystem .eco-grid")).toHaveCount(1);
  await expect(intro.locator(".ovf-shelves, .ovf-store-tabs, .ovf-explore-more")).toHaveCount(0);
  await expect(intro.getByRole("button", { name: "Truy cập OpenViệt CAD" })).toHaveCount(0);
  await page.reload();
  await expect(intro).toBeVisible();
  await expect(page.locator(".dv-tab:visible")).toHaveCount(0);
  await expect(page.getByText("Xin chào", {exact:true})).toHaveCount(0);
  await button("Mở Việc của tôi").click();
  await expect(page.locator(".wh-detail")).toBeVisible();
  await page.setViewportSize({ width: 360, height: 780 });
  await expect(page.locator(".wh-detail:visible")).toHaveCount(0);
  await button(/Đo đạc/).click();
  await expect(page.locator(".wh-detail")).toContainText("Phiếu Đo đạc");
  await expect(button("Mở phiếu")).toBeVisible();
  await button("Về danh sách").click();
  await expect(page.locator(".wh-row")).toHaveCount(2);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test("AI navigation keeps a single sidebar across Framework and tenant applications", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await installIdentityFixture(page);
  const respond = json => route => route.fulfill({ json });
  const doc = { app: "erp_core", name: "Ledger", label: "Sổ cái", version: 1,
    fields: [{ name: "title", label: "Tiêu đề", field_type: "text", in_list_view: true },
      { name: "notes", label: "Ghi chú", field_type: "text", in_list_view: true }] };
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
  await expect(page).toHaveURL(BASE_URL + "/");
  await expect(page.locator(".dv-tab:visible")).toHaveCount(0);
  const send = async text => { await input.fill(text); await input.press("Enter"); };
  await send("cho tôi xem bảng lương nhân viên");
  await expect(page).toHaveURL(/\/app\?app=erp_core$/);
  await expect(page.getByRole("region", { name: "Không gian nghiệp vụ" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Trang chủ Framework" })).not.toBeVisible();
  const ledger = page.locator('.ovf-surface[data-workspace="doctype:erp_core:Ledger"]:visible');
  await expect(ledger).toHaveCount(0);
  await send("mo so cai");
  await expect(ledger).toBeVisible();
  await page.getByText("Cột", { exact: true }).click();
  const column = page.locator(".wb-column-picker-content").getByRole('checkbox',{name:'Tiêu đề',exact:true});
  await column.uncheck();
  await expect(column).not.toBeChecked();
  await page.getByText("Cột", { exact: true }).click();
  await send("mo so cai");
  await expect(ledger).toHaveCount(1);
  await expect(button("OpenViet AI")).toHaveAttribute("aria-pressed", "true");
  await button("OpenViet AI").click();
  await expect(input).toBeHidden();
  await button("OpenViet AI").click();
  await expect(page.locator(".dv-tab").filter({ hasText: "OpenViet AI" })).toHaveCount(0);
  await expect(page.locator(".ovf-assistant-rail:visible")).toHaveCount(1);
  await send("mở ERP hoặc GIS");
  await expect(page.getByText("Bạn muốn mở mục nào?")).toBeVisible();
  await send("xóa hóa đơn ERP");
  await expect(page.getByText(/Không có dữ liệu nào được thay đổi/)).toBeVisible();
  await send("mở https://other.example.test");
  await send("xyzabc");
  await expect(page.getByText(/Hãy nhập tên ứng dụng thay cho đường dẫn/)).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
  await input.fill("chuyển sang OpenVietGIS");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".wh-detail")).toHaveCount(0);
  await expect(input).toHaveValue("chuyển sang OpenVietGIS");
  await page.setViewportSize({ width: 1360, height: 860 });
  await expect(input).toHaveValue("chuyển sang OpenVietGIS");
  await send("tôi muốn xem bản đồ địa chính");
  await expect(page).toHaveURL(BASE_URL + "/app?app=openviet_gis");
  await expect(page.locator('iframe[title="OpenViet GIS"]')).toHaveAttribute("src", "https://gis.example.test/__ovf/workspace");
  await expect(input).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
  await button("Mở trang chủ").click();
  await expect(page).toHaveURL(BASE_URL + "/");
  await button("Mở OpenViet ERP").click();
  await expect(ledger).toBeVisible();
  await expect(column).not.toBeVisible();
  await button("Mở trang chủ").click();
  await expect(page.getByRole("region", {name: "Trang chủ Framework"})).toBeVisible();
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
  await expect(page.getByText(/OpenViệt GIS chưa có trong danh sách ứng dụng/)).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
  await input.fill("mở thông báo");
  await input.press("Enter");
  await expect(page.getByRole("dialog", { name: "Thông báo" })).toBeVisible();
  await expect(page.locator(".dv-tab").filter({ hasText: "Thông báo" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(input).toBeVisible();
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
  await page.getByRole("button",{name:"Tệp ứng dụng",exact:true}).click();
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

test("AI navigation opens the Framework Cloud page and supports scoped search, preview and upload", async ({ page }) => {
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
  await expect(page.locator(".ovf-ai-matches")).toContainText("Cloud");
  await command.press("Enter");
  await command.press("ArrowUp");
  await expect(command).toHaveValue("mở kho tệp dùng chung");
  await command.clear();
  await button("Tệp ứng dụng").click();
  await expect(page.getByRole("button", { name: /^Report\.txt/ })).toBeVisible();
  await button("OpenVietCloud").click();
  await expect(page).toHaveURL(BASE_URL + "/cloud");
  await expect(page.getByRole("heading", { name: "OpenViệt Cloud" })).toBeVisible();
  await expect(page.locator(".dv-tab:visible")).toHaveCount(0);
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

test("Demo App keeps Framework home controls and draft on desktop and mobile", async ({page}) => {
  await installIdentityFixture(page,{editor:true});
  const respond = json => route => route.fulfill({json});
  const doc = { app:"demo", name:"Claim", label:"Đề nghị thanh toán", version:1,
    fields:[{name:"title",label:"Tiêu đề",field_type:"text",in_list_view:true}] };
  await page.route("**/api/apps",respond([{id:"demo",label:"Demo App",version:1,dependencies:[],doctypes:[doc]}]));
  await page.route("**/api/doctypes",respond([doc]));
  await page.route("**/api/doctypes/demo/Claim",respond(doc));
  await page.route("**/api/docs/demo/Claim**",respond({total:0,items:[],offset:0,limit:20}));
  for (const path of ["custom-doctypes","permissions**","saved-views**","marketplace/service-apps","notifications**","marketplace/catalog","work-queue**"]) {
    await page.route("**/api/"+path,respond([]));
  }
  await page.route("**/api/form-layouts/**",respond({fields:{}}));
  await page.route("**/api/events",route=>route.fulfill({status:204}));
  await startLogin(page,"/");
  const button = name => page.getByRole("button",{name,exact:true});
  const home = button("Mở trang chủ");
  const store = page.getByRole("region",{name:"Trang chủ Framework"});
  await expect(home).toBeVisible();
  const before = await home.boundingBox();
  await button("Truy cập Demo App").click();
  await expect(page).toHaveURL(BASE_URL+"/app?app=demo");
  await expect(home).toBeVisible();
  expect(await home.boundingBox()).toEqual(before);
  await expect(page.locator(".wb-activity")).toContainText("Trang chủ");
  await expect(button("Chọn tổ chức")).toBeVisible();
  await button("Xem thông báo").click();
  await expect(page.getByRole("dialog",{name:"Thông báo"})).toBeVisible();
  await page.keyboard.press("Escape");
  const nav=page.locator("#workbench-nav");
  await nav.getByRole("button",{name:doc.label,exact:true}).click();
  await button("+ Tạo mới").first().click();
  const field=page.locator('.doc-create-form input[name="title"]:visible');
  const checkDraft=async()=>{
    await button("+ Tạo mới").first().click();
    await expect(field).toHaveValue("Nháp Demo");
    await page.keyboard.press("Escape");
    await expect(field).toHaveCount(0);
  };
  await field.fill("Nháp Demo");
  await page.keyboard.press("Escape");
  const account = page.locator(".session-pill");
  const dialog = page.getByRole("dialog",{name:"Tài khoản của tôi"});
  const appUrl = page.url();
  await account.click();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(appUrl);
  await expect(field).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(account).toBeFocused();
  await checkDraft();
  await button("Mở Việc của tôi").click();
  await expect(page.getByRole("region",{name:"Việc của tôi"})).toBeVisible();
  await button("Mở Demo App").click();
  await checkDraft();
  await home.click();
  await expect(store).toBeVisible();
  await button("Truy cập Demo App").click();
  await checkDraft();
  await page.setViewportSize({width:375,height:752});
  await expect(home).toBeInViewport();
  await account.click();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(appUrl);
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await checkDraft();
  await home.click();
  await expect(store).toBeVisible();
  await button("Truy cập Demo App").click();
  await checkDraft();
  await button("Menu điều hướng").click();
  await nav.getByRole("button",{name:"Trang chủ",exact:true}).click();
  await expect(store).toBeVisible();
  await expect(page).toHaveURL(BASE_URL+"/");
});

test("Business workspaces share one shell and retain separate drafts during app and scope changes", async ({ page }) => {
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await installIdentityFixture(page,{editor:true});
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
  const field = page.locator('.doc-create-form input[name="title"]:visible');
  const nav = label => page.locator("#workbench-nav").getByRole("button", { name: label, exact: true });
  await button("Truy cập OpenViệt ERP").click();
  await nav("Sổ cái").click();
  await expect(dock).toHaveAttribute("data-workspace", "doctype:erp_core:Ledger");
  await button("+ Tạo mới").first().click();
  await field.fill("Nháp kế toán");
  await page.keyboard.press('Escape');
  await nav("Hồ sơ nhân viên").click();
  await expect(dock).toHaveAttribute("data-workspace", "doctype:erp_core:Personnel");
  await expect(dock.getByRole("tab", { name: "Sổ cái" })).toHaveCount(0);
  await button("+ Tạo mới").first().click();
  await field.fill("Nháp nhân sự");
  await page.keyboard.press('Escape');
  await button("Mở trang chủ").click();
  await expect(page.getByRole("region", { name: "Trang chủ Framework" })).toBeVisible();
  await button("Truy cập OpenViệt ERP").click();
  await button("+ Tạo mới").first().click();
  await expect(field).toHaveValue("Nháp nhân sự");
  await page.keyboard.press('Escape');
  await nav("Sổ cái").click();
  await button("+ Tạo mới").first().click();
  await expect(field).toHaveValue("Nháp kế toán");
  await page.keyboard.press('Escape');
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
  await button("Cài đặt trò chuyện").click();
  await page.getByLabel("Nguồn AI").selectOption("personal");
  await button("Kết nối AI").click();
  const key = page.getByLabel("API key OpenAI cá nhân");
  await expect(key).toHaveAttribute("type", "password");
  await key.fill(credential);
  await button("Kiểm tra và kết nối").click();
  await expect(key).toHaveCount(0);
  await page.locator(".ovf-ai-account").filter({ hasText: "Khóa cá nhân" }).getByText("Kiểm tra", { exact: true }).click();
  await expect(page.getByText(/Kiểm tra thành công/)).toBeVisible();
  await button("Kết nối AI").click();
  await page.getByLabel("Nguồn xử lý").selectOption("personal");
  await button("Quay lại trò chuyện").click();
  const input = page.getByLabel("Nhập lệnh AI");
  await input.fill("Tổng hợp việc và thông báo");
  await input.press("Enter");
  const history = page.locator(".ovf-ai-history");
  await expect(history.getByText("Tổng hợp việc và thông báo",{exact:true})).toBeVisible();
  const before = page.url();
  const original = await input.elementHandle();
  await input.fill("Mở kho tệp");
  const png = await button("OpenViet AI").screenshot();
  const photo = { name: "test.png", mimeType: "image/png", buffer: png };
  const pick = page.getByLabel("Chọn ảnh", { exact: true });
  await expect(pick).toBeHidden();
  await pick.setInputFiles([photo, photo]);
  await expect(button("Gỡ ảnh 2")).toBeVisible();
  await expect(input).toHaveValue("Mở kho tệp");
  await expect(history).toBeVisible();
  await expect(page).toHaveURL(before);
  expect(await original.evaluate(el=>el.isConnected)).toBe(true);
  await input.press("Enter");
  await expect(page).toHaveURL(before);
  await button("Gỡ ảnh 2").click();
  await button("Gỡ ảnh 1").click();
  await expect(input).toHaveValue("Mở kho tệp");
  expect(calls).toHaveLength(0);
  await pick.setInputFiles(photo);
  await input.fill("Đọc ảnh");
  await input.press("Enter");
  await expect(button("Gửi OpenAI")).toBeVisible();
  await input.fill("Đọc ảnh mới");
  await expect(button("Gửi OpenAI")).toHaveCount(0);
  await input.fill("Đọc ảnh");
  await button("Xem dữ liệu gửi").click();
  expect(calls).toHaveLength(0);
  await button("Gửi OpenAI").click();
  await expect(page.getByText("Đã kiểm tra ảnh")).toBeVisible();
  await expect(history.getByText("Tổng hợp việc và thông báo",{exact:true})).toBeVisible();
  await expect(input).toHaveValue("");
  await expect(button("Gỡ ảnh 1")).toHaveCount(0);
  await expect(page).toHaveURL(before);
  expect(calls).toEqual([{ source: "personal", mode: "ask", prompt: "Đọc ảnh",
    images: [{ mime: "image/png", data: png.toString("base64") }] }]);
  await page.getByText(/Hoạt động ·/).click();
  await expect(page.getByText(/Kiểm tra tệp ảnh/)).toBeVisible();
  await expect(page.locator("body")).not.toContainText(credential);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(credential);
  await button("Cài đặt trò chuyện").click();
  await page.getByLabel("Nguồn AI").selectOption("cloud");
  await button("Quay lại trò chuyện").click();
  await pick.setInputFiles(photo);
  await input.fill("Đọc bằng Cloud");
  await input.press("Enter");
  await expect(button("Gửi OpenViệt Cloud")).toBeVisible();
  await expect(button("Gửi OpenAI")).toHaveCount(0);
  await expect(page.locator(".ovf-assistant-rail input[type=password]")).toHaveCount(0);
  await button("Gỡ ảnh 1").click();
  await button("Cài đặt trò chuyện").click();
  await page.getByLabel("Nguồn AI").selectOption("personal");
  await button("Kết nối AI").click();
  await button("Ngắt kết nối").click();
  await expect(page.getByText("Đã ngắt kết nối cá nhân.")).toBeVisible();
  await expect(key).toHaveValue("");
});

test("AI artifacts require confirmation, export only selected cells and revoke downloads", async ({ page }) => {
  await installIdentityFixture(page,{editor:true});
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
    if (format !== "CSV") await page.getByRole("region",{name:"Trợ lý bảng"}).getByRole("button",{name:"Hủy",exact:true}).click();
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

test("store install prompt keeps appearance open and only consumes a browser prompt once",async({page})=>{
  await installIdentityFixture(page,{firstVisit:true});
  await page.goto("/");
  const dialog=page.getByRole('dialog',{name:'Chọn giao diện'});
  const download=dialog.getByRole('button',{name:'Tải xuống'});
  await expect(download).toBeVisible();
  await page.evaluate(()=>{
    window.installCalls=0;
    const event=new Event('beforeinstallprompt',{cancelable:true});
    Object.assign(event,{prompt:async()=>{window.installCalls++},userChoice:Promise.resolve({outcome:'dismissed'})});
    window.dispatchEvent(event);
  });
  await download.click();
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(()=>window.installCalls)).toBe(1);
  await download.click();
  await expect(dialog.getByRole('status')).toContainText('Chrome');
  expect(await page.evaluate(()=>window.installCalls)).toBe(1);
  await page.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));
  await expect(download).toHaveCount(0);
  await dialog.getByRole('button',{name:'Hồng phấn'}).click();
  await expect(page.locator('html')).toHaveAttribute('data-ovf-palette','rose');
  const actionColor=await page.locator('.ovf-promo > button').first().evaluate(el=>getComputedStyle(el).backgroundColor);
  await expect(page.locator('.ovf-collection-copy button').first()).toHaveCSS('background-color',actionColor);
  await expect(page.locator('.eco-action').first()).toHaveCSS('color',actionColor);
  await dialog.getByRole('button',{name:'Tối',exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.ovf-public-store')).toHaveAttribute('data-theme','dark');
  await expect(page.locator('html')).toHaveAttribute('data-ovf-palette','rose');
  await page.getByRole('button',{name:'Màu chủ đề',exact:true}).click();
  await expect(dialog.getByRole('button',{name:'Hồng phấn'})).toHaveAttribute('aria-pressed','true');
  await dialog.getByRole('button',{name:'Mặc định'}).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-ovf-palette');
  await expect(page.locator('.ovf-promo > button').first()).not.toHaveCSS('background-color',actionColor);
  await dialog.getByRole('button',{name:'Xong'}).click();
  await expect(dialog).toHaveCount(0);
});

test("store appearance and account dialog preserve theme, search and focus", async ({page}) => {
  await installIdentityFixture(page, {firstVisit:true, googleProvider:"google-upstream-id"});
  await page.emulateMedia({ reducedMotion:"reduce", colorScheme:"light" });
  const button = name => page.getByRole("button", {name, exact:true});
  const capture = async name => {
    if (process.env.OVF_QA_SCREENSHOTS) await page.screenshot({path:process.env.OVF_QA_SCREENSHOTS + "/" + name + ".png"});
  };
  await page.goto("/");
  const picker = page.getByRole("dialog", {name:"Chọn giao diện"});
  await expect(picker).toBeVisible();
  await capture("choose-theme");
  await button("Tối").click();
  await expect(picker).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".ovf-public-store")).toHaveAttribute("data-theme", "dark");
  await expect(picker).toHaveCount(0);
  await button("Đăng nhập").click();
  const login = page.getByRole("dialog",{name:"Đăng nhập"});
  await expect(login).toBeVisible();
  await expect(button("Tiếp tục với Google")).toBeVisible();
  await capture("login-dark");
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(BASE_URL + "/");
  await expect(button("Đăng nhập")).toBeFocused();
  await button("Chuyển sang giao diện sáng").click();
  await expect(page.locator(".ovf-public-store")).toHaveAttribute("data-theme","light");
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("searchbox", {name:"Tìm ứng dụng"}).fill("gis");
  await button("Truy cập OpenViệt GIS").click();
  await expect(login).toContainText("Đăng nhập để mở OpenViệt GIS.");
  await capture("login-mobile");
  await button("Đóng").click();
  await expect(page.getByRole("searchbox", {name:"Tìm ứng dụng"})).toHaveValue("gis");
  await button("Truy cập OpenViệt GIS").click();
  await button("Tiếp tục đăng nhập").click();
  await expect(page).toHaveURL(BASE_URL + "/app?app=openviet_gis");
  await expect(page.locator(".ovf-workbench")).toHaveAttribute("data-theme", "light");
  await expect(page.getByText("Ứng dụng chưa sẵn sàng cho tổ chức này.")).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
});

test("store opens details from artwork and launches only from explicit actions", async ({page}) => {
  await installIdentityFixture(page);
  await page.emulateMedia({ reducedMotion:"reduce" });
  const button = name => page.getByRole("button", {name, exact:true});
  const services = ["erp","gis"].map(id => ({app_id:"openviet_"+id, enabled:true, status:"ready", origin:"https://"+id+".example.test"}));
  await page.route("**/api/marketplace/service-apps", route => route.fulfill({json: [...services,
    {app_id:"openviet_cad", enabled:false,status:"stopped",origin:"https://cad.example.test"}]}));
  await page.route("https://*.example.test/**", route => route.fulfill({body:"workspace"}));
  await startLogin(page,"/");
  await page.locator('.eco-card[data-tone="openviet_gis"] .eco-cover img').click();
  await expect(page.locator('.ovf-store-info[data-detail="openviet_gis"]')).toBeVisible();
  await expect(page.locator('iframe[title="OpenViet GIS"]')).toHaveCount(0);
  await page.locator('.ovf-store-info').getByRole('button',{name:'Quay lại',exact:true}).click();
  await button("Truy cập OpenViệt GIS").click();
  await expect(page).toHaveURL(BASE_URL+"/app?app=openviet_gis");
  await expect(page.locator('iframe[title="OpenViet GIS"]')).toHaveAttribute("src","https://gis.example.test/__ovf/workspace");
  await expect(page.locator(".ovf-store-info")).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(BASE_URL+"/");
  await page.locator(".ovf-store-tile").filter({hasText:"OpenViệt ERP"}).click();
  await expect(page.locator('.ovf-store-info[data-detail="openviet_erp"]')).toBeVisible();
  await expect(page).toHaveURL(BASE_URL+"/");
  await page.locator('.ovf-detail-actions .ovf-action').first().click();
  await expect(page).toHaveURL(BASE_URL+"/app?app=openviet_erp");
  await expect(page.locator('iframe[title="OpenViet ERP"]')).toHaveCount(1);
  await button("Mở trang chủ").click();
  await button("Chuyển sang giao diện tối").click();
  await expect(page.locator(".ovf-workbench")).toHaveAttribute("data-theme","dark");
  await page.getByRole("searchbox",{name:"Tìm ứng dụng"}).fill("gis");
  await button("Truy cập OpenViệt GIS").press("Enter");
  await expect(page).toHaveURL(BASE_URL+"/app?app=openviet_gis");
  await expect(page.locator('iframe[title="OpenViet GIS"]')).toHaveCount(1);
  await button("Mở trang chủ").click();
  await page.getByRole("searchbox",{name:"Tìm ứng dụng"}).fill("");
  await expect(button("Truy cập OpenViệt CAD")).toHaveCount(0);
  await button("Chi tiết OpenViệt CAD").click();
  await expect(page.locator(".ovf-store-info")).toBeVisible();
  await expect(page.locator(".ovf-workbench")).toHaveCount(1);
  expect(page.context().pages()).toHaveLength(1);
});

test("guest Cloud selection survives sign-in without opening the library", async ({page}) => {
  await installIdentityFixture(page);
  await page.route("**/api/cloud/**", route => route.fulfill({json:[]}));
  await page.goto("/");
  await page.getByRole("button", {name:"Truy cập OpenViệt Cloud", exact:true}).click();
  await page.getByRole("button", {name:"Tiếp tục đăng nhập", exact:true}).click();
  await expect(page).toHaveURL(BASE_URL + "/cloud");
  await expect(page.getByRole("region", {name: "Kho tệp dùng chung"})).toBeVisible();
  await expect(page.locator(".ovf-dockview")).toHaveCount(0);
});

test("guest Website selection goes through login and enforces the viewer role", async ({page}) => {
  await installIdentityFixture(page);
  await page.route("**/api/marketplace/catalog", route => route.fulfill({json:[]}));
  await page.goto("/");
  await page.getByRole("button", {name:"Truy cập Website & Portal"}).click();
  await expect(page).toHaveURL(BASE_URL + "/login?next=%2Fwebsite");
  await page.getByRole("button", {name:"Tiếp tục đăng nhập", exact:true}).click();
  await expect(page.getByRole("heading",{name:"Bạn chưa có quyền quản trị"})).toBeVisible();
  await expect(page.getByRole("region",{name:"Soạn nội dung"})).toHaveCount(0);
  await expect(page).toHaveURL(BASE_URL + "/");
});

test("public store fits the viewport, searches the catalog and protects workspaces", async ({page}) => {
  await installIdentityFixture(page);
  await page.route("**/api/marketplace/catalog", route => route.fulfill({json:[]}));
  await page.goto("/catalog");
  await expect(page).toHaveURL(BASE_URL + "/");
  const store = page.locator(".ovf-store");
  await expect(store).toBeVisible();
  await store.getByRole("button", {name:"Tạm dừng chuyển động"}).click();
  await expect(store.getByRole("heading", {level:2, name:"OpenViệt Framework"})).toBeVisible();
  await store.getByRole("button", {name:"Hiện OpenViệt Cloud"}).click();
  await expect(store.getByRole("heading", {level:2, name:"OpenViệt Cloud"})).toBeVisible();
  await expect(store.locator(".ovf-preview")).toHaveCount(0);
  await store.getByRole("button", {name:"Xem tính năng"}).click();
  await expect(page.locator(".ovf-product-cover [data-art=cloud]")).toBeVisible();
  await expect(page.getByText("Chưa có bản tải cho Windows.")).toBeVisible();
  await page.getByRole("button", {name:"Xem minh họa"}).click();
  const gallery = page.getByRole("dialog", {name: "Thư viện OpenViệt Cloud"});
  await expect(gallery.locator(".ovf-preview[data-app=cloud] .ovf-preview-files")).toContainText("Khảo sát.tif");
  await page.keyboard.press("ArrowLeft");
  await expect(gallery.locator(".ovf-product-cover")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(gallery).toBeHidden();
  await page.locator(".ovf-related button").first().click();
  await expect(page.locator(".ovf-store-info")).toHaveAttribute("data-detail", "openviet_erp");
  await page.getByRole("button", {name:"Xem các phiên bản"}).click();
  await expect(page.locator(".ovf-downloads")).toBeInViewport();
  await page.keyboard.press("Escape");
  await store.getByRole("button", {name:"Banner tiếp theo"}).click();
  await expect(store.getByRole("heading", {level:2, name:"OpenViệt ERP"})).toBeVisible();
  await expect(store.locator('.ovf-slide-frame[aria-hidden=false]')).toHaveCount(4);
  await store.getByRole("button", {name:"Xem 13 phân hệ"}).click();
  await expect(page.locator(".ovf-erp-modules li")).toHaveCount(13);
  await page.keyboard.press("Escape");
  await store.getByRole("button", {name:"Hiện OpenViệt Flycam"}).click();
  await expect(store.getByRole("heading", {level:2, name:"OpenViệt Flycam"})).toBeVisible();
  const search = page.getByRole("searchbox",{name:"Tìm ứng dụng"});
  await search.fill("tien luong");
  await store.getByRole("button", {name:"Chi tiết Tiền lương"}).click();
  await expect(page.locator(".ovf-erp-modules li[data-highlight=true]")).toContainText("Tiền lương");
  await page.keyboard.press("Escape");
  await search.clear();
  await store.getByRole("button", {name:"Hiện OpenViệt Framework"}).click();
  for (const [width,height] of [[1916,1038],[1366,768],[1024,600],[820,720],[390,844],[320,568]]) {
    await page.setViewportSize({width,height});
    await expect.poll(() => store.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true);
    await expect(store.locator(".ovf-ecosystem .eco-card").first()).toBeInViewport();
    expect(await store.locator(".ovf-ecosystem").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
  await store.getByRole("button",{name:/^Tiện ích \d+$/}).click();
  await expect(store.getByRole("button",{name:"Chi tiết OpenViệt Cloud"})).toBeVisible();
  await search.fill("Website & Portal");
  await expect(store.getByRole("button",{name:"Chi tiết Website & Portal"})).toBeVisible();
  await search.clear();
  await expect(store.getByRole("button",{name:/^Tất cả \d+$/})).toHaveAttribute("aria-pressed","true");
  await page.getByRole("searchbox",{name:"Tìm ứng dụng"}).fill("bản đồ");
  await store.getByRole("button",{name:"Chi tiết OpenViệt GIS",exact:true}).click();
  await expect(page.locator(".ovf-survey-line")).toBeVisible();
  await page.getByRole("button",{name:"Đăng nhập để sử dụng"}).click();
  await expect(page).toHaveURL(BASE_URL + "/login?next=%2Fapp%3Fapp%3Dopenviet_gis");
});

test("public store fits discovery collections below the fold and keeps the selected preview on return", async ({page}) => {
  await installIdentityFixture(page);
  await page.route("**/api/marketplace/catalog", route => route.fulfill({json:[]}));
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/");
  const feed = page.locator(".ovf-store-feed");
  const button = name => page.getByRole("button", {name, exact:true});
  const apps = page.getByRole("region", {name:"Ứng dụng thiết yếu"});
  await expect(apps).not.toBeInViewport();
  await expect(feed.locator(".ovf-store-content + .ovf-ecosystem")).toHaveCount(1);
  await expect(feed.locator(".ovf-ecosystem")).toBeInViewport();
  await expect(feed.locator(".ovf-collection h4")).toHaveText([
    "OpenViệt CAD", "OpenViệt AI", "Vẽ ranh thửa", "Kế toán & Sổ cái", "OpenViệt Cloud"
  ]);
  await button("Nổi bật").click();
  await expect(apps).toBeInViewport();
  await expect(apps.locator(".ovf-collection-options button")).toHaveCount(8);
  await apps.getByRole("button", {name:"Xem trước OpenViệt Flycam"}).click();
  await expect(apps.locator("h4")).toHaveText("OpenViệt Flycam");
  await expect(apps.locator(".ovf-collection-options [aria-pressed=true]")).toContainText("OpenViệt Flycam");
  await button("Ứng dụng thiết yếu tiếp theo").click();
  await expect(apps.locator("h4")).toHaveText("OpenViệt 3D");
  await button("Quản trị").click();
  const erp = page.getByRole("region", {name:"Quản trị doanh nghiệp"});
  await button("Xem các phân hệ còn lại").click();
  await erp.locator(".ovf-collection-options").getByRole("button", {name:/Tài sản cố định/}).click();
  const scrollTop = () => feed.evaluate(el => el.scrollTop);
  const before = await scrollTop();
  await erp.getByRole("button", {name:"Khám phá", exact:true}).click();
  await expect(page.locator(".ovf-erp-modules li[data-highlight=true]")).toContainText("Tài sản cố định");
  await button("Quay lại").click();
  await expect(erp.locator("h4")).toHaveText("Tài sản cố định");
  await expect.poll(scrollTop).toBe(before);
  await button("Bản đồ").click();
  await expect(feed.locator(".ovf-survey-line")).toBeInViewport();
  await page.setViewportSize({width:390,height:844});
  await button("Có gì mới").click();
  await expect(feed.locator(".ovf-news-grid")).toBeInViewport();
  expect(await feed.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button("Lên đầu trang").click();
  await expect.poll(scrollTop).toBe(0);
  const heading = feed.getByRole("heading", {level:1, name:"OpenViệt"});
  await expect(heading).toBeFocused();
  await expect(heading).toHaveCSS("clip-path", "inset(50%)");
  await page.setViewportSize({width:1366,height:768});
  await button("Trang chủ").click();
  await expect(heading).toBeFocused();
  expect(await feed.evaluate(el => el.querySelector(".ovf-store-content").getBoundingClientRect().top - el.getBoundingClientRect().top)).toBe(0);
});

test("public store fits a stationary preview at the viewport edge without restarting its animation", async ({page}) => {
  await installIdentityFixture(page);
  await page.route("**/api/marketplace/catalog", route => route.fulfill({json:[]}));
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.goto("/");
  const panel = page.getByRole("region", {name:"Làm việc thông minh"});
  await panel.evaluate(el => {
    const feed = el.closest(".ovf-store-feed");
    const rect = el.getBoundingClientRect();
    // Leave the top 17% of the panel visible, where a translated section could hide itself again.
    feed.scrollTop += rect.top - feed.getBoundingClientRect().bottom + rect.height * .17;
  });
  await expect(panel).toHaveAttribute("data-entered", "true");
  const sample = await panel.evaluate(async el => {
    const scene = el.querySelector(".ovf-artwork");
    const top = el.getBoundingClientRect().top;
    for (let i = 0; i < 20; i++) {
      await new Promise(requestAnimationFrame);
      if (el.getBoundingClientRect().top !== top || el.querySelector(".ovf-artwork") !== scene) return false;
    }
    return !!scene && el.dataset.visible === "true";
  });
  expect(sample).toBe(true);
});

test("public store fits separate ERP illustrations and keeps survey labels clear on small screens", async ({page}) => {
  await installIdentityFixture(page);
  await page.route("**/api/marketplace/catalog", route => route.fulfill({json:[]}));
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.setViewportSize({width:390, height:844});
  await page.goto("/");
  const feed = page.locator(".ovf-store-feed");
  await expect(feed.locator(".ovf-store-hero")).toBeVisible();
  await expect(feed.locator(".ovf-store-tile, .ovf-collection-scene img, .ovf-collection-thumbs img")).toHaveCount(0);

  const gis = page.getByRole("region", {name:"Bản đồ và khảo sát"});
  const erp = page.getByRole("region", {name:"Quản trị doanh nghiệp"});
  for (const [width,height] of [[390,844],[1366,768]]) {
    await page.setViewportSize({width,height});
    await gis.scrollIntoViewIfNeeded();
    await expect(gis.locator(".ovf-survey-line")).toBeInViewport();
    expect(await gis.evaluate(el => {
      const rect = selector => el.querySelector(selector).getBoundingClientRect();
      const line = rect(".ovf-survey-line");
      return line.left > rect(".ovf-collection-copy").right &&
        line.bottom < rect(".ovf-collection-thumbs").top && line.right < rect(".ovf-collection-art").right;
    })).toBe(true);
  }
  await erp.scrollIntoViewIfNeeded();
  const illustration = erp.locator(".ovf-collection-scene .ovf-erp-frame:not([data-move=out]) .ovf-erp-scene");
  await expect(illustration).toBeVisible();
  const kinds = new Set();
  for (let i = 0; i < 13; i++) {
    if (i) await erp.getByRole("button", {name:"Quản trị doanh nghiệp tiếp theo"}).click();
    kinds.add(await illustration.getAttribute("data-kind"));
  }
  expect(kinds.size).toBe(13);
  await erp.locator(".ovf-collection-copy button").click();
  await expect(page.locator(".ovf-gallery-strip [data-kind=asset]")).toBeVisible();
  await page.getByRole("button", {name:"Xem minh họa"}).click();
  await expect(page.getByRole("dialog").locator("[data-kind=asset]")).toBeVisible();
});

test("public store fits automatic ERP slides, pause, wraparound and the enlarged module gallery", async ({page}) => {
  await installIdentityFixture(page);
  await page.route("**/api/marketplace/catalog", route => route.fulfill({json:[]}));
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.clock.install();
  await page.goto("/");
  const hero = page.locator(".ovf-store-hero");
  await expect(hero).toBeVisible();
  await page.mouse.move(1,1);
  await expect(page.locator('.ovf-slide-frame[aria-hidden=false] .ovf-artwork')).toHaveCount(4);
  await page.clock.fastForward(9000);
  await expect(hero).toHaveAttribute("data-slide","1");
  const erp = page.getByRole("region", {name:"Quản trị doanh nghiệp"});
  await erp.evaluate(el => el.scrollIntoView({block:"center"}));
  await expect(erp).toHaveAttribute("data-visible","true");
  await expect(erp.locator("h4")).toHaveText("Kế toán & Sổ cái");
  await page.clock.fastForward(9000);
  await expect(erp.locator("h4")).toHaveText("Nhân sự");
  await expect(erp.locator(".ovf-collection-options [aria-pressed=true]")).toContainText("Nhân sự");
  await erp.getByRole("button",{name:"Tạm dừng trình chiếu ERP"}).click();
  await page.mouse.move(1,1);
  await page.clock.fastForward(9500);
  await expect(erp.locator("h4")).toHaveText("Nhân sự");
  await erp.getByRole("button",{name:"Xem các phân hệ còn lại"}).click();
  await erp.locator(".ovf-collection-options [aria-pressed]").last().click();
  await erp.getByRole("button",{name:"Phát trình chiếu ERP"}).click();
  await page.clock.fastForward(9000);
  await expect(erp.locator("h4")).toHaveText("Kế toán & Sổ cái");
  await erp.locator(".ovf-collection-copy button").click();
  const gallery = page.locator(".ovf-gallery");
  await expect(gallery.locator(".ovf-gallery-caption strong")).toHaveText("Kế toán & Sổ cái");
  await gallery.getByRole("button",{name:"Phân hệ tiếp theo"}).click();
  await expect(gallery.locator(".ovf-gallery-caption strong")).toHaveText("Nhân sự");
  await gallery.getByRole("button",{name:"Xem minh họa",exact:true}).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("[data-kind=people]")).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.locator("[data-kind=calendar]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("button",{name:"Phóng to · Kho",exact:true}).click();
  await expect(dialog.locator("[data-kind=stock]")).toBeVisible();
});

test("public store fits autoplay and remembers manual pause independently of system motion", async ({page}) => {
  await installIdentityFixture(page);
  await page.route("**/api/marketplace/catalog", route => route.fulfill({json:[]}));
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.clock.install();
  await page.goto("/");
  const store = page.locator(".ovf-store");
  const animatedSlots = () => store.locator(".ovf-slide-frame[aria-hidden=false] .ovf-artwork svg").evaluateAll(
    slots => slots.filter(svg => svg.getAnimations({subtree:true}).some(a => a.playState === "running")).length
  );
  await expect(store).toHaveAttribute("data-animated", "true");
  await expect.poll(animatedSlots).toBe(4);
  await page.clock.fastForward(9000);
  await expect(store.locator(".ovf-store-hero")).toHaveAttribute("data-slide", "1");
  await page.reload();
  await expect.poll(animatedSlots).toBe(4);
  await store.getByRole("button", {name:"Banner tiếp theo"}).click();
  await expect(store.locator(".ovf-store-hero")).toHaveAttribute("data-slide", "1");
  await expect(store.locator(".ovf-store-hero .ovf-slide-frame")).toHaveCount(1);
  await store.getByRole("button", {name:"Tạm dừng chuyển động"}).click();
  await expect.poll(animatedSlots).toBe(0);
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.reload();
  await expect(store).toHaveAttribute("data-animated", "false");
  await store.getByRole("button", {name:"Phát chuyển động"}).click();
  await expect.poll(animatedSlots).toBe(4);
  await page.emulateMedia({reducedMotion:"reduce"});
  await expect.poll(animatedSlots).toBe(4);
  await page.reload();
  await expect.poll(animatedSlots).toBe(4);
});

test("public store fits animated artwork through a scroll down and back", async ({page}) => {
  await installIdentityFixture(page);
  await page.route("**/api/marketplace/catalog", route => route.fulfill({json:[]}));
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.goto("/");
  const feed = page.locator(".ovf-store-feed");
  const banners = feed.locator(".ovf-slide-frame[aria-hidden=false] .ovf-artwork svg");
  const survey = feed.locator(".ovf-survey-line");
  const moving = locator => locator.evaluateAll(nodes => nodes.filter(node =>
    node.getAnimations({subtree:true}).some(animation => animation.playState === "running")).length);
  await expect.poll(() => moving(banners)).toBe(4);
  await feed.getByRole("region", {name:"Bản đồ và khảo sát"}).evaluate(el => el.scrollIntoView({block:"center"}));
  await expect(survey).toBeInViewport();
  await expect.poll(() => moving(banners)).toBe(0);
  await expect.poll(() => moving(survey)).toBe(1);
  const line = await survey.elementHandle();
  await feed.evaluate(el => { el.scrollTop = 0; });
  await expect.poll(() => moving(banners)).toBe(4);
  await expect.poll(() => moving(survey)).toBe(0);
  expect(await line.evaluate(el => el.isConnected)).toBe(true);
});

async function installInlineFixture(page, options) {
  const { state } = await installIdentityFixture(page, options);
  await page.route(/^https?:\/\/[^/]+\/(?:login|account|signup|forgot-password|verify-email)(?:\?.*)?$/, async route => {
    if (!route.request().isNavigationRequest()) return route.fallback();
    const response = await route.fetch();
    const html = (await response.text()).replace("<head>", '<head><meta name="openviet-login" content="inline">');
    await route.fulfill({response,body:html});
  });
  await page.addInitScript(() => {
    const WorkerBase = window.Worker;
    window.Worker = class extends WorkerBase {
      constructor(url, options) {
        super(String(url).includes("proof.worker") ? URL.createObjectURL(new Blob(
          ["onmessage=()=>postMessage('fixture-proof')"], {type:"application/javascript"}
        )) : url, options);
      }
    };
  });
  await page.route("**/__ovf/id/challenge", route => route.fulfill({json:{challenge:"fixture"}}));
  return state;
}

test("inline OpenViet ID stays in Framework on errors, OTP, reload and logout", async ({page}) => {
  const state = await installInlineFixture(page);
  let request, attempts = 0;
  await page.route("**/__ovf/id/login", route => {
    request = route.request().postDataJSON();
    attempts++;
    if (attempts === 1) return route.fulfill({status:401,json:{error:"invalid"}});
    if (attempts === 2) return route.fulfill({json:{query:"?code=test&state=wrong"}});
    return route.fulfill({json:{ticket:"fixture-ticket",kind:"time"}});
  });
  await page.route("**/__ovf/id/otp", route => route.fulfill({json:{query:"?code=test&state="+request.state}}));
  await page.setViewportSize({width:390,height:844});
  await page.goto("/login?next=%2Faccount");
  const form = page.locator(".ovf-inline-login");
  await form.locator("input[type=email]").fill("test@example.test");
  const submit = form.locator("button[type=submit]");
  const password = form.locator("[name=password]");
  await password.fill("test-only-password");
  await form.getByRole("button",{name:"Hiện mật khẩu"}).click();
  await expect(password).toHaveAttribute("type","text");
  await submit.click();
  await expect(form.getByRole("alert")).toContainText("chưa đúng");
  await expect(password).toHaveAttribute("type","password");
  await password.fill("test-only-password");
  await submit.click();
  await expect(form.getByRole("alert")).toContainText("Không xác minh");
  expect(state.exchanges).toHaveLength(0);
  await password.fill("test-only-password");
  await submit.click();
  await form.locator("[name=otp]").fill("123456");
  expect(state.exchanges).toHaveLength(0);
  await submit.click();
  await expect(page).toHaveURL(BASE_URL+"/account");
  expect(state.exchanges).toHaveLength(1);
  expect(createHash("sha256").update(state.exchanges[0].code_verifier).digest("base64url")).toBe(request.challenge);
  expect(state.authorizations).toHaveLength(0);
  expect(page.context().pages()).toHaveLength(1);
  expect(await page.evaluate(() => JSON.stringify([localStorage,sessionStorage]).includes("test-only-password"))).toBe(false);
  await page.reload();
  await page.getByRole("button",{name:"Đăng xuất",exact:true}).click();
  await expect(password).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("ovf:session:token"))).toBeNull();
});


test("inline OpenViet ID registration, recovery and password entry stay in Framework", async ({page}) => {
  await installInlineFixture(page);
  await page.setViewportSize({width:390,height:844});
  await page.route("**/__ovf/id/account-status", route => route.fulfill({json:{registration:true,recovery:true}}));
  const actions = [];
  for (const action of ["register","recover","verify-link","set-password"]) {
    await page.route("**/__ovf/id/" + action, route => {
      actions.push([action,route.request().postDataJSON()]);
      const json = action === "verify-link" ? {ticket:"private-ticket",policy:{length_min:8,length_max:64,include_digits:1}}
        : action === "set-password" ? {updated:true} : {accepted:true};
      return route.fulfill({json});
    });
  }
  const email = "demo@example.test";
  await page.goto("/login?next=%2Faccount");
  await page.getByText("Tạo tài khoản mới",{exact:true}).click();
  const flow = page.locator(".ovf-account-flow");
  await flow.getByLabel("Họ và tên đệm").fill("Nguyễn Văn");
  await flow.locator("[name=given]").fill("An");
  await flow.locator("[name=email]").fill(email);
  await flow.locator("button[type=submit]").click();
  await expect(flow.locator("h1")).toHaveText("Kiểm tra email");
  expect(actions[0]).toEqual(["register",{email,givenName:"An",familyName:"Nguyễn Văn",pow:"fixture-proof"}]);
  await flow.getByText("Quay lại đăng nhập").click();
  await expect(page).toHaveURL(/login[?]next=%2Faccount/);
  await page.getByText("Quên mật khẩu?",{exact:true}).click();
  await flow.locator("[name=email]").fill(email);
  await flow.locator("button[type=submit]").click();
  await expect(flow.getByRole("status")).toContainText("Nếu tài khoản tồn tại");
  expect(actions[1]).toEqual(["recover",{email,pow:"fixture-proof"}]);

  const token = "A".repeat(64);
  await page.goto("/verify-email#user=member123&token=" + token);
  await expect(flow.locator("h1")).toHaveText("Xác nhận email");
  await expect(page).toHaveURL(/verify-email$/);
  await flow.locator("button[type=submit]").click();
  await expect(flow.locator("h1")).toHaveText("Đặt mật khẩu");
  expect(actions[2]).toEqual(["verify-link",{user:"member123",token}]);
  await expect(flow.locator("#ovf-password-policy")).toContainText("1 chữ số");
  const password = "Fixture-only-42";
  await flow.locator("[name=new-password]").fill(password);
  await flow.locator("[name=repeat-password]").fill("different");
  await flow.locator("button[type=submit]").click();
  await expect(flow.getByRole("alert")).toContainText("chưa khớp");
  expect(actions).toHaveLength(3);
  await flow.locator("[name=repeat-password]").fill(password);
  await flow.locator("button[type=submit]").click();
  await expect(flow.locator("h1")).toHaveText("Đã đặt mật khẩu");
  expect(actions[3]).toEqual(["set-password",{ticket:"private-ticket",password}]);
  const stored = await page.evaluate(() => JSON.stringify([localStorage,sessionStorage]));
  for (const value of [token,password,"private-ticket"]) expect(stored).not.toContain(value);
  await flow.getByText("Đăng nhập",{exact:true}).click();
  await expect(page.locator(".ovf-inline-login [name=password]")).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
});

test("inline OpenViet ID unavailable mail and expired links offer local alternatives", async ({page}) => {
  await installInlineFixture(page);
  await page.route("**/__ovf/id/account-status", route => route.fulfill({json:{registration:false,recovery:false}}));
  await page.route("**/__ovf/id/verify-link", route => route.fulfill({status:400,json:{error:"link"}}));
  const flow = page.locator(".ovf-account-flow");
  await page.goto("/signup");
  await expect(flow.getByRole("status")).toContainText("chưa mở đăng ký");
  await expect(flow.locator("button[type=submit]")).toBeDisabled();
  await page.goto("/verify-email#user=test&token=" + "B".repeat(64));
  await flow.locator("button[type=submit]").click();
  await expect(flow.locator("h1")).toHaveText("Cần liên kết mới");
  await flow.getByText("Yêu cầu liên kết mới").click();
  await expect(flow.getByRole("status")).toContainText("chưa được bật");
  await expect(flow.locator("button[type=submit]")).toBeDisabled();
  await expect(flow.locator("a[href^=http]")).toHaveCount(0);
});

for (const [path, label] of [["login","Đăng nhập bằng Google"],["signup","Đăng ký bằng Google"]]) {
  test("inline OpenViet ID Google " + path + " preserves the requested destination and PKCE", async ({page}) => {
    const state = await installInlineFixture(page, {googleProvider:"google-upstream-id"});
    await page.route("**/__ovf/id/account-status", route => route.fulfill({json:{registration:false,recovery:false}}));
    await page.goto("/" + path + "?next=%2Faccount");
    await page.getByRole("button",{name:label,exact:true}).click();
    await expect(page).toHaveURL(BASE_URL + "/account");
    expect(state.authorizations).toHaveLength(1);
    expect(state.authorizations[0].idp_hint).toBe("google-upstream-id");
    expect(state.authorizations[0].code_challenge_method).toBe("S256");
    expect(new URL(state.authorizations[0].redirect_uri).pathname).toBe("/auth/callback");
  });
}

for (const memberships of [0,1,2]) {
  test('inline login lands on home with ' + memberships + ' active organizations', async ({page}) => {
    await installInlineFixture(page, {pending:true,organizations:true});
    const opaque = 'ovf_session_' + 'd'.repeat(64);
    const organizations = Array.from({length:memberships}, (_,i) => ({
      ...PRINCIPAL, name:'Đơn vị ' + i, status:'active', tenant_id:PRINCIPAL.tenant_id.slice(0,-1) + i,
    }));
    const snapshots = [...organizations, {...PRINCIPAL,name:'Đã thu hồi',status:'revoked'}];
    const chosen = [];
    await page.route('**/api/identity',route => route.fulfill({json:{
      issuer:IDENTITY,subject:'test-subject',display_name:'Hà',organizations:snapshots,
    }}));
    await page.route('**/api/organizations/*/session',route => {
      chosen.push(new URL(route.request().url()).pathname);
      return route.fulfill({json:{token:opaque,expires_at:new Date(Date.now()+600000).toISOString(),organization:organizations[0]}});
    });
    await page.route('**/api/auth/me',route => route.request().headers().authorization === 'Bearer ' + opaque
      ? route.fulfill({json:organizations[0]}) : route.fallback());
    await page.route('**/__ovf/id/login',route => route.fulfill({json:{query:'?code=test&state='+route.request().postDataJSON().state}}));
    await page.goto('/login');
    const form = page.locator('.ovf-inline-login');
    await form.locator('input[type=email]').fill('test@example.test');
    await form.locator('[name=password]').fill('test-only-password');
    await form.locator('button[type=submit]').click();
    await expect(page).toHaveURL(BASE_URL+'/');
    const home = memberships === 1 ? page.locator('.wh-org') : page.locator('.ovf-store-organization');
    await expect(home).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.reload();
    await expect(home).toBeVisible();
    await expect(page).toHaveURL(BASE_URL+'/');
    if (memberships === 1) await expect(home).toHaveText('Đơn vị 0');
    expect(chosen).toEqual(memberships === 1 ? ['/api/organizations/'+organizations[0].tenant_id+'/session'] : []);
  });
}

test('AI navigation limits map requests to the active GIS frame and keeps choices local',async({page})=>{
  await installIdentityFixture(page);
  await page.route('**/api/marketplace/service-apps',r=>r.fulfill({json:[
    {app_id:'openviet_gis',enabled:true,status:'ready',origin:'https://gis.example.test'},
  ]}));
  const sent=[];
  await page.route('**/router/**',r=>{
    if(r.request().method()==='POST')sent.push(r.request().postDataJSON());
    return r.fulfill({json:r.request().url().endsWith('memory')?{notes:[],history:[],saveHistory:false,revision:''}:{limit:100,remaining:100,ready:true}});
  });
  await page.context().route('https://gis.example.test/**',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:'<script>'+
    'const token=crypto.randomUUID(); window.onmessage=e=>{if(e.data.type!=="map-tool")return; const t=e.data.tool;'+
    'e.ports[0].postMessage(t.name==="find_features"?{message:"Kết quả thử",hits:[{label:"Mảnh đất 09",key:token}]}:{message:t.query===token?"Đã chọn mảnh 09":"Lỗi"});};'+
    'parent.postMessage({protocol:"openviet.workspace.v1",id:"openviet_gis",type:"ready"},"*");</script>'}));
  await startLogin(page,'/app?app=openviet_gis');
  await expect(page.locator('iframe[title="OpenViet GIS"]')).toBeVisible();
  await page.getByRole('button',{name:'OpenViet AI',exact:true}).click();
  const rail=page.locator('.ovf-assistant-rail');
  const field=rail.getByLabel('Nhập lệnh AI');
  await field.fill('Tìm đối tượng Mảnh đất');await field.press('Enter');
  await rail.getByText('Mảnh đất 09').click();
  await expect(rail.getByText('Đã chọn mảnh 09')).toBeVisible();
  await field.fill('Mở Cloud');await field.press('Enter');
  await expect(page).toHaveURL(/\/cloud$/);
  await field.fill('Liệt kê lớp');await field.press('Enter');
  await expect(rail.getByText(/Hãy mở bản đồ/)).toBeVisible();
  expect(sent).toHaveLength(0);
});
