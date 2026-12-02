import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("customer portal keeps business details and packages visible when router is offline", async () => {
  const source = await readFile(new URL("../public/js/portal.js", import.meta.url), "utf8");
  const offlineBranch = source.indexOf('if (!data.router_ready)');
  const packageRendering = source.indexOf('const host = $("packages")');
  assert.notEqual(offlineBranch, -1, "offline router state must be handled");
  assert.notEqual(packageRendering, -1, "packages must still be rendered");
  assert.ok(packageRendering > offlineBranch, "offline state must not return before package rendering");
  assert.match(source, /You can view packages and call the business/);
  assert.match(source, /\$\("redeem-button"\)\.disabled = true/);
  assert.match(source, /data\.packages\.forEach/);
});

test("customer portal only submits voucher after router handoff details are present", async () => {
  const source = await readFile(new URL("../public/js/portal.js", import.meta.url), "utf8");
  assert.match(source, /if \(!mac\)/);
  assert.match(source, /if \(!safeRouterLoginUrl\(\)\)/);
  assert.match(source, /body: JSON\.stringify\(\{ site, code, mac_address: mac \}\)/);
});
