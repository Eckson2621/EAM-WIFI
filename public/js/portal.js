const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const site = (params.get("site") || "").toLowerCase();
const mac = params.get("mac") || params.get("mac-address") || "";
let selectedPackage = null;

function showMessage(text, type="error") {
  $("message").textContent = text;
  $("message").className = type;
}
function money(value) {
  return "TSh " + Number(value || 0).toLocaleString("en-TZ");
}
function formatDuration(seconds) {
  const total = Math.max(0, Number(seconds || 0));
  const hours = Math.round(total / 3600);
  if (hours < 24) return hours + " " + (hours === 1 ? "saa" : "masaa");
  if (hours === 168) return "Wiki moja";
  if (hours === 504) return "Wiki tatu";
  if (hours === 720) return "Mwezi mmoja";
  if (hours % 24 === 0) return (hours / 24) + " siku";
  return hours + " masaa";
}
function formatValidity(seconds) {
  const days = Math.ceil(Math.max(0, Number(seconds || 0)) / 86400);
  if (!days) return "Hakuna muda wa mwisho uliowekwa";
  return "Mwisho ndani ya siku " + days + " tangu kuanza kutumia";
}
function safeRouterLoginUrl() {
  const raw = params.get("link-login-only") || "";
  try {
    const target = new URL(raw);
    const host = target.hostname;
    const octets = host.split(".").map(Number);
    const privateIPv4 = octets.length === 4 && octets.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)
      && (octets[0] === 10 || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) || (octets[0] === 192 && octets[1] === 168));
    return (target.protocol === "http:" || target.protocol === "https:") && privateIPv4 ? target.href : "";
  } catch { return ""; }
}
function renderPackages(packages) {
  const host = $("packages");
  host.replaceChildren();
  if (!packages?.length) {
    const empty = document.createElement("p");
    empty.className = "sub";
    empty.textContent = "Hakuna vifurushi vilivyowekwa kwa sasa. Wasiliana na msimamizi wa Wi-Fi.";
    host.append(empty);
    return;
  }
  packages.forEach((pkg) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "package";
    card.setAttribute("aria-pressed", "false");
    const price = document.createElement("span");
    price.className = "price";
    price.textContent = money(pkg.price_tzs);
    const duration = document.createElement("span");
    duration.className = "duration";
    duration.textContent = pkg.name || formatDuration(pkg.duration_seconds);
    const validity = document.createElement("span");
    validity.className = "validity";
    validity.textContent = formatValidity(pkg.validity_seconds);
    const selected = document.createElement("span");
    selected.className = "selected";
    selected.textContent = "UMECHAGUA / SELECTED";
    card.append(price, duration, validity, selected);
    card.addEventListener("click", () => {
      selectedPackage = pkg;
      host.querySelectorAll(".package").forEach((item) => item.setAttribute("aria-pressed", String(item === card)));
      $("selected-package-name").textContent = (pkg.name || formatDuration(pkg.duration_seconds)) + " · " + money(pkg.price_tzs);
      $("selected-package-detail").textContent = "Muda wa matumizi: " + formatDuration(pkg.duration_seconds) + ". " + formatValidity(pkg.validity_seconds) + ". Likifika mwisho, vocha itafungwa hata kama muda umebaki. Kifaa kimoja tu.";
      $("package-selection").classList.add("visible");
      $("request-card").hidden = false;
    });
    host.append(card);
  });
}
async function loadPortal() {
  if (!site) throw new Error("Taarifa za eneo la Wi-Fi hazipo. Unganisha tena kwenye mtandao.");
  const response = await fetch("/api/public/portal?site=" + encodeURIComponent(site), { cache: "no-store" });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Imeshindikana kufungua huduma ya Wi-Fi.");
  $("business-name").textContent = data.business_name || "Karibu EAM-WIFI";
  const dot = $("router-dot");
  $("router-status").textContent = data.router_ready ? "Router iko tayari kupokea vocha" : "Router bado haijaunganishwa";
  dot.classList.toggle("online", Boolean(data.router_ready));
  const contact = $("business-contact");
  contact.replaceChildren();
  const phone = String(data.contact_phone || "").trim();
  const payPhone = String(data.payment_phone || phone || "").trim();
  if (payPhone) {
    const p = document.createElement("p");
    p.textContent = "Lipa kwa namba ya biashara: " + payPhone;
    const link = document.createElement("a");
    link.className = "call";
    link.href = "tel:" + payPhone.replace(/[^+0-9]/g, "");
    link.textContent = "Piga namba ya malipo";
    contact.append(p, link);
  } else {
    const p = document.createElement("p");
    p.textContent = "Namba ya malipo haijawekwa. Wasiliana na msimamizi.";
    contact.append(p);
  }
  if (data.payment_instructions) {
    const instructions = document.createElement("p");
    instructions.textContent = "Maelekezo: " + data.payment_instructions;
    contact.append(instructions);
  }
  if (phone && phone !== payPhone) {
    const p = document.createElement("p");
    p.textContent = "Msaada: " + phone;
    contact.append(p);
  }
  if (!data.router_ready) {
    $("redeem-button").disabled = true;
    showMessage("Router ya MikroTik bado haijaunganishwa na EAM-WIFI. Vocha haziwezi kuwashwa kwa sasa.");
  } else if (!mac) {
    $("redeem-button").disabled = true;
    showMessage("Fungua ukurasa huu kupitia ukurasa wa kuingia wa Wi-Fi ili router itambue kifaa chako.");
  } else if (!safeRouterLoginUrl()) {
    $("redeem-button").disabled = true;
    showMessage("Kiungo cha kuingia cha router hakipo au si sahihi. Unganisha tena Wi-Fi na ufungue ukurasa wake wa kuingia.");
  }
  renderPackages(data.packages);
}
$("request-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("request-button"), phone = $("request-phone").value.trim(), message = $("request-message");
  if (!selectedPackage) { message.textContent = "Chagua kifurushi kwanza."; return; }
  if (!/^\+?[0-9 ()-]{9,24}$/.test(phone)) { message.textContent = "Weka namba sahihi ya simu."; return; }
  button.disabled = true; button.textContent = "INATUMA OMBI…"; message.textContent = "";
  try {
    const response = await fetch("/api/public/voucher-request", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ site, package_id: selectedPackage.id, phone }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "Ombi halijatumwa. Jaribu tena.");
    message.className = "success"; message.textContent = data.message || "Ombi limepokelewa. Subiri vocha kutoka kwa msimamizi.";
    $("request-phone").value = "";
  } catch (error) { message.className = "error"; message.textContent = error.message; }
  finally { button.disabled = false; button.textContent = "OMBA VOCHA"; }
});

$("redeem-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("redeem-button");
  const code = $("voucher").value.trim().toUpperCase();
  if (!mac) {
    showMessage("Router haikutuma utambulisho wa kifaa. Unganisha kupitia ukurasa wa Wi-Fi.");
    return;
  }
  if (selectedPackage && !code) {
    showMessage("Ingiza vocha uliyopewa baada ya kulipia kifurushi.");
    return;
  }
  button.disabled = true;
  button.textContent = "INATHIBITISHA…";
  showMessage("");
  $("access-state").classList.remove("visible");
  try {
    const response = await fetch("/api/public/redeem", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ site, code, mac_address: mac })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || "Vocha haijakubaliwa.");
    showMessage("Vocha imekubaliwa. Router inaandaa muunganisho wako.", "success");
    $("access-state").classList.add("visible");
    $("access-message").textContent = data.message || "Ombi lako limetumwa kwa router. Subiri muunganisho uthibitishwe.";
    $("voucher").value = "";
    const loginTarget = safeRouterLoginUrl();
    const originalTarget = params.get("link-orig") || "http://neverssl.com/";
    if (data.username && data.password && loginTarget) {
      const form = document.createElement("form");
      form.method = "post";
      form.action = loginTarget;
      for (const [name, value] of [["username", data.username], ["password", data.password], ["dst", originalTarget]]) {
        const field = document.createElement("input");
        field.type = "hidden"; field.name = name; field.value = value; form.append(field);
      }
      document.body.append(form);
      form.submit();
    }
  } catch (error) {
    showMessage(error.message);
  } finally {
    button.disabled = false;
    button.textContent = "UNGANISHA INTERNET";
  }
});
loadPortal().catch((error) => {
  $("business-name").textContent = "Wi-Fi haipatikani";
  $("packages").textContent = error.message;
  $("business-contact").textContent = "Tafadhali wasiliana na msimamizi wa Wi-Fi.";
  $("router-status").textContent = "Hali ya router haijulikani";
});
