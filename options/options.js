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
  ["vacancy-item", "Вакансии"],
  ["meal-item", "Питание"],
  ["food-pay-item", "Оплата питания"],
  ["manual-item", "Инструкция"],
];

let customBackground = "";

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

function showPreview(url) {
  const box = $("bgPreview");
  box.style.backgroundImage = url ? `url("${url.replace(/"/g, "")}")` : "";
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

async function load() {
  const s = await storage.getSettings();
  $("enabled").checked = !!s.enabled;
  $("customLoginUI").checked = !!s.customLoginUI;
  $("journalTheme").checked = s.journalTheme !== false;
  $("hideAds").checked = !!s.hideAds;
  $("hideHomeworkHelp").checked = !!s.hideHomeworkHelp;
  $("autoRateLessons").checked = s.autoRateLessons !== false;
  customBackground = s.customBackground || "";
  showPreview(customBackground);
  const blur = Number.isFinite(Number(s.blur)) ? Number(s.blur) : 14;
  $("blur").value = String(blur);
  $("blurValue").textContent = String(blur);
  renderChecks(s.hiddenNav);
  $("version").textContent = "v" + chrome.runtime.getManifest().version;
}

function collect() {
  const hiddenNav = [...document.querySelectorAll("[data-nav]:checked")].map(
    (el) => el.dataset.nav
  );
  return {
    enabled: $("enabled").checked,
    autoHighlight: false,
    customLoginUI: $("customLoginUI").checked,
    journalTheme: $("journalTheme").checked,
    hideAds: $("hideAds").checked,
    hideHomeworkHelp: $("hideHomeworkHelp").checked,
    autoRateLessons: $("autoRateLessons").checked,
    customBackground,
    blur: Number($("blur").value),
    hiddenNav,
  };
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
  try {
    customBackground = await readImage(file);
    showPreview(customBackground);
    note("Картинка выбрана. Нажмите «Сохранить».");
  } catch (err) {
    note("Не удалось прочитать файл");
  }
});

$("blur").addEventListener("input", () => {
  $("blurValue").textContent = $("blur").value;
});

$("bgClear").addEventListener("click", () => {
  customBackground = "";
  showPreview("");
  note("Фон будет убран после сохранения");
});

$("save").addEventListener("click", async () => {
  try {
    const next = collect();
    await storage.setSettings(next);
    const saved = await storage.getSettings();
    if ((next.customBackground || "") !== (saved.customBackground || "")) {
      note("Фон не записался. Выберите картинку меньше и сохраните снова.");
      return;
    }
    note(next.customBackground ? "Сохранено, фон записан" : "Сохранено");
  } catch (err) {
    note("Не удалось сохранить фон. Попробуйте картинку меньше.");
  }
});

$("reset").addEventListener("click", async () => {
  if (!confirm("Сбросить настройки расширения?")) return;
  await storage.reset();
  await load();
  note("Сброшено");
});

load();
