import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import worker from "../src/index.js";

test("health endpoint reports missing Supabase configuration as unhealthy", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/health"), {});
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.app, "EAM-WIFI");
  assert.equal(body.ok, false);
  assert.equal(body.supabase_configured, false);
});

test("health endpoint reports required Supabase configuration as present", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/health"), {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test"
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.supabase_configured, true);
});

test("protected endpoints reject requests without a bearer token", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/organizations"), {});
  assert.equal(response.status, 401);
});

test("business registration endpoint rejects unauthenticated requests", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/register-business", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ business_name: "Test Wi-Fi" })
  }), {});
  assert.equal(response.status, 401);
});

test("voucher generation endpoint rejects unauthenticated requests", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/vouchers/generate", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ organization_id: "00000000-0000-0000-0000-000000000001", package_id: "00000000-0000-0000-0000-000000000002", quantity: 10 })
  }), {});
  assert.equal(response.status, 401);
});

test("paid voucher issuance endpoint rejects unauthenticated requests", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/vouchers/issue-paid", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ organization_id: "00000000-0000-0000-0000-000000000001", package_id: "00000000-0000-0000-0000-000000000002", amount_paid: 1000, payment_method: "cash" })
  }), {});
  assert.equal(response.status, 401);
});

test("public customer portal validates site slug before database access", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/public/portal?site=BAD!"), {});
  assert.equal(response.status, 400);
});

test("public voucher redemption rejects malformed requests before database access", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/public/redeem", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ site: "bad!", code: "bad", mac_address: "not-a-mac" })
  }), {});
  assert.equal(response.status, 400);
});

test("platform subscription admin endpoints require authentication", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/platform/admin/accounts"), {});
  assert.equal(response.status, 401);
});

test("router heartbeat rejects missing device credentials", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/router/heartbeat", {
    method: "POST"
  }), {});
  assert.equal(response.status, 401);
});

test("router pairing endpoint requires an authenticated business owner", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/router/pair", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ organization_id: "00000000-0000-0000-0000-000000000001" })
  }), {});
  assert.equal(response.status, 401);
});

test("router event queue rejects missing device credentials", async () => { const response = await worker.fetch(new Request("https://example.test/api/router/events", { method: "POST" }), {}); assert.equal(response.status, 401); });

test("router event acknowledgement rejects malformed unauthenticated requests", async () => { const response = await worker.fetch(new Request("https://example.test/api/router/events/complete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event_id: "bad", success: true }) }), {}); assert.equal(response.status, 401); });

test("business payment settings endpoint requires authentication", async () => { const response = await worker.fetch(new Request("https://example.test/api/business/settings?organization_id=00000000-0000-0000-0000-000000000001"), {}); assert.equal(response.status, 401); });

test("Super Admin health endpoint requires authentication", async () => { const response = await worker.fetch(new Request("https://example.test/api/platform/admin/health"), {}); assert.equal(response.status, 401); });

test("router status endpoint requires authentication", async () => { const response = await worker.fetch(new Request("https://example.test/api/routers?organization_id=00000000-0000-0000-0000-000000000001"), {}); assert.equal(response.status, 401); });

test("authenticated router lookup forwards the user's JWT and scopes the query to the requested organization", async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedHeaders;
  globalThis.fetch = async (url, options = {}) => {
    capturedUrl = String(url);
    capturedHeaders = new Headers(options.headers || {});
    return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const organizationId = "00000000-0000-0000-0000-000000000001";
    const userJwt = "user-session-jwt-test";
    const response = await worker.fetch(new Request(
      `https://example.test/api/routers?organization_id=${organizationId}`,
      { headers: { authorization: `Bearer ${userJwt}` } }
    ), {
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
      SUPABASE_SERVICE_ROLE_KEY: "must-not-be-used"
    });
    assert.equal(response.status, 200);
    assert.equal(capturedHeaders.get("authorization"), `Bearer ${userJwt}`);
    assert.equal(capturedHeaders.get("apikey"), "sb_publishable_test");
    assert.equal(capturedHeaders.get("apikey"), "sb_publishable_test");
    const upstreamUrl = new URL(capturedUrl);
    assert.equal(upstreamUrl.pathname, "/rest/v1/network_devices");
    assert.equal(upstreamUrl.searchParams.get("organization_id"), `eq.${organizationId}`);
    assert.equal(upstreamUrl.searchParams.get("select"), "id,organization_id,site_id,name,vendor,model,connection_status,last_seen_at,created_at,site:hotspot_sites(id,name,slug),router_subscriptions(status,expires_at,monthly_price_tzs,trial_started_at,trial_expires_at)");
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("paid voucher issuance requires an explicit router ID", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/vouchers/issue-paid", {
    method: "POST", headers: { authorization: "Bearer test-user-token", "content-type": "application/json" },
    body: JSON.stringify({ organization_id: "00000000-0000-0000-0000-000000000001", package_id: "00000000-0000-0000-0000-000000000002", amount_paid: 1000, payment_method: "cash" })
  }), { SUPABASE_URL: "https://example.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.match(body.error, /device_id/);
});

test("additional router registration endpoint rejects unauthenticated requests", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/routers", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ organization_id: "00000000-0000-0000-0000-000000000001", site_name: "Branch 2", router_name: "Router 2" })
  }), {});
  assert.equal(response.status, 401);
});

test("Super Admin router trial grant endpoint rejects unauthenticated requests", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/platform/admin/grant-router-trial", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ device_id: "00000000-0000-0000-0000-000000000001" })
  }), {});
  assert.equal(response.status, 401);
});

test("Super Admin router trial grant endpoint validates router ID before database access", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/platform/admin/grant-router-trial", {
    method: "POST", headers: { authorization: "Bearer test-user-token", "content-type": "application/json" },
    body: JSON.stringify({ device_id: "not-a-uuid" })
  }), { SUPABASE_URL: "https://example.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" });
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.match(body.error, /device_id/);
});

test("Super Admin router approval endpoint rejects unauthenticated requests", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/platform/admin/approve-router", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ device_id: "00000000-0000-0000-0000-000000000001", payment_method: "cash", months: 1 })
  }), {});
  assert.equal(response.status, 401);
});


test("signup rejects weak passwords before contacting Supabase", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response("{}", { status: 200 }); };
  try {
    const response = await worker.fetch(new Request("https://example.test/api/auth/signup", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "test@example.com", password: "weakpass1" })
    }), { SUPABASE_URL: "https://example.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" });
    assert.equal(response.status, 400);
    assert.equal(called, false);
  } finally { globalThis.fetch = originalFetch; }
});

test("retired authenticator endpoints are no longer exposed and never contact Supabase", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response("{}", { status: 200 }); };
  try {
    const routes = [
      new Request("https://example.test/api/auth/mfa/factors"),
      new Request("https://example.test/api/auth/mfa/enroll", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
      new Request("https://example.test/api/auth/mfa/challenge", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
      new Request("https://example.test/api/auth/mfa/verify", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
      new Request("https://example.test/api/auth/mfa/factors/00000000-0000-0000-0000-000000000001", { method: "DELETE" })
    ];
    for (const request of routes) {
      const response = await worker.fetch(request, { SUPABASE_URL: "https://example.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" });
      assert.equal(response.status, 401);
    }
    assert.equal(called, false);
  } finally { globalThis.fetch = originalFetch; }
});

test("EAM-WIFI source has no authenticator verification UI or leftover migration files", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  assert.doesNotMatch(html, /authenticator|six-digit authenticator|verify and open super admin/i);
  assert.doesNotMatch(app, /authenticator|totp|aal2|auth\.mfa/i);
  const obsolete = [
    "../supabase/migrations/20261210100000_remove_platform_admin_totp_requirement.sql",
    "../supabase/migrations/20261210190000_require_platform_admin_aal2.sql",
    "../supabase/migrations/20261211075619_remove_platform_admin_aal2_requirement.sql"
  ];
  for (const path of obsolete) {
    await assert.rejects(readFile(new URL(path, import.meta.url)), { code: "ENOENT" });
  }
});

test("PWA release publishes v25 and force-refreshes all older shells", async () => {
  const sw = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
  assert.match(sw, /CACHE_NAME="eam-wifi-pwa-shell-v25"/);
  assert.match(sw, /FORCE_UPDATE_FROM_VERSION=24/);
  assert.match(sw, /cacheVersion\(CACHE_NAME\)===25/);
});

test("business approval uses the free per-router billing path, not the legacy paid business subscription", async () => {
  const originalFetch = globalThis.fetch;
  let capturedUrl = "";
  let capturedBody = "";
  globalThis.fetch = async (url, options = {}) => {
    capturedUrl = String(url);
    capturedBody = String(options.body || "");
    return new Response(JSON.stringify({
      organization_id: "00000000-0000-0000-0000-000000000001",
      status: "active",
      billing_model: "per_router"
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const organizationId = "00000000-0000-0000-0000-000000000001";
    const response = await worker.fetch(new Request("https://example.test/api/platform/admin/approve", {
      method: "POST",
      headers: { authorization: "Bearer super-admin-session", "content-type": "application/json" },
      body: JSON.stringify({ organization_id: organizationId, payment_method: "other", months: 1 })
    }), {
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test"
    });
    assert.equal(response.status, 200);
    assert.equal(new URL(capturedUrl).pathname, "/rest/v1/rpc/platform_admin_approve_subscription_period");
    const payload = JSON.parse(capturedBody);
    assert.equal(payload.p_organization_id, organizationId);
    assert.equal(payload.p_months, 1);
    assert.equal(payload.p_payment_method, "other");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("signup rejects a breached password using only the five-character hash prefix", async () => {
  const originalFetch = globalThis.fetch;
  const password = "ThisIsAReallyStrong!Password2026";
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password));
  const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  const prefix = hash.slice(0, 5), suffix = hash.slice(5);
  let checkedUrl = "";
  let supabaseCalled = false;
  globalThis.fetch = async (url) => {
    checkedUrl = String(url);
    return new Response(suffix + ":12\r\n", { status: 200 });
  };
  try {
    const response = await worker.fetch(new Request("https://example.test/api/auth/signup", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "test@example.com", password })
    }), { SUPABASE_URL: "https://example.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /data breaches/i);
    assert.equal(checkedUrl, "https://api.pwnedpasswords.com/range/" + prefix);
    assert.equal(checkedUrl.includes(password), false);
    assert.equal(supabaseCalled, false);
  } finally { globalThis.fetch = originalFetch; }
});

test("signup fails closed when the breached-password service is unavailable", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response("unavailable", { status: 503 }); };
  try {
    const response = await worker.fetch(new Request("https://example.test/api/auth/signup", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "test@example.com", password: "ThisIsAReallyStrong!Password2026" })
    }), { SUPABASE_URL: "https://example.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test" });
    assert.equal(response.status, 503);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; }
});


test("public router adapter catalogue exposes MikroTik only", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/router-adapters"), {});
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.adapters.length, 1);
  assert.equal(body.adapters[0].id, "mikrotik-routeros-agent");
  assert.equal(body.vendors.length, 1);
  assert.equal(body.vendors[0].vendor, "mikrotik");
  assert.deepEqual(body.integrations, {});
});

test("business registration rejects non-MikroTik vendors before database access", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/register-business", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer authenticated-test-session" },
    body: JSON.stringify({ router_vendor: "huawei", integration_type: "radius" })
  }), {});
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Only MikroTik/i);
});

test("additional router registration rejects non-MikroTik vendors before database access", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/routers", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer authenticated-test-session" },
    body: JSON.stringify({
      organization_id: "00000000-0000-0000-0000-000000000001",
      router_vendor: "tp_link",
      integration_type: "omada_controller"
    })
  }), {});
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Only MikroTik/i);
});

test("router integration validation requires an authenticated business session", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/router/integration/validate", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ vendor: "mikrotik", integration_id: "mikrotik_hotspot", config: {} })
  }), {});
  assert.equal(response.status, 401);
});

test("router integration validation accepts MikroTik and never echoes credentials", async () => {
  const secret = "never-echo-this-router-secret";
  const response = await worker.fetch(new Request("https://example.test/api/router/integration/validate", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer authenticated-test-session" },
    body: JSON.stringify({
      vendor: "mikrotik", integration_id: "mikrotik_hotspot",
      config: { management_address: "192.168.88.1", api_port: 8729, password: secret }
    })
  }), {});
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.saved, false);
  assert.equal(JSON.stringify(body).includes(secret), false);
});

test("router integration validation rejects every non-MikroTik vendor", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/router/integration/validate", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer authenticated-test-session" },
    body: JSON.stringify({ vendor: "huawei", integration_id: "radius", config: {} })
  }), {});
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.match(body.errors[0], /Only MikroTik/i);
});

test("EAM-WIFI login is visible immediately and router registration offers MikroTik only", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const app = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  assert.match(html, /id="auth-panel" class="panel"/);
  assert.match(html, /id="welcome-guide" class="panel guide-panel hidden"/);
  assert.match(html, /value="mikrotik" selected/);
  assert.doesNotMatch(html, /value="ubiquiti"|value="tp_link"|value="huawei"|value="other"/);
  assert.match(app, /const savedSession = sessionStorage\.getItem\("eamwifi_session"\)/);
  assert.doesNotMatch(app, /staticOptions\.other/);
});

test("one-router trial migration enforces one 14-day grant per business", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20261208133000_one_router_14_day_trial.sql", import.meta.url), "utf8");
  assert.match(sql, /unique index if not exists router_subscriptions_one_trial_per_org_idx/i);
  assert.match(sql, /v_started \+ interval '14 days'/i);
  assert.match(sql, /private\.is_platform_admin\(\)/);
  assert.match(sql, /trial_granted_by = auth\.uid\(\)/);
  const authFunction = sql.slice(sql.indexOf("create or replace function private.authenticate_router_device"), sql.indexOf("-- Voucher sales remain available"));
  assert.doesNotMatch(authFunction, /interval '5 minutes'/i);
  assert.match(sql, /awaiting_super_admin_trial/);
});



test("EAM-WIFI package catalogue enforces connected-time quotas and calendar expiry caps", async () => {
  const sql = await readFile(new URL("../supabase/migrations/20261209100000_wifi_package_catalog_and_expiry_policy.sql", import.meta.url), "utf8");
  for (const [price, duration, validity] of [
    [200, 7200, 1728000], [300, 10800, 1728000], [500, 21600, 1728000],
    [800, 36000, 1728000], [1000, 86400, 1728000], [5000, 604800, 604800],
    [10000, 1814400, 1814400], [15000, 2592000, 2592000]
  ]) {
    assert.match(sql, new RegExp(price + "[^,]*,\\s*" + duration + "\\s*,\\s*" + validity));
  }
  assert.match(sql, /max_devices[\s\S]*?1/i);
  assert.match(sql, /connected_time/i);
});
