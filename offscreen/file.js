function bytesToBase64(bytes) {
  const parts = [];
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
  }
  return btoa(parts.join(""));
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== "offscreen:file" || !msg.url) return false;
  const credentials = msg.credentials ? "include" : "omit";
  fetch(msg.url, { credentials, cache: "no-store", redirect: "follow" })
    .then(async (res) => {
      if (!res.ok) throw new Error("Не удалось скачать файл (" + res.status + ")");
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.byteLength > 6 * 1024 * 1024) throw new Error("Файл задания слишком большой");
      const head = new TextDecoder().decode(bytes.subarray(0, 80)).trim().toLowerCase();
      if (head.startsWith("<!doctype") || head.startsWith("<html") || head.startsWith("<head")) {
        throw new Error("Сайт файлов отдал страницу вместо документа");
      }
      sendResponse({ ok: true, base64: bytesToBase64(bytes) });
    })
    .catch((err) => {
      sendResponse({ ok: false, error: String((err && err.message) || err || "network") });
    });
  return true;
});
