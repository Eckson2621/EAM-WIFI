import test from "node:test";
import assert from "node:assert/strict";
import { validateRouterIntegrationConfig } from "../src/router-adapter-contract.js";

test("MikroTik RouterOS Hotspot is the only accepted integration", () => {
  const valid = validateRouterIntegrationConfig("mikrotik", "mikrotik_hotspot", {
    management_address: "192.168.88.1",
    api_port: 8729
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.vendor, "mikrotik");
  assert.equal(valid.integration_id, "mikrotik_hotspot");
  assert.equal(valid.readiness, "pilot");
});

test("every non-MikroTik vendor and integration is rejected", () => {
  for (const [vendor, integration] of [
    ["ubiquiti", "unifi_controller"],
    ["tp_link", "omada_controller"],
    ["huawei", "radius"],
    ["other", "manual"],
    ["mikrotik", "routeros_api"]
  ]) {
    const result = validateRouterIntegrationConfig(vendor, integration, {});
    assert.equal(result.ok, false);
    assert.match(result.errors[0], /Only MikroTik/i);
  }
});

test("MikroTik router address and API port are validated", () => {
  assert.equal(validateRouterIntegrationConfig("mikrotik", "mikrotik_hotspot", {
    management_address: "192.168.88.1",
    api_port: 8729
  }).ok, true);
  const invalid = validateRouterIntegrationConfig("mikrotik", "mikrotik_hotspot", {
    management_address: "bad address with spaces",
    api_port: 70000
  });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.some((item) => /management_address/.test(item)));
  assert.ok(invalid.errors.some((item) => /api_port/.test(item)));
});

test("router config secrets are never echoed", () => {
  const secret = "do-not-return-this-router-secret";
  const result = validateRouterIntegrationConfig("mikrotik", "mikrotik_hotspot", {
    management_address: "192.168.88.1",
    password: secret
  });
  assert.equal(JSON.stringify(result).includes(secret), false);
});
