const { storage } = self.JournalExt;
const $ = (id) => document.getElementById(id);

const EXTRA_NAV = [
  ["news-item", "Объявления"],
  ["rewards-item", "Награды"],
  ["feedback-item", "Отзывы о студенте"],
  ["portfolio-item", "Портфолио"],
  ["faq-item", "F.A.Q."],
  ["contacts-item", "Контакты"],
  ["signal-item", "Обращения"],
  ["complaints", "Жалобы"],
];

const MAX_BG_BYTES = 50 * 1024 * 1024;

const AI_DEFAULTS = {
  openai: "gpt-4o-mini",
  deepseek: "deepseek-chat",
  anthropic: "claude-sonnet-4-5",
  groq: "llama-3.3-70b-versatile",
  gemini: "gemini-2.5-flash",
  openrouter: "openai/gpt-4o-mini",
  custom: "",
};
const AI_KNOWN_MODELS = new Set(Object.values(AI_DEFAULTS).filter(Boolean));

function syncAiFields() {
  const providerEl = $("aiProvider");
  const model = $("aiModel");
  if (!providerEl || !model) return;
  const provider = providerEl.value || "openai";
  const custom = provider === "custom";
  const baseWrap = $("aiBaseWrap");
  const apiWrap = $("aiApiWrap");
  if (baseWrap) baseWrap.hidden = !custom;
  if (apiWrap) apiWrap.hidden = !custom;
  if (!model.value.trim() || AI_KNOWN_MODELS.has(model.value.trim())) {
    model.value = AI_DEFAULTS[provider] || "";
  }
}

async function ensureAiOrigin() {
  const providerEl = $("aiProvider");
  const keyEl = $("aiKey");
  if (!providerEl || !keyEl) return;
  const provider = providerEl.value || "openai";
  const key = keyEl.value.trim();
  if (!key || provider !== "custom") return;
  let url;
  try {
    url = new URL($("aiBaseUrl").value.trim());
  } catch (e) {
    throw new Error("Укажи адрес API, начиная с https://");
  }
  if (url.protocol !== "https:") throw new Error("Адрес API должен начинаться с https://");
  const ok = await chrome.permissions.request({ origins: [url.origin + "/*"] });
  if (!ok) throw new Error("Без разрешения браузер не пустит запрос к этому адресу");
}

let customBackground = "";
let pendingMedia;

function renderChecks(hidden) {
  const set = new Set(hidden || []);
  $("navChecks").innerHTML =
    '<div class="checks">' +
    EXTRA_NAV.map(
      ([id, label]) =>
        `<label class="check"><input type="checkbox" data-nav="${id}" ${
          set.has(id) ? "checked" : ""
        } /> ${label}</label>`
    ).join("") +
    "</div>";
}

function showPreview(url, kind) {
  const box = $("bgPreview");
  box.innerHTML = "";
  box.style.backgroundImage = "";
  if (!url) return;
  const video = kind === "video" || /^data:video\//i.test(url);
  if (video) {
    const el = document.createElement("video");
    el.src = url;
    el.muted = true;
    el.defaultMuted = true;
    el.loop = true;
    el.autoplay = true;
    el.playsInline = true;
    el.setAttribute("muted", "");
    el.setAttribute("playsinline", "");
    box.appendChild(el);
    el.play().catch(() => {});
    return;
  }
  box.style.backgroundImage = `url("${url.replace(/"/g, "")}")`;
}

function mediaKind(file) {
  const type = (file.type || "").toLowerCase();
  const name = (file.name || "").toLowerCase();
  if (type === "image/gif" || name.endsWith(".gif")) return "gif";
  if (type === "video/mp4" || name.endsWith(".mp4")) return "video";
  if (type.startsWith("image/")) return "image";
  return "";
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("read"));
    reader.readAsDataURL(file);
  });
}

function withMime(dataUrl, mime) {
  const mark = ";base64";
  const at = dataUrl.indexOf(mark);
  if (at === -1) return dataUrl;
  if (dataUrl.startsWith("data:" + mime)) return dataUrl;
  return "data:" + mime + dataUrl.slice(at);
}

function readImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const blobUrl = URL.createObjectURL(file);
    img.onload = () => {
      const sw = window.screen.width || 1280;
      const sh = window.screen.height || 800;
      const maxEdge = 1920;
      const fit = Math.min(1, maxEdge / Math.max(sw, sh));
      const tw = Math.max(1, Math.round(sw * fit));
      const th = Math.max(1, Math.round(sh * fit));
      const scaleX = tw / img.width;
      const scaleY = th / img.height;
      const canvas = document.createElement("canvas");
      canvas.width = tw;
      canvas.height = th;
      canvas.getContext("2d").drawImage(img, 0, 0, img.width * scaleX, img.height * scaleY);
      URL.revokeObjectURL(blobUrl);
      resolve(canvas.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => {
      URL.revokeObjectURL(blobUrl);
      reject(new Error("image"));
    };
    img.src = blobUrl;
  });
}

function pageTheme(value) {
  const theme = value === "dark" || value === "light" ? value : "auto";
  const dark = theme === "dark" || (theme === "auto" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
}

document.querySelectorAll('input[name="theme"]').forEach((input) => {
  input.addEventListener("change", () => pageTheme(input.value));
});

window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  const picked = document.querySelector('input[name="theme"]:checked');
  pageTheme(picked ? picked.value : "auto");
});

async function load() {
  const s = await storage.getSettings();
  $("enabled").checked = !!s.enabled;
  $("customLoginUI").checked = !!s.customLoginUI;
  $("journalTheme").checked = s.journalTheme !== false;
  const theme = s.theme === "dark" || s.theme === "light" ? s.theme : "auto";
  const themeInput = document.querySelector('input[name="theme"][value="' + theme + '"]');
  if (themeInput) themeInput.checked = true;
  pageTheme(theme);
  $("hideTopPanel").checked = !!s.hideTopPanel;
  $("hideAds").checked = !!s.hideAds;
  $("hideHomeworkHelp").checked = !!s.hideHomeworkHelp;
  $("autoRateLessons").checked = s.autoRateLessons !== false;
  customBackground = s.customBackground || "";
  pendingMedia = undefined;
  if (customBackground === "file") {
    const media = await storage.getBackground();
    showPreview((media && media.dataUrl) || "", (media && media.kind) || "");
  } else {
    showPreview(customBackground, /^data:video\//i.test(customBackground) ? "video" : "");
  }
  const blur = Number.isFinite(Number(s.blur)) ? Number(s.blur) : 14;
  $("blur").value = String(blur);
  $("blurValue").textContent = String(blur);
  renderChecks(s.hiddenNav);
  const aiProvider = $("aiProvider");
  if (aiProvider) {
    const providers = new Set(Object.keys(AI_DEFAULTS));
    aiProvider.value = providers.has(s.aiProvider) ? s.aiProvider : "openai";
    const aiModel = $("aiModel");
    const aiKey = $("aiKey");
    const aiBaseUrl = $("aiBaseUrl");
    const aiApi = $("aiApi");
    if (aiModel) aiModel.value = s.aiModel || AI_DEFAULTS[aiProvider.value] || "";
    if (aiKey) aiKey.value = s.aiKey || "";
    if (aiBaseUrl) aiBaseUrl.value = s.aiBaseUrl || "";
    if (aiApi) aiApi.value = s.aiApi === "responses" || s.aiApi === "chat" ? s.aiApi : "auto";
    syncAiFields();
  }
  $("version").textContent = "v" + chrome.runtime.getManifest().version;
}

function collect() {
  const hiddenNav = [...document.querySelectorAll("[data-nav]:checked")].map(
    (el) => el.dataset.nav
  );
  const data = {
    enabled: $("enabled").checked,
    autoHighlight: false,
    customLoginUI: $("customLoginUI").checked,
    journalTheme: $("journalTheme").checked,
    theme: (document.querySelector('input[name="theme"]:checked') || {}).value || "auto",
    hideTopPanel: $("hideTopPanel").checked,
    hideAds: $("hideAds").checked,
    hideHomeworkHelp: $("hideHomeworkHelp").checked,
    autoRateLessons: $("autoRateLessons").checked,
    customBackground: pendingMedia ? "file" : customBackground,
    blur: Number($("blur").value),
    hiddenNav,
  };
  const aiProvider = $("aiProvider");
  if (aiProvider) {
    const aiModel = $("aiModel");
    const aiKey = $("aiKey");
    const aiBaseUrl = $("aiBaseUrl");
    const aiApi = $("aiApi");
    data.aiProvider = aiProvider.value || "openai";
    data.aiModel = aiModel ? aiModel.value.trim() : "";
    data.aiKey = aiKey ? aiKey.value.trim() : "";
    data.aiBaseUrl = aiBaseUrl ? aiBaseUrl.value.trim() : "";
    data.aiApi = aiApi && (aiApi.value === "responses" || aiApi.value === "chat") ? aiApi.value : "auto";
  }
  return data;
}

function note(msg) {
  const el = $("status");
  el.textContent = msg;
  clearTimeout(note._t);
  note._t = setTimeout(() => {
    if (el.textContent === msg) el.textContent = "";
  }, 2000);
}

$("bgFile").addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const kind = mediaKind(file);
  if (!kind) {
    note("Нужна картинка, GIF или MP4");
    return;
  }
  if (file.size > MAX_BG_BYTES) {
    note("Файл больше 50 МБ. Выберите меньше.");
    return;
  }
  try {
    let dataUrl = kind === "image" ? await readImage(file) : await readAsDataUrl(file);
    if (kind === "gif") dataUrl = withMime(dataUrl, "image/gif");
    if (kind === "video") dataUrl = withMime(dataUrl, "video/mp4");
    pendingMedia = { kind, dataUrl };
    customBackground = "file";
    showPreview(dataUrl, kind);
    note("Файл выбран. Нажмите «Сохранить».");
  } catch (err) {
    note("Не удалось прочитать файл");
  }
});

$("blur").addEventListener("input", () => {
  $("blurValue").textContent = $("blur").value;
});

$("bgClear").addEventListener("click", () => {
  customBackground = "";
  pendingMedia = null;
  showPreview("");
  note("Фон будет убран после сохранения");
});

const aiProviderInput = $("aiProvider");
if (aiProviderInput) aiProviderInput.addEventListener("change", syncAiFields);

$("save").addEventListener("click", async () => {
  const next = collect();
  try {
    await ensureAiOrigin();
  } catch (err) {
    note(err.message || "Не удалось разрешить адрес API");
    return;
  }
  try {
    if (pendingMedia === null) {
      await storage.setSettings(next);
      await storage.setBackground(null);
    } else {
      if (pendingMedia) await storage.setBackground(pendingMedia);
      await storage.setSettings(next);
    }
    const saved = await storage.getSettings();
    if ((next.customBackground || "") !== (saved.customBackground || "")) {
      note("Фон не записался. Выберите файл меньше и сохраните снова.");
      return;
    }
    if (next.customBackground === "file") {
      const media = await storage.getBackground();
      if (!media || !media.dataUrl) {
        note("Фон не записался. Выберите файл меньше и сохраните снова.");
        return;
      }
    }
    pendingMedia = undefined;
    note(next.customBackground ? "Сохранено, фон записан" : "Сохранено");
  } catch (err) {
    note("Не удалось сохранить фон. Попробуйте файл меньше.");
  }
});

$("reset").addEventListener("click", async () => {
  if (!confirm("Сбросить настройки расширения?")) return;
  await storage.reset();
  await load();
  note("Сброшено");
});

load();
