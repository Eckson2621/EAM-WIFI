# EAM-WIFI

EAM-WIFI is a multi-tenant Wi-Fi hotspot management application by EAM VENTURES. It uses Cloudflare Workers for the application API and static interface, and Supabase for authentication and data.

## Current foundation

- Supabase Auth email/password sign-up, sign-in and sign-out.
- Business onboarding for owner, business name, separate business contact and customer mobile-money payment numbers, optional payment instructions, country, currency and timezone.
- Hotspot site registration, including branch name and physical address.
- Router metadata registration: brand, model, integration mode, optional LAN address and API port.
- A transaction-safe Supabase RPC creates the organization, owner membership, user profile, hotspot site, router record and organization settings together.
- Organization membership and Wi-Fi package lookup, scoped by the authenticated user's RLS permissions.
- Every owner/admin creates and edits their own packages (price, connected-time or wall-clock duration, validity, data cap, speed, max devices). Manual paid voucher issuance requires the exact package amount, records payment method and optional customer phone/reference, and issues one fresh globally unique one-time voucher code.
- Platform access: business registration is free and remains pending until the Super Admin approves the account. Each router is billed independently at TSh 7,500 per month after its five-minute first-connection trial; approval of one router does not activate another. Voucher issuance is blocked for a router whose own subscription is pending or expired.
- Customer portal: `/portal?site=<business-slug>` displays that business's contact number, payment number, instructions and active packages. The owner manually verifies payment to their own number, records it, and issues one voucher. Voucher redemption atomically reserves a voucher and queues one-time hotspot credentials; the voucher is marked redeemed only after the paired MikroTik confirms activation. A failed attempt becomes retryable only after the agent confirms cleanup of session-owned router objects; uncertain cleanup is held for administrator review.
- The Worker forwards the signed-in user's JWT and does not use a service-role key.
- Private chat attachment bucket (`chat-attachments`) is private and participant-scoped. The chat UI uploads image/PDF attachments through authenticated Worker routes, enforces a 15 MB limit, and serves downloads through an authenticated attachment route.
- Chat uses an authenticated Supabase Realtime subscription for conversation messages and participant changes. Regression tests cover the subscription, authenticated attachment routes, file-size limit, metadata constraints and Realtime publication migration.

## Existing Supabase project

- Project ref: `jvzjzmfnxytryzpylrqj`
- API URL: `https://jvzjzmfnxytryzpylrqj.supabase.co`

The application uses this project as its active database. Database schema and security updates are tracked in the Supabase migration history. The registration function is also stored in `database/register_wifi_business.sql`.

## Run locally

Requires Node.js 20 or newer.

```bash
npm install
npm test
npm run dev
```

## Deploy to Cloudflare Workers

The production Worker is named `wifi` and is configured by `wrangler.toml`.

### Controlled production deployment

Production deployment is deliberately manual. The GitHub Actions workflow in `.github/workflows/deploy.yml` runs only when an authorized user starts **Actions → Deploy WIFI to Cloudflare Workers** on the `main` branch and enters the exact confirmation word `DEPLOY`. It runs tests and a Wrangler dry-run before publishing the Worker. A normal push or pull request does not deploy production.

The workflow reads:
- `WIFI_BUILD_TOKEN`: a GitHub Actions secret containing a Cloudflare API token with permission to edit Workers in the EAM VENTURES Cloudflare account.
- The Cloudflare account ID is already defined in the workflow; do not create a duplicate account-ID secret.

Do not paste API tokens into chat, source files, commits, screenshots or support messages. A successful dry-run is not proof of a live deployment; the deployment job itself must complete successfully.

### Cloudflare Workers Builds (separate integration)

Cloudflare's **Workers Builds** Git integration has its own settings under the Worker dashboard's **Settings → Build**. These settings are separate from GitHub Actions secrets and from `wrangler.toml`:
- Repository: `Eckson2621/EAM-WIFI`
- Production branch: `main`
- Root directory: `/`
- Build command: optional. This Worker has no separate frontend compilation step, so `None` is valid. GitHub Actions independently runs `npm run build` for validation.
- Production deploy command: `npx wrangler deploy` (runs only for the production branch).
- Preview builds: enable Preview Builds for non-production branches and use the dedicated Preview command `npx wrangler preview`. A PR preview must not run `npx wrangler deploy` or publish the production Worker.

Cloudflare Workers Builds and GitHub Actions use separate credentials. Confirm the selected Workers Builds token is valid for the connected Cloudflare account; updating `WIFI_BUILD_TOKEN` in GitHub does not update the token selected in Cloudflare Workers Builds.

If a Workers Builds check fails, inspect the complete build log, starting at the first Wrangler error. Confirm that the Wrangler `name` is `wifi`, the root directory contains `wrangler.toml`, and the selected build token is still valid. Cloudflare documents stale/rotated tokens, mismatched Worker names, missing Wrangler configuration, and account-ID mismatches as common causes. For Preview URLs, also confirm a Preview host (`workers.dev` Preview URLs or a custom domain) is enabled. A successful preview is visible in the Worker's **Previews** section; it does not change the active production deployment.


## Router connection status

Registration creates the router record but does **not** connect to the physical router. The database and Worker support one-time owner pairing, renewable router credentials, outbound heartbeat, authenticated event polling/acknowledgement, retries, and queued session-expiry events. An owner dashboard button generates a one-time credential and a personalized RouterOS 7 installer with the token stored in the router script so it survives reboot. The script creates/removes MikroTik Hotspot users, applies uptime/data/speed/shared-device limits, and acknowledges events.

This is a connector template and has not yet been validated on a physical router; test the exact model and RouterOS release before production. The customer portal and database voucher reservation queue exist. A voucher remains reserved (not yet consumed) until the paired MikroTik confirms its queued session; if provisioning fails five times, the voucher is retryable only after confirmed cleanup, otherwise it is held for administrator review. Manual payment confirmation and one-code issuance are implemented as the owner-side workflow; no online payment provider is connected.

A private router address such as `192.168.88.1` cannot be reached directly from a public Cloudflare Worker. Do not expose an unrestricted router API port to the internet. MikroTik initiates outbound HTTPS; no inbound router API port is required. See `docs/router-connection.md`, `docs/customer-portal.md` and `docs/hardware-deployment.md`.

## Security status

- The registration RPC is `SECURITY INVOKER`, so caller grants and RLS remain in force.
- Only authenticated users can execute it; anonymous execution is revoked.
- The registration operation is atomic: if any record insert fails, the transaction rolls back.
- The router password/API secret is deliberately not collected or stored by the registration form.
- RLS is enabled on all 24 public application tables. Direct anonymous table privileges are revoked; public captive-portal and router-auth RPCs are intentional anonymous entry points.
- Admin-only `SECURITY DEFINER` RPCs enforce the authenticated Super Admin identity in their function bodies. The private schema has no client table policies, so direct reads are denied; trusted definer functions perform the required internal lookups.
- Super Admin access now requires a verified TOTP authenticator session (`aal2`). The database checks this in `private.is_platform_admin()`; the dashboard is held behind an enrollment/challenge screen until verification succeeds. Privileged router RPC implementations live in the non-exposed `private` schema with public `SECURITY INVOKER` wrappers.
- New account passwords are validated server-side: at least 12 characters, with uppercase, lowercase, a number and a symbol. This is not the same as checking against leaked passwords.
- Router subscription price validation is aligned to the current TSh 7,500/month price; the former database check incorrectly required TSh 6,000 and could block new router registration.
- Security Advisor no longer reports exposed public `SECURITY DEFINER` admin RPCs. The Worker signup route now checks new passwords against the Have I Been Pwned Pwned Passwords range API using k-anonymity (only the first five SHA-1 hash characters are sent); signup fails closed if the check service is unavailable. Supabase Auth's native leaked-password setting remains disabled on the current plan and still requires the supported paid plan to enable globally: https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection
- All 24 public application tables have RLS enabled. A temporary two-business test (rolled back after execution) confirmed cross-business reads are isolated for organizations, routers, packages and router subscriptions; cross-business package insertion and approval-status changes were rejected.
- Automated Worker tests now cover MFA endpoint authentication, malformed factor/code rejection, weak-password rejection, and the existing public/protected API guards. Physical MikroTik pairing, captive-portal redirects, session expiry and real internet access still require hardware testing before production.

## Repository layout

```text
src/index.js                         Cloudflare Worker API
public/index.html                    Browser application and onboarding form
public/css/style.css                 Application styles
public/js/app.js                     Authentication, subscriptions and admin approval
public/portal.html                   Customer captive portal
public/js/portal.js                  Public package list and voucher submission
database/register_wifi_business.sql  Atomic Supabase registration RPC
database/supabase_completion_patch.sql  Database defaults, status and router heartbeat fixes
database/router_event_queue_rpc.sql  Secure router event claim/retry/acknowledgement RPCs
database/customer_payment_router_runtime.sql  Customer payment settings and router voucher/session runtime
database/business_registration_payment_details.sql  Atomic registration with separate customer payment number
database/platform_admin_system_health.sql  Super Admin system health diagnostics
database/router_heartbeat_freshness_guard.sql  Require fresh heartbeat before voucher redemption
database/network_device_member_status_read.sql  Let each business member inspect its router status
public/downloads/eam-wifi-agent-template.rsc  Unconfigured template personalized at router pairing
database/global_unique_voucher_generation.sql  Global unique voucher generator
database/fix_voucher_redemption_reservation.sql  Reserve vouchers until router acknowledgement; safe retry/manual review
database/harden_suspended_router_trial.sql  Prevent suspended routers from using an unexpired first-heartbeat trial
database/protect_redeemed_voucher_history.sql  Voucher history protection
database/manual_paid_voucher_issue.sql  Manual paid-voucher issuance and sales ledger
database/platform_monthly_subscription_approval.sql  legacy business-subscription workflow (not the current per-router billing flow)
database/public_wifi_portal_and_atomic_voucher_redemption.sql  Public portal and atomic redemption
docs/router-connection.md            Secure router pairing and operational checklist
tests/worker.test.js                 Basic Worker request-validation tests
.github/workflows/deploy.yml         Test and deploy workflow
wrangler.toml                        Cloudflare Worker configuration
package.json                         Scripts and Wrangler dependency
.dev.vars.example                    Local environment template
```

## Business payment, customer access and communication

- Each new business registration must enter a business contact phone and a separate customer payment phone. Payment phone and optional instructions are saved atomically with the business.
- Owners/admins can update those public details from the business package dashboard. Customers see the pay-to number and instructions on that business's captive portal.
- Customers pay the business directly. The owner must verify receipt, select the package, record amount/method/reference, and issue the voucher. Automatic confirmation from M-Pesa/Airtel Money/Tigo Pesa is not configured.
- Registered owners communicate with Super Admin through Help → Support messages. Messages are delivered to the Super Admin inbox, replies return to the owner, and owners can follow up. Platform router subscription payment is manual via Airtel Lipa 653740570, recipient ECKSON AMULIKE MWAMPAJA; owners retain the TxID for Super Admin verification. Support calls/SMS/WhatsApp only: 0613794448. The support number is not the payment destination.
- Router pairing and customer voucher flow are implemented in code, but physical RouterOS, hotspot redirect, walled-garden, time/data exhaustion and reboot/outage tests remain required before production.

## Super Admin operational checks

Each business dashboard shows its own router heartbeat/pairing status. The Super Admin dashboard includes a System Health panel that queries the database for active/pending businesses, recent router heartbeats, stale/offline/unpaired routers, pending/processing/failed router events, queued/active/expired/blocked customer sessions, unused/redeemed vouchers, active/pending/expired subscriptions and new support messages. A router is counted online only when its last heartbeat is within two minutes. This is a cloud/database diagnostic; a real customer internet test still requires a phone connected to the physical hotspot.
