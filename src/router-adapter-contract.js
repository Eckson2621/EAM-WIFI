/** Validation contract for the sole supported integration: MikroTik RouterOS Hotspot. */
export function validateRouterIntegrationConfig(vendor, integrationId, config = {}) {
  if (String(vendor || "").toLowerCase() !== "mikrotik" || integrationId !== "mikrotik_hotspot") {
    return { ok: false, errors: ["Only MikroTik RouterOS Hotspot is supported."] };
  }
  const errors = [];
  if (config.management_address) {
    const value = String(config.management_address).trim();
    if (value.length > 253 || !/^[a-zA-Z0-9][a-zA-Z0-9.:-]*$/.test(value)) {
      errors.push("management_address must be a valid router hostname or IP address.");
    }
  }
  if (config.api_port !== undefined && config.api_port !== null &&
      (!Number.isInteger(Number(config.api_port)) || Number(config.api_port) < 1 || Number(config.api_port) > 65535)) {
    errors.push("api_port must be a port from 1 to 65535.");
  }
  return {
    ok: errors.length === 0,
    errors,
    vendor: "mikrotik",
    integration_id: "mikrotik_hotspot",
    transport: "router_initiated_https",
    readiness: "pilot"
  };
}
