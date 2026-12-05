# EAM-WIFI MikroTik RouterOS v7 heartbeat diagnostic starter
# This file is intentionally heartbeat-only. It is NOT the full voucher connector.
# For voucher provisioning, download the personalized installer from the EAM-WIFI
# owner pairing workflow: public/downloads/eam-wifi-agent-template.rsc
# Keep the one-time device token private.

:global eamWifiWorker "https://wifi.eckson.workers.dev"
:global eamWifiDeviceToken "PASTE_ONE_TIME_DEVICE_TOKEN_HERE"

:do {
  :local headers ("Authorization: Bearer " . $eamWifiDeviceToken . ",Content-Type: application/json")
  :local response [/tool fetch url=($eamWifiWorker . "/api/router/heartbeat") \
    http-method=post \
    http-data="{}" \
    http-header-field=$headers \
    output=user as-value \
    check-certificate=yes]
  :local body [:deserialize from=json value=($response->"data")]
  :if (($body->"ok") != true) do={ :error "EAM-WIFI heartbeat rejected" }
  :log info "EAM-WIFI authenticated heartbeat succeeded"
} on-error={
  :log warning "EAM-WIFI heartbeat failed; check WAN, DNS, HTTPS certificate and device token"
}
