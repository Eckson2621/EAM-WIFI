import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";

const APP_NAME = "EAM WIFI";
const CENTER_ENDPOINT = "https://pzgnnjwmwylkmikcxwmf.supabase.co/functions/v1/feedback-center";

async function loadReporter(source) {
  const match = source.match(/async function reportEamActivity\(eventType,accessToken\)\s*\{[\s\S]*?\n\}/);
  assert.ok(match, "activity reporter must exist");
  const calls = [];
  const warnings = [];
  const context = {
    EAM_ACTIVITY_ENDPOINT: CENTER_ENDPOINT,
    EAM_ACTIVITY_KEY: "test-publishable-key",
    fetch: async (url, options) => { calls.push({ url, options }); return { ok: true, status: 200 }; },
    console: { warn: (...args) => warnings.push(args) },
    JSON,
  };
  const reporter = vm.runInNewContext(`(${match[0]})`, context);
  return { reporter, calls, warnings };
}

test("Center reporter sends a bearer-authenticated, scoped event without putting the token in the body", async () => {
  const source = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  assert.ok(source.includes(`app_name:"${APP_NAME}"`), "exact allowlisted system name must be sent");
  const { reporter, calls } = await loadReporter(source);
  await reporter("register", "fake-source-access-token");
  await reporter("login", "fake-source-access-token");
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.url, CENTER_ENDPOINT);
    assert.equal(call.options.method, "POST");
    assert.equal(call.options.headers.Authorization, "Bearer fake-source-access-token");
    assert.ok(call.options.headers.apikey);
    const body = JSON.parse(call.options.body);
    assert.deepEqual(body, {
      action: "system_activity_ingest",
      app_name: APP_NAME,
      event_type: body.event_type,
    });
    assert.ok(["register", "login"].includes(body.event_type));
    assert.equal("access_token" in body, false);
    assert.equal("refresh_token" in body, false);
    assert.equal("password" in body, false);
  }
});

test("reporting is non-blocking when Center is unavailable and does not log the bearer token", async () => {
  const source = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  const match = source.match(/async function reportEamActivity\(eventType,accessToken\)\s*\{[\s\S]*?\n\}/);
  assert.ok(match, "activity reporter must exist");
  const warnings = [];
  const context = {
    EAM_ACTIVITY_ENDPOINT: CENTER_ENDPOINT,
    EAM_ACTIVITY_KEY: "test-publishable-key",
    fetch: async () => { throw new Error("offline"); },
    console: { warn: (...args) => warnings.push(args) },
    JSON,
  };
  const reporter = vm.runInNewContext(`(${match[0]})`, context);
  await assert.doesNotReject(() => reporter("login", "fake-source-access-token"));
  assert.ok(warnings.length > 0);
  assert.equal(JSON.stringify(warnings).includes("fake-source-access-token"), false);
});

test("registration and login reports are wired to successful auth flows", async () => {
  const source = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  assert.ok(source.includes('mode === "signin" ? "login" : "register"'), "auth mode must choose login vs registration");
  assert.ok(source.includes('if (mode === "signin") void reportEamActivity("register", result.access_token);'), "sign-in must retry the authoritative recent registration event idempotently");
  const authFlow = source.slice(source.indexOf('$("auth-form").addEventListener'), source.indexOf("async function signOut()"));
  assert.ok(authFlow.indexOf("if (!result.access_token)") < authFlow.indexOf("reportEamActivity("), "unconfirmed signup without a session must not send an unauthenticated event");
  
});

test("expected stale-registration 409 is quiet and rejected responses never log the bearer token", async () => {
  const source = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  const match = source.match(/async function reportEamActivity\(eventType,accessToken\)\s*\{[\s\S]*?\n\}/);
  assert.ok(match, "activity reporter must exist");
  const warnings = [];
  const context = {
    EAM_ACTIVITY_ENDPOINT: CENTER_ENDPOINT,
    EAM_ACTIVITY_KEY: "test-publishable-key",
    fetch: async () => ({ ok: false, status: 409 }),
    console: { warn: (...args) => warnings.push(args) },
    JSON,
  };
  const reporter = vm.runInNewContext("(" + match[0] + ")", context);
  await reporter("register", "fake-source-access-token");
  assert.equal(warnings.length, 0);
  context.fetch = async () => ({ ok: false, status: 401 });
  await reporter("login", "fake-source-access-token");
  assert.ok(warnings.length > 0);
  assert.equal(JSON.stringify(warnings).includes("fake-source-access-token"), false);
});
