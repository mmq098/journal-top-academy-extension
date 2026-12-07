(function (root) {
  function decodeXml(value) {
    return String(value || "")
      .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&amp;/g, "&");
  }

  function wordXmlText(xml) {
    const text = String(xml || "")
      .replace(/<w:tab\b[^>]*\/>/g, "\t")
      .replace(/<w:br\b[^>]*\/>/g, "\n")
      .replace(/<w:cr\b[^>]*\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g, (_, inner) => decodeXml(inner))
      .replace(/<w:instrText\b[^>]*>([\s\S]*?)<\/w:instrText>/g, (_, inner) => decodeXml(inner))
      .replace(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g, (_, inner) => decodeXml(inner))
      .replace(/<[^>]+>/g, "");
    return decodeXml(text)
      .split("\n")
      .map((line) => line.trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  async function inflateRaw(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function findEocd(bytes, view) {
    const start = Math.max(0, bytes.length - (22 + 0xffff));
    for (let i = bytes.length - 22; i >= start; i--) {
      if (view.getUint32(i, true) === 0x06054b50) return i;
    }
    return -1;
  }

  async function unzip(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const files = new Map();
    const eocd = findEocd(bytes, view);
    if (eocd < 0) return files;
    const count = view.getUint16(eocd + 10, true);
    let offset = view.getUint32(eocd + 16, true);
    for (let i = 0; i < count && offset + 46 <= bytes.length; i++) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      const method = view.getUint16(offset + 10, true);
      const compSize = view.getUint32(offset + 20, true);
      const nameLen = view.getUint16(offset + 28, true);
      const extraLen = view.getUint16(offset + 30, true);
      const commentLen = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
      offset += 46 + nameLen + extraLen + commentLen;
      if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;
      const localNameLen = view.getUint16(localOffset + 26, true);
      const localExtraLen = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLen + localExtraLen;
      if (dataStart + compSize > bytes.length) continue;
      const compressed = bytes.subarray(dataStart, dataStart + compSize);
      let data = null;
      if (method === 0) data = compressed;
      else if (method === 8) {
        try {
          data = await inflateRaw(compressed);
        } catch (e) {
          data = null;
        }
      }
      if (data) files.set(name.replace(/\\/g, "/"), data);
    }
    return files;
  }

  function decodeName(bytes, name) {
    const lower = String(name || "").toLowerCase();
    if (lower.endsWith(".rtf") || (bytes.length > 5 && bytes[0] === 0x7b && bytes[1] === 0x5c)) return "rtf";
    if (bytes.length > 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return "docx";
    if (lower.endsWith(".doc") && !lower.endsWith(".docx")) return "doc";
    if (bytes.length > 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf) return "doc";
    return "";
  }

  function letterScore(text) {
    return (String(text).match(/[A-Za-zА-Яа-яЁё]/g) || []).length;
  }

  function plainRuns(text) {
    return String(text || "")
      .split(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]+/)
      .map((part) => part.replace(/[ \t]{2,}/g, " ").trim())
      .filter((part) => part.length > 30 && /[A-Za-zА-Яа-яЁё]{6,}/.test(part))
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function utf16Text(bytes) {
    const chars = [];
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const code = bytes[i] | (bytes[i + 1] << 8);
      if (code === 9 || code === 10 || code === 13 || (code >= 32 && code < 0xfffe)) chars.push(String.fromCharCode(code));
      else chars.push("\u0000");
    }
    return plainRuns(chars.join(""));
  }

  function legacyText(bytes) {
    let decoded = "";
    try {
      decoded = new TextDecoder("windows-1251").decode(bytes);
    } catch (e) {
      decoded = new TextDecoder().decode(bytes);
    }
    return plainRuns(decoded);
  }

  function rtfText(bytes) {
    let source = "";
    try {
      source = new TextDecoder("windows-1251").decode(bytes);
    } catch (e) {
      source = new TextDecoder().decode(bytes);
    }
    const text = source
      .replace(/\\par[d]?/g, "\n")
      .replace(/\\line/g, "\n")
      .replace(/\\tab/g, "\t")
      .replace(/\\'([0-9a-f]{2})/gi, (_, hex) => {
        try {
          return new TextDecoder("windows-1251").decode(Uint8Array.of(parseInt(hex, 16)));
        } catch (e) {
          return "";
        }
      })
      .replace(/\\u(-?\d+)\??/g, (_, n) => {
        let code = Number(n);
        if (code < 0) code += 65536;
        return code > 0 && code < 0xfffe ? String.fromCharCode(code) : "";
      })
      .replace(/\{\\\*[^{}]*\}/g, "")
      .replace(/\\[a-z]+-?\d* ?/gi, "")
      .replace(/[{}]/g, "");
    return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  async function readWord(bytes, name) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    const kind = decodeName(data, name);
    if (!kind) throw new Error("Это не документ Word");
    if (kind === "rtf") return rtfText(data);
    if (kind === "doc") {
      const utf = utf16Text(data);
      const legacy = legacyText(data);
      return letterScore(utf) >= letterScore(legacy) ? utf : legacy;
    }
    const files = await unzip(data);
    const names = [...files.keys()].filter((file) => /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/i.test(file));
    names.sort((a, b) => (a.toLowerCase().includes("document") ? -1 : 1) - (b.toLowerCase().includes("document") ? -1 : 1));
    const chunks = [];
    names.forEach((file) => {
      const xml = new TextDecoder().decode(files.get(file));
      const text = wordXmlText(xml);
      if (text) chunks.push(text);
    });
    return chunks.join("\n\n").trim();
  }

  const api = { readWord };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  const host = root.JournalExt || (root.JournalExt = {});
  host.readWord = readWord;
})(typeof self !== "undefined" ? self : this);
