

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

messaging.on("open-options", () => {
  chrome.runtime.openOptionsPage();
  return { opened: true };
});

const AI_PROVIDERS = {
  openai: { url: "https://api.openai.com/v1/chat/completions", model: "gpt-4o-mini", kind: "openai" },
  deepseek: { url: "https://api.deepseek.com/v1/chat/completions", model: "deepseek-chat", kind: "openai" },
  anthropic: { url: "https://api.anthropic.com/v1/messages", model: "claude-sonnet-4-5", kind: "anthropic" },
  groq: { url: "https://api.groq.com/openai/v1/chat/completions", model: "llama-3.3-70b-versatile", kind: "openai" },
  gemini: { url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", model: "gemini-2.5-flash", kind: "openai" },
  openrouter: { url: "https://openrouter.ai/api/v1/chat/completions", model: "openai/gpt-4o-mini", kind: "openai" },
};

const AI_SYSTEM = [
  "Реши домашнее задание и напиши только готовый ответ, который студент сдаёт преподавателю.",
  "Сначала доведи решение до конца и проверь его. В текст попадет лишь итог, без черновика и без того, что пришло в голову первым.",
  "Один проверенный ответ, без вариантов, плана, рассуждений вслух и вступлений.",
  "Если это задача, приведи короткое решение и отдельной строкой итоговый ответ.",
  "Если это вопрос или текст, напиши законченный ответ, а не набросок.",
  "Пиши на языке задания, без обращений и без фраз вроде «как ИИ».",
  "Если в сообщении есть блок «Текст задания из файла», условие уже прочитано: реши его и не пиши, что файла или текста нет.",
  "Если условия не хватает, не выдумывай недостающие данные: реши то, что можно, и в конце одной строкой отметь, чего не хватает.",
].join(" ");

function aiEndpoint(settings) {
  const provider = settings.aiProvider || "openai";
  const model = String(settings.aiModel || "").trim();
  if (provider === "custom") {
    const raw = String(settings.aiBaseUrl || "").trim();
    let url;
    try {
      url = new URL(raw);
    } catch (e) {
      throw new Error("В настройках указан некорректный адрес API");
    }
    if (url.protocol !== "https:") throw new Error("Адрес API должен начинаться с https://");
    const api = settings.aiApi === "responses" || settings.aiApi === "chat" ? settings.aiApi : "auto";
    return {
      base: url,
      model,
      kind: "openai",
      attempts: api === "responses" ? ["responses"] : api === "chat" ? ["chat"] : ["chat", "responses"],
    };
  }
  const known = AI_PROVIDERS[provider] || AI_PROVIDERS.openai;
  return {
    url: known.url,
    model: model || known.model,
    kind: known.kind,
    attempts: [known.kind === "anthropic" ? "anthropic" : "chat"],
  };
}

function aiUrl(endpoint, attempt) {
  if (endpoint.url && attempt !== "responses") return endpoint.url;
  const url = new URL(endpoint.base || endpoint.url);
  let path = url.pathname.replace(/\/+$/, "");
  path = path.replace(/\/(chat\/completions|responses)$/i, "");
  url.pathname = path + (attempt === "responses" ? "/responses" : "/chat/completions");
  return url.toString();
}

function aiErrorText(data, status, key) {
  const err = data && data.error;
  let msg = "";
  if (err && typeof err === "object") msg = err.message || err.type || "";
  else if (err) msg = String(err);
  else if (data && data.message) msg = String(data.message);
  else if (data && data.raw) msg = String(data.raw);
  let text = msg.replace(/\s+/g, " ").trim();
  if (key && text) text = text.split(key).join("…");
  if (!text || text === "[object Object]") return "Сервис ответил ошибкой " + status;
  return text.slice(0, 280);
}

function chatDraftText(data) {
  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === "string" ? part : (part && (part.text || part.content)) || ""))
      .join("\n")
      .trim();
  }
  return "";
}

function responsesDraftText(data) {
  if (!data || typeof data !== "object") return "";
  if (typeof data.output_text === "string" && data.output_text.trim()) return data.output_text.trim();
  const parts = [];
  const output = Array.isArray(data.output) ? data.output : [];
  output.forEach((item) => {
    if (!item || item.type === "reasoning") return;
    if (Array.isArray(item.content)) {
      item.content.forEach((part) => {
        if (!part || part.type === "reasoning_text") return;
        if (typeof part === "string") parts.push(part);
        else if (part.text) parts.push(part.text);
      });
      return;
    }
    if (typeof item.content === "string") parts.push(item.content);
    else if (item.type === "output_text" && item.text) parts.push(item.text);
  });
  return parts.join("\n").trim();
}

function sseDraftText(raw) {
  let text = "";
  let completed = "";
  String(raw || "").split(/\n/).forEach((line) => {
    if (!line.startsWith("data:")) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    let json;
    try {
      json = JSON.parse(payload);
    } catch (e) {
      return;
    }
    if (json.type === "response.output_text.delta" && json.delta) text += json.delta;
    if (json.type === "response.completed" && json.response) completed = responsesDraftText(json.response);
    const delta = json.choices && json.choices[0] && json.choices[0].delta && json.choices[0].delta.content;
    if (typeof delta === "string") text += delta;
  });
  return (completed || text).trim();
}

function aiDraftText(data, attempt, raw) {
  if (attempt === "anthropic") {
    const blocks = (data && data.content) || [];
    return blocks
      .map((block) => (block && block.text) || "")
      .join("\n")
      .trim();
  }
  if (typeof raw === "string" && /^\s*data:/m.test(raw)) {
    const streamed = sseDraftText(raw);
    if (streamed) return streamed;
  }
  if (attempt === "responses") return responsesDraftText(data) || chatDraftText(data);
  return chatDraftText(data) || responsesDraftText(data);
}

function asksForResponses(message) {
  const text = String(message || "");
  return /responses/i.test(text) && /chat\/completions|停用|disabled|instead/i.test(text);
}

function assignmentPrompt(assignment) {
  return [
    "Условие домашнего задания ниже.",
    "Реши его до конца и проверь результат.",
    "В ответе только готовый текст для сдачи: решение и итоговый ответ.",
    "Не пиши ход мыслей, черновик, варианты и вступления.",
    "",
    assignment,
  ].join("\n");
}

function aiBody(attempt, model, assignment) {
  const prompt = assignmentPrompt(assignment);
  if (attempt === "anthropic") {
    return {
      model,
      max_tokens: 4096,
      system: AI_SYSTEM,
      messages: [{ role: "user", content: prompt }],
    };
  }
  if (attempt === "responses") {
    return {
      model,
      instructions: AI_SYSTEM,
      input: prompt,
      stream: false,
    };
  }
  return {
    model,
    temperature: 0.2,
    messages: [
      { role: "system", content: AI_SYSTEM },
      { role: "user", content: prompt },
    ],
    stream: false,
  };
}

async function postAi(url, headers, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90000);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const raw = await res.text();
    let data = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch (e) {
      data = { raw: raw.slice(0, 280) };
    }
    return { ok: res.ok, status: res.status, data, raw };
  } catch (e) {
    if (e && e.name === "AbortError") throw new Error("Сервис долго не отвечает");
    throw new Error("Не удалось связаться с сервисом. Проверь адрес, ключ и интернет.");
  } finally {
    clearTimeout(timer);
  }
}

async function requestDraft(settings, assignment) {
  const key = String(settings.aiKey || "").trim();
  if (!key) throw new Error("Вставь API-ключ в настройках расширения");
  const endpoint = aiEndpoint(settings);
  if (!endpoint.model) throw new Error("Укажи название модели в настройках");
  const headers = { "content-type": "application/json" };
  if (endpoint.kind === "anthropic") {
    headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
  } else {
    headers.authorization = "Bearer " + key;
  }
  let lastError = "Сервис вернул пустой ответ";
  for (let i = 0; i < endpoint.attempts.length; i++) {
    const attempt = endpoint.attempts[i];
    let body = aiBody(attempt, endpoint.model, assignment);
    let result = await postAi(aiUrl(endpoint, attempt), headers, body);
    let message = aiErrorText(result.data, result.status, key);
    if (!result.ok && body.temperature != null && /temperature/i.test(message)) {
      delete body.temperature;
      result = await postAi(aiUrl(endpoint, attempt), headers, body);
      message = aiErrorText(result.data, result.status, key);
    }
    const draft = result.ok ? aiDraftText(result.data, attempt, result.raw) : "";
    const next = endpoint.attempts[i + 1];
    const switchedOff = next === "responses" && asksForResponses(draft || message || result.raw);
    if (result.ok && draft && !switchedOff) return draft;
    lastError = !result.ok ? message : draft || "Сервис вернул пустой ответ";
    if (switchedOff) continue;
    throw new Error(lastError);
  }
  throw new Error(lastError);
}

const FILE_LIMIT = 6 * 1024 * 1024;

function bytesToBase64(bytes) {
  const parts = [];
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
  }
  return btoa(parts.join(""));
}

function assertFile(bytes) {
  if (!bytes || !bytes.byteLength) throw new Error("Не удалось скачать файл");
  if (bytes.byteLength > FILE_LIMIT) throw new Error("Файл задания слишком большой");
  const head = new TextDecoder().decode(bytes.subarray(0, 80)).trim().toLowerCase();
  if (head.startsWith("<!doctype") || head.startsWith("<html") || head.startsWith("<head")) {
    throw new Error("Сайт файлов отдал страницу вместо документа");
  }
  return bytes;
}

async function fetchGet(url, credentials) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { credentials, cache: "no-store", redirect: "follow", signal: ctrl.signal });
    if (!res.ok) throw new Error("Не удалось скачать файл (" + res.status + ")");
    return new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    if (e && e.name === "AbortError") throw new Error("Файл задания долго скачивается");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function ensureOffscreen() {
  if (!chrome.offscreen || !chrome.offscreen.createDocument) return false;
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (existing.length) return true;
  }
  try {
    await chrome.offscreen.createDocument({
      url: "offscreen/file.html",
      reasons: ["BLOBS"],
      justification: "Скачивание файла домашнего задания",
    });
    return true;
  } catch (e) {
    return /single offscreen/i.test(String((e && e.message) || e));
  }
}

async function offscreenGet(url, withCredentials) {
  const ready = await ensureOffscreen();
  if (!ready) throw new Error("network");
  const response = await chrome.runtime.sendMessage({
    type: "offscreen:file",
    url,
    credentials: withCredentials,
  });
  if (!response || !response.ok) throw new Error((response && response.error) || "network");
  return response.base64;
}

function pageFetchFile(fileUrl) {
  function toBase64(bytes) {
    const parts = [];
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
    }
    return btoa(parts.join(""));
  }
  function once() {
    return fetch(fileUrl, { credentials: "include", cache: "no-store", redirect: "follow" }).then(async (res) => {
      if (!res.ok) throw new Error("Не удалось скачать файл (" + res.status + ")");
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (!bytes.byteLength) throw new Error("Не удалось скачать файл");
      if (bytes.byteLength > 6 * 1024 * 1024) throw new Error("Файл задания слишком большой");
      const head = new TextDecoder().decode(bytes.subarray(0, 120)).trim().toLowerCase();
      if (head.startsWith("<!doctype") || head.startsWith("<html") || head.startsWith("<head") || head.startsWith("<body")) {
        throw new Error("Сайт файлов отдал страницу вместо документа");
      }
      return toBase64(bytes);
    });
  }
  return once()
    .catch((err) => {
      const message = String((err && err.message) || err || "");
      if (message.startsWith("Файл задания слишком")) throw err;
      return new Promise((resolve) => setTimeout(resolve, 1200)).then(once);
    })
    .then((base64) => ({ ok: true, base64: base64 }))
    .catch((err) => ({ ok: false, error: String((err && err.message) || err || "network") }));
}

async function waitForOrigin(tabId, origin) {
  const started = Date.now();
  while (Date.now() - started < 15000) {
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch (e) {
      throw new Error("network");
    }
    const current = String(tab.url || tab.pendingUrl || "");
    if (tab.status === "complete" && current.startsWith(origin)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("network");
}

function watchFileRedirects(tabId, seen) {
  if (!chrome.webRequest || !chrome.webRequest.onHeadersReceived) return () => {};
  function onHeaders(details) {
    if (details.tabId !== tabId || details.statusCode < 300 || details.statusCode >= 400) return;
    const loc = (details.responseHeaders || []).find((header) => String(header.name || "").toLowerCase() === "location");
    if (!loc || !loc.value) return;
    try {
      seen.push(new URL(loc.value, details.url).href);
    } catch (e) {}
  }
  try {
    chrome.webRequest.onHeadersReceived.addListener(
      onHeaders,
      { urls: ["https://*.top-academy.ru/*"], types: ["xmlhttprequest"], tabId: tabId },
      ["responseHeaders"]
    );
  } catch (e) {
    return () => {};
  }
  return () => {
    try {
      chrome.webRequest.onHeadersReceived.removeListener(onHeaders);
    } catch (e) {}
  };
}

function hardFileError(message) {
  return (
    message.startsWith("Файл задания слишком") ||
    message.startsWith("Сайт файлов") ||
    message.startsWith("Не удалось скачать файл (")
  );
}

async function grabInTab(url) {
  const page = new URL(url);
  const tab = await chrome.tabs.create({ url: page.origin + "/", active: false });
  const seen = [];
  const stopWatch = watchFileRedirects(tab.id, seen);
  try {
    await waitForOrigin(tab.id, page.origin);
    seen.length = 0;
    let result = null;
    try {
      const injected = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        func: pageFetchFile,
        args: [url],
      });
      result = injected && injected[0] && injected[0].result;
    } catch (e) {
      result = { ok: false, error: String((e && e.message) || e || "network") };
    }
    if (result && result.ok && result.base64) return result.base64;
    const redirected = seen.length ? seen[seen.length - 1] : "";
    if (redirected && new URL(redirected).origin !== page.origin) {
      try {
        return await fetchGet(redirected, "omit").then(assertFile).then(bytesToBase64);
      } catch (e) {
        const message = String((e && e.message) || e || "");
        if (hardFileError(message)) throw new Error(message);
        return await fetchGet(redirected, "include").then(assertFile).then(bytesToBase64);
      }
    }
    const message = String((result && result.error) || "");
    if (hardFileError(message)) throw new Error(message);
    throw new Error("network");
  } finally {
    stopWatch();
    try {
      await chrome.tabs.remove(tab.id);
    } catch (e) {}
  }
}

async function loadFileBase64(url) {
  try {
    return await grabInTab(url);
  } catch (e) {
    const message = String((e && e.message) || e || "");
    if (hardFileError(message)) throw new Error(message);
  }
  const attempts = [
    () => fetchGet(url, "omit").then(assertFile).then(bytesToBase64),
    () => fetchGet(url, "include").then(assertFile).then(bytesToBase64),
    () => offscreenGet(url, true),
  ];
  let last = "";
  for (let i = 0; i < attempts.length; i++) {
    try {
      return await attempts[i]();
    } catch (e) {
      last = String((e && e.message) || e || "");
      if (last.startsWith("Файл задания слишком") || last.startsWith("Сайт файлов")) throw new Error(last);
    }
  }
  if (last.startsWith("Не удалось") || last.startsWith("Файл задания") || last.startsWith("Сайт файлов")) {
    throw new Error(last);
  }
  throw new Error("Не удалось скачать файл с " + new URL(url).hostname);
}

messaging.on("file:bytes", async (payload) => {
  let url;
  try {
    url = new URL(String((payload && payload.url) || ""));
  } catch (e) {
    throw new Error("Некорректная ссылка на файл задания");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Некорректная ссылка на файл задания");
  return { base64: await loadFileBase64(url.toString()) };
});

messaging.on("ai:draft", async (payload) => {
  const assignment = String((payload && payload.assignment) || "").trim();
  if (!assignment) throw new Error("Не вижу текст задания");
  if (assignment.length > 24000) throw new Error("Текст задания слишком длинный");
  const settings = await storage.getSettings();
  const draft = await requestDraft(settings, assignment);
  return { draft };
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
