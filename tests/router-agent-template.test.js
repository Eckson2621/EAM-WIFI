import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("MikroTik RouterOS agent sends HTTP headers in the Fetch-supported string format", async () => {
  const script = await readFile(new URL("../public/downloads/eam-wifi-agent-template.rsc", import.meta.url), "utf8");
  assert.match(script, /:local jsonHeaders \("Authorization: Bearer " \. \$EAM_WIFI_TOKEN \. ",Content-Type: application\/json"\)/);
  assert.doesNotMatch(script, /:local jsonHeaders \([^\n]*,\s*"Content-Type: application\/json"\)/);
  assert.match(script, /http-header-field=\$jsonHeaders/);
  assert.match(script, /check-certificate=yes/);
  assert.match(script, /session_expiry_requested/);
  assert.match(script, /voucher_redemption_requested/);
  assert.match(script, /__EAM_WIFI_TOKEN__/);
});

test("router connector documentation describes the implemented queue agent without stale heartbeat-only claims", async () => {
  const docs = await readFile(new URL("../docs/router-connector-api.md", import.meta.url), "utf8");
  assert.match(docs, /Router event polling/);
  assert.match(docs, /Router event acknowledgement/);
  assert.match(docs, /limits each batch to 20 events/);
  assert.match(docs, /older .*heartbeat-only diagnostic starter/);
  assert.match(docs, /not yet been proven end-to-end on a physical MikroTik/);
  assert.doesNotMatch(docs, /## Not implemented yet/);
});


test("failed voucher provisioning attempts clean up only session-owned hotspot objects", async () => {
  const script = await readFile(new URL("../public/downloads/eam-wifi-agent-template.rsc", import.meta.url), "utf8");
  assert.match(script, /:local cleanupUsername ""/);
  assert.match(script, /:local cleanupProfileName ""/);
  assert.match(script, /:local cleanupProfileCreated false/);
  assert.match(script, /:set cleanupProfileCreated true/);
  assert.match(script, /if \(\$cleanupProfileCreated = true && \[:len \$cleanupProfileName\] > 0\)/);
  assert.match(script, /\/ip hotspot user get \$cleanupUserId comment\] = \("EAM-WIFI:" \. \$sessionId\)/);
  assert.match(script, /\/ip hotspot active remove \[find where user=\$cleanupUsername\]/);
  assert.match(script, /\/ip hotspot user remove \$cleanupUserId/);
  assert.match(script, /\/ip hotspot user profile remove \$cleanupProfileId/);
  assert.match(script, /cleanup also failed/);
});

test("session expiry removes only the Hotspot user owned by that session", async () => {
  const script = await readFile(new URL("../public/downloads/eam-wifi-agent-template.rsc", import.meta.url), "utf8");
  assert.match(script, /local expiryUserId \[\/ip hotspot user find where name=\$username\]/);
  assert.match(script, /Expiry ownership mismatch; refusing to remove another Hotspot user/);
  assert.match(script, /remainingProfileUsers \[\/ip hotspot user find where profile=\$profileName\]/);
  assert.match(script, /if \(\[:len \$remainingProfileUsers\] = 0\)/);
});

test("router agent confirms cleanup status before a failed voucher can be retried", async () => {
  const script = await readFile(new URL("../public/downloads/eam-wifi-agent-template.rsc", import.meta.url), "utf8");
  assert.match(script, /:local cleanupSucceeded false/);
  assert.match(script, /:set cleanupSucceeded true/);
  assert.match(script, /"cleanup_succeeded"=\$cleanupSucceeded/);
  assert.match(script, /Cleanup ownership mismatch/);
});
