import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("public Wi-Fi portal recognizes an active paid router or an unexpired five-minute trial", async () => {
  const migration = await readFile(new URL("../database/fix_trial_aware_public_wifi_portal.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE OR REPLACE FUNCTION private\.public_wifi_portal\(p_slug text\)/i);
  assert.match(migration, /private\.router_subscription_is_active\(d\.id\)/);
  assert.match(migration, /trial/i);
  assert.match(migration, /payment_phone/);
  assert.match(migration, /last_seen_at > now\(\) - interval '2 minutes'/);
  assert.doesNotMatch(migration, /rs\.status\s*=\s*'active'\s+AND\s+rs\.expires_at\s*>\s*now\(\)/i);
});
