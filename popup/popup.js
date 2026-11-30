
const { storage, messaging } = self.JournalExt;
const $ = (id) => document.getElementById(id);

const JOURNAL_URL = "https://journal.top-academy.ru/";

function isJournalUrl(url = "") {
  return /^https:\/\/([a-z0-9-]+\.)?top-academy\.ru\//i.test(url);
}

async function getCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function refreshStatus() {
  const tab = await getCurrentTab();
  const onJournal = !!(tab && isJournalUrl(tab.url));
  const dot = $("statusDot");
  const title = $("statusTitle");
  const text = $("statusText");
  const pageInfo = $("pageInfo");

  if (onJournal) {
    dot.className = "dot on";
    title.textContent = "Журнал активен";
    text.textContent = tab.url;
    pageInfo.hidden = false;
    try {
      const res = await messaging.sendToTab(tab.id, "content:get-page");
      const info = res && res.ok ? res.data : null;
      if (info) {
        $("pageLabel").textContent = info.page?.label || "—";
        $("pageUrl").textContent = info.url || "";
      }
    } catch (e) {
      $("pageLabel").textContent = "Контент-скрипт недоступен";
      $("pageUrl").textContent = "";
    }
  } else {
    dot.className = "dot off";
    title.textContent = "Откройте журнал";
    text.textContent = "Перейдите на journal.top-academy.ru";
    pageInfo.hidden = true;
  }
}

async function bindSettings() {
  const s = await storage.getSettings();
  $("enabled").checked = !!s.enabled;
  $("version").textContent = "v" + chrome.runtime.getManifest().version;
  $("enabled").addEventListener("change", async (e) => {
    await storage.setSettings({ enabled: e.target.checked });
  });
}

async function bindActions() {
  $("openJournal").addEventListener("click", () =>
    chrome.tabs.create({ url: JOURNAL_URL })
  );
  $("openOptions").addEventListener("click", () =>
    chrome.runtime.openOptionsPage()
  );
  $("reloadContent").addEventListener("click", async () => {
    const tab = await getCurrentTab();
    if (tab) chrome.tabs.reload(tab.id);
  });
  $("resetData").addEventListener("click", async () => {
    if (!confirm("Сбросить все данные расширения?")) return;
    await messaging.send("reset");
    location.reload();
  });
}

async function showLastSeen() {
  try {
    const res = await messaging.send("get-last-page");
    const data = res && res.ok ? res.data : null;
    if (data && data.ts) {
      const d = new Date(data.ts).toLocaleString("ru-RU");
      $("lastSeen").textContent = "Последняя страница журнала: " + d;
    }
  } catch (e) {

  }
}

(async function init() {
  await Promise.all([bindSettings(), bindActions(), showLastSeen(), refreshStatus()]);
})();
