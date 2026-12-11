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

test("owner pairing UI presents one minimal copy-once MikroTik installer", async () => {
  const app = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(app, /const setupScript = pairing\.installer_command/);
  assert.match(app, /Copy installation command/);
  assert.match(app, /paste it once in MikroTik Terminal/);
  assert.match(app, /router_config: routerConfig/);
  assert.match(app, /MikroTik connection details/);
  assert.match(app, /name="model"/);
  assert.match(app, /name="routeros_version"/);
  assert.match(app, /name="wan_interface"/);
  assert.match(app, /name="lan_interface"/);
  assert.match(app, /name="hotspot_interface"/);
  assert.match(app, /MikroTik details · Taarifa za MikroTik/);
  assert.match(app, /Connect MikroTik · Unganisha MikroTik/);
  assert.doesNotMatch(app, /value="RB750Gr3 \(hEX\)"/);
  assert.doesNotMatch(app, /value="7\.20\.8"/);
  assert.doesNotMatch(app, /value="ether1"/);
  assert.doesNotMatch(app, /value="bridge"/);
  assert.doesNotMatch(html, /name="router_model"[^>]*value=/);
  assert.match(html, /name="router_model" required/);
  assert.match(html, /name="router_vendor" required[\\s\\S]*?Chagua aina ya router/);
  assert.match(html, /name="integration_type" required[\\s\\S]*?Chagua aina ya muunganisho/);
  assert.match(app, /mikro\.eckson\.workers\.dev/);
  assert.match(app, /const advanced = document\.createElement\("details"\)/);
  assert.doesNotMatch(app, /Copy verification commands/);
  assert.doesNotMatch(app, /STEP 2 — Verify that MikroTik/);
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


test("one-paste installer dry-runs RouterOS syntax before replacing the current agent", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const dryRun = worker.indexOf('verbose=yes dry-run');
  const actualImport = worker.indexOf('/import file-name="eam-wifi-agent.rsc"', dryRun + 1);
  assert.ok(dryRun >= 0, "installer must validate the downloaded .rsc before import");
  assert.ok(actualImport > dryRun, "real import must happen only after dry-run validation");
  assert.match(worker, /Installation stopped safely; the previous agent was not replaced/);
});

test("pairing endpoint validates supplied MikroTik details and returns a compact single-line bootstrap", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /const nestedRouterConfig = input\.router_config/);
  assert.match(worker, /nestedRouterConfig\.model \?\? input\.model \?\? input\.router_model/);
  assert.match(worker, /nestedRouterConfig\.routeros_version \?\? nestedRouterConfig\.router_os_version/);
  assert.match(worker, /safeInterface/);
  assert.match(worker, /routeros_version/);
  assert.match(worker, /interfaceCheck\(wanInterface, "WAN"\)/);
  assert.match(worker, /interfaceCheck\(lanInterface, "LAN"\)/);
  assert.match(worker, /interfaceCheck\(hotspotInterface, "Hotspot"\)/);
  assert.match(worker, /\.join\("; "\)/);
  assert.match(worker, /http-header-field="Authorization: Bearer /);
  assert.match(worker, /router_config: \{ model: routerModel/);
});


test("installer stages new script and scheduler before replacing the active agent", async () => {
  const script = await readFile(new URL("../public/downloads/eam-wifi-agent-template.rsc", import.meta.url), "utf8");
  const stageScript = script.indexOf('/system script add name="eam-wifi-agent-staged"');
  const stageScheduler = script.indexOf('/system scheduler add name="eam-wifi-agent-staged"');
  const removeOldScheduler = script.indexOf('/system scheduler remove [find where name="eam-wifi-agent"]');
  const removeOldScript = script.indexOf('/system script remove [find where name="eam-wifi-agent"]');
  const activateScheduler = script.indexOf('name="eam-wifi-agent" on-event="/system script run eam-wifi-agent" disabled=no');
  assert.ok(stageScript >= 0 && stageScheduler > stageScript, "new script and disabled scheduler must be staged first");
  assert.ok(removeOldScheduler > stageScheduler && removeOldScript > removeOldScheduler, "old agent is only removed after staging succeeds");
  assert.ok(activateScheduler > removeOldScript, "staged scheduler is activated after staged script is promoted");
  assert.doesNotMatch(script.slice(0, stageScript), /\/system (?:script|scheduler) remove/);
  assert.match(script, /staged script missing; previous agent kept/);
  assert.match(script, /staged scheduler missing; previous agent kept/);
});


test("pairing accepts both nested and flat router config field names and trims interfaces", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /nestedRouterConfig/);
  assert.match(worker, /input\.router_config/);
  assert.match(worker, /input\.wan_interface/);
  assert.match(worker, /nestedRouterConfig\.router_os_version/);
  assert.match(worker, /String\(routerConfig\.wan_interface \|\| ""\)\.trim\(\)/);
  const app = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  assert.match(app, /router_config: routerConfig, \.\.\.routerConfig/);
});
