"use strict";

function textOf(content) {
  if (typeof content === "string") return content;
  if (content == null) return "";
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (!part) return "";
        return part.text || part.content || "";
      })
      .join("");
  }
  if (typeof content === "object") return content.text || content.content || "";
  return String(content);
}

function toResponsesContent(content, role) {
  const textType = role === "assistant" ? "output_text" : "input_text";
  if (typeof content === "string" || content == null || !Array.isArray(content)) {
    return [{ type: textType, text: textOf(content) }];
  }
  const parts = [];
  content.forEach((part) => {
    if (typeof part === "string") {
      parts.push({ type: textType, text: part });
      return;
    }
    if (!part || typeof part !== "object") return;
    if (part.type === "image_url" || part.type === "input_image") {
      const image = part.image_url || part.url;
      const url = typeof image === "string" ? image : image && image.url;
      if (url) parts.push({ type: "input_image", image_url: url });
      return;
    }
    parts.push({ type: textType, text: part.text || part.content || "" });
  });
  return parts.length ? parts : [{ type: textType, text: "" }];
}

function chatToResponses(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const instructions = [];
  const input = [];

  messages.forEach((msg) => {
    if (!msg || typeof msg !== "object") return;
    const role = msg.role || "user";
    if (role === "system" || role === "developer") {
      const text = textOf(msg.content).trim();
      if (text) instructions.push(text);
      return;
    }
    const responsesRole = role === "assistant" ? "assistant" : "user";
    input.push({
      role: responsesRole,
      content: toResponsesContent(msg.content, responsesRole),
    });
  });

  const out = {
    model: body.model,
    input,
    stream: Boolean(body.stream),
  };
  if (instructions.length) out.instructions = instructions.join("\n\n");
  if (body.temperature != null) out.temperature = body.temperature;
  if (body.top_p != null) out.top_p = body.top_p;
  const max = body.max_completion_tokens != null ? body.max_completion_tokens : body.max_tokens;
  if (max != null) out.max_output_tokens = max;
  if (body.user) out.user = body.user;
  return out;
}

function responsesText(data) {
  if (!data || typeof data !== "object") return "";
  if (typeof data.output_text === "string" && data.output_text.trim()) return data.output_text;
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
  return parts.join("\n");
}

function finishReason(data) {
  const reason = data && data.incomplete_details && data.incomplete_details.reason;
  if (reason === "max_output_tokens" || reason === "length") return "length";
  if (data && data.status === "incomplete") return "length";
  return "stop";
}

function chatUsage(data) {
  const usage = (data && data.usage) || {};
  const prompt = usage.input_tokens || usage.prompt_tokens || 0;
  const completion = usage.output_tokens || usage.completion_tokens || 0;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: usage.total_tokens || prompt + completion,
  };
}

function responsesToChat(data, fallbackModel) {
  const model = (data && data.model) || fallbackModel || "";
  const id = data && data.id ? "chatcmpl-" + String(data.id).replace(/^resp_/, "") : "chatcmpl-local";
  return {
    id,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: responsesText(data) },
        finish_reason: finishReason(data),
      },
    ],
    usage: chatUsage(data),
  };
}

function chatChunk(id, model, created, delta, finish) {
  return {
    id,
    object: "chat.completion.chunk",
    created,
    model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  };
}

function takeSseEvents(buffer) {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const rest = blocks.pop();
  const events = [];
  blocks.forEach((block) => {
    if (!block.trim()) return;
    let event = "";
    const data = [];
    block.split("\n").forEach((line) => {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    });
    if (data.length) events.push({ event, data: data.join("\n") });
  });
  return { events, rest };
}

function createStreamTranslator(model) {
  const id = "chatcmpl-" + Date.now().toString(36);
  const created = Math.floor(Date.now() / 1000);
  let rest = "";
  let sentRole = false;
  let finished = false;
  const lines = [];

  function pushChunk(delta, finish) {
    lines.push("data: " + JSON.stringify(chatChunk(id, model, created, delta, finish)));
    lines.push("");
  }

  function finish() {
    if (finished) return;
    finished = true;
    pushChunk({}, "stop");
    lines.push("data: [DONE]");
    lines.push("");
  }

  function onEvent(item) {
    if (item.data === "[DONE]") {
      finish();
      return;
    }
    let json;
    try {
      json = JSON.parse(item.data);
    } catch (e) {
      return;
    }
    const type = json.type || item.event;
    if (type === "response.output_text.delta" && json.delta) {
      const delta = { content: json.delta };
      if (!sentRole) {
        delta.role = "assistant";
        sentRole = true;
      }
      pushChunk(delta, null);
      return;
    }
    if (type === "response.completed" || type === "response.incomplete") finish();
    if (type === "error" || json.error) finish();
  }

  return {
    push(chunk) {
      rest += chunk;
      const taken = takeSseEvents(rest);
      rest = taken.rest;
      taken.events.forEach(onEvent);
      const out = lines.splice(0).join("\n");
      return out ? out + "\n" : "";
    },
    end() {
      if (rest.trim()) {
        const taken = takeSseEvents(rest + "\n\n");
        taken.events.forEach(onEvent);
      }
      finish();
      return lines.splice(0).join("\n") + (lines.length ? "" : "\n");
    },
  };
}

function assembleStream(raw, model) {
  const translator = createStreamTranslator(model);
  let text = "";
  let completed = null;
  const taken = takeSseEvents(String(raw || "").replace(/\r\n/g, "\n") + "\n\n");
  taken.events.forEach((item) => {
    if (!item.data || item.data === "[DONE]") return;
    let json;
    try {
      json = JSON.parse(item.data);
    } catch (e) {
      return;
    }
    const type = json.type || item.event;
    if (type === "response.output_text.delta" && json.delta) text += json.delta;
    if ((type === "response.completed" || type === "response.incomplete") && json.response) completed = json.response;
  });
  if (completed) return responsesToChat(completed, model);
  return responsesToChat({ output_text: text, model, status: "completed" }, model);
}

module.exports = {
  chatToResponses,
  responsesToChat,
  responsesText,
  createStreamTranslator,
  assembleStream,
  takeSseEvents,
};
