(function () {
  const files = [];

  function publish() {
    let node = document.getElementById("je-hw-files");
    if (!node) {
      node = document.createElement("div");
      node.id = "je-hw-files";
      node.hidden = true;
      (document.documentElement || document.head).appendChild(node);
    }
    node.textContent = JSON.stringify(files);
    scheduleStamp();
  }

  let stampTimer = 0;
  function scheduleStamp() {
    if (stampTimer) return;
    stampTimer = setTimeout(() => {
      stampTimer = 0;
      stampCards();
    }, 50);
  }

  function cardText(card) {
    return String(card.innerText || "").replace(/\s+/g, " ").trim().toLowerCase();
  }

  function teacherAnchor(card) {
    return [...card.querySelectorAll(".load-file a")].find((node) => node.hasAttribute("download") && !node.getAttribute("href")) || null;
  }

  function stampCards() {
    const cards = [...document.querySelectorAll(".homework-item")];
    if (!cards.length || !files.length) return;
    const used = new Set();
    cards.forEach((card) => {
      const link = teacherAnchor(card);
      const name = link ? String(link.getAttribute("download") || link.download || "").trim().toLowerCase() : "";
      let row = null;
      if (name) {
        row = files.find((item) => item.filePath && String(item.filename || "").trim().toLowerCase() === name) || null;
      }
      if (!row) {
        const text = cardText(card);
        let best = null;
        let bestScore = 0;
        files.forEach((item, index) => {
          if (!item.filePath || used.has(index)) return;
          let score = 0;
          const filename = String(item.filename || "").trim().toLowerCase();
          const theme = String(item.theme || "").trim().toLowerCase();
          const comment = String(item.comment || "").trim().toLowerCase();
          if (filename && text.includes(filename)) score += 6;
          if (comment.length > 3 && text.includes(comment.slice(0, 60))) score += 5;
          if (theme.length > 2 && text.includes(theme)) score += 3;
          if (score > bestScore) {
            best = { item, index, score };
            bestScore = score;
          }
        });
        if (best && bestScore >= 3) {
          row = best.item;
          used.add(best.index);
        }
      }
      if (!row || !row.filePath) return;
      if (link) used.add(files.indexOf(row));
      card.setAttribute("data-je-file", row.filePath);
      if (row.filename) card.setAttribute("data-je-name", row.filename);
      if (row.theme) card.setAttribute("data-je-theme", row.theme);
      if (row.comment) card.setAttribute("data-je-comment", row.comment.slice(0, 500));
    });
    const fileCards = cards.filter((card) => teacherAnchor(card) && !card.getAttribute("data-je-file"));
    const rows = files.filter((item) => item.filePath);
    if (fileCards.length && fileCards.length === rows.length) {
      fileCards.forEach((card, index) => {
        const row = rows[index];
        card.setAttribute("data-je-file", row.filePath);
        if (row.filename) card.setAttribute("data-je-name", row.filename);
        if (row.theme) card.setAttribute("data-je-theme", row.theme);
        if (row.comment) card.setAttribute("data-je-comment", row.comment.slice(0, 500));
      });
    }
  }

  function storeRow(item) {
    if (!item || typeof item !== "object") return false;
    const filename = String(item.filename || item.file_name || item.fileName || "");
    const explicit = item.file_path || item.filePath || item.file_url || item.fileUrl || "";
    const filePath = String(explicit || "");
    if (!filename && !filePath) return false;
    const row = {
      id: item.id,
      filename: filename,
      filePath: filePath,
      comment: String(item.comment || ""),
      theme: String(item.theme || ""),
      nameSpec: String(item.name_spec || item.nameSpec || ""),
    };
    const same = files.findIndex((saved) => saved.id != null && row.id != null && saved.id === row.id);
    if (same >= 0) files[same] = row;
    else if (!files.some((saved) => saved.filename === row.filename && saved.filePath === row.filePath)) files.push(row);
    return true;
  }

  function harvest(data, depth) {
    if (!data || depth > 5) return false;
    let changed = false;
    if (Array.isArray(data)) {
      data.forEach((item) => {
        if (storeRow(item)) changed = true;
        else if (harvest(item, depth + 1)) changed = true;
      });
      return changed;
    }
    if (typeof data === "object") {
      Object.keys(data).forEach((key) => {
        if (harvest(data[key], depth + 1)) changed = true;
      });
    }
    return changed;
  }

  let listUrl = "";
  let listHeaders = null;

  function absUrl(url) {
    try {
      return new URL(String(url || ""), location.href).href;
    } catch (e) {
      return String(url || "");
    }
  }

  function safeHeaders(headers) {
    const out = { accept: "application/json" };
    if (!headers) return out;
    Object.keys(headers).forEach((name) => {
      if (/^(authorization|accept|accept-language|x-)/i.test(name)) out[name] = headers[name];
    });
    return out;
  }

  function remember(payload, force) {
    if (payload == null || payload === "") return;
    let data = payload;
    if (typeof payload === "string") {
      if (!force && payload.indexOf("file_path") === -1 && payload.indexOf("filePath") === -1 && payload.indexOf("filename") === -1) return;
      try {
        data = JSON.parse(payload);
      } catch (e) {
        return;
      }
    }
    if (harvest(data, 0)) publish();
  }

  function refetchList() {
    const url = listUrl || "https://msapi.top-academy.ru/api/v2/homework/operations/list";
    fetch(url, { credentials: "include", headers: safeHeaders(listHeaders) })
      .then((res) => (res.ok ? res.text() : ""))
      .then((text) => remember(text, true))
      .catch(() => {});
  }

  document.addEventListener("je-hw-reload", refetchList);

  function fileBytesToBase64(bytes) {
    const parts = [];
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
    }
    return btoa(parts.join(""));
  }

  function pullFile(url) {
    return fetch(url, { credentials: "include", cache: "no-store", redirect: "follow" }).then(async (res) => {
      if (!res.ok) throw new Error("Не удалось скачать файл (" + res.status + ")");
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (!bytes.byteLength) throw new Error("Не удалось скачать файл");
      if (bytes.byteLength > 6 * 1024 * 1024) throw new Error("Файл задания слишком большой");
      const head = new TextDecoder().decode(bytes.subarray(0, 120)).trim().toLowerCase();
      if (head.startsWith("<!doctype") || head.startsWith("<html") || head.startsWith("<head") || head.startsWith("<body")) {
        throw new Error("Сайт файлов отдал страницу вместо документа");
      }
      return fileBytesToBase64(bytes);
    });
  }

  document.addEventListener("je-hw-fetch", () => {
    const node = document.getElementById("je-hw-req");
    const url = node && node.getAttribute("data-url");
    if (!node || !url) return;
    pullFile(url)
      .then((base64) => {
        node.textContent = base64;
        node.setAttribute("data-state", "ok");
        node.removeAttribute("data-error");
      })
      .catch((err) => {
        node.textContent = "";
        node.setAttribute("data-state", "err");
        node.setAttribute("data-error", String((err && err.message) || err || "network"));
      })
      .then(() => {
        document.dispatchEvent(new Event("je-hw-done"));
      });
  });

  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  const setHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__jeUrl = absUrl(url);
    if (this.__jeUrl.includes("/homework/operations/list")) listUrl = this.__jeUrl;
    return open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    this.__jeHeaders = this.__jeHeaders || {};
    this.__jeHeaders[name] = value;
    if (this.__jeUrl && this.__jeUrl.includes("/homework/operations/list")) listHeaders = this.__jeHeaders;
    return setHeader.apply(this, arguments);
  };
  function takeXhr(xhr) {
    try {
      if (xhr.responseType === "blob" && xhr.response && typeof xhr.response.text === "function") {
        xhr.response.text().then((text) => remember(text)).catch(() => {});
        return;
      }
      if (xhr.responseType === "arraybuffer" && xhr.response) {
        remember(new TextDecoder().decode(new Uint8Array(xhr.response)));
        return;
      }
      let payload = xhr.response;
      if (typeof payload !== "string") {
        try {
          payload = xhr.responseText;
        } catch (e) {}
      }
      remember(payload, String(xhr.__jeUrl || "").includes("/homework/operations/list"));
    } catch (e) {}
  }

  XMLHttpRequest.prototype.send = function () {
    this.addEventListener("load", function () {
      takeXhr(this);
    });
    this.addEventListener("loadend", function () {
      takeXhr(this);
    });
    return send.apply(this, arguments);
  };

  const parseJson = JSON.parse;
  JSON.parse = function (text) {
    const data = parseJson.apply(this, arguments);
    try {
      if (typeof text === "string" && (text.indexOf("file_path") !== -1 || text.indexOf("filePath") !== -1)) remember(data);
    } catch (e) {}
    return data;
  };

  if (typeof Response === "function" && Response.prototype.json) {
    const nativeJson = Response.prototype.json;
    Response.prototype.json = function () {
      return nativeJson.apply(this, arguments).then((data) => {
        try {
          remember(data);
        } catch (e) {}
        return data;
      });
    };
  }

  function scanStorage() {
    try {
      [localStorage, sessionStorage].forEach((store) => {
        for (let i = 0; i < store.length; i++) {
          const value = store.getItem(store.key(i));
          if (value && (value.indexOf("file_path") !== -1 || value.indexOf("filePath") !== -1)) remember(value);
        }
      });
    } catch (e) {}
  }

  function watchCards() {
    const root = document.documentElement;
    if (!root) return;
    scanStorage();
    scheduleStamp();
    new MutationObserver(() => scheduleStamp()).observe(root, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchCards, { once: true });
  else watchCards();

  if (typeof window.fetch === "function") {
    const nativeFetch = window.fetch;
    window.fetch = function (input, init) {
      return nativeFetch.apply(this, arguments).then((res) => {
        try {
          const url = typeof input === "string" ? input : input && input.url;
          const list = url && String(url).includes("/homework/operations/list");
          if (list) {
            listUrl = absUrl(url);
            if (init && init.headers) listHeaders = init.headers;
          }
          if (url && (list || String(url).includes("/homework/"))) {
            res.clone().text().then((text) => remember(text, Boolean(list))).catch(() => {});
          }
        } catch (e) {}
        return res;
      });
    };
  }

})();
