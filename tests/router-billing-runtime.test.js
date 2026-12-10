import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const sql = await readFile(new URL("../database/router_trial_7500_billing.sql", import.meta.url), "utf8");

function functionBody(name) {
  const marker = `CREATE OR REPLACE FUNCTION private.${name}(`;
  const start = sql.indexOf(marker);
  assert.notEqual(start, -1, `missing private.${name} migration`);
  const next = sql.indexOf("CREATE OR REPLACE FUNCTION ", start + marker.length);
  return sql.slice(start, next === -1 ? sql.length : next);
}

test("router trial access is time-bounded and active subscriptions require a future expiry", () => {
  const body = functionBody("router_subscription_is_active");
  assert.match(body, /rs\.status\s*=\s*'active'\s+AND\s+rs\.expires_at\s*>\s*now\(\)/i);
  assert.match(body, /rs\.status\s*<>\s*'active'\s+AND\s+rs\.trial_expires_at\s*>\s*now\(\)/i);
});

test("voucher redemption is bound to its assigned online router and valid trial or paid period", () => {
  const body = functionBody("redeem_wifi_voucher");
  assert.match(body, /v_voucher\.device_id\s+IS\s+NULL/i);
  assert.match(body, /d\.id\s*=\s*v_device_id/i);
  assert.match(body, /d\.site_id\s*=\s*v_site_id/i);
  assert.match(body, /d\.connection_status\s*=\s*'online'/i);
  assert.match(body, /rs\.trial_expires_at\s*>\s*now\(\)/i);
  assert.match(body, /rs\.expires_at\s*>\s*now\(\)/i);
});

test("router event polling queues package expiry and subscription-expiry cleanup", () => {
  const body = functionBody("claim_router_events");
  assert.match(body, /v_subscription_active\s*:=\s*private\.router_subscription_is_active/i);
  assert.match(body, /'package_expiry'/i);
  assert.match(body, /'router_subscription_expired'/i);
  assert.match(body, /FOR UPDATE SKIP LOCKED/i);
  assert.match(body, /e\.attempt_count\s*<\s*5/i);
});

test("router event acknowledgements allow cleanup after subscription expiry but block other work", () => {
  const body = functionBody("complete_router_event");
  assert.match(body, /AND\s*\(v_active\s+OR\s+e\.event_type\s*=\s*'session_expiry_requested'\)/i);
  assert.match(body, /v_type\s*=\s*'voucher_redemption_requested'/i);
  assert.match(body, /v_type\s*=\s*'session_expiry_requested'/i);
});

test("per-router monthly subscription remains TSh 7,500", () => {
  assert.match(sql, /monthly_price_tzs\s*=\s*7500/i);
  assert.match(sql, /'monthly_price_tzs',\s*7500/i);
  assert.doesNotMatch(sql, /monthly_price_tzs\s*=\s*6000/i);
});
