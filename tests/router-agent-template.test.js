import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("MikroTik RouterOS agent sends HTTP headers in the Fetch-supported string format", async () => {
  const script = await readFile(new URL("../public/downloads/eam-wifi-agent-template.rsc", import.meta.url), "utf8");
  assert.equal((script.match(/http-header-field=\("Authorization: Bearer " \. \$EAMWIFITOKEN\)/g) || []).length, 3);
  assert.doesNotMatch(script, /:local authHeader/);
  assert.doesNotMatch(script, /Content-Type: application\/json/);
  assert.doesNotMatch(script, /http-header-field=\$jsonHeaders/);
  assert.match(script, /check-certificate=yes/);
  assert.match(script, /session_expiry_requested/);
  assert.match(script, /:if \(\$down > 0 \|\| \$up > 0\) do=\{/);
  assert.match(script, /voucher_redemption_requested/);
  assert.match(script, /__EAM_WIFI_TOKEN__/);
});

test("MikroTik agent prevents overlapping scheduler runs and releases its lock on failures", async () => {
  const script = await readFile(new URL("../public/downloads/eam-wifi-agent-template.rsc", import.meta.url), "utf8");
  assert.match(script, /:global EAMWIFIRUNNING/);
  assert.match(script, /\$EAMWIFIRUNNING = true/);
  assert.match(script, /:set EAMWIFIRUNNING true/);
  assert.equal((script.match(/:set EAMWIFIRUNNING false/g) || []).length, 3);
  assert.match(script, /previous run is still active/);
});

test("owner pairing UI builds one-paste OLAX WAN bootstrap and keeps EAP password local", async () => {
  const app = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  assert.match(app, /const networkBootstrap = \[/);
  assert.match(app, /ip dhcp-client add interface=ether1/);
  assert.match(app, /EAM-WIFI WAN NAT/);
  assert.match(app, /ip hotspot walled-garden add dst-host=/);
  assert.match(app, /ip dns get servers/);
  assert.match(app, /preserves existing DNS servers/);
  assert.match(app, /Copy ONE MikroTik command/);
  assert.match(app, /mikro\.eckson\.workers\.dev/);
  assert.doesNotMatch(app, /wifi\.eckson\.workers\.dev/);
  assert.match(app, /const advanced = document\.createElement\("details"\)/);
  assert.ok(app.includes('const setupScript = pairing.installer_command || (networkBootstrap +'));
  assert.match(app, /TP-Link EAP110-Outdoor/);
  assert.match(app, /wifiPasswordInput\.value/);
  assert.match(app, /These fields are only a local checklist/);
});

test("MikroTik voucher event retries do not reset consumed uptime or data limits", async () => {
  const script = await readFile(new URL("../public/downloads/eam-wifi-agent-template.rsc", import.meta.url), "utf8");
  assert.match(script, /:local alreadyApplied false/);
  assert.match(script, /:set alreadyApplied true/);
  assert.match(script, /:if \(!\$alreadyApplied\) do=\{/);
  assert.match(script, /already_applied/);
  assert.match(script, /Voucher username collision; refusing to overwrite another session/);
  const guard = script.indexOf(":if (!$alreadyApplied) do={");
  const limitReset = script.indexOf("limit-uptime=($duration . \"s\")", guard);
  const guardClose = script.indexOf("\n        }\n        :set resultPayload", guard);
  assert.ok(guard >= 0 && limitReset > guard && guardClose > limitReset);
});
