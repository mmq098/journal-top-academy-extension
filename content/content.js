

(function () {
  const JournalExt = self.JournalExt || (self.JournalExt = {});
  const { storage, messaging } = JournalExt;

  const PAGE = {
    url: location.href,
    host: location.hostname,
    path: location.pathname,
    title: document.title,
    detectedAt: Date.now(),
  };

  function detectAuth() {
    const loginForm = document.querySelector(
      'form[action*="login" i], input[type="password"]'
    );
    const userMenu = document.querySelector(
      '[class*="user" i], [class*="profile" i], [class*="account" i]'
    );
    return {
      isLoggedIn: !loginForm && !!userMenu,
      hasLoginForm: !!loginForm,
    };
  }

  function describePage() {
    const p = PAGE.path;
    if (/\/login/i.test(p)) return { section: "login", label: "Вход" };
    if (/\/home|\/dashboard/i.test(p)) return { section: "dashboard", label: "Главная" };
    if (/\/schedule|\/timetable/i.test(p)) return { section: "schedule", label: "Расписание" };
    if (/\/grade|\/mark|\/progress/i.test(p)) return { section: "grades", label: "Успеваемость" };
    if (/\/attendance/i.test(p)) return { section: "attendance", label: "Посещаемость" };
    return { section: "other", label: "Страница журнала" };
  }

  const info = { ...PAGE, ...detectAuth(), page: describePage() };

  if (messaging) {
    messaging.send("page-detected", info).catch(() => {});
  }

  JournalExt.page = info;

  const EXTRA_NAV = [
    "news-item",
    "rewards-item",
    "feedback-item",
    "portfolio-item",
    "faq-item",
    "contacts-item",
    "signal-item",
    "complaints",
    "vacancy-item",
    "meal-item",
    "food-pay-item",
    "manual-item",
  ];

  function paintBackground(dataUrl) {
    const html = document.documentElement;
    const clearBg = (el) => {
      if (!el) return;
      el.style.removeProperty("background-image");
      el.style.removeProperty("background-size");
      el.style.removeProperty("background-position");
      el.style.removeProperty("background-repeat");
      el.style.removeProperty("background-attachment");
    };
    document.querySelectorAll(".wrap, .wrapper").forEach(clearBg);
    clearBg(html);
    clearBg(document.body);
    const veil = [html, document.body, ...document.querySelectorAll(".wrap, .wrapper")].filter(Boolean);
    let layer = document.getElementById("je-bg-layer");
    if (!dataUrl) {
      veil.forEach((el) => {
        el.style.removeProperty("background-color");
        el.style.removeProperty("background-image");
      });
      if (document.body) {
        [...document.body.children].forEach((el) => {
          if (!el.dataset.jeLift) return;
          el.style.removeProperty("position");
          el.style.removeProperty("z-index");
          delete el.dataset.jeLift;
        });
      }
      if (layer) layer.remove();
      return;
    }
    veil.forEach((el) => {
      el.style.setProperty("background-image", "none", "important");
      el.style.setProperty("background-color", "transparent", "important");
    });
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "je-bg-layer";
      (document.body || html).appendChild(layer);
    }

    layer.style.setProperty("position", "fixed", "important");
    layer.style.setProperty("left", "0", "important");
    layer.style.setProperty("top", "0", "important");
    layer.style.setProperty("width", "100vw", "important");
    layer.style.setProperty("height", "100vh", "important");
    layer.style.setProperty("z-index", "0", "important");
    layer.style.setProperty("pointer-events", "none", "important");
    layer.style.setProperty("background-image", 'url("' + dataUrl + '")', "important");
    layer.style.setProperty("background-size", "100% 100%", "important");
    layer.style.setProperty("background-position", "0 0", "important");
    layer.style.setProperty("background-repeat", "no-repeat", "important");
    if (document.body) {
      [...document.body.children].forEach((el) => {
        if (el.id === "je-bg-layer") return;

        if (isOverlay(el)) {
          if (el.dataset.jeLift) {
            el.style.removeProperty("position");
            el.style.removeProperty("z-index");
            delete el.dataset.jeLift;
          }
          return;
        }
        el.dataset.jeLift = "1";
        el.style.setProperty("position", "relative", "important");
        const isHeader = el.classList && (el.classList.contains("top-panel") || el.classList.contains("navbar"));
        el.style.setProperty("z-index", isHeader ? "40" : "1", "important");
      });
    }
  }

  function isOverlay(el) {
    const cls = typeof el.className === "string" ? el.className : "";
    return /tooltip|popover|bs-tooltip|modal|overlay/i.test(cls) || el.tagName === "BS-TOOLTIP-CONTAINER";
  }

  let tipHoldUntil = 0;
  let tipTimers = [];

  function isProfileTip(el) {
    if (!el) return false;
    const cls = typeof el.className === "string" ? el.className : "";
    if (cls.indexOf("counts-tooltip--width500") !== -1) return true;
    return !!(el.querySelector && el.querySelector(".panel-tooltip"));
  }

  function releaseTip(el) {
    ["display", "opacity", "visibility", "pointer-events", "z-index"].forEach((prop) => {
      el.style.removeProperty(prop);
    });
  }

  function countTipHosts() {
    const hosts = [];
    document.querySelectorAll(".counts-tooltip, bs-tooltip-container").forEach((el) => {
      if (el.id === "all-christal" || el.id === "all-coin") return;
      if (el.classList && (el.classList.contains("count-item") || el.classList.contains("top-panel__my-class"))) return;
      const host = (el.closest && (el.closest("bs-tooltip-container") || el.closest(".tooltip"))) || el;
      if (!host || host === document.body || host === document.documentElement) return;
      if (isProfileTip(host) || isProfileTip(el)) {
        releaseTip(host);
        return;
      }
      if (hosts.indexOf(host) === -1) hosts.push(host);
    });
    return hosts;
  }

  function hideCountTip(el) {
    el.style.setProperty("display", "none", "important");
    el.style.setProperty("opacity", "0", "important");
    el.style.setProperty("visibility", "hidden", "important");
    el.style.setProperty("pointer-events", "none", "important");
  }

  function showCountTip(el) {
    el.style.setProperty("display", "block", "important");
    el.style.setProperty("opacity", "1", "important");
    el.style.setProperty("visibility", "visible", "important");
    el.style.setProperty("pointer-events", "auto", "important");
    el.style.setProperty("z-index", "5000", "important");
  }

  function keepOneCountTip() {
    const hosts = countTipHosts();
    if (!hosts.length) return;
    const trigger = document.querySelector(
      "#all-christal:hover, #all-coin:hover, .count-item:hover, .top-panel__my-class:hover"
    );
    const overTip = document.querySelector(
      "bs-tooltip-container:hover, .tooltip.counts-tooltip:hover, .counts-tooltip:hover"
    );
    if (trigger || overTip) tipHoldUntil = Date.now() + 350;
    const holding = Date.now() < tipHoldUntil;

    let keep = null;
    if (overTip) keep = (overTip.closest && (overTip.closest("bs-tooltip-container") || overTip.closest(".tooltip"))) || overTip;
    if (!keep && trigger) {
      const owner = (trigger.closest && trigger.closest("[aria-describedby]")) || trigger;
      const linked = owner.getAttribute("aria-describedby") && document.getElementById(owner.getAttribute("aria-describedby"));
      if (linked) keep = (linked.closest && (linked.closest("bs-tooltip-container") || linked.closest(".tooltip"))) || linked;
    }
    if (!keep && holding) {
      const open = hosts.filter((el) => el.classList.contains("in") || el.classList.contains("show") || el.querySelector(".in, .show"));
      keep = open[open.length - 1] || hosts[hosts.length - 1];
    }

    hosts.forEach((el) => {
      const visible = keep && (el === keep || el.contains(keep) || keep.contains(el));
      if (visible) showCountTip(el);
      else hideCountTip(el);
    });
  }

  function scheduleCountTips() {
    tipTimers.forEach(clearTimeout);
    tipTimers = [0, 40, 120, 280].map((ms) => setTimeout(keepOneCountTip, ms));
  }

  function countTipEventTarget(e) {
    const node = e.target && e.target.closest
      ? e.target.closest("#all-christal, #all-coin, .count-item, .top-panel__my-class, .counts-tooltip, bs-tooltip-container")
      : null;
    if (!node || isProfileTip(node)) return null;
    return node;
  }

  document.addEventListener(
    "mouseover",
    (e) => {
      if (!countTipEventTarget(e)) return;
      scheduleCountTips();
    },
    true
  );
  document.addEventListener(
    "mouseout",
    (e) => {
      if (!countTipEventTarget(e)) return;
      scheduleCountTips();
    },
    true
  );

  let autoRateOn = false;
  let autoRateTimer = 0;
  let autoRateSent = "";

  function ensureAutoRate() {
    autoRateOn = document.documentElement.classList.contains("je-auto-rate");
    if (!autoRateOn) {
      clearTimeout(autoRateTimer);
      autoRateTimer = 0;
      autoRateSent = "";
      return;
    }
    if (!autoRateTimer) autoRateTimer = setTimeout(runAutoRate, 200);
  }

  function runAutoRate() {
    autoRateTimer = 0;
    if (!autoRateOn) return;
    const root = document.querySelector(".modal-content .eval-counter");
    const modal = root && root.closest(".modal-content");
    if (!modal) {
      autoRateSent = "";
      autoRateTimer = setTimeout(runAutoRate, 500);
      return;
    }
    const stars = modal.querySelectorAll("rating .bs-rating-star");
    const fifth = stars[4] || stars[stars.length - 1];
    if (fifth && !fifth.classList.contains("active")) {
      fifth.click();
      autoRateTimer = setTimeout(runAutoRate, 220);
      return;
    }
    const buttons = modal.querySelectorAll(".confirm-evaluation button");
    const go = buttons[buttons.length - 1];
    const counter = (root.textContent || "").replace(/\s+/g, " ").trim();
    const title = ((modal.querySelector(".rating-block h4") || {}).textContent || "").trim();
    const key = counter + "|" + title + "|" + buttons.length;
    if (go && autoRateSent !== key) {
      autoRateSent = key;
      go.click();
    }
    autoRateTimer = setTimeout(runAutoRate, 800);
  }

  function applyJournalSettings(settings) {
    const html = document.documentElement;
    const on = settings.enabled !== false;
    html.classList.toggle("je-theme", on && settings.journalTheme !== false);
    html.classList.toggle("je-hide-ads", on && !!settings.hideAds);
    html.classList.toggle("je-hide-homework-help", on && !!settings.hideHomeworkHelp);
    html.classList.toggle("je-auto-rate", on && settings.autoRateLessons !== false);
    ensureAutoRate();
    const bg = on && settings.customBackground ? settings.customBackground : "";
    html.classList.toggle("je-custom-bg", !!bg);
    const blur = Number(settings.blur);
    const px = Number.isFinite(blur) ? Math.min(40, Math.max(0, blur)) : 14;
    html.style.setProperty("--je-blur", px + "px");
    html.style.removeProperty("--je-user-bg");
    paintBackground(bg);
    keepOneCountTip();
    const hidden = new Set(on && Array.isArray(settings.hiddenNav) ? settings.hiddenNav : []);
    for (const cls of EXTRA_NAV) {
      html.classList.toggle("je-hide-" + cls, hidden.has(cls));
    }
  }

  function syncBadge() {
    const existing = document.getElementById("journalext-badge");
    if (existing) existing.remove();
  }

  async function applyFromStorage() {
    if (!storage) return;
    const settings = await storage.getSettings();
    applyJournalSettings(settings);
    syncBadge(settings);
  }

  applyFromStorage();
  JournalExt.applyAppearance = applyFromStorage;
  if (storage && storage.onChanged) {
    storage.onChanged(() => applyFromStorage());
  }

  let paintQueued = false;
  new MutationObserver(() => {
    if (paintQueued) return;
    paintQueued = true;
    setTimeout(() => {
      paintQueued = false;
      applyFromStorage();
    }, 80);
  }).observe(document.documentElement, { childList: true, subtree: true });

  if (messaging) {
    messaging.on("content:get-page", () => JournalExt.page);
    messaging.on("content:ping", () => ({ ok: true, ts: Date.now() }));
  }

  console.log("[JournalExt] content ready:", info.host, info.page.label);
})();
