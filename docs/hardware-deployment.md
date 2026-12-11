# EAM-WIFI hardware deployment

## Selected first-installation design

This is the equipment layout to use for the current TSh 500,000 first-site plan. It deliberately uses a separate MikroTik gateway and outdoor access point.

- **Gateway / Hotspot controller:** MikroTik hEX **RB750Gr3**, running RouterOS v7 (the EAM-WIFI connector template requires RouterOS 7.13 or newer).
- **Outdoor Wi-Fi access point:** TP-Link Omada **EAP225-Outdoor**. It is an AP/bridge only; it does not replace the MikroTik Hotspot gateway.
- **Target:** start with a small outdoor service and test up to about 30 simultaneous client devices. This is a capacity target, not a guarantee. Real capacity and coverage depend on ISP bandwidth, device mix, interference, mounting height and the site layout.
- **Important:** the RB750Gr3 has no built-in Wi-Fi. The EAP225-Outdoor supplies the customer Wi-Fi radio. Register and pair the MikroTik hEX in EAM-WIFI; do not register the EAP as a second router.

The RB750Gr3 provides five Gigabit Ethernet ports and RouterOS. Its PoE is **input only**; it is not a PoE power source for the EAP. The EAP225-Outdoor supports 802.3af PoE or 24 V passive PoE, but the correct power supply must match the exact EAP hardware revision and the unit supplied by the seller.

## Wiring

```text
ISP modem / ONT (LAN)
        |
        | Ethernet
        v
MikroTik hEX RB750Gr3
  ether1 = WAN
  customer LAN = Hotspot bridge
        |
        | Ethernet from customer LAN
        v
Compatible EAP PoE injector (LAN port)
        |
        | injector PoE port
        v
TP-Link EAP225-Outdoor (AP / bridge mode)
        |
        | 2.4 GHz + 5 GHz Wi-Fi
        v
Customer phones and laptops
```

The injector's **LAN** side connects to the MikroTik customer LAN; its **PoE** side connects to the EAP. Use the injector or PoE switch specified for the exact EAP hardware revision. Do not connect an EAP PoE input directly to a hEX port expecting the hEX to power it.

Configure the MikroTik as the single gateway: WAN, NAT/firewall, customer DHCP and the Hotspot server belong on the MikroTik. Configure the EAP in AP/bridge mode with its own DHCP server and NAT disabled. Keep customer traffic on the MikroTik-controlled Hotspot network.

## Power, battery backup and cable checklist

- Keep the normal MikroTik power adapter with the hEX. The hEX product package lists a 24 V, 0.38 A adapter.
- Confirm whether the exact EAP225-Outdoor box includes the compatible PoE injector. If it does not, buy the correct 802.3af or 24 V passive PoE supply for that exact hardware revision.
- Size the UPS/battery backup to power **all three loads together**: the ISP modem/ONT, the hEX power adapter and the EAP PoE injector. Do not assume a battery that powers only the MikroTik will keep Wi-Fi online.
- Do not connect a bare battery directly to either device. Use the correct regulated power supply/UPS and have DC/AC wiring checked by a competent installer.
- Use outdoor-rated, UV-resistant, solid-copper Ethernet cable (not copper-clad aluminium/CCA). Measure the actual run, leave service slack, protect connectors from water and use suitable mounting, surge protection and grounding for the installation.
- Keep the hEX and PoE injector in a dry, ventilated and protected location. Mount the EAP outdoors with its supplied pole/wall kit and avoid placing it behind metal or inside a cabinet.

A battery capacity or runtime cannot be specified safely until the exact modem, injector and UPS/battery models are known. The seller must confirm the EAP hardware version and included accessories before payment.

## EAM-WIFI software and connection boundary

The Cloudflare Worker and Supabase application already contain business onboarding, owner pairing, hashed router credentials, router-initiated HTTPS heartbeat, event polling/acknowledgement, package management, manual paid-voucher issuance and atomic voucher redemption.

The MikroTik RouterOS agent is still marked **pilot**. The hEX has not yet been physically paired or acceptance-tested. The EAP is only the access radio and has no separate EAM-WIFI connector.

- The MikroTik initiates outbound HTTPS to EAM-WIFI. No public inbound RouterOS API or Winbox port is required.
- The Hotspot must already have working ISP/WAN, DNS, DHCP, NAT/firewall and a customer-facing Hotspot server before importing the agent.
- Add `mikro.eckson.workers.dev` to the Hotspot walled garden.
- Use `http-pap` for the external portal login form, or HTTPS login with a valid router certificate. A CHAP-only configuration will not accept the portal's plain username/password form.
- Exclude Hotspot customer traffic from FastTrack where required so MikroTik simple-queue speed limits are actually enforced.
- The dashboard's personalized installer contains a one-time router credential. Download it privately and never post it in chat, support messages, screenshots or GitHub.
- Customer payments are currently confirmed manually by the business owner. EAM-WIFI does not automatically confirm M-Pesa, Airtel Money, Tigo Pesa or bank payments.

Business registration is free and stays pending until Super Admin approval. Each physical router has its own five-minute trial beginning at its first successful heartbeat, then requires separate approval of its TSh 7,500 monthly router subscription. Router approval does not configure the customer's Wi-Fi or ISP connection.

## Connection sequence when the equipment is ready

1. Record the exact RB750Gr3 and EAP225 hardware revisions and update the MikroTik to a supported RouterOS v7 release.
2. Connect the ISP modem to hEX ether1. Configure the WAN, firewall/NAT, DHCP and customer Hotspot bridge.
3. Connect a hEX customer-LAN port to the PoE injector LAN port; connect the injector PoE port to the EAP. Set the EAP to AP/bridge mode.
4. Configure the Hotspot login page to redirect to the business portal using the URL snippet shown by the EAM-WIFI owner dashboard. Preserve the site slug, client MAC, `link-login-only` and `link-orig` parameters.
5. Add the EAM-WIFI hostname to the Hotspot walled garden and confirm the login method/certificate and FastTrack exclusions.
6. In EAM-WIFI, register the RB750Gr3 as the MikroTik router, then use **Connect MikroTik router** to create and download the personalized installer.
7. Import the script through Winbox/WebFig Files and RouterOS Terminal. Confirm the router becomes Online and its event queue is acknowledged.
8. Issue a low-value test voucher, redeem it from a phone connected to the EAP, and confirm real internet access and the correct session limits.

## Physical acceptance tests required before selling vouchers

- Pairing survives a router reboot and a short ISP outage; stale routers are not shown as online.
- A valid voucher creates the correct Hotspot user/profile and gives a phone internet access.
- Wrong, expired, already-used, wrong-business and disabled-package vouchers are rejected.
- Connected-time, wall-clock expiry, data cap, speed and shared-device limits behave as configured.
- Expiry disconnects/removes the active Hotspot user; queued events are retried safely if the router is temporarily offline.
- Test at progressively higher client counts up to the 30-device target and check real speed per user, latency and signal at the intended coverage points.
- Disconnect mains power and verify that the selected battery/UPS keeps the modem, hEX and AP powered for the required business operating period.

A cloud heartbeat, simulator or successful GitHub deployment is not proof that a customer can browse the internet. Do not describe the site as production-ready until the physical acceptance tests pass.

## Current status

The latest checked GitHub deployment workflow and Center activity integration workflow both completed successfully. The Supabase project is active and the application schema has 25 public application tables with RLS enabled. At the latest database check, there were two Auth users but no registered businesses, routers, packages, vouchers, sales or router events. No physical router has yet been paired. The first real setup therefore still needs business registration/approval, device pairing and the physical acceptance tests above.
