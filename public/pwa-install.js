(() => {
  const APP_NAME = "EAM-WIFI";
  const ACCENT = "#22d3ee";
  const BG = "#101b33";
  let deferredInstallPrompt = null;
  /* Capture this event immediately: Chrome may fire it before DOMContentLoaded. */
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredInstallPrompt = event;
  });
  window.addEventListener("appinstalled", () => { deferredInstallPrompt = null; });
  const isStandalone = () =>
    window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

  const boot = () => {
    let swRegistration = null;
    if ("serviceWorker" in navigator && location.protocol === "https:") {
      navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then(registration => {
        swRegistration = registration;
        const checkForUpdates = () => registration.update().catch(() => {});
        checkForUpdates();
        window.addEventListener("online", checkForUpdates);
        document.addEventListener("visibilitychange", () => {
          if (!document.hidden) checkForUpdates();
        });
      }).catch(error => console.warn(APP_NAME + " service worker:", error));
    }

    const workspaceStyle = document.createElement("style");
    workspaceStyle.textContent = ".eam-wifi-workspace-active .topbar > .brand{display:none!important}";
    document.head.appendChild(workspaceStyle);
    const syncWorkspaceBrand = () => {
      const dashboard = document.getElementById("dashboard");
      const admin = document.getElementById("platform-admin");
      const active = !!((dashboard && !dashboard.classList.contains("hidden")) || (admin && !admin.classList.contains("hidden")));
      document.body.classList.toggle("eam-wifi-workspace-active", active);
    };
    ["dashboard", "platform-admin"].forEach(id => {
      const node = document.getElementById(id);
      if (node) new MutationObserver(syncWorkspaceBrand).observe(node, { attributes: true, attributeFilter: ["class"] });
    });
    syncWorkspaceBrand();

    document.querySelectorAll(".brand, .admin-brand").forEach(node => {
      if (node.querySelector(".pwa-brand-icon")) return;
      const img = document.createElement("img");
      img.className = "pwa-brand-icon";
      img.src = "/icons/app-icon.png";
      img.alt = "";
      img.setAttribute("aria-hidden", "true");
      node.prepend(img);
    });

    if (document.getElementById("pwa-install-panel")) return;
    const style = document.createElement("style");
    style.textContent = `
      .pwa-brand-icon{width:30px;height:30px;object-fit:contain;vertical-align:middle;flex:0 0 auto;margin-right:8px}
      .pwa-install-panel{position:fixed;right:14px;bottom:14px;z-index:2147483001;width:min(310px,calc(100vw - 28px));padding:13px 14px;border:1px solid #dbe3ec;border-radius:16px;background:#fff;color:#172033;box-shadow:0 12px 40px #0002;font:14px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}
      .pwa-install-logo{display:block;width:100%;height:44px;object-fit:contain;object-position:left center;margin:0 0 8px}
      .pwa-install-head{display:flex;align-items:center;gap:10px;margin-bottom:9px}
      .pwa-install-head img{width:38px;height:38px;border-radius:10px;background:${BG};padding:3px}
      .pwa-install-title{font-weight:800;font-size:14px}
      .pwa-install-sub{font-size:12px;color:#64748b}
      .pwa-install-btn{width:100%;border:0;border-radius:10px;padding:11px 13px;background:${ACCENT};color:${BG};font:750 14px system-ui;cursor:pointer;min-height:44px}
      .pwa-install-help{display:none;margin:10px 2px 0;color:#475569;font-size:12px}
      .pwa-install-help.open{display:block}
      .pwa-install-close{position:absolute;right:9px;top:7px;border:0;background:transparent;color:#64748b;font-size:20px;cursor:pointer;padding:2px 6px}
      @media(max-width:480px){.pwa-install-panel{right:10px;bottom:10px}}
    `;
    document.head.appendChild(style);

    const installed = isStandalone();
    const panel = document.createElement("aside");
    panel.id = "pwa-install-panel";
    panel.className = "pwa-install-panel";
    panel.innerHTML = `
      <button type="button" class="pwa-install-close" aria-label="Close install panel">×</button>
      <img class="pwa-install-logo" src="/icons/app-icon.png" alt="App logo">
      <div class="pwa-install-head"><img src="/icons/app-icon.png" alt=""><div>
        <div class="pwa-install-title">${installed ? APP_NAME + " imesakinishwa" : "Install " + APP_NAME}</div>
        <div class="pwa-install-sub">${installed ? "App iko kwenye kifaa hiki. Unaweza kuangalia masasisho." : "Sakinisha kwenye simu au kompyuta"}</div>
      </div></div>
      <button type="button" class="pwa-install-btn" id="pwa-install-action">${installed ? "Angalia masasisho · Check updates" : "Install App · Sakinisha"}</button>
      <div class="pwa-install-help" id="pwa-install-help" aria-live="polite"></div>`;
    document.body.appendChild(panel);

    const action = panel.querySelector("#pwa-install-action");
    const help = panel.querySelector("#pwa-install-help");
    const showHelp = message => {
      help.textContent = message;
      help.classList.add("open");
    };

    if (deferredInstallPrompt && !isStandalone()) action.textContent = "Install App · Sakinisha";
    window.addEventListener("appinstalled", () => {
      action.textContent = "App imesakinishwa";
      action.disabled = true;
      showHelp("EAM-WIFI imeongezwa kwenye kifaa chako. Fungua app kupitia icon yake.");
    });

    action.addEventListener("click", async () => {
      if (isStandalone()) {
        action.disabled = true;
        action.textContent = "Inaangalia masasisho…";
        help.classList.remove("open");
        try {
          const registration = swRegistration || await navigator.serviceWorker.getRegistration("/");
          if (registration) await registration.update();
          window.dispatchEvent(new Event("online"));
          showHelp("Ukaguzi wa masasisho umeanzishwa. Ikiwa toleo jipya limetolewa, ujumbe wa Kubali na Update utaonekana.");
        } catch (_) {
          showHelp("Imeshindikana kuangalia sasa. Hakikisha intaneti ipo kisha jaribu tena.");
        } finally {
          action.disabled = false;
          action.textContent = "Angalia masasisho · Check updates";
        }
        return;
      }

      if (deferredInstallPrompt) {
        try {
          const promptEvent = deferredInstallPrompt;
          deferredInstallPrompt = null;
          await promptEvent.prompt();
          const result = await promptEvent.userChoice;
          if (result && result.outcome === "accepted") {
            action.textContent = "Inasakinishwa…";
            showHelp("Chrome imekubali usakinishaji. Subiri ikamilishe, kisha fungua EAM-WIFI kupitia icon mpya.");
          } else {
            showHelp("Chrome haikupokea ombi la usakinishaji. Fungua menyu ya Chrome (⋮) kisha chagua Install app au Add to Home screen.");
          }
        } catch (_) {
          showHelp("Chrome haikuanzisha dirisha la usakinishaji. Fungua menyu ya nukta tatu (⋮), chagua Install app au Add to Home screen, kisha thibitisha Install.");
        }
        return;
      }

      showHelp(/iPhone|iPad|iPod/i.test(navigator.userAgent)
        ? "iPhone/iPad: fungua Share, kisha chagua Add to Home Screen."
        : "Android: fungua ukurasa huu kwa Chrome, gusa menyu ya nukta tatu (⋮), kisha chagua Install app au Add to Home screen. Kama chaguo halionekani, hakikisha intaneti ipo na ukurasa umefunguka moja kwa moja kwenye Chrome.");
    });

    panel.querySelector(".pwa-install-close").addEventListener("click", () => panel.remove());
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
