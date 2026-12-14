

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

  let cachedBg = null;
  let shownSource = "";
  let shownUrl = "";
  let blobJob = null;
  let blobJobSource = "";
  let paintGen = 0;

  function mediaKey(source) {
    if (!source) return "";
    let hash = 2166136261;
    const step = Math.max(1, Math.floor(source.length / 48));
    for (let i = 0; i < source.length; i += step) {
      hash ^= source.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return source.length + ":" + (hash >>> 0).toString(16);
  }

  function kindFromDataUrl(url) {
    if (!url) return "";
    if (/^data:video\//i.test(url)) return "video";
    if (/^data:image\/gif/i.test(url)) return "gif";
    return "image";
  }

  function revokeShown() {
    if (shownUrl.indexOf("blob:") === 0) URL.revokeObjectURL(shownUrl);
    shownUrl = "";
    shownSource = "";
  }

  async function blobUrlFor(dataUrl) {
    if (!dataUrl) {
      blobJob = null;
      blobJobSource = "";
      revokeShown();
      return "";
    }
    if (dataUrl === shownSource && shownUrl) return shownUrl;
    if (blobJob && blobJobSource === dataUrl) return blobJob;
    blobJobSource = dataUrl;
    const job = (async () => {
      let url = dataUrl;
      try {
        const blob = await (await fetch(dataUrl)).blob();
        url = URL.createObjectURL(blob);
      } catch (err) {}
      if (blobJobSource !== dataUrl) {
        if (url.indexOf("blob:") === 0) URL.revokeObjectURL(url);
        return shownUrl;
      }
      if (shownUrl.indexOf("blob:") === 0 && shownUrl !== url) URL.revokeObjectURL(shownUrl);
      shownSource = dataUrl;
      shownUrl = url;
      return url;
    })();
    blobJob = job;
    return job;
  }

  async function resolveBackground(settings) {
    const token = settings.enabled !== false && settings.customBackground ? settings.customBackground : "";
    if (!token) return { dataUrl: "", kind: "" };
    if (cachedBg && cachedBg.token === token) return cachedBg;
    if (token !== "file") {
      cachedBg = { token, dataUrl: token, kind: kindFromDataUrl(token) };
      return cachedBg;
    }
    try {
      const media = await storage.getBackground();
      cachedBg = {
        token,
        dataUrl: (media && media.dataUrl) || "",
        kind: (media && media.kind) || kindFromDataUrl(media && media.dataUrl),
      };
    } catch (err) {
      return { dataUrl: "", kind: "" };
    }
    return cachedBg;
  }

  function paintMedia(layer, shown, source, kind) {
    const key = mediaKey(source);
    if (layer.dataset.src === key) return;
    layer.dataset.src = key;
    const video = layer.querySelector("video");
    if (kind === "video") {
      layer.style.setProperty("background-image", "none", "important");
      let el = video;
      if (!el) {
        el = document.createElement("video");
        el.muted = true;
        el.defaultMuted = true;
        el.loop = true;
        el.autoplay = true;
        el.playsInline = true;
        el.setAttribute("muted", "");
        el.setAttribute("loop", "");
        el.setAttribute("autoplay", "");
        el.setAttribute("playsinline", "");
        layer.appendChild(el);
      }
      el.style.setProperty("position", "absolute", "important");
      el.style.setProperty("left", "0", "important");
      el.style.setProperty("top", "0", "important");
      el.style.setProperty("width", "100%", "important");
      el.style.setProperty("height", "100%", "important");
      el.style.setProperty("object-fit", "fill", "important");
      el.style.setProperty("pointer-events", "none", "important");
      if (el.getAttribute("src") !== shown) el.src = shown;
      const play = () => el.play().catch(() => {});
      if (el.readyState >= 2) play();
      else el.addEventListener("canplay", play, { once: true });
      return;
    }
    if (video) video.remove();
    layer.style.setProperty("background-image", 'url("' + shown + '")', "important");
    layer.style.setProperty("background-size", "100% 100%", "important");
    layer.style.setProperty("background-position", "0 0", "important");
    layer.style.setProperty("background-repeat", "no-repeat", "important");
  }

  let frostLoop = 0;

  function stopFrostLoop() {
    if (!frostLoop) return;
    cancelAnimationFrame(frostLoop);
    frostLoop = 0;
  }

  function readBlur() {
    const raw = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--je-blur"));
    return Number.isFinite(raw) ? Math.max(0, raw) : 14;
  }

  function paintFrostCanvas(canvas, source, sourceW, sourceH) {
    const blur = readBlur();
    const pad = Math.ceil(blur * 3);
    const viewW = window.innerWidth || 1;
    const viewH = window.innerHeight || 1;
    const sidebar = canvas.closest(".sidebar");
    const barW = sidebar ? sidebar.getBoundingClientRect().width : 60;
    const destW = Math.max(1, Math.round(barW + pad * 2));
    const destH = Math.max(1, Math.round(viewH + pad * 2));
    if (canvas.width !== destW || canvas.height !== destH) {
      canvas.width = destW;
      canvas.height = destH;
    }
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx || !sourceW || !sourceH) return;
    const span = Math.min(viewW, barW + pad);
    const srcW = Math.max(1, sourceW * (span / viewW));
    ctx.drawImage(source, 0, 0, srcW, sourceH, pad, pad, Math.max(1, span), viewH);
    if (pad < 1) return;
    const drawnRight = pad + span;
    const rest = destW - drawnRight;
    ctx.drawImage(source, 0, 0, 1, sourceH, 0, pad, pad, viewH);
    if (rest > 0) ctx.drawImage(source, sourceW - 1, 0, 1, sourceH, drawnRight, pad, rest, viewH);
    ctx.drawImage(source, 0, 0, srcW, 1, pad, 0, Math.max(1, span), pad);
    ctx.drawImage(source, 0, 0, 1, 1, 0, 0, pad, pad);
    if (rest > 0) ctx.drawImage(source, sourceW - 1, 0, 1, 1, drawnRight, 0, rest, pad);
    ctx.drawImage(source, 0, sourceH - 1, srcW, 1, pad, pad + viewH, Math.max(1, span), pad);
    ctx.drawImage(source, 0, sourceH - 1, 1, 1, 0, pad + viewH, pad, pad);
    if (rest > 0) ctx.drawImage(source, sourceW - 1, sourceH - 1, 1, 1, drawnRight, pad + viewH, rest, pad);
  }

  function paintFullFrostCanvas(canvas, source, sourceW, sourceH) {
    const blur = readBlur();
    const pad = Math.ceil(blur * 3);
    const viewW = window.innerWidth || 1;
    const viewH = window.innerHeight || 1;
    const destW = Math.max(1, Math.round(viewW + pad * 2));
    const destH = Math.max(1, Math.round(viewH + pad * 2));
    if (canvas.width !== destW || canvas.height !== destH) {
      canvas.width = destW;
      canvas.height = destH;
    }
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx || !sourceW || !sourceH) return;
    ctx.drawImage(source, pad, pad, viewW, viewH);
    if (pad < 1) return;
    ctx.drawImage(source, 0, 0, 1, sourceH, 0, pad, pad, viewH);
    ctx.drawImage(source, sourceW - 1, 0, 1, sourceH, pad + viewW, pad, pad, viewH);
    ctx.drawImage(source, 0, 0, sourceW, 1, pad, 0, viewW, pad);
    ctx.drawImage(source, 0, sourceH - 1, sourceW, 1, pad, pad + viewH, viewW, pad);
    ctx.drawImage(source, 0, 0, 1, 1, 0, 0, pad, pad);
    ctx.drawImage(source, sourceW - 1, 0, 1, 1, pad + viewW, 0, pad, pad);
    ctx.drawImage(source, 0, sourceH - 1, 1, 1, 0, pad + viewH, pad, pad);
    ctx.drawImage(source, sourceW - 1, sourceH - 1, 1, 1, pad + viewW, pad + viewH, pad, pad);
  }

  function paintSidebarVideo() {
    const video = document.querySelector("#je-bg-layer video");
    if (!video || video.readyState < 2 || !video.videoWidth) return;
    document.querySelectorAll(".sidebar canvas.je-sidebar-frost-media").forEach((canvas) => {
      paintFrostCanvas(canvas, video, video.videoWidth, video.videoHeight);
    });
    document.querySelectorAll(".navbar.top-panel canvas.je-sidebar-frost-media").forEach((canvas) => {
      paintFullFrostCanvas(canvas, video, video.videoWidth, video.videoHeight);
    });
  }

  function ensureFrostLoop() {
    if (frostLoop) return;
    const step = () => {
      frostLoop = requestAnimationFrame(step);
      paintSidebarVideo();
    };
    frostLoop = requestAnimationFrame(step);
  }

  function frostImageValue(url) {
    return 'url("' + String(url).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '")';
  }

  function useVideoFrost(frost) {
    if (frost.querySelector("canvas.je-sidebar-frost-media")) return;
    frost.querySelectorAll(".je-sidebar-frost-media").forEach((node) => node.remove());
    const media = document.createElement("canvas");
    media.className = "je-sidebar-frost-media";
    frost.insertBefore(media, frost.firstChild);
  }

  function useStillFrost(frost, url) {
    let media = frost.querySelector("div.je-sidebar-frost-media");
    if (!media) {
      frost.querySelectorAll(".je-sidebar-frost-media").forEach((node) => node.remove());
      media = document.createElement("div");
      media.className = "je-sidebar-frost-media";
      const main = document.createElement("div");
      main.className = "je-frost-main";
      media.appendChild(main);
      ["left", "top", "bottom", "tl", "bl"].forEach((name) => {
        const edge = document.createElement("div");
        edge.className = "je-frost-" + name;
        edge.appendChild(document.createElement("span"));
        media.appendChild(edge);
      });
      frost.insertBefore(media, frost.firstChild);
    }
    if (media.dataset.src === url) return;
    media.dataset.src = url;
    const image = frostImageValue(url);
    media.querySelectorAll(".je-frost-main, .je-frost-left span, .je-frost-top span, .je-frost-bottom span, .je-frost-tl span, .je-frost-bl span").forEach((el) => {
      el.style.setProperty("background-image", image, "important");
    });
  }

  let frostAlignBound = false;

  function alignPanelFrost() {
    document.querySelectorAll(".navbar.top-panel").forEach((panel) => {
      if (!panel.querySelector(":scope > .je-sidebar-frost")) return;
      const rect = panel.getBoundingClientRect();
      panel.style.setProperty("--je-frost-x", rect.left + "px");
      panel.style.setProperty("--je-frost-y", rect.top + "px");
    });
  }

  function watchPanelFrost(panel) {
    if (panel.dataset.jeFrostWatch || typeof ResizeObserver === "undefined") return;
    panel.dataset.jeFrostWatch = "1";
    const observer = new ResizeObserver(() => alignPanelFrost());
    observer.observe(panel);
  }

  function syncSidebarFrost(shown, kind) {
    const wantVideo = kind === "video" && !!shown;
    document.querySelectorAll(".sidebar, .navbar.top-panel").forEach((host) => {
      let frost = host.querySelector(":scope > .je-sidebar-frost");
      if (!shown) {
        if (frost) frost.remove();
        host.style.removeProperty("--je-frost-x");
        host.style.removeProperty("--je-frost-y");
        return;
      }
      if (!frost) {
        frost = document.createElement("div");
        frost.className = "je-sidebar-frost";
        host.insertBefore(frost, host.firstChild);
      }
      if (wantVideo) useVideoFrost(frost);
      else useStillFrost(frost, shown);
      if (host.classList.contains("top-panel")) watchPanelFrost(host);
    });
    alignPanelFrost();
    if (!frostAlignBound) {
      frostAlignBound = true;
      window.addEventListener("scroll", alignPanelFrost, { passive: true, capture: true });
      window.addEventListener("resize", alignPanelFrost);
    }
    if (wantVideo) ensureFrostLoop();
    else stopFrostLoop();
  }

  function paintBackground(shown, source, kind) {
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
    if (!source) {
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
      syncSidebarFrost("", "");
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
    layer.style.setProperty("overflow", "hidden", "important");
    layer.style.setProperty("pointer-events", "none", "important");
    paintMedia(layer, shown, source, kind);
    syncSidebarFrost(shown, kind);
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

  function resolvedTheme(settings) {
    if (settings.theme === "dark" || settings.theme === "light") return settings.theme;
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  const toneCache = {};

  function toneBackground(mode) {
    if (toneCache[mode]) return toneCache[mode];
    const canvas = document.createElement("canvas");
    canvas.width = 1280;
    canvas.height = 720;
    const ctx = canvas.getContext("2d");
    const dark = mode === "dark";
    const base = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    if (dark) {
      base.addColorStop(0, "#1a2c34");
      base.addColorStop(0.5, "#243028");
      base.addColorStop(1, "#2c2433");
    } else {
      base.addColorStop(0, "#d7e6ea");
      base.addColorStop(0.48, "#e6ead8");
      base.addColorStop(1, "#e7dce8");
    }
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const blobs = dark
      ? [
          ["#1d5560", 0.7, 0.12, 0.2],
          ["#4a5530", 0.55, 0.82, 0.18],
          ["#4a3552", 0.5, 0.62, 0.84],
          ["#2a3f48", 0.45, 0.35, 0.55],
        ]
      : [
          ["#8fc4c0", 0.7, 0.14, 0.22],
          ["#d2c09a", 0.55, 0.84, 0.16],
          ["#c4b0d4", 0.5, 0.58, 0.82],
          ["#b7c9d4", 0.4, 0.4, 0.48],
        ];
    blobs.forEach((blob) => {
      const color = blob[0];
      const alpha = blob[1];
      const x = canvas.width * blob[2];
      const y = canvas.height * blob[3];
      const spot = ctx.createRadialGradient(x, y, 10, x, y, canvas.width * 0.42);
      spot.addColorStop(0, color);
      spot.addColorStop(1, "rgba(0,0,0,0)");
      ctx.globalAlpha = alpha;
      ctx.fillStyle = spot;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
    });
    toneCache[mode] = canvas.toDataURL("image/jpeg", 0.86);
    return toneCache[mode];
  }

  async function applyJournalSettings(settings) {
    const gen = ++paintGen;
    const html = document.documentElement;
    const on = settings.enabled !== false;
    html.classList.toggle("je-theme", on && settings.journalTheme !== false);
    html.classList.toggle("je-dark", on && settings.journalTheme !== false && resolvedTheme(settings) === "dark");
    html.classList.toggle("je-hide-ads", on && !!settings.hideAds);
    html.classList.toggle("je-hide-homework-help", on && !!settings.hideHomeworkHelp);
    html.classList.toggle("je-hide-top-panel", on && !!settings.hideTopPanel);
    html.classList.toggle("je-auto-rate", on && settings.autoRateLessons !== false);
    ensureAutoRate();
    const blur = Number(settings.blur);
    const px = Number.isFinite(blur) ? Math.min(40, Math.max(0, blur)) : 14;
    html.style.setProperty("--je-blur", px + "px");
    html.style.setProperty("--je-blur-pad", String(px * 3));
    html.style.removeProperty("--je-user-bg");
    keepOneCountTip();
    const hidden = new Set(on && Array.isArray(settings.hiddenNav) ? settings.hiddenNav : []);
    for (const cls of EXTRA_NAV) {
      html.classList.toggle("je-hide-" + cls, hidden.has(cls));
    }
    let bg = await resolveBackground(settings);
    if (!bg.dataUrl && on && settings.journalTheme !== false) {
      bg = { dataUrl: toneBackground(resolvedTheme(settings)), kind: "image" };
    }
    if (gen !== paintGen) return;
    const shown = await blobUrlFor(bg.dataUrl);
    if (gen !== paintGen) return;
    html.classList.toggle("je-custom-bg", !!bg.dataUrl);
    syncAwardsPage();
    paintBackground(shown, bg.dataUrl, bg.kind);
  }

  function syncAwardsPage() {
    const active = document.querySelector(
      ".sidebar .rewards-item.active, .sidebar .rewards-item a.active, .sidebar .rewards-item .active"
    );
    document.documentElement.classList.toggle("je-page-awards", !!active);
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
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
    applyFromStorage();
  });
  if (storage && storage.onChanged) {
    storage.onChanged((changes) => {
      if (changes.backgroundMedia) cachedBg = null;
      if (changes.settings) {
        const nv = changes.settings.newValue || {};
        const ov = changes.settings.oldValue || {};
        if ((nv.customBackground || "") !== (ov.customBackground || "")) cachedBg = null;
      }
      applyFromStorage();
    });
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const video = document.querySelector("#je-bg-layer video");
    if (video) video.play().catch(() => {});
  });

  function spaceMaterialsSubject() {
    document.querySelectorAll("p.title").forEach((title) => {
      const text = (title.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      if (text !== "учебные материалы") return;
      let node = title;
      for (let depth = 0; depth < 6 && node; depth += 1) {
        const next = node.nextElementSibling;
        const select = next && (next.matches("ng-select, .ng-select, select")
          ? next
          : next.querySelector("ng-select, .ng-select, select"));
        if (select && !next.querySelector(".libs-nav, table, .content-progress")) {
          (select.closest(".spec-select") || select).classList.add("je-materials-subject");
          return;
        }
        node = node.parentElement;
      }
    });
  }

  function hideSignalPlaceholder() {
    document.querySelectorAll(".signal-section select").forEach((select) => {
      const drop = [...select.options].filter((option) => {
        const label = (option.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
        return option.disabled || option.value === "" || label === "выберите тип сигнала";
      });
      if (!drop.length) return;
      const wasEmpty = select.value === "";
      drop.forEach((option) => option.remove());
      if (wasEmpty) select.selectedIndex = -1;
    });
  }

  let paintQueued = false;
  new MutationObserver(() => {
    if (paintQueued) return;
    paintQueued = true;
    setTimeout(() => {
      paintQueued = false;
      hideSignalPlaceholder();
      spaceMaterialsSubject();
      applyFromStorage();
    }, 80);
  }).observe(document.documentElement, { childList: true, subtree: true });

  hideSignalPlaceholder();
  spaceMaterialsSubject();

  if (messaging) {
    messaging.on("content:get-page", () => JournalExt.page);
    messaging.on("content:ping", () => ({ ok: true, ts: Date.now() }));
  }

  console.log("[JournalExt] content ready:", info.host, info.page.label);
})();
