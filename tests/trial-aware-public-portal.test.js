import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("public Wi-Fi portal recognizes an active paid router or an unexpired five-minute trial", async () => {
  const migration = await readFile(new URL("../database/fix_trial_aware_public_wifi_portal.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE OR REPLACE FUNCTION private\.public_wifi_portal\(p_slug text\)/i);
  assert.match(migration, /private\.router_subscription_is_active\(nd\.id\)/);
  assert.match(migration, /trial-aware|trial/i);
  assert.match(migration, /payment_phone/);
  assert.match(migration, /last_seen_at > now\(\) - interval '2 minutes'/);
  assert.match(migration, /LEFT JOIN LATERAL/);
  assert.match(migration, /'router_ready', coalesce\(/);
  assert.match(migration, /'packages', coalesce\(/);
  assert.doesNotMatch(migration, /WHERE[\s\S]*?\bd\.connection_status\s*=\s*'online'/i);
  assert.doesNotMatch(migration, /JOIN public\.router_subscriptions rs[\s\S]*?private\.router_subscription_is_active/i);
});
