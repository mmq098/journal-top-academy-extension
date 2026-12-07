"use strict";

const http = require("http");
const https = require("https");
const { URL } = require("url");
const {
  chatToResponses,
  responsesToChat,
  createStreamTranslator,
  assembleStream,
} = require("./translate");

const PORT = Number(process.env.PORT || 8787);
const UPSTREAM = process.env.UPSTREAM || "https://api.xingchiapi.com/v1/responses";
const PROFILE = (process.env.CLIENT || "codex").toLowerCase() === "cursor" ? "cursor" : "codex";
const CODEX_VERSION = process.env.CODEX_VERSION || "0.144.1";
const MAX_BODY = 2 * 1024 * 1024;

function clientHeaders(streaming) {
  const accept = streaming ? "text/event-stream" : "application/json";
  if (PROFILE === "cursor") {
    return {
      accept,
      "content-type": "application/json",
      "user-agent": "Cursor/2.4.0",
      origin: "https://cursor.com",
      referer: "https://cursor.com/",
    };
  }
  return {
    accept,
    "content-type": "application/json",
    "user-agent": "codex_cli_rs/" + CODEX_VERSION + " (Windows NT 10.0.19044; x86_64)",
    originator: "codex_cli_rs",
    version: CODEX_VERSION,
    "openai-beta": "responses=experimental",
  };
}

function sendJson(res, status, body) {
  const raw = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(raw),
    "access-control-allow-origin": "*",
  });
  res.end(raw);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: { message, type: "proxy_error" } });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("Слишком большой запрос"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function upstreamTransport(url) {
  if (url.protocol === "https:") return https;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (url.protocol === "http:" && (host === "127.0.0.1" || host === "localhost" || host === "::1")) return http;
  throw new Error("Адрес провайдера должен быть https://");
}

function postUpstream(body, headers, signal) {
  const url = new URL(UPSTREAM);
  const payload = Buffer.from(JSON.stringify(body));
  const options = {
    protocol: url.protocol,
    hostname: url.hostname,
    port: url.port || (url.protocol === "https:" ? 443 : 80),
    path: url.pathname + url.search,
    method: "POST",
    headers: Object.assign({}, headers, { "content-length": payload.length }),
    timeout: 120000,
  };
  const transport = upstreamTransport(url);
  return new Promise((resolve, reject) => {
    const req = transport.request(options, (res) => resolve(res));
    req.on("timeout", () => {
      req.destroy(new Error("Провайдер долго не отвечает"));
    });
    req.on("error", reject);
    if (signal) {
      const abort = () => req.destroy(new Error("Запрос отменён"));
      if (signal.aborted) abort();
      else signal.addEventListener("abort", abort, { once: true });
    }
    req.end(payload);
  });
}

function isChatPath(pathname) {
  return /\/chat\/completions\/?$/i.test(pathname);
}

function isResponsesPath(pathname) {
  return /\/responses\/?$/i.test(pathname);
}

async function handleChat(req, res) {
  let raw;
  try {
    raw = await readBody(req);
  } catch (e) {
    sendError(res, e.status || 400, e.message || "Не удалось прочитать запрос");
    return;
  }
  let chat;
  try {
    chat = raw ? JSON.parse(raw) : {};
  } catch (e) {
    sendError(res, 400, "Тело запроса не JSON");
    return;
  }
  if (!chat || typeof chat !== "object" || Array.isArray(chat)) {
    sendError(res, 400, "Ожидался объект Chat Completions");
    return;
  }

  const responsesBody = chatToResponses(chat);
  const streaming = Boolean(chat.stream);
  const headers = clientHeaders(streaming);
  if (req.headers.authorization) headers.authorization = req.headers.authorization;

  let upstream;
  try {
    upstream = await postUpstream(responsesBody, headers);
  } catch (e) {
    sendError(res, 502, "Прокладка не достучалась до провайдера. " + (e.message || ""));
    return;
  }

  const contentType = String(upstream.headers["content-type"] || "");

  if (streaming && contentType.includes("text/event-stream")) {
    res.writeHead(upstream.statusCode || 200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
      "access-control-allow-origin": "*",
    });
    const translator = createStreamTranslator(responsesBody.model);
    upstream.on("data", (chunk) => {
      const out = translator.push(chunk.toString("utf8"));
      if (out) res.write(out);
    });
    upstream.on("end", () => {
      const out = translator.end();
      if (out) res.write(out);
      res.end();
    });
    upstream.on("error", () => {
      if (!res.writableEnded) res.end();
    });
    return;
  }

  const chunks = [];
  for await (const chunk of upstream) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString("utf8");
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch (e) {
    if (contentType.includes("text/event-stream")) {
      sendJson(res, upstream.statusCode || 200, assembleStream(text, responsesBody.model));
      return;
    }
    sendError(res, upstream.statusCode || 502, text.slice(0, 280) || "Провайдер вернул не JSON");
    return;
  }

  if (contentType.includes("text/event-stream")) {
    sendJson(res, upstream.statusCode || 200, assembleStream(text, responsesBody.model));
    return;
  }
  if (upstream.statusCode >= 400 || (data && data.error)) {
    sendJson(res, upstream.statusCode || 502, data.error ? data : { error: { message: "Ошибка провайдера", type: "upstream_error" } });
    return;
  }
  sendJson(res, upstream.statusCode || 200, responsesToChat(data, responsesBody.model));
}

async function handleResponses(req, res) {
  let raw;
  try {
    raw = await readBody(req);
  } catch (e) {
    sendError(res, e.status || 400, e.message || "Не удалось прочитать запрос");
    return;
  }
  let body;
  try {
    body = raw ? JSON.parse(raw) : {};
  } catch (e) {
    sendError(res, 400, "Тело запроса не JSON");
    return;
  }
  const headers = clientHeaders(Boolean(body && body.stream));
  if (req.headers.authorization) headers.authorization = req.headers.authorization;
  let upstream;
  try {
    upstream = await postUpstream(body, headers);
  } catch (e) {
    sendError(res, 502, "Прокладка не достучалась до провайдера. " + (e.message || ""));
    return;
  }
  res.writeHead(upstream.statusCode || 502, {
    "content-type": upstream.headers["content-type"] || "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
  });
  upstream.pipe(res);
}

function onRequest(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-allow-methods": "POST, GET, OPTIONS",
    });
    res.end();
    return;
  }
  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
    sendJson(res, 200, {
      ok: true,
      chat: "http://127.0.0.1:" + PORT + "/v1/chat/completions",
      upstream: UPSTREAM,
      client: PROFILE,
    });
    return;
  }
  if (req.method !== "POST") {
    sendError(res, 405, "Нужен POST");
    return;
  }
  if (isChatPath(url.pathname)) {
    handleChat(req, res).catch((e) => {
      if (!res.headersSent) sendError(res, 500, e.message || "Сбой прокладки");
    });
    return;
  }
  if (isResponsesPath(url.pathname)) {
    handleResponses(req, res).catch((e) => {
      if (!res.headersSent) sendError(res, 500, e.message || "Сбой прокладки");
    });
    return;
  }
  sendError(res, 404, "Нет такого адреса. Журнал должен слать POST /v1/chat/completions");
}

function listen(host) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(onRequest);
    server.on("error", (err) => {
      if (host !== "127.0.0.1" && (err.code === "EAFNOSUPPORT" || err.code === "EADDRNOTAVAIL")) {
        resolve(null);
        return;
      }
      reject(err);
    });
    server.listen(PORT, host, () => resolve(server));
  });
}

async function main() {
  const v4 = await listen("127.0.0.1");
  const v6 = await listen("::1");
  if (!v4 && !v6) throw new Error("Не удалось занять порт " + PORT);
  console.log("[proxy] журнал → http://127.0.0.1:" + PORT + "/v1/chat/completions");
  console.log("[proxy] провайдер → " + UPSTREAM);
  console.log("[proxy] клиент → " + PROFILE);
}

if (require.main === module) {
  main().catch((err) => {
    console.error("[proxy]", err.message || err);
    process.exit(1);
  });
}

module.exports = { onRequest, clientHeaders, PORT };
