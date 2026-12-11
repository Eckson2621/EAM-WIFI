import test from "node:test";
import assert from "node:assert/strict";
import {
  getRouterAdapter,
  isRouterAdapterProvisioningReady,
  listRouterAdapters,
  listRouterVendorProfiles,
  supportsRouterCapability
} from "../src/router-adapters.js";

test("adapter registry exposes MikroTik RouterOS only", () => {
  assert.deepEqual(listRouterAdapters().map((item) => item.id), ["mikrotik-routeros-agent"]);
  assert.deepEqual(listRouterVendorProfiles().map((item) => item.vendor), ["mikrotik"]);
});

test("MikroTik pilot does not claim production readiness before hardware tests", () => {
  const adapter = getRouterAdapter("mikrotik-routeros-agent");
  assert.equal(adapter.status, "pilot");
  assert.equal(supportsRouterCapability(adapter.id, "voucher_provisioning"), true);
  assert.equal(isRouterAdapterProvisioningReady(adapter.id), false);
});

test("unsupported router families are not registered", () => {
  for (const id of ["radius", "controller-api", "external-portal", "ubiquiti", "tp_link", "huawei", "other"]) {
    assert.equal(getRouterAdapter(id), null);
    assert.equal(isRouterAdapterProvisioningReady(id), false);
  }
});

test("returned adapter data cannot mutate internal capabilities", () => {
  getRouterAdapter("mikrotik-routeros-agent").capabilities.push("invented");
  assert.equal(supportsRouterCapability("mikrotik-routeros-agent", "invented"), false);
});

test("MikroTik vendor profile accurately describes pilot readiness", () => {
  const vendors = listRouterVendorProfiles();
  assert.equal(vendors[0].vendor, "mikrotik");
  assert.equal(vendors[0].status, "pilot");
  assert.equal(vendors[0].automatic_voucher_activation, false);
  assert.match(vendors[0].requirements, /RouterOS 7/);
});
