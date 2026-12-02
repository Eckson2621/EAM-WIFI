import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("a suspended router cannot use an unexpired first-heartbeat trial", async () => {
  const sql = await readFile(new URL("../database/harden_suspended_router_trial.sql", import.meta.url), "utf8");
  assert.match(sql, /rs\.status = 'active' AND rs\.expires_at > now\(\)/);
  assert.match(sql, /rs\.status = 'pending' AND rs\.trial_expires_at > now\(\)/);
  assert.doesNotMatch(sql, /rs\.status <> 'active'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION private\.router_subscription_is_active/);
});

test("heartbeat and owner status functions are hardened consistently and fail closed on drift", async () => {
  const sql = await readFile(new URL("../database/harden_suspended_router_trial.sql", import.meta.url), "utf8");
  assert.match(sql, /private\.authenticate_router_device\(text\)/);
  assert.match(sql, /public\.router_subscription_status\(uuid\)/);
  assert.match(sql, /Unexpected authenticate_router_device definition/);
  assert.match(sql, /Unexpected router_subscription_status definition/);
  assert.match(sql, /v_sub\.status=''pending''/);
  assert.match(sql, /authenticate_router_device trial status label/);
  assert.match(sql, /router_subscription_status trial status label/);
  assert.match(sql, /WHEN v_sub\.status = ''pending'' AND v_sub\.trial_expires_at > now\(\) THEN ''trial''/);
});

test("manual voucher issuance cannot treat a suspended router as trial-active", async () => {
  const sql = await readFile(new URL("../database/harden_suspended_router_trial.sql", import.meta.url), "utf8");
  assert.match(sql, /issue_paid_wifi_voucher_for_router\(uuid,uuid,uuid,bigint,text,text,text\)/);
  assert.match(sql, /rs\.status = ''pending'' AND rs\.trial_expires_at > now\(\)/);
  assert.match(sql, /Unexpected per-router voucher issuance definition/);
});
