import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("owner voucher form issues from amount only and auto-selects a single eligible router", async () => {
  const app = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  const start = app.indexOf("async function appendVoucherIssueControls(");
  const end = app.indexOf('\n$("admin-open-business")', start);
  assert.ok(start >= 0 && end > start);
  const controls = app.slice(start, end);
  assert.match(controls, /amount\.type = 'number'/);
  assert.match(controls, /packages\.filter\(\(item\) => Number\(item\.price_tzs\) === paid\)/);
  assert.match(controls, /eligible\.length !== 1/);
  assert.match(controls, /payment_method: 'other'/);
  assert.doesNotMatch(controls, /customer_phone|payment_reference|routerSelect|phone\.value|method\.value/);
});

test("voucher codes use an unseparated alphanumeric format in both issuance paths", async () => {
  const sql = await readFile(new URL("../database/amount_only_alphanumeric_voucher_codes.sql", import.meta.url), "utf8");
  assert.equal((sql.match(/translate\(/g) || []).length, 2);
  assert.equal((sql.match(/'ABCDEF', 'GHIJKL'/g) || []).length, 2);
  assert.match(sql, /issue_paid_wifi_voucher_for_router/);
  assert.match(sql, /generate_wifi_vouchers/);
  assert.match(sql, /on conflict\s*\(code_hash\)\s*do nothing/i);
});
