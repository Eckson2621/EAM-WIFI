import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("router billing contact migration updates both router setup and heartbeat responses to Airtel Lipa", async () => {
  const migration = await readFile(new URL("../database/update_router_airtel_payment_contact.sql", import.meta.url), "utf8");
  const docs = await readFile(new URL("../docs/customer-portal.md", import.meta.url), "utf8");
  assert.match(migration, /public\.create_additional_router\(uuid,text,text,text,text,text,text\)/);
  assert.match(migration, /private\.authenticate_router_device\(text\)/);
  assert.equal((migration.match(/'0613794448'/g) || []).length, 2);
  assert.equal((migration.match(/'653740570'/g) || []).length, 2);
  assert.match(migration, /IF v_updated = v_definition THEN\s+RAISE EXCEPTION/i);
  assert.match(docs, /Platform billing contact: Airtel Lipa 653740570/);
  assert.doesNotMatch(docs, /Platform billing contact: 0613794448/);
});
