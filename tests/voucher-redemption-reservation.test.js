import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("voucher is reserved, not redeemed, until the router acknowledges successful activation", async () => {
  const sql = await readFile(new URL("../database/fix_voucher_redemption_reservation.sql", import.meta.url), "utf8");
  const redeem = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION private.redeem_wifi_voucher"), sql.indexOf("CREATE OR REPLACE FUNCTION private.complete_router_event"));
  const complete = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION private.complete_router_event"));
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.voucher_redemption_reservations/i);
  assert.match(redeem, /FOR UPDATE/);
  assert.match(redeem, /state = 'pending'/);
  assert.match(redeem, /'voucher_id', v_voucher\.id/);
  assert.doesNotMatch(redeem, /UPDATE public\.vouchers[\s\S]*?SET status = 'redeemed'/i);
  assert.match(complete, /SET status = 'redeemed',[\s\S]*?WHERE id = v_voucher_id AND status = 'unused'/i);
  assert.match(complete, /SET state = 'activated'/i);
});

test("a failed router activation releases a voucher only after the agent confirms cleanup", async () => {
  const sql = await readFile(new URL("../database/fix_voucher_redemption_reservation.sql", import.meta.url), "utf8");
  const complete = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION private.complete_router_event"));
  assert.match(complete, /cleanup_succeeded/);
  assert.match(complete, /WHEN v_cleanup_confirmed THEN 'retryable' ELSE 'manual_review'/);
  assert.match(complete, /v_attempts >= 5/);
  assert.match(complete, /state = 'pending'/);
});

test("redemption uses the assigned MikroTik router and supports its active trial", async () => {
  const sql = await readFile(new URL("../database/fix_voucher_redemption_reservation.sql", import.meta.url), "utf8");
  const redeem = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION private.redeem_wifi_voucher"), sql.indexOf("CREATE OR REPLACE FUNCTION private.complete_router_event"));
  assert.match(redeem, /d\.id = v_voucher\.device_id/);
  assert.match(redeem, /private\.router_subscription_is_active\(d\.id\)/);
  assert.match(redeem, /last_seen_at > now\(\) - interval '2 minutes'/);
});

test("voucher reservation is held for manual review when cleanup cannot be confirmed", async () => {
  const sql = await readFile(new URL("../database/fix_voucher_redemption_reservation.sql", import.meta.url), "utf8");
  assert.match(sql, /ELSE 'manual_review'/);
  assert.match(sql, /cleanup_confirmed = v_cleanup_confirmed/);
});

test("router event polling accepts the five-minute trial and closes abandoned final leases", async () => {
  const sql = await readFile(new URL("../database/fix_voucher_redemption_reservation.sql", import.meta.url), "utf8");
  const claim = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION private.claim_router_events"), sql.indexOf("CREATE OR REPLACE FUNCTION private.redeem_wifi_voucher"));
  assert.match(claim, /private\.router_subscription_is_active\(v_device_id\)/);
  assert.match(claim, /attempt_count >= 5/);
  assert.match(claim, /state = 'manual_review'/);
  assert.match(claim, /Final router acknowledgement lease expired/);
  assert.match(claim, /FOR UPDATE[\s\S]*?SKIP LOCKED/);
});

test("legacy queued voucher events remain completable without a new reservation ID", async () => {
  const sql = await readFile(new URL("../database/fix_voucher_redemption_reservation.sql", import.meta.url), "utf8");
  const complete = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION private.complete_router_event"));
  assert.match(complete, /Events created before this migration have no voucher_id/);
  assert.match(complete, /IF v_voucher_id IS NOT NULL THEN/);
});

test("expired router subscriptions cannot claim new voucher activation events", async () => {
  const sql = await readFile(new URL("../database/fix_voucher_redemption_reservation.sql", import.meta.url), "utf8");
  const claim = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION private.claim_router_events"), sql.indexOf("CREATE OR REPLACE FUNCTION private.redeem_wifi_voucher"));
  assert.match(claim, /v_subscription_active OR e\.event_type = 'session_expiry_requested'/);
});

test("Super Admin health exposes voucher activations that need attention", async () => {
  const sql = await readFile(new URL("../database/fix_voucher_redemption_reservation.sql", import.meta.url), "utf8");
  const app = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  assert.match(sql, /voucher_reservations_pending/);
  assert.match(sql, /voucher_reservations_retryable/);
  assert.match(sql, /voucher_reservations_manual_review/);
  assert.match(app, /Voucher activations pending \/ retryable/);
  assert.match(app, /Voucher activations needing review/);
});


test("manual voucher issuance honors the active trial and current TSh 7,500 router fee", async () => {
  const sql = await readFile(new URL("../database/fix_voucher_redemption_reservation.sql", import.meta.url), "utf8");
  const start = sql.lastIndexOf("CREATE OR REPLACE FUNCTION public.issue_paid_wifi_voucher_for_router");
  const issuance = sql.slice(start);
  assert.notEqual(start, -1);
  assert.match(issuance, /FROM public\.router_subscriptions rs/);
  assert.match(issuance, /rs\.trial_expires_at > now\(\)/);
  assert.doesNotMatch(issuance, /private\.router_subscription_is_active/);
  assert.match(issuance, /TSh 7,500 per router per month/);
  assert.doesNotMatch(issuance, /TSh 6,000/);
  assert.match(issuance, /d\.organization_id = p_organization_id/);
  assert.match(issuance, /GRANT EXECUTE ON FUNCTION public\.issue_paid_wifi_voucher_for_router/);
});
