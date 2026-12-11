import { listRouterAdapters, listRouterVendorProfiles } from "./router-adapters.js";
import { listVendorIntegrationOptions, validateRouterIntegrationConfig } from "./router-adapter-contract.js";

// RouterOS connector installer and heartbeat endpoints are authenticated per device.
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function getToken(request) {
  const value = request.headers.get("authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7) : "";
}

async function supabaseFetch(env, path, options = {}, token = "") {
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    throw new Error("Supabase environment is not configured.");
  }
  const headers = new Headers(options.headers || {});
  headers.set("apikey", env.SUPABASE_PUBLISHABLE_KEY);
  headers.set("accept", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (options.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  return fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}${path}`, { ...options, headers });
}

async function reportCenterActivity(eventType, accessToken) {
  if (!accessToken) return;
  try {
    await fetch("https://pzgnnjwmwylkmikcxwmf.supabase.co/functions/v1/feedback-center", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": "sb_publishable_1jZy2d-qVJOiCZvHoB6-ow_AytoxBA2",
        "Authorization": `Bearer ${accessToken}`
      },
      body: JSON.stringify({ action: "system_activity_ingest", app_name: "EAM WIFI", event_type: eventType })
    });
  } catch (error) {
    console.warn("EAM Center activity report failed", error);
  }
}

async function proxyAuth(request, env, path, activityType = null) {
  const body = request.method === "POST" ? await request.text() : undefined;
  const upstream = await supabaseFetch(env, path, { method: request.method, body });
  const responseText = await upstream.text();
  if (upstream.ok && activityType) {
    try {
      const authData = JSON.parse(responseText);
      const accessToken = authData.access_token;
      if (accessToken) {
        if (activityType === "signup") {
          void reportCenterActivity("register", accessToken);
        } else {
          void reportCenterActivity("login", accessToken);
          const createdAt = Date.parse(authData.user?.created_at || "");
          if (Number.isFinite(createdAt) && Date.now() - createdAt <= 7 * 24 * 60 * 60 * 1000) {
            void reportCenterActivity("register", accessToken);
          }
        }
      }
    } catch (error) {
      console.warn("EAM Center activity response could not be parsed", error);
    }
  }
  return new Response(responseText, {
    status: upstream.status,
    headers: { ...JSON_HEADERS, "cache-control": "no-store" }
  });
}

async function isCompromisedPassword(password) {
  const digest = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(password));
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("").toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  // Pwned Passwords k-anonymity: only the first five SHA-1 characters leave this Worker.
  const response = await fetch("https://api.pwnedpasswords.com/range/" + prefix, {
    headers: { "Add-Padding": "true", "User-Agent": "EAM-WIFI-password-security" }
  });
  if (!response.ok) throw new Error("Password security check is temporarily unavailable.");
  const entries = (await response.text()).split(/\r?\n/);
  return entries.some(line => {
    const [candidate, count] = line.trim().split(":");
    return candidate?.toUpperCase() === suffix && Number(count) > 0;
  });
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === "GET" && path === "/api/router-adapters") {
    return json({ adapters: listRouterAdapters(), vendors: listRouterVendorProfiles(), integrations: { ubiquiti: listVendorIntegrationOptions("ubiquiti"), tp_link: listVendorIntegrationOptions("tp_link"), huawei: listVendorIntegrationOptions("huawei") } });
  }

  if (path === "/api/router/integration/validate" && request.method === "POST") {
    if (!getToken(request)) return json({ error: "Authentication required." }, 401);
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const vendor = String(input.vendor || "").toLowerCase();
    const integrationId = String(input.integration_id || "");
    const config = input.config && typeof input.config === "object" && !Array.isArray(input.config) ? input.config : {};
    const result = validateRouterIntegrationConfig(vendor, integrationId, config);
    // Validation only: credentials are never persisted, logged, or echoed by this endpoint.
    return json({ ...result, saved: false, message: "Configuration validation only. Secure credential storage and a live device driver are not enabled yet." }, result.ok ? 200 : 400);
  }

  if (request.method === "GET" && path === "/api/health") {
    const supabaseConfigured = Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY);
    return json({
      ok: supabaseConfigured,
      app: "EAM-WIFI",
      supabase_configured: supabaseConfigured,
      timestamp: new Date().toISOString()
    }, supabaseConfigured ? 200 : 503);
  }

  if (path === "/api/register-business" && request.method === "POST") {
    const token = getToken(request);
    if (!token) return json({ error: "Authentication required." }, 401);
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const params = {
      p_owner_name: input.owner_name,
      p_business_name: input.business_name,
      p_contact_phone: input.contact_phone,
      p_country_code: input.country_code,
      p_currency_code: input.currency_code,
      p_timezone: input.timezone,
      p_site_name: input.site_name,
      p_site_address: input.site_address || null,
      p_router_name: input.router_name,
      p_router_vendor: input.router_vendor,
      p_router_model: input.router_model || null,
      p_integration_type: input.integration_type,
      p_management_address: input.management_address || null,
      p_api_port: input.api_port ? Number(input.api_port) : null,
      p_payment_phone: input.payment_phone || input.contact_phone,
      p_payment_instructions: input.payment_instructions || null
    };
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/register_wifi_business_with_payment", {
      method: "POST", body: JSON.stringify(params)
    }, token);
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { ...JSON_HEADERS, "cache-control": "no-store" }
    });
  }

  if (path === "/api/auth/signup" && request.method === "POST") {
    let input;
    try { input = await request.clone().json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const password = String(input.password || "");
    if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
      return json({ error: "Use a password with at least 12 characters, including uppercase, lowercase, a number and a symbol." }, 400);
    }
    try {
      if (await isCompromisedPassword(password)) {
        return json({ error: "This password has appeared in known data breaches. Choose a different password." }, 400);
      }
    } catch {
      return json({ error: "Password security check is temporarily unavailable. Please try again shortly." }, 503);
    }
    return proxyAuth(request, env, "/auth/v1/signup", "signup");
  }
  if (path === "/api/auth/signin" && request.method === "POST") return proxyAuth(request, env, "/auth/v1/token?grant_type=password", "login");
  if (path === "/api/auth/logout" && request.method === "POST") {
    const token = getToken(request);
    if (!token) return json({ error: "Authentication required." }, 401);
    const upstream = await supabaseFetch(env, "/auth/v1/logout", { method: "POST" }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }
  if (path === "/api/auth/user" && request.method === "GET") {
    const token = getToken(request);
    if (!token) return json({ error: "Authentication required." }, 401);
    const upstream = await supabaseFetch(env, "/auth/v1/user", { method: "GET" }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }


  if (path === "/api/public/portal" && request.method === "GET") {
    const slug = url.searchParams.get("site") || "";
    if (!/^[a-z0-9-]{3,80}$/.test(slug)) return json({ error: "A valid Wi-Fi site is required." }, 400);
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/public_wifi_portal", {
      method: "POST", body: JSON.stringify({ p_slug: slug })
    });
    const body = await upstream.text();
    if (!upstream.ok) return new Response(body, { status: upstream.status, headers: JSON_HEADERS });
    const data = JSON.parse(body || "null");
    if (!data) return json({ error: "This Wi-Fi service is unavailable." }, 404);
    return json(data);
  }

  if (path === "/api/public/voucher-request" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const slug = String(input.site || ""), packageId = String(input.package_id || ""), phone = String(input.phone || "").trim();
    if (!/^[a-z0-9-]{3,80}$/.test(slug)) return json({ error: "A valid Wi-Fi site is required." }, 400);
    if (!/^[0-9a-f-]{36}$/i.test(packageId)) return json({ error: "Chagua kifurushi sahihi." }, 400);
    if (!/^\+?[0-9 ()-]{9,24}$/.test(phone)) return json({ error: "Weka namba sahihi ya simu." }, 400);
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/submit_public_voucher_request", { method: "POST", body: JSON.stringify({ p_slug: slug, p_package_id: packageId, p_phone: phone }) });
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/public/redeem" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const slug = String(input.site || "");
    const code = String(input.code || "").trim().toUpperCase();
    const mac = String(input.mac_address || "");
    if (!/^[a-z0-9-]{3,80}$/.test(slug)) return json({ error: "A valid Wi-Fi site is required." }, 400);
    if (!/^EW[A-F0-9]{16,24}$/.test(code)) return json({ error: "Enter a valid voucher code." }, 400);
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac)) return json({ error: "Connect through the Wi-Fi login page so the router can identify your device." }, 400);
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/redeem_wifi_voucher", {
      method: "POST", body: JSON.stringify({ p_slug: slug, p_code: code, p_mac_address: mac })
    });
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  // Serve the full RouterOS agent only to a router presenting its private pairing credential.
  if (path === "/api/router/installer" && request.method === "GET") {
    const deviceToken = getToken(request);
    if (!deviceToken || deviceToken.length < 32 || deviceToken.length > 200) return json({ error: "Router authentication required." }, 401);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(deviceToken));
    const tokenHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    const auth = await supabaseFetch(env, "/rest/v1/rpc/authenticate_router_device", { method: "POST", body: JSON.stringify({ p_token_hash: tokenHash }) });
    if (!auth.ok || !(await auth.json())?.ok) return json({ error: "Router credential is invalid or expired." }, 401);
    if (!env.ASSETS?.fetch) return json({ error: "Router installer asset is unavailable." }, 503);
    const asset = await env.ASSETS.fetch(new Request(new URL("/downloads/eam-wifi-agent-template.rsc", request.url)));
    if (!asset.ok) return json({ error: "Router installer template could not be loaded." }, 503);
    const template = await asset.text();
    if (!template.includes("__EAM_WIFI_TOKEN__")) return json({ error: "Router installer template is invalid." }, 500);
    return new Response(template.replaceAll("__EAM_WIFI_TOKEN__", deviceToken), { status: 200, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
  }

  // MikroTik device heartbeat: the router initiates outbound HTTPS; no inbound router port is required.
  if (path === "/api/router/heartbeat" && request.method === "POST") {
    const deviceToken = getToken(request);
    if (!deviceToken || deviceToken.length < 32 || deviceToken.length > 200) {
      return json({ error: "Router authentication required." }, 401);
    }
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(deviceToken));
    const tokenHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/authenticate_router_device", {
      method: "POST", body: JSON.stringify({ p_token_hash: tokenHash })
    });
    if (!upstream.ok) return json({ error: "Router authentication failed." }, 401);
    const device = await upstream.json();
    if (!device?.ok) return json({ error: "Router credential is invalid or expired." }, 401);
    return json({ ok: true, device, next_poll_seconds: 15, capabilities: ["heartbeat", "event_poll", "event_ack", "mikrotik_hotspot_user"] });
  }

  // Authenticated router event queue. Routers initiate outbound HTTPS only.
  if (path === "/api/router/events" && request.method === "POST") {
    const deviceToken = getToken(request);
    if (!deviceToken || deviceToken.length < 32 || deviceToken.length > 200) return json({ error: "Router authentication required." }, 401);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(deviceToken));
    const tokenHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/claim_router_events", {
      method: "POST", body: JSON.stringify({ p_token_hash: tokenHash, p_limit: 20 })
    });
    const body = await upstream.text();
    if (!upstream.ok) return json({ error: "Router event claim failed.", detail: body.slice(0, 500) }, upstream.status);
    return new Response(body || "[]", { status: 200, headers: JSON_HEADERS });
  }

  if (path === "/api/router/events/complete" && request.method === "POST") {
    const deviceToken = getToken(request);
    if (!deviceToken || deviceToken.length < 32 || deviceToken.length > 200) return json({ error: "Router authentication required." }, 401);
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const eventId = String(input.event_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(eventId) || typeof input.success !== "boolean") return json({ error: "A valid event_id and boolean success are required." }, 400);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(deviceToken));
    const tokenHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    const resultPayload = input.result_payload && typeof input.result_payload === "object" && !Array.isArray(input.result_payload) ? input.result_payload : {};
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/complete_router_event", {
      method: "POST",
      body: JSON.stringify({
        p_token_hash: tokenHash, p_event_id: eventId, p_success: input.success,
        p_result_payload: resultPayload, p_error: String(input.error || "").slice(0, 1000) || null
      })
    });
    const body = await upstream.text();
    return new Response(body, { status: upstream.status, headers: JSON_HEADERS });
  }

  const token = getToken(request);
  if (!token) return json({ error: "Authentication required." }, 401);

  if (path === "/api/routers" && request.method === "GET") {
    const organizationId = String(url.searchParams.get("organization_id") || "");
    if (!/^[0-9a-f-]{36}$/i.test(organizationId)) return json({ error: "A valid organization_id is required." }, 400);
    const query = new URLSearchParams({
      select: "id,organization_id,site_id,name,vendor,model,connection_status,last_seen_at,created_at,site:hotspot_sites(id,name,slug),router_subscriptions(status,expires_at,monthly_price_tzs,trial_started_at,trial_expires_at)",
      organization_id: `eq.${organizationId}`,
      order: "created_at.desc"
    });
    const upstream = await supabaseFetch(env, `/rest/v1/network_devices?${query}`, { method: "GET" }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/routers" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const organizationId = String(input.organization_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(organizationId)) return json({ error: "A valid organization_id is required." }, 400);
    const payload = {
      p_organization_id: organizationId,
      p_site_name: String(input.site_name || "").trim(),
      p_site_address: String(input.site_address || "").trim() || null,
      p_router_name: String(input.router_name || "").trim(),
      p_router_vendor: String(input.router_vendor || "mikrotik"),
      p_router_model: String(input.router_model || "").trim() || null,
      p_integration_type: String(input.integration_type || "mikrotik_hotspot")
    };
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/create_additional_router", {
      method: "POST", body: JSON.stringify(payload)
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/voucher-requests" && ["GET", "POST"].includes(request.method)) {
    if (request.method === "GET") {
      const organizationId = String(url.searchParams.get("organization_id") || "");
      if (!/^[0-9a-f-]{36}$/i.test(organizationId)) return json({ error: "A valid organization_id is required." }, 400);
      const upstream = await supabaseFetch(env, "/rest/v1/rpc/list_customer_voucher_requests", { method: "POST", body: JSON.stringify({ p_organization_id: organizationId }) }, token);
      return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
    }
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const organizationId = String(input.organization_id || ""), requestId = String(input.request_id || ""), status = String(input.status || "");
    if (!/^[0-9a-f-]{36}$/i.test(organizationId) || !/^[0-9a-f-]{36}$/i.test(requestId) || !["approved","rejected"].includes(status)) return json({ error: "Valid organization, request and status are required." }, 400);
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/update_customer_voucher_request", { method: "POST", body: JSON.stringify({ p_organization_id: organizationId, p_request_id: requestId, p_status: status }) }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/business/settings" && ["GET", "PATCH"].includes(request.method)) {
    const input = request.method === "PATCH" ? await request.json().catch(() => null) : null;
    if (request.method === "PATCH" && !input) return json({ error: "Invalid JSON body." }, 400);
    const organizationId = String(request.method === "GET" ? url.searchParams.get("organization_id") || "" : input.organization_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(organizationId)) return json({ error: "A valid organization_id is required." }, 400);
    if (request.method === "GET") {
      const query = new URLSearchParams({
        select: "payment_phone,payment_instructions,organization:organizations(contact_phone)",
        organization_id: `eq.${organizationId}`
      });
      const upstream = await supabaseFetch(env, `/rest/v1/organization_settings?${query}`, { method: "GET" }, token);
      return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
    }
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/update_business_contact_settings", {
      method: "POST",
      body: JSON.stringify({
        p_organization_id: organizationId,
        p_business_phone: String(input.business_phone || ""),
        p_payment_phone: String(input.payment_phone || ""),
        p_payment_instructions: String(input.payment_instructions || "")
      })
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/router/pair" && request.method === "POST") {
    const token = getToken(request);
    if (!token) return json({ error: "Authentication required." }, 401);
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const organizationId = String(input.organization_id || "");
    const deviceId = String(input.device_id || "");
    const nestedRouterConfig = input.router_config && typeof input.router_config === "object" && !Array.isArray(input.router_config)
      ? input.router_config
      : (input.routerConfig && typeof input.routerConfig === "object" && !Array.isArray(input.routerConfig) ? input.routerConfig : {});
    // Accept both nested and flat field names so older cached dashboards cannot
    // accidentally submit an empty router_config object.
    const routerConfig = {
      model: nestedRouterConfig.model ?? input.model ?? input.router_model,
      routeros_version: nestedRouterConfig.routeros_version ?? nestedRouterConfig.router_os_version ?? input.routeros_version ?? input.router_os_version,
      wan_interface: nestedRouterConfig.wan_interface ?? nestedRouterConfig.wan ?? input.wan_interface ?? input.wan,
      lan_interface: nestedRouterConfig.lan_interface ?? nestedRouterConfig.lan ?? input.lan_interface ?? input.lan,
      hotspot_interface: nestedRouterConfig.hotspot_interface ?? nestedRouterConfig.hotspot ?? input.hotspot_interface ?? input.hotspot
    };
    const safeInterface = (value) => /^[A-Za-z0-9_.-]{1,32}$/.test(String(value || "").trim());
    const routerModel = String(routerConfig.model || "").trim().slice(0, 80);
    const routerOsVersion = String(routerConfig.routeros_version || "").trim().slice(0, 30);
    const wanInterface = String(routerConfig.wan_interface || "").trim();
    const lanInterface = String(routerConfig.lan_interface || "").trim();
    const hotspotInterface = String(routerConfig.hotspot_interface || "").trim();
    if (!routerModel || !routerOsVersion || !safeInterface(wanInterface) || !safeInterface(lanInterface) || !safeInterface(hotspotInterface)) {
      return json({ error: "Complete router model, RouterOS version, WAN, LAN and Hotspot interface details are required." }, 400);
    }
    if (deviceId ? !/^[0-9a-f-]{36}$/i.test(deviceId) : !/^[0-9a-f-]{36}$/i.test(organizationId)) {
      return json({ error: "A valid router device_id is required." }, 400);
    }
    const random = new Uint8Array(32);
    crypto.getRandomValues(random);
    const deviceToken = Array.from(random, b => b.toString(16).padStart(2, "0")).join("");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(deviceToken));
    const tokenHash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const pairingRpc = deviceId ? "create_router_device_credential_for_device" : "create_router_device_credential";
    const pairingPayload = deviceId
      ? { p_device_id: deviceId, p_token_hash: tokenHash, p_expires_at: expiresAt }
      : { p_organization_id: organizationId, p_token_hash: tokenHash, p_expires_at: expiresAt };
    const upstream = await supabaseFetch(env, `/rest/v1/rpc/${pairingRpc}`, {
      method: "POST", body: JSON.stringify(pairingPayload)
    }, token);
    const body = await upstream.text();
    if (!upstream.ok) return new Response(body, { status: upstream.status, headers: JSON_HEADERS });
    const pairing = JSON.parse(body || "null");
    if (!env.ASSETS?.fetch) return json({ error: "Static router installer is not configured." }, 503);
    const installerResponse = await env.ASSETS.fetch(new Request(new URL("/downloads/eam-wifi-agent-template.rsc", request.url)));
    if (!installerResponse.ok) return json({ error: "Router installer template could not be loaded." }, 503);
    const installerTemplate = await installerResponse.text();
    if (!installerTemplate.includes("__EAM_WIFI_TOKEN__")) return json({ error: "Router installer template is invalid." }, 500);
    const installerScript = installerTemplate.replaceAll("__EAM_WIFI_TOKEN__", deviceToken);
    const interfaceCheck = (name, label) => ':if ([:len [/interface find where name="' + name + '"]] = 0) do={ :error "EAM-WIFI: configured ' + label + ' interface was not found" }';
    const installerCommand = [
      interfaceCheck(wanInterface, "WAN"),
      interfaceCheck(lanInterface, "LAN"),
      interfaceCheck(hotspotInterface, "Hotspot"),
      ':if ([:len [/ip hotspot walled-garden find where dst-host="mikro.eckson.workers.dev"]] = 0) do={ /ip hotspot walled-garden add dst-host=mikro.eckson.workers.dev action=allow }',
      '/tool fetch url="https://mikro.eckson.workers.dev/api/router/installer" http-method=get http-header-field="Authorization: Bearer '+deviceToken+'" dst-path="eam-wifi-agent.rsc" check-certificate=yes',
      ':delay 2s',
      ':onerror validationError in={ /import file-name="eam-wifi-agent.rsc" verbose=yes dry-run } do={ :log error ("EAM-WIFI validation failed: " . $validationError); :error "Installation stopped safely; the previous agent was not replaced." }',
      '/import file-name="eam-wifi-agent.rsc"',
      '/file remove [find where name="eam-wifi-agent.rsc"]'
    ].join("; ");
    return json({ ok: true, expires_at: expiresAt, pairing, router_config: { model: routerModel, routeros_version: routerOsVersion, wan_interface: wanInterface, lan_interface: lanInterface, hotspot_interface: hotspotInterface }, installer_command: installerCommand, installer_script: installerScript });
  }


  if (path === "/api/support/messages" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const subject = String(input.subject || "").trim();
    const message = String(input.message || "").trim();
    const category = String(input.category || "general");
    const organizationId = input.organization_id ? String(input.organization_id) : null;
    const allowedCategories = ["account","business_setup","router_connection","vouchers","payments","technical_issue","general"];
    if (subject.length < 3 || subject.length > 140) return json({ error: "Subject must be 3–140 characters." }, 400);
    if (message.length < 10 || message.length > 4000) return json({ error: "Message must be 10–4,000 characters." }, 400);
    if (!allowedCategories.includes(category)) return json({ error: "Select a valid support category." }, 400);
    if (organizationId && !/^[0-9a-f-]{36}$/i.test(organizationId)) return json({ error: "Invalid business reference." }, 400);
    const authResponse = await supabaseFetch(env, "/auth/v1/user", { method: "GET" }, token);
    if (!authResponse.ok) return json({ error: "Your session has expired. Sign in again." }, 401);
    const authUser = await authResponse.json();
    const senderName = String(authUser.user_metadata?.full_name || authUser.user_metadata?.name || "").slice(0,120);
    const insert = await supabaseFetch(env, "/rest/v1/support_messages?select=id,created_at,status", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ user_id: authUser.id, sender_email: authUser.email || null, sender_name: senderName || null, organization_id: organizationId, category, subject, message })
    }, token);
    const body = await insert.text();
    return new Response(body, { status: insert.status, headers: JSON_HEADERS });
  }
  if (path === "/api/support/replies" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const messageId = String(input.support_message_id || "");
    const message = String(input.message || "").trim();
    const senderRole = String(input.sender_role || "");
    if (!/^[0-9a-f-]{36}$/i.test(messageId)) return json({ error: "A valid support message ID is required." }, 400);
    if (message.length < 1 || message.length > 4000) return json({ error: "Reply must be 1–4,000 characters." }, 400);
    if (!["user","admin"].includes(senderRole)) return json({ error: "Invalid sender role." }, 400);
    const authResponse = await supabaseFetch(env, "/auth/v1/user", { method: "GET" }, token);
    if (!authResponse.ok) return json({ error: "Your session has expired. Sign in again." }, 401);
    const authUser = await authResponse.json();
    const insert = await supabaseFetch(env, "/rest/v1/support_replies?select=id,support_message_id,author_id,sender_role,message,created_at", {
      method: "POST", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ support_message_id: messageId, author_id: authUser.id, sender_role: senderRole, message })
    }, token);
    return new Response(await insert.text(), { status: insert.status, headers: JSON_HEADERS });
  }
  if (path === "/api/support/replies" && request.method === "GET") {
    const messageId = String(url.searchParams.get("message_id") || "");
    if (!/^[0-9a-f-]{36}$/i.test(messageId)) return json({ error: "A valid support message ID is required." }, 400);
    const query = new URLSearchParams({ select: "id,support_message_id,author_id,sender_role,message,created_at", support_message_id: `eq.${messageId}`, order: "created_at.asc", limit: "500" });
    const upstream = await supabaseFetch(env, `/rest/v1/support_replies?${query}`, { method: "GET" }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }
  if (path === "/api/support/messages" && request.method === "GET") {
    const requestedOffset = Number(url.searchParams.get("offset") || 0);
    const offset = Number.isInteger(requestedOffset) && requestedOffset >= 0 ? requestedOffset : 0;
    const query = new URLSearchParams({ select: "id,user_id,sender_email,sender_name,organization_id,category,subject,message,status,created_at,updated_at,organization:organizations(name)", order: "created_at.desc", limit: "200", offset: String(offset) });
    const upstream = await supabaseFetch(env, `/rest/v1/support_messages?${query}`, { method: "GET" }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }
  if (path === "/api/support/messages" && request.method === "PATCH") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    if (!/^[0-9a-f-]{36}$/i.test(String(input.id || ""))) return json({ error: "A valid message ID is required." }, 400);
    if (!["new","read","closed"].includes(input.status)) return json({ error: "Invalid message status." }, 400);
    const query = new URLSearchParams({ id: `eq.${input.id}`, select: "id,status,updated_at" });
    const upstream = await supabaseFetch(env, `/rest/v1/support_messages?${query}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ status: input.status, updated_at: new Date().toISOString() }) }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }


  // Secure in-app chat. Supabase RLS remains the authority for every row.
  if (path === "/api/chat/members" && request.method === "GET") {
    const organizationId = url.searchParams.get("organization_id");
    if (organizationId && !/^[0-9a-f-]{36}$/i.test(organizationId)) return json({ error: "Invalid organization_id." }, 400);
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/list_chat_members", {
      method: "POST", body: JSON.stringify({ p_organization_id: organizationId || null })
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }
  if (path === "/api/chat/conversations" && request.method === "GET") {
    const query = new URLSearchParams({ select: "id,organization_id,conversation_type,title,created_by,created_at,updated_at", order: "updated_at.desc", limit: "100" });
    const upstream = await supabaseFetch(env, `/rest/v1/chat_conversations?${query}`, { method: "GET" }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }
  if (path === "/api/chat/conversations" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const type = String(input.conversation_type || "");
    const organizationId = input.organization_id ? String(input.organization_id) : null;
    const title = String(input.title || "").trim().slice(0, 120) || null;
    const recipients = Array.isArray(input.user_ids) ? [...new Set(input.user_ids.map(String))] : [];
    if (!["direct", "group", "broadcast"].includes(type)) return json({ error: "Invalid conversation type." }, 400);
    if (type !== "broadcast" && !/^[0-9a-f-]{36}$/i.test(organizationId || "")) return json({ error: "Choose a valid business." }, 400);
    if (type === "broadcast" && recipients.length === 0) return json({ error: "Choose at least one broadcast recipient." }, 400);
    if (recipients.length > 100 || recipients.some(id => !/^[0-9a-f-]{36}$/i.test(id))) return json({ error: "Invalid or too many recipients (maximum 100)." }, 400);
    if (type === "direct" && recipients.length !== 1) return json({ error: "A private chat requires exactly one other participant." }, 400);
    if (type === "group" && recipients.length < 1) return json({ error: "Choose at least one group participant." }, 400);
    const authResponse = await supabaseFetch(env, "/auth/v1/user", { method: "GET" }, token);
    if (!authResponse.ok) return json({ error: "Your session has expired. Sign in again." }, 401);
    const authUser = await authResponse.json();
    const created = await supabaseFetch(env, "/rest/v1/chat_conversations?select=id,organization_id,conversation_type,title,created_by,created_at,updated_at", {
      method: "POST", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ organization_id: type === "broadcast" ? null : organizationId, conversation_type: type, title, created_by: authUser.id })
    }, token);
    const createdBody = await created.text();
    if (!created.ok) return new Response(createdBody, { status: created.status, headers: JSON_HEADERS });
    const conversation = JSON.parse(createdBody || "[]")[0];
    if (!conversation?.id) return json({ error: "Conversation could not be created." }, 502);
    const rows = recipients.filter(id => id !== authUser.id).map(user_id => ({ conversation_id: conversation.id, user_id, added_by: authUser.id }));
    if (rows.length) {
      const add = await supabaseFetch(env, "/rest/v1/chat_participants", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(rows) }, token);
      if (!add.ok) {
        const detail = await add.text();
        await supabaseFetch(env, `/rest/v1/chat_conversations?id=eq.${conversation.id}`, { method: "DELETE" }, token);
        return new Response(detail, { status: add.status, headers: JSON_HEADERS });
      }
    }
    return json(conversation, 201);
  }
  if (path === "/api/chat/attachments" && request.method === "POST") {
    if (!token) return json({ error: "Authentication required." }, 401);
    let form;
    try { form = await request.formData(); } catch { return json({ error: "Choose a file to attach." }, 400); }
    const conversationId = String(form.get("conversation_id") || "");
    const file = form.get("file");
    const caption = String(form.get("body") || "").trim().slice(0, 1000);
    if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return json({ error: "A valid conversation is required." }, 400);
    if (!(file instanceof File) || file.size < 1 || file.size > 15 * 1024 * 1024) return json({ error: "Choose a file between 1 byte and 15 MB." }, 400);
    const allowed = new Set(["image/jpeg","image/png","image/webp","image/gif","application/pdf"]);
    if (!allowed.has(file.type)) return json({ error: "Only JPG, PNG, WEBP, GIF and PDF files are allowed." }, 415);
    const authResponse = await supabaseFetch(env, "/auth/v1/user", { method: "GET" }, token);
    if (!authResponse.ok) return json({ error: "Your session has expired. Sign in again." }, 401);
    const authUser = await authResponse.json();
    const safeName = (file.name || "attachment").normalize("NFKC").replace(/[^A-Za-z0-9._-]/g, "_").slice(-180) || "attachment";
    const objectPath = conversationId + "/" + authUser.id + "/" + crypto.randomUUID() + "-" + safeName;
    const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
    const uploaded = await supabaseFetch(env, "/storage/v1/object/chat-attachments/" + encodedPath, {
      method: "POST", headers: { "content-type": file.type, "x-upsert": "false" }, body: await file.arrayBuffer()
    }, token);
    if (!uploaded.ok) return new Response(await uploaded.text(), { status: uploaded.status, headers: JSON_HEADERS });
    const messageType = file.type.startsWith("image/") ? "image" : "file";
    const inserted = await supabaseFetch(env, "/rest/v1/chat_messages?select=id,conversation_id,sender_id,message_type,body,media_path,attachment_name,attachment_mime_type,attachment_size_bytes,created_at", {
      method: "POST", headers: { Prefer: "return=representation" },
      body: JSON.stringify({
        conversation_id: conversationId, sender_id: authUser.id, message_type: messageType,
        body: caption || null, media_path: objectPath, attachment_name: safeName,
        attachment_mime_type: file.type, attachment_size_bytes: file.size
      })
    }, token);
    const insertedText = await inserted.text();
    if (!inserted.ok) {
      await supabaseFetch(env, "/storage/v1/object/chat-attachments/" + encodedPath, { method: "DELETE" }, token);
      return new Response(insertedText, { status: inserted.status, headers: JSON_HEADERS });
    }
    return new Response(insertedText, { status: 201, headers: JSON_HEADERS });
  }
  if (path === "/api/chat/attachment" && request.method === "GET") {
    if (!token) return json({ error: "Authentication required." }, 401);
    const objectPath = String(url.searchParams.get("path") || "");
    const match = objectPath.match(/^([0-9a-f-]{36})\/([0-9a-f-]{36})\/([A-Za-z0-9._-]{1,220})$/i);
    if (!match) return json({ error: "Invalid attachment path." }, 400);
    const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
    const signed = await supabaseFetch(env, "/storage/v1/object/sign/chat-attachments/" + encodedPath, {
      method: "POST", body: JSON.stringify({ expiresIn: 3600 })
    }, token);
    const signedText = await signed.text();
    if (!signed.ok) return new Response(signedText, { status: signed.status, headers: JSON_HEADERS });
    const signedData = JSON.parse(signedText || "{}");
    const signedPath = signedData.signedURL || signedData.signedUrl;
    if (!signedPath) return json({ error: "Could not create a secure attachment link." }, 502);
    const absoluteUrl = signedPath.startsWith("http") ? signedPath : env.SUPABASE_URL.replace(/\/$/, "") + "/storage/v1" + (signedPath.startsWith("/") ? signedPath : "/" + signedPath);
    return json({ url: absoluteUrl, expires_in: 3600 });
  }
  if (path === "/api/chat/messages" && request.method === "GET") {
    const conversationId = String(url.searchParams.get("conversation_id") || "");
    if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return json({ error: "A valid conversation is required." }, 400);
    const query = new URLSearchParams({ select: "id,conversation_id,sender_id,message_type,body,media_path,attachment_name,attachment_mime_type,attachment_size_bytes,created_at,edited_at,deleted_at", conversation_id: `eq.${conversationId}`, order: "created_at.asc", limit: "200" });
    const upstream = await supabaseFetch(env, `/rest/v1/chat_messages?${query}`, { method: "GET" }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }
  if (path === "/api/chat/messages" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const conversationId = String(input.conversation_id || "");
    const body = String(input.body || "").trim();
    if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return json({ error: "A valid conversation is required." }, 400);
    if (!body || body.length > 5000) return json({ error: "Message must contain 1–5,000 characters." }, 400);
    const authResponse = await supabaseFetch(env, "/auth/v1/user", { method: "GET" }, token);
    if (!authResponse.ok) return json({ error: "Your session has expired. Sign in again." }, 401);
    const authUser = await authResponse.json();
    const upstream = await supabaseFetch(env, "/rest/v1/chat_messages?select=id,conversation_id,sender_id,message_type,body,created_at", {
      method: "POST", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ conversation_id: conversationId, sender_id: authUser.id, message_type: "text", body })
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }
  if (path === "/api/chat/read" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const conversationId = String(input.conversation_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(conversationId)) return json({ error: "A valid conversation is required." }, 400);
    const authResponse = await supabaseFetch(env, "/auth/v1/user", { method: "GET" }, token);
    if (!authResponse.ok) return json({ error: "Your session has expired. Sign in again." }, 401);
    const authUser = await authResponse.json();
    const query = new URLSearchParams({ conversation_id: `eq.${conversationId}`, user_id: `eq.${authUser.id}` });
    const upstream = await supabaseFetch(env, `/rest/v1/chat_participants?${query}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ last_read_at: new Date().toISOString() }) }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/platform/admin/dashboard" && request.method === "GET") {
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/platform_admin_dashboard_stats", {
      method: "POST", body: "{}"
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/platform/admin/health" && request.method === "GET") {
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/platform_admin_system_health", {
      method: "POST", body: "{}"
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/platform/admin/routers" && request.method === "GET") {
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/platform_admin_list_router_subscriptions", {
      method: "POST", body: "{}"
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/platform/admin/grant-router-trial" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    if (!/^[0-9a-f-]{36}$/i.test(String(input.device_id || ""))) {
      return json({ error: "A valid device_id is required." }, 400);
    }
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/platform_admin_grant_router_trial", {
      method: "POST",
      body: JSON.stringify({ p_device_id: input.device_id })
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/platform/admin/approve-router" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    if (!/^[0-9a-f-]{36}$/i.test(String(input.device_id || ""))) return json({ error: "A valid device_id is required." }, 400);
    if (!["cash","mobile_money","bank_transfer","other"].includes(input.payment_method)) return json({ error: "Select a valid payment method." }, 400);
    const months = Number(input.months || 1);
    if (months !== 1) return json({ error: "Router payments are approved one month at a time: TSh 7,500 per router." }, 400);
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/platform_admin_approve_router_subscription", {
      method: "POST",
      body: JSON.stringify({ p_device_id: input.device_id, p_payment_method: input.payment_method,
        p_payment_reference: input.payment_reference || null, p_months: months })
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/platform/admin/users" && request.method === "GET") {
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/platform_admin_registered_users", {
      method: "POST", body: "{}"
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/platform/admin/accounts" && request.method === "GET") {
    const query = new URLSearchParams({
      select: "id,name,slug,contact_phone,status,created_at,platform_subscriptions(status,expires_at)",
      order: "created_at.asc"
    });
    const upstream = await supabaseFetch(env, `/rest/v1/organizations?${query}`, { method: "GET" }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/platform/admin/approve" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    if (!/^[0-9a-f-]{36}$/i.test(String(input.organization_id || ""))) {
      return json({ error: "A valid organization_id is required." }, 400);
    }
    if (!["cash", "mobile_money", "bank_transfer", "other"].includes(input.payment_method)) {
      return json({ error: "Select a valid payment method." }, 400);
    }
    const months = Number(input.months || 1);
    if (!Number.isInteger(months) || months < 1 || months > 60) {
      return json({ error: "Subscription duration must be between 1 and 60 months." }, 400);
    }
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/platform_admin_approve_subscription_period", {
      method: "POST",
      body: JSON.stringify({
        p_organization_id: input.organization_id,
        p_payment_method: input.payment_method,
        p_payment_reference: input.payment_reference || null,
        p_months: months
      })
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/platform/subscription" && request.method === "GET") {
    const organizationId = url.searchParams.get("organization_id");
    if (!organizationId || !/^[0-9a-f-]{36}$/i.test(organizationId)) {
      return json({ error: "A valid organization_id is required." }, 400);
    }
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/platform_subscription_status", {
      method: "POST", body: JSON.stringify({ p_organization_id: organizationId })
    }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/vouchers/issue-paid" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const organizationId = String(input.organization_id || "");
    const deviceId = String(input.device_id || "");
    const packageId = String(input.package_id || "");
    const amountPaid = Number(input.amount_paid);
    const paymentMethod = String(input.payment_method || "");
    if (!/^[0-9a-f-]{36}$/i.test(organizationId) || !/^[0-9a-f-]{36}$/i.test(deviceId) || !/^[0-9a-f-]{36}$/i.test(packageId)) {
      return json({ error: "Valid organization_id, device_id and package_id are required." }, 400);
    }
    if (!Number.isSafeInteger(amountPaid) || amountPaid < 1) {
      return json({ error: "A valid amount paid is required." }, 400);
    }
    if (!["cash", "mobile_money", "bank_transfer", "other"].includes(paymentMethod)) {
      return json({ error: "Select a valid payment method." }, 400);
    }
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/issue_paid_wifi_voucher_for_router", {
      method: "POST",
      body: JSON.stringify({
        p_organization_id: organizationId,
        p_device_id: deviceId,
        p_package_id: packageId,
        p_amount_paid: amountPaid,
        p_payment_method: paymentMethod,
        p_customer_phone: input.customer_phone || null,
        p_payment_reference: input.payment_reference || null
      })
    }, token);
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { ...JSON_HEADERS, "cache-control": "no-store" }
    });
  }

  if (path === "/api/vouchers/generate" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    const organizationId = String(input.organization_id || "");
    const packageId = String(input.package_id || "");
    const quantity = Number(input.quantity);
    if (!/^[0-9a-f-]{36}$/i.test(organizationId) || !/^[0-9a-f-]{36}$/i.test(packageId)) {
      return json({ error: "Valid organization_id and package_id are required." }, 400);
    }
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500) {
      return json({ error: "Quantity must be an integer from 1 to 500." }, 400);
    }
    const upstream = await supabaseFetch(env, "/rest/v1/rpc/generate_wifi_vouchers", {
      method: "POST",
      body: JSON.stringify({
        p_organization_id: organizationId,
        p_package_id: packageId,
        p_quantity: quantity
      })
    }, token);
    return new Response(await upstream.text(), {
      status: upstream.status,
      headers: { ...JSON_HEADERS, "cache-control": "no-store" }
    });
  }

  if (path === "/api/organizations" && request.method === "GET") {
    const upstream = await supabaseFetch(
      env,
      "/rest/v1/organization_members?select=organization_id,role,status,organization:organizations(id,name,status,slug)&order=created_at.asc",
      { method: "GET" },
      token
    );
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  if (path === "/api/packages" && ["GET", "POST", "PATCH", "DELETE"].includes(request.method)) {
    const organizationId = url.searchParams.get("organization_id");
    const packageId = url.searchParams.get("id");
    if (request.method === "GET" && (!organizationId || !/^[0-9a-f-]{36}$/i.test(organizationId))) {
      return json({ error: "A valid organization_id is required." }, 400);
    }
    let input = {};
    if (["POST", "PATCH", "DELETE"].includes(request.method)) {
      try { input = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
    }
    const orgId = request.method === "GET" ? organizationId : String(input.organization_id || "");
    if (!/^[0-9a-f-]{36}$/i.test(orgId)) return json({ error: "A valid organization_id is required." }, 400);
    if (["PATCH", "DELETE"].includes(request.method) && !/^[0-9a-f-]{36}$/i.test(packageId || "")) {
      return json({ error: "A valid package id is required." }, 400);
    }
    // Package definitions belong to the business; voucher issuance enforces the selected router's own subscription.\n\n    const fields = ["name","description","price_tzs","duration_seconds","validity_seconds","data_limit_bytes","speed_down_kbps","speed_up_kbps","max_devices","session_mode","is_active","display_order"];
    if (request.method === "POST") {
      const name = String(input.name || "").trim();
      const price = Number(input.price_tzs);
      const duration = Number(input.duration_seconds);
      if (name.length < 2 || name.length > 100) return json({ error: "Package name must be 2–100 characters." }, 400);
      if (!Number.isSafeInteger(price) || price < 0) return json({ error: "Enter a valid whole-number price in TZS." }, 400);
      if (!Number.isInteger(duration) || duration < 1) return json({ error: "Duration must be at least one second." }, 400);
      if (input.session_mode && !["connected_time","wall_clock"].includes(input.session_mode)) return json({ error: "Invalid session mode." }, 400);
      const payload = { organization_id: orgId, name, description: String(input.description || "").trim() || null, price_tzs: price, duration_seconds: duration, validity_seconds: input.validity_seconds ? Number(input.validity_seconds) : null, data_limit_bytes: input.data_limit_bytes ? Number(input.data_limit_bytes) : null, speed_down_kbps: input.speed_down_kbps ? Number(input.speed_down_kbps) : null, speed_up_kbps: input.speed_up_kbps ? Number(input.speed_up_kbps) : null, max_devices: Number(input.max_devices || 1), session_mode: input.session_mode || "connected_time", is_active: input.is_active !== false, display_order: Number(input.display_order || 0) };
      for (const key of ["validity_seconds","data_limit_bytes","speed_down_kbps","speed_up_kbps"]) if (payload[key] !== null && (!Number.isSafeInteger(payload[key]) || payload[key] < 1)) return json({ error: "Optional validity, data and speed limits must be positive whole numbers." }, 400);
      if (!Number.isInteger(payload.max_devices) || payload.max_devices < 1 || payload.max_devices > 50) return json({ error: "Maximum devices must be from 1 to 50." }, 400);
      const upstream = await supabaseFetch(env, "/rest/v1/wifi_packages?select=*", { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(payload) }, token);
      return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
    }
    if (request.method === "PATCH") {
      const payload = {};
      for (const key of fields) if (Object.prototype.hasOwnProperty.call(input, key)) payload[key] = input[key];
      if (payload.name !== undefined) payload.name = String(payload.name).trim();
      if (payload.name !== undefined && (payload.name.length < 2 || payload.name.length > 100)) return json({ error: "Package name must be 2–100 characters." }, 400);
      if (payload.session_mode !== undefined && !["connected_time","wall_clock"].includes(payload.session_mode)) return json({ error: "Invalid session mode." }, 400);
      const query = new URLSearchParams({ id: `eq.${packageId}`, organization_id: `eq.${orgId}`, select: "*" });
      const upstream = await supabaseFetch(env, `/rest/v1/wifi_packages?${query}`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify(payload) }, token);
      return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
    }
    if (request.method === "DELETE") {
      const query = new URLSearchParams({ id: `eq.${packageId}`, organization_id: `eq.${orgId}` });
      const upstream = await supabaseFetch(env, `/rest/v1/wifi_packages?${query}`, { method: "DELETE", headers: { Prefer: "return=representation" } }, token);
      const body = await upstream.text();
      if (!upstream.ok) return new Response(body, { status: upstream.status, headers: JSON_HEADERS });
      if (body.trim() === "[]") return json({ error: "Package not found or you do not have permission to delete it." }, 404);
      return new Response(body, { status: 200, headers: JSON_HEADERS });
    }
    const query = new URLSearchParams({
      select: "id,organization_id,name,description,price_tzs,duration_seconds,validity_seconds,data_limit_bytes,speed_down_kbps,speed_up_kbps,max_devices,session_mode,is_active,display_order",
      organization_id: `eq.${orgId}`,
      order: "display_order.asc,created_at.asc"
    });
    if (url.searchParams.get("include_inactive") !== "true") query.set("is_active", "eq.true");
    const upstream = await supabaseFetch(env, `/rest/v1/wifi_packages?${query}`, { method: "GET" }, token);
    return new Response(await upstream.text(), { status: upstream.status, headers: JSON_HEADERS });
  }

  return json({ error: "Not found." }, 404);
}

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (url.pathname === "/portal") {
        const portalUrl = new URL("/portal.html", url);
        portalUrl.search = url.search;
        return env.ASSETS ? env.ASSETS.fetch(new Request(portalUrl, request)) : new Response("Portal assets unavailable.", { status: 503 });
      }
      if (url.pathname.startsWith("/api/")) {
        if (!["GET", "POST", "PATCH", "DELETE"].includes(request.method)) return json({ error: "Method not allowed." }, 405);
        return await handleApi(request, env);
      }
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response("EAM-WIFI assets are not configured.", { status: 503 });
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Unexpected server error." }, 500);
    }
  }
};
