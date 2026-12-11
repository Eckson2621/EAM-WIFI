/** EAM-WIFI router support: MikroTik RouterOS only. */
const ADAPTERS = Object.freeze([
  Object.freeze({
    id: "mikrotik-routeros-agent",
    label: "MikroTik RouterOS Agent",
    status: "pilot",
    connection: "router_initiated_https",
    capabilities: Object.freeze(["heartbeat", "event_polling", "voucher_provisioning", "session_revocation", "time_limit", "data_limit", "speed_limit", "device_limit", "captive_portal_handoff"]),
    note: "RouterOS 7 agent. Verify the exact router configuration on the physical device before production voucher sales."
  })
]);

const VENDOR_PROFILES = Object.freeze([
  Object.freeze({
    vendor: "mikrotik",
    label: "MikroTik",
    adapter_id: "mikrotik-routeros-agent",
    status: "pilot",
    automatic_voucher_activation: false,
    requirements: "MikroTik RouterOS 7; pair the router and complete physical-device acceptance tests."
  })
]);

export function listRouterVendorProfiles() {
  return VENDOR_PROFILES.map((profile) => ({ ...profile }));
}

export function listRouterAdapters() {
  return ADAPTERS.map((adapter) => ({ ...adapter, capabilities: [...adapter.capabilities] }));
}

export function getRouterAdapter(adapterId) {
  const adapter = ADAPTERS.find((item) => item.id === adapterId);
  return adapter ? { ...adapter, capabilities: [...adapter.capabilities] } : null;
}

export function supportsRouterCapability(adapterId, capability) {
  const adapter = ADAPTERS.find((item) => item.id === adapterId);
  return Boolean(adapter && adapter.capabilities.includes(capability));
}

export function isRouterAdapterProvisioningReady(adapterId) {
  const adapter = ADAPTERS.find((item) => item.id === adapterId);
  return Boolean(adapter && adapter.status === "supported" &&
    adapter.capabilities.includes("voucher_provisioning") &&
    adapter.capabilities.includes("session_revocation"));
}
