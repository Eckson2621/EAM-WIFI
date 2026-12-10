// EAM-WIFI global dark theme; preference is shared across every screen.
(function initTheme(){
  const saved = localStorage.getItem("eamwifi_theme");
  document.documentElement.dataset.theme = saved === "light" ? "light" : "dark";
  document.addEventListener("DOMContentLoaded", () => {
    const button = document.getElementById("theme-toggle");
    const sync = () => { if (button) button.textContent = document.documentElement.dataset.theme === "dark" ? "☀️ Light mode" : "🌙 Dark mode"; };
    sync();
    button?.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = next;
      localStorage.setItem("eamwifi_theme", next);
      sync();
    });
  });
})();
const $ = (id) => document.getElementById(id);
let mode = "signin";
const PLATFORM_ADMIN_EMAIL = "mwalimueckson2104@gmail.com";
let pendingMfa = null;

function jwtAssuranceLevel(token) {
  try {
    const part = String(token || "").split(".")[1];
    if (!part) return "";
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(normalized)).aal || "";
  } catch { return ""; }
}

const EAM_ACTIVITY_ENDPOINT="https://pzgnnjwmwylkmikcxwmf.supabase.co/functions/v1/feedback-center";
const EAM_ACTIVITY_KEY="sb_publishable_1jZy2d-qVJOiCZvHoB6-ow_AytoxBA2";
async function reportEamActivity(eventType,accessToken){
 if(!accessToken)return;
 try{
  const response=await fetch(EAM_ACTIVITY_ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json","apikey":EAM_ACTIVITY_KEY,"Authorization":"Bearer "+accessToken},body:JSON.stringify({action:"system_activity_ingest",app_name:"EAM WIFI",event_type:eventType})});
  // A stale registration retry is expected for accounts created before the 48-hour reporting window.
  if(!response.ok&&response.status!==409)console.warn("EAM Center activity report rejected (HTTP "+response.status+").");
 }catch(error){console.warn("EAM Center activity report unavailable:",error?.message||"request failed");}
}

let session = null;
let selectedOrganization = null;

$("year").textContent = new Date().getFullYear();

const GUIDE_KEY = "eamwifi_guide_completed_v1";
let helpReturnTarget = null;
function finishGuide() {
  localStorage.setItem(GUIDE_KEY, "yes");
  $("welcome-guide").classList.add("hidden");
  $("open-help").classList.remove("hidden");
  if (helpReturnTarget) {
    $(helpReturnTarget).classList.remove("hidden");
    helpReturnTarget = null;
  } else {
    $("auth-panel").classList.remove("hidden");
    $("auth-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  }
}
$("guide-understood").addEventListener("change", (event) => {
  $("guide-confirm").disabled = !event.target.checked;
});
$("guide-confirm").addEventListener("click", () => {
  if (!$("guide-understood").checked) return;
  finishGuide();
});
$("guide-skip").addEventListener("click", finishGuide);
$("open-help").addEventListener("click", () => {
  helpReturnTarget = ["platform-admin", "dashboard", "business-onboarding"].find((id) => !$(id).classList.contains("hidden")) || null;
  $("welcome-guide").classList.remove("hidden");
  $("auth-panel").classList.add("hidden");
  $("business-onboarding").classList.add("hidden");
  $("dashboard").classList.add("hidden");
  $("platform-admin").classList.add("hidden");
  $("welcome-guide").scrollIntoView({ behavior: "smooth", block: "start" });
});





async function sendSupportMessage(event) {
  event.preventDefault();
  if (!session?.access_token) {
    $("support-feedback").textContent = "Please sign in first, then reopen Help to send your message.";
    $("support-feedback").style.color = "#a33b32";
    return;
  }
  const button = $("support-send");
  button.disabled = true;
  $("support-feedback").textContent = "Sending your message securely…";
  try {
    const memberships = await api("/api/organizations");
    const active = memberships.find((m) => m.status === "active" && m.role === "owner");
    await api("/api/support/messages", { method: "POST", body: JSON.stringify({
      category: $("support-category").value,
      subject: $("support-subject").value.trim(),
      message: $("support-message").value.trim(),
      organization_id: active?.organization_id || null
    }) });
    $("support-form").reset();
    $("support-feedback").textContent = "Message sent to the Super Admin. Thank you.";
    $("support-feedback").style.color = "#26734d";
    await loadMySupportMessages();
  } catch (error) {
    $("support-feedback").textContent = error.message;
    $("support-feedback").style.color = "#a33b32";
  } finally { button.disabled = false; }
}
$("support-form").addEventListener("submit", sendSupportMessage);

let supportInboxOffset = 0;
let supportInboxLoaded = 0;
async function loadSupportInbox(append = false) {
  const host = $("support-inbox");
  if (!host) return;
  if (!append) { supportInboxOffset = 0; supportInboxLoaded = 0; host.textContent = "Loading messages…"; }
  try {
    const messages = await api(`/api/support/messages?offset=${supportInboxOffset}`);
    if (!append) host.replaceChildren();
    const counts = { new: 0, read: 0, closed: 0 };
    messages.forEach((m) => {
      counts[m.status] = (counts[m.status] || 0) + 1;
      const card = document.createElement("article"); card.className = "support-message-card";
      const head = document.createElement("div"); head.className = "dashboard-head";
      const title = document.createElement("strong"); title.textContent = m.subject;
      const status = document.createElement("span"); status.className = "support-status status-" + m.status; status.textContent = m.status.toUpperCase();
      head.append(title, status);
      const org = Array.isArray(m.organization) ? m.organization[0]?.name : m.organization?.name;
      const meta = document.createElement("p"); meta.className = "muted small";
      meta.textContent = `${m.sender_name || "User"} · ${m.sender_email || m.user_id} · ${org || "No business selected"} · ${m.category.replaceAll("_"," ")} · ${new Date(m.created_at).toLocaleString()}`;
      const body = document.createElement("p"); body.className = "support-message-body"; body.textContent = m.message;
      const thread = document.createElement("div"); thread.className = "support-thread";
      const threadTitle = document.createElement("strong"); threadTitle.textContent = "Conversation";
      const threadList = document.createElement("div"); threadList.className = "support-replies stack";
      const replyForm = document.createElement("form"); replyForm.className = "support-reply-form";
      const replyInput = document.createElement("textarea"); replyInput.required = true; replyInput.maxLength = 4000; replyInput.rows = 2; replyInput.placeholder = "Write your reply to this user…";
      const replyButton = document.createElement("button"); replyButton.type = "submit"; replyButton.className = "primary"; replyButton.textContent = "Send reply";
      replyForm.append(replyInput, replyButton);
      replyForm.addEventListener("submit", async (event) => {
        event.preventDefault(); replyButton.disabled = true;
        try {
          await api("/api/support/replies", { method: "POST", body: JSON.stringify({ support_message_id: m.id, sender_role: "admin", message: replyInput.value.trim() }) });
          replyInput.value = "";
          await renderSupportReplies(m.id, threadList, "admin");
          await api("/api/support/messages", { method: "PATCH", body: JSON.stringify({ id: m.id, status: "read" }) });
          status.textContent = "READ"; status.className = "support-status status-read";
        } catch (error) { window.alert(error.message); }
        finally { replyButton.disabled = false; }
      });
      thread.append(threadTitle, threadList, replyForm);
      renderSupportReplies(m.id, threadList, "admin");
      const controls = document.createElement("div"); controls.className = "support-actions";
      [["new","Mark new"],["read","Mark read"],["closed","Close message"]].forEach(([value,label]) => {
        const b = document.createElement("button"); b.type = "button"; b.className = "secondary"; b.textContent = label; b.disabled = m.status === value;
        b.addEventListener("click", async () => {
          b.disabled = true;
          try { await api("/api/support/messages", { method: "PATCH", body: JSON.stringify({ id: m.id, status: value }) }); await loadSupportInbox(false); }
          catch (error) { b.disabled = false; window.alert(error.message); }
        });
        controls.append(b);
      });
      card.append(head, meta, body, thread, controls); host.append(card);
    });
    supportInboxLoaded += messages.length;
    $("support-inbox-summary").textContent = `Loaded ${supportInboxLoaded} messages · This list is paginated; use “Load older messages” to continue through the inbox.`;
    supportInboxOffset += messages.length;
    $("support-load-older").hidden = messages.length < 200;
    if (!supportInboxLoaded) host.textContent = "No support messages have been received yet.";
  } catch (error) {
    host.textContent = "Could not load support inbox: " + error.message;
    $("support-inbox-summary").textContent = "";
  }
}
$("support-refresh").addEventListener("click", () => loadSupportInbox(false));
$("support-load-older").addEventListener("click", () => loadSupportInbox(true));

async function renderSupportReplies(messageId, host, viewerRole) {
  try {
    const replies = await api(`/api/support/replies?message_id=${encodeURIComponent(messageId)}`);
    host.replaceChildren();
    if (!replies.length) {
      const empty = document.createElement("p"); empty.className = "muted small"; empty.textContent = "No replies yet."; host.append(empty); return;
    }
    replies.forEach((reply) => {
      const item = document.createElement("article"); item.className = "support-reply " + (reply.sender_role === "admin" ? "reply-admin" : "reply-user");
      const label = document.createElement("strong"); label.textContent = reply.sender_role === "admin" ? "Super Admin" : "You / Customer";
      const date = document.createElement("small"); date.textContent = new Date(reply.created_at).toLocaleString();
      const content = document.createElement("p"); content.className = "support-message-body"; content.textContent = reply.message;
      item.append(label, date, content); host.append(item);
    });
  } catch (error) {
    host.textContent = "Could not load replies: " + error.message;
  }
}

async function loadMySupportMessages() {
  const host = $("support-own-list");
  if (!host) return;
  if (!session?.access_token) { host.textContent = "Sign in to view your support conversations and replies."; return; }
  host.textContent = "Loading your conversations…";
  try {
    const messages = await api("/api/support/messages?offset=0");
    host.replaceChildren();
    if (!messages.length) { host.textContent = "You have not sent a support message yet."; return; }
    messages.forEach((m) => {
      const card = document.createElement("article"); card.className = "support-message-card";
      const head = document.createElement("div"); head.className = "dashboard-head";
      const subject = document.createElement("strong"); subject.textContent = m.subject;
      const status = document.createElement("span"); status.className = "support-status status-" + m.status; status.textContent = m.status.toUpperCase();
      head.append(subject, status);
      const date = document.createElement("p"); date.className = "muted small"; date.textContent = "Sent " + new Date(m.created_at).toLocaleString();
      const original = document.createElement("p"); original.className = "support-message-body"; original.textContent = m.message;
      const replies = document.createElement("div"); replies.className = "support-replies stack";
      const form = document.createElement("form"); form.className = "support-reply-form";
      const input = document.createElement("textarea"); input.required = true; input.maxLength = 4000; input.rows = 2; input.placeholder = "Write a follow-up message…";
      const send = document.createElement("button"); send.type = "submit"; send.className = "primary"; send.textContent = "Send follow-up";
      form.append(input, send);
      form.addEventListener("submit", async (event) => {
        event.preventDefault(); send.disabled = true;
        try {
          await api("/api/support/replies", { method: "POST", body: JSON.stringify({ support_message_id: m.id, sender_role: "user", message: input.value.trim() }) });
          input.value = ""; await renderSupportReplies(m.id, replies, "user");
        } catch (error) { window.alert(error.message); }
        finally { send.disabled = false; }
      });
      card.append(head, date, original, replies, form); host.append(card);
      renderSupportReplies(m.id, replies, "user");
    });
  } catch (error) { host.textContent = "Could not load your messages: " + error.message; }
}
$("support-own-refresh").addEventListener("click", loadMySupportMessages);


async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body) headers.set("content-type", "application/json");
  if (session?.access_token) headers.set("authorization", `Bearer ${session.access_token}`);
  const response = await fetch(path, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.msg || data.message || data.error_description || data.error || `Request failed (${response.status})`);
  return data;
}

function showMessage(message, isError = true) {
  $("auth-message").textContent = message;
  $("auth-message").style.color = isError ? "#a33b32" : "#26734d";
}

function setMode(nextMode) {
  mode = nextMode;
  $("login-tab").classList.toggle("active", mode === "signin");
  $("signup-tab").classList.toggle("active", mode === "signup");
  $("submit-auth").textContent = mode === "signin" ? "Sign in" : "Create account";
  $("password").autocomplete = mode === "signin" ? "current-password" : "new-password";
  $("password").minLength = mode === "signup" ? 12 : 8;
  $("password").placeholder = mode === "signup" ? "12+ characters: uppercase, lowercase, number and symbol" : "Password";

  $("password").title = mode === "signup"
    ? "At least 12 characters with uppercase, lowercase, a number and a symbol."
    : "Enter your account password.";
  $("signup-details").classList.toggle("hidden", mode !== "signup");
  ["signup-owner","signup-business","signup-phone","signup-country","signup-region","signup-district","signup-address"].forEach((id) => {
    const field = $(id);
    field.required = mode === "signup";
    field.disabled = mode !== "signup";
  });
  showMessage("");
}

function saveSession(value) {
  session = value;
  if (value) sessionStorage.setItem("eamwifi_session", JSON.stringify(value));
  else {
    sessionStorage.removeItem("eamwifi_session");
    if (window.EAMChat?.stop) window.EAMChat.stop();
  }
}

const PLATFORM_CONTACT_PHONE = "0613794448";
const PLATFORM_LIPA_NUMBER = "653740570";
const PLATFORM_LIPA_NAME = "ECKSON AMULIKE MWAMPAJA";
function createRouterPaymentNotice(router, organizationRouters = []) {
  const raw = router.router_subscriptions;
  const sub = Array.isArray(raw) ? raw[0] : raw;
  const now = Date.now();
  const paid = sub && sub.status === "active" && sub.expires_at && new Date(sub.expires_at).getTime() > now;
  if (paid) return null;
  const trialExpiry = sub && sub.trial_expires_at ? new Date(sub.trial_expires_at).getTime() : 0;
  const trialStarted = Boolean(sub && sub.trial_started_at);
  const trialRunning = trialExpiry > now;
  const paidExpired = Boolean(sub?.status === "active" && !paid);
  const otherTrialRouter = organizationRouters.find((candidate) => {
    if (candidate.id === router.id) return false;
    const candidateRaw = candidate.router_subscriptions;
    const candidateSub = Array.isArray(candidateRaw) ? candidateRaw[0] : candidateRaw;
    return Boolean(candidateSub?.trial_started_at);
  });
  const panel = document.createElement("div");
  panel.className = "router-payment-notice";
  panel.style.cssText = "margin:10px 0;padding:14px;border:1px solid #e4a63b;border-radius:12px;background:#fff8e8;color:#5c3b08";
  const heading = document.createElement("strong");
  heading.textContent = trialRunning
    ? "14-day router trial is running · Jaribio linaendelea"
    : trialStarted
      ? "Router trial ended · Muda wa majaribio umeisha"
      : paidExpired
        ? "Paid subscription expired · Usajili umeisha"
        : otherTrialRouter
          ? "Business trial already used · Jaribio la biashara limetumika"
          : "Awaiting Super Admin approval · Inasubiri idhini";
  const detail = document.createElement("p");
  detail.textContent = trialRunning
    ? "Router hii imeidhinishwa kwa siku 14. Muda ukiisha, lipia TSh 7,500 kwa mwezi ili kuendelea."
    : trialStarted
      ? "Siku 14 zimeisha. Lipia TSh 7,500/= kwa mwezi kupitia Airtel Lipa namba 653740570, jina ECKSON AMULIKE MWAMPAJA, kisha hifadhi TxID kwa uthibitisho."
      : paidExpired
        ? "Muda wa malipo ya router hii umeisha. Lipa TSh 7,500/= kwa mwezi na wasiliana na Super Admin kwa uthibitisho."
        : otherTrialRouter
          ? "Biashara hii tayari imetumia jaribio lake la siku 14 kwenye router nyingine. Router hii inahitaji usajili wa kawaida wa TSh 7,500/= kwa mwezi."
          : "Router moja tu kwa kila biashara inaweza kupewa siku 14. Subiri Super Admin aidhinishe router hii kabla ya kuanza kuuza vocha.";
  const price = document.createElement("strong"); price.textContent = "LIPA TSh 7,500/= kwa mwezi kwa router";
  const phone = document.createElement("p"); phone.textContent = "Airtel Lipa: " + PLATFORM_LIPA_NUMBER + " · Jina la mpokeaji: " + PLATFORM_LIPA_NAME + ". Hifadhi TxID kwa uthibitisho wa Super Admin.";
  const timer = document.createElement("small");
  if (trialRunning) { timer.dataset.trialExpires = String(trialExpiry); panel.append(heading, detail, timer, price, phone); }
  else panel.append(heading, detail, price, phone);
  return panel;
}
setInterval(() => {
  document.querySelectorAll("[data-trial-expires]").forEach((node) => {
    const seconds = Math.max(0, Math.ceil((Number(node.dataset.trialExpires) - Date.now()) / 1000));
    node.textContent = seconds > 0 ? "Muda uliobaki: " + Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0") : "Muda wa majaribio umeisha. Lipa ili kuendelea.";
  });
}, 1000);
function setPlatformCallNotice(element, message) {
  element.replaceChildren();
  const text = document.createElement("p");
  text.textContent = message + " Contact the Super Admin using the saved support number.";
  const actions = document.createElement("div");
  actions.style.cssText = "display:flex;gap:14px;flex-wrap:wrap;margin-top:8px";
  const call = document.createElement("a");
  call.href = "tel:" + PLATFORM_CONTACT_PHONE;
  call.textContent = "Piga simu · Call";
  call.className = "portal-link";
  const sms = document.createElement("a");
  sms.href = "sms:" + PLATFORM_CONTACT_PHONE + "?body=" + encodeURIComponent("Habari Super Admin, nimejisajili EAM-WIFI. Tafadhali nisaidie kuhusu idhini ya akaunti yangu.");
  sms.textContent = "Tuma SMS";
  sms.className = "portal-link";
  const waNumber = PLATFORM_CONTACT_PHONE.replace(/\\D/g, "").replace(/^0/, "255");
  const whatsapp = document.createElement("a");
  whatsapp.href = "https://wa.me/" + waNumber + "?text=" + encodeURIComponent("Habari Super Admin, nimejisajili EAM-WIFI. Tafadhali nisaidie kuhusu idhini ya akaunti yangu.");
  whatsapp.target = "_blank";
  whatsapp.rel = "noopener noreferrer";
  whatsapp.textContent = "WhatsApp";
  whatsapp.className = "portal-link";
  actions.append(call, sms, whatsapp);
  element.append(text, actions);
}

const ADMIN_PENDING_KEY = "eamwifi_admin_pending_ids_v1";
let adminPendingPollTimer = null;
let adminNotificationPrimed = false;

function updateAdminPendingNotifications(accounts) {
  const pending = (Array.isArray(accounts) ? accounts : []).filter(account => account.status !== "active");
  const ids = pending.map(account => String(account.id)).filter(Boolean);
  const current = new Set(ids);
  let previous = [];
  try { previous = JSON.parse(localStorage.getItem(ADMIN_PENDING_KEY) || "[]"); } catch { previous = []; }
  if (!adminNotificationPrimed) {
    if (!localStorage.getItem(ADMIN_PENDING_KEY)) localStorage.setItem(ADMIN_PENDING_KEY, JSON.stringify(ids));
    adminNotificationPrimed = true;
  } else {
    const previousSet = new Set(previous);
    const fresh = pending.filter(account => !previousSet.has(String(account.id)));
    if (fresh.length && "Notification" in window && Notification.permission === "granted") {
      fresh.forEach(account => {
        const notice = new Notification("EAM-WIFI: Usajili mpya unasubiri idhini", {
          body: (account.name || "Biashara mpya") + " · " + (account.contact_phone || "Hakuna simu") + " — fungua Dashboard kuidhinisha.",
          tag: "eamwifi-registration-" + account.id
        });
        notice.onclick = () => { window.focus(); notice.close(); };
      });
    }
    localStorage.setItem(ADMIN_PENDING_KEY, JSON.stringify([...new Set([...previous, ...ids])]));
  }
  const count = document.getElementById("admin-pending-count");
  if (count) count.textContent = String(pending.length);
  const status = document.getElementById("admin-notification-status");
  if (status && "Notification" in window) {
    status.textContent = Notification.permission === "granted"
      ? "Arifa za simu zimewashwa. Acha dashboard/browser ikiwa wazi ili ipokee taarifa."
      : Notification.permission === "denied"
        ? "Arifa zimezuiwa kwenye browser. Ruhusu notifications kwenye mipangilio ya browser."
        : "Washa ruhusa ya notifications ili upokee taarifa mpya kwenye simu.";
  }
}

async function enableAdminPhoneNotifications() {
  const status = document.getElementById("admin-notification-status");
  if (!("Notification" in window)) {
    if (status) status.textContent = "Browser hii haitumii notifications. Tumia Chrome ya simu.";
    return;
  }
  const permission = await Notification.requestPermission();
  if (status) status.textContent = permission === "granted"
    ? "Arifa zimewashwa. Dashboard/browser inahitaji kubaki wazi ili ipokee taarifa."
    : "Hukuruhusu notifications. Badilisha ruhusa kwenye mipangilio ya browser.";
  if (permission === "granted") {
    const button = document.getElementById("enable-admin-notifications");
    if (button) button.textContent = "Arifa zimewashwa · Notifications enabled";
  }
};

$("enable-admin-notifications").addEventListener("click", enableAdminPhoneNotifications);

function startAdminPendingPolling() {
  if (adminPendingPollTimer) clearInterval(adminPendingPollTimer);
  adminPendingPollTimer = setInterval(async () => {
    if (!session?.access_token || !document.getElementById("platform-admin") || document.getElementById("platform-admin").classList.contains("hidden")) return;
    try { await loadPlatformAccounts(); } catch { /* Keep the dashboard usable if polling is temporarily offline. */ }
  }, 30000);
}

async function refreshRouterPaymentNotices() {
  const hosts = Array.from(document.querySelectorAll("[data-router-payment-host]"));
  const orgIds = [...new Set(hosts.map((host) => host.dataset.organizationId).filter(Boolean))];
  for (const orgId of orgIds) {
    try {
      const routers = await api("/api/routers?organization_id=" + encodeURIComponent(orgId));
      hosts.filter((host) => host.dataset.organizationId === orgId).forEach((host) => {
        const router = routers.find((item) => item.id === host.dataset.routerPaymentHost);
        if (!router) return;
        host.replaceChildren();
        const notice = createRouterPaymentNotice(router, routers);
        if (notice) { host.append(notice); host.hidden = false; } else host.hidden = true;
      });
    } catch (error) { /* Retain the last known payment notice when refresh fails. */ }
  }
}
let routerPaymentRefreshTimer = null;
function startRouterPaymentRefresh() {
  if (routerPaymentRefreshTimer) clearInterval(routerPaymentRefreshTimer);
  routerPaymentRefreshTimer = setInterval(refreshRouterPaymentNotices, 15000);
}
async function loadWorkspace() {
  const user = await api("/api/auth/user");
  const isPlatformAdmin = (user.email || "").toLowerCase() === PLATFORM_ADMIN_EMAIL;
  if (isPlatformAdmin && jwtAssuranceLevel(session?.access_token) !== "aal2") {
    saveSession(null);
    $("platform-admin").classList.add("hidden");
    $("dashboard").classList.add("hidden");
    $("business-onboarding").classList.add("hidden");
    $("auth-panel").classList.remove("hidden");
    $("mfa-panel")?.classList.add("hidden");
    showMessage("Authenticator verification is required for Super Admin. Sign in again and enter your six-digit code.");
    return;
  }
  const memberships = await api("/api/organizations");
  startRouterPaymentRefresh();
  if (window.EAMChat) await window.EAMChat.start(user, memberships);
  const profile = user.user_metadata || {};
  const prefill = (name, value) => {
    const field = $("business-form")?.elements.namedItem(name);
    if (field && value && !field.value) field.value = value;
  };
  prefill("owner_name", profile.full_name);
  prefill("business_name", profile.business_name);
  prefill("contact_phone", profile.contact_phone);
  prefill("country_code", profile.country_code || "TZ");
  prefill("site_address", [profile.business_address, profile.district, profile.region].filter(Boolean).join(", "));
  if (profile.business_name) prefill("site_name", profile.business_name + " Hotspot");
  $("auth-panel").classList.add("hidden");
  const ownsBusiness = memberships.some((membership) => membership.role === "owner" && membership.status === "active");
  $("admin-open-business").classList.toggle("hidden", !(isPlatformAdmin && ownsBusiness));
  $("business-back-admin").classList.toggle("hidden", !isPlatformAdmin);
  $("onboarding-back-admin").classList.toggle("hidden", !isPlatformAdmin);
  $("platform-admin").classList.toggle("hidden", !isPlatformAdmin);
  if (isPlatformAdmin) {
    await Promise.all([loadPlatformStats(), loadPlatformHealth(), loadPlatformAccounts(), loadPlatformRouters(), loadSupportInbox()]);
    startAdminPendingPolling();
  }
  await loadMySupportMessages();
  if (!memberships.length) {
    $("dashboard").classList.add("hidden");
    $("business-onboarding").classList.toggle("hidden", isPlatformAdmin);
    return;
  }
  $("business-onboarding").classList.add("hidden");
  $("dashboard").classList.remove("hidden");
  if (isPlatformAdmin) $("dashboard").classList.add("hidden");
  $("welcome").textContent = memberships.find((membership) => membership.role === "owner")?.organization?.name || "Your Wi-Fi business";
  const notice = $("subscription-notice");
  notice.classList.add("hidden");
  const host = $("organizations");
  host.replaceChildren();
  $("packages").innerHTML = '<p class="muted">Choose an organization to view packages.</p>';
  memberships.forEach(async (membership) => {
    const card = document.createElement("div");
    card.className = "item";
    const info = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = membership.organization?.name || `Organization ${membership.organization_id}`;
    const meta = document.createElement("small");
    const orgStatus = membership.organization?.status || "unknown";
    meta.textContent = `Role: ${membership.role} · Membership: ${membership.status} · Business: ${orgStatus}`;
    if (membership.role === "owner" || membership.role === "admin") notice.classList.add("hidden");
    info.append(name, meta);
    let routers = [];
    try {
      routers = await api(`/api/routers?organization_id=${encodeURIComponent(membership.organization_id)}`);
      const routerInfo = document.createElement("small");
      if (!routers.length) {
        routerInfo.textContent = "Router: not registered";
      } else {
        routerInfo.textContent = "Router: " + routers.map((router) => {
          const fresh = router.last_seen_at && Date.now() - new Date(router.last_seen_at).getTime() < 120000;
          const state = router.connection_status === "online" && fresh ? "ONLINE" :
            router.connection_status === "pairing_pending" ? "PAIRING PENDING" :
            router.connection_status === "online" ? "STALE HEARTBEAT" : String(router.connection_status || "UNKNOWN").toUpperCase();
          return (router.name || router.model || router.vendor || "MikroTik") + " — " + state;
        }).join(" | ");
      }
      info.append(routerInfo);
      if (membership.role === "owner" || membership.role === "admin") {
        routers.forEach((router) => {
          const noticeHost = document.createElement("div");
          noticeHost.dataset.routerPaymentHost = router.id;
          noticeHost.dataset.organizationId = membership.organization_id;
          const notice = createRouterPaymentNotice(router, routers);
          if (notice) noticeHost.append(notice); else noticeHost.hidden = true;
          info.append(noticeHost);
        });
      }
      if (membership.role === "owner" || membership.role === "admin") {
        const routerSubscriptions = routers.map((router) => {
          const raw = router.router_subscriptions;
          const sub = Array.isArray(raw) ? raw[0] : raw;
          const trialActive = sub?.trial_expires_at && new Date(sub.trial_expires_at) > new Date();
          const state = sub?.status === "active" && sub.expires_at && new Date(sub.expires_at) > new Date()
            ? "ACTIVE" : trialActive ? "TRIAL" : sub?.trial_started_at ? "TRIAL EXPIRED" : (sub?.status === "active" ? "EXPIRED" : String(sub?.status || "PENDING").toUpperCase());
          return `${router.name || "Router"}: ${state} · TSh 7,500/month`;
        });
        if (routerSubscriptions.length) {
          const billing = document.createElement("small");
          billing.textContent = "Router subscriptions: " + routerSubscriptions.join(" | ");
          info.append(billing);
        }
        const addRouterButton = document.createElement("button");
        addRouterButton.type = "button";
        addRouterButton.className = "secondary";
        addRouterButton.textContent = "＋ Add New Router · Ongeza router";
        const addRouterForm = document.createElement("form");
        addRouterForm.className = "package-form";
        addRouterForm.hidden = true;
        addRouterForm.innerHTML = `
          <label>Hotspot/site name<input name="site_name" required minlength="2" maxlength="100" placeholder="Branch or location name"></label>
          <label>Site address<input name="site_address" maxlength="200" placeholder="Optional address"></label>
          <label>Router name<input name="router_name" required minlength="2" maxlength="100" placeholder="Router 2"></label>
          <label>Router brand<select name="router_vendor"><option value="mikrotik">MikroTik</option><option value="ubiquiti">Ubiquiti</option><option value="tp_link">TP-Link</option><option value="huawei">Huawei</option><option value="other">Other</option></select></label>
          <label>Router model<input name="router_model" maxlength="100" placeholder="Optional model"></label>
          <p class="muted small" data-compat-note role="status">MikroTik pilot: exact model and firmware testing required before automatic voucher activation.</p>
          <div class="package-form-actions"><button class="primary" type="submit">Register router</button><small class="muted" data-feedback>One router per business may receive a 14-day trial after Super Admin approval. Other routers cost TSh 7,500 per month.</small></div>
        `;
        addRouterButton.addEventListener("click", () => { addRouterForm.hidden = !addRouterForm.hidden; });

        const routerCompatibilityMessages = {
          mikrotik: "PILOT: RouterOS agent exists; exact model and firmware still require hardware acceptance tests.",
          ubiquiti: "PLANNED: automatic voucher activation is not available until a tested controller/API adapter exists.",
          tp_link: "PLANNED: compatibility may require an Omada controller; standalone models are not assumed compatible.",
          huawei: "PLANNED: exact model, firmware and controller/API or RADIUS support must be verified.",
          other: "ASSESSMENT REQUIRED: exact manufacturer, model, firmware and hotspot/controller details are needed."
        };
        const addRouterVendor = addRouterForm.querySelector('select[name="router_vendor"]');
        const addRouterCompatibility = addRouterForm.querySelector("[data-compat-note]");
        addRouterVendor.addEventListener("change", () => {
          addRouterCompatibility.textContent = routerCompatibilityMessages[addRouterVendor.value] || routerCompatibilityMessages.other;
        });

        addRouterForm.addEventListener("submit", async (event) => {
          event.preventDefault();
          const submit = addRouterForm.querySelector('button[type="submit"]');
          const feedback = addRouterForm.querySelector("[data-feedback]");
          submit.disabled = true; feedback.textContent = "Registering router…";
          try {
            const form = addRouterForm.elements;
            const created = await api("/api/routers", { method: "POST", body: JSON.stringify({
              organization_id: membership.organization_id, site_name: form.site_name.value.trim(),
              site_address: form.site_address.value.trim(), router_name: form.router_name.value.trim(),
              router_vendor: form.router_vendor.value, router_model: form.router_model.value.trim(),
              integration_type: form.router_vendor.value === "mikrotik" ? "mikrotik_hotspot" : "other"
            }) });
            feedback.textContent = `Router registered. Wait for Super Admin to grant the business's one 14-day trial to this or another router. Additional routers cost TSh 7,500/month. Router ID: ${created.device_id}`;
            addRouterForm.reset();
            await loadWorkspace();
          } catch (error) { feedback.textContent = error.message; submit.disabled = false; }
        });
        info.append(addRouterButton, addRouterForm);
      }
    } catch (error) {
      const routerInfo = document.createElement("small");
      routerInfo.textContent = "Router status unavailable: " + error.message;
      info.append(routerInfo);
    }
    if (membership.role === "owner" || membership.role === "admin") {
      const portalLinks = document.createElement("div"); portalLinks.className = "stack";
      routers.forEach((router) => {
        const raw = router.site; const site = Array.isArray(raw) ? raw[0] : raw;
        if (!site?.slug) return;
        const portalLink = document.createElement("a");
        portalLink.href = `/portal?site=${encodeURIComponent(site.slug)}`;
        portalLink.target = "_blank"; portalLink.rel = "noopener";
        portalLink.textContent = `Open customer Wi-Fi portal · ${site.name || router.name || "Router"}`;
        portalLink.className = "portal-link"; portalLinks.append(portalLink);
      });
      if (!portalLinks.childElementCount && membership.organization?.slug) {
        const portalLink = document.createElement("a"); portalLink.href = `/portal?site=${encodeURIComponent(membership.organization.slug)}`;
        portalLink.target = "_blank"; portalLink.rel = "noopener"; portalLink.textContent = "Open customer Wi-Fi portal";
        portalLink.className = "portal-link"; portalLinks.append(portalLink);
      }
      info.append(portalLinks);
    }
    if (membership.role === "owner" || membership.role === "admin") {
      const pairRouterSelect = document.createElement("select");
      pairRouterSelect.setAttribute("aria-label", "Choose the MikroTik router to pair");
      const pairPrompt = document.createElement("option"); pairPrompt.value = ""; pairPrompt.textContent = "Choose MikroTik router to connect";
      pairRouterSelect.append(pairPrompt);
      routers.filter((router) => String(router.vendor || "").toLowerCase() === "mikrotik").forEach((router) => {
        const raw = router.site; const site = Array.isArray(raw) ? raw[0] : raw;
        const option = document.createElement("option"); option.value = router.id;
        option.textContent = `${router.name || "MikroTik"} · ${site?.name || "Hotspot"}`; pairRouterSelect.append(option);
      });
      const pairButton = document.createElement("button");
      pairButton.type = "button";
      pairButton.className = "secondary";
      pairButton.textContent = "Connect MikroTik · Unganisha MikroTik";
      pairButton.disabled = pairRouterSelect.options.length < 2;
      const setupPanel = document.createElement("div");
      setupPanel.className = "form-note hidden";
      pairButton.addEventListener("click", async () => {
        if (!pairRouterSelect.value) {
          setupPanel.classList.remove("hidden");
          setupPanel.textContent = "Choose the MikroTik router you want to connect first.";
          return;
        }
        pairButton.disabled = true;
        pairButton.textContent = "Preparing secure pairing…";
        setupPanel.classList.remove("hidden");
        setupPanel.textContent = "Generating a one-time router credential…";
        try {
          const pairing = await api("/api/router/pair", {
            method: "POST",
            body: JSON.stringify({ device_id: pairRouterSelect.value })
          });
          if (!pairing.installer_script) throw new Error("The configured router installer was not returned.");
          // Safe, repeat-aware WAN bootstrap for OLAX -> MikroTik. Preserve existing LAN/Hotspot.
          const networkBootstrap = [
            '# EAM-WIFI starter: OLAX MT30 LAN -> MikroTik hEX ether1 (WAN)',
            '# OLAX must already have a working SIM, data bundle and mobile internet.',
            '# Existing LAN bridge, DHCP server and Hotspot are deliberately not reset.',
            ':if ([:len [/ip dhcp-client find where interface=ether1]] = 0) do={ /ip dhcp-client add interface=ether1 add-default-route=yes use-peer-dns=no disabled=no comment="EAM-WIFI OLAX WAN" } else={ /ip dhcp-client set [find where interface=ether1] add-default-route=yes use-peer-dns=no disabled=no }',
            ':if ([:len [/ip firewall nat find where chain=srcnat and out-interface=ether1 and action=masquerade]] = 0) do={ /ip firewall nat add chain=srcnat out-interface=ether1 action=masquerade comment="EAM-WIFI WAN NAT" }',
            ':if ([:len [/ip dns get servers]] = 0) do={ /ip dns set servers=1.1.1.1,8.8.8.8 }',
            '/ip dns set allow-remote-requests=yes',
            ':if ([:len [/ip hotspot walled-garden find where dst-host="wifi.eckson.workers.dev"]] = 0) do={ /ip hotspot walled-garden add dst-host=wifi.eckson.workers.dev action=allow }',
            '# EAM-WIFI heartbeat/event agent follows'
          ].join("\n");
          const setupScript = networkBootstrap + "\n" + pairing.installer_script;
          setupPanel.replaceChildren();
          const title = document.createElement("strong");
          title.textContent = "STEP 1 — Copy the single MikroTik installer";
          const warning = document.createElement("p");
          warning.textContent = "This private installer expires at " + new Date(pairing.expires_at).toLocaleString() + ". Copy it once, then paste it once into MikroTik WebFig → Terminal.";
          const command = document.createElement("textarea");
          command.readOnly = true; command.rows = 14; command.value = setupScript;
          command.setAttribute("aria-label", "Private EAM-WIFI MikroTik setup script");
          const copy = document.createElement("button");
          copy.type = "button"; copy.className = "primary"; copy.textContent = "Copy ONE MikroTik command";
          copy.addEventListener("click", async () => {
            try { await navigator.clipboard.writeText(setupScript); copy.textContent = "Copied — paste once into Terminal"; }
            catch { command.focus(); command.select(); copy.textContent = "Code selected — copy it"; }
          });
          const details = document.createElement("p");
          details.textContent = "Before pasting: OLAX MT30 must already have working mobile internet and connect to MikroTik ether1. You do NOT enter or send your MikroTik admin password or WinBox login to EAM-WIFI: the selected router receives a one-time device token. This ONE command prepares the ether1 WAN DHCP/NAT, preserves existing DNS servers, allows router DNS for clients, adds the EAM-WIFI portal exception and installs the secure outbound Agent. It does not reset your LAN, DHCP server, Hotspot, customer accounts or TP-Link. Paste once in WebFig → Terminal. Then check /ping 1.1.1.1 and /ping google.com. If OLAX has no internet, the installer cannot create it. Never expose RouterOS API or Winbox to the public internet. Treat the generated script as a password: do not share screenshots or forward it to anyone.";
          const verifyTitle = document.createElement("strong");
          verifyTitle.textContent = "STEP 2 — Verify that MikroTik is talking to EAM-WIFI";
          const verifyText = document.createElement("p");
          verifyText.textContent = "After pasting, wait about 30 seconds, then run these read-only checks in Terminal. The scheduler should exist and the log should show the EAM-WIFI connector heartbeat/event check. Refresh this EAM-WIFI dashboard to see ONLINE (the dashboard may take up to two minutes to update).";
          const verifyCode = document.createElement("textarea");
          verifyCode.readOnly = true; verifyCode.rows = 5;
          verifyCode.value = '/system scheduler print detail where name="eam-wifi-agent"\n/system script print where name="eam-wifi-agent"\n/log print where message~"EAM-WIFI"\n/ping 1.1.1.1 count=4\n/ping wifi.eckson.workers.dev count=4';
          const copyVerify = document.createElement("button");
          copyVerify.type = "button"; copyVerify.className = "secondary"; copyVerify.textContent = "Copy verification commands";
          copyVerify.addEventListener("click", async () => {
            try { await navigator.clipboard.writeText(verifyCode.value); copyVerify.textContent = "Copied verification commands"; }
            catch { verifyCode.focus(); verifyCode.select(); copyVerify.textContent = "Select and copy commands"; }
          });
          const verifyNote = document.createElement("p");
          verifyNote.className = "muted small";
          verifyNote.textContent = "If the scheduler is missing, installation did not finish. If ping to 1.1.1.1 fails, fix OLAX/WAN first. If internet works but the dashboard stays offline, check the EAM-WIFI log for certificate, DNS or authentication errors. Never post the generated token or full installer script in support messages.";
          const portalTitle = document.createElement("strong");
          portalTitle.textContent = "Captive portal redirect for login.html";
          const selectedRouter = routers.find((router) => router.id === pairRouterSelect.value);
          const selectedSiteRaw = selectedRouter?.site;
          const selectedSite = Array.isArray(selectedSiteRaw) ? selectedSiteRaw[0] : selectedSiteRaw;
          const slug = selectedSite?.slug || membership.organization?.slug || "";
          const portalSnippet = `<script>
const portal = new URL("https://wifi.eckson.workers.dev/portal");
portal.searchParams.set("site", "${slug}");
portal.searchParams.set("mac", "$(mac)");
portal.searchParams.set("link-login-only", "$(link-login-only)");
portal.searchParams.set("link-orig", "$(link-orig)");
window.location.replace(portal.toString());
</script>`;
          const portalCode = document.createElement("textarea");
          portalCode.readOnly = true; portalCode.rows = 8; portalCode.value = portalSnippet;
          const copyPortal = document.createElement("button");
          copyPortal.type = "button"; copyPortal.className = "secondary"; copyPortal.textContent = "Copy captive portal redirect";
          copyPortal.addEventListener("click", async () => {
            try { await navigator.clipboard.writeText(portalSnippet); copyPortal.textContent = "Copied"; }
            catch { portalCode.focus(); portalCode.select(); copyPortal.textContent = "Select and copy snippet"; }
          });
          const gardenTitle = document.createElement("strong");
          gardenTitle.textContent = "Allow the portal before Wi-Fi login";
          const gardenCode = document.createElement("textarea");
          gardenCode.readOnly = true; gardenCode.rows = 2;
          gardenCode.value = "/ip hotspot walled-garden add dst-host=wifi.eckson.workers.dev action=allow";
          const copyGarden = document.createElement("button");
          copyGarden.type = "button"; copyGarden.className = "secondary"; copyGarden.textContent = "Copy walled-garden command";
          copyGarden.addEventListener("click", async () => {
            try { await navigator.clipboard.writeText(gardenCode.value); copyGarden.textContent = "Copied"; }
            catch { gardenCode.focus(); gardenCode.select(); copyGarden.textContent = "Select and copy command"; }
          });
          const apTitle = document.createElement("strong");
          apTitle.textContent = "TP-Link EAP110-Outdoor · Wi-Fi settings";
          const apIntro = document.createElement("p");
          apIntro.textContent = "The EAP110 is configured locally, not through the EAM-WIFI cloud. Connect it to a MikroTik LAN port through its compatible PoE injector. Open the EAP's local management page, choose Access Point mode, set the Wi-Fi name and password below, and keep DHCP/NAT disabled on the EAP.";
          const ssidLabel = document.createElement("label");
          ssidLabel.textContent = "Wi-Fi name (SSID)";
          const ssidInput = document.createElement("input");
          ssidInput.type = "text"; ssidInput.maxLength = 32; ssidInput.placeholder = "e.g. EAM VENTURES WiFi";
          ssidLabel.append(ssidInput);
          const wifiPasswordLabel = document.createElement("label");
          wifiPasswordLabel.textContent = "Wi-Fi password";
          const wifiPasswordInput = document.createElement("input");
          wifiPasswordInput.type = "password"; wifiPasswordInput.minLength = 8; wifiPasswordInput.maxLength = 63; wifiPasswordInput.placeholder = "At least 8 characters";
          wifiPasswordLabel.append(wifiPasswordInput);
          const apNote = document.createElement("p");
          apNote.className = "muted small";
          apNote.textContent = "These fields are only a local checklist for you. The password is not uploaded to EAM-WIFI and is not pushed automatically to the EAP110.";
          const apCopy = document.createElement("button");
          apCopy.type = "button"; apCopy.className = "secondary"; apCopy.textContent = "Copy EAP110 setup details";
          apCopy.addEventListener("click", async () => {
            if (!ssidInput.value.trim() || wifiPasswordInput.value.length < 8) {
              apNote.textContent = "Enter a Wi-Fi name and a password of at least 8 characters first.";
              return;
            }
            const text = "TP-Link EAP110-Outdoor setup\\nMode: Access Point\\nSSID: " + ssidInput.value.trim() + "\\nWi-Fi password: " + wifiPasswordInput.value + "\\nDHCP server: Disabled\\nNAT/router mode: Disabled\\nConnection: MikroTik LAN via compatible PoE injector";
            try { await navigator.clipboard.writeText(text); apNote.textContent = "Copied. Paste/use these details in the EAP110 local setup page. The password stays in this browser action only."; }
            catch { apNote.textContent = "Clipboard unavailable. Keep these details and enter them manually in the EAP110 local setup page."; }
          });
          const finalCheck = document.createElement("p");
          finalCheck.textContent = "Final test: connect a phone to the new Wi-Fi, confirm it receives a 192.168.88.x address, then open the EAM-WIFI customer portal. If there is no internet, test the OLAX first and then MikroTik /ping 1.1.1.1.";
          const advanced = document.createElement("details");
          advanced.className = "router-advanced-setup";
          const advancedSummary = document.createElement("summary");
          advancedSummary.textContent = "Optional: customer portal and TP-Link EAP110 setup";
          advanced.append(advancedSummary, portalTitle, portalCode, copyPortal, gardenTitle, gardenCode, copyGarden, apTitle, apIntro, ssidLabel, wifiPasswordLabel, apNote, apCopy, finalCheck);
          setupPanel.append(title, warning, command, copy, details, verifyTitle, verifyText, verifyCode, copyVerify, verifyNote, advanced);
          pairButton.textContent = "Generate a new pairing token";
        } catch (error) {
          setupPanel.textContent = "Pairing failed: " + error.message;
          pairButton.textContent = "Retry router pairing";
        } finally { pairButton.disabled = false; }
      });
      card.append(pairRouterSelect, pairButton, setupPanel);
    }

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "View packages";
    button.disabled = orgStatus !== "active";
    if (orgStatus !== "active") button.title = "Your business is awaiting platform approval.";
    button.addEventListener("click", () => loadPackages(membership.organization_id, membership.role));
    card.append(info, button);
    host.append(card);
  });
}

async function loadPlatformStats() {
  const ids = ["stat-businesses","stat-active","stat-pending","stat-sites","stat-routers","stat-customers","stat-vouchers","stat-sessions","stat-month-revenue","stat-total-revenue"];
  try {
    const stats = await api("/api/platform/admin/dashboard");
    const number = (value) => Number(value || 0).toLocaleString();
    $("stat-businesses").textContent = number(stats.businesses_total);
    $("stat-active").textContent = number(stats.businesses_active);
    $("stat-pending").textContent = number(stats.businesses_pending);
    $("stat-sites").textContent = number(stats.hotspot_sites);
    $("stat-routers").textContent = number(stats.routers_online) + " / " + number(stats.routers_total);
    $("stat-customers").textContent = number(stats.customers_total);
    $("stat-vouchers").textContent = number(stats.vouchers_total);
    $("stat-sessions").textContent = number(stats.sessions_active);
    $("stat-month-revenue").textContent = "TZS " + number(stats.payments_month_tzs);
    $("stat-total-revenue").textContent = "TZS " + number(stats.payments_total_tzs);
    const setBar = (id, value, max) => {
      const node = $(id);
      if (node) node.style.width = (max > 0 ? Math.max(0, Math.min(100, value / max * 100)) : 0) + "%";
    };
    $("chart-active-label").textContent = number(stats.businesses_active);
    $("chart-pending-label").textContent = number(stats.businesses_pending);
    $("chart-active-value").textContent = number(stats.businesses_active);
    $("chart-pending-value").textContent = number(stats.businesses_pending);
    $("business-donut-total").textContent = number(stats.businesses_total);
    const businessTotal = Number(stats.businesses_total || 0);
    const activeShare = businessTotal ? Number(stats.businesses_active || 0) / businessTotal * 100 : 0;
    $("business-donut").style.setProperty("--active-share", activeShare + "%");
    $("router-donut-total").textContent = number(stats.routers_total);
    $("router-online-legend").textContent = number(stats.routers_online);
    $("router-offline-legend").textContent = number(Math.max(0, Number(stats.routers_total || 0) - Number(stats.routers_online || 0)));
    const routerTotal = Number(stats.routers_total || 0);
    const routerShare = routerTotal ? Number(stats.routers_online || 0) / routerTotal * 100 : 0;
    $("router-donut").style.setProperty("--active-share", routerShare + "%");
    $("chart-routers-label").textContent = number(stats.routers_online) + " / " + number(stats.routers_total);
    $("chart-sessions-label").textContent = number(stats.sessions_active);
    $("chart-customers-label").textContent = number(stats.customers_total);
    setBar("chart-active-bar", Number(stats.businesses_active || 0), Number(stats.businesses_total || 0));
    setBar("chart-pending-bar", Number(stats.businesses_pending || 0), Number(stats.businesses_total || 0));
    setBar("chart-routers-bar", Number(stats.routers_online || 0), Number(stats.routers_total || 0));
    const networkMax = Math.max(Number(stats.sessions_active || 0), Number(stats.customers_total || 0), 1);
    setBar("chart-sessions-bar", Number(stats.sessions_active || 0), networkMax);
    setBar("chart-customers-bar", Number(stats.customers_total || 0), networkMax);
  } catch (error) {
    ids.forEach((id) => { if ($(id)) $(id).textContent = "Unavailable"; });
    $("platform-admin-message").textContent = "Dashboard data could not load: " + error.message;
  }
}

async function loadPlatformHealth() {
  const host = $("platform-health");
  if (!host) return;
  host.textContent = "Checking routers, vouchers, sessions and support…";
  try {
    const s = await api("/api/platform/admin/health");
    const number = (value) => Number(value || 0).toLocaleString();
    const items = [
      ["Businesses active / pending", number(s.businesses_active) + " / " + number(s.businesses_pending)],
      ["Routers online / total", number(s.routers_online) + " / " + number(s.routers_total)],
      ["Router heartbeat stale", number(s.routers_stale)],
      ["Routers offline / error", number(s.routers_offline)],
      ["Routers not paired", number(s.routers_not_configured)],
      ["Router events pending / processing", number(s.router_events_pending) + " / " + number(s.router_events_processing)],
      ["Router events failed", number(s.router_events_failed)],
      ["Customer sessions queued / active", number(s.sessions_queued) + " / " + number(s.sessions_active)],
      ["Sessions expired / blocked", number(s.sessions_expired) + " / " + number(s.sessions_blocked)],
      ["Vouchers unused / redeemed", number(s.vouchers_unused) + " / " + number(s.vouchers_redeemed)],
      ["Router subscriptions active / pending", number(s.subscriptions_active) + " / " + number(s.subscriptions_pending)],
      ["Router subscriptions expired", number(s.subscriptions_expired)],
      ["New support messages", number(s.support_new)]
    ];
    host.replaceChildren();
    items.forEach(([label, value]) => {
      const card = document.createElement("div");
      card.className = "stat-card";
      const title = document.createElement("span"); title.textContent = label;
      const amount = document.createElement("strong"); amount.textContent = value;
      card.append(title, amount); host.append(card);
    });
    $("platform-health-message").textContent = "Last checked: " + new Date(s.checked_at).toLocaleString() + ". Stale heartbeat means no router heartbeat for more than 2 minutes.";
  } catch (error) {
    host.textContent = "System check failed: " + error.message;
    $("platform-health-message").textContent = "Refresh after checking the Worker and Supabase connection.";
  }
}

if ($("health-refresh")) $("health-refresh").addEventListener("click", loadPlatformHealth);

async function loadPlatformAccounts() {
  const host = $("platform-accounts");
  if (!host) return;
  host.textContent = "Loading business accounts…";
  try {
    const accounts = await api("/api/platform/admin/accounts");
    updateAdminPendingNotifications(accounts);
    host.replaceChildren();
    if (!accounts.length) { host.textContent = "No business registrations yet."; return; }
    accounts.forEach((account) => {
      const card = document.createElement("div"); card.className = "item";
      const info = document.createElement("div");
      const name = document.createElement("strong"); name.textContent = account.name;
      const meta = document.createElement("small");
      meta.textContent = `${account.contact_phone || "No phone"} · Business status: ${account.status} · Router subscriptions are billed separately at TSh 7,500/month each.`;
      info.append(name,meta);
      const approve = document.createElement("button"); approve.type="button"; approve.className="secondary";
      approve.textContent = account.status === "active" ? "Business approved" : "Approve business registration";
      approve.disabled = account.status === "active";
      const message = document.createElement("small"); message.className="muted";
      approve.addEventListener("click",async()=>{
        if(!window.confirm(`Approve ${account.name} as an EAM-WIFI business? There is no business registration fee. One router may receive a 14-day trial after Super Admin approval; additional routers cost TSh 7,500/month.`)) return;
        approve.disabled=true; message.textContent="Approving business…";
        try {
          await api("/api/platform/admin/approve",{method:"POST",body:JSON.stringify({organization_id:account.id,payment_method:"other",payment_reference:null,months:1})});
          message.textContent="Business approved. Now review and approve payment for each router below.";
          await loadPlatformAccounts(); await loadPlatformRouters();
        } catch(error){message.textContent=error.message;approve.disabled=false;}
      });
      card.append(info,approve,message); host.append(card);
    });
  } catch(error) { host.textContent=error.message; }
  await loadPlatformUsers();
}
$("platform-users-refresh")?.addEventListener("click", loadPlatformUsers);
async function loadPlatformUsers() {
  const host = $("platform-users");
  if (!host) return;
  host.textContent = "Loading registered users…";
  try {
    const users = await api("/api/platform/admin/users");
    host.replaceChildren();
    const count = document.createElement("p");
    count.className = "muted small";
    count.textContent = `${users.length} registered account(s), including users who have not registered a business or connected a router.`;
    host.append(count);
    if (!users.length) {
      const empty = document.createElement("p"); empty.className = "muted"; empty.textContent = "No user accounts registered yet."; host.append(empty); return;
    }
    users.forEach((user) => {
      const card = document.createElement("article"); card.className = "item";
      const info = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = user.display_name || user.email || "Unnamed account";
      const meta = document.createElement("small");
      const created = user.created_at ? new Date(user.created_at).toLocaleString() : "Unknown";
      const lastSeen = user.last_sign_in_at ? new Date(user.last_sign_in_at).toLocaleString() : "Not signed in yet";
      const businesses = Number(user.business_count || 0);
      meta.textContent = `${user.email || "No email"} · Registered: ${created} · Last sign-in: ${lastSeen} · Businesses: ${businesses}`;
      const state = document.createElement("small"); state.className = "muted";
      state.textContent = businesses ? (Array.isArray(user.business_names) ? user.business_names.map((b) => `${b.name} (${b.status})`).join(", ") : "Business registered") : "Account only — no business or router registered yet";
      info.append(name, meta, state);
      card.append(info); host.append(card);
    });
  } catch (error) {
    host.textContent = "Could not load registered users: " + error.message;
  }
}
async function loadPlatformRouters() {
  const host = $("platform-routers");
  if (!host) return;
  host.textContent = "Loading router subscriptions…";
  try {
    const routers = await api("/api/platform/admin/routers");
    host.replaceChildren();
    if (!routers.length) { host.textContent = "No routers registered yet."; return; }
    routers.forEach((router) => {
      const card = document.createElement("article"); card.className = "item";
      const info = document.createElement("div");
      const org = Array.isArray(router.organization) ? router.organization[0] : router.organization;
      const site = Array.isArray(router.site) ? router.site[0] : router.site;
      const raw = router.router_subscriptions;
      const sub = Array.isArray(raw) ? raw[0] : raw;
      const orgTrialRouter = routers.find((candidate) => {
        if (candidate.organization_id !== router.organization_id) return false;
        const candidateRaw = candidate.router_subscriptions;
        const candidateSub = Array.isArray(candidateRaw) ? candidateRaw[0] : candidateRaw;
        return Boolean(candidateSub?.trial_started_at);
      });
      const trialExpiry = sub?.trial_expires_at ? new Date(sub.trial_expires_at) : null;
      const trialActive = Boolean(trialExpiry && trialExpiry > new Date());
      const paidActive = sub?.status === "active" && sub.expires_at && new Date(sub.expires_at) > new Date();
      const name = document.createElement("strong"); name.textContent = `${org?.name || "Business"} — ${router.name || router.model || "Router"}`;
      const meta = document.createElement("small");
      const status = paidActive ? "ACTIVE" : trialActive ? "TRIAL" : sub?.trial_started_at ? "TRIAL EXPIRED" : (sub?.status === "active" ? "EXPIRED" : String(sub?.status || "PENDING").toUpperCase());
      const trialState = trialActive ? " · 14-day trial until " + trialExpiry.toLocaleString()
        : sub?.trial_started_at ? " · 14-day trial already used" : "";
      meta.textContent = `${site?.name || "No site"} · ${router.vendor || "Unknown brand"} · ${org?.contact_phone || "No phone"} · ${status}${trialState} · ${sub?.expires_at ? "Paid expiry " + new Date(sub.expires_at).toLocaleDateString() : "No paid term"} · TSh 7,500/month`;
      info.append(name, meta);
      const controls = document.createElement("div"); controls.className = "stack";
      const period = document.createElement("small"); period.textContent = "Billing period: 1 month · TSh 7,500 per router";
      const trialMessage = document.createElement("small"); trialMessage.className = "muted";
      const grantTrial = document.createElement("button"); grantTrial.type = "button"; grantTrial.className = "secondary";
      const canGrantTrial = !orgTrialRouter && !paidActive && sub?.status === "pending" && !sub?.trial_started_at;
      if (canGrantTrial) {
        grantTrial.textContent = "Grant 14-day trial (one router only)";
        grantTrial.addEventListener("click", async () => {
          if (!window.confirm(`Grant the one 14-day router trial to ${router.name || "this router"} for ${org?.name || "this business"}? Other routers in this business will not receive a free trial.`)) return;
          grantTrial.disabled = true; trialMessage.textContent = "Granting 14-day trial…";
          try {
            const result = await api("/api/platform/admin/grant-router-trial", {
              method: "POST", body: JSON.stringify({ device_id: router.id })
            });
            trialMessage.textContent = "14-day trial granted until " + new Date(result.trial_expires_at).toLocaleString();
            await loadPlatformRouters(); await loadPlatformHealth();
          } catch (error) {
            trialMessage.textContent = error.message;
            grantTrial.disabled = false;
          }
        });
        controls.append(grantTrial);
      } else if (orgTrialRouter) {
        const usedRaw = orgTrialRouter.router_subscriptions;
        const usedSub = Array.isArray(usedRaw) ? usedRaw[0] : usedRaw;
        trialMessage.textContent = orgTrialRouter.id === router.id
          ? (trialActive ? "This router is using the business's only 14-day trial." : "This router has already used the business's only 14-day trial.")
          : `This business's one 14-day trial was assigned to ${orgTrialRouter.name || "another router"}.`;
        controls.append(trialMessage);
      } else if (paidActive) {
        trialMessage.textContent = "This router already has an active paid subscription.";
        controls.append(trialMessage);
      }
      const method = document.createElement("select");
      [["cash","Cash"],["mobile_money","Mobile money"],["bank_transfer","Bank transfer"],["other","Other"]].forEach(([v,l])=>{const o=document.createElement("option");o.value=v;o.textContent=l;method.append(o);});
      const reference = document.createElement("input"); reference.placeholder="Payment reference (optional)"; reference.maxLength=120;
      const approve = document.createElement("button"); approve.type="button"; approve.className="secondary"; approve.textContent="Approve router payment";
      const message = document.createElement("small"); message.className="muted";
      approve.addEventListener("click",async()=>{
        if(!window.confirm(`Confirm ${org?.name || "this business"} paid TSh 7,500 for this router for 1 month?`)) return;
        approve.disabled=true; message.textContent="Approving router subscription…";
        try {
          const result=await api("/api/platform/admin/approve-router",{method:"POST",body:JSON.stringify({
            device_id:router.id,payment_method:method.value,payment_reference:reference.value.trim()||null,months:1
          })});
          message.textContent="Approved until "+new Date(result.expires_at).toLocaleString();
          await loadPlatformRouters(); await loadPlatformHealth();
        } catch(error){message.textContent=error.message;approve.disabled=false;}
      });
      controls.append(period,method,reference,approve,message);
      if (trialMessage.textContent && !canGrantTrial && !orgTrialRouter && !paidActive) controls.append(trialMessage);
      card.append(info,controls); host.append(card);
    });
  } catch(error) { host.textContent=error.message; }
}

async function loadPackages(organizationId, role = "operator") {
  selectedOrganization = organizationId;
  const host = $("packages");
  host.textContent = "Loading packages…";
  const canManage = ["owner", "admin"].includes(role);
  try {
    const packages = await api(`/api/packages?organization_id=${encodeURIComponent(organizationId)}${canManage ? "&include_inactive=true" : ""}`);
    host.replaceChildren();

    if (canManage) {
      const settingsCard = document.createElement("section");
      settingsCard.className = "package-manager stack";
      const settingsHeading = document.createElement("div");
      settingsHeading.innerHTML = "<h3>Customer contact and payment details · Mawasiliano na malipo</h3><p class='muted small'>These details appear on your public Wi-Fi login page. Customers pay your business directly; confirm the payment before issuing their voucher.</p>";
      const settingsForm = document.createElement("form");
      settingsForm.className = "package-form";
      settingsForm.innerHTML = `
        <label>Business contact phone · Simu ya biashara<input name="business_phone" type="tel" minlength="7" maxlength="20" required placeholder="+255..."></label>
        <label>Mobile money payment number · Namba ya malipo<input name="payment_phone" type="tel" minlength="7" maxlength="20" required placeholder="+255..."></label>
        <label class="full-span">Payment instructions · Maelekezo ya malipo<textarea name="payment_instructions" maxlength="500" rows="2" placeholder="Example: Pay the exact package price to this number, then call us with the transaction reference."></textarea></label>
        <div class="package-form-actions"><button class="primary" type="submit">Save customer payment details</button><small data-feedback class="muted"></small></div>
      `;
      settingsHeading.append(settingsForm);
      settingsCard.append(settingsHeading);
      host.append(settingsCard);
      const settingsFeedback = settingsForm.querySelector("[data-feedback]");
      try {
        const rows = await api(`/api/business/settings?organization_id=${encodeURIComponent(organizationId)}`);
        const row = rows[0] || {};
        const org = Array.isArray(row.organization) ? row.organization[0] : row.organization;
        settingsForm.elements.business_phone.value = org?.contact_phone || "";
        settingsForm.elements.payment_phone.value = row.payment_phone || org?.contact_phone || "";
        settingsForm.elements.payment_instructions.value = row.payment_instructions || "";
      } catch (error) {
        settingsFeedback.textContent = "Could not load payment details: " + error.message;
      }
      settingsForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        const save = settingsForm.querySelector("button[type=submit]");
        save.disabled = true;
        settingsFeedback.textContent = "Saving…";
        try {
          await api("/api/business/settings", { method: "PATCH", body: JSON.stringify({
            organization_id: organizationId,
            business_phone: settingsForm.elements.business_phone.value.trim(),
            payment_phone: settingsForm.elements.payment_phone.value.trim(),
            payment_instructions: settingsForm.elements.payment_instructions.value.trim()
          }) });
          settingsFeedback.textContent = "Saved. Customers will see the updated numbers on your Wi-Fi portal.";
        } catch (error) {
          settingsFeedback.textContent = error.message;
        } finally { save.disabled = false; }
      });
    }

    if (canManage) {
      const requestsCard = document.createElement("section"); requestsCard.className = "package-manager stack";
      const requestsHeading = document.createElement("div");
      requestsHeading.innerHTML = "<h3>Customer voucher requests · Maombi ya vocha</h3><p class='muted small'>Thibitisha malipo kwanza. Toa vocha kwenye sehemu ya mauzo ya kifurushi hapa chini, kisha weka ombi kuwa limeshughulikiwa.</p>";
      const requestsRefresh = document.createElement("button"); requestsRefresh.type = "button"; requestsRefresh.className = "secondary"; requestsRefresh.textContent = "Refresh requests · Sasisha";
      const requestsList = document.createElement("div"); requestsList.className = "stack";
      const renderRequests = async () => {
        requestsRefresh.disabled = true; requestsList.textContent = "Loading requests…";
        try {
          const rows = await api("/api/voucher-requests?organization_id=" + encodeURIComponent(organizationId));
          requestsList.replaceChildren();
          if (!Array.isArray(rows) || !rows.length) { requestsList.textContent = "Hakuna maombi ya vocha kwa sasa."; return; }
          rows.forEach((request) => {
            const item = document.createElement("div"); item.className = "item";
            const info = document.createElement("div"), title = document.createElement("strong"), detail = document.createElement("small");
            title.textContent = request.phone + " · " + request.package_name;
            detail.textContent = "TSh " + Number(request.amount_tzs || 0).toLocaleString() + " · " + new Date(request.created_at).toLocaleString() + " · " + request.status;
            info.append(title, detail); item.append(info);
            if (request.status === "pending") {
              const actions = document.createElement("div"); actions.className = "package-actions";
              for (const [status,label] of [["approved","Mark handled · Nimempa vocha"],["rejected","Reject · Kataa"]]) {
                const action = document.createElement("button"); action.type = "button"; action.className = status === "approved" ? "primary" : "secondary"; action.textContent = label;
                action.addEventListener("click", async () => {
                  action.disabled = true;
                  try { await api("/api/voucher-requests", { method: "POST", body: JSON.stringify({ organization_id: organizationId, request_id: request.id, status }) }); await renderRequests(); }
                  catch (error) { detail.textContent = error.message; action.disabled = false; }
                });
                actions.append(action);
              }
              item.append(actions);
            }
            requestsList.append(item);
          });
        } catch (error) { requestsList.textContent = "Could not load requests: " + error.message; }
        finally { requestsRefresh.disabled = false; }
      };
      requestsRefresh.addEventListener("click", renderRequests);
      requestsHeading.append(requestsRefresh); requestsCard.append(requestsHeading, requestsList); host.append(requestsCard);
      void renderRequests();
    }

    if (canManage) {
      const manager = document.createElement("section");
      manager.className = "package-manager stack";
      const heading = document.createElement("div");
      heading.innerHTML = "<h3>Manage your Wi-Fi packages · Simamia vifurushi vyako</h3><p class='muted small'>Create packages for this business only. Other businesses cannot see or edit them.</p>";
      const form = document.createElement("form");
      form.className = "package-form";
      form.innerHTML = `
        <label>Package name · Jina<input name="name" required minlength="2" maxlength="100" placeholder="e.g. 2 Hours"></label>
        <label>Price (TZS) · Bei<input name="price_tzs" type="number" min="0" step="1" required></label>
        <label>Usage duration (hours) · Muda wa matumizi (saa)<input name="duration_hours" type="number" min="0.0003" step="0.01" required value="2"></label>
        <label>Validity (days, connected-time only) · Muda wa mwisho (siku)<input name="validity_days" type="number" min="0.0003" step="0.01" placeholder="e.g. 7"></label>
        <label>Data limit (GB, optional) · Kiasi cha data (GB)<input name="data_gb" type="number" min="0.000001" step="0.01" placeholder="Unlimited if blank"></label>
        <label>Download speed (Mbps, optional) · Kasi ya kupakua<input name="down_mbps" type="number" min="0.000001" step="0.1"></label>
        <label>Upload speed (Mbps, optional) · Kasi ya kupakia<input name="up_mbps" type="number" min="0.000001" step="0.1"></label>
        <label>Maximum devices · Idadi ya vifaa<input name="max_devices" type="number" min="1" max="50" step="1" value="1" required></label>
        <label>Time counting · Namna ya kuhesabu muda<select name="session_mode"><option value="connected_time">Connected time · Muda wa kuunganishwa</option><option value="wall_clock">Wall clock · Muda kuanzia activation</option></select></label>
        <label class="full-span">Description · Maelezo<textarea name="description" maxlength="500" rows="2" placeholder="Optional package details"></textarea></label>
        <div class="package-form-actions"><button class="primary" type="submit">Save package · Hifadhi kifurushi</button><button class="secondary" type="button" data-cancel hidden>Cancel edit · Ghairi</button><small class="muted" data-feedback></small></div>
      `;
      heading.append(form);
      manager.append(heading);
      host.append(manager);

      const feedback = form.querySelector("[data-feedback]");
      const cancel = form.querySelector("[data-cancel]");
      const updateValidityControl = () => {
        const wallClock = form.elements.session_mode.value === "wall_clock";
        form.elements.validity_days.disabled = wallClock;
        if (wallClock) form.elements.validity_days.value = "";
      };
      form.elements.session_mode.addEventListener("change", updateValidityControl);
      let editingId = null;
      const resetForm = () => {
        editingId = null;
        form.reset();
        form.elements.duration_hours.value = "2";
        form.elements.max_devices.value = "1";
        updateValidityControl();
        form.querySelector("button[type=submit]").textContent = "Save package · Hifadhi kifurushi";
        cancel.hidden = true;
        feedback.textContent = "";
      };
      cancel.addEventListener("click", resetForm);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const data = new FormData(form);
        const hours = Number(data.get("duration_hours"));
        const days = Number(data.get("validity_days"));
        const gb = Number(data.get("data_gb"));
        const down = Number(data.get("down_mbps"));
        const up = Number(data.get("up_mbps"));
        const payload = {
          organization_id: organizationId,
          name: String(data.get("name")).trim(),
          price_tzs: Number(data.get("price_tzs")),
          duration_seconds: Math.round(hours * 3600),
          validity_seconds: days > 0 ? Math.round(days * 86400) : null,
          data_limit_bytes: gb > 0 ? Math.round(gb * 1024 ** 3) : null,
          speed_down_kbps: down > 0 ? Math.round(down * 1000) : null,
          speed_up_kbps: up > 0 ? Math.round(up * 1000) : null,
          max_devices: Number(data.get("max_devices")),
          session_mode: data.get("session_mode"),
          description: String(data.get("description") || "").trim() || null
        };
        if (!Number.isFinite(hours) || hours <= 0 || !Number.isSafeInteger(payload.price_tzs) || payload.price_tzs < 0) {
          feedback.textContent = "Enter a valid price and duration.";
          return;
        }
        const save = form.querySelector("button[type=submit]");
        save.disabled = true;
        feedback.textContent = "Saving…";
        try {
          await api(editingId ? `/api/packages?id=${encodeURIComponent(editingId)}` : "/api/packages", {
            method: editingId ? "PATCH" : "POST",
            body: JSON.stringify(payload)
          });
          resetForm();
          feedback.textContent = "Package saved successfully.";
          await loadPackages(organizationId, role);
        } catch (error) {
          feedback.textContent = error.message;
        } finally { save.disabled = false; }
      });

      const listTitle = document.createElement("h3");
      listTitle.textContent = "Your packages · Vifurushi vyako";
      host.append(listTitle);
      packages.forEach((item) => {
        const card = document.createElement("div");
        card.className = "item";
        const info = document.createElement("div");
        const title = document.createElement("strong");
        title.textContent = item.name + (item.is_active ? " · Active" : " · Paused");
        const detail = document.createElement("small");
        detail.textContent = `TZS ${Number(item.price_tzs || 0).toLocaleString()} · ${(item.duration_seconds / 3600).toFixed(2)} hours${item.data_limit_bytes ? " · " + (item.data_limit_bytes / 1024 ** 3).toFixed(2) + " GB" : " · Unlimited data"}`;
        info.append(title, detail);
        const actions = document.createElement("div");
        actions.className = "package-actions";
        const edit = document.createElement("button");
        edit.type = "button"; edit.className = "secondary"; edit.textContent = "Edit · Hariri";
        edit.addEventListener("click", () => {
          editingId = item.id;
          form.elements.name.value = item.name || "";
          form.elements.price_tzs.value = item.price_tzs ?? 0;
          form.elements.duration_hours.value = (item.duration_seconds / 3600).toString();
          form.elements.validity_days.value = item.validity_seconds ? (item.validity_seconds / 86400).toString() : "";
          form.elements.data_gb.value = item.data_limit_bytes ? (item.data_limit_bytes / 1024 ** 3).toString() : "";
          form.elements.down_mbps.value = item.speed_down_kbps ? (item.speed_down_kbps / 1000).toString() : "";
          form.elements.up_mbps.value = item.speed_up_kbps ? (item.speed_up_kbps / 1000).toString() : "";
          form.elements.max_devices.value = item.max_devices || 1;
          form.elements.session_mode.value = item.session_mode || "connected_time";
          updateValidityControl();
          form.elements.description.value = item.description || "";
          form.querySelector("button[type=submit]").textContent = "Update package · Sasisha kifurushi";
          cancel.hidden = false;
          form.scrollIntoView({ behavior: "smooth", block: "center" });
        });
        const toggle = document.createElement("button");
        toggle.type = "button"; toggle.className = "secondary";
        toggle.textContent = item.is_active ? "Pause · Sitisha" : "Activate · Washa";
        toggle.addEventListener("click", async () => {
          toggle.disabled = true;
          try {
            await api(`/api/packages?id=${encodeURIComponent(item.id)}`, { method: "PATCH", body: JSON.stringify({ organization_id: organizationId, is_active: !item.is_active }) });
            await loadPackages(organizationId, role);
          } catch (error) { window.alert(error.message); toggle.disabled = false; }
        });
        const remove = document.createElement("button");
        remove.type = "button"; remove.className = "secondary"; remove.textContent = "Delete · Futa";
        remove.addEventListener("click", async () => {
          if (!window.confirm("Delete this package only if it has never been used. Historical vouchers and sales are protected. Otherwise pause it instead.")) return;
          remove.disabled = true;
          try {
            await api(`/api/packages?id=${encodeURIComponent(item.id)}`, { method: "DELETE", body: JSON.stringify({ organization_id: organizationId }) });
            await loadPackages(organizationId, role);
          } catch (error) { window.alert("Could not delete this package. It may have voucher or sales history. Pause it instead. " + error.message); remove.disabled = false; }
        });
        actions.append(edit, toggle, remove);
        card.append(info, actions);
        if (item.is_active) appendVoucherIssueControls(card, item, organizationId);
        host.append(card);
      });
      if (!packages.length) {
        const empty = document.createElement("p");
        empty.className = "muted";
        empty.textContent = "No packages yet. Create your first package above.";
        host.append(empty);
      }
      return;
    }

    if (!packages.length) {
      host.textContent = "No active packages are available, or your account has no permission to view them.";
      return;
    }
    packages.forEach((item) => {
      const card = document.createElement("div");
      card.className = "item";
      const info = document.createElement("div");
      const title = document.createElement("strong");
      title.textContent = item.name;
      const detail = document.createElement("small");
      detail.textContent = `TZS ${Number(item.price_tzs || 0).toLocaleString()} · ${(item.duration_seconds / 3600).toFixed(1)} hours`;
      info.append(title, detail);
      card.append(info);
      host.append(card);
    });
  } catch (error) {
    host.textContent = error.message;
  }
}

async function appendVoucherIssueControls(card, item, organizationId) {
  const voucherPanel = document.createElement("div");
  voucherPanel.className = "stack voucher-issue";
  const routerSelect = document.createElement("select");
  routerSelect.setAttribute("aria-label", "Select the paid router for this voucher");
  const routerPrompt = document.createElement("option"); routerPrompt.value = ""; routerPrompt.textContent = "Loading paid routers…"; routerSelect.append(routerPrompt);
  const phone = document.createElement("input");
  phone.type = "tel"; phone.placeholder = "Customer phone (optional)";
  const amount = document.createElement("input");
  amount.type = "number"; amount.min = "1"; amount.step = "1"; amount.value = String(Number(item.price_tzs || 0));
  amount.setAttribute("aria-label", "Amount received in TZS");
  const method = document.createElement("select");
  [["cash","Cash"],["mobile_money","Mobile money"],["bank_transfer","Bank transfer"],["other","Other"]].forEach(([value,label]) => {
    const option = document.createElement("option"); option.value = value; option.textContent = label; method.append(option);
  });
  const reference = document.createElement("input"); reference.maxLength = 120; reference.placeholder = "Payment reference (optional)";
  const issue = document.createElement("button"); issue.type = "button"; issue.className = "secondary"; issue.textContent = "Confirm payment and issue ONE voucher";
  const message = document.createElement("small"); message.className = "muted";
  const code = document.createElement("input"); code.readOnly = true; code.hidden = true; code.className = "voucher-code";
  const copy = document.createElement("button"); copy.type = "button"; copy.className = "secondary"; copy.textContent = "Copy voucher code"; copy.hidden = true;
  copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(code.value); message.textContent = "Voucher copied."; } catch { code.focus(); code.select(); message.textContent = "Select and copy the voucher manually."; } });
  issue.addEventListener("click", async () => {
    const paid = Number(amount.value);
    if (!Number.isSafeInteger(paid) || paid !== Number(item.price_tzs)) { message.textContent = "Enter the exact package price received."; return; }
    if (!routerSelect.value) { message.textContent = "Select a router with an active monthly subscription first."; return; }
    if (!window.confirm("Confirm full payment received? One voucher will be issued.")) return;
    issue.disabled = true; message.textContent = "Issuing voucher…";
    try {
      const result = await api("/api/vouchers/issue-paid", { method: "POST", body: JSON.stringify({ organization_id: organizationId, device_id: routerSelect.value, package_id: item.id, amount_paid: paid, payment_method: method.value, customer_phone: phone.value.trim() || null, payment_reference: reference.value.trim() || null }) });
      if (!result.code || !/^EW[A-F0-9]{24}$/.test(result.code)) throw new Error("No valid voucher code was returned. Contact support before retrying.");
      code.value = result.code; code.hidden = false; copy.hidden = false;
      message.textContent = "Payment recorded. Give this voucher to the customer.";
      phone.value = ""; reference.value = "";
    } catch (error) { message.textContent = error.message; }
    finally { issue.disabled = false; }
  });
  voucherPanel.append(routerSelect, phone, amount, method, reference, issue, message, code, copy);
  card.append(voucherPanel);
  issue.disabled = true;
  try {
    const routers = await api(`/api/routers?organization_id=${encodeURIComponent(organizationId)}`);
    routerSelect.replaceChildren();
    const available = routers.filter((router) => {
      const raw = router.router_subscriptions; const sub = Array.isArray(raw) ? raw[0] : raw;
      const paid = sub?.status === "active" && sub.expires_at && new Date(sub.expires_at) > new Date();
      const trial = sub?.status !== "active" && sub?.trial_expires_at && new Date(sub.trial_expires_at) > new Date();
      return Boolean(paid || trial);
    });
    if (!available.length) {
      const option = document.createElement("option"); option.value = ""; option.textContent = "No router with an active subscription or approved trial";
      routerSelect.append(option);
      message.textContent = "Voucher sales are locked until the Super Admin approves one 14-day router trial or the router's TSh 7,500 monthly payment.";
    } else {
      const prompt = document.createElement("option"); prompt.value = ""; prompt.textContent = "Choose router for this voucher"; routerSelect.append(prompt);
      available.forEach((router) => {
        const raw = router.site; const site = Array.isArray(raw) ? raw[0] : raw;
        const rawSub = router.router_subscriptions; const sub = Array.isArray(rawSub) ? rawSub[0] : rawSub;
        const trial = sub?.status !== "active" && sub?.trial_expires_at && new Date(sub.trial_expires_at) > new Date();
        const option = document.createElement("option"); option.value = router.id;
        option.textContent = `${router.name || "Router"} · ${site?.name || "Hotspot"}${trial ? " · 14-day trial" : ""}`; routerSelect.append(option);
      });
      issue.disabled = false;
      message.textContent = "Select the router this voucher belongs to. Trial access is limited to the one approved router for this business.";
    }
  } catch (error) {
    const option = document.createElement("option"); option.value = ""; option.textContent = "Could not load routers";
    routerSelect.replaceChildren(option); message.textContent = error.message;
  }
}

$("admin-open-business").addEventListener("click", () => {
  $("platform-admin").classList.add("hidden");
  $("business-onboarding").classList.add("hidden");
  $("dashboard").classList.remove("hidden");
  $("dashboard").scrollIntoView({ behavior: "smooth", block: "start" });
});

$("business-back-admin").addEventListener("click", async () => {
  $("dashboard").classList.add("hidden");
  $("platform-admin").classList.remove("hidden");
  $("platform-admin").scrollIntoView({ behavior: "smooth", block: "start" });
  await Promise.all([loadPlatformStats(), loadPlatformAccounts(), loadSupportInbox()]);
});

$("onboarding-back-admin").addEventListener("click", async () => {
  $("business-onboarding").classList.add("hidden");
  $("dashboard").classList.add("hidden");
  $("platform-admin").classList.remove("hidden");
  $("platform-admin").scrollIntoView({ behavior: "smooth", block: "start" });
  await Promise.all([loadPlatformStats(), loadPlatformHealth(), loadPlatformAccounts()]);
});

$("admin-register-business").addEventListener("click", () => {
  $("platform-admin").classList.add("hidden");
  $("dashboard").classList.add("hidden");
  $("business-onboarding").classList.remove("hidden");
  $("business-onboarding").scrollIntoView({ behavior: "smooth", block: "start" });
});

$("business-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("business-submit");
  button.disabled = true;
  $("business-message").textContent = "Registering your business, hotspot site and router record…";
  $("business-message").style.color = "#26734d";
  try {
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    values.country_code = values.country_code.trim().toUpperCase();
    values.currency_code = values.currency_code.trim().toUpperCase();
    const result = await api("/api/register-business", {
      method: "POST",
      body: JSON.stringify(values)
    });
    setPlatformCallNotice($("business-message"), "Business registration is free and submitted. One router may receive a 14-day trial after Super Admin approval. Wait for approval before selling vouchers; additional routers cost TSh 7,500 per month.");
    $("business-message").style.color = "#26734d";
    $("business-form").reset();
    await loadWorkspace();
  } catch (error) {
    $("business-message").textContent = error.message;
    $("business-message").style.color = "#a33b32";
  } finally {
    button.disabled = false;
  }
});

$("login-tab").addEventListener("click", () => setMode("signin"));
$("signup-tab").addEventListener("click", () => setMode("signup"));
$("auth-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("submit-auth");
  button.disabled = true;
  showMessage(mode === "signin" ? "Signing in…" : "Creating account…", false);
  try {
    const endpoint = mode === "signin" ? "/api/auth/signin" : "/api/auth/signup";
    const result = await api(endpoint, {
      method: "POST",
      body: JSON.stringify(mode === "signin"
        ? { email: $("email").value.trim(), password: $("password").value }
        : {
            email: $("email").value.trim(),
            password: $("password").value,
            data: {
              full_name: $("signup-owner").value.trim(),
              business_name: $("signup-business").value.trim(),
              contact_phone: $("signup-phone").value.trim(),
              country_code: $("signup-country").value.trim().toUpperCase(),
              region: $("signup-region").value.trim(),
              district: $("signup-district").value.trim(),
              business_address: $("signup-address").value.trim()
            }
          })
    });
    if (!result.access_token) {
      setMode("signin");
      showMessage("Account created. If email confirmation is enabled, confirm your email, then sign in to complete business and router registration.", false);
      return;
    }
    if (mode === "signin" && (result.user?.email || "").toLowerCase() === PLATFORM_ADMIN_EMAIL) {
      const authHeaders = { authorization: `Bearer ${result.access_token}` };
      const factors = await api("/api/auth/mfa/factors", { headers: authHeaders });
      const totp = (Array.isArray(factors.totp) ? factors.totp : []).find((factor) => factor.status === "verified");
      if (!totp?.id) {
        throw new Error("Super Admin Authenticator is not enrolled or verified. Access is blocked; contact support to restore the factor safely.");
      }
      const challenge = await api(`/api/auth/mfa/factors/${encodeURIComponent(totp.id)}/challenge`, {
        method: "POST", headers: authHeaders, body: "{}"
      });
      if (!challenge?.id) throw new Error("Could not start Authenticator verification. Try again.");
      pendingMfa = { session: result, factorId: totp.id, challengeId: challenge.id };
      $("auth-form").classList.add("hidden");
      $("mfa-panel").classList.remove("hidden");
      $("mfa-code").value = "";
      $("mfa-code").focus();
      $("mfa-message").textContent = "Open your Authenticator app and enter the current six-digit code.";
      return;
    }
    saveSession(result);
    void reportEamActivity(mode === "signin" ? "login" : "register", result.access_token);
    if (mode === "signin") void reportEamActivity("register", result.access_token);
    await loadWorkspace();
  } catch (error) {
    showMessage(error.message);
  } finally {
    button.disabled = false;
  }
});


$("mfa-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("mfa-verify");
  if (!pendingMfa) { $("mfa-message").textContent = "Start sign-in again to request a fresh code."; return; }
  const code = $("mfa-code").value.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code)) { $("mfa-message").textContent = "Enter all six digits from your Authenticator."; return; }
  button.disabled = true;
  $("mfa-message").textContent = "Verifying Authenticator code…";
  try {
    const result = await api(`/api/auth/mfa/factors/${encodeURIComponent(pendingMfa.factorId)}/verify`, {
      method: "POST",
      headers: { authorization: `Bearer ${pendingMfa.session.access_token}` },
      body: JSON.stringify({ challenge_id: pendingMfa.challengeId, code })
    });
    if (!result.access_token || jwtAssuranceLevel(result.access_token) !== "aal2") {
      throw new Error("Authenticator verification did not produce a secure AAL2 session. Access remains blocked.");
    }
    pendingMfa = null;
    $("mfa-panel").classList.add("hidden");
    saveSession(result);
    void reportEamActivity("login", result.access_token);
    await loadWorkspace();
  } catch (error) {
    $("mfa-message").textContent = error.message;
    $("mfa-code").select();
  } finally { button.disabled = false; }
});
$("mfa-cancel").addEventListener("click", async () => {
  const token = pendingMfa?.session?.access_token;
  pendingMfa = null;
  $("mfa-panel").classList.add("hidden");
  $("auth-form").classList.remove("hidden");
  $("mfa-code").value = "";
  if (token) {
    try { await api("/api/auth/logout", { method: "POST", headers: { authorization: `Bearer ${token}` } }); } catch {}
  }
  showMessage("Sign-in cancelled. Your Super Admin dashboard remains locked.");
});

async function signOut() {
  if (routerPaymentRefreshTimer) { clearInterval(routerPaymentRefreshTimer); routerPaymentRefreshTimer = null; }
  if (adminPendingPollTimer) { clearInterval(adminPendingPollTimer); adminPendingPollTimer = null; }
  try {
    if (session?.access_token) await api("/api/auth/logout", { method: "POST" });
  } catch {
    // Always clear the browser session, even if the network is unavailable.
  }
  saveSession(null);
  $("chat-panel").classList.add("hidden");
  $("business-onboarding").classList.add("hidden");
  $("dashboard").classList.add("hidden");
  $("platform-admin").classList.add("hidden");
  $("security-gate")?.classList.add("hidden");
  $("mfa-panel")?.classList.add("hidden");
  $("auth-form")?.classList.remove("hidden");
  pendingMfa = null;
  $("auth-panel").classList.remove("hidden");
  $("password").value = "";
  showMessage("You have signed out.", false);
}
$("signout").addEventListener("click", signOut);
$("onboarding-signout").addEventListener("click", signOut);
$("platform-signout").addEventListener("click", signOut);

async function loadRouterCompatibilityNotice() {
  const notice = $("router-compatibility-status");
  const vendorSelect = document.querySelector('#business-onboarding select[name="router_vendor"]');
  const integrationSelect = document.querySelector('#business-onboarding select[name="integration_type"]');
  if (!notice || !vendorSelect) return;
  let profiles = [];
  let integrations = {};
  const staticOptions = {
    mikrotik: [
      { id: "mikrotik_hotspot", label: "MikroTik Hotspot · pilot", notes: "RouterOS 7 agent; physical hardware acceptance tests are still required." },
      { id: "routeros_api", label: "RouterOS API · not enabled", notes: "Direct API provisioning is not enabled." }
    ],
    other: [{ id: "manual", label: "Manual setup · no automatic voucher activation", notes: "Manual configuration only; no automated voucher activation." }]
  };
  const update = () => {
    const vendor = vendorSelect.value;
    const profile = profiles.find((item) => item.vendor === vendor);
    if (integrationSelect) {
      const configured = integrations[vendor]?.integrations || staticOptions[vendor] || staticOptions.other;
      const current = integrationSelect.value;
      integrationSelect.replaceChildren();
      configured.forEach((item) => {
        const option = document.createElement("option");
        option.value = item.id;
        option.textContent = item.label;
        integrationSelect.append(option);
      });
      const selected = configured.some((item) => item.id === current) ? current : configured[0].id;
      integrationSelect.value = selected;
      const selectedIntegration = configured.find((item) => item.id === selected);
      const details = selectedIntegration?.notes || "Exact device and firmware compatibility must be checked.";
      const statusLabel = profile?.status === "pilot" ? "PILOT" : profile?.status === "planned" ? "PLANNED — NOT PRODUCTION READY" : "ASSESSMENT REQUIRED";
      notice.textContent = statusLabel + ". " + (profile?.requirements || "Exact manufacturer, model and firmware details are required.") + " Setup path: " + details + " Automatic voucher activation remains disabled until the exact hardware passes testing.";
      return;
    }
    notice.textContent = "Select the exact model and firmware for compatibility assessment.";
  };
  vendorSelect.addEventListener("change", update);
  try {
    const result = await api("/api/router-adapters");
    profiles = Array.isArray(result.vendors) ? result.vendors : [];
    integrations = result.integrations || {};
  } catch {
    // Keep conservative local options if the catalogue cannot be reached.
  }
  update();
}
(async function init() {
  // Always start in a clean signed-out state. A platform-admin panel must
  // never remain visible from a previous page/session render.
  const guideCompleted = localStorage.getItem(GUIDE_KEY) === "yes";
  $("welcome-guide").classList.toggle("hidden", guideCompleted);
  $("open-help").classList.toggle("hidden", !guideCompleted);
  $("auth-panel").classList.toggle("hidden", !guideCompleted);
  $("business-onboarding").classList.add("hidden");
  $("dashboard").classList.add("hidden");
  $("platform-admin").classList.add("hidden");
  $("chat-panel").classList.add("hidden");
  $("auth-message").textContent = "";
  const savedSession = guideCompleted ? sessionStorage.getItem("eamwifi_session") : null;
  loadRouterCompatibilityNotice().catch(() => {});
  try {
    const health = await api("/api/health");
    $("connection").textContent = health.ok ? "Service online" : "Service unavailable";
  } catch {
    $("connection").textContent = "Service unavailable";
  }
  try {
    if (savedSession) {
      saveSession(JSON.parse(savedSession));
      await loadWorkspace();
    }
  } catch {
    saveSession(null);
    $("platform-admin").classList.add("hidden");
    $("dashboard").classList.add("hidden");
    $("business-onboarding").classList.add("hidden");
    $("auth-panel").classList.toggle("hidden", localStorage.getItem(GUIDE_KEY) !== "yes");
  }
})();
