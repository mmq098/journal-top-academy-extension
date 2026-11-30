

importScripts("lib/storage.js", "lib/messaging.js");

const { storage, messaging } = self.JournalExt;

chrome.runtime.onInstalled.addListener(async (details) => {
  await storage.applyDefaults();
  console.log("[JournalExt] installed:", details.reason);
});

chrome.runtime.onStartup.addListener(() => {
  console.log("[JournalExt] browser startup");
});

chrome.action.onClicked.addListener(() => {
  chrome.runtime.openOptionsPage();
});

messaging.on("ping", () => ({
  pong: Date.now(),
  version: chrome.runtime.getManifest().version,
}));

messaging.on("get-settings", () => storage.getSettings());

messaging.on("set-settings", (payload) => storage.setSettings(payload));

messaging.on("get-last-page", () => storage.get("lastPage"));

messaging.on("reset", () => storage.reset());

messaging.on("page-detected", async (payload) => {
  await storage.set("lastPage", { ...payload, ts: Date.now() });
  return { stored: true };
});

function isJournalUrl(url = "") {
  return /^https:\/\/([a-z0-9-]+\.)?top-academy\.ru\//i.test(url);
}

async function updateBadgeForTab(tab) {
  if (!tab || !tab.id) return;
  const onJournal = isJournalUrl(tab.url);
  if (onJournal) {
    chrome.action.setBadgeText({ text: "ON", tabId: tab.id });
    chrome.action.setBadgeBackgroundColor({ color: "#16a34a", tabId: tab.id });
  } else {
    chrome.action.setBadgeText({ text: "", tabId: tab.id });
  }
}

chrome.tabs.onActivated.addListener(async (info) => {
  try {
    const tab = await chrome.tabs.get(info.tabId);
    updateBadgeForTab(tab);
  } catch (e) {

  }
});

chrome.tabs.onUpdated.addListener((_tabId, change, tab) => {
  if (change.status === "complete") updateBadgeForTab(tab);
});

chrome.alarms?.create?.("journal-tick", { periodInMinutes: 30 });
chrome.alarms?.onAlarm?.addListener((alarm) => {
  if (alarm.name === "journal-tick") {

  }
});

console.log("[JournalExt] background ready, v" + chrome.runtime.getManifest().version);
