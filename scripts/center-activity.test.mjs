import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("Center activity reporting is authenticated, scoped, and non-blocking", async () => {
  const source = await readFile(new URL("../public/js/app.js", import.meta.url), "utf8");
  assert.match(source, /EAM_ACTIVITY_ENDPOINT/);
  assert.match(source, /Authorization["']?\s*:\s*["']Bearer\s*["']\s*\+\s*accessToken/);
  assert.match(source, /action\s*:\s*["']system_activity_ingest["']/);
  assert.match(source, /app_name\s*:\s*["']EAM WIFI["']/);
  assert.match(source, /catch\s*\(error\)\s*\{\s*console\.warn/);
  assert.match(source, /mode\s*===\s*["'](?:signin|login)["']\s*\?\s*["']login["']\s*:\s*["']register["']/);
});
