/* SpotifyLiberty v1.0.0 | MIT License | Spicetify Extension */
"use strict";
(() => {
  // src/liberty-db/audio-tags.ts
  function decodeTextFrame(bytes, encoding) {
    if (bytes.length === 0) return "";
    try {
      if (encoding === 0) {
        let end = bytes.length;
        while (end > 0 && bytes[end - 1] === 0) end--;
        return new TextDecoder("latin1").decode(bytes.subarray(0, end)).trim();
      }
      if (encoding === 1) {
        let end = bytes.length;
        while (end > 1 && bytes[end - 1] === 0 && bytes[end - 2] === 0) end -= 2;
        const sliced = bytes.subarray(0, end);
        if (sliced.length >= 2 && sliced[0] === 254 && sliced[1] === 255) {
          return new TextDecoder("utf-16be").decode(sliced.subarray(2)).trim();
        }
        const start = sliced.length >= 2 && sliced[0] === 255 && sliced[1] === 254 ? 2 : 0;
        return new TextDecoder("utf-16le").decode(sliced.subarray(start)).trim();
      }
      if (encoding === 2) {
        return new TextDecoder("utf-16be").decode(bytes).replace(/\0+$/, "").trim();
      }
      return new TextDecoder("utf-8").decode(bytes).replace(/\0+$/, "").trim();
    } catch {
      return "";
    }
  }
  function uint8ToBase64(bytes) {
    let binary = "";
    const chunk = 32768;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }
  function parseApicFrame(payload) {
    if (payload.length < 10) return void 0;
    const encoding = payload[0];
    let idx = 1;
    while (idx < payload.length && payload[idx] !== 0) idx++;
    const mime = new TextDecoder("latin1").decode(payload.subarray(1, idx)).trim() || "image/jpeg";
    idx++;
    if (idx >= payload.length) return void 0;
    idx++;
    if (encoding === 1 || encoding === 2) {
      while (idx + 1 < payload.length && !(payload[idx] === 0 && payload[idx + 1] === 0)) {
        idx += 2;
      }
      idx += 2;
    } else {
      while (idx < payload.length && payload[idx] !== 0) idx++;
      idx++;
    }
    if (idx >= payload.length) return void 0;
    const imageBytes = payload.subarray(idx);
    if (imageBytes.length === 0 || imageBytes.length > 15e5) return void 0;
    if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(mime)) return void 0;
    return `data:${mime};base64,${uint8ToBase64(imageBytes)}`;
  }
  function parseId3v2(buf) {
    if (buf.length < 10 || buf[0] !== 73 || buf[1] !== 68 || buf[2] !== 51) {
      return null;
    }
    const version = buf[3];
    if (version !== 3 && version !== 4) return null;
    const tagSize = (buf[6] & 127) << 21 | (buf[7] & 127) << 14 | (buf[8] & 127) << 7 | buf[9] & 127;
    const end = Math.min(buf.length, 10 + tagSize);
    let offset = 10;
    const tags = {};
    while (offset + 10 <= end) {
      const frameId = String.fromCharCode(buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3]);
      if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
      const frameSize = version === 4 ? (buf[offset + 4] & 127) << 21 | (buf[offset + 5] & 127) << 14 | (buf[offset + 6] & 127) << 7 | buf[offset + 7] & 127 : buf[offset + 4] << 24 | buf[offset + 5] << 16 | buf[offset + 6] << 8 | buf[offset + 7];
      offset += 10;
      if (frameSize <= 0 || offset + frameSize > end) break;
      const payload = buf.subarray(offset, offset + frameSize);
      if (frameId === "TIT2" && payload.length > 1) {
        tags.title = decodeTextFrame(payload.subarray(1), payload[0]);
      } else if (frameId === "TPE1" && payload.length > 1) {
        tags.artist = decodeTextFrame(payload.subarray(1), payload[0]);
      } else if (frameId === "TALB" && payload.length > 1) {
        tags.album = decodeTextFrame(payload.subarray(1), payload[0]);
      } else if (frameId === "APIC" && !tags.coverDataUrl) {
        tags.coverDataUrl = parseApicFrame(payload);
      }
      offset += frameSize;
    }
    return tags;
  }
  function parseId3v1(buf) {
    if (buf.length < 128) return null;
    const start = buf.length - 128;
    if (buf[start] !== 84 || buf[start + 1] !== 65 || buf[start + 2] !== 71) {
      return null;
    }
    const dec = new TextDecoder("latin1");
    const clean = (s) => s.replace(/\0+$/, "").trim();
    const title = clean(dec.decode(buf.subarray(start + 3, start + 33)));
    const artist = clean(dec.decode(buf.subarray(start + 33, start + 63)));
    const album = clean(dec.decode(buf.subarray(start + 63, start + 93)));
    return {
      title: title || void 0,
      artist: artist || void 0,
      album: album || void 0
    };
  }
  function parseFlacVorbis(buf) {
    if (buf.length < 12 || buf[0] !== 102 || buf[1] !== 76 || buf[2] !== 97 || buf[3] !== 67) {
      return null;
    }
    let offset = 4;
    const tags = {};
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    while (offset + 4 <= buf.length) {
      const header = buf[offset];
      const isLast = (header & 128) !== 0;
      const blockType = header & 127;
      const blockLength = buf[offset + 1] << 16 | buf[offset + 2] << 8 | buf[offset + 3];
      offset += 4;
      if (offset + blockLength > buf.length) break;
      if (blockType === 4) {
        let pos = offset;
        if (pos + 4 <= offset + blockLength) {
          const vendorLen = view.getUint32(pos, true);
          pos += 4 + vendorLen;
          if (pos + 4 <= offset + blockLength) {
            const count = view.getUint32(pos, true);
            pos += 4;
            const dec = new TextDecoder("utf-8");
            for (let i = 0; i < count && pos + 4 <= offset + blockLength; i++) {
              const len = view.getUint32(pos, true);
              pos += 4;
              if (pos + len > offset + blockLength) break;
              const entry = dec.decode(buf.subarray(pos, pos + len));
              pos += len;
              const eq = entry.indexOf("=");
              if (eq > 0) {
                const key = entry.slice(0, eq).toUpperCase();
                const val = entry.slice(eq + 1).trim();
                if (key === "TITLE" && !tags.title) tags.title = val;
                else if (key === "ARTIST" && !tags.artist) tags.artist = val;
                else if (key === "ALBUM" && !tags.album) tags.album = val;
              }
            }
          }
        }
      }
      offset += blockLength;
      if (isLast) break;
    }
    return tags;
  }
  function parseAudioTagsFromBuffer(buffer) {
    const bytes = new Uint8Array(buffer);
    const id3v2 = parseId3v2(bytes);
    if (id3v2 && (id3v2.title || id3v2.artist || id3v2.coverDataUrl)) {
      return id3v2;
    }
    const flac = parseFlacVorbis(bytes);
    if (flac && (flac.title || flac.artist)) {
      return flac;
    }
    const id3v1 = parseId3v1(bytes);
    if (id3v1 && (id3v1.title || id3v1.artist)) {
      return id3v1;
    }
    return {};
  }
  function inferMetaFromFileName(fileName) {
    const base = fileName.replace(/\.[^.]+$/, "").trim();
    const dash = base.match(/^(.+?)\s+[-—–]\s+(.+)$/);
    if (dash) {
      return { artist: dash[1].trim(), title: dash[2].trim() };
    }
    return { artist: "", title: base || "\u041B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0442\u0440\u0435\u043A" };
  }

  // src/liberty-db/parser.ts
  var SPOTIFY_ID_REGEX = /^[A-Za-z0-9]{22}$/;
  var SPOTIFY_URI_REGEX = /^spotify:track:([A-Za-z0-9]{22})$/i;
  var SPOTIFY_URL_REGEX = /^https?:\/\/(?:open|play)\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]{22})(?:[/?#].*)?$/i;
  var YANDEX_ID_REGEX = /^\d{4,14}$/;
  function parseSpotifyTrackInput(input) {
    if (!input) return null;
    const trimmed = input.trim();
    if (!trimmed) return null;
    const uriMatch = trimmed.match(SPOTIFY_URI_REGEX);
    if (uriMatch) {
      const id = uriMatch[1];
      if (YANDEX_ID_REGEX.test(id)) return null;
      return { id, uri: `spotify:track:${id}` };
    }
    const urlMatch = trimmed.match(SPOTIFY_URL_REGEX);
    if (urlMatch) {
      const id = urlMatch[1];
      if (YANDEX_ID_REGEX.test(id)) return null;
      return { id, uri: `spotify:track:${id}` };
    }
    if (SPOTIFY_ID_REGEX.test(trimmed) && !/^\d+$/.test(trimmed)) {
      return { id: trimmed, uri: `spotify:track:${trimmed}` };
    }
    return null;
  }
  function isYandexTrackId(value) {
    if (!value) return false;
    return YANDEX_ID_REGEX.test(value.trim());
  }
  function validateHttpsAudioUrl(raw) {
    if (!raw || !raw.trim()) {
      return { valid: false, error: "\u0423\u043A\u0430\u0436\u0438\u0442\u0435 \u043F\u0440\u044F\u043C\u0443\u044E HTTPS-\u0441\u0441\u044B\u043B\u043A\u0443 \u043D\u0430 \u0430\u0443\u0434\u0438\u043E\u0444\u0430\u0439\u043B." };
    }
    const trimmed = raw.trim();
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { valid: false, error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0444\u043E\u0440\u043C\u0430\u0442 URL." };
    }
    if (parsed.protocol !== "https:") {
      return { valid: false, error: "\u041F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u044E\u0442\u0441\u044F \u0442\u043E\u043B\u044C\u043A\u043E \u043F\u0440\u044F\u043C\u044B\u0435 \u0441\u0441\u044B\u043B\u043A\u0438 \u043F\u043E \u043F\u0440\u043E\u0442\u043E\u043A\u043E\u043B\u0443 HTTPS." };
    }
    if (!parsed.hostname) {
      return { valid: false, error: "\u0412 URL \u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u0434\u043E\u043C\u0435\u043D." };
    }
    return { valid: true, normalized: parsed.toString() };
  }
  function validateCoverUrl(raw) {
    if (!raw || !raw.trim()) {
      return { valid: true, normalized: null };
    }
    const trimmed = raw.trim();
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return { valid: true, normalized: trimmed };
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:") {
        return { valid: true, normalized: parsed.toString() };
      }
      return { valid: false, normalized: null, error: "\u041E\u0431\u043B\u043E\u0436\u043A\u0430 \u0434\u043E\u043B\u0436\u043D\u0430 \u0431\u044B\u0442\u044C HTTPS-\u0441\u0441\u044B\u043B\u043A\u043E\u0439 \u0438\u043B\u0438 data:image." };
    } catch {
      return { valid: false, normalized: null, error: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 URL \u043E\u0431\u043B\u043E\u0436\u043A\u0438." };
    }
  }
  var VERSION_PATTERNS = [
    { tag: "remix", regex: /\b(remix|ремикс|rmx|bootleg|vip\s*mix|flip)\b/i },
    { tag: "live", regex: /\b(live|лайв|концерт|concert|at\s+the)\b/i },
    { tag: "remaster", regex: /\b(remaster(?:ed)?|ремастер(?:инг)?)\b/i },
    { tag: "acoustic", regex: /\b(acoustic|акустик[аеи]?|unplugged)\b/i },
    { tag: "instrumental", regex: /\b(instrumental|инструментал|minus|минус|karaoke|караоке)\b/i },
    { tag: "slowed", regex: /\b(slowed|reverb|chopped)\b/i },
    { tag: "sped_up", regex: /\b(sped\s*up|speed\s*up|nightcore)\b/i },
    { tag: "radio_edit", regex: /\b(radio\s*edit|radio\s*version|edit)\b/i },
    { tag: "clean", regex: /\b(clean|censored|цензур[а-я]*|без\s*мата)\b/i },
    { tag: "explicit", regex: /\b(explicit|dirty|uncensored|без\s*цензуры)\b/i }
  ];
  function extractVersionTags(title, versionField, explicitFlag) {
    const combined = `${title || ""} ${versionField || ""}`;
    const found = /* @__PURE__ */ new Set();
    for (const { tag, regex } of VERSION_PATTERNS) {
      if (regex.test(combined)) {
        found.add(tag);
      }
    }
    if (explicitFlag === true) {
      found.add("explicit");
    }
    return Array.from(found);
  }
  function normalizeBaseTitle(title) {
    return (title || "").toLowerCase().replace(/ё/g, "\u0435").replace(/\((?:feat\.?|ft\.?|при уч\.?|remix|ремикс|live|remaster(?:ed)?|clean|explicit|acoustic|instrumental|radio edit|slowed|sped up)[^)]*\)/gi, " ").replace(/\[(?:feat\.?|ft\.?|remix|ремикс|live|remaster(?:ed)?|clean|explicit|acoustic|instrumental)[^\]]*\]/gi, " ").replace(/\b(?:feat\.?|ft\.?|при уч\.?)\s+.*$/i, " ").replace(/\s*-\s*(?:remix|ремикс|live|remaster(?:ed)?|clean|explicit|acoustic|instrumental|radio edit).*$/i, " ").replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
  }
  var CYRILLIC_TO_LATIN = {
    \u0430: "a",
    \u0431: "b",
    \u0432: "v",
    \u0433: "g",
    \u0434: "d",
    \u0435: "e",
    \u0451: "e",
    \u0436: "zh",
    \u0437: "z",
    \u0438: "i",
    \u0439: "y",
    \u043A: "k",
    \u043B: "l",
    \u043C: "m",
    \u043D: "n",
    \u043E: "o",
    \u043F: "p",
    \u0440: "r",
    \u0441: "s",
    \u0442: "t",
    \u0443: "u",
    \u0444: "f",
    \u0445: "h",
    \u0446: "ts",
    \u0447: "ch",
    \u0448: "sh",
    \u0449: "shch",
    \u044A: "",
    \u044B: "y",
    \u044C: "",
    \u044D: "e",
    \u044E: "yu",
    \u044F: "ya"
  };
  function normalizeArtistCanonical(name) {
    const lower = (name || "").toLowerCase().replace(/ё/g, "\u0435").replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
    let out = "";
    for (const ch of lower) {
      out += CYRILLIC_TO_LATIN[ch] ?? ch;
    }
    return out.replace(/\s+/g, " ").trim();
  }
  function splitArtists(artistStr) {
    if (!artistStr) return [];
    return artistStr.split(/,|&|\bfeat\.?\b|\bft\.?\b|\bпри уч\.?\b|\/|;/i).map((s) => s.trim()).filter(Boolean);
  }
  function generateRecordId() {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return `lib_${crypto.randomUUID()}`;
    }
    return `lib_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  // src/liberty-db/quality.ts
  var TIER_RANK = {
    low: 1,
    standard: 2,
    high: 3,
    lossless: 4
  };
  var QUALITY_LABELS = {
    auto: "\u0410\u0432\u0442\u043E (\u043B\u0443\u0447\u0448\u0435\u0435 \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E\u0435)",
    lossless: "Lossless (FLAC / WAV)",
    high: "\u0412\u044B\u0441\u043E\u043A\u043E\u0435 (320 kbps)",
    standard: "\u0421\u0442\u0430\u043D\u0434\u0430\u0440\u0442\u043D\u043E\u0435 (160\u2013256 kbps)",
    low: "\u042D\u043A\u043E\u043D\u043E\u043C\u043D\u043E\u0435 (\u2264 128 kbps)"
  };
  function inferFormatFromUrl(url) {
    try {
      const pathname = new URL(url).pathname.toLowerCase();
      if (pathname.endsWith(".flac")) return "FLAC";
      if (pathname.endsWith(".wav")) return "WAV";
      if (pathname.endsWith(".ogg") || pathname.endsWith(".opus")) return "OGG";
      if (pathname.endsWith(".m4a") || pathname.endsWith(".aac")) return "M4A";
      if (pathname.endsWith(".mp3")) return "MP3";
    } catch {
    }
    return "AUDIO";
  }
  function inferTier(format, bitrateKbps) {
    const f = format.toUpperCase();
    if (f === "FLAC" || f === "WAV" || f === "ALAC") return "lossless";
    if (bitrateKbps !== null) {
      if (bitrateKbps >= 256) return "high";
      if (bitrateKbps >= 160) return "standard";
      return "low";
    }
    return "high";
  }
  function formatVariantLabel(v) {
    const parts = [v.format.toUpperCase()];
    if (v.bitrateKbps) parts.push(`${v.bitrateKbps} kbps`);
    if (v.sampleRateHz) parts.push(`${(v.sampleRateHz / 1e3).toFixed(1).replace(/\.0$/, "")} kHz`);
    if (!v.confirmed && !v.bitrateKbps) parts.push("\u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B \u043D\u0435 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u044B");
    return parts.join(" \u2022 ");
  }
  function getAvailableSourcesForRecord(record) {
    if (record.sourceType !== "https_url") {
      const ext = record.fileName?.split(".").pop()?.toUpperCase() || "LOCAL";
      const tier = inferTier(ext, null);
      return [
        {
          id: "local_primary",
          url: "local://file",
          format: ext,
          bitrateKbps: null,
          sampleRateHz: null,
          qualityTier: tier,
          confirmed: false,
          label: `\u041B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0444\u0430\u0439\u043B (${ext})`
        }
      ];
    }
    if (Array.isArray(record.sources) && record.sources.length > 0) {
      return record.sources;
    }
    if (record.audioUrl) {
      const format = inferFormatFromUrl(record.audioUrl);
      const tier = inferTier(format, null);
      return [
        {
          id: "primary",
          url: record.audioUrl,
          format,
          bitrateKbps: null,
          sampleRateHz: null,
          qualityTier: tier,
          confirmed: false,
          label: formatVariantLabel({ format, bitrateKbps: null, sampleRateHz: null, confirmed: false })
        }
      ];
    }
    return [];
  }
  function selectAudioSourceVariant(sources, preference) {
    if (sources.length === 0) return null;
    const sortedDesc = [...sources].sort((a, b) => {
      const rDiff = TIER_RANK[b.qualityTier] - TIER_RANK[a.qualityTier];
      if (rDiff !== 0) return rDiff;
      return (b.bitrateKbps ?? 0) - (a.bitrateKbps ?? 0);
    });
    if (preference === "auto") {
      const best = sortedDesc[0];
      return {
        variant: best,
        requested: preference,
        exactMatch: true,
        reason: `\u0410\u0432\u0442\u043E\u0432\u044B\u0431\u043E\u0440: ${best.label}`,
        availableCount: sources.length
      };
    }
    const exact = sortedDesc.find((s) => s.qualityTier === preference);
    if (exact) {
      return {
        variant: exact,
        requested: preference,
        exactMatch: true,
        reason: `\u0412\u044B\u0431\u0440\u0430\u043D\u043E \u0437\u0430\u043F\u0440\u043E\u0448\u0435\u043D\u043D\u043E\u0435 \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u043E: ${exact.label}`,
        availableCount: sources.length
      };
    }
    const targetRank = TIER_RANK[preference];
    const lower = sortedDesc.find((s) => TIER_RANK[s.qualityTier] < targetRank);
    const chosen = lower ?? sortedDesc[sortedDesc.length - 1];
    const reason = sources.length === 1 ? `\u0417\u0430\u043F\u0440\u043E\u0448\u0435\u043D\u043E \xAB${QUALITY_LABELS[preference]}\xBB, \u043D\u043E \u0443 \u0442\u0440\u0435\u043A\u0430 \u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u043E\u0434\u0438\u043D \u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A: ${chosen.label}` : `\u0417\u0430\u043F\u0440\u043E\u0448\u0435\u043D\u043E \xAB${QUALITY_LABELS[preference]}\xBB (\u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E) \u2014 \u043F\u0440\u0438\u043C\u0435\u043D\u0451\u043D \u0431\u043B\u0438\u0436\u0430\u0439\u0448\u0438\u0439 \u0432\u0430\u0440\u0438\u0430\u043D\u0442: ${chosen.label}`;
    return {
      variant: chosen,
      requested: preference,
      exactMatch: false,
      reason,
      availableCount: sources.length
    };
  }

  // src/liberty-db/media-storage.ts
  var MEDIA_DB_NAME = "SpotifyLibertyMediaDB";
  var MEDIA_DB_VERSION = 1;
  var STORE_HANDLES = "file_handles";
  var STORE_BLOBS = "audio_blobs";
  var dbPromise = null;
  function openMediaDb() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(MEDIA_DB_NAME, MEDIA_DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_HANDLES)) {
            db.createObjectStore(STORE_HANDLES, { keyPath: "key" });
          }
          if (!db.objectStoreNames.contains(STORE_BLOBS)) {
            db.createObjectStore(STORE_BLOBS, { keyPath: "key" });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }
  function makeMediaKey() {
    return `media_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
  async function putInStore(storeName, value) {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  async function getFromStore(storeName, key) {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readonly");
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  }
  async function deleteFromStore(storeName, key) {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, "readwrite");
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
  async function readTagsSafe(file) {
    try {
      const headSlice = file.slice(0, Math.min(file.size, 512 * 1024));
      const headBuf = await headSlice.arrayBuffer();
      const headTags = parseAudioTagsFromBuffer(headBuf);
      if (headTags.title || headTags.artist || headTags.coverDataUrl) {
        return headTags;
      }
      if (file.size >= 128 && file.size > 512 * 1024) {
        const tailBuf = await file.slice(file.size - 128).arrayBuffer();
        return parseAudioTagsFromBuffer(tailBuf);
      }
      return headTags;
    } catch {
      return {};
    }
  }
  async function pickLocalAudioFile(preferCopyToDb = false) {
    const win = window;
    if (!preferCopyToDb && typeof win.showOpenFilePicker === "function") {
      try {
        const handles = await win.showOpenFilePicker({
          multiple: false,
          types: [
            {
              description: "\u0410\u0443\u0434\u0438\u043E\u0444\u0430\u0439\u043B\u044B",
              accept: {
                "audio/*": [".mp3", ".flac", ".wav", ".ogg", ".m4a", ".aac", ".opus", ".webm"]
              }
            }
          ]
        });
        const handle = handles[0];
        if (!handle) return null;
        const file = await handle.getFile();
        const mediaKey = makeMediaKey();
        await putInStore(STORE_HANDLES, { key: mediaKey, handle, fileName: file.name });
        const tags = await readTagsSafe(file);
        const inferred = inferMetaFromFileName(file.name);
        return {
          sourceType: "local_handle",
          mediaKey,
          fileName: file.name,
          mimeType: file.type || "audio/mpeg",
          title: tags.title || inferred.title,
          artist: tags.artist || inferred.artist,
          coverDataUrl: tags.coverDataUrl ?? null
        };
      } catch (err) {
        if (err && typeof err === "object" && err.name === "AbortError") {
          return null;
        }
      }
    }
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "audio/*,.mp3,.flac,.wav,.ogg,.m4a,.aac,.opus";
      input.style.display = "none";
      document.body.appendChild(input);
      const cleanup = () => {
        try {
          input.remove();
        } catch {
        }
      };
      input.addEventListener("cancel", () => {
        cleanup();
        resolve(null);
      });
      input.addEventListener("change", async () => {
        const file = input.files?.[0];
        cleanup();
        if (!file) {
          resolve(null);
          return;
        }
        try {
          const mediaKey = makeMediaKey();
          await putInStore(STORE_BLOBS, { key: mediaKey, blob: file, fileName: file.name });
          const tags = await readTagsSafe(file);
          const inferred = inferMetaFromFileName(file.name);
          resolve({
            sourceType: "local_blob",
            mediaKey,
            fileName: file.name,
            mimeType: file.type || "audio/mpeg",
            title: tags.title || inferred.title,
            artist: tags.artist || inferred.artist,
            coverDataUrl: tags.coverDataUrl ?? null
          });
        } catch {
          resolve(null);
        }
      });
      input.click();
    });
  }
  async function deleteStoredMedia(mediaKey, sourceType) {
    if (!mediaKey) return;
    try {
      if (sourceType === "local_handle") {
        await deleteFromStore(STORE_HANDLES, mediaKey);
      } else if (sourceType === "local_blob") {
        await deleteFromStore(STORE_BLOBS, mediaKey);
      }
    } catch {
    }
  }
  function buildMirrorFallbackUrls(url) {
    try {
      const parsed = new URL(url);
      if (parsed.hostname === "huggingface.co") {
        const mirror = new URL(url);
        mirror.hostname = "hf-mirror.com";
        return [mirror.toString()];
      }
    } catch {
    }
    return [];
  }
  async function resolveRecordToAudioUrl(record, allowPermissionPrompt = false, qualityPreference = "auto") {
    const effectivePref = record.preferredQuality ?? qualityPreference;
    const available = getAvailableSourcesForRecord(record);
    const selectedQuality = selectAudioSourceVariant(available, effectivePref);
    if (record.sourceType === "https_url") {
      const chosenUrl = selectedQuality?.variant.url ?? record.audioUrl;
      const check = validateHttpsAudioUrl(chosenUrl);
      if (!check.valid || !check.normalized) {
        throw new Error(check.error || "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u0430\u044F HTTPS-\u0441\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u0430\u0443\u0434\u0438\u043E.");
      }
      return {
        url: check.normalized,
        fallbackUrls: buildMirrorFallbackUrls(check.normalized),
        selectedQuality,
        revoke: () => {
        }
      };
    }
    if (!record.mediaKey) {
      throw new Error("\u041B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0444\u0430\u0439\u043B \u043D\u0435 \u043F\u0440\u0438\u0432\u044F\u0437\u0430\u043D \u043A \u044D\u0442\u043E\u0439 \u0437\u0430\u043F\u0438\u0441\u0438. \u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0444\u0430\u0439\u043B \u0437\u0430\u043D\u043E\u0432\u043E.");
    }
    if (record.sourceType === "local_handle") {
      const entry2 = await getFromStore(
        STORE_HANDLES,
        record.mediaKey
      );
      if (!entry2?.handle) {
        throw new Error("\u0421\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0444\u0430\u0439\u043B \u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u0432 \u0445\u0440\u0430\u043D\u0438\u043B\u0438\u0449\u0435. \u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0444\u0430\u0439\u043B \u0437\u0430\u043D\u043E\u0432\u043E.");
      }
      const handleWithPerm = entry2.handle;
      if (typeof handleWithPerm.queryPermission === "function") {
        const state = await handleWithPerm.queryPermission({ mode: "read" });
        if (state !== "granted") {
          if (allowPermissionPrompt && typeof handleWithPerm.requestPermission === "function") {
            const reqState = await handleWithPerm.requestPermission({ mode: "read" });
            if (reqState !== "granted") {
              throw new Error("\u041D\u0435\u0442 \u0440\u0430\u0437\u0440\u0435\u0448\u0435\u043D\u0438\u044F \u043D\u0430 \u0447\u0442\u0435\u043D\u0438\u0435 \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u043E\u0433\u043E \u0444\u0430\u0439\u043B\u0430. \u041E\u0442\u043A\u0440\u043E\u0439\u0442\u0435 \u0437\u0430\u043F\u0438\u0441\u044C \u0438 \u0432\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0444\u0430\u0439\u043B \u0437\u0430\u043D\u043E\u0432\u043E.");
            }
          } else {
            throw new Error(
              "\u041F\u043E\u0441\u043B\u0435 \u043F\u0435\u0440\u0435\u0437\u0430\u043F\u0443\u0441\u043A\u0430 Spotify \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C \u0434\u043E\u0441\u0442\u0443\u043F \u043A \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u043E\u043C\u0443 \u0444\u0430\u0439\u043B\u0443 (\u043D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u041F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C\xBB \u0438\u043B\u0438 \u0432\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u0444\u0430\u0439\u043B \u0437\u0430\u043D\u043E\u0432\u043E)."
            );
          }
        }
      }
      let file;
      try {
        file = await entry2.handle.getFile();
      } catch (err) {
        const name = err && typeof err === "object" ? err.name : "";
        if (name === "NotFoundError") {
          throw new Error(
            `\u041B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0444\u0430\u0439\u043B \xAB${record.fileName || entry2.fileName || "\u0430\u0443\u0434\u0438\u043E"}\xBB \u0431\u044B\u043B \u0443\u0434\u0430\u043B\u0451\u043D \u0438\u043B\u0438 \u043F\u0435\u0440\u0435\u043C\u0435\u0449\u0451\u043D.`
          );
        }
        throw new Error(
          `\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u043E\u0442\u043A\u0440\u044B\u0442\u044C \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0444\u0430\u0439\u043B \xAB${record.fileName || entry2.fileName || "\u0430\u0443\u0434\u0438\u043E"}\xBB: ${String(err)}`
        );
      }
      const blobUrl2 = URL.createObjectURL(file);
      return {
        url: blobUrl2,
        selectedQuality,
        revoke: () => URL.revokeObjectURL(blobUrl2)
      };
    }
    const entry = await getFromStore(STORE_BLOBS, record.mediaKey);
    if (!entry?.blob) {
      throw new Error("\u041B\u043E\u043A\u0430\u043B\u044C\u043D\u0430\u044F \u043A\u043E\u043F\u0438\u044F \u0430\u0443\u0434\u0438\u043E\u0444\u0430\u0439\u043B\u0430 \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u0430 \u0432 \u0431\u0430\u0437\u0435. \u0414\u043E\u0431\u0430\u0432\u044C\u0442\u0435 \u0444\u0430\u0439\u043B \u0437\u0430\u043D\u043E\u0432\u043E.");
    }
    const blobUrl = URL.createObjectURL(entry.blob);
    return {
      url: blobUrl,
      selectedQuality,
      revoke: () => URL.revokeObjectURL(blobUrl)
    };
  }
  async function checkRecordSource(record) {
    if (record.sourceType === "https_url") {
      const check = validateHttpsAudioUrl(record.audioUrl);
      if (!check.valid || !check.normalized) {
        return { ok: false, message: check.error || "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 URL." };
      }
      const candidates = [check.normalized, ...buildMirrorFallbackUrls(check.normalized)];
      for (let i = 0; i < candidates.length; i++) {
        const candidateUrl = candidates[i];
        const probe = await new Promise((resolve) => {
          const audio = new Audio();
          audio.preload = "metadata";
          let settled = false;
          const done = (res) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            audio.src = "";
            resolve(res);
          };
          const timer = setTimeout(() => {
            done({ ok: false, message: "\u041F\u0440\u0435\u0432\u044B\u0448\u0435\u043D\u043E \u0432\u0440\u0435\u043C\u044F \u043E\u0436\u0438\u0434\u0430\u043D\u0438\u044F \u043E\u0442\u0432\u0435\u0442\u0430 \u043E\u0442 \u0441\u0435\u0440\u0432\u0435\u0440\u0430 (\u0442\u0430\u0439\u043C\u0430\u0443\u0442 5 \u0441)." });
          }, 5e3);
          audio.addEventListener("loadedmetadata", () => {
            const dur = Number.isFinite(audio.duration) ? ` (${Math.round(audio.duration)} \u0441)` : "";
            const viaMirror = i > 0 ? " \u0447\u0435\u0440\u0435\u0437 \u0437\u0435\u0440\u043A\u0430\u043B\u043E hf-mirror.com" : "";
            done({ ok: true, message: `\u0418\u0441\u0442\u043E\u0447\u043D\u0438\u043A \u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D${viaMirror}${dur}.` });
          });
          audio.addEventListener("error", () => {
            done({ ok: false, message: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u0430\u0443\u0434\u0438\u043E \u043F\u043E \u0443\u043A\u0430\u0437\u0430\u043D\u043D\u043E\u043C\u0443 URL (\u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0438\u043B\u0438 \u043D\u0435\u0432\u0435\u0440\u043D\u044B\u0439 \u0444\u043E\u0440\u043C\u0430\u0442)." });
          });
          audio.src = candidateUrl;
        });
        if (probe.ok) return probe;
        if (i === candidates.length - 1) return probe;
      }
    }
    try {
      const resolved = await resolveRecordToAudioUrl(record, true);
      resolved.revoke();
      return { ok: true, message: `\u041B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0444\u0430\u0439\u043B \xAB${record.fileName || "\u0430\u0443\u0434\u0438\u043E"}\xBB \u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D.` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        message: msg,
        needsPermission: msg.includes("\u0440\u0430\u0437\u0440\u0435\u0448\u0435\u043D\u0438\u044F") || msg.includes("\u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C \u0434\u043E\u0441\u0442\u0443\u043F")
      };
    }
  }

  // src/liberty-db/types.ts
  var LIBERTY_DB_SCHEMA_VERSION = 3;
  var DEFAULT_REMOTE_LIBERTY_DB_URL = "https://raw.githubusercontent.com/wemkk1/SpotifyLibertyDB/main/list.json";
  var DEFAULT_APPEARANCE = {
    fontPreset: "default",
    customFontName: null,
    customFontKey: null,
    fontSizePx: 14,
    fontWeight: 400,
    themePreset: "spotify-default",
    palette: {
      bg: "#121212",
      surface: "#181818",
      text: "#ffffff",
      subtext: "#b3b3b3",
      accent: "#1db954"
    },
    snow: {
      enabled: false,
      intensity: 45,
      speed: 1,
      size: 3,
      opacity: 0.55
    },
    smoothTransitions: true,
    backdropBlur: true,
    disableAllEffects: false
  };
  var DEFAULT_SETTINGS = {
    globalReplacementsEnabled: true,
    fallbackToSpotifyOnError: true,
    showActiveIndicator: true,
    remoteLibertyDbUrl: DEFAULT_REMOTE_LIBERTY_DB_URL,
    autoRefreshRemoteDb: true,
    preferredAudioQuality: "auto",
    enableSyncedLyrics: true,
    lyricsOffsetMs: 0,
    appearance: DEFAULT_APPEARANCE
  };

  // src/liberty-db/importer.ts
  var VALID_MATCH_STATUSES = /* @__PURE__ */ new Set([
    "verified",
    "unverified",
    "ambiguous",
    "not_found",
    "mismatch",
    "error"
  ]);
  function buildLibertyDbExport(tracks, settings) {
    const sanitizedTracks = tracks.map((t) => ({
      id: t.id,
      spotifyTrackId: t.spotifyTrackId,
      spotifyUri: t.spotifyTrackId ? `spotify:track:${t.spotifyTrackId}` : null,
      spotifyMatchStatus: t.spotifyMatchStatus,
      spotifyMatchReason: t.spotifyMatchReason,
      spotifyMatchCheckedAt: t.spotifyMatchCheckedAt,
      spotifyMatchManuallyConfirmed: Boolean(t.spotifyMatchManuallyConfirmed),
      spotifyMatchCandidates: Array.isArray(t.spotifyMatchCandidates) ? t.spotifyMatchCandidates : [],
      title: t.title,
      artist: t.artist,
      album: t.album ?? null,
      version: t.version,
      isrc: t.isrc ?? null,
      coverUrl: t.coverUrl,
      durationMs: t.durationMs,
      sourceMeta: t.sourceMeta ?? null,
      spotifyMeta: t.spotifyMeta ?? null,
      sourceType: t.sourceType,
      audioUrl: t.sourceType === "https_url" ? t.audioUrl : null,
      sources: Array.isArray(t.sources) ? t.sources : [],
      preferredQuality: t.preferredQuality ?? null,
      lyrics: t.lyrics ?? null,
      mediaKey: t.sourceType === "https_url" ? null : t.mediaKey,
      fileName: t.fileName,
      mimeType: t.mimeType,
      inLibrary: Boolean(t.inLibrary),
      replacementEnabled: Boolean(t.replacementEnabled),
      origin: t.origin,
      originUrl: t.originUrl,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt
    }));
    return {
      schemaVersion: LIBERTY_DB_SCHEMA_VERSION,
      app: "SpotifyLiberty",
      dbName: "LibertyDB",
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      settings: {
        globalReplacementsEnabled: Boolean(settings.globalReplacementsEnabled),
        fallbackToSpotifyOnError: Boolean(settings.fallbackToSpotifyOnError),
        showActiveIndicator: Boolean(settings.showActiveIndicator),
        remoteLibertyDbUrl: settings.remoteLibertyDbUrl || DEFAULT_SETTINGS.remoteLibertyDbUrl,
        autoRefreshRemoteDb: typeof settings.autoRefreshRemoteDb === "boolean" ? settings.autoRefreshRemoteDb : DEFAULT_SETTINGS.autoRefreshRemoteDb,
        preferredAudioQuality: settings.preferredAudioQuality || DEFAULT_SETTINGS.preferredAudioQuality,
        enableSyncedLyrics: typeof settings.enableSyncedLyrics === "boolean" ? settings.enableSyncedLyrics : DEFAULT_SETTINGS.enableSyncedLyrics,
        lyricsOffsetMs: Number.isFinite(settings.lyricsOffsetMs) ? settings.lyricsOffsetMs : 0,
        appearance: {
          ...DEFAULT_APPEARANCE,
          ...settings.appearance || {},
          palette: { ...DEFAULT_APPEARANCE.palette, ...settings.appearance?.palette || {} },
          snow: { ...DEFAULT_APPEARANCE.snow, ...settings.appearance?.snow || {} }
        }
      },
      tracks: sanitizedTracks
    };
  }
  function normalizeSources(rawSources, primaryUrl) {
    const out = [];
    if (Array.isArray(rawSources)) {
      for (let i = 0; i < rawSources.length; i++) {
        const s = rawSources[i];
        if (!s || typeof s !== "object") continue;
        const rec = s;
        const check = validateHttpsAudioUrl(typeof rec.url === "string" ? rec.url : null);
        if (!check.valid || !check.normalized) continue;
        const format = typeof rec.format === "string" && rec.format.trim() ? rec.format.trim().toUpperCase() : inferFormatFromUrl(check.normalized);
        const bitrateKbps = typeof rec.bitrateKbps === "number" && Number.isFinite(rec.bitrateKbps) ? rec.bitrateKbps : null;
        const sampleRateHz = typeof rec.sampleRateHz === "number" && Number.isFinite(rec.sampleRateHz) ? rec.sampleRateHz : null;
        const qualityTier = rec.qualityTier === "lossless" || rec.qualityTier === "high" || rec.qualityTier === "standard" || rec.qualityTier === "low" ? rec.qualityTier : inferTier(format, bitrateKbps);
        const confirmed = Boolean(rec.confirmed);
        out.push({
          id: typeof rec.id === "string" && rec.id ? rec.id : `src_${i}`,
          url: check.normalized,
          format,
          bitrateKbps,
          sampleRateHz,
          qualityTier,
          confirmed,
          label: typeof rec.label === "string" && rec.label.trim() ? rec.label.trim() : formatVariantLabel({ format, bitrateKbps, sampleRateHz, confirmed })
        });
      }
    }
    if (out.length === 0 && primaryUrl) {
      const format = inferFormatFromUrl(primaryUrl);
      const tier = inferTier(format, null);
      out.push({
        id: "primary",
        url: primaryUrl,
        format,
        bitrateKbps: null,
        sampleRateHz: null,
        qualityTier: tier,
        confirmed: false,
        label: formatVariantLabel({ format, bitrateKbps: null, sampleRateHz: null, confirmed: false })
      });
    }
    return out;
  }
  function migrateRawTrackRecord(item, nowIso) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return { migrated: false, error: "\u0417\u0430\u043F\u0438\u0441\u044C \u043D\u0435 \u044F\u0432\u043B\u044F\u0435\u0442\u0441\u044F \u043E\u0431\u044A\u0435\u043A\u0442\u043E\u043C." };
    }
    const r = item;
    const sourceType = r.sourceType;
    if (sourceType !== "https_url" && sourceType !== "local_handle" && sourceType !== "local_blob") {
      return { migrated: false, error: "\u041D\u0435\u0438\u0437\u0432\u0435\u0441\u0442\u043D\u044B\u0439 sourceType." };
    }
    let normalizedUrl = null;
    if (sourceType === "https_url") {
      const urlCheck = validateHttpsAudioUrl(typeof r.audioUrl === "string" ? r.audioUrl : null);
      if (!urlCheck.valid || !urlCheck.normalized) {
        return { migrated: false, error: urlCheck.error ?? "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 audioUrl." };
      }
      normalizedUrl = urlCheck.normalized;
    }
    const hadLegacyFields = r.spotifyId !== void 0 || r.yandexTrackId !== void 0;
    const rawSpotify = typeof r.spotifyTrackId === "string" && r.spotifyTrackId.trim() ? r.spotifyTrackId.trim() : typeof r.spotifyId === "string" && r.spotifyId.trim() ? r.spotifyId.trim() : typeof r.spotifyUri === "string" && r.spotifyUri.trim() ? r.spotifyUri.trim() : null;
    let spotifyTrackId = null;
    let spotifyUri = null;
    let matchStatus = "unverified";
    let matchReason = typeof r.spotifyMatchReason === "string" ? r.spotifyMatchReason : null;
    let migrated = hadLegacyFields;
    if (rawSpotify) {
      if (isYandexTrackId(rawSpotify)) {
        spotifyTrackId = null;
        spotifyUri = null;
        matchStatus = "mismatch";
        matchReason = "\u041F\u0440\u0438 \u043C\u0438\u0433\u0440\u0430\u0446\u0438\u0438 \u043E\u0431\u043D\u0430\u0440\u0443\u0436\u0435\u043D \u0447\u0438\u0441\u043B\u043E\u0432\u043E\u0439 \u0441\u0442\u043E\u0440\u043E\u043D\u043D\u0438\u0439 ID \u0432 \u043F\u043E\u043B\u0435 Spotify \u2014 \u043F\u043E\u043B\u0435 \u043E\u0447\u0438\u0449\u0435\u043D\u043E, \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u0441\u043E\u043F\u043E\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u0438\u0435 \u0441\u043E Spotify Track ID.";
        migrated = true;
      } else {
        const parsed = parseSpotifyTrackInput(rawSpotify);
        if (!parsed) {
          return { migrated: false, error: `\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 Spotify ID/URI (${rawSpotify}).` };
        }
        spotifyTrackId = parsed.id;
        spotifyUri = parsed.uri;
        if (typeof r.spotifyMatchStatus === "string" && VALID_MATCH_STATUSES.has(r.spotifyMatchStatus)) {
          matchStatus = r.spotifyMatchStatus;
        } else {
          matchStatus = "unverified";
          matchReason = matchReason || "\u041C\u0438\u0433\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u0438\u0437 \u0441\u0442\u0430\u0440\u043E\u0439 \u0441\u0445\u0435\u043C\u044B \u2014 \u0440\u0435\u043A\u043E\u043C\u0435\u043D\u0434\u0443\u0435\u0442\u0441\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 Spotify ID.";
          migrated = true;
        }
      }
    } else {
      if (typeof r.spotifyMatchStatus === "string" && VALID_MATCH_STATUSES.has(r.spotifyMatchStatus)) {
        matchStatus = r.spotifyMatchStatus;
      } else {
        matchStatus = "unverified";
        matchReason = matchReason || "Spotify Track ID \u0435\u0449\u0451 \u043D\u0435 \u043D\u0430\u0437\u043D\u0430\u0447\u0435\u043D.";
      }
    }
    const coverCheck = validateCoverUrl(typeof r.coverUrl === "string" ? r.coverUrl : null);
    const title = typeof r.title === "string" && r.title.trim() ? r.title.trim() : "\u0411\u0435\u0437 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F";
    const artist = typeof r.artist === "string" ? r.artist.trim() : "";
    const version = typeof r.version === "string" ? r.version.trim() : "";
    const record = {
      id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : generateRecordId(),
      spotifyTrackId,
      spotifyUri,
      spotifyMatchStatus: matchStatus,
      spotifyMatchReason: matchReason,
      spotifyMatchCheckedAt: typeof r.spotifyMatchCheckedAt === "string" ? r.spotifyMatchCheckedAt : null,
      spotifyMatchManuallyConfirmed: Boolean(r.spotifyMatchManuallyConfirmed),
      spotifyMatchCandidates: Array.isArray(r.spotifyMatchCandidates) ? r.spotifyMatchCandidates : [],
      title,
      artist,
      album: typeof r.album === "string" && r.album.trim() ? r.album.trim() : null,
      version,
      isrc: typeof r.isrc === "string" && r.isrc.trim() ? r.isrc.trim() : null,
      coverUrl: coverCheck.valid ? coverCheck.normalized : null,
      durationMs: typeof r.durationMs === "number" && Number.isFinite(r.durationMs) ? r.durationMs : null,
      sourceMeta: r.sourceMeta && typeof r.sourceMeta === "object" && !Array.isArray(r.sourceMeta) ? r.sourceMeta : null,
      spotifyMeta: r.spotifyMeta && typeof r.spotifyMeta === "object" && !Array.isArray(r.spotifyMeta) ? r.spotifyMeta : null,
      sourceType,
      audioUrl: normalizedUrl,
      sources: sourceType === "https_url" ? normalizeSources(r.sources, normalizedUrl) : [],
      preferredQuality: r.preferredQuality === "auto" || r.preferredQuality === "lossless" || r.preferredQuality === "high" || r.preferredQuality === "standard" || r.preferredQuality === "low" ? r.preferredQuality : null,
      lyrics: r.lyrics && typeof r.lyrics === "object" && !Array.isArray(r.lyrics) ? r.lyrics : null,
      mediaKey: typeof r.mediaKey === "string" ? r.mediaKey : null,
      fileName: typeof r.fileName === "string" ? r.fileName : null,
      mimeType: typeof r.mimeType === "string" ? r.mimeType : null,
      inLibrary: typeof r.inLibrary === "boolean" ? r.inLibrary : !spotifyTrackId,
      replacementEnabled: typeof r.replacementEnabled === "boolean" ? Boolean(r.replacementEnabled && spotifyTrackId) : Boolean(spotifyTrackId),
      origin: r.origin === "ym-liberty-db" || r.origin === "manual" || r.origin === "liberty-db-import" || r.origin === "spotify-liberty-db" ? r.origin : "liberty-db-import",
      originUrl: typeof r.originUrl === "string" ? r.originUrl : normalizedUrl,
      createdAt: typeof r.createdAt === "string" ? r.createdAt : nowIso,
      updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : nowIso
    };
    return { record, migrated };
  }
  function findExistingIndex(list, candidate) {
    if (candidate.id) {
      const byId = list.findIndex((t) => t.id === candidate.id);
      if (byId >= 0) return byId;
    }
    if (candidate.spotifyTrackId) {
      const bySpotify = list.findIndex((t) => t.spotifyTrackId === candidate.spotifyTrackId);
      if (bySpotify >= 0) return bySpotify;
    }
    if (candidate.audioUrl) {
      const byUrl = list.findIndex(
        (t) => t.sourceType === "https_url" && t.audioUrl === candidate.audioUrl
      );
      if (byUrl >= 0) return byUrl;
    }
    if (candidate.mediaKey) {
      const byMedia = list.findIndex((t) => t.mediaKey === candidate.mediaKey);
      if (byMedia >= 0) return byMedia;
    }
    return -1;
  }
  function importLibertyDbJson(rawJson, existingTracks, existingSettings) {
    const summary = {
      added: 0,
      updated: 0,
      skipped: 0,
      invalid: 0,
      migrated: 0,
      errors: []
    };
    if (!rawJson || typeof rawJson !== "object" || Array.isArray(rawJson)) {
      summary.errors.push("\u041E\u0436\u0438\u0434\u0430\u043B\u0441\u044F JSON-\u043E\u0431\u044A\u0435\u043A\u0442 LibertyDB.");
      return { tracks: [...existingTracks], settings: { ...existingSettings }, summary };
    }
    const obj = rawJson;
    if (obj.schemaVersion !== 1 && obj.schemaVersion !== 2 && obj.schemaVersion !== LIBERTY_DB_SCHEMA_VERSION) {
      summary.errors.push(
        `\u041D\u0435\u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u043C\u0430\u044F \u0432\u0435\u0440\u0441\u0438\u044F \u0441\u0445\u0435\u043C\u044B: ${String(obj.schemaVersion ?? "\u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442")} (\u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u044E\u0442\u0441\u044F 1, 2 \u0438 ${LIBERTY_DB_SCHEMA_VERSION}).`
      );
      return { tracks: [...existingTracks], settings: { ...existingSettings }, summary };
    }
    if (!Array.isArray(obj.tracks)) {
      summary.errors.push("\u041F\u043E\u043B\u0435 tracks \u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u0438\u043B\u0438 \u043D\u0435 \u044F\u0432\u043B\u044F\u0435\u0442\u0441\u044F \u043C\u0430\u0441\u0441\u0438\u0432\u043E\u043C.");
      return { tracks: [...existingTracks], settings: { ...existingSettings }, summary };
    }
    const merged = [...existingTracks];
    const now = (/* @__PURE__ */ new Date()).toISOString();
    for (let idx = 0; idx < obj.tracks.length; idx++) {
      const res = migrateRawTrackRecord(obj.tracks[idx], now);
      if (!res.record) {
        summary.invalid++;
        summary.errors.push(`\u0417\u0430\u043F\u0438\u0441\u044C #${idx + 1}: ${res.error ?? "\u043E\u0448\u0438\u0431\u043A\u0430 \u0432\u0430\u043B\u0438\u0434\u0430\u0446\u0438\u0438"}`);
        continue;
      }
      if (res.migrated || obj.schemaVersion !== LIBERTY_DB_SCHEMA_VERSION) summary.migrated++;
      const incoming = res.record;
      const existingIdx = findExistingIndex(merged, {
        id: incoming.id,
        spotifyTrackId: incoming.spotifyTrackId,
        audioUrl: incoming.audioUrl,
        mediaKey: incoming.mediaKey
      });
      if (existingIdx >= 0) {
        const prev = merged[existingIdx];
        const next = {
          ...prev,
          spotifyTrackId: incoming.spotifyTrackId ?? prev.spotifyTrackId,
          spotifyUri: incoming.spotifyUri ?? prev.spotifyUri,
          spotifyMatchStatus: incoming.spotifyTrackId && incoming.spotifyMatchStatus === "verified" ? "verified" : prev.spotifyMatchStatus === "verified" && prev.spotifyTrackId ? "verified" : incoming.spotifyMatchStatus,
          spotifyMatchReason: incoming.spotifyMatchReason ?? prev.spotifyMatchReason,
          spotifyMatchCheckedAt: incoming.spotifyMatchCheckedAt ?? prev.spotifyMatchCheckedAt,
          spotifyMatchManuallyConfirmed: incoming.spotifyMatchManuallyConfirmed || prev.spotifyMatchManuallyConfirmed,
          spotifyMatchCandidates: incoming.spotifyMatchCandidates.length > 0 ? incoming.spotifyMatchCandidates : prev.spotifyMatchCandidates,
          title: incoming.title || prev.title,
          artist: incoming.artist || prev.artist,
          album: incoming.album ?? prev.album,
          version: incoming.version || prev.version,
          isrc: incoming.isrc ?? prev.isrc,
          coverUrl: incoming.coverUrl ?? prev.coverUrl,
          durationMs: incoming.durationMs ?? prev.durationMs,
          sourceMeta: incoming.sourceMeta ?? prev.sourceMeta,
          spotifyMeta: incoming.spotifyMeta ?? prev.spotifyMeta,
          sourceType: prev.sourceType === "local_handle" || prev.sourceType === "local_blob" ? prev.sourceType : incoming.sourceType,
          audioUrl: incoming.audioUrl ?? prev.audioUrl,
          sources: incoming.sources.length > 0 ? incoming.sources : prev.sources,
          preferredQuality: incoming.preferredQuality ?? prev.preferredQuality,
          lyrics: incoming.lyrics ?? prev.lyrics,
          inLibrary: incoming.inLibrary || prev.inLibrary,
          replacementEnabled: incoming.replacementEnabled,
          originUrl: incoming.originUrl ?? prev.originUrl,
          updatedAt: now
        };
        const changed = prev.spotifyTrackId !== next.spotifyTrackId || prev.spotifyMatchStatus !== next.spotifyMatchStatus || prev.title !== next.title || prev.artist !== next.artist || prev.album !== next.album || prev.version !== next.version || prev.coverUrl !== next.coverUrl || prev.audioUrl !== next.audioUrl || prev.inLibrary !== next.inLibrary || prev.replacementEnabled !== next.replacementEnabled;
        if (changed) {
          merged[existingIdx] = next;
          summary.updated++;
        } else {
          summary.skipped++;
        }
      } else {
        merged.push(incoming);
        summary.added++;
      }
    }
    let nextSettings = { ...existingSettings };
    if (obj.settings && typeof obj.settings === "object" && !Array.isArray(obj.settings)) {
      const s = obj.settings;
      nextSettings = {
        ...nextSettings,
        globalReplacementsEnabled: typeof s.globalReplacementsEnabled === "boolean" ? s.globalReplacementsEnabled : nextSettings.globalReplacementsEnabled,
        fallbackToSpotifyOnError: typeof s.fallbackToSpotifyOnError === "boolean" ? s.fallbackToSpotifyOnError : nextSettings.fallbackToSpotifyOnError,
        showActiveIndicator: typeof s.showActiveIndicator === "boolean" ? s.showActiveIndicator : nextSettings.showActiveIndicator,
        remoteLibertyDbUrl: typeof s.remoteLibertyDbUrl === "string" && validateHttpsAudioUrl(s.remoteLibertyDbUrl).valid ? s.remoteLibertyDbUrl.trim() : nextSettings.remoteLibertyDbUrl,
        autoRefreshRemoteDb: typeof s.autoRefreshRemoteDb === "boolean" ? s.autoRefreshRemoteDb : nextSettings.autoRefreshRemoteDb,
        preferredAudioQuality: s.preferredAudioQuality === "auto" || s.preferredAudioQuality === "lossless" || s.preferredAudioQuality === "high" || s.preferredAudioQuality === "standard" || s.preferredAudioQuality === "low" ? s.preferredAudioQuality : nextSettings.preferredAudioQuality,
        enableSyncedLyrics: typeof s.enableSyncedLyrics === "boolean" ? s.enableSyncedLyrics : nextSettings.enableSyncedLyrics,
        lyricsOffsetMs: typeof s.lyricsOffsetMs === "number" && Number.isFinite(s.lyricsOffsetMs) ? s.lyricsOffsetMs : nextSettings.lyricsOffsetMs,
        appearance: s.appearance && typeof s.appearance === "object" && !Array.isArray(s.appearance) ? {
          ...DEFAULT_APPEARANCE,
          ...s.appearance,
          palette: {
            ...DEFAULT_APPEARANCE.palette,
            ...s.appearance.palette || {}
          },
          snow: {
            ...DEFAULT_APPEARANCE.snow,
            ...s.appearance.snow || {}
          }
        } : nextSettings.appearance
      };
    }
    return { tracks: merged, settings: nextSettings, summary };
  }

  // src/liberty-db/matcher.ts
  function findExplicitReplacement(records, spotifyIdOrUri, globalEnabled) {
    if (!globalEnabled || !spotifyIdOrUri) return null;
    const parsed = parseSpotifyTrackInput(spotifyIdOrUri);
    if (!parsed) return null;
    for (const record of records) {
      if (record.spotifyTrackId === parsed.id && record.replacementEnabled && record.spotifyMatchStatus !== "mismatch") {
        return record;
      }
    }
    return null;
  }
  function tokenJaccard(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const setA = new Set(a.split(" ").filter(Boolean));
    const setB = new Set(b.split(" ").filter(Boolean));
    if (setA.size === 0 || setB.size === 0) return 0;
    let intersection = 0;
    for (const token of setA) {
      if (setB.has(token)) intersection++;
    }
    const union = setA.size + setB.size - intersection;
    return union === 0 ? 0 : intersection / union;
  }
  function findMatchSuggestions(records, currentTrack, limit = 5) {
    const targetTitle = normalizeBaseTitle(currentTrack.title || "");
    const targetArtists = splitArtists(currentTrack.artist || "").map(normalizeArtistCanonical).filter(Boolean);
    const targetVersionTags = new Set(extractVersionTags(currentTrack.title || ""));
    if (!targetTitle) return [];
    const targetSpotifyId = currentTrack.spotifyTrackId ? parseSpotifyTrackInput(currentTrack.spotifyTrackId)?.id ?? null : currentTrack.spotifyUri ? parseSpotifyTrackInput(currentTrack.spotifyUri)?.id ?? null : null;
    const candidates = [];
    for (const record of records) {
      if (targetSpotifyId && record.spotifyTrackId === targetSpotifyId) continue;
      const recTitle = normalizeBaseTitle(record.title || "");
      const recArtists = splitArtists(record.artist || "").map(normalizeArtistCanonical).filter(Boolean);
      if (!recTitle) continue;
      const titleScore = tokenJaccard(targetTitle, recTitle);
      if (titleScore < 0.5) continue;
      let artistScore = 0;
      if (targetArtists.length > 0 && recArtists.length > 0) {
        let bestSum = 0;
        for (const ta of targetArtists) {
          let best = 0;
          for (const ra of recArtists) {
            best = Math.max(best, ta === ra ? 1 : tokenJaccard(ta, ra));
          }
          bestSum += best;
        }
        artistScore = bestSum / targetArtists.length;
      }
      const recTags = new Set(extractVersionTags(record.title || "", record.version));
      const versionConflict = targetVersionTags.has("remix") !== recTags.has("remix") || targetVersionTags.has("live") !== recTags.has("live") || targetVersionTags.has("acoustic") !== recTags.has("acoustic") || targetVersionTags.has("instrumental") !== recTags.has("instrumental");
      let score = targetArtists.length > 0 && recArtists.length > 0 ? titleScore * 0.65 + artistScore * 0.35 : titleScore * 0.65;
      if (versionConflict) score *= 0.6;
      if (score >= 0.5) {
        const reason = versionConflict ? "\u041F\u043E\u0445\u043E\u0436\u0435\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435, \u043D\u043E \u0440\u0430\u0437\u043D\u044B\u0435 \u0432\u0435\u0440\u0441\u0438\u0438 (\u043F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B/\u0440\u0435\u043C\u0438\u043A\u0441/live)" : titleScore === 1 && artistScore >= 0.9 ? "\u0422\u043E\u0447\u043D\u043E\u0435 \u0441\u043E\u0432\u043F\u0430\u0434\u0435\u043D\u0438\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F \u0438 \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044F" : artistScore >= 0.5 ? "\u041F\u043E\u0445\u043E\u0436\u0435\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0438 \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044C" : "\u041F\u043E\u0445\u043E\u0436\u0435\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 (\u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044F)";
        candidates.push({ record, score: Math.round(score * 100) / 100, reason });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates.slice(0, limit);
  }

  // src/liberty-db/remote-db.ts
  var REMOTE_LIBERTY_DB_SCHEMA_VERSION = 2;
  var DEFAULT_REMOTE_LIBERTY_DB_URL2 = "https://raw.githubusercontent.com/wemkk1/SpotifyLibertyDB/main/list.json";
  var REMOTE_DB_CACHE_KEY = "spotify-liberty:remote-db-cache:v2";
  var DEFAULT_REFRESH_COOLDOWN_MS = 30 * 60 * 1e3;
  function parseRemoteSources(rawSources, primaryUrl) {
    const out = [];
    if (Array.isArray(rawSources)) {
      for (let i = 0; i < rawSources.length; i++) {
        const s = rawSources[i];
        if (!s || typeof s !== "object") continue;
        const rec = s;
        const urlCheck = validateHttpsAudioUrl(typeof rec.url === "string" ? rec.url : null);
        if (!urlCheck.valid || !urlCheck.normalized) continue;
        const format = typeof rec.format === "string" && rec.format.trim() ? rec.format.trim().toUpperCase() : inferFormatFromUrl(urlCheck.normalized);
        const bitrateKbps = typeof rec.bitrateKbps === "number" && Number.isFinite(rec.bitrateKbps) ? rec.bitrateKbps : null;
        const sampleRateHz = typeof rec.sampleRateHz === "number" && Number.isFinite(rec.sampleRateHz) ? rec.sampleRateHz : null;
        const qualityTier = rec.qualityTier === "lossless" || rec.qualityTier === "high" || rec.qualityTier === "standard" || rec.qualityTier === "low" ? rec.qualityTier : inferTier(format, bitrateKbps);
        const confirmed = Boolean(rec.confirmed);
        out.push({
          id: typeof rec.id === "string" && rec.id ? rec.id : `src_${i}`,
          url: urlCheck.normalized,
          format,
          bitrateKbps,
          sampleRateHz,
          qualityTier,
          confirmed,
          label: typeof rec.label === "string" && rec.label.trim() ? rec.label.trim() : formatVariantLabel({ format, bitrateKbps, sampleRateHz, confirmed })
        });
      }
    }
    if (out.length === 0) {
      const format = inferFormatFromUrl(primaryUrl);
      const tier = inferTier(format, null);
      out.push({
        id: "primary",
        url: primaryUrl,
        format,
        bitrateKbps: null,
        sampleRateHz: null,
        qualityTier: tier,
        confirmed: false,
        label: formatVariantLabel({ format, bitrateKbps: null, sampleRateHz: null, confirmed: false })
      });
    }
    return out;
  }
  function parseRemoteLyrics(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const r = raw;
    let url = null;
    if (typeof r.url === "string" && r.url.trim()) {
      const check = validateHttpsAudioUrl(r.url);
      if (check.valid && check.normalized) url = check.normalized;
    }
    const inlineText = typeof r.inlineText === "string" && r.inlineText.trim() ? r.inlineText : null;
    if (!url && !inlineText) return null;
    const format = r.format === "lrc" || r.format === "json" || r.format === "text" ? r.format : "lrc";
    const offsetMs = typeof r.offsetMs === "number" && Number.isFinite(r.offsetMs) ? r.offsetMs : 0;
    return { url, format, offsetMs, inlineText };
  }
  function validateRemoteLibertyDb(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return { valid: false, activeCount: 0, invalidSkipped: 0, error: "\u041E\u0436\u0438\u0434\u0430\u043B\u0441\u044F JSON-\u043E\u0431\u044A\u0435\u043A\u0442 SpotifyLibertyDB." };
    }
    const obj = raw;
    if (obj.schemaVersion !== 1 && obj.schemaVersion !== REMOTE_LIBERTY_DB_SCHEMA_VERSION) {
      return {
        valid: false,
        activeCount: 0,
        invalidSkipped: 0,
        error: `\u041D\u0435\u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u043C\u0430\u044F \u0432\u0435\u0440\u0441\u0438\u044F SpotifyLibertyDB: ${String(obj.schemaVersion ?? "\u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442")}.`
      };
    }
    if (obj.dbName !== "SpotifyLibertyDB") {
      return {
        valid: false,
        activeCount: 0,
        invalidSkipped: 0,
        error: `\u041D\u0435\u043E\u0436\u0438\u0434\u0430\u043D\u043D\u043E\u0435 \u0438\u043C\u044F \u0431\u0430\u0437\u044B: ${String(obj.dbName ?? "\u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442")}.`
      };
    }
    if (!obj.tracks || typeof obj.tracks !== "object" || Array.isArray(obj.tracks)) {
      return {
        valid: false,
        activeCount: 0,
        invalidSkipped: 0,
        error: "\u041F\u043E\u043B\u0435 tracks \u043E\u0442\u0441\u0443\u0442\u0441\u0442\u0432\u0443\u0435\u0442 \u0438\u043B\u0438 \u0438\u043C\u0435\u0435\u0442 \u043D\u0435\u0432\u0435\u0440\u043D\u044B\u0439 \u0444\u043E\u0440\u043C\u0430\u0442."
      };
    }
    const cleanTracks = {};
    let invalidSkipped = 0;
    for (const [keyId, val] of Object.entries(obj.tracks)) {
      if (!val || typeof val !== "object" || Array.isArray(val)) {
        invalidSkipped++;
        continue;
      }
      const r = val;
      const rawSpId = typeof r.spotifyTrackId === "string" ? r.spotifyTrackId : keyId;
      const parsedSp = parseSpotifyTrackInput(rawSpId);
      if (!parsedSp || isYandexTrackId(rawSpId)) {
        invalidSkipped++;
        continue;
      }
      const urlCheck = validateHttpsAudioUrl(typeof r.audioUrl === "string" ? r.audioUrl : null);
      if (!urlCheck.valid || !urlCheck.normalized) {
        invalidSkipped++;
        continue;
      }
      const ver = r.verification;
      if (!ver || ver.status !== "verified") {
        invalidSkipped++;
        continue;
      }
      const title = typeof r.title === "string" && r.title.trim() ? r.title.trim() : null;
      if (!title) {
        invalidSkipped++;
        continue;
      }
      const artists = Array.isArray(r.artists) ? r.artists.map((a) => String(a || "").trim()).filter(Boolean) : [];
      const sources = parseRemoteSources(r.sources, urlCheck.normalized);
      const lyrics = parseRemoteLyrics(r.lyrics);
      cleanTracks[parsedSp.id] = {
        spotifyTrackId: parsedSp.id,
        spotifyUri: parsedSp.uri,
        title,
        artists,
        album: typeof r.album === "string" && r.album.trim() ? r.album.trim() : null,
        version: typeof r.version === "string" ? r.version.trim() : "\u041E\u0440\u0438\u0433\u0438\u043D\u0430\u043B",
        durationMs: typeof r.durationMs === "number" && Number.isFinite(r.durationMs) ? r.durationMs : null,
        audioUrl: urlCheck.normalized,
        sources,
        lyrics,
        origin: typeof r.origin === "string" ? r.origin : "spotify-liberty-db",
        verification: {
          status: "verified",
          score: typeof ver.score === "number" ? ver.score : 1,
          checkedAt: typeof ver.checkedAt === "string" ? ver.checkedAt : "",
          reason: typeof ver.reason === "string" ? ver.reason : "\u041F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E"
        }
      };
    }
    const activeCount = Object.keys(cleanTracks).length;
    if (activeCount === 0 && Object.keys(obj.tracks).length > 0) {
      return {
        valid: false,
        activeCount: 0,
        invalidSkipped,
        error: "\u041D\u0438 \u043E\u0434\u043D\u0430 \u0437\u0430\u043F\u0438\u0441\u044C \u0432 \u0443\u0434\u0430\u043B\u0451\u043D\u043D\u043E\u0439 \u0431\u0430\u0437\u0435 \u043D\u0435 \u043F\u0440\u043E\u0448\u043B\u0430 \u0432\u0430\u043B\u0438\u0434\u0430\u0446\u0438\u044E."
      };
    }
    return {
      valid: true,
      activeCount,
      invalidSkipped,
      payload: {
        schemaVersion: obj.schemaVersion,
        dbName: "SpotifyLibertyDB",
        generatedAt: typeof obj.generatedAt === "string" ? obj.generatedAt : (/* @__PURE__ */ new Date()).toISOString(),
        sourceAttribution: obj.sourceAttribution,
        stats: obj.stats,
        tracks: cleanTracks
      }
    };
  }
  function remoteEntryToTrackRecord(entry) {
    return {
      id: `remote_${entry.spotifyTrackId}`,
      spotifyTrackId: entry.spotifyTrackId,
      spotifyUri: entry.spotifyUri,
      spotifyMatchStatus: "verified",
      spotifyMatchReason: entry.verification.reason,
      spotifyMatchCheckedAt: entry.verification.checkedAt || null,
      spotifyMatchManuallyConfirmed: false,
      spotifyMatchCandidates: [],
      title: entry.title,
      artist: entry.artists.join(", "),
      album: entry.album,
      version: entry.version || "\u041E\u0440\u0438\u0433\u0438\u043D\u0430\u043B",
      isrc: null,
      coverUrl: null,
      durationMs: entry.durationMs,
      sourceMeta: null,
      spotifyMeta: null,
      sourceType: "https_url",
      audioUrl: entry.audioUrl,
      sources: entry.sources,
      preferredQuality: null,
      lyrics: entry.lyrics,
      mediaKey: null,
      fileName: null,
      mimeType: null,
      inLibrary: false,
      replacementEnabled: true,
      origin: "spotify-liberty-db",
      originUrl: entry.audioUrl,
      createdAt: entry.verification.checkedAt || "",
      updatedAt: entry.verification.checkedAt || ""
    };
  }
  var REMOTE_IDB_NAME = "spotify-liberty-remote-db";
  var REMOTE_IDB_STORE = "cache";
  var REMOTE_IDB_KEY = "latest";
  var remoteIdbPromise = null;
  function openRemoteIdb() {
    if (!remoteIdbPromise) {
      remoteIdbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(REMOTE_IDB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(REMOTE_IDB_STORE)) {
            req.result.createObjectStore(REMOTE_IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return remoteIdbPromise;
  }
  async function idbReadRemoteCache() {
    if (typeof indexedDB === "undefined") return null;
    try {
      const db = await openRemoteIdb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(REMOTE_IDB_STORE, "readonly");
        const req = tx.objectStore(REMOTE_IDB_STORE).get(REMOTE_IDB_KEY);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }
  async function idbWriteRemoteCache(state) {
    if (typeof indexedDB === "undefined") return false;
    try {
      const db = await openRemoteIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(REMOTE_IDB_STORE, "readwrite");
        tx.objectStore(REMOTE_IDB_STORE).put(state, REMOTE_IDB_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch {
      return false;
    }
  }
  var RemoteLibertyDbClient = class {
    storage;
    useIndexedDb;
    fetcher;
    state;
    listeners = /* @__PURE__ */ new Set();
    hydrationPromise;
    constructor(storage, fetcher) {
      this.useIndexedDb = !storage && typeof indexedDB !== "undefined";
      this.storage = storage ?? {
        getItem: (k) => {
          try {
            return typeof localStorage !== "undefined" ? localStorage.getItem(k) : null;
          } catch {
            return null;
          }
        },
        setItem: (k, v) => {
          try {
            if (typeof localStorage !== "undefined") localStorage.setItem(k, v);
          } catch {
          }
        }
      };
      this.fetcher = fetcher ?? ((u) => fetch(u, { cache: "no-store" }));
      this.state = {
        url: DEFAULT_REMOTE_LIBERTY_DB_URL2,
        schemaVersion: null,
        generatedAt: null,
        fetchedAt: null,
        activeCount: 0,
        invalidSkipped: 0,
        lastError: null,
        tracks: {}
      };
      this.loadCache();
      this.hydrationPromise = this.useIndexedDb ? this.hydrateFromIdb() : Promise.resolve();
    }
    toCompactStoragePayload() {
      const compactTracks = {};
      for (const [id, t] of Object.entries(this.state.tracks)) {
        const hasCustomSources = t.sources.length > 1 || t.sources.some((s) => s.confirmed);
        compactTracks[id] = [
          t.title,
          t.artists,
          t.audioUrl,
          t.album,
          t.durationMs,
          t.lyrics?.url ?? null,
          hasCustomSources ? t.sources : null,
          t.origin
        ];
      }
      return {
        compact: 1,
        url: this.state.url,
        schemaVersion: this.state.schemaVersion,
        generatedAt: this.state.generatedAt,
        fetchedAt: this.state.fetchedAt,
        activeCount: this.state.activeCount,
        invalidSkipped: this.state.invalidSkipped,
        compactTracks
      };
    }
    expandCompactTracks(raw) {
      const out = {};
      for (const [id, val] of Object.entries(raw)) {
        if (!Array.isArray(val) || val.length < 3) continue;
        const [title, artists, audioUrl, album, durationMs, lyricsUrl, customSources, origin] = val;
        if (typeof title !== "string" || typeof audioUrl !== "string") continue;
        const sources = Array.isArray(customSources) ? customSources : parseRemoteSources(null, audioUrl);
        out[id] = {
          spotifyTrackId: id,
          spotifyUri: `spotify:track:${id}`,
          title,
          artists: Array.isArray(artists) ? artists : [],
          album: typeof album === "string" ? album : null,
          version: "\u041E\u0440\u0438\u0433\u0438\u043D\u0430\u043B",
          durationMs: typeof durationMs === "number" ? durationMs : null,
          audioUrl,
          sources,
          lyrics: typeof lyricsUrl === "string" ? { url: lyricsUrl, format: "lrc", offsetMs: 0 } : null,
          origin: typeof origin === "string" ? origin : "spotify-liberty-db",
          verification: { status: "verified", score: 1, checkedAt: "", reason: "\u041F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E" }
        };
      }
      return out;
    }
    applyParsedCache(parsed) {
      if (!parsed) return;
      let tracks = null;
      if (parsed.compact === 1 && parsed.compactTracks && typeof parsed.compactTracks === "object") {
        tracks = this.expandCompactTracks(parsed.compactTracks);
      } else if (parsed.tracks && typeof parsed.tracks === "object") {
        tracks = parsed.tracks;
      }
      if (!tracks) return;
      this.state = {
        url: typeof parsed.url === "string" ? parsed.url : DEFAULT_REMOTE_LIBERTY_DB_URL2,
        schemaVersion: typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : null,
        generatedAt: typeof parsed.generatedAt === "string" ? parsed.generatedAt : null,
        fetchedAt: typeof parsed.fetchedAt === "string" ? parsed.fetchedAt : null,
        activeCount: Object.keys(tracks).length,
        invalidSkipped: typeof parsed.invalidSkipped === "number" ? parsed.invalidSkipped : 0,
        lastError: null,
        tracks
      };
    }
    loadCache() {
      const raw = this.storage.getItem(REMOTE_DB_CACHE_KEY);
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw);
        this.applyParsedCache(parsed);
      } catch {
      }
    }
    async hydrateFromIdb() {
      const cached = await idbReadRemoteCache();
      if (!cached || !cached.tracks && !cached.compactTracks) return;
      const cachedTs = cached.fetchedAt ? Date.parse(cached.fetchedAt) : 0;
      const currentTs = this.state.fetchedAt ? Date.parse(this.state.fetchedAt) : 0;
      if (this.state.activeCount === 0 || cachedTs >= currentTs) {
        this.applyParsedCache(cached);
        this.notify();
      }
    }
    notify() {
      for (const cb of this.listeners) {
        try {
          cb();
        } catch {
        }
      }
    }
    async saveCache() {
      const compactPayload = this.toCompactStoragePayload();
      let savedToIdb = false;
      if (this.useIndexedDb) {
        savedToIdb = await idbWriteRemoteCache(compactPayload);
      }
      if (savedToIdb) {
        try {
          if (typeof localStorage !== "undefined") {
            localStorage.removeItem(REMOTE_DB_CACHE_KEY);
          }
        } catch {
        }
      } else {
        this.storage.setItem(REMOTE_DB_CACHE_KEY, JSON.stringify(compactPayload));
      }
      this.notify();
    }
    subscribe(cb) {
      this.listeners.add(cb);
      return () => this.listeners.delete(cb);
    }
    getState() {
      return { ...this.state };
    }
    getBySpotifyTrackId(spotifyTrackId) {
      return this.state.tracks[spotifyTrackId] ?? null;
    }
    getAllEntries() {
      return Object.values(this.state.tracks);
    }
    shouldRefreshOnStartup(cooldownMs = DEFAULT_REFRESH_COOLDOWN_MS) {
      if (this.state.activeCount === 0 || !this.state.fetchedAt) return true;
      const age = Date.now() - Date.parse(this.state.fetchedAt);
      return !Number.isFinite(age) || age >= cooldownMs;
    }
    async refresh(url, force = false, cooldownMs = DEFAULT_REFRESH_COOLDOWN_MS) {
      await this.hydrationPromise;
      const urlCheck = validateHttpsAudioUrl(url);
      if (!urlCheck.valid || !urlCheck.normalized) {
        this.state.lastError = urlCheck.error || "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 HTTPS URL \u0443\u0434\u0430\u043B\u0451\u043D\u043D\u043E\u0439 \u0431\u0430\u0437\u044B.";
        await this.saveCache();
        return { ok: false, updated: false, message: this.state.lastError };
      }
      if (!force && this.state.url === urlCheck.normalized && !this.shouldRefreshOnStartup(cooldownMs)) {
        return {
          ok: true,
          updated: false,
          message: `\u0418\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0435\u0442\u0441\u044F \u0430\u043A\u0442\u0443\u0430\u043B\u044C\u043D\u044B\u0439 \u043A\u0435\u0448 SpotifyLibertyDB (${this.state.activeCount} \u0437\u0430\u043C\u0435\u043D).`
        };
      }
      const candidates = [urlCheck.normalized];
      const ghRawMatch = urlCheck.normalized.match(
        /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/(?:refs\/heads\/)?([^/]+)\/(.+)$/
      );
      if (ghRawMatch) {
        const [, owner, repo, branch, filePath] = ghRawMatch;
        candidates.push(`https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${filePath}`);
      }
      let lastErr = null;
      for (const candidateUrl of candidates) {
        try {
          const sep = candidateUrl.includes("?") ? "&" : "?";
          const resp = await this.fetcher(`${candidateUrl}${sep}t=${Date.now()}`);
          if (!resp.ok) {
            throw new Error(`HTTP ${resp.status}`);
          }
          const raw = await resp.json();
          const validation = validateRemoteLibertyDb(raw);
          if (!validation.valid || !validation.payload) {
            throw new Error(validation.error || "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u0430\u044F \u0441\u0445\u0435\u043C\u0430 JSON.");
          }
          this.state = {
            url: urlCheck.normalized,
            schemaVersion: validation.payload.schemaVersion,
            generatedAt: validation.payload.generatedAt,
            fetchedAt: (/* @__PURE__ */ new Date()).toISOString(),
            activeCount: validation.activeCount,
            invalidSkipped: validation.invalidSkipped,
            lastError: null,
            tracks: validation.payload.tracks
          };
          await this.saveCache();
          return {
            ok: true,
            updated: true,
            message: `SpotifyLibertyDB v${validation.payload.schemaVersion} \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0430: ${validation.activeCount} \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043D\u044B\u0445 \u0437\u0430\u043C\u0435\u043D.`
          };
        } catch (err) {
          lastErr = err;
        }
      }
      const msg = `\u041E\u0448\u0438\u0431\u043A\u0430 \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u044F SpotifyLibertyDB (${lastErr instanceof Error ? lastErr.message : String(lastErr)}). \u0421\u043E\u0445\u0440\u0430\u043D\u0451\u043D \u043F\u043E\u0441\u043B\u0435\u0434\u043D\u0438\u0439 \u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u043A\u0435\u0448 (${this.state.activeCount} \u0437\u0430\u043C\u0435\u043D).`;
      this.state = { ...this.state, lastError: msg };
      await this.saveCache();
      return { ok: false, updated: false, message: msg };
    }
  };

  // src/liberty-db/store.ts
  var STORAGE_KEY_V3 = "spotify-liberty:liberty-db:v3";
  var STORAGE_KEY_V2 = "spotify-liberty:liberty-db:v2";
  var STORAGE_KEY_V1 = "spotify-liberty:liberty-db:v1";
  function getDefaultStorage() {
    return {
      getItem(key) {
        try {
          if (typeof localStorage !== "undefined") {
            const val = localStorage.getItem(key);
            if (val !== null) return val;
          }
        } catch {
        }
        try {
          if (typeof Spicetify !== "undefined" && Spicetify.LocalStorage) {
            return Spicetify.LocalStorage.get(key);
          }
        } catch {
        }
        return null;
      },
      setItem(key, value) {
        try {
          if (typeof localStorage !== "undefined") {
            localStorage.setItem(key, value);
          }
        } catch {
        }
        try {
          if (typeof Spicetify !== "undefined" && Spicetify.LocalStorage) {
            Spicetify.LocalStorage.set(key, value);
          }
        } catch {
        }
      }
    };
  }
  var LibertyDbStore = class {
    tracks = [];
    settings = {
      ...DEFAULT_SETTINGS,
      appearance: {
        ...DEFAULT_APPEARANCE,
        palette: { ...DEFAULT_APPEARANCE.palette },
        snow: { ...DEFAULT_APPEARANCE.snow }
      }
    };
    listeners = /* @__PURE__ */ new Set();
    storage;
    remoteDb;
    constructor(storage, remoteDb) {
      this.storage = storage ?? getDefaultStorage();
      this.remoteDb = remoteDb ?? new RemoteLibertyDbClient(storage ? this.storage : void 0);
      this.remoteDb.subscribe(() => {
        for (const listener of this.listeners) {
          try {
            listener();
          } catch (err) {
            console.error("[SpotifyLiberty] Store listener error:", err);
          }
        }
      });
      this.load();
    }
    getRemoteDb() {
      return this.remoteDb;
    }
    async refreshRemoteDb(force = false) {
      return this.remoteDb.refresh(this.settings.remoteLibertyDbUrl, force);
    }
    load() {
      const rawV3 = this.storage.getItem(STORAGE_KEY_V3);
      const rawV2 = rawV3 ? null : this.storage.getItem(STORAGE_KEY_V2);
      const rawV1 = rawV3 || rawV2 ? null : this.storage.getItem(STORAGE_KEY_V1);
      const raw = rawV3 ?? rawV2 ?? rawV1;
      if (!raw) return;
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.tracks)) return;
        const now = (/* @__PURE__ */ new Date()).toISOString();
        const loaded = [];
        let needsPersistMigration = Boolean(rawV2 || rawV1) || parsed.schemaVersion !== LIBERTY_DB_SCHEMA_VERSION;
        for (const item of parsed.tracks) {
          const res = migrateRawTrackRecord(item, now);
          if (res.record) {
            loaded.push(res.record);
            if (res.migrated) needsPersistMigration = true;
          }
        }
        this.tracks = loaded;
        if (parsed.settings && typeof parsed.settings === "object") {
          const ps = parsed.settings;
          this.settings = {
            ...DEFAULT_SETTINGS,
            ...ps,
            appearance: {
              ...DEFAULT_APPEARANCE,
              ...ps.appearance || {},
              palette: { ...DEFAULT_APPEARANCE.palette, ...ps.appearance?.palette || {} },
              snow: { ...DEFAULT_APPEARANCE.snow, ...ps.appearance?.snow || {} }
            }
          };
        }
        if (needsPersistMigration) {
          this.persist();
        }
      } catch (err) {
        console.error("[SpotifyLiberty] Failed to parse saved LibertyDB:", err);
      }
    }
    persist() {
      const snapshot = buildLibertyDbExport(this.tracks, this.settings);
      this.storage.setItem(STORAGE_KEY_V3, JSON.stringify(snapshot));
      for (const listener of this.listeners) {
        try {
          listener();
        } catch (err) {
          console.error("[SpotifyLiberty] Store listener error:", err);
        }
      }
    }
    subscribe(listener) {
      this.listeners.add(listener);
      return () => this.listeners.delete(listener);
    }
    getTracks() {
      return this.tracks;
    }
    getTrackById(id) {
      return this.tracks.find((t) => t.id === id);
    }
    getReplacements() {
      return this.tracks.filter((t) => t.spotifyTrackId !== null || !t.inLibrary);
    }
    getLibraryTracks() {
      return this.tracks.filter((t) => t.inLibrary);
    }
    getSettings() {
      return {
        ...this.settings,
        appearance: {
          ...this.settings.appearance,
          palette: { ...this.settings.appearance.palette },
          snow: { ...this.settings.appearance.snow }
        }
      };
    }
    updateSettings(patch) {
      this.settings = {
        ...this.settings,
        ...patch,
        appearance: patch.appearance ? {
          ...this.settings.appearance,
          ...patch.appearance,
          palette: { ...this.settings.appearance.palette, ...patch.appearance.palette || {} },
          snow: { ...this.settings.appearance.snow, ...patch.appearance.snow || {} }
        } : this.settings.appearance
      };
      this.persist();
    }
    updateAppearance(patch) {
      this.updateSettings({
        appearance: {
          ...this.settings.appearance,
          ...patch,
          palette: { ...this.settings.appearance.palette, ...patch.palette || {} },
          snow: { ...this.settings.appearance.snow, ...patch.snow || {} }
        }
      });
    }
    resetAppearance() {
      this.updateSettings({
        appearance: {
          ...DEFAULT_APPEARANCE,
          palette: { ...DEFAULT_APPEARANCE.palette },
          snow: { ...DEFAULT_APPEARANCE.snow }
        }
      });
    }
    addTrack(input) {
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const parsedSpotify = input.spotifyTrackId ? parseSpotifyTrackInput(input.spotifyTrackId) : null;
      if (parsedSpotify && input.replacementEnabled) {
        this.tracks = this.tracks.map(
          (t) => t.spotifyTrackId === parsedSpotify.id ? { ...t, replacementEnabled: false, updatedAt: now } : t
        );
      }
      const record = {
        id: input.id || generateRecordId(),
        spotifyTrackId: parsedSpotify?.id ?? null,
        spotifyUri: parsedSpotify?.uri ?? null,
        spotifyMatchStatus: input.spotifyMatchStatus ?? (parsedSpotify ? input.spotifyMatchManuallyConfirmed ? "verified" : "unverified" : "unverified"),
        spotifyMatchReason: input.spotifyMatchReason ?? null,
        spotifyMatchCheckedAt: input.spotifyMatchCheckedAt ?? null,
        spotifyMatchManuallyConfirmed: Boolean(input.spotifyMatchManuallyConfirmed),
        spotifyMatchCandidates: input.spotifyMatchCandidates ?? [],
        title: input.title,
        artist: input.artist,
        album: input.album ?? null,
        version: input.version,
        isrc: input.isrc ?? null,
        coverUrl: input.coverUrl,
        durationMs: input.durationMs,
        sourceMeta: input.sourceMeta ?? null,
        spotifyMeta: input.spotifyMeta ?? null,
        sourceType: input.sourceType,
        audioUrl: input.audioUrl,
        sources: input.sources ?? [],
        preferredQuality: input.preferredQuality ?? null,
        lyrics: input.lyrics ?? null,
        mediaKey: input.mediaKey,
        fileName: input.fileName,
        mimeType: input.mimeType,
        inLibrary: input.inLibrary,
        replacementEnabled: Boolean(parsedSpotify && input.replacementEnabled),
        origin: input.origin,
        originUrl: input.originUrl,
        createdAt: now,
        updatedAt: now
      };
      this.tracks = [record, ...this.tracks];
      this.persist();
      return record;
    }
    updateTrack(id, patch) {
      const idx = this.tracks.findIndex((t) => t.id === id);
      if (idx < 0) return null;
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const prev = this.tracks[idx];
      let spotifyTrackId = prev.spotifyTrackId;
      let spotifyUri = prev.spotifyUri;
      if (patch.spotifyTrackId !== void 0) {
        const parsed = patch.spotifyTrackId ? parseSpotifyTrackInput(patch.spotifyTrackId) : null;
        spotifyTrackId = parsed?.id ?? null;
        spotifyUri = parsed?.uri ?? null;
      }
      const replacementEnabled = patch.replacementEnabled !== void 0 ? Boolean(patch.replacementEnabled && spotifyTrackId) : Boolean(prev.replacementEnabled && spotifyTrackId);
      if (spotifyTrackId && replacementEnabled) {
        this.tracks = this.tracks.map(
          (t) => t.id !== id && t.spotifyTrackId === spotifyTrackId ? { ...t, replacementEnabled: false, updatedAt: now } : t
        );
      }
      const updated = {
        ...prev,
        ...patch,
        spotifyTrackId,
        spotifyUri,
        replacementEnabled,
        updatedAt: now
      };
      const nextList = [...this.tracks];
      nextList[idx] = updated;
      this.tracks = nextList;
      this.persist();
      return updated;
    }
    async deleteTrack(id) {
      const existing = this.tracks.find((t) => t.id === id);
      if (!existing) return false;
      this.tracks = this.tracks.filter((t) => t.id !== id);
      this.persist();
      await deleteStoredMedia(existing.mediaKey, existing.sourceType);
      return true;
    }
    bindSpotifyId(recordId, spotifyInput, enableReplacement = true, spotifyMeta) {
      const parsed = parseSpotifyTrackInput(spotifyInput);
      if (!parsed) return null;
      const now = (/* @__PURE__ */ new Date()).toISOString();
      return this.updateTrack(recordId, {
        spotifyTrackId: parsed.id,
        spotifyMatchStatus: "verified",
        spotifyMatchReason: spotifyMeta ? `\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u043E \u0432\u0440\u0443\u0447\u043D\u0443\u044E: ${spotifyMeta.artists.join(", ")} \u2014 ${spotifyMeta.title}` : "\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u043E \u0432\u0440\u0443\u0447\u043D\u0443\u044E \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u0435\u043C.",
        spotifyMatchCheckedAt: now,
        spotifyMatchManuallyConfirmed: true,
        spotifyMeta: spotifyMeta ?? void 0,
        replacementEnabled: enableReplacement
      });
    }
    applyVerificationResult(recordId, result) {
      const prev = this.getTrackById(recordId);
      if (!prev) return null;
      const shouldAutoEnable = result.spotifyMatchStatus === "verified" && Boolean(result.spotifyTrackId);
      return this.updateTrack(recordId, {
        spotifyTrackId: result.spotifyTrackId,
        spotifyMatchStatus: result.spotifyMatchStatus,
        spotifyMatchReason: result.spotifyMatchReason,
        spotifyMatchCheckedAt: result.spotifyMatchCheckedAt,
        spotifyMatchManuallyConfirmed: result.spotifyMatchManuallyConfirmed,
        spotifyMatchCandidates: result.spotifyMatchCandidates,
        sourceMeta: result.sourceMeta,
        spotifyMeta: result.spotifyMeta,
        title: result.enrichedTitle ?? prev.title,
        artist: result.enrichedArtist ?? prev.artist,
        album: result.enrichedAlbum !== void 0 ? result.enrichedAlbum : prev.album,
        durationMs: result.enrichedDurationMs !== void 0 ? result.enrichedDurationMs : prev.durationMs,
        isrc: result.enrichedIsrc !== void 0 ? result.enrichedIsrc : prev.isrc,
        replacementEnabled: result.spotifyMatchStatus === "mismatch" ? false : prev.replacementEnabled || shouldAutoEnable
      });
    }
    /**
     * Resolves active replacement strictly by Spotify Track ID:
     * 1. User's local LibertyDB record/override takes absolute priority (including explicit disable).
     * 2. Verified entry from centralized SpotifyLibertyDB cache.
     */
    findReplacementForSpotifyTrack(spotifyIdOrUri) {
      if (!this.settings.globalReplacementsEnabled || !spotifyIdOrUri) return null;
      const parsed = parseSpotifyTrackInput(spotifyIdOrUri);
      if (!parsed) return null;
      const userOverride = this.tracks.find((t) => t.spotifyTrackId === parsed.id);
      const remoteEntry = this.remoteDb.getBySpotifyTrackId(parsed.id);
      if (userOverride) {
        const resolved = findExplicitReplacement([userOverride], parsed.id, true);
        if (!resolved) return null;
        if (remoteEntry) {
          const hasConfirmedLocal = resolved.sources.some((s) => s.confirmed);
          const sameAudio = resolved.audioUrl && resolved.audioUrl === remoteEntry.audioUrl;
          if (!hasConfirmedLocal && sameAudio && remoteEntry.sources.some((s) => s.confirmed)) {
            return {
              ...resolved,
              sources: remoteEntry.sources,
              lyrics: resolved.lyrics ?? remoteEntry.lyrics
            };
          }
        }
        return resolved;
      }
      if (remoteEntry) {
        return remoteEntryToTrackRecord(remoteEntry);
      }
      return null;
    }
    findSuggestionsForTrack(meta) {
      return findMatchSuggestions(this.tracks, meta);
    }
    exportSnapshot() {
      return buildLibertyDbExport(this.tracks, this.settings);
    }
    importSnapshot(rawJson) {
      const res = importLibertyDbJson(rawJson, this.tracks, this.settings);
      this.tracks = res.tracks;
      this.settings = res.settings;
      this.persist();
      return res.summary;
    }
  };

  // src/spotify-liberty/playback-engine.ts
  var HtmlAudioAdapter = class {
    audio;
    timeListeners = /* @__PURE__ */ new Set();
    endedListeners = /* @__PURE__ */ new Set();
    errorListeners = /* @__PURE__ */ new Set();
    stateListeners = /* @__PURE__ */ new Set();
    ignoreErrors = false;
    constructor() {
      this.audio = new Audio();
      this.audio.preload = "auto";
      this.audio.addEventListener("timeupdate", () => {
        const d = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
        for (const cb of this.timeListeners) cb(this.audio.currentTime || 0, d);
      });
      this.audio.addEventListener("loadedmetadata", () => {
        const d = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
        for (const cb of this.timeListeners) cb(this.audio.currentTime || 0, d);
      });
      this.audio.addEventListener("ended", () => {
        for (const cb of this.endedListeners) cb();
      });
      this.audio.addEventListener("play", () => {
        for (const cb of this.stateListeners) cb(false);
      });
      this.audio.addEventListener("pause", () => {
        for (const cb of this.stateListeners) cb(true);
      });
      this.audio.addEventListener("error", () => {
        if (this.ignoreErrors || !this.audio.src) return;
        const code = this.audio.error?.code;
        const reason = code === 2 ? "\u041E\u0448\u0438\u0431\u043A\u0430 \u0441\u0435\u0442\u0438 \u043F\u0440\u0438 \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0435 \u0430\u0443\u0434\u0438\u043E." : code === 3 ? "\u041E\u0448\u0438\u0431\u043A\u0430 \u0434\u0435\u043A\u043E\u0434\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u044F \u0430\u0443\u0434\u0438\u043E\u0444\u0430\u0439\u043B\u0430." : code === 4 ? "\u0410\u0443\u0434\u0438\u043E\u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0438\u043B\u0438 \u0444\u043E\u0440\u043C\u0430\u0442 \u043D\u0435 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u0442\u0441\u044F." : "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0432\u043E\u0441\u043F\u0440\u043E\u0438\u0437\u0432\u0435\u0441\u0442\u0438 \u0430\u0443\u0434\u0438\u043E.";
        for (const cb of this.errorListeners) cb(reason);
      });
    }
    get currentTime() {
      return this.audio.currentTime || 0;
    }
    get duration() {
      return Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
    }
    get paused() {
      return this.audio.paused;
    }
    get volume() {
      return this.audio.volume;
    }
    set volume(v) {
      this.audio.volume = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));
    }
    get muted() {
      return this.audio.muted;
    }
    set muted(m) {
      this.audio.muted = Boolean(m);
    }
    async loadAndPlay(url, timeoutMs = 4500) {
      this.ignoreErrors = false;
      this.audio.pause();
      this.audio.src = url;
      await new Promise((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          clearTimeout(timer);
          this.audio.removeEventListener("canplay", onReady);
          this.audio.removeEventListener("loadeddata", onReady);
          this.audio.removeEventListener("error", onErr);
        };
        const onReady = () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve();
        };
        const onErr = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error("\u0410\u0443\u0434\u0438\u043E\u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A \u043D\u0435\u0434\u043E\u0441\u0442\u0443\u043F\u0435\u043D \u0438\u043B\u0438 \u0444\u043E\u0440\u043C\u0430\u0442 \u043D\u0435 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u0442\u0441\u044F."));
        };
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error("\u041F\u0440\u0435\u0432\u044B\u0448\u0435\u043D\u043E \u0432\u0440\u0435\u043C\u044F \u043E\u0436\u0438\u0434\u0430\u043D\u0438\u044F \u0437\u0430\u0433\u0440\u0443\u0437\u043A\u0438 \u0430\u0443\u0434\u0438\u043E (\u0442\u0430\u0439\u043C\u0430\u0443\u0442)."));
        }, timeoutMs);
        this.audio.addEventListener("canplay", onReady);
        this.audio.addEventListener("loadeddata", onReady);
        this.audio.addEventListener("error", onErr);
      });
      await this.audio.play();
    }
    async play() {
      await this.audio.play();
    }
    pause() {
      this.audio.pause();
    }
    seek(seconds) {
      const dur = this.duration;
      const clamped = Math.max(0, dur > 0 ? Math.min(seconds, dur) : seconds);
      this.audio.currentTime = clamped;
    }
    stop() {
      this.ignoreErrors = true;
      try {
        this.audio.pause();
        this.audio.removeAttribute("src");
        this.audio.load();
      } catch {
      }
    }
    onTimeUpdate(cb) {
      this.timeListeners.add(cb);
      return () => this.timeListeners.delete(cb);
    }
    onEnded(cb) {
      this.endedListeners.add(cb);
      return () => this.endedListeners.delete(cb);
    }
    onError(cb) {
      this.errorListeners.add(cb);
      return () => this.errorListeners.delete(cb);
    }
    onStateChange(cb) {
      this.stateListeners.add(cb);
      return () => this.stateListeners.delete(cb);
    }
  };
  var PlaybackEngine = class {
    store;
    audio;
    spotify;
    resolveSource;
    listeners = /* @__PURE__ */ new Set();
    generationId = 0;
    activeRevoke = null;
    bypassedTrackKey = null;
    lastSpotifyPauseIssuedAt = 0;
    lastHandledSpotifyKey = null;
    activeLoadedUrl = null;
    state = {
      mode: "idle",
      activeRecord: null,
      activeQuality: null,
      replacedSpotifyId: null,
      isLoading: false,
      isPlaying: false,
      currentTimeSec: 0,
      durationSec: 0,
      error: null,
      libraryQueue: [],
      libraryQueueIndex: -1,
      suggestions: [],
      currentSpotifyMeta: null
    };
    constructor(store, audio, spotify, resolveSource) {
      this.store = store;
      this.audio = audio;
      this.spotify = spotify;
      this.resolveSource = resolveSource;
      this.audio.onTimeUpdate((currentTimeSec, durationSec) => {
        if (this.state.mode === "idle") return;
        this.setState({ currentTimeSec, durationSec });
      });
      this.audio.onStateChange((paused) => {
        if (this.state.mode === "idle") return;
        this.setState({ isPlaying: !paused });
      });
      this.audio.onEnded(() => {
        this.handleAudioEnded();
      });
      this.audio.onError((msg) => {
        if (this.state.mode === "idle") return;
        this.handlePlaybackFailure(this.generationId, msg);
      });
      this.store.subscribe(() => {
        this.handleStoreChanged();
      });
    }
    getState() {
      return { ...this.state };
    }
    subscribe(listener) {
      this.listeners.add(listener);
      listener(this.getState());
      return () => this.listeners.delete(listener);
    }
    setState(patch) {
      this.state = { ...this.state, ...patch };
      const snap = this.getState();
      for (const cb of this.listeners) {
        try {
          cb(snap);
        } catch (err) {
          console.error("[SpotifyLiberty] Engine listener error:", err);
        }
      }
    }
    makeTrackKey(snap) {
      const parsed = parseSpotifyTrackInput(snap.uri);
      const id = parsed?.id ?? snap.uri ?? "unknown";
      return snap.playbackId ? `${id}:${snap.playbackId}` : id;
    }
    issueSpotifyPause() {
      this.lastSpotifyPauseIssuedAt = Date.now();
      this.spotify.pause();
    }
    stopAudioInternal() {
      this.audio.stop();
      if (this.activeRevoke) {
        try {
          this.activeRevoke();
        } catch {
        }
        this.activeRevoke = null;
      }
    }
    syncVolumeFromSpotify() {
      this.audio.volume = this.spotify.getVolume();
      this.audio.muted = this.spotify.getMute();
    }
    /**
     * Call periodically or on volume changes to keep HTMLAudioElement synced with Spotify's volume bar.
     */
    syncVolume() {
      this.syncVolumeFromSpotify();
    }
    /**
     * Called on Spicetify.Player "songchange".
     */
    async onSpotifySongChange(snap) {
      if (!snap || !snap.uri) {
        if (this.state.mode === "replacement") {
          this.stopToIdle();
        }
        this.setState({ currentSpotifyMeta: null, suggestions: [] });
        return;
      }
      const parsed = parseSpotifyTrackInput(snap.uri);
      const spotifyId = parsed?.id ?? null;
      const trackKey = this.makeTrackKey(snap);
      const meta = {
        spotifyTrackId: spotifyId,
        spotifyUri: parsed?.uri ?? snap.uri,
        title: snap.title || "",
        artist: snap.artist || "",
        durationMs: snap.durationMs
      };
      if (this.bypassedTrackKey && this.bypassedTrackKey !== trackKey) {
        this.bypassedTrackKey = null;
      }
      const suggestions = this.store.findSuggestionsForTrack(meta);
      if (this.state.mode === "library" && !snap.isPaused) {
        this.generationId++;
        this.stopAudioInternal();
        this.setState({
          mode: "idle",
          activeRecord: null,
          replacedSpotifyId: null,
          isLoading: false,
          isPlaying: false,
          currentTimeSec: 0,
          durationSec: 0,
          libraryQueue: [],
          libraryQueueIndex: -1
        });
      }
      this.setState({ currentSpotifyMeta: meta, suggestions });
      if (!spotifyId || snap.isLocal) {
        if (this.state.mode === "replacement") {
          this.stopToIdle();
        }
        this.lastHandledSpotifyKey = trackKey;
        return;
      }
      if (this.bypassedTrackKey === trackKey) {
        if (this.state.mode === "replacement") {
          this.stopToIdle();
        }
        this.lastHandledSpotifyKey = trackKey;
        return;
      }
      const replacement = this.store.findReplacementForSpotifyTrack(spotifyId);
      if (!replacement) {
        if (this.state.mode === "replacement") {
          this.stopToIdle();
        }
        this.lastHandledSpotifyKey = trackKey;
        return;
      }
      if (snap.isPaused && this.state.mode === "idle") {
        this.lastHandledSpotifyKey = trackKey;
        return;
      }
      if (this.state.mode === "replacement" && this.state.replacedSpotifyId === spotifyId && this.state.activeRecord?.id === replacement.id && (this.state.isPlaying || this.state.isLoading)) {
        this.lastHandledSpotifyKey = trackKey;
        return;
      }
      this.lastHandledSpotifyKey = trackKey;
      await this.startReplacement(replacement, spotifyId, trackKey);
    }
    /**
     * Called on Spicetify.Player "onplaypause".
     */
    onSpotifyPlayPause(snap) {
      if (!snap) return;
      if (snap.isPaused && Date.now() - this.lastSpotifyPauseIssuedAt < 350) {
        return;
      }
      if (this.state.mode === "idle" && !snap.isPaused && snap.uri && !snap.isLocal) {
        const parsed = parseSpotifyTrackInput(snap.uri);
        const trackKey = this.makeTrackKey(snap);
        if (parsed && this.bypassedTrackKey !== trackKey) {
          const replacement = this.store.findReplacementForSpotifyTrack(parsed.id);
          if (replacement) {
            this.lastHandledSpotifyKey = trackKey;
            void this.startReplacement(replacement, parsed.id, trackKey);
            return;
          }
        }
      }
      if (this.state.mode === "library" && !snap.isPaused) {
        this.stopToIdle();
        return;
      }
      if (this.state.mode === "replacement" && !snap.isPaused) {
        const parsed = parseSpotifyTrackInput(snap.uri);
        if (parsed?.id && parsed.id === this.state.replacedSpotifyId) {
          this.issueSpotifyPause();
          if (!this.state.isLoading) {
            this.togglePlay();
          }
        } else {
          this.stopToIdle();
        }
      }
    }
    async startReplacement(record, spotifyId, trackKey) {
      const gen = ++this.generationId;
      this.stopAudioInternal();
      this.issueSpotifyPause();
      this.syncVolumeFromSpotify();
      this.setState({
        mode: "replacement",
        activeRecord: record,
        replacedSpotifyId: spotifyId,
        isLoading: true,
        isPlaying: false,
        currentTimeSec: 0,
        durationSec: 0,
        error: null,
        libraryQueue: [],
        libraryQueueIndex: -1
      });
      try {
        const pref = this.store.getSettings().preferredAudioQuality;
        const resolved = await this.resolveSource(record, pref);
        if (gen !== this.generationId) {
          resolved.revoke();
          return;
        }
        this.activeRevoke = resolved.revoke;
        this.activeLoadedUrl = resolved.url;
        this.issueSpotifyPause();
        this.syncVolumeFromSpotify();
        await this.loadWithFallbacks(resolved, gen);
        if (gen !== this.generationId) {
          this.stopAudioInternal();
          return;
        }
        this.issueSpotifyPause();
        this.setState({
          isLoading: false,
          isPlaying: !this.audio.paused,
          durationSec: this.audio.duration,
          activeQuality: resolved.selectedQuality ?? null,
          error: null
        });
      } catch (err) {
        if (gen !== this.generationId) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.bypassedTrackKey = trackKey;
        this.handlePlaybackFailure(gen, msg);
      }
    }
    /**
     * Starts playing one or more tracks sequentially from the personal library.
     */
    async playLibraryTracks(queue, startIndex = 0) {
      if (queue.length === 0) return;
      const idx = Math.max(0, Math.min(startIndex, queue.length - 1));
      const record = queue[idx];
      const gen = ++this.generationId;
      this.stopAudioInternal();
      this.issueSpotifyPause();
      this.syncVolumeFromSpotify();
      this.setState({
        mode: "library",
        activeRecord: record,
        replacedSpotifyId: null,
        isLoading: true,
        isPlaying: false,
        currentTimeSec: 0,
        durationSec: 0,
        error: null,
        libraryQueue: [...queue],
        libraryQueueIndex: idx
      });
      try {
        const pref = this.store.getSettings().preferredAudioQuality;
        const resolved = await this.resolveSource(record, pref);
        if (gen !== this.generationId) {
          resolved.revoke();
          return;
        }
        this.activeRevoke = resolved.revoke;
        this.activeLoadedUrl = resolved.url;
        this.issueSpotifyPause();
        this.syncVolumeFromSpotify();
        await this.loadWithFallbacks(resolved, gen);
        if (gen !== this.generationId) {
          this.stopAudioInternal();
          return;
        }
        this.setState({
          isLoading: false,
          isPlaying: !this.audio.paused,
          durationSec: this.audio.duration,
          activeQuality: resolved.selectedQuality ?? null,
          error: null
        });
      } catch (err) {
        if (gen !== this.generationId) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.handlePlaybackFailure(gen, msg);
      }
    }
    async loadWithFallbacks(resolved, gen) {
      const urls = [resolved.url, ...resolved.fallbackUrls ?? []];
      let lastErr = null;
      for (let i = 0; i < urls.length; i++) {
        if (gen !== this.generationId) return;
        try {
          await this.audio.loadAndPlay(urls[i]);
          return;
        } catch (err) {
          lastErr = err;
          if (i + 1 < urls.length) {
            this.audio.stop();
          }
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error("\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044C \u0430\u0443\u0434\u0438\u043E\u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A.");
    }
    handlePlaybackFailure(gen, message) {
      if (gen !== this.generationId) return;
      const wasReplacement = this.state.mode === "replacement";
      const snap = this.spotify.getCurrentTrack();
      if (wasReplacement && snap) {
        this.bypassedTrackKey = this.makeTrackKey(snap);
      }
      this.stopAudioInternal();
      this.setState({
        mode: "idle",
        activeRecord: null,
        replacedSpotifyId: null,
        isLoading: false,
        isPlaying: false,
        currentTimeSec: 0,
        durationSec: 0,
        error: message
      });
      this.spotify.notify(`SpotifyLiberty: ${message}`, true);
      if (wasReplacement && this.store.getSettings().fallbackToSpotifyOnError) {
        this.spotify.play();
      }
    }
    handleAudioEnded() {
      const gen = this.generationId;
      if (this.state.mode === "replacement") {
        const repeat = this.spotify.getRepeat();
        if (repeat === 2) {
          this.audio.seek(0);
          this.audio.play().catch((err) => {
            this.handlePlaybackFailure(gen, err instanceof Error ? err.message : String(err));
          });
          return;
        }
        this.stopToIdle();
        this.spotify.next();
        return;
      }
      if (this.state.mode === "library") {
        const nextIdx = this.state.libraryQueueIndex + 1;
        if (nextIdx < this.state.libraryQueue.length) {
          void this.playLibraryTracks(this.state.libraryQueue, nextIdx);
        } else {
          this.setState({ isPlaying: false, currentTimeSec: this.state.durationSec });
        }
      }
    }
    handleStoreChanged() {
      if (this.state.mode !== "replacement" || !this.state.activeRecord || !this.state.replacedSpotifyId) return;
      const resolved = this.store.findReplacementForSpotifyTrack(this.state.replacedSpotifyId);
      if (!resolved) {
        this.disableCurrentReplacementAndResumeSpotify();
      } else {
        this.setState({ activeRecord: resolved });
      }
    }
    /**
     * Disables replacement for the currently playing track instance and resumes Spotify playback.
     */
    disableCurrentReplacementAndResumeSpotify() {
      const snap = this.spotify.getCurrentTrack();
      if (snap) {
        this.bypassedTrackKey = this.makeTrackKey(snap);
      }
      this.stopToIdle();
      this.spotify.play();
    }
    togglePlay() {
      if (this.state.mode === "idle") return;
      if (this.audio.paused) {
        this.issueSpotifyPause();
        this.syncVolumeFromSpotify();
        this.audio.play().catch((err) => {
          this.handlePlaybackFailure(this.generationId, err instanceof Error ? err.message : String(err));
        });
      } else {
        this.audio.pause();
      }
    }
    seek(seconds) {
      if (this.state.mode === "idle") return;
      this.audio.seek(seconds);
      this.setState({ currentTimeSec: this.audio.currentTime });
    }
    next() {
      if (this.state.mode === "library") {
        const nextIdx = this.state.libraryQueueIndex + 1;
        if (nextIdx < this.state.libraryQueue.length) {
          void this.playLibraryTracks(this.state.libraryQueue, nextIdx);
        }
        return;
      }
      if (this.state.mode === "replacement") {
        this.stopToIdle();
        this.spotify.next();
      }
    }
    previous() {
      if (this.state.mode === "library") {
        if (this.audio.currentTime > 3) {
          this.seek(0);
          return;
        }
        const prevIdx = this.state.libraryQueueIndex - 1;
        if (prevIdx >= 0) {
          void this.playLibraryTracks(this.state.libraryQueue, prevIdx);
        } else {
          this.seek(0);
        }
        return;
      }
      if (this.state.mode === "replacement") {
        if (this.audio.currentTime > 3) {
          this.seek(0);
          return;
        }
        this.stopToIdle();
        this.spotify.back();
      }
    }
    /**
     * Switches audio quality during active playback while preserving position and play/pause state.
     * Uses generationId guard to prevent double audio or stale loads.
     */
    async switchQuality(preference) {
      if (this.state.mode === "idle" || !this.state.activeRecord) return;
      const record = this.state.activeRecord;
      const resumeSec = this.audio.currentTime || this.state.currentTimeSec || 0;
      const wasPlaying = !this.audio.paused && this.state.isPlaying;
      const gen = ++this.generationId;
      try {
        const resolved = await this.resolveSource(record, preference);
        if (gen !== this.generationId) {
          resolved.revoke();
          return;
        }
        if (resolved.url === this.activeLoadedUrl) {
          resolved.revoke();
          this.setState({ activeQuality: resolved.selectedQuality ?? null });
          return;
        }
        this.stopAudioInternal();
        this.activeRevoke = resolved.revoke;
        this.activeLoadedUrl = resolved.url;
        this.issueSpotifyPause();
        this.syncVolumeFromSpotify();
        this.setState({ isLoading: true, activeQuality: resolved.selectedQuality ?? null });
        await this.loadWithFallbacks(resolved, gen);
        if (gen !== this.generationId) {
          this.stopAudioInternal();
          return;
        }
        if (resumeSec > 0.2) {
          this.audio.seek(resumeSec);
        }
        if (!wasPlaying) {
          this.audio.pause();
        }
        this.issueSpotifyPause();
        this.setState({
          isLoading: false,
          isPlaying: wasPlaying && !this.audio.paused,
          currentTimeSec: this.audio.currentTime,
          durationSec: this.audio.duration,
          activeQuality: resolved.selectedQuality ?? null,
          error: null
        });
      } catch (err) {
        if (gen !== this.generationId) return;
        const msg = err instanceof Error ? err.message : String(err);
        this.handlePlaybackFailure(gen, `\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u0435\u0440\u0435\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u044F \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u0430: ${msg}`);
      }
    }
    stopToIdle() {
      this.generationId++;
      this.activeLoadedUrl = null;
      this.stopAudioInternal();
      this.setState({
        mode: "idle",
        activeRecord: null,
        activeQuality: null,
        replacedSpotifyId: null,
        isLoading: false,
        isPlaying: false,
        currentTimeSec: 0,
        durationSec: 0,
        libraryQueue: [],
        libraryQueueIndex: -1
      });
    }
    clearError() {
      this.setState({ error: null });
    }
  };

  // src/spotify-liberty/sp-bridge.ts
  function readSpicetifyTrackSnapshot() {
    try {
      const data = Spicetify.Player?.data;
      const item = data?.item;
      if (!item || !item.uri) return null;
      const artists = Array.isArray(item.artists) ? item.artists.map((a) => a?.name).filter(Boolean).join(", ") : item.metadata?.artist_name || "";
      return {
        uri: item.uri,
        playbackId: data.playbackId ?? null,
        title: item.name || item.metadata?.title || "",
        artist: artists,
        durationMs: item.duration?.milliseconds ?? (Number(item.metadata?.duration) || void 0),
        isPaused: typeof data.isPaused === "boolean" ? data.isPaused : !Spicetify.Player.isPlaying(),
        isLocal: Boolean(item.isLocal || item.uri.startsWith("spotify:local:"))
      };
    } catch {
      return null;
    }
  }
  var SpicetifyBridge = class {
    getCurrentTrack() {
      return readSpicetifyTrackSnapshot();
    }
    pause() {
      try {
        Spicetify.Player?.pause();
      } catch {
      }
    }
    play() {
      try {
        Spicetify.Player?.play();
      } catch {
      }
    }
    next() {
      try {
        Spicetify.Player?.next();
      } catch {
      }
    }
    back() {
      try {
        Spicetify.Player?.back();
      } catch {
      }
    }
    getVolume() {
      try {
        const v = Spicetify.Player?.getVolume();
        if (typeof v === "number" && Number.isFinite(v)) {
          return Math.max(0, Math.min(1, v));
        }
      } catch {
      }
      return 1;
    }
    getMute() {
      try {
        return Boolean(Spicetify.Player?.getMute());
      } catch {
        return false;
      }
    }
    getRepeat() {
      try {
        const r = Spicetify.Player?.getRepeat();
        return typeof r === "number" ? r : 0;
      } catch {
        return 0;
      }
    }
    notify(message, isError = false) {
      try {
        Spicetify.showNotification(message, isError, isError ? 5e3 : 3e3);
      } catch {
        console.log("[SpotifyLiberty]", message);
      }
    }
  };
  function attachSpicetifyListeners(engine) {
    const onSongChange = () => {
      void engine.onSpotifySongChange(readSpicetifyTrackSnapshot());
    };
    const onPlayPause = () => {
      engine.onSpotifyPlayPause(readSpicetifyTrackSnapshot());
    };
    Spicetify.Player.addEventListener("songchange", onSongChange);
    Spicetify.Player.addEventListener("onplaypause", onPlayPause);
    const volumeTimer = window.setInterval(() => {
      const st = engine.getState();
      if (st.mode !== "idle") {
        engine.syncVolume();
        if (st.isPlaying || st.isLoading) {
          try {
            if (Spicetify.Player?.isPlaying()) {
              Spicetify.Player.pause();
            }
          } catch {
          }
        }
      }
    }, 200);
    const unsubEngine = engine.subscribe((st) => {
      if (typeof navigator === "undefined" || !navigator.mediaSession) return;
      if (st.mode === "idle" || !st.activeRecord) return;
      try {
        if (typeof MediaMetadata !== "undefined") {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: st.activeRecord.title,
            artist: st.activeRecord.artist || "SpotifyLiberty",
            album: st.activeRecord.version || (st.mode === "replacement" ? "\u0417\u0430\u043C\u0435\u043D\u0430 SpotifyLiberty" : "\u041B\u0438\u0447\u043D\u0430\u044F \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0430"),
            artwork: st.activeRecord.coverUrl ? [{ src: st.activeRecord.coverUrl, sizes: "512x512" }] : []
          });
        }
        navigator.mediaSession.playbackState = st.isPlaying ? "playing" : "paused";
        navigator.mediaSession.setActionHandler("play", () => {
          if (!engine.getState().isPlaying) engine.togglePlay();
        });
        navigator.mediaSession.setActionHandler("pause", () => {
          if (engine.getState().isPlaying) engine.togglePlay();
        });
        navigator.mediaSession.setActionHandler("nexttrack", () => engine.next());
        navigator.mediaSession.setActionHandler("previoustrack", () => engine.previous());
        navigator.mediaSession.setActionHandler("seekto", (details) => {
          if (typeof details.seekTime === "number") {
            engine.seek(details.seekTime);
          }
        });
      } catch {
      }
    });
    const initial = readSpicetifyTrackSnapshot();
    if (initial && !initial.isPaused) {
      void engine.onSpotifySongChange(initial);
    }
    return () => {
      Spicetify.Player.removeEventListener("songchange", onSongChange);
      Spicetify.Player.removeEventListener("onplaypause", onPlayPause);
      window.clearInterval(volumeTimer);
      unsubEngine();
    };
  }

  // src/spotify-liberty/ui/appearance-manager.ts
  var FONT_LINK_ID = "spotify-liberty-google-font";
  var THEME_STYLE_ID = "spotify-liberty-appearance-vars";
  var FONT_DB_NAME = "SpotifyLibertyFontDB";
  var FONT_STORE = "custom_fonts";
  var FONT_PRESETS = [
    {
      id: "default",
      label: "\u0421\u0442\u0430\u043D\u0434\u0430\u0440\u0442\u043D\u044B\u0439 Spotify",
      cssFamily: "",
      googleSpec: null,
      supportedWeights: [400, 500, 600, 700],
      cyrillic: "full",
      licenseNote: "\u0412\u0441\u0442\u0440\u043E\u0435\u043D\u043D\u044B\u0439 \u0448\u0440\u0438\u0444\u0442 Spotify Mix UI"
    },
    {
      id: "unbounded",
      label: "Unbounded",
      cssFamily: '"Unbounded"',
      googleSpec: "Unbounded:wght@300;400;500;600;700",
      supportedWeights: [300, 400, 500, 600, 700],
      cyrillic: "full",
      licenseNote: "Google Fonts \u2022 SIL OFL 1.1 \u2022 \u041F\u043E\u043B\u043D\u0430\u044F \u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u0430"
    },
    {
      id: "google-sans-flex",
      label: "Google Sans Flex",
      cssFamily: '"Google Sans Flex"',
      googleSpec: "Google+Sans+Flex:wght@300;400;500;600;700",
      supportedWeights: [300, 400, 500, 600, 700],
      cyrillic: "full",
      licenseNote: "Google Fonts \u2022 Open Font License \u2022 \u041A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u0430 \u0438 \u043B\u0430\u0442\u0438\u043D\u0438\u0446\u0430"
    },
    {
      id: "rubik",
      label: "Rubik",
      cssFamily: '"Rubik"',
      googleSpec: "Rubik:wght@300;400;500;600;700",
      supportedWeights: [300, 400, 500, 600, 700],
      cyrillic: "full",
      licenseNote: "Google Fonts \u2022 SIL OFL 1.1 \u2022 \u041F\u043E\u043B\u043D\u0430\u044F \u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u0430"
    },
    {
      id: "inter",
      label: "Inter",
      cssFamily: '"Inter"',
      googleSpec: "Inter:wght@300;400;500;600;700",
      supportedWeights: [300, 400, 500, 600, 700],
      cyrillic: "full",
      licenseNote: "Google Fonts \u2022 SIL OFL 1.1 \u2022 \u041F\u043E\u043B\u043D\u0430\u044F \u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u0430"
    },
    {
      id: "lato",
      label: "Lato",
      cssFamily: '"Lato"',
      googleSpec: "Lato:wght@300;400;700",
      supportedWeights: [300, 400, 700],
      cyrillic: "fallback",
      licenseNote: "Google Fonts \u2022 SIL OFL 1.1 \u2022 \u041B\u0430\u0442\u0438\u043D\u0438\u0446\u0430/\u0446\u0438\u0444\u0440\u044B (\u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u0430 \u0447\u0435\u0440\u0435\u0437 \u0441\u0438\u0441\u0442\u0435\u043C\u043D\u044B\u0439 \u0440\u0435\u0437\u0435\u0440\u0432)"
    },
    {
      id: "minecraft-pixel",
      label: "Minecraft (\u043F\u0438\u043A\u0441\u0435\u043B\u044C\u043D\u044B\u0439 Press Start 2P)",
      cssFamily: '"Press Start 2P"',
      googleSpec: "Press+Start+2P",
      supportedWeights: [400],
      cyrillic: "full",
      licenseNote: "SIL OFL 1.1 (\u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u0430) \u2022 \u041E\u0440\u0438\u0433\u0438\u043D\u0430\u043B\u044C\u043D\u044B\u0439 \u0448\u0440\u0438\u0444\u0442 Mojang Minecraft \u043D\u0435\u0441\u0432\u043E\u0431\u043E\u0434\u0435\u043D \u2014 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u0435 \u0441\u0432\u043E\u0439 .ttf/.woff2 \u043D\u0438\u0436\u0435 \u043F\u0440\u0438 \u043D\u0435\u043E\u0431\u0445\u043E\u0434\u0438\u043C\u043E\u0441\u0442\u0438"
    },
    {
      id: "jetbrains-mono",
      label: "JetBrains Mono",
      cssFamily: '"JetBrains Mono"',
      googleSpec: "JetBrains+Mono:wght@300;400;500;600;700",
      supportedWeights: [300, 400, 500, 600, 700],
      cyrillic: "full",
      licenseNote: "Google Fonts \u2022 SIL OFL 1.1 \u2022 \u041F\u043E\u043B\u043D\u0430\u044F \u043A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u0430"
    }
  ];
  var THEME_PRESETS = [
    {
      id: "spotify-default",
      label: "Spotify \u0421\u0442\u0430\u043D\u0434\u0430\u0440\u0442",
      palette: { bg: "#121212", surface: "#181818", text: "#ffffff", subtext: "#b3b3b3", accent: "#1db954" }
    },
    {
      id: "amoled-dark",
      label: "AMOLED \u0427\u0451\u0440\u043D\u0430\u044F",
      palette: { bg: "#000000", surface: "#0e0e10", text: "#ffffff", subtext: "#a1a1aa", accent: "#22c55e" }
    },
    {
      id: "midnight-blue",
      label: "\u041F\u043E\u043B\u0443\u043D\u043E\u0447\u043D\u044B\u0439 \u0441\u0438\u043D\u0438\u0439",
      palette: { bg: "#0b1220", surface: "#131e33", text: "#f1f5f9", subtext: "#94a3b8", accent: "#38bdf8" }
    },
    {
      id: "graphite",
      label: "\u0413\u0440\u0430\u0444\u0438\u0442",
      palette: { bg: "#1a1c20", surface: "#24272e", text: "#f3f4f6", subtext: "#9ca3af", accent: "#a78bfa" }
    },
    {
      id: "warm-charcoal",
      label: "\u0422\u0451\u043F\u043B\u044B\u0439 \u0443\u0433\u043E\u043B\u044C",
      palette: { bg: "#181311", surface: "#241d19", text: "#faf5f0", subtext: "#c2ab9b", accent: "#f59e0b" }
    },
    {
      id: "light",
      label: "\u0421\u0432\u0435\u0442\u043B\u0430\u044F",
      palette: { bg: "#f4f5f7", surface: "#ffffff", text: "#111827", subtext: "#4b5563", accent: "#15803d" }
    }
  ];
  var ACCENT_SWATCHES = [
    "#1db954",
    "#38bdf8",
    "#8b5cf6",
    "#f43f5e",
    "#f59e0b",
    "#14b8a6",
    "#ec4899",
    "#ef4444"
  ];
  function isValidHexColor(hex) {
    return /^#[0-9a-fA-F]{6}$/.test((hex || "").trim());
  }
  function hexToRgb(hex) {
    const clean = hex.replace("#", "");
    if (clean.length !== 6) return [29, 185, 84];
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16)
    ];
  }
  function relativeLuminance([r, g, b]) {
    const f = (c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  }
  function computeContrastRatio(hexA, hexB) {
    const l1 = relativeLuminance(hexToRgb(hexA));
    const l2 = relativeLuminance(hexToRgb(hexB));
    const lighter = Math.max(l1, l2);
    const darker = Math.min(l1, l2);
    return Math.round((lighter + 0.05) / (darker + 0.05) * 100) / 100;
  }
  function pickReadableForeground(bgHex) {
    const whiteRatio = computeContrastRatio(bgHex, "#ffffff");
    const blackRatio = computeContrastRatio(bgHex, "#000000");
    return blackRatio >= whiteRatio ? "#000000" : "#ffffff";
  }
  function adjustHexBrightness(hex, delta) {
    const [r, g, b] = hexToRgb(hex);
    const clampByte = (v) => Math.max(0, Math.min(255, Math.round(v)));
    const toHex = (v) => clampByte(v).toString(16).padStart(2, "0");
    return `#${toHex(r + delta)}${toHex(g + delta)}${toHex(b + delta)}`;
  }
  var fontDbPromise = null;
  function openFontDb() {
    if (!fontDbPromise) {
      fontDbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(FONT_DB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(FONT_STORE)) {
            req.result.createObjectStore(FONT_STORE, { keyPath: "key" });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return fontDbPromise;
  }
  async function importCustomFontFile() {
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".woff2,.woff,.ttf,font/woff2,font/woff,font/ttf";
      input.style.display = "none";
      document.body.appendChild(input);
      input.addEventListener("cancel", () => {
        input.remove();
        resolve(null);
      });
      input.addEventListener("change", async () => {
        const file = input.files?.[0];
        input.remove();
        if (!file) {
          resolve(null);
          return;
        }
        const ext = file.name.split(".").pop()?.toLowerCase() || "";
        if (!["woff2", "woff", "ttf"].includes(ext)) {
          resolve(null);
          return;
        }
        try {
          const buf = await file.arrayBuffer();
          const key = `font_${Date.now().toString(36)}`;
          const name = file.name.replace(/\.[^.]+$/, "").trim() || "CustomFont";
          const db = await openFontDb();
          await new Promise((res, rej) => {
            const tx = db.transaction(FONT_STORE, "readwrite");
            tx.objectStore(FONT_STORE).put({ key, name, buffer: buf });
            tx.oncomplete = () => res();
            tx.onerror = () => rej(tx.error);
          });
          await registerCustomFontFace(key);
          resolve({ key, name });
        } catch {
          resolve(null);
        }
      });
      input.click();
    });
  }
  async function registerCustomFontFace(key) {
    try {
      const db = await openFontDb();
      const rec = await new Promise((res, rej) => {
        const tx = db.transaction(FONT_STORE, "readonly");
        const req = tx.objectStore(FONT_STORE).get(key);
        req.onsuccess = () => res(req.result ?? null);
        req.onerror = () => rej(req.error);
      });
      if (!rec?.buffer || typeof FontFace === "undefined") return false;
      const face = new FontFace("SpotifyLibertyCustomFont", rec.buffer);
      await face.load();
      document.fonts.add(face);
      return true;
    } catch {
      return false;
    }
  }
  function getPresetById(id) {
    return FONT_PRESETS.find((f) => f.id === id);
  }
  var AppearanceManager = class {
    loadedCustomKey = null;
    async apply(settings) {
      if (typeof document === "undefined") return;
      const noTransitions = settings.disableAllEffects || !settings.smoothTransitions;
      const noBlur = settings.disableAllEffects || !settings.backdropBlur;
      document.body.classList.toggle("sl-no-transitions", noTransitions);
      document.body.classList.toggle("sl-no-blur", noBlur);
      let activeFontStack = "";
      const existingLink = document.getElementById(FONT_LINK_ID);
      if (settings.fontPreset === "custom" && settings.customFontKey) {
        if (this.loadedCustomKey !== settings.customFontKey) {
          await registerCustomFontFace(settings.customFontKey);
          this.loadedCustomKey = settings.customFontKey;
        }
        activeFontStack = '"SpotifyLibertyCustomFont", "Spotify Mix UI", system-ui, sans-serif';
        existingLink?.remove();
      } else {
        const preset = getPresetById(settings.fontPreset);
        if (preset?.googleSpec) {
          const href = `https://fonts.googleapis.com/css2?family=${preset.googleSpec}&display=swap`;
          if (!existingLink || existingLink.href !== href) {
            existingLink?.remove();
            const link = document.createElement("link");
            link.id = FONT_LINK_ID;
            link.rel = "stylesheet";
            link.href = href;
            document.head.appendChild(link);
          }
          activeFontStack = `${preset.cssFamily}, "Spotify Mix UI", system-ui, -apple-system, sans-serif`;
        } else {
          existingLink?.remove();
        }
      }
      const isDefaultSpotify = settings.themePreset === "spotify-default" && settings.palette.bg.toLowerCase() === "#121212" && settings.palette.surface.toLowerCase() === "#181818" && settings.palette.text.toLowerCase() === "#ffffff" && settings.palette.subtext.toLowerCase() === "#b3b3b3" && settings.palette.accent.toLowerCase() === "#1db954";
      let styleEl = document.getElementById(THEME_STYLE_ID);
      if (isDefaultSpotify && !activeFontStack && settings.fontSizePx === 14 && settings.fontWeight === 400) {
        styleEl?.remove();
        return;
      }
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = THEME_STYLE_ID;
        document.head.appendChild(styleEl);
      }
      const p = settings.palette;
      const accentHover = adjustHexBrightness(p.accent, 18);
      const accentFg = pickReadableForeground(p.accent);
      const [ar, ag, ab] = hexToRgb(p.accent);
      const [br, bg, bb] = hexToRgb(p.bg);
      const [sr, sg, sb] = hexToRgb(p.surface);
      const [tr, tg, tb] = hexToRgb(p.text);
      const fontCss = activeFontStack ? `
      :root {
        --sl-font-family: ${activeFontStack};
        --encore-body-font-stack: ${activeFontStack};
        --encore-title-font-stack: ${activeFontStack};
        --font-family: ${activeFontStack};
      }
      body, .sl-overlay, .sl-lyrics-container {
        font-family: var(--sl-font-family);
        font-size: ${settings.fontSizePx}px;
        font-weight: ${settings.fontWeight};
      }
      /* Preserve Spotify SVG icons & icon classes untouched */
      svg, [class*="icon"], [data-encore-id="icon"] {
        font-family: initial;
      }
    ` : `
      .sl-overlay, .sl-lyrics-container {
        font-size: ${settings.fontSizePx}px;
        font-weight: ${settings.fontWeight};
      }
    `;
      const paletteCss = isDefaultSpotify ? `
      :root {
        --sl-bg: ${p.bg};
        --sl-surface: ${p.surface};
        --sl-text: ${p.text};
        --sl-subtext: ${p.subtext};
        --sl-accent: ${p.accent};
        --sl-accent-hover: ${accentHover};
        --sl-accent-fg: ${accentFg};
      }
    ` : `
      :root, .encore-dark-theme, .encore-layout-themes {
        --sl-bg: ${p.bg};
        --sl-surface: ${p.surface};
        --sl-text: ${p.text};
        --sl-subtext: ${p.subtext};
        --sl-accent: ${p.accent};
        --sl-accent-hover: ${accentHover};
        --sl-accent-fg: ${accentFg};
        --spice-main: ${p.bg} !important;
        --spice-rgb-main: ${br}, ${bg}, ${bb} !important;
        --spice-card: ${p.surface} !important;
        --spice-rgb-card: ${sr}, ${sg}, ${sb} !important;
        --spice-sidebar: ${p.bg} !important;
        --spice-player: ${p.surface} !important;
        --spice-text: ${p.text} !important;
        --spice-rgb-text: ${tr}, ${tg}, ${tb} !important;
        --spice-subtext: ${p.subtext} !important;
        --spice-button: ${p.accent} !important;
        --spice-button-active: ${accentHover} !important;
        --spice-tab-active: ${p.surface} !important;
        --background-base: ${p.bg} !important;
        --background-elevated-base: ${p.surface} !important;
        --text-base: ${p.text} !important;
        --text-subdued: ${p.subtext} !important;
        --text-bright-accent: ${p.accent} !important;
        --essential-bright-accent: ${p.accent} !important;
        --progress-bar-active-fg-color: ${p.accent} !important;
      }
      .encore-bright-accent-set {
        --background-base: ${p.accent} !important;
        --background-highlight: ${accentHover} !important;
        --background-press: ${p.accent} !important;
        --text-base: ${accentFg} !important;
      }
      .x-progressBar-fillColor {
        background-color: ${p.accent} !important;
      }
      ::selection {
        background: rgba(${ar}, ${ag}, ${ab}, 0.35);
        color: ${p.text};
      }
    `;
      styleEl.textContent = `${paletteCss}
${fontCss}`;
    }
    destroy() {
      document.getElementById(FONT_LINK_ID)?.remove();
      document.getElementById(THEME_STYLE_ID)?.remove();
      document.body.classList.remove("sl-no-transitions", "sl-no-blur");
    }
  };

  // src/spotify-liberty/ui/effects-manager.ts
  var CANVAS_ID = "spotify-liberty-snow-canvas";
  var EffectsManager = class {
    canvas = null;
    ctx = null;
    flakes = [];
    rafId = null;
    lastTs = 0;
    currentSnow = null;
    active = false;
    onResize = () => this.resizeCanvas();
    onVisibility = () => this.handleVisibility();
    constructor() {
      if (typeof window !== "undefined") {
        window.addEventListener("resize", this.onResize, { passive: true });
        document.addEventListener("visibilitychange", this.onVisibility);
      }
    }
    isSnowRunning() {
      return this.active && this.rafId !== null;
    }
    apply(appearance) {
      const reducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const shouldRun = appearance.snow.enabled && !appearance.disableAllEffects && !reducedMotion;
      if (!shouldRun) {
        this.stopSnow();
        return;
      }
      this.currentSnow = { ...appearance.snow };
      this.startSnow();
    }
    startSnow() {
      if (!this.currentSnow || typeof document === "undefined") return;
      if (!this.canvas) {
        const c = document.createElement("canvas");
        c.id = CANVAS_ID;
        c.setAttribute("aria-hidden", "true");
        c.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:9000;";
        document.body.appendChild(c);
        this.canvas = c;
        this.ctx = c.getContext("2d");
        this.resizeCanvas();
      }
      this.syncFlakeCount();
      this.active = true;
      if (!document.hidden && this.rafId === null) {
        this.lastTs = performance.now();
        this.rafId = requestAnimationFrame((ts) => this.tick(ts));
      }
    }
    stopSnow() {
      this.active = false;
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.canvas?.remove();
      this.canvas = null;
      this.ctx = null;
      this.flakes = [];
    }
    handleVisibility() {
      if (!this.active) return;
      if (document.hidden) {
        if (this.rafId !== null) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
      } else if (this.rafId === null) {
        this.lastTs = performance.now();
        this.rafId = requestAnimationFrame((ts) => this.tick(ts));
      }
    }
    resizeCanvas() {
      if (!this.canvas) return;
      this.canvas.width = window.innerWidth;
      this.canvas.height = window.innerHeight;
    }
    syncFlakeCount() {
      if (!this.currentSnow || !this.canvas) return;
      const target = Math.max(5, Math.min(180, Math.round(this.currentSnow.intensity)));
      const w = this.canvas.width || window.innerWidth || 1280;
      const h = this.canvas.height || window.innerHeight || 720;
      while (this.flakes.length < target) {
        this.flakes.push(this.createFlake(w, Math.random() * h));
      }
      if (this.flakes.length > target) {
        this.flakes.length = target;
      }
    }
    createFlake(w, y) {
      const baseSize = this.currentSnow?.size ?? 3;
      const baseSpeed = this.currentSnow?.speed ?? 1;
      const r = Math.max(1, baseSize * (0.55 + Math.random() * 0.9));
      return {
        x: Math.random() * w,
        y,
        r,
        vy: (26 + Math.random() * 44) * baseSpeed,
        vx: (Math.random() - 0.5) * 18 * baseSpeed,
        alpha: 0.4 + Math.random() * 0.6,
        phase: Math.random() * Math.PI * 2
      };
    }
    tick(now) {
      if (!this.active || !this.ctx || !this.canvas || !this.currentSnow) {
        this.rafId = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(1e-3, (now - this.lastTs) / 1e3));
      this.lastTs = now;
      const w = this.canvas.width;
      const h = this.canvas.height;
      const globalOpacity = Math.max(0.05, Math.min(1, this.currentSnow.opacity));
      const speedMul = this.currentSnow.speed;
      this.ctx.clearRect(0, 0, w, h);
      for (const f of this.flakes) {
        f.phase += dt * 1.4;
        f.y += f.vy * dt * (speedMul > 0 ? 1 : 0.1);
        f.x += (f.vx + Math.sin(f.phase) * 14) * dt;
        if (f.y - f.r > h) {
          f.y = -f.r;
          f.x = Math.random() * w;
        } else if (f.x < -f.r) {
          f.x = w + f.r;
        } else if (f.x > w + f.r) {
          f.x = -f.r;
        }
        this.ctx.beginPath();
        this.ctx.fillStyle = `rgba(255, 255, 255, ${(f.alpha * globalOpacity).toFixed(3)})`;
        this.ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        this.ctx.fill();
      }
      this.rafId = requestAnimationFrame((ts) => this.tick(ts));
    }
    destroy() {
      this.stopSnow();
      if (typeof window !== "undefined") {
        window.removeEventListener("resize", this.onResize);
        document.removeEventListener("visibilitychange", this.onVisibility);
      }
    }
  };

  // src/liberty-db/lyrics.ts
  var LRC_TIMESTAMP_REGEX = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  var LRC_OFFSET_REGEX = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
  function parseLrcText(raw, extraOffsetMs = 0, providerLabel = "LRC") {
    const rawLines = (raw || "").replace(/\r\n/g, "\n").split("\n");
    let lrcOffsetMs = 0;
    const synced = [];
    const plain = [];
    for (const line of rawLines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const offsetMatch = trimmed.match(LRC_OFFSET_REGEX);
      if (offsetMatch) {
        lrcOffsetMs = Number(offsetMatch[1]) || 0;
        continue;
      }
      if (/^\[(ar|ti|al|au|by|re|ve|length):/i.test(trimmed)) {
        continue;
      }
      const timestamps = [];
      LRC_TIMESTAMP_REGEX.lastIndex = 0;
      let m;
      while ((m = LRC_TIMESTAMP_REGEX.exec(trimmed)) !== null) {
        const mins = Number(m[1]);
        const secs = Number(m[2]);
        const fracRaw = m[3] || "0";
        const fracMs = fracRaw.length === 1 ? Number(fracRaw) * 100 : fracRaw.length === 2 ? Number(fracRaw) * 10 : Number(fracRaw.slice(0, 3));
        timestamps.push(mins * 6e4 + secs * 1e3 + fracMs);
      }
      const text = trimmed.replace(LRC_TIMESTAMP_REGEX, "").trim();
      if (timestamps.length > 0) {
        for (const ts of timestamps) {
          synced.push({ startTimeMs: ts, words: text || "\u266A" });
        }
      } else if (text) {
        plain.push({ startTimeMs: null, words: text });
      }
    }
    if (synced.length > 0) {
      synced.sort((a, b) => (a.startTimeMs ?? 0) - (b.startTimeMs ?? 0));
      return {
        syncType: "LINE_SYNCED",
        lines: synced,
        providerLabel,
        offsetMs: lrcOffsetMs + extraOffsetMs
      };
    }
    return {
      syncType: "UNSYNCED",
      lines: plain,
      providerLabel,
      offsetMs: 0
    };
  }
  function parseJsonLyrics(raw, extraOffsetMs = 0, providerLabel = "Spotify") {
    if (!raw || typeof raw !== "object") return null;
    const obj = raw;
    const root = obj.lyrics && typeof obj.lyrics === "object" ? obj.lyrics : obj;
    const rawLines = Array.isArray(root.lines) ? root.lines : null;
    if (!rawLines || rawLines.length === 0) return null;
    const isSynced = root.syncType === "LINE_SYNCED";
    const lines = [];
    let hasValidTimes = false;
    for (const item of rawLines) {
      if (!item || typeof item !== "object") continue;
      const rec = item;
      const words = typeof rec.words === "string" ? rec.words : typeof rec.text === "string" ? rec.text : "";
      const rawMs = rec.startTimeMs ?? rec.start;
      const ms = rawMs !== void 0 && rawMs !== null && rawMs !== "" ? Number(rawMs) : NaN;
      if (isSynced && Number.isFinite(ms) && ms >= 0) {
        hasValidTimes = true;
        lines.push({ startTimeMs: ms, words });
      } else {
        lines.push({ startTimeMs: null, words });
      }
    }
    if (lines.length === 0) return null;
    return {
      syncType: isSynced && hasValidTimes ? "LINE_SYNCED" : "UNSYNCED",
      lines,
      providerLabel,
      offsetMs: isSynced && hasValidTimes ? extraOffsetMs : 0
    };
  }
  function findActiveLyricIndex(doc, positionMs) {
    if (!doc || doc.syncType !== "LINE_SYNCED" || doc.lines.length === 0) return -1;
    const effectiveMs = positionMs + doc.offsetMs;
    let active = -1;
    for (let i = 0; i < doc.lines.length; i++) {
      const start = doc.lines[i].startTimeMs;
      if (start === null) continue;
      if (effectiveMs >= start) {
        active = i;
      } else {
        break;
      }
    }
    return active;
  }
  async function resolveLyricsForTrack(params) {
    const baseOffset = (params.globalOffsetMs ?? 0) + (params.customLyrics?.offsetMs ?? 0);
    if (params.customLyrics?.inlineText && params.customLyrics.inlineText.trim()) {
      const fmt = params.customLyrics.format || "lrc";
      if (fmt === "text") {
        return {
          syncType: "UNSYNCED",
          lines: params.customLyrics.inlineText.split(/\r?\n/).map((w) => w.trim()).filter(Boolean).map((words) => ({ startTimeMs: null, words })),
          providerLabel: "SpotifyLiberty (\u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0439 \u0442\u0435\u043A\u0441\u0442)",
          offsetMs: 0
        };
      }
      return parseLrcText(params.customLyrics.inlineText, baseOffset, "SpotifyLiberty (\u0441\u0438\u043D\u0445\u0440. \u0441 \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B\u043E\u043C)");
    }
    if (params.customLyrics?.url) {
      try {
        const resp = await fetch(params.customLyrics.url);
        if (resp.ok) {
          const fmt = params.customLyrics.format || (params.customLyrics.url.endsWith(".json") ? "json" : "lrc");
          if (fmt === "json") {
            const parsed = parseJsonLyrics(await resp.json(), baseOffset, "SpotifyLibertyDB (\u0441\u0438\u043D\u0445\u0440. \u0441 \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B\u043E\u043C)");
            if (parsed) return parsed;
          } else {
            const text = await resp.text();
            if (fmt === "text") {
              return {
                syncType: "UNSYNCED",
                lines: text.split(/\r?\n/).map((w) => w.trim()).filter(Boolean).map((words) => ({ startTimeMs: null, words })),
                providerLabel: "SpotifyLibertyDB (\u0442\u0435\u043A\u0441\u0442 \u0431\u0435\u0437 \u0442\u0430\u0439\u043C\u043A\u043E\u0434\u043E\u0432)",
                offsetMs: 0
              };
            }
            return parseLrcText(text, baseOffset, "SpotifyLibertyDB (\u0441\u0438\u043D\u0445\u0440. \u0441 \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B\u043E\u043C)");
          }
        }
      } catch {
      }
    }
    let lrclibPlainFallback = null;
    if (params.title) {
      try {
        const q = encodeURIComponent(`${params.artist || ""} ${params.title}`.trim());
        const resp = await fetch(`https://lrclib.net/api/search?q=${q}`);
        if (resp.ok) {
          const items = await resp.json();
          if (Array.isArray(items) && items.length > 0) {
            const durSec = params.durationSec && params.durationSec > 0 ? params.durationSec : null;
            const matching = items.filter(
              (x) => !durSec || !x.duration || Math.abs(x.duration - durSec) <= 6
            );
            const syncedHit = matching.find((x) => x.syncedLyrics && x.syncedLyrics.trim().length > 20);
            if (syncedHit?.syncedLyrics) {
              return parseLrcText(syncedHit.syncedLyrics, baseOffset, "LRCLIB (\u0441\u0438\u043D\u0445\u0440. \u0441 \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B\u043E\u043C)");
            }
            const plainHit = matching.find((x) => x.plainLyrics && x.plainLyrics.trim().length > 20);
            if (plainHit?.plainLyrics) {
              lrclibPlainFallback = {
                syncType: "UNSYNCED",
                lines: plainHit.plainLyrics.split(/\r?\n/).map((w) => w.trim()).filter(Boolean).map((words) => ({ startTimeMs: null, words })),
                providerLabel: "LRCLIB (\u0431\u0435\u0437 \u0442\u0430\u0439\u043C\u043A\u043E\u0434\u043E\u0432)",
                offsetMs: 0
              };
            }
          }
        }
      } catch {
      }
    }
    if (params.spotifyTrackId && typeof Spicetify !== "undefined" && Spicetify.CosmosAsync) {
      try {
        const spResp = await Spicetify.CosmosAsync.get(
          `https://spclient.wg.spotify.com/color-lyrics/v2/track/${encodeURIComponent(params.spotifyTrackId)}?format=json&vocalRemoval=false&market=from_token`
        );
        const parsed = parseJsonLyrics(spResp, baseOffset, "Spotify (\u0441\u0438\u043D\u0445\u0440. \u0441 \u0437\u0430\u043C\u0435\u043D\u043E\u0439)");
        if (parsed && parsed.syncType === "LINE_SYNCED") {
          return parsed;
        }
        if (parsed && !lrclibPlainFallback) {
          return parsed;
        }
      } catch {
      }
    }
    return lrclibPlainFallback;
  }

  // src/spotify-liberty/ui/native-lyrics-bridge.ts
  var INJECTED_WRAPPER_ID = "sl-native-lyrics-overlay";
  var NativeLyricsBridge = class {
    engine;
    store;
    unsubEngine = null;
    unsubStore = null;
    observer = null;
    syncTimer = null;
    loadGen = 0;
    currentTrackKey = null;
    currentDoc = null;
    lastActiveIndex = -2;
    hiddenNativeSiblings = [];
    injectedEl = null;
    userScrollPauseUntil = 0;
    constructor(engine, store) {
      this.engine = engine;
      this.store = store;
      this.unsubEngine = this.engine.subscribe((st) => this.handleEngineState(st));
      this.unsubStore = this.store.subscribe(() => {
        const st = this.engine.getState();
        if (st.mode !== "idle") {
          this.applyGlobalOffset();
          this.syncHighlightAndScroll(st);
        }
      });
      this.observer = new MutationObserver(() => {
        const st = this.engine.getState();
        if (st.mode !== "idle" && this.store.getSettings().enableSyncedLyrics) {
          this.ensureMounted(st);
        }
      });
      this.observer.observe(document.body, { childList: true, subtree: true });
      this.syncTimer = window.setInterval(() => {
        const st = this.engine.getState();
        if (st.mode !== "idle" && this.store.getSettings().enableSyncedLyrics) {
          this.ensureMounted(st);
          this.syncHighlightAndScroll(st);
        }
      }, 100);
    }
    getActiveLyricsInfo() {
      return {
        loaded: this.currentDoc !== null,
        syncType: this.currentDoc?.syncType ?? null,
        provider: this.currentDoc?.providerLabel ?? null,
        lineCount: this.currentDoc?.lines.length ?? 0,
        activeLineIndex: this.lastActiveIndex,
        mountedInNativeView: Boolean(this.injectedEl && document.contains(this.injectedEl))
      };
    }
    applyGlobalOffset() {
      if (!this.currentDoc || this.currentDoc.syncType !== "LINE_SYNCED") return;
      const st = this.engine.getState();
      const trackOffset = st.activeRecord?.lyrics?.offsetMs ?? 0;
      const globalOffset = this.store.getSettings().lyricsOffsetMs || 0;
      this.currentDoc.offsetMs = trackOffset + globalOffset;
    }
    handleEngineState(st) {
      if (st.mode === "idle" || !st.activeRecord || !this.store.getSettings().enableSyncedLyrics) {
        this.currentTrackKey = null;
        this.currentDoc = null;
        this.lastActiveIndex = -2;
        this.unmountAndRestoreNative();
        return;
      }
      const trackKey = `${st.activeRecord.id}:${st.replacedSpotifyId || ""}`;
      if (trackKey !== this.currentTrackKey) {
        this.currentTrackKey = trackKey;
        this.currentDoc = null;
        this.lastActiveIndex = -2;
        void this.loadLyricsForActive(st);
      } else {
        this.ensureMounted(st);
        this.syncHighlightAndScroll(st);
      }
    }
    async loadLyricsForActive(st) {
      const rec = st.activeRecord;
      if (!rec) return;
      const gen = ++this.loadGen;
      const globalOffsetMs = this.store.getSettings().lyricsOffsetMs || 0;
      const doc = await resolveLyricsForTrack({
        spotifyTrackId: st.replacedSpotifyId ?? rec.spotifyTrackId,
        title: rec.title,
        artist: rec.artist,
        durationSec: st.durationSec > 0 ? st.durationSec : rec.durationMs ? rec.durationMs / 1e3 : null,
        customLyrics: rec.lyrics,
        globalOffsetMs
      });
      if (gen !== this.loadGen) return;
      if (this.engine.getState().mode === "idle") return;
      this.currentDoc = doc;
      this.lastActiveIndex = -2;
      this.rebuildInjectedList();
      this.ensureMounted(this.engine.getState());
      this.syncHighlightAndScroll(this.engine.getState());
    }
    findNativeLyricsHost() {
      const existingLine = document.querySelector(".lyrics-lyricsContent-text");
      if (existingLine) {
        const lineRow = existingLine.parentElement;
        const listContainer = lineRow?.parentElement;
        if (listContainer && listContainer.id !== INJECTED_WRAPPER_ID) {
          return listContainer;
        }
      }
      const contentWrapper = document.querySelector(
        '.lyrics-lyrics-contentWrapper, [data-testid="lyrics-page"], main [class*="lyrics-lyrics-container"]'
      );
      return contentWrapper;
    }
    ensureMounted(st) {
      if (!this.currentDoc || st.mode === "idle") return;
      if (this.injectedEl && document.contains(this.injectedEl)) return;
      const host = this.findNativeLyricsHost();
      if (!host) return;
      this.unmountAndRestoreNative();
      const siblings = Array.from(host.children).filter(
        (el) => el instanceof HTMLElement && el.id !== INJECTED_WRAPPER_ID
      );
      this.hiddenNativeSiblings = siblings;
      for (const sib of siblings) {
        sib.setAttribute("data-sl-prev-display", sib.style.display || "");
        sib.style.display = "none";
      }
      if (!this.injectedEl) {
        this.rebuildInjectedList();
      }
      if (this.injectedEl) {
        host.appendChild(this.injectedEl);
        this.lastActiveIndex = -2;
        this.syncHighlightAndScroll(st);
      }
    }
    rebuildInjectedList() {
      if (!this.currentDoc) {
        this.injectedEl?.remove();
        this.injectedEl = null;
        return;
      }
      const wrap = document.createElement("div");
      wrap.id = INJECTED_WRAPPER_ID;
      wrap.className = "sl-lyrics-container";
      wrap.setAttribute("role", "region");
      wrap.setAttribute("aria-label", "\u0422\u0435\u043A\u0441\u0442 \u043F\u0435\u0441\u043D\u0438 (\u0441\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u0441\u043E SpotifyLiberty)");
      wrap.addEventListener(
        "wheel",
        () => {
          this.userScrollPauseUntil = Date.now() + 3e3;
        },
        { passive: true }
      );
      const isSynced = this.currentDoc.syncType === "LINE_SYNCED";
      this.currentDoc.lines.forEach((line, idx) => {
        const row = document.createElement("div");
        row.className = isSynced ? "sl-lyric-line sl-lyric-upcoming" : "sl-lyric-line sl-lyric-unsynced";
        row.setAttribute("data-sl-lyric-idx", String(idx));
        row.setAttribute("dir", "auto");
        row.textContent = line.words || "\u266A";
        if (isSynced && line.startTimeMs !== null) {
          row.setAttribute("role", "button");
          row.setAttribute("tabindex", "0");
          const seekToLine = () => {
            const offset = this.currentDoc?.offsetMs ?? 0;
            const targetSec = Math.max(0, (line.startTimeMs - offset) / 1e3);
            this.userScrollPauseUntil = 0;
            this.engine.seek(targetSec);
            this.syncHighlightAndScroll(this.engine.getState());
          };
          row.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            seekToLine();
          });
          row.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              seekToLine();
            }
          });
        }
        wrap.appendChild(row);
      });
      const footer = document.createElement("div");
      footer.className = "sl-lyrics-footer";
      footer.textContent = isSynced ? `\u0422\u0435\u043A\u0441\u0442: ${this.currentDoc.providerLabel} \u2022 \u041D\u0430\u0436\u043C\u0438\u0442\u0435 \u043D\u0430 \u0441\u0442\u0440\u043E\u043A\u0443 \u0434\u043B\u044F \u043F\u0435\u0440\u0435\u0445\u043E\u0434\u0430` : `\u0422\u0435\u043A\u0441\u0442: ${this.currentDoc.providerLabel} \u2022 \u0411\u0435\u0437 \u0442\u0430\u0439\u043C\u043A\u043E\u0434\u043E\u0432`;
      wrap.appendChild(footer);
      if (this.injectedEl && this.injectedEl.parentElement) {
        this.injectedEl.parentElement.replaceChild(wrap, this.injectedEl);
      }
      this.injectedEl = wrap;
    }
    syncHighlightAndScroll(st) {
      if (!this.currentDoc || !this.injectedEl || this.currentDoc.syncType !== "LINE_SYNCED") return;
      const posMs = st.currentTimeSec * 1e3;
      const activeIdx = findActiveLyricIndex(this.currentDoc, posMs);
      if (activeIdx === this.lastActiveIndex) return;
      this.lastActiveIndex = activeIdx;
      const rows = this.injectedEl.querySelectorAll("[data-sl-lyric-idx]");
      let activeEl = null;
      rows.forEach((row, i) => {
        row.classList.remove("sl-lyric-passed", "sl-lyric-active", "sl-lyric-upcoming");
        if (activeIdx >= 0 && i < activeIdx) {
          row.classList.add("sl-lyric-passed");
        } else if (i === activeIdx) {
          row.classList.add("sl-lyric-active");
          activeEl = row;
        } else {
          row.classList.add("sl-lyric-upcoming");
        }
      });
      if (activeEl && document.visibilityState === "visible" && Date.now() >= this.userScrollPauseUntil) {
        const reducedMotion = this.store.getSettings().appearance.disableAllEffects || !this.store.getSettings().appearance.smoothTransitions || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
        activeEl.scrollIntoView({
          behavior: reducedMotion ? "auto" : "smooth",
          block: "center"
        });
      }
    }
    unmountAndRestoreNative() {
      if (this.injectedEl) {
        this.injectedEl.remove();
        this.injectedEl = null;
      }
      for (const sib of this.hiddenNativeSiblings) {
        if (document.contains(sib)) {
          const prev = sib.getAttribute("data-sl-prev-display") ?? "";
          sib.style.display = prev;
          sib.removeAttribute("data-sl-prev-display");
        }
      }
      this.hiddenNativeSiblings = [];
    }
    destroy() {
      this.unsubEngine?.();
      this.unsubStore?.();
      this.observer?.disconnect();
      if (this.syncTimer !== null) {
        window.clearInterval(this.syncTimer);
        this.syncTimer = null;
      }
      this.unmountAndRestoreNative();
    }
  };

  // src/spotify-liberty/ui/native-playbar-bridge.ts
  function formatTimeSec(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const total = Math.floor(sec);
    const mins = Math.floor(total / 60);
    const rem = total % 60;
    return `${mins}:${rem < 10 ? "0" : ""}${rem}`;
  }
  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }
  function setTextPreservingLeaf(el, text) {
    if (!el) return;
    const leaf = el.querySelector("span, a") ?? el;
    if (leaf.textContent !== text) {
      leaf.textContent = text;
    }
  }
  var NativePlaybarBridge = class {
    engine;
    unsub = null;
    rafTimer = null;
    dragging = false;
    dragRatio = 0;
    patchedProgress = false;
    patchedPlayBtn = false;
    savedNowPlaying = null;
    onDocClickCapture;
    onDocPointerDownCapture;
    onDocMouseDownCapture;
    onWinPointerMove;
    onWinPointerUp;
    onWinKeyDownCapture;
    onVolumeInteract;
    constructor(engine) {
      this.engine = engine;
      this.onDocClickCapture = (e) => this.handleClickCapture(e);
      this.onDocPointerDownCapture = (e) => this.handlePointerDownCapture(e);
      this.onDocMouseDownCapture = (e) => this.handleMouseDownCapture(e);
      this.onWinPointerMove = (e) => this.handlePointerMove(e);
      this.onWinPointerUp = (e) => this.handlePointerUp(e);
      this.onWinKeyDownCapture = (e) => this.handleKeyDownCapture(e);
      this.onVolumeInteract = (e) => this.handleVolumeInteract(e);
      document.addEventListener("click", this.onDocClickCapture, { capture: true });
      document.addEventListener("pointerdown", this.onDocPointerDownCapture, { capture: true });
      document.addEventListener("mousedown", this.onDocMouseDownCapture, { capture: true });
      window.addEventListener("pointermove", this.onWinPointerMove, { capture: true });
      window.addEventListener("pointerup", this.onWinPointerUp, { capture: true });
      window.addEventListener("keydown", this.onWinKeyDownCapture, { capture: true });
      document.addEventListener("input", this.onVolumeInteract, { capture: true, passive: true });
      document.addEventListener("pointerup", this.onVolumeInteract, { capture: true, passive: true });
      this.unsub = this.engine.subscribe((st) => this.syncDom(st));
      this.rafTimer = window.setInterval(() => {
        const st = this.engine.getState();
        if (st.mode !== "idle") {
          this.syncDom(st);
        }
      }, 120);
    }
    getProgressBarEl() {
      return document.querySelector('[data-testid="playback-progressbar"]');
    }
    getPlayPauseBtn() {
      return document.querySelector('[data-testid="control-button-playpause"]');
    }
    computeRatioFromClientX(bar, clientX) {
      const track = bar.querySelector(".x-progressBar-progressBarBg, .progress-bar") ?? bar;
      const rect = track.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return clamp((clientX - rect.left) / rect.width, 0, 1);
    }
    handleClickCapture(e) {
      const st = this.engine.getState();
      if (st.mode === "idle") return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      if (target.closest('[data-testid="control-button-playpause"]')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.engine.togglePlay();
        return;
      }
      if (target.closest('[data-testid="control-button-skip-forward"]')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.engine.next();
        return;
      }
      if (target.closest('[data-testid="control-button-skip-back"]')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.engine.previous();
        return;
      }
      const bar = target.closest('[data-testid="playback-progressbar"]');
      if (bar && st.durationSec > 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
        const ratio = this.computeRatioFromClientX(bar, e.clientX);
        this.engine.seek(ratio * st.durationSec);
        this.syncDom(this.engine.getState());
      }
    }
    handleMouseDownCapture(e) {
      const st = this.engine.getState();
      if (st.mode === "idle") return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      if (target.closest('[data-testid="playback-progressbar"]')) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }
    handlePointerDownCapture(e) {
      const st = this.engine.getState();
      if (st.mode === "idle" || st.durationSec <= 0) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      const bar = target.closest('[data-testid="playback-progressbar"]');
      if (!bar) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.dragging = true;
      this.dragRatio = this.computeRatioFromClientX(bar, e.clientX);
      this.applyProgressVisual(this.dragRatio * st.durationSec, st.durationSec);
    }
    handlePointerMove(e) {
      if (!this.dragging) return;
      const st = this.engine.getState();
      if (st.mode === "idle" || st.durationSec <= 0) {
        this.dragging = false;
        return;
      }
      const bar = this.getProgressBarEl();
      if (!bar) return;
      this.dragRatio = this.computeRatioFromClientX(bar, e.clientX);
      this.applyProgressVisual(this.dragRatio * st.durationSec, st.durationSec);
    }
    handlePointerUp(e) {
      if (!this.dragging) return;
      this.dragging = false;
      const st = this.engine.getState();
      if (st.mode === "idle" || st.durationSec <= 0) return;
      const bar = this.getProgressBarEl();
      const ratio = bar ? this.computeRatioFromClientX(bar, e.clientX) : this.dragRatio;
      this.engine.seek(ratio * st.durationSec);
      this.syncDom(this.engine.getState());
    }
    handleKeyDownCapture(e) {
      const st = this.engine.getState();
      if (st.mode === "idle") return;
      if (e.code !== "Space" && e.key !== " ") return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const active = document.activeElement;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || active instanceof HTMLSelectElement || active instanceof HTMLElement && active.isContentEditable) {
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
      this.engine.togglePlay();
    }
    handleVolumeInteract(e) {
      if (this.engine.getState().mode === "idle") return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target) return;
      if (target.closest(".volume-bar") || target.closest('[data-testid="volume-bar"]') || target.closest('[data-testid="volume-bar-toggle-mute-button"]')) {
        this.engine.syncVolume();
        setTimeout(() => this.engine.syncVolume(), 40);
      }
    }
    applyProgressVisual(currentSec, durationSec) {
      const pct = durationSec > 0 ? clamp(currentSec / durationSec * 100, 0, 100) : 0;
      const pctStr = `${pct.toFixed(2)}%`;
      const bar = this.getProgressBarEl();
      if (bar) {
        this.patchedProgress = true;
        bar.style.setProperty("--progress-bar-transform", pctStr);
        bar.style.setProperty("--progress-bar-duration", "0ms");
        const inner = bar.querySelector(".progress-bar, [data-testid='progress-bar']");
        if (inner) {
          inner.style.setProperty("--progress-bar-transform", pctStr);
          inner.style.setProperty("--progress-bar-duration", "0ms");
        }
        const range = bar.querySelector('input[type="range"]');
        if (range) {
          range.max = String(Math.max(1, Math.round(durationSec * 1e3)));
          range.value = String(Math.round(currentSec * 1e3));
        }
      }
      const posEl = document.querySelector('[data-testid="playback-position"]');
      setTextPreservingLeaf(posEl, formatTimeSec(currentSec));
      if (durationSec > 0) {
        const durEl = document.querySelector('[data-testid="playback-duration"]');
        setTextPreservingLeaf(durEl, formatTimeSec(durationSec));
      }
    }
    syncPlayPauseVisual(isPlaying) {
      const btn = this.getPlayPauseBtn();
      if (!btn) return;
      this.patchedPlayBtn = true;
      const desiredLabel = isPlaying ? "\u041F\u0430\u0443\u0437\u0430" : "\u0412\u043E\u0441\u043F\u0440\u043E\u0438\u0437\u0432\u0435\u0441\u0442\u0438";
      if (btn.getAttribute("aria-label") !== desiredLabel) {
        btn.setAttribute("aria-label", desiredLabel);
      }
      const svg = btn.querySelector("svg");
      if (svg && typeof Spicetify !== "undefined" && Spicetify.SVGIcons) {
        const iconMarkup = isPlaying ? Spicetify.SVGIcons.pause : Spicetify.SVGIcons.play;
        if (iconMarkup && svg.getAttribute("data-sl-icon") !== (isPlaying ? "pause" : "play")) {
          svg.innerHTML = iconMarkup;
          svg.setAttribute("viewBox", "0 0 16 16");
          svg.setAttribute("data-sl-icon", isPlaying ? "pause" : "play");
        }
      }
    }
    mirrorLibraryNowPlaying(state) {
      if (state.mode !== "library" || !state.activeRecord) {
        this.restoreLibraryNowPlaying();
        return;
      }
      const rec = state.activeRecord;
      const titleEl = document.querySelector('[data-testid="context-item-info-title"]');
      const artistEl = document.querySelector(
        '[data-testid="now-playing-widget-v2-byline"], [data-testid="context-item-info-subtitles"]'
      );
      const coverEl = document.querySelector(
        'footer [data-testid="cover-art-image"], [data-testid="now-playing-widget"] [data-testid="cover-art-image"]'
      );
      if (!this.savedNowPlaying) {
        this.savedNowPlaying = {
          titleEl,
          titleText: titleEl?.textContent || "",
          artistEl,
          artistText: artistEl?.textContent || "",
          coverEl,
          coverSrc: coverEl?.src || ""
        };
      }
      setTextPreservingLeaf(titleEl, rec.title + (rec.version ? ` (${rec.version})` : ""));
      setTextPreservingLeaf(artistEl, rec.artist || "\u041B\u0438\u0447\u043D\u0430\u044F \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0430 SpotifyLiberty");
      if (coverEl && rec.coverUrl && coverEl.src !== rec.coverUrl) {
        coverEl.src = rec.coverUrl;
      }
    }
    restoreLibraryNowPlaying() {
      if (!this.savedNowPlaying) return;
      const saved = this.savedNowPlaying;
      this.savedNowPlaying = null;
      if (saved.titleEl && saved.titleText) setTextPreservingLeaf(saved.titleEl, saved.titleText);
      if (saved.artistEl && saved.artistText) setTextPreservingLeaf(saved.artistEl, saved.artistText);
      if (saved.coverEl && saved.coverSrc) saved.coverEl.src = saved.coverSrc;
    }
    clearNativeOverrides() {
      this.dragging = false;
      this.restoreLibraryNowPlaying();
      if (this.patchedProgress) {
        this.patchedProgress = false;
        const bar = this.getProgressBarEl();
        if (bar) {
          bar.style.removeProperty("--progress-bar-transform");
          bar.style.removeProperty("--progress-bar-duration");
          const inner = bar.querySelector(".progress-bar, [data-testid='progress-bar']");
          if (inner) {
            inner.style.removeProperty("--progress-bar-transform");
            inner.style.removeProperty("--progress-bar-duration");
          }
        }
      }
      if (this.patchedPlayBtn) {
        this.patchedPlayBtn = false;
        const btn = this.getPlayPauseBtn();
        const svg = btn?.querySelector("svg");
        if (svg) {
          svg.removeAttribute("data-sl-icon");
        }
      }
    }
    syncDom(state) {
      if (state.mode === "idle") {
        this.clearNativeOverrides();
        return;
      }
      this.syncPlayPauseVisual(state.isPlaying);
      if (!this.dragging) {
        this.applyProgressVisual(state.currentTimeSec, state.durationSec);
      }
      this.mirrorLibraryNowPlaying(state);
    }
    destroy() {
      this.unsub?.();
      if (this.rafTimer !== null) {
        window.clearInterval(this.rafTimer);
        this.rafTimer = null;
      }
      this.clearNativeOverrides();
      document.removeEventListener("click", this.onDocClickCapture, { capture: true });
      document.removeEventListener("pointerdown", this.onDocPointerDownCapture, { capture: true });
      document.removeEventListener("mousedown", this.onDocMouseDownCapture, { capture: true });
      window.removeEventListener("pointermove", this.onWinPointerMove, { capture: true });
      window.removeEventListener("pointerup", this.onWinPointerUp, { capture: true });
      window.removeEventListener("keydown", this.onWinKeyDownCapture, { capture: true });
      document.removeEventListener("input", this.onVolumeInteract, { capture: true });
      document.removeEventListener("pointerup", this.onVolumeInteract, { capture: true });
    }
  };

  // src/liberty-db/spotify-verifier.ts
  var HARD_VERSION_TAGS = [
    "remix",
    "live",
    "acoustic",
    "instrumental",
    "slowed",
    "sped_up"
  ];
  var RateLimitError = class extends Error {
    retryAfterMs;
    constructor(message, retryAfterMs = 2e3) {
      super(message);
      this.name = "RateLimitError";
      this.retryAfterMs = retryAfterMs;
    }
  };
  function tokenJaccard2(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const setA = new Set(a.split(" ").filter(Boolean));
    const setB = new Set(b.split(" ").filter(Boolean));
    if (setA.size === 0 || setB.size === 0) return 0;
    let inter = 0;
    for (const tok of setA) {
      if (setB.has(tok)) inter++;
    }
    const union = setA.size + setB.size - inter;
    return union === 0 ? 0 : inter / union;
  }
  function computeArtistSimilarity(sourceArtists, spotifyArtists) {
    const sCanon = sourceArtists.map(normalizeArtistCanonical).filter(Boolean);
    const tCanon = spotifyArtists.map(normalizeArtistCanonical).filter(Boolean);
    if (sCanon.length === 0 || tCanon.length === 0) return 0;
    let matched = 0;
    for (const sa of sCanon) {
      let best = 0;
      for (const ta of tCanon) {
        if (sa === ta) {
          best = 1;
          break;
        }
        best = Math.max(best, tokenJaccard2(sa, ta));
      }
      matched += best;
    }
    let matchedRev = 0;
    for (const ta of tCanon) {
      let best = 0;
      for (const sa of sCanon) {
        if (ta === sa) {
          best = 1;
          break;
        }
        best = Math.max(best, tokenJaccard2(ta, sa));
      }
      matchedRev += best;
    }
    const recall = matched / sCanon.length;
    const precision = matchedRev / tCanon.length;
    return recall * 0.65 + precision * 0.35;
  }
  function evaluateSpotifyCandidate(source, candidate) {
    const srcBase = normalizeBaseTitle(source.title);
    const candBase = normalizeBaseTitle(candidate.title);
    const titleSim = tokenJaccard2(srcBase, candBase);
    const artistSim = computeArtistSimilarity(source.artists, candidate.artists);
    const srcTags = new Set(extractVersionTags(source.title, source.version, source.explicit));
    const candTags = new Set(extractVersionTags(candidate.title, null, candidate.explicit));
    const conflictingTags = [];
    for (const tag of HARD_VERSION_TAGS) {
      if (srcTags.has(tag) !== candTags.has(tag)) {
        conflictingTags.push(tag);
      }
    }
    const versionConflict = conflictingTags.length > 0;
    const remasterDiff = srcTags.has("remaster") !== candTags.has("remaster");
    const radioEditDiff = srcTags.has("radio_edit") !== candTags.has("radio_edit");
    const isReplacementVersionPair = !versionConflict && (srcTags.has("explicit") && !candTags.has("explicit") || candTags.has("clean") || source.explicit === true && candidate.explicit === false);
    const isrcMatch = Boolean(
      source.isrc && candidate.isrc && source.isrc.trim().toUpperCase() === candidate.isrc.trim().toUpperCase()
    );
    let durationDeltaSec = null;
    let durationBonus = 0;
    if (source.durationMs && candidate.durationMs && source.durationMs > 0 && candidate.durationMs > 0) {
      durationDeltaSec = Math.abs(source.durationMs - candidate.durationMs) / 1e3;
      if (durationDeltaSec <= 5) {
        durationBonus = 0.15;
      } else if (durationDeltaSec <= 15) {
        durationBonus = 0.05;
      } else if (durationDeltaSec > 30) {
        durationBonus = -0.25;
      }
    }
    let score = titleSim * 0.48 + artistSim * 0.37 + durationBonus;
    if (isrcMatch) {
      score = Math.min(1, score + 0.35);
    }
    if (versionConflict) {
      score = Math.max(0, score - 0.45);
    } else if (remasterDiff || radioEditDiff) {
      score = Math.max(0, score - 0.1);
    }
    score = Math.max(0, Math.min(1, Math.round(score * 1e3) / 1e3));
    const reasons = [];
    if (isrcMatch) reasons.push("\u0441\u043E\u0432\u043F\u0430\u0434\u0435\u043D\u0438\u0435 ISRC");
    if (titleSim >= 0.95) reasons.push("\u0442\u043E\u0447\u043D\u043E\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435");
    else if (titleSim >= 0.6) reasons.push("\u043F\u043E\u0445\u043E\u0436\u0435\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435");
    else reasons.push("\u0441\u043B\u0430\u0431\u043E\u0435 \u0441\u043E\u0432\u043F\u0430\u0434\u0435\u043D\u0438\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F");
    if (artistSim >= 0.85) reasons.push("\u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u0438 \u0441\u043E\u0432\u043F\u0430\u0434\u0430\u044E\u0442");
    else if (artistSim >= 0.4) reasons.push("\u0447\u0430\u0441\u0442\u0438\u0447\u043D\u043E\u0435 \u0441\u043E\u0432\u043F\u0430\u0434\u0435\u043D\u0438\u0435 \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u0435\u0439");
    else reasons.push("\u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u0438 \u043D\u0435 \u0441\u043E\u0432\u043F\u0430\u0434\u0430\u044E\u0442");
    if (durationDeltaSec !== null) {
      reasons.push(`\u0440\u0430\u0437\u043D\u0438\u0446\u0430 \u0434\u043B\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0441\u0442\u0438 ${Math.round(durationDeltaSec)} \u0441`);
    }
    if (versionConflict) {
      reasons.push(`\u043A\u043E\u043D\u0444\u043B\u0438\u043A\u0442 \u0432\u0435\u0440\u0441\u0438\u0439 (${conflictingTags.join(", ")})`);
    } else if (remasterDiff) {
      reasons.push("\u0440\u0430\u0437\u043B\u0438\u0447\u0438\u0435 remaster");
    } else if (radioEditDiff) {
      reasons.push("\u0440\u0430\u0437\u043B\u0438\u0447\u0438\u0435 radio edit");
    } else if (isReplacementVersionPair) {
      reasons.push("\u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B \u2192 clean/\u0446\u0435\u043D\u0437\u0443\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u0430\u044F \u0432\u0435\u0440\u0441\u0438\u044F Spotify");
    }
    return {
      track: candidate,
      score,
      reason: reasons.join("; "),
      versionConflict,
      isReplacementVersionPair
    };
  }
  function hasSufficientSourceMeta(meta) {
    const title = (meta.title || "").trim();
    if (!title || /^Яндекс ID\s+\d+$/i.test(title) || title === "\u0411\u0435\u0437 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044F") {
      return false;
    }
    return meta.artists.filter(Boolean).length > 0;
  }
  function buildSourceMetaFromRecord(record) {
    if (record.sourceMeta && hasSufficientSourceMeta(record.sourceMeta)) {
      return { ...record.sourceMeta };
    }
    return {
      title: record.title,
      artists: splitArtists(record.artist),
      album: record.album,
      durationMs: record.durationMs,
      isrc: record.isrc,
      version: record.version || null,
      explicit: null
    };
  }
  async function withRetries(fn, signal, maxRetries = 2) {
    let attempt = 0;
    while (true) {
      if (signal?.aborted) {
        throw new DOMException("\u041E\u043F\u0435\u0440\u0430\u0446\u0438\u044F \u043E\u0442\u043C\u0435\u043D\u0435\u043D\u0430", "AbortError");
      }
      try {
        return await fn();
      } catch (err) {
        if (signal?.aborted || err instanceof Error && err.name === "AbortError") {
          throw err;
        }
        if (attempt >= maxRetries) {
          throw err;
        }
        const delayMs = err instanceof RateLimitError ? Math.min(err.retryAfterMs, 1e4) : 600 * (attempt + 1);
        attempt++;
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, delayMs);
          signal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              reject(new DOMException("\u041E\u043F\u0435\u0440\u0430\u0446\u0438\u044F \u043E\u0442\u043C\u0435\u043D\u0435\u043D\u0430", "AbortError"));
            },
            { once: true }
          );
        });
      }
    }
  }
  async function verifyTrackRecordAgainstSpotify(record, spotifyClient, signal) {
    const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
    const sourceMeta = buildSourceMetaFromRecord(record);
    if (record.spotifyTrackId && (isYandexTrackId(record.spotifyTrackId) || !parseSpotifyTrackInput(record.spotifyTrackId))) {
      return {
        spotifyTrackId: null,
        spotifyUri: null,
        spotifyMatchStatus: "mismatch",
        spotifyMatchReason: "\u0412 \u043F\u043E\u043B\u0435 Spotify Track ID \u043E\u0431\u043D\u0430\u0440\u0443\u0436\u0435\u043D \u043D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 \u0438\u043B\u0438 \u0441\u0442\u043E\u0440\u043E\u043D\u043D\u0438\u0439 \u0447\u0438\u0441\u043B\u043E\u0432\u043E\u0439 ID \u2014 \u043F\u043E\u043B\u0435 \u043E\u0447\u0438\u0449\u0435\u043D\u043E, \u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u0441\u043E\u043F\u043E\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u0438\u0435.",
        spotifyMatchCheckedAt: checkedAt,
        spotifyMatchManuallyConfirmed: false,
        spotifyMatchCandidates: [],
        sourceMeta,
        spotifyMeta: null
      };
    }
    if (record.spotifyTrackId) {
      try {
        const existingSpotify = await withRetries(
          () => spotifyClient.getTrackById(record.spotifyTrackId, signal),
          signal
        );
        if (!existingSpotify) {
          return {
            spotifyTrackId: record.spotifyTrackId,
            spotifyUri: `spotify:track:${record.spotifyTrackId}`,
            spotifyMatchStatus: "mismatch",
            spotifyMatchReason: `\u0422\u0440\u0435\u043A Spotify \u0441 ID ${record.spotifyTrackId} \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D \u0432 \u043A\u0430\u0442\u0430\u043B\u043E\u0433\u0435 Spotify.`,
            spotifyMatchCheckedAt: checkedAt,
            spotifyMatchManuallyConfirmed: false,
            spotifyMatchCandidates: [],
            sourceMeta,
            spotifyMeta: null
          };
        }
        if (!hasSufficientSourceMeta(sourceMeta)) {
          return {
            spotifyTrackId: existingSpotify.id,
            spotifyUri: existingSpotify.uri,
            spotifyMatchStatus: record.spotifyMatchManuallyConfirmed ? "verified" : "unverified",
            spotifyMatchReason: record.spotifyMatchManuallyConfirmed ? `\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u043E \u0432\u0440\u0443\u0447\u043D\u0443\u044E: ${existingSpotify.artists.join(", ")} \u2014 ${existingSpotify.title}` : `ID \u0441\u0443\u0449\u0435\u0441\u0442\u0432\u0443\u0435\u0442 (${existingSpotify.artists.join(", ")} \u2014 ${existingSpotify.title}), \u043D\u043E \u043D\u0435\u0434\u043E\u0441\u0442\u0430\u0442\u043E\u0447\u043D\u043E \u043C\u0435\u0442\u0430\u0434\u0430\u043D\u043D\u044B\u0445 \u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A\u0430 \u0434\u043B\u044F \u0430\u0432\u0442\u043E\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438.`,
            spotifyMatchCheckedAt: checkedAt,
            spotifyMatchManuallyConfirmed: record.spotifyMatchManuallyConfirmed,
            spotifyMatchCandidates: [],
            sourceMeta,
            spotifyMeta: existingSpotify
          };
        }
        const evalRes = evaluateSpotifyCandidate(sourceMeta, existingSpotify);
        const isStrongMatch = !evalRes.versionConflict && evalRes.score >= 0.72;
        if (isStrongMatch) {
          return {
            spotifyTrackId: existingSpotify.id,
            spotifyUri: existingSpotify.uri,
            spotifyMatchStatus: "verified",
            spotifyMatchReason: `\u041F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E (${Math.round(evalRes.score * 100)}%): ${evalRes.reason}`,
            spotifyMatchCheckedAt: checkedAt,
            spotifyMatchManuallyConfirmed: record.spotifyMatchManuallyConfirmed,
            spotifyMatchCandidates: [evalRes],
            sourceMeta,
            spotifyMeta: existingSpotify
          };
        }
        if (record.spotifyMatchManuallyConfirmed) {
          return {
            spotifyTrackId: existingSpotify.id,
            spotifyUri: existingSpotify.uri,
            spotifyMatchStatus: "verified",
            spotifyMatchReason: `\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u043E \u0432\u0440\u0443\u0447\u043D\u0443\u044E (\u0442\u0440\u0435\u043A \u0441\u0443\u0449\u0435\u0441\u0442\u0432\u0443\u0435\u0442 \u0432 Spotify: ${existingSpotify.artists.join(", ")} \u2014 ${existingSpotify.title}; \u043F\u0440\u0438\u043C\u0435\u0447\u0430\u043D\u0438\u0435: ${evalRes.reason})`,
            spotifyMatchCheckedAt: checkedAt,
            spotifyMatchManuallyConfirmed: true,
            spotifyMatchCandidates: [evalRes],
            sourceMeta,
            spotifyMeta: existingSpotify
          };
        }
        const searchCandidates = await searchAndRankCandidates(sourceMeta, spotifyClient, signal);
        return {
          spotifyTrackId: record.spotifyTrackId,
          spotifyUri: `spotify:track:${record.spotifyTrackId}`,
          spotifyMatchStatus: "mismatch",
          spotifyMatchReason: `\u041D\u0435\u0441\u043E\u0432\u043F\u0430\u0434\u0435\u043D\u0438\u0435 \u043C\u0435\u0442\u0430\u0434\u0430\u043D\u043D\u044B\u0445: \u0432 Spotify \u0443\u043A\u0430\u0437\u0430\u043D \xAB${existingSpotify.artists.join(", ")} \u2014 ${existingSpotify.title}\xBB (${evalRes.reason}).`,
          spotifyMatchCheckedAt: checkedAt,
          spotifyMatchManuallyConfirmed: false,
          spotifyMatchCandidates: searchCandidates,
          sourceMeta,
          spotifyMeta: existingSpotify
        };
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") throw err;
        return {
          spotifyTrackId: record.spotifyTrackId,
          spotifyUri: record.spotifyUri,
          spotifyMatchStatus: "error",
          spotifyMatchReason: `\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438 Spotify ID: ${err instanceof Error ? err.message : String(err)}`,
          spotifyMatchCheckedAt: checkedAt,
          spotifyMatchManuallyConfirmed: record.spotifyMatchManuallyConfirmed,
          spotifyMatchCandidates: record.spotifyMatchCandidates,
          sourceMeta,
          spotifyMeta: record.spotifyMeta
        };
      }
    }
    if (!hasSufficientSourceMeta(sourceMeta)) {
      return {
        spotifyTrackId: null,
        spotifyUri: null,
        spotifyMatchStatus: "unverified",
        spotifyMatchReason: "\u041D\u0435\u0434\u043E\u0441\u0442\u0430\u0442\u043E\u0447\u043D\u043E \u043C\u0435\u0442\u0430\u0434\u0430\u043D\u043D\u044B\u0445 (\u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u0438 \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044C) \u0434\u043B\u044F \u043F\u043E\u0438\u0441\u043A\u0430 \u0432 Spotify. \u0417\u0430\u043F\u043E\u043B\u043D\u0438\u0442\u0435 \u043F\u043E\u043B\u044F \u0432\u0440\u0443\u0447\u043D\u0443\u044E \u0438\u043B\u0438 \u043F\u0440\u043E\u0432\u0435\u0440\u044C\u0442\u0435 \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E\u0441\u0442\u044C \u043C\u0435\u0442\u0430\u0434\u0430\u043D\u043D\u044B\u0445.",
        spotifyMatchCheckedAt: checkedAt,
        spotifyMatchManuallyConfirmed: false,
        spotifyMatchCandidates: [],
        sourceMeta,
        spotifyMeta: null
      };
    }
    try {
      const ranked = await searchAndRankCandidates(sourceMeta, spotifyClient, signal);
      if (ranked.length === 0) {
        return {
          spotifyTrackId: null,
          spotifyUri: null,
          spotifyMatchStatus: "not_found",
          spotifyMatchReason: `\u0412 \u043A\u0430\u0442\u0430\u043B\u043E\u0433\u0435 Spotify \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E \u0441\u043E\u0432\u043F\u0430\u0434\u0435\u043D\u0438\u0439 \u0434\u043B\u044F \xAB${sourceMeta.artists.join(", ")} \u2014 ${sourceMeta.title}\xBB.`,
          spotifyMatchCheckedAt: checkedAt,
          spotifyMatchManuallyConfirmed: false,
          spotifyMatchCandidates: [],
          sourceMeta,
          spotifyMeta: null
        };
      }
      const top = ranked[0];
      const second = ranked[1];
      const scoreGap = second ? top.score - second.score : 1;
      const isAutoConfirmable = !top.versionConflict && top.score >= 0.85 && scoreGap >= 0.08 && (!sourceMeta.durationMs || !top.track.durationMs || Math.abs(sourceMeta.durationMs - top.track.durationMs) <= 15e3);
      if (isAutoConfirmable) {
        return {
          spotifyTrackId: top.track.id,
          spotifyUri: top.track.uri,
          spotifyMatchStatus: "verified",
          spotifyMatchReason: `\u0410\u0432\u0442\u043E\u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u043E (${Math.round(top.score * 100)}%): ${top.reason}`,
          spotifyMatchCheckedAt: checkedAt,
          spotifyMatchManuallyConfirmed: false,
          spotifyMatchCandidates: ranked,
          sourceMeta,
          spotifyMeta: top.track
        };
      }
      const ambiguityReason = top.versionConflict ? `\u041D\u0430\u0439\u0434\u0435\u043D\u044B \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u044B, \u043D\u043E \u0435\u0441\u0442\u044C \u043A\u043E\u043D\u0444\u043B\u0438\u043A\u0442 \u0432\u0435\u0440\u0441\u0438\u0439 (${top.reason}). \u0422\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u0440\u0443\u0447\u043D\u043E\u0435 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u0435.` : second && scoreGap < 0.08 ? `\u041D\u0430\u0439\u0434\u0435\u043D\u043E \u043D\u0435\u0441\u043A\u043E\u043B\u044C\u043A\u043E \u0431\u043B\u0438\u0437\u043A\u0438\u0445 \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u043E\u0432 \u0432 Spotify (${Math.round(top.score * 100)}% vs ${Math.round(second.score * 100)}%). \u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u043D\u0443\u0436\u043D\u0443\u044E \u0432\u0435\u0440\u0441\u0438\u044E \u0432\u0440\u0443\u0447\u043D\u0443\u044E.` : `\u041D\u0435\u0434\u043E\u0441\u0442\u0430\u0442\u043E\u0447\u043D\u0430\u044F \u0443\u0432\u0435\u0440\u0435\u043D\u043D\u043E\u0441\u0442\u044C \u0430\u0432\u0442\u043E\u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u044F (${Math.round(top.score * 100)}%: ${top.reason}). \u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u0435 \u043A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u0430 \u0432\u0440\u0443\u0447\u043D\u0443\u044E.`;
      return {
        spotifyTrackId: null,
        spotifyUri: null,
        spotifyMatchStatus: "ambiguous",
        spotifyMatchReason: ambiguityReason,
        spotifyMatchCheckedAt: checkedAt,
        spotifyMatchManuallyConfirmed: false,
        spotifyMatchCandidates: ranked,
        sourceMeta,
        spotifyMeta: null
      };
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") throw err;
      return {
        spotifyTrackId: null,
        spotifyUri: null,
        spotifyMatchStatus: "error",
        spotifyMatchReason: `\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u043E\u0438\u0441\u043A\u0430 \u0432 Spotify: ${err instanceof Error ? err.message : String(err)}`,
        spotifyMatchCheckedAt: checkedAt,
        spotifyMatchManuallyConfirmed: false,
        spotifyMatchCandidates: [],
        sourceMeta,
        spotifyMeta: null
      };
    }
  }
  async function searchAndRankCandidates(source, spotifyClient, signal) {
    const queries = [];
    if (source.isrc) {
      queries.push(`isrc:${source.isrc}`);
    }
    const primaryArtist = source.artists[0] || "";
    const fullArtists = source.artists.join(" ");
    if (fullArtists) {
      queries.push(`${fullArtists} ${source.title}`);
      if (primaryArtist && primaryArtist !== fullArtists) {
        queries.push(`${primaryArtist} ${source.title}`);
      }
    } else {
      queries.push(source.title);
    }
    const seen = /* @__PURE__ */ new Map();
    for (const q of queries) {
      const items = await withRetries(() => spotifyClient.searchTracks(q, 8, signal), signal);
      for (const item of items) {
        if (!seen.has(item.id)) {
          seen.set(item.id, item);
        }
      }
      if (seen.size >= 8) break;
    }
    const evaluated = Array.from(seen.values()).map((t) => evaluateSpotifyCandidate(source, t));
    evaluated.sort((a, b) => b.score - a.score);
    return evaluated.filter((c) => c.score >= 0.35).slice(0, 5);
  }
  var SpicetifyCatalogClient = class _SpicetifyCatalogClient {
    static FALLBACK_SEARCH_TRACKS_DEF = {
      name: "searchTracks",
      operation: "query",
      sha256Hash: "b02683192a98dde7966b5e6655a79eeb62713eab703eda9902c932818dd52751",
      value: null
    };
    static FALLBACK_GET_TRACK_DEF = {
      name: "getTrack",
      operation: "query",
      sha256Hash: "e7b1bf4e95cb3d733d48b442f93006e9712fd504e8b88d7a82e6e3bac9306a6b",
      value: null
    };
    mapGraphQLTrack(raw) {
      const uri = typeof raw.uri === "string" ? raw.uri : null;
      const rawId = typeof raw.id === "string" ? raw.id : null;
      const parsed = parseSpotifyTrackInput(uri || rawId);
      if (!parsed) return null;
      const artistsObj = raw.artists;
      const firstArtistObj = raw.firstArtist;
      const otherArtistsObj = raw.otherArtists;
      let artists = [];
      if (Array.isArray(artistsObj?.items)) {
        artists = artistsObj.items.map((a) => String(a?.profile?.name || a?.name || "").trim()).filter(Boolean);
      } else {
        const merged = [...firstArtistObj?.items || [], ...otherArtistsObj?.items || []];
        artists = merged.map((a) => String(a?.profile?.name || "").trim()).filter(Boolean);
      }
      const albumObj = raw.albumOfTrack;
      const durObj = raw.duration;
      const trackDurObj = raw.trackDuration;
      const durationMs = typeof durObj?.totalMilliseconds === "number" ? durObj.totalMilliseconds : typeof trackDurObj?.totalMilliseconds === "number" ? trackDurObj.totalMilliseconds : null;
      const ratingObj = raw.contentRating;
      const explicit = ratingObj?.label === "EXPLICIT" ? true : ratingObj?.label === "NONE" ? false : null;
      return {
        id: parsed.id,
        uri: parsed.uri,
        title: String(raw.name || ""),
        artists,
        album: albumObj?.name ? String(albumObj.name) : null,
        durationMs,
        isrc: null,
        explicit,
        url: `https://open.spotify.com/track/${parsed.id}`
      };
    }
    mapRestTrack(raw) {
      const id = typeof raw.id === "string" ? raw.id : null;
      if (!id || !parseSpotifyTrackInput(id)) return null;
      const artistsRaw = Array.isArray(raw.artists) ? raw.artists : [];
      const artists = artistsRaw.map((a) => a && typeof a === "object" ? String(a.name || "") : "").filter(Boolean);
      const albumObj = raw.album && typeof raw.album === "object" ? raw.album : null;
      const extIds = raw.external_ids && typeof raw.external_ids === "object" ? raw.external_ids : null;
      return {
        id,
        uri: `spotify:track:${id}`,
        title: String(raw.name || ""),
        artists,
        album: albumObj?.name ? String(albumObj.name) : null,
        durationMs: typeof raw.duration_ms === "number" ? raw.duration_ms : null,
        isrc: extIds?.isrc ? String(extIds.isrc) : null,
        explicit: typeof raw.explicit === "boolean" ? raw.explicit : null,
        url: `https://open.spotify.com/track/${id}`
      };
    }
    async getTrackById(spotifyTrackId, signal) {
      if (signal?.aborted) throw new DOMException("\u041E\u043F\u0435\u0440\u0430\u0446\u0438\u044F \u043E\u0442\u043C\u0435\u043D\u0435\u043D\u0430", "AbortError");
      if (typeof Spicetify !== "undefined" && Spicetify.GraphQL?.Request) {
        try {
          const def = Spicetify.GraphQL.Definitions?.getTrack ?? _SpicetifyCatalogClient.FALLBACK_GET_TRACK_DEF;
          const resp = await Spicetify.GraphQL.Request(def, {
            uri: `spotify:track:${spotifyTrackId}`
          });
          const union = resp?.data?.trackUnion;
          if (union && union.__typename !== "NotFound" && union.name) {
            const mapped = this.mapGraphQLTrack(union);
            if (mapped) return mapped;
          }
        } catch {
        }
      }
      try {
        const resp = await Spicetify.CosmosAsync.get(
          `https://api.spotify.com/v1/tracks/${encodeURIComponent(spotifyTrackId)}`
        );
        if (!resp || resp.error) {
          if (resp?.error?.status === 404) return null;
          if (resp?.error?.status === 429) throw new RateLimitError("\u041F\u0440\u0435\u0432\u044B\u0448\u0435\u043D \u043B\u0438\u043C\u0438\u0442 \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 Spotify API (429)", 3e3);
          return null;
        }
        return this.mapRestTrack(resp);
      } catch (err) {
        const status = err?.status ?? err?.code;
        if (status === 404) return null;
        if (status === 429) throw new RateLimitError("\u041F\u0440\u0435\u0432\u044B\u0448\u0435\u043D \u043B\u0438\u043C\u0438\u0442 \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 Spotify API (429)", 3e3);
        return null;
      }
    }
    async searchTracks(query, limit = 8, signal) {
      if (signal?.aborted) throw new DOMException("\u041E\u043F\u0435\u0440\u0430\u0446\u0438\u044F \u043E\u0442\u043C\u0435\u043D\u0435\u043D\u0430", "AbortError");
      if (typeof Spicetify !== "undefined" && Spicetify.GraphQL?.Request) {
        try {
          const def = Spicetify.GraphQL.Definitions?.searchTracks ?? _SpicetifyCatalogClient.FALLBACK_SEARCH_TRACKS_DEF;
          const resp = await Spicetify.GraphQL.Request(def, {
            searchTerm: query,
            offset: 0,
            limit,
            numberOfTopResults: 5,
            includeAudiobooks: false,
            includeArtistHasConcertsField: false,
            includePreReleases: false,
            includeLocalConcertsField: false,
            includeAuthors: false
          });
          const items = resp?.data?.searchV2?.tracksV2?.items;
          if (Array.isArray(items) && items.length > 0) {
            const mapped = items.map(
              (entry) => entry?.item?.data ? this.mapGraphQLTrack(entry.item.data) : null
            ).filter((x) => x !== null);
            if (mapped.length > 0) return mapped;
          }
        } catch (err) {
          const status = err?.status;
          if (status === 429) {
            throw new RateLimitError("\u041F\u0440\u0435\u0432\u044B\u0448\u0435\u043D \u043B\u0438\u043C\u0438\u0442 \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 Spotify GraphQL (429)", 3e3);
          }
        }
      }
      const url = `https://api.spotify.com/v1/search?type=track&limit=${limit}&q=${encodeURIComponent(query)}`;
      try {
        const resp = await Spicetify.CosmosAsync.get(url);
        if (resp?.error?.status === 429) {
          throw new RateLimitError("\u041F\u0440\u0435\u0432\u044B\u0448\u0435\u043D \u043B\u0438\u043C\u0438\u0442 \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 Spotify API (429)", 3e3);
        }
        const items = resp?.tracks?.items;
        if (!Array.isArray(items)) return [];
        return items.map((item) => this.mapRestTrack(item)).filter((x) => x !== null);
      } catch (err) {
        const status = err?.status ?? err?.code;
        if (status === 429) throw new RateLimitError("\u041F\u0440\u0435\u0432\u044B\u0448\u0435\u043D \u043B\u0438\u043C\u0438\u0442 \u0437\u0430\u043F\u0440\u043E\u0441\u043E\u0432 Spotify API (429)", 3e3);
        return [];
      }
    }
  };

  // src/spotify-liberty/ui/panel.ts
  function statusLabel(status) {
    switch (status) {
      case "verified":
        return { text: "\u2713 \u041F\u0440\u043E\u0432\u0435\u0440\u0435\u043D", cls: "sl-badge" };
      case "ambiguous":
        return { text: "\u041D\u0443\u0436\u0435\u043D \u0432\u044B\u0431\u043E\u0440", cls: "sl-badge sl-badge-warn" };
      case "mismatch":
        return { text: "\u041D\u0435\u0441\u043E\u0432\u043F\u0430\u0434\u0435\u043D\u0438\u0435 ID", cls: "sl-badge sl-badge-warn" };
      case "not_found":
        return { text: "\u041D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D \u0432 Spotify", cls: "sl-badge sl-badge-muted" };
      case "error":
        return { text: "\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438", cls: "sl-badge sl-badge-warn" };
      default:
        return { text: "\u041D\u0435 \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D", cls: "sl-badge sl-badge-muted" };
    }
  }
  function formatDurationMs(ms) {
    if (!ms || !Number.isFinite(ms)) return "\u2014";
    const sec = Math.round(ms / 1e3);
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  }
  function makeEmptyDraft(forLibrary, presetSpotifyUri) {
    return {
      editingId: null,
      spotifyInput: presetSpotifyUri || "",
      title: "",
      artist: "",
      album: "",
      version: "",
      isrc: "",
      coverUrl: "",
      sourceType: "local_handle",
      audioUrl: "",
      lyricsUrl: "",
      lyricsFormat: "lrc",
      lyricsOffsetMs: "0",
      mediaKey: null,
      fileName: null,
      mimeType: null,
      inLibrary: forLibrary,
      replacementEnabled: Boolean(presetSpotifyUri),
      origin: "manual",
      originUrl: null
    };
  }
  function recordToDraft(r) {
    return {
      editingId: r.id,
      spotifyInput: r.spotifyUri || r.spotifyTrackId || "",
      title: r.title,
      artist: r.artist,
      album: r.album || "",
      version: r.version,
      isrc: r.isrc || "",
      coverUrl: r.coverUrl || "",
      sourceType: r.sourceType,
      audioUrl: r.audioUrl || "",
      lyricsUrl: r.lyrics?.url || "",
      lyricsFormat: r.lyrics?.format || "lrc",
      lyricsOffsetMs: String(r.lyrics?.offsetMs ?? 0),
      mediaKey: r.mediaKey,
      fileName: r.fileName,
      mimeType: r.mimeType,
      inLibrary: r.inLibrary,
      replacementEnabled: r.replacementEnabled,
      origin: r.origin,
      originUrl: r.originUrl
    };
  }
  var LibertyPanel = class {
    store;
    engine;
    spotifyCatalog = new SpicetifyCatalogClient();
    overlay = null;
    activeTab = "replacements";
    searchQuery = "";
    librarySort = "newest";
    draft = null;
    statusMessage = null;
    busy = false;
    batchAbort = null;
    batchProgress = null;
    unsubStore = null;
    unsubEngine = null;
    keyHandler = null;
    constructor(store, engine) {
      this.store = store;
      this.engine = engine;
    }
    isOpen() {
      return this.overlay !== null;
    }
    open(tab, presetSpotifyUri) {
      if (tab) this.activeTab = tab;
      if (presetSpotifyUri) {
        const snap = readSpicetifyTrackSnapshot();
        const draft = makeEmptyDraft(false, presetSpotifyUri);
        if (snap && snap.uri === presetSpotifyUri) {
          draft.title = snap.title;
          draft.artist = snap.artist;
        }
        this.draft = draft;
      }
      if (!this.overlay) {
        this.overlay = document.createElement("div");
        this.overlay.className = "sl-overlay";
        this.overlay.setAttribute("role", "dialog");
        this.overlay.setAttribute("aria-modal", "true");
        this.overlay.setAttribute("aria-label", "SpotifyLiberty \u2014 \u0443\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435 \u0437\u0430\u043C\u0435\u043D\u0430\u043C\u0438, \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u0435\u043C \u0438 \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u043E\u0439");
        this.overlay.addEventListener("click", (e) => {
          if (e.target === this.overlay) this.close();
        });
        document.body.appendChild(this.overlay);
        this.keyHandler = (e) => {
          if (e.key === "Escape") {
            if (this.draft) {
              this.draft = null;
              this.statusMessage = null;
              this.render();
            } else {
              this.close();
            }
          }
        };
        window.addEventListener("keydown", this.keyHandler);
        this.unsubStore = this.store.subscribe(() => {
          if (!this.draft) this.render();
        });
        this.unsubEngine = this.engine.subscribe(() => {
          if (!this.draft && this.activeTab !== "appearance") this.render();
        });
      }
      this.render();
    }
    close() {
      this.draft = null;
      this.statusMessage = null;
      this.unsubStore?.();
      this.unsubStore = null;
      this.unsubEngine?.();
      this.unsubEngine = null;
      if (this.keyHandler) {
        window.removeEventListener("keydown", this.keyHandler);
        this.keyHandler = null;
      }
      this.overlay?.remove();
      this.overlay = null;
    }
    async recheckRecord(recordId) {
      const rec = this.store.getTrackById(recordId);
      if (!rec) return;
      this.busy = true;
      this.statusMessage = { ok: true, text: `\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 Spotify ID \u0434\u043B\u044F \xAB${rec.title}\xBB\u2026` };
      this.render();
      try {
        const res = await verifyTrackRecordAgainstSpotify(rec, this.spotifyCatalog);
        this.store.applyVerificationResult(rec.id, res);
        this.statusMessage = {
          ok: res.spotifyMatchStatus === "verified",
          text: `${rec.title}: ${res.spotifyMatchReason}`
        };
        if (res.spotifyMatchStatus === "verified") {
          const snap = readSpicetifyTrackSnapshot();
          if (snap && !snap.isPaused) void this.engine.onSpotifySongChange(snap);
        }
      } catch (err) {
        this.statusMessage = {
          ok: false,
          text: `\u041E\u0448\u0438\u0431\u043A\u0430 \u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438: ${err instanceof Error ? err.message : String(err)}`
        };
      } finally {
        this.busy = false;
        this.render();
      }
    }
    async recheckAllRecords() {
      const targets = this.store.getReplacements();
      const stats = {
        total: targets.length,
        processed: 0,
        verified: 0,
        ambiguous: 0,
        notFound: 0,
        mismatch: 0,
        errors: 0,
        cancelled: false
      };
      if (targets.length === 0) {
        this.statusMessage = { ok: true, text: "\u041D\u0435\u0442 \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0445 \u0437\u0430\u043F\u0438\u0441\u0435\u0439 \u0434\u043B\u044F \u043F\u0435\u0440\u0435\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0438." };
        this.render();
        return stats;
      }
      this.batchAbort?.abort();
      const abort = new AbortController();
      this.batchAbort = abort;
      this.busy = true;
      this.batchProgress = `0 / ${targets.length}`;
      this.render();
      try {
        for (const rec of targets) {
          if (abort.signal.aborted) {
            stats.cancelled = true;
            break;
          }
          const fresh = this.store.getTrackById(rec.id);
          if (!fresh) continue;
          this.batchProgress = `${stats.processed + 1} / ${targets.length}: ${fresh.title}`;
          this.render();
          try {
            const res = await verifyTrackRecordAgainstSpotify(fresh, this.spotifyCatalog, abort.signal);
            this.store.applyVerificationResult(fresh.id, res);
            stats.processed++;
            if (res.spotifyMatchStatus === "verified") stats.verified++;
            else if (res.spotifyMatchStatus === "ambiguous") stats.ambiguous++;
            else if (res.spotifyMatchStatus === "not_found") stats.notFound++;
            else if (res.spotifyMatchStatus === "mismatch") stats.mismatch++;
            else stats.errors++;
          } catch (err) {
            if (err instanceof Error && err.name === "AbortError") {
              stats.cancelled = true;
              break;
            }
            stats.processed++;
            stats.errors++;
          }
        }
      } finally {
        this.busy = false;
        this.batchAbort = null;
        this.batchProgress = null;
        const prefix = stats.cancelled ? "\u041F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u043E\u0441\u0442\u0430\u043D\u043E\u0432\u043B\u0435\u043D\u0430 (\u043F\u0440\u043E\u0433\u0440\u0435\u0441\u0441 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D)" : "\u041F\u0435\u0440\u0435\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043D\u0430";
        this.statusMessage = {
          ok: stats.errors === 0 && !stats.cancelled,
          text: `${prefix}: \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043E ${stats.processed}/${stats.total} \u2014 \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u043E ${stats.verified}, \u043D\u0435\u043E\u0434\u043D\u043E\u0437\u043D\u0430\u0447\u043D\u044B\u0445 ${stats.ambiguous}, \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E ${stats.notFound}, \u043D\u0435\u0441\u043E\u0432\u043F\u0430\u0434\u0435\u043D\u0438\u0439 ${stats.mismatch}, \u043E\u0448\u0438\u0431\u043E\u043A ${stats.errors}.`
        };
        this.render();
      }
      return stats;
    }
    render() {
      if (!this.overlay) return;
      const prevFocusId = document.activeElement instanceof HTMLElement ? document.activeElement.getAttribute("data-sl-focus") : null;
      const modal = document.createElement("div");
      modal.className = "sl-modal";
      const header = document.createElement("div");
      header.className = "sl-header";
      const titleGroup = document.createElement("div");
      titleGroup.className = "sl-title-group";
      titleGroup.innerHTML = `<svg class="sl-logo" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2L3 7v10l9 5 9-5V7l-9-5zm0 2.3L18.7 8 12 11.7 5.3 8 12 4.3zM5 9.8l6 3.3v6.5l-6-3.3V9.8zm8 9.8v-6.5l6-3.3v6.5l-6 3.3z"/></svg>`;
      const h2 = document.createElement("h2");
      h2.className = "sl-title";
      h2.textContent = "SpotifyLiberty";
      titleGroup.appendChild(h2);
      const engState = this.engine.getState();
      const settings = this.store.getSettings();
      const badge = document.createElement("span");
      badge.className = settings.globalReplacementsEnabled ? "sl-badge" : "sl-badge sl-badge-muted";
      badge.textContent = engState.mode === "replacement" ? `\u0417\u0430\u043C\u0435\u043D\u0430 \u0438\u0433\u0440\u0430\u0435\u0442${engState.activeQuality ? ` \u2022 ${engState.activeQuality.variant.label}` : ""}` : engState.mode === "library" ? "\u0418\u0433\u0440\u0430\u0435\u0442 \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0430" : settings.globalReplacementsEnabled ? "\u0410\u0432\u0442\u043E\u0437\u0430\u043C\u0435\u043D\u0430 \u0432\u043A\u043B." : "\u0410\u0432\u0442\u043E\u0437\u0430\u043C\u0435\u043D\u0430 \u0432\u044B\u043A\u043B.";
      titleGroup.appendChild(badge);
      header.appendChild(titleGroup);
      const closeBtn = document.createElement("button");
      closeBtn.className = "sl-btn sl-btn-sm";
      closeBtn.type = "button";
      closeBtn.textContent = "\u0417\u0430\u043A\u0440\u044B\u0442\u044C";
      closeBtn.setAttribute("aria-label", "\u0417\u0430\u043A\u0440\u044B\u0442\u044C \u043E\u043A\u043D\u043E SpotifyLiberty");
      closeBtn.onclick = () => this.close();
      header.appendChild(closeBtn);
      modal.appendChild(header);
      const tabs = document.createElement("div");
      tabs.className = "sl-tabs";
      tabs.setAttribute("role", "tablist");
      const tabDefs = [
        {
          id: "replacements",
          label: `\u0417\u0430\u043C\u0435\u043D\u044B (${this.store.getReplacements().length + this.store.getRemoteDb().getState().activeCount})`
        },
        { id: "library", label: `\u041B\u0438\u0447\u043D\u0430\u044F \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0430 (${this.store.getLibraryTracks().length})` },
        { id: "appearance", label: "\u041E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u0435" },
        { id: "import_export", label: "\u0418\u043C\u043F\u043E\u0440\u0442 / \u042D\u043A\u0441\u043F\u043E\u0440\u0442" },
        { id: "settings", label: "\u041D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438" }
      ];
      for (const t of tabDefs) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sl-tab";
        btn.setAttribute("role", "tab");
        btn.setAttribute("aria-selected", String(this.activeTab === t.id));
        btn.textContent = t.label;
        btn.onclick = () => {
          this.activeTab = t.id;
          this.draft = null;
          this.statusMessage = null;
          this.render();
        };
        tabs.appendChild(btn);
      }
      modal.appendChild(tabs);
      const body = document.createElement("div");
      body.className = "sl-body";
      body.setAttribute("role", "tabpanel");
      if (engState.error) {
        const errBox = document.createElement("div");
        errBox.className = "sl-error-box";
        errBox.style.display = "flex";
        errBox.style.justifyContent = "space-between";
        errBox.style.alignItems = "center";
        errBox.style.gap = "8px";
        const span = document.createElement("span");
        span.textContent = `\u041E\u0448\u0438\u0431\u043A\u0430 \u0432\u043E\u0441\u043F\u0440\u043E\u0438\u0437\u0432\u0435\u0434\u0435\u043D\u0438\u044F: ${engState.error}`;
        errBox.appendChild(span);
        const dismiss = document.createElement("button");
        dismiss.type = "button";
        dismiss.className = "sl-btn sl-btn-sm";
        dismiss.textContent = "\u0421\u043A\u0440\u044B\u0442\u044C";
        dismiss.onclick = () => this.engine.clearError();
        errBox.appendChild(dismiss);
        body.appendChild(errBox);
      }
      if (this.batchProgress) {
        const progBox = document.createElement("div");
        progBox.className = "sl-ok-box";
        progBox.style.display = "flex";
        progBox.style.justifyContent = "space-between";
        progBox.style.alignItems = "center";
        progBox.style.gap = "8px";
        const sp = document.createElement("span");
        sp.textContent = `\u041F\u0435\u0440\u0435\u043F\u0440\u043E\u0432\u0435\u0440\u043A\u0430 Spotify ID: ${this.batchProgress}`;
        progBox.appendChild(sp);
        const cancelBatch = document.createElement("button");
        cancelBatch.type = "button";
        cancelBatch.className = "sl-btn sl-btn-danger sl-btn-sm";
        cancelBatch.textContent = "\u041E\u0442\u043C\u0435\u043D\u0438\u0442\u044C";
        cancelBatch.onclick = () => this.batchAbort?.abort();
        progBox.appendChild(cancelBatch);
        body.appendChild(progBox);
      } else if (this.statusMessage) {
        const box = document.createElement("div");
        box.className = this.statusMessage.ok ? "sl-ok-box" : "sl-error-box";
        box.textContent = this.statusMessage.text;
        body.appendChild(box);
      }
      if (this.draft) {
        body.appendChild(this.renderForm(this.draft));
      } else if (this.activeTab === "replacements") {
        this.renderReplacementsTab(body);
      } else if (this.activeTab === "library") {
        this.renderLibraryTab(body);
      } else if (this.activeTab === "appearance") {
        this.renderAppearanceTab(body);
      } else if (this.activeTab === "import_export") {
        this.renderImportExportTab(body);
      } else {
        this.renderSettingsTab(body);
      }
      modal.appendChild(body);
      this.overlay.innerHTML = "";
      this.overlay.appendChild(modal);
      if (prevFocusId) {
        const el = this.overlay.querySelector(`[data-sl-focus="${prevFocusId}"]`);
        el?.focus();
      }
    }
    renderReplacementsTab(body) {
      const settings = this.store.getSettings();
      const engState = this.engine.getState();
      const toolbar = document.createElement("div");
      toolbar.className = "sl-toolbar";
      const globalSwitch = document.createElement("label");
      globalSwitch.className = "sl-switch-label";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = settings.globalReplacementsEnabled;
      cb.onchange = () => this.store.updateSettings({ globalReplacementsEnabled: cb.checked });
      globalSwitch.appendChild(cb);
      globalSwitch.appendChild(document.createTextNode("\u0410\u0432\u0442\u043E\u0437\u0430\u043C\u0435\u043D\u0430"));
      toolbar.appendChild(globalSwitch);
      const search = document.createElement("input");
      search.type = "search";
      search.className = "sl-input sl-input-grow";
      search.placeholder = "\u041F\u043E\u0438\u0441\u043A \u043F\u043E \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044E, \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044E \u0438\u043B\u0438 Spotify Track ID\u2026";
      search.value = this.searchQuery;
      search.setAttribute("data-sl-focus", "search-replacements");
      search.oninput = () => {
        this.searchQuery = search.value;
        this.render();
      };
      toolbar.appendChild(search);
      const recheckAllBtn = document.createElement("button");
      recheckAllBtn.type = "button";
      recheckAllBtn.className = "sl-btn";
      recheckAllBtn.disabled = this.busy;
      recheckAllBtn.textContent = "\u041F\u0435\u0440\u0435\u043F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C Spotify ID";
      recheckAllBtn.onclick = () => void this.recheckAllRecords();
      toolbar.appendChild(recheckAllBtn);
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "sl-btn sl-btn-primary";
      addBtn.textContent = "+ \u0414\u043E\u0431\u0430\u0432\u0438\u0442\u044C";
      addBtn.onclick = () => {
        this.draft = makeEmptyDraft(false);
        this.statusMessage = null;
        this.render();
      };
      toolbar.appendChild(addBtn);
      const snap = readSpicetifyTrackSnapshot();
      if (snap?.uri && parseSpotifyTrackInput(snap.uri)) {
        const addCurBtn = document.createElement("button");
        addCurBtn.type = "button";
        addCurBtn.className = "sl-btn";
        addCurBtn.textContent = "+ \u0422\u0435\u043A\u0443\u0449\u0438\u0439 \u0442\u0440\u0435\u043A";
        addCurBtn.onclick = () => {
          const d = makeEmptyDraft(false, snap.uri);
          d.title = snap.title;
          d.artist = snap.artist;
          this.draft = d;
          this.statusMessage = null;
          this.render();
        };
        toolbar.appendChild(addCurBtn);
      }
      body.appendChild(toolbar);
      const remoteState = this.store.getRemoteDb().getState();
      const remoteCard = document.createElement("div");
      remoteCard.className = "sl-card";
      const remoteRow = document.createElement("div");
      remoteRow.className = "sl-toolbar";
      remoteRow.style.justifyContent = "space-between";
      const remoteInfo = document.createElement("div");
      remoteInfo.style.display = "flex";
      remoteInfo.style.flexDirection = "column";
      remoteInfo.style.gap = "2px";
      const remoteHead = document.createElement("strong");
      remoteHead.style.fontSize = "13px";
      remoteHead.textContent = `SpotifyLibertyDB ${remoteState.schemaVersion ? `v${remoteState.schemaVersion}` : ""} \u2022 \u041F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043D\u044B\u0445 Spotify-\u0437\u0430\u043C\u0435\u043D: ${remoteState.activeCount}`;
      remoteInfo.appendChild(remoteHead);
      const remoteSub = document.createElement("div");
      remoteSub.className = "sl-hint";
      const updatedStr = remoteState.fetchedAt ? new Date(remoteState.fetchedAt).toLocaleString("ru-RU") : "\u0435\u0449\u0451 \u043D\u0435 \u0437\u0430\u0433\u0440\u0443\u0436\u0430\u043B\u0430\u0441\u044C";
      remoteSub.textContent = `\u041E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u043E: ${updatedStr} \u2022 \u041F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0435 \u0437\u0430\u043F\u0438\u0441\u0438 \u0438\u043C\u0435\u044E\u0442 \u043F\u0440\u0438\u043E\u0440\u0438\u0442\u0435\u0442 \u043D\u0430\u0434 \u0443\u0434\u0430\u043B\u0451\u043D\u043D\u043E\u0439 \u0431\u0430\u0437\u043E\u0439`;
      remoteInfo.appendChild(remoteSub);
      if (remoteState.lastError) {
        const errHint = document.createElement("div");
        errHint.className = "sl-hint";
        errHint.style.color = "#fca5a5";
        errHint.textContent = remoteState.lastError;
        remoteInfo.appendChild(errHint);
      }
      remoteRow.appendChild(remoteInfo);
      const refreshDbBtn = document.createElement("button");
      refreshDbBtn.type = "button";
      refreshDbBtn.className = "sl-btn sl-btn-sm";
      refreshDbBtn.disabled = this.busy;
      refreshDbBtn.textContent = "\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C \u0431\u0430\u0437\u0443";
      refreshDbBtn.onclick = async () => {
        this.busy = true;
        this.statusMessage = { ok: true, text: "\u041E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0435 SpotifyLibertyDB\u2026" };
        this.render();
        try {
          const res = await this.store.refreshRemoteDb(true);
          this.statusMessage = { ok: res.ok, text: res.message };
        } finally {
          this.busy = false;
          this.render();
        }
      };
      remoteRow.appendChild(refreshDbBtn);
      remoteCard.appendChild(remoteRow);
      body.appendChild(remoteCard);
      if (engState.mode === "replacement" && engState.activeQuality) {
        const qCard = document.createElement("div");
        qCard.className = "sl-card";
        const qRow = document.createElement("div");
        qRow.className = "sl-toolbar";
        qRow.style.justifyContent = "space-between";
        const qText = document.createElement("div");
        qText.className = "sl-hint";
        qText.textContent = `\u0421\u0435\u0439\u0447\u0430\u0441 \u0438\u0433\u0440\u0430\u0435\u0442: ${engState.activeRecord?.title || ""} \u2022 \u0424\u0430\u043A\u0442\u0438\u0447\u0435\u0441\u043A\u043E\u0435 \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u043E: ${engState.activeQuality.variant.label} (${engState.activeQuality.reason})`;
        qRow.appendChild(qText);
        const qSel = document.createElement("select");
        qSel.className = "sl-select";
        qSel.setAttribute("aria-label", "\u041A\u0430\u0447\u0435\u0441\u0442\u0432\u043E \u0442\u0435\u043A\u0443\u0449\u0435\u0433\u043E \u0442\u0440\u0435\u043A\u0430");
        for (const key of ["auto", "lossless", "high", "standard", "low"]) {
          const opt = document.createElement("option");
          opt.value = key;
          opt.textContent = QUALITY_LABELS[key];
          opt.selected = settings.preferredAudioQuality === key;
          qSel.appendChild(opt);
        }
        qSel.onchange = () => {
          const nextPref = qSel.value;
          this.store.updateSettings({ preferredAudioQuality: nextPref });
          void this.engine.switchQuality(nextPref);
        };
        qRow.appendChild(qSel);
        qCard.appendChild(qRow);
        body.appendChild(qCard);
      }
      if (engState.suggestions.length > 0 && engState.currentSpotifyMeta?.spotifyTrackId) {
        const card = document.createElement("div");
        card.className = "sl-card";
        const h = document.createElement("div");
        h.style.fontSize = "13px";
        h.style.fontWeight = "600";
        h.textContent = `\u041A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u044B \u0434\u043B\u044F \u0442\u0435\u043A\u0443\u0449\u0435\u0433\u043E \u0442\u0440\u0435\u043A\u0430 \xAB${engState.currentSpotifyMeta.title}\xBB (\u0442\u0440\u0435\u0431\u0443\u0435\u0442\u0441\u044F \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u0435):`;
        card.appendChild(h);
        for (const cand of engState.suggestions) {
          const row = document.createElement("div");
          row.className = "sl-toolbar";
          const info = document.createElement("span");
          info.style.flex = "1";
          info.style.fontSize = "12px";
          info.textContent = `${cand.record.artist ? cand.record.artist + " \u2014 " : ""}${cand.record.title} (${cand.reason})`;
          row.appendChild(info);
          const confirmBtn = document.createElement("button");
          confirmBtn.type = "button";
          confirmBtn.className = "sl-btn sl-btn-primary sl-btn-sm";
          confirmBtn.textContent = "\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C \u043F\u0440\u0438\u0432\u044F\u0437\u043A\u0443";
          confirmBtn.onclick = () => {
            this.store.bindSpotifyId(cand.record.id, engState.currentSpotifyMeta.spotifyTrackId, true);
            this.statusMessage = {
              ok: true,
              text: `\u0417\u0430\u043F\u0438\u0441\u044C \xAB${cand.record.title}\xBB \u043F\u0440\u0438\u0432\u044F\u0437\u0430\u043D\u0430 \u043A Spotify ID ${engState.currentSpotifyMeta.spotifyTrackId}.`
            };
            const freshSnap = readSpicetifyTrackSnapshot();
            if (freshSnap) void this.engine.onSpotifySongChange(freshSnap);
            this.render();
          };
          row.appendChild(confirmBtn);
          card.appendChild(row);
        }
        body.appendChild(card);
      }
      const q = this.searchQuery.trim().toLowerCase();
      const localList = this.store.getReplacements().filter((r) => {
        if (!q) return true;
        return r.title.toLowerCase().includes(q) || r.artist.toLowerCase().includes(q) || r.spotifyTrackId && r.spotifyTrackId.toLowerCase().includes(q);
      });
      const localSpIds = new Set(
        this.store.getTracks().map((t) => t.spotifyTrackId).filter((x) => Boolean(x))
      );
      const remoteList = this.store.getRemoteDb().getAllEntries().filter((e) => !localSpIds.has(e.spotifyTrackId)).filter((e) => {
        if (!q) return true;
        return e.title.toLowerCase().includes(q) || e.artists.join(", ").toLowerCase().includes(q) || e.spotifyTrackId.toLowerCase().includes(q);
      });
      if (localList.length === 0 && remoteList.length === 0) {
        const empty = document.createElement("div");
        empty.className = "sl-empty";
        empty.textContent = q ? "\u041F\u043E \u0437\u0430\u043F\u0440\u043E\u0441\u0443 \u043D\u0438\u0447\u0435\u0433\u043E \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E." : "\u0417\u0430\u043C\u0435\u043D \u043F\u043E\u043A\u0430 \u043D\u0435\u0442. \u041D\u0430\u0436\u043C\u0438\u0442\u0435 \xAB\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C \u0431\u0430\u0437\u0443\xBB (SpotifyLibertyDB) \u0438\u043B\u0438 \xAB+ \u0414\u043E\u0431\u0430\u0432\u0438\u0442\u044C\xBB.";
        body.appendChild(empty);
        return;
      }
      const listEl = document.createElement("div");
      listEl.className = "sl-track-list";
      const visibleLocal = localList.slice(0, 100);
      for (const rec of visibleLocal) {
        listEl.appendChild(this.renderTrackRow(rec, "replacements"));
      }
      const visibleRemote = remoteList.slice(0, Math.max(0, 120 - visibleLocal.length));
      for (const entry of visibleRemote) {
        const rRow = document.createElement("div");
        rRow.className = "sl-track-row";
        const info = document.createElement("div");
        info.className = "sl-track-info";
        const t = document.createElement("div");
        t.className = "sl-track-title";
        t.textContent = entry.title + (entry.version ? ` (${entry.version})` : "");
        info.appendChild(t);
        const s = document.createElement("div");
        s.className = "sl-track-sub";
        s.textContent = entry.artists.join(", ") + (entry.album ? ` \u2022 ${entry.album}` : "");
        info.appendChild(s);
        const meta = document.createElement("div");
        meta.className = "sl-track-meta";
        const b1 = document.createElement("span");
        b1.className = "sl-badge";
        b1.textContent = "SpotifyLibertyDB \u2713";
        meta.appendChild(b1);
        const b2 = document.createElement("span");
        b2.className = "sl-badge sl-badge-muted";
        b2.textContent = `Spotify: ${entry.spotifyTrackId.slice(0, 8)}\u2026`;
        b2.title = entry.spotifyUri;
        meta.appendChild(b2);
        if (entry.sources.length > 0) {
          const b3 = document.createElement("span");
          b3.className = "sl-badge sl-badge-muted";
          b3.textContent = entry.sources[0].label;
          meta.appendChild(b3);
        }
        info.appendChild(meta);
        rRow.appendChild(info);
        const acts = document.createElement("div");
        acts.className = "sl-track-actions";
        const disableBtn = document.createElement("button");
        disableBtn.type = "button";
        disableBtn.className = "sl-btn sl-btn-sm";
        disableBtn.textContent = "\u041E\u0442\u043A\u043B\u044E\u0447\u0438\u0442\u044C";
        disableBtn.title = "\u0421\u043E\u0437\u0434\u0430\u0442\u044C \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u043E\u0435 \u0438\u0441\u043A\u043B\u044E\u0447\u0435\u043D\u0438\u0435 (\u0438\u043C\u0435\u0435\u0442 \u043F\u0440\u0438\u043E\u0440\u0438\u0442\u0435\u0442 \u043D\u0430\u0434 \u0443\u0434\u0430\u043B\u0451\u043D\u043D\u043E\u0439 \u0431\u0430\u0437\u043E\u0439)";
        disableBtn.onclick = () => {
          this.store.addTrack({
            spotifyTrackId: entry.spotifyTrackId,
            spotifyMatchStatus: "verified",
            spotifyMatchReason: "\u041E\u0442\u043A\u043B\u044E\u0447\u0435\u043D\u043E \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u0435\u043C (\u043F\u0440\u0438\u043E\u0440\u0438\u0442\u0435\u0442 \u043D\u0430\u0434 SpotifyLibertyDB).",
            spotifyMatchManuallyConfirmed: true,
            title: entry.title,
            artist: entry.artists.join(", "),
            album: entry.album,
            version: entry.version,
            coverUrl: null,
            durationMs: entry.durationMs,
            sourceType: "https_url",
            audioUrl: entry.audioUrl,
            sources: entry.sources,
            lyrics: entry.lyrics,
            mediaKey: null,
            fileName: null,
            mimeType: null,
            inLibrary: false,
            replacementEnabled: false,
            origin: "spotify-liberty-db",
            originUrl: entry.audioUrl
          });
        };
        acts.appendChild(disableBtn);
        rRow.appendChild(acts);
        listEl.appendChild(rRow);
      }
      body.appendChild(listEl);
      const totalFound = localList.length + remoteList.length;
      const totalShown = visibleLocal.length + visibleRemote.length;
      if (totalFound > totalShown) {
        const hint = document.createElement("div");
        hint.className = "sl-hint";
        hint.textContent = `\u041F\u043E\u043A\u0430\u0437\u0430\u043D\u043E ${totalShown} \u0438\u0437 ${totalFound} \u0437\u0430\u043F\u0438\u0441\u0435\u0439. \u0418\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0439\u0442\u0435 \u043F\u043E\u0438\u0441\u043A \u0434\u043B\u044F \u0444\u0438\u043B\u044C\u0442\u0440\u0430\u0446\u0438\u0438.`;
        body.appendChild(hint);
      }
    }
    renderLibraryTab(body) {
      const toolbar = document.createElement("div");
      toolbar.className = "sl-toolbar";
      const search = document.createElement("input");
      search.type = "search";
      search.className = "sl-input sl-input-grow";
      search.placeholder = "\u041F\u043E\u0438\u0441\u043A \u043F\u043E \u043B\u0438\u0447\u043D\u043E\u0439 \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0435\u2026";
      search.value = this.searchQuery;
      search.setAttribute("data-sl-focus", "search-library");
      search.oninput = () => {
        this.searchQuery = search.value;
        this.render();
      };
      toolbar.appendChild(search);
      const sortSel = document.createElement("select");
      sortSel.className = "sl-select";
      sortSel.setAttribute("aria-label", "\u0421\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u043A\u0430 \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0438");
      for (const [val, label] of [
        ["newest", "\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u043D\u043E\u0432\u044B\u0435"],
        ["title", "\u041F\u043E \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u044E"],
        ["artist", "\u041F\u043E \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044E"]
      ]) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = label;
        opt.selected = this.librarySort === val;
        sortSel.appendChild(opt);
      }
      sortSel.onchange = () => {
        this.librarySort = sortSel.value;
        this.render();
      };
      toolbar.appendChild(sortSel);
      const addLocalBtn = document.createElement("button");
      addLocalBtn.type = "button";
      addLocalBtn.className = "sl-btn sl-btn-primary";
      addLocalBtn.textContent = "+ \u041B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0444\u0430\u0439\u043B";
      addLocalBtn.onclick = async () => {
        const picked = await pickLocalAudioFile(false);
        if (!picked) return;
        this.store.addTrack({
          spotifyTrackId: null,
          title: picked.title,
          artist: picked.artist,
          version: "",
          coverUrl: picked.coverDataUrl,
          durationMs: null,
          sourceType: picked.sourceType,
          audioUrl: null,
          mediaKey: picked.mediaKey,
          fileName: picked.fileName,
          mimeType: picked.mimeType,
          inLibrary: true,
          replacementEnabled: false,
          origin: "manual",
          originUrl: null
        });
        this.statusMessage = { ok: true, text: `\u0422\u0440\u0435\u043A \xAB${picked.title}\xBB \u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D \u0432 \u043B\u0438\u0447\u043D\u0443\u044E \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0443.` };
        this.render();
      };
      toolbar.appendChild(addLocalBtn);
      const addUrlBtn = document.createElement("button");
      addUrlBtn.type = "button";
      addUrlBtn.className = "sl-btn";
      addUrlBtn.textContent = "+ \u041F\u043E HTTPS URL";
      addUrlBtn.onclick = () => {
        const d = makeEmptyDraft(true);
        d.sourceType = "https_url";
        this.draft = d;
        this.statusMessage = null;
        this.render();
      };
      toolbar.appendChild(addUrlBtn);
      const q = this.searchQuery.trim().toLowerCase();
      let list = this.store.getLibraryTracks().filter((r) => {
        if (!q) return true;
        return r.title.toLowerCase().includes(q) || r.artist.toLowerCase().includes(q);
      });
      if (this.librarySort === "title") {
        list = [...list].sort((a, b) => a.title.localeCompare(b.title, "ru"));
      } else if (this.librarySort === "artist") {
        list = [...list].sort((a, b) => a.artist.localeCompare(b.artist, "ru") || a.title.localeCompare(b.title, "ru"));
      }
      if (list.length > 0) {
        const playAllBtn = document.createElement("button");
        playAllBtn.type = "button";
        playAllBtn.className = "sl-btn";
        playAllBtn.textContent = "\u25B6 \u0418\u0433\u0440\u0430\u0442\u044C \u0432\u0441\u0435";
        playAllBtn.onclick = () => void this.engine.playLibraryTracks(list, 0);
        toolbar.appendChild(playAllBtn);
      }
      body.appendChild(toolbar);
      if (list.length === 0) {
        const empty = document.createElement("div");
        empty.className = "sl-empty";
        empty.textContent = q ? "\u0412 \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0435 \u043D\u0438\u0447\u0435\u0433\u043E \u043D\u0435 \u043D\u0430\u0439\u0434\u0435\u043D\u043E." : "\u041B\u0438\u0447\u043D\u0430\u044F \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0430 \u043F\u0443\u0441\u0442\u0430. \u0414\u043E\u0431\u0430\u0432\u044C\u0442\u0435 \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0430\u0443\u0434\u0438\u043E\u0444\u0430\u0439\u043B (MP3, FLAC, WAV, OGG) \u0438\u043B\u0438 \u043F\u0440\u044F\u043C\u0443\u044E HTTPS-\u0441\u0441\u044B\u043B\u043A\u0443.";
        body.appendChild(empty);
        return;
      }
      const listEl = document.createElement("div");
      listEl.className = "sl-track-list";
      for (let i = 0; i < list.length; i++) {
        listEl.appendChild(this.renderTrackRow(list[i], "library", list, i));
      }
      body.appendChild(listEl);
    }
    renderAppearanceTab(body) {
      const ap = this.store.getSettings().appearance;
      const p = ap.palette;
      const textContrast = computeContrastRatio(p.text, p.bg);
      const accentFg = pickReadableForeground(p.accent);
      const accentContrast = computeContrastRatio(p.accent, accentFg);
      const previewCard = document.createElement("div");
      previewCard.className = "sl-preview-box";
      previewCard.style.background = p.surface;
      previewCard.style.color = p.text;
      previewCard.style.fontSize = `${ap.fontSizePx}px`;
      previewCard.style.fontWeight = String(ap.fontWeight);
      const prevHead = document.createElement("div");
      prevHead.style.display = "flex";
      prevHead.style.justifyContent = "space-between";
      prevHead.style.alignItems = "center";
      prevHead.style.gap = "8px";
      const prevTitle = document.createElement("strong");
      prevTitle.textContent = "\u041F\u0440\u0435\u0434\u043F\u0440\u043E\u0441\u043C\u043E\u0442\u0440 \u2022 SpotifyLiberty 0123456789";
      prevHead.appendChild(prevTitle);
      const contrastBadge = document.createElement("span");
      contrastBadge.className = textContrast >= 4.5 ? "sl-badge" : "sl-badge sl-badge-warn";
      contrastBadge.textContent = `\u041A\u043E\u043D\u0442\u0440\u0430\u0441\u0442 \u0442\u0435\u043A\u0441\u0442\u0430 ${textContrast}:1 ${textContrast >= 4.5 ? "AA \u2713" : "\u26A0"} \u2022 \u0410\u043A\u0446\u0435\u043D\u0442 ${accentContrast}:1`;
      prevHead.appendChild(contrastBadge);
      previewCard.appendChild(prevHead);
      const prevSub = document.createElement("div");
      prevSub.style.color = p.subtext;
      prevSub.textContent = "\u041A\u0438\u0440\u0438\u043B\u043B\u0438\u0446\u0430: \u0421\u044A\u0435\u0448\u044C \u0435\u0449\u0451 \u044D\u0442\u0438\u0445 \u043C\u044F\u0433\u043A\u0438\u0445 \u0444\u0440\u0430\u043D\u0446\u0443\u0437\u0441\u043A\u0438\u0445 \u0431\u0443\u043B\u043E\u043A. English: The quick brown fox 320 kbps 44.1 kHz.";
      previewCard.appendChild(prevSub);
      const prevBtns = document.createElement("div");
      prevBtns.className = "sl-toolbar";
      const samplePrimary = document.createElement("button");
      samplePrimary.type = "button";
      samplePrimary.className = "sl-btn sl-btn-primary sl-btn-sm";
      samplePrimary.textContent = "\u0410\u043A\u0442\u0438\u0432\u043D\u0430\u044F \u043A\u043D\u043E\u043F\u043A\u0430";
      prevBtns.appendChild(samplePrimary);
      const sampleDisabled = document.createElement("button");
      sampleDisabled.type = "button";
      sampleDisabled.className = "sl-btn sl-btn-sm";
      sampleDisabled.disabled = true;
      sampleDisabled.textContent = "\u041E\u0442\u043A\u043B\u044E\u0447\u0451\u043D\u043D\u0430\u044F";
      prevBtns.appendChild(sampleDisabled);
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "sl-btn sl-btn-danger sl-btn-sm";
      resetBtn.style.marginLeft = "auto";
      resetBtn.textContent = "\u0421\u0431\u0440\u043E\u0441\u0438\u0442\u044C \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u0435";
      resetBtn.onclick = () => {
        this.store.resetAppearance();
        this.statusMessage = { ok: true, text: "\u041E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u0435 \u0441\u0431\u0440\u043E\u0448\u0435\u043D\u043E \u043A \u0437\u043D\u0430\u0447\u0435\u043D\u0438\u044F\u043C Spotify \u043F\u043E \u0443\u043C\u043E\u043B\u0447\u0430\u043D\u0438\u044E." };
        this.render();
      };
      prevBtns.appendChild(resetBtn);
      previewCard.appendChild(prevBtns);
      body.appendChild(previewCard);
      const fontCard = document.createElement("div");
      fontCard.className = "sl-card";
      const fTitle = document.createElement("strong");
      fTitle.textContent = "\u0428\u0440\u0438\u0444\u0442 \u0438 \u0442\u0438\u043F\u043E\u0433\u0440\u0430\u0444\u0438\u043A\u0430";
      fontCard.appendChild(fTitle);
      const fontGrid = document.createElement("div");
      fontGrid.className = "sl-form-grid";
      const fField = document.createElement("div");
      fField.className = "sl-field";
      const fLbl = document.createElement("label");
      fLbl.className = "sl-label";
      fLbl.textContent = "\u0413\u0430\u0440\u043D\u0438\u0442\u0443\u0440\u0430";
      fField.appendChild(fLbl);
      const fSel = document.createElement("select");
      fSel.className = "sl-select";
      for (const fp of FONT_PRESETS) {
        const opt = document.createElement("option");
        opt.value = fp.id;
        opt.textContent = fp.label;
        opt.selected = ap.fontPreset === fp.id;
        fSel.appendChild(opt);
      }
      if (ap.customFontKey) {
        const opt = document.createElement("option");
        opt.value = "custom";
        opt.textContent = `\u041F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0439: ${ap.customFontName || "\u0444\u0430\u0439\u043B"}`;
        opt.selected = ap.fontPreset === "custom";
        fSel.appendChild(opt);
      }
      fSel.onchange = () => {
        const nextId = fSel.value;
        const meta = getPresetById(nextId);
        const validWeights = meta?.supportedWeights ?? [400, 500, 600, 700];
        const nextWeight = validWeights.includes(ap.fontWeight) ? ap.fontWeight : validWeights[0];
        this.store.updateAppearance({ fontPreset: nextId, fontWeight: nextWeight });
      };
      fField.appendChild(fSel);
      const activeFontMeta = getPresetById(ap.fontPreset);
      const fNote = document.createElement("div");
      fNote.className = "sl-hint";
      fNote.textContent = ap.fontPreset === "custom" ? `\u0417\u0430\u0433\u0440\u0443\u0436\u0435\u043D\u043D\u044B\u0439 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0439 \u0448\u0440\u0438\u0444\u0442 \xAB${ap.customFontName || "\u0444\u0430\u0439\u043B"}\xBB (\u0445\u0440\u0430\u043D\u0438\u0442\u0441\u044F \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u043E \u0432 IndexedDB).` : activeFontMeta?.licenseNote || "";
      fField.appendChild(fNote);
      fontGrid.appendChild(fField);
      const szField = document.createElement("div");
      szField.className = "sl-field";
      const szLbl = document.createElement("label");
      szLbl.className = "sl-label";
      szLbl.textContent = `\u0420\u0430\u0437\u043C\u0435\u0440 \u0442\u0435\u043A\u0441\u0442\u0430: ${ap.fontSizePx} px`;
      const szRange = document.createElement("input");
      szRange.type = "range";
      szRange.min = "12";
      szRange.max = "18";
      szRange.step = "1";
      szRange.value = String(ap.fontSizePx);
      szRange.onchange = () => this.store.updateAppearance({ fontSizePx: Number(szRange.value) });
      szField.appendChild(szLbl);
      szField.appendChild(szRange);
      fontGrid.appendChild(szField);
      const wtField = document.createElement("div");
      wtField.className = "sl-field";
      const wtLbl = document.createElement("label");
      wtLbl.className = "sl-label";
      wtLbl.textContent = "\u041D\u0430\u0441\u044B\u0449\u0435\u043D\u043D\u043E\u0441\u0442\u044C (\u0436\u0438\u0440\u043D\u043E\u0441\u0442\u044C)";
      const wtSel = document.createElement("select");
      wtSel.className = "sl-select";
      const supported = activeFontMeta?.supportedWeights ?? [300, 400, 500, 600, 700];
      for (const w of supported) {
        const opt = document.createElement("option");
        opt.value = String(w);
        opt.textContent = w === 300 ? "300 (\u0422\u043E\u043D\u043A\u0438\u0439)" : w === 400 ? "400 (\u041E\u0431\u044B\u0447\u043D\u044B\u0439)" : w === 500 ? "500 (\u0421\u0440\u0435\u0434\u043D\u0438\u0439)" : w === 600 ? "600 (\u041F\u043E\u043B\u0443\u0436\u0438\u0440\u043D\u044B\u0439)" : "700 (\u0416\u0438\u0440\u043D\u044B\u0439)";
        opt.selected = ap.fontWeight === w;
        wtSel.appendChild(opt);
      }
      wtSel.onchange = () => this.store.updateAppearance({ fontWeight: Number(wtSel.value) });
      wtField.appendChild(wtLbl);
      wtField.appendChild(wtSel);
      fontGrid.appendChild(wtField);
      fontCard.appendChild(fontGrid);
      const fontActions = document.createElement("div");
      fontActions.className = "sl-toolbar";
      const importFontBtn = document.createElement("button");
      importFontBtn.type = "button";
      importFontBtn.className = "sl-btn sl-btn-sm";
      importFontBtn.textContent = "\u0418\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0441\u0432\u043E\u0439 \u0448\u0440\u0438\u0444\u0442 (.woff2 / .woff / .ttf)";
      importFontBtn.onclick = async () => {
        const res = await importCustomFontFile();
        if (!res) {
          this.statusMessage = { ok: false, text: "\u0428\u0440\u0438\u0444\u0442 \u043D\u0435 \u0432\u044B\u0431\u0440\u0430\u043D \u0438\u043B\u0438 \u0444\u043E\u0440\u043C\u0430\u0442 \u043D\u0435 \u043F\u043E\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u0435\u0442\u0441\u044F (.woff2, .woff, .ttf)." };
          this.render();
          return;
        }
        this.store.updateAppearance({
          fontPreset: "custom",
          customFontKey: res.key,
          customFontName: res.name
        });
        this.statusMessage = { ok: true, text: `\u041F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0439 \u0448\u0440\u0438\u0444\u0442 \xAB${res.name}\xBB \u043F\u043E\u0434\u043A\u043B\u044E\u0447\u0451\u043D.` };
        this.render();
      };
      fontActions.appendChild(importFontBtn);
      fontCard.appendChild(fontActions);
      body.appendChild(fontCard);
      const themeCard = document.createElement("div");
      themeCard.className = "sl-card";
      const tTitle = document.createElement("strong");
      tTitle.textContent = "\u0422\u0435\u043C\u0430 \u0438 \u0430\u043A\u0446\u0435\u043D\u0442\u043D\u044B\u0439 \u0446\u0432\u0435\u0442";
      themeCard.appendChild(tTitle);
      const presetRow = document.createElement("div");
      presetRow.className = "sl-toolbar";
      for (const tp of THEME_PRESETS) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = ap.themePreset === tp.id ? "sl-btn sl-btn-primary sl-btn-sm" : "sl-btn sl-btn-sm";
        b.textContent = tp.label;
        b.onclick = () => {
          this.store.updateAppearance({ themePreset: tp.id, palette: { ...tp.palette } });
        };
        presetRow.appendChild(b);
      }
      themeCard.appendChild(presetRow);
      const swatchRow = document.createElement("div");
      swatchRow.className = "sl-toolbar";
      const swLbl = document.createElement("span");
      swLbl.className = "sl-label";
      swLbl.textContent = "\u0411\u044B\u0441\u0442\u0440\u044B\u0439 \u0430\u043A\u0446\u0435\u043D\u0442:";
      swatchRow.appendChild(swLbl);
      for (const hex of ACCENT_SWATCHES) {
        const sw = document.createElement("button");
        sw.type = "button";
        sw.className = "sl-swatch";
        sw.style.background = hex;
        sw.setAttribute("aria-label", `\u0410\u043A\u0446\u0435\u043D\u0442 ${hex}`);
        sw.setAttribute("aria-pressed", String(p.accent.toLowerCase() === hex.toLowerCase()));
        sw.onclick = () => {
          this.store.updateAppearance({ themePreset: "custom", palette: { ...p, accent: hex } });
        };
        swatchRow.appendChild(sw);
      }
      themeCard.appendChild(swatchRow);
      const colorGrid = document.createElement("div");
      colorGrid.className = "sl-form-grid";
      const colorDefs = [
        { key: "bg", label: "\u0424\u043E\u043D" },
        { key: "surface", label: "\u0424\u043E\u043D \u043F\u0430\u043D\u0435\u043B\u0435\u0439" },
        { key: "text", label: "\u041E\u0441\u043D\u043E\u0432\u043D\u043E\u0439 \u0442\u0435\u043A\u0441\u0442" },
        { key: "subtext", label: "\u0412\u0442\u043E\u0440\u0438\u0447\u043D\u044B\u0439 \u0442\u0435\u043A\u0441\u0442" },
        { key: "accent", label: "\u0410\u043A\u0446\u0435\u043D\u0442\u043D\u044B\u0439 \u0446\u0432\u0435\u0442" }
      ];
      for (const cd of colorDefs) {
        const field = document.createElement("div");
        field.className = "sl-field";
        const lbl = document.createElement("label");
        lbl.className = "sl-label";
        lbl.textContent = cd.label;
        const row = document.createElement("div");
        row.className = "sl-toolbar";
        const picker = document.createElement("input");
        picker.type = "color";
        picker.value = p[cd.key];
        picker.style.width = "36px";
        picker.style.height = "34px";
        picker.style.border = "none";
        picker.style.background = "transparent";
        picker.onchange = () => {
          this.store.updateAppearance({
            themePreset: "custom",
            palette: { ...p, [cd.key]: picker.value }
          });
        };
        const hexInput = document.createElement("input");
        hexInput.className = "sl-input sl-input-grow";
        hexInput.value = p[cd.key];
        hexInput.maxLength = 7;
        hexInput.setAttribute("aria-label", `${cd.label} (HEX)`);
        hexInput.onchange = () => {
          const val = hexInput.value.trim();
          if (isValidHexColor(val)) {
            this.store.updateAppearance({
              themePreset: "custom",
              palette: { ...p, [cd.key]: val }
            });
          } else {
            hexInput.value = p[cd.key];
          }
        };
        row.appendChild(picker);
        row.appendChild(hexInput);
        field.appendChild(lbl);
        field.appendChild(row);
        colorGrid.appendChild(field);
      }
      themeCard.appendChild(colorGrid);
      body.appendChild(themeCard);
      const fxCard = document.createElement("div");
      fxCard.className = "sl-card";
      const fxTitle = document.createElement("strong");
      fxTitle.textContent = "\u0421\u043D\u0435\u0433 \u0438 \u0432\u0438\u0437\u0443\u0430\u043B\u044C\u043D\u044B\u0435 \u044D\u0444\u0444\u0435\u043A\u0442\u044B";
      fxCard.appendChild(fxTitle);
      const addFxToggle = (label, checked, onChange) => {
        const lbl = document.createElement("label");
        lbl.className = "sl-switch-label";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = checked;
        cb.onchange = () => onChange(cb.checked);
        lbl.appendChild(cb);
        lbl.appendChild(document.createTextNode(label));
        fxCard.appendChild(lbl);
      };
      addFxToggle(
        "\u041F\u0430\u0434\u0430\u044E\u0449\u0438\u0439 \u0441\u043D\u0435\u0433 (\u043F\u0440\u043E\u043F\u0443\u0441\u043A\u0430\u0435\u0442 \u043A\u043B\u0438\u043A\u0438 \u0438 \u043F\u0440\u043E\u043A\u0440\u0443\u0442\u043A\u0443, \u043F\u0430\u0443\u0437\u0430 \u043F\u0440\u0438 \u0441\u043A\u0440\u044B\u0442\u043E\u043C \u043E\u043A\u043D\u0435)",
        ap.snow.enabled,
        (v) => this.store.updateAppearance({ snow: { ...ap.snow, enabled: v } })
      );
      addFxToggle(
        "\u041F\u043B\u0430\u0432\u043D\u044B\u0435 \u043F\u0435\u0440\u0435\u0445\u043E\u0434\u044B \u0438\u043D\u0442\u0435\u0440\u0444\u0435\u0439\u0441\u0430",
        ap.smoothTransitions,
        (v) => this.store.updateAppearance({ smoothTransitions: v })
      );
      addFxToggle(
        "\u0420\u0430\u0437\u043C\u044B\u0442\u0438\u0435 \u0444\u043E\u043D\u0430 (backdrop blur)",
        ap.backdropBlur,
        (v) => this.store.updateAppearance({ backdropBlur: v })
      );
      addFxToggle(
        "\u041E\u0442\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u0432\u0441\u0435 \u044D\u0444\u0444\u0435\u043A\u0442\u044B (\u043C\u0438\u043D\u0438\u043C\u0430\u043B\u044C\u043D\u0430\u044F \u043D\u0430\u0433\u0440\u0443\u0437\u043A\u0430, \u0443\u0447\u0438\u0442\u044B\u0432\u0430\u0435\u0442 prefers-reduced-motion)",
        ap.disableAllEffects,
        (v) => this.store.updateAppearance({ disableAllEffects: v })
      );
      if (ap.snow.enabled && !ap.disableAllEffects) {
        const snowGrid = document.createElement("div");
        snowGrid.className = "sl-form-grid";
        const addSlider = (label, min, max, step, val, onChange) => {
          const f = document.createElement("div");
          f.className = "sl-field";
          const l = document.createElement("label");
          l.className = "sl-label";
          l.textContent = label;
          const r = document.createElement("input");
          r.type = "range";
          r.min = String(min);
          r.max = String(max);
          r.step = String(step);
          r.value = String(val);
          r.onchange = () => onChange(Number(r.value));
          f.appendChild(l);
          f.appendChild(r);
          snowGrid.appendChild(f);
        };
        addSlider(
          `\u0418\u043D\u0442\u0435\u043D\u0441\u0438\u0432\u043D\u043E\u0441\u0442\u044C: ${ap.snow.intensity}`,
          10,
          150,
          5,
          ap.snow.intensity,
          (v) => this.store.updateAppearance({ snow: { ...ap.snow, intensity: v } })
        );
        addSlider(
          `\u0421\u043A\u043E\u0440\u043E\u0441\u0442\u044C: ${ap.snow.speed.toFixed(1)}x`,
          0.3,
          3,
          0.1,
          ap.snow.speed,
          (v) => this.store.updateAppearance({ snow: { ...ap.snow, speed: v } })
        );
        addSlider(
          `\u0420\u0430\u0437\u043C\u0435\u0440 \u0441\u043D\u0435\u0436\u0438\u043D\u043E\u043A: ${ap.snow.size.toFixed(1)} px`,
          1.5,
          7,
          0.5,
          ap.snow.size,
          (v) => this.store.updateAppearance({ snow: { ...ap.snow, size: v } })
        );
        addSlider(
          `\u041F\u0440\u043E\u0437\u0440\u0430\u0447\u043D\u043E\u0441\u0442\u044C: ${Math.round(ap.snow.opacity * 100)}%`,
          0.1,
          1,
          0.05,
          ap.snow.opacity,
          (v) => this.store.updateAppearance({ snow: { ...ap.snow, opacity: v } })
        );
        fxCard.appendChild(snowGrid);
      }
      body.appendChild(fxCard);
    }
    renderTrackRow(rec, context, libraryList, libraryIndex) {
      const wrapper = document.createElement("div");
      wrapper.style.display = "flex";
      wrapper.style.flexDirection = "column";
      wrapper.style.gap = "6px";
      const engState = this.engine.getState();
      const isActive = engState.activeRecord?.id === rec.id && engState.mode !== "idle";
      const row = document.createElement("div");
      row.className = isActive ? "sl-track-row sl-active-row" : "sl-track-row";
      const cover = document.createElement("div");
      cover.className = "sl-cover";
      if (rec.coverUrl) {
        const img = document.createElement("img");
        img.src = rec.coverUrl;
        img.alt = "";
        cover.appendChild(img);
      } else {
        cover.textContent = "\u266A";
      }
      row.appendChild(cover);
      const info = document.createElement("div");
      info.className = "sl-track-info";
      const title = document.createElement("div");
      title.className = "sl-track-title";
      title.textContent = rec.title + (rec.version ? ` (${rec.version})` : "");
      info.appendChild(title);
      const sub = document.createElement("div");
      sub.className = "sl-track-sub";
      sub.textContent = rec.artist || "\u0418\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044C \u043D\u0435 \u0443\u043A\u0430\u0437\u0430\u043D";
      info.appendChild(sub);
      const meta = document.createElement("div");
      meta.className = "sl-track-meta";
      const srcBadge = document.createElement("span");
      srcBadge.className = "sl-badge sl-badge-muted";
      srcBadge.textContent = rec.sourceType === "https_url" ? rec.sources[0]?.label || "HTTPS" : rec.sourceType === "local_handle" ? `\u0424\u0430\u0439\u043B: ${rec.fileName || "\u0434\u0438\u0441\u043A"}` : `\u041A\u043E\u043F\u0438\u044F: ${rec.fileName || "\u0431\u0430\u0437\u0430"}`;
      meta.appendChild(srcBadge);
      if (context === "replacements" || rec.spotifyTrackId) {
        const st = statusLabel(rec.spotifyMatchStatus);
        const stBadge = document.createElement("span");
        stBadge.className = st.cls;
        stBadge.textContent = st.text;
        if (rec.spotifyMatchReason) stBadge.title = rec.spotifyMatchReason;
        meta.appendChild(stBadge);
      }
      if (rec.spotifyTrackId) {
        const spBadge = document.createElement("span");
        spBadge.className = rec.replacementEnabled ? "sl-badge" : "sl-badge sl-badge-muted";
        spBadge.textContent = `Spotify: ${rec.spotifyTrackId.slice(0, 8)}\u2026`;
        spBadge.title = rec.spotifyUri || rec.spotifyTrackId;
        meta.appendChild(spBadge);
      }
      info.appendChild(meta);
      if (rec.spotifyMatchReason && rec.spotifyMatchStatus !== "verified" && context === "replacements") {
        const reasonEl = document.createElement("div");
        reasonEl.className = "sl-hint";
        reasonEl.textContent = rec.spotifyMatchReason;
        info.appendChild(reasonEl);
      }
      row.appendChild(info);
      const actions = document.createElement("div");
      actions.className = "sl-track-actions";
      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = isActive && engState.isPlaying ? "sl-btn sl-btn-primary sl-btn-sm" : "sl-btn sl-btn-sm";
      playBtn.textContent = isActive && engState.isPlaying ? "\u23F8" : "\u25B6";
      playBtn.setAttribute("aria-label", `\u0412\u043E\u0441\u043F\u0440\u043E\u0438\u0437\u0432\u0435\u0441\u0442\u0438 ${rec.title}`);
      playBtn.onclick = () => {
        if (isActive) {
          this.engine.togglePlay();
        } else if (context === "library" && libraryList && typeof libraryIndex === "number") {
          void this.engine.playLibraryTracks(libraryList, libraryIndex);
        } else {
          void this.engine.playLibraryTracks([rec], 0);
        }
      };
      actions.appendChild(playBtn);
      if (rec.spotifyTrackId) {
        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        toggleBtn.className = rec.replacementEnabled ? "sl-btn sl-btn-primary sl-btn-sm" : "sl-btn sl-btn-sm";
        toggleBtn.textContent = rec.replacementEnabled ? "\u0412\u043A\u043B" : "\u0412\u044B\u043A\u043B";
        toggleBtn.onclick = () => {
          this.store.updateTrack(rec.id, { replacementEnabled: !rec.replacementEnabled });
        };
        actions.appendChild(toggleBtn);
      }
      if (context === "replacements") {
        const recheckBtn = document.createElement("button");
        recheckBtn.type = "button";
        recheckBtn.className = "sl-btn sl-btn-sm";
        recheckBtn.disabled = this.busy;
        recheckBtn.textContent = "\u041F\u0440\u043E\u0432\u0435\u0440\u0438\u0442\u044C ID";
        recheckBtn.onclick = () => void this.recheckRecord(rec.id);
        actions.appendChild(recheckBtn);
      } else if (!rec.spotifyTrackId) {
        const bindBtn = document.createElement("button");
        bindBtn.type = "button";
        bindBtn.className = "sl-btn sl-btn-sm";
        bindBtn.textContent = "\u041D\u0430\u0437\u043D\u0430\u0447\u0438\u0442\u044C \u0437\u0430\u043C\u0435\u043D\u043E\u0439";
        bindBtn.onclick = () => {
          const d = recordToDraft(rec);
          const snap = readSpicetifyTrackSnapshot();
          if (snap?.uri && parseSpotifyTrackInput(snap.uri)) {
            d.spotifyInput = snap.uri;
            d.replacementEnabled = true;
          }
          this.draft = d;
          this.statusMessage = null;
          this.render();
        };
        actions.appendChild(bindBtn);
      }
      const checkBtn = document.createElement("button");
      checkBtn.type = "button";
      checkBtn.className = "sl-btn sl-btn-sm";
      checkBtn.textContent = "\u0418\u0441\u0442\u043E\u0447\u043D\u0438\u043A";
      checkBtn.onclick = async () => {
        checkBtn.disabled = true;
        checkBtn.textContent = "\u2026";
        const res = await checkRecordSource(rec);
        this.statusMessage = { ok: res.ok, text: `${rec.title}: ${res.message}` };
        this.render();
      };
      actions.appendChild(checkBtn);
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "sl-btn sl-btn-sm";
      editBtn.textContent = "\u0418\u0437\u043C.";
      editBtn.onclick = () => {
        this.draft = recordToDraft(rec);
        this.statusMessage = null;
        this.render();
      };
      actions.appendChild(editBtn);
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "sl-btn sl-btn-danger sl-btn-sm";
      delBtn.textContent = "\u0423\u0434\u0430\u043B\u0438\u0442\u044C";
      delBtn.onclick = async () => {
        if (isActive) this.engine.stopToIdle();
        await this.store.deleteTrack(rec.id);
        this.statusMessage = {
          ok: true,
          text: `\u0417\u0430\u043F\u0438\u0441\u044C \xAB${rec.title}\xBB \u0443\u0434\u0430\u043B\u0435\u043D\u0430 \u0438\u0437 LibertyDB (\u0438\u0441\u0445\u043E\u0434\u043D\u044B\u0439 \u0444\u0430\u0439\u043B \u043D\u0430 \u0434\u0438\u0441\u043A\u0435 \u0441\u043E\u0445\u0440\u0430\u043D\u0451\u043D).`
        };
        this.render();
      };
      actions.appendChild(delBtn);
      row.appendChild(actions);
      wrapper.appendChild(row);
      if (context === "replacements" && (rec.spotifyMatchStatus === "ambiguous" || rec.spotifyMatchStatus === "mismatch") && rec.spotifyMatchCandidates.length > 0) {
        const candCard = document.createElement("div");
        candCard.className = "sl-card";
        candCard.style.marginLeft = "20px";
        const hdr = document.createElement("div");
        hdr.className = "sl-hint";
        hdr.textContent = "\u041A\u0430\u043D\u0434\u0438\u0434\u0430\u0442\u044B \u0432 Spotify \u2014 \u0432\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u043F\u043E\u0434\u0445\u043E\u0434\u044F\u0449\u0438\u0439 \u0442\u0440\u0435\u043A \u0434\u043B\u044F \u043F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0435\u043D\u0438\u044F:";
        candCard.appendChild(hdr);
        for (const c of rec.spotifyMatchCandidates.slice(0, 4)) {
          const cRow = document.createElement("div");
          cRow.className = "sl-toolbar";
          const cText = document.createElement("span");
          cText.style.flex = "1";
          cText.style.fontSize = "12px";
          const expTag = c.track.explicit === true ? " [E]" : c.track.explicit === false ? " [Clean]" : "";
          cText.textContent = `${c.track.artists.join(", ")} \u2014 ${c.track.title}${expTag} (${formatDurationMs(c.track.durationMs)}) \u2022 ${Math.round(c.score * 100)}% \u2022 ${c.reason}`;
          cRow.appendChild(cText);
          const pickBtn = document.createElement("button");
          pickBtn.type = "button";
          pickBtn.className = "sl-btn sl-btn-primary sl-btn-sm";
          pickBtn.textContent = "\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044C";
          pickBtn.onclick = () => {
            this.store.bindSpotifyId(rec.id, c.track.id, true, c.track);
            this.statusMessage = {
              ok: true,
              text: `\u041F\u043E\u0434\u0442\u0432\u0435\u0440\u0436\u0434\u0451\u043D Spotify ID ${c.track.id} (${c.track.artists.join(", ")} \u2014 ${c.track.title}).`
            };
            const freshSnap = readSpicetifyTrackSnapshot();
            if (freshSnap && !freshSnap.isPaused) void this.engine.onSpotifySongChange(freshSnap);
            this.render();
          };
          cRow.appendChild(pickBtn);
          candCard.appendChild(cRow);
        }
        wrapper.appendChild(candCard);
      }
      return wrapper;
    }
    renderForm(draft) {
      const card = document.createElement("div");
      card.className = "sl-card";
      const heading = document.createElement("div");
      heading.style.display = "flex";
      heading.style.justifyContent = "space-between";
      heading.style.alignItems = "center";
      const h3 = document.createElement("strong");
      h3.textContent = draft.editingId ? "\u0420\u0435\u0434\u0430\u043A\u0442\u0438\u0440\u043E\u0432\u0430\u043D\u0438\u0435 \u0437\u0430\u043F\u0438\u0441\u0438 LibertyDB" : "\u041D\u043E\u0432\u0430\u044F \u0437\u0430\u043F\u0438\u0441\u044C LibertyDB";
      heading.appendChild(h3);
      const cancelTop = document.createElement("button");
      cancelTop.type = "button";
      cancelTop.className = "sl-btn sl-btn-sm";
      cancelTop.textContent = "\u041D\u0430\u0437\u0430\u0434";
      cancelTop.onclick = () => {
        this.draft = null;
        this.statusMessage = null;
        this.render();
      };
      heading.appendChild(cancelTop);
      card.appendChild(heading);
      const grid = document.createElement("div");
      grid.className = "sl-form-grid";
      const spField = document.createElement("div");
      spField.className = "sl-field";
      const spLabel = document.createElement("label");
      spLabel.className = "sl-label";
      spLabel.textContent = "Spotify Track ID / URI / \u0441\u0441\u044B\u043B\u043A\u0430";
      spField.appendChild(spLabel);
      const spRow = document.createElement("div");
      spRow.className = "sl-toolbar";
      const spInput = document.createElement("input");
      spInput.className = "sl-input sl-input-grow";
      spInput.placeholder = "spotify:track:... \u0438\u043B\u0438 https://open.spotify.com/track/...";
      spInput.value = draft.spotifyInput;
      spInput.oninput = () => {
        draft.spotifyInput = spInput.value;
        if (parseSpotifyTrackInput(spInput.value)) {
          draft.replacementEnabled = true;
        }
      };
      spRow.appendChild(spInput);
      const useCurBtn = document.createElement("button");
      useCurBtn.type = "button";
      useCurBtn.className = "sl-btn sl-btn-sm";
      useCurBtn.textContent = "\u0422\u0435\u043A\u0443\u0449\u0438\u0439";
      useCurBtn.onclick = () => {
        const snap = readSpicetifyTrackSnapshot();
        if (!snap?.uri || !parseSpotifyTrackInput(snap.uri)) {
          this.statusMessage = { ok: false, text: "\u0421\u0435\u0439\u0447\u0430\u0441 \u0432 Spotify \u043D\u0435 \u0432\u044B\u0431\u0440\u0430\u043D \u043E\u0431\u044B\u0447\u043D\u044B\u0439 \u0442\u0440\u0435\u043A." };
          this.render();
          return;
        }
        draft.spotifyInput = snap.uri;
        if (!draft.title) draft.title = snap.title;
        if (!draft.artist) draft.artist = snap.artist;
        draft.replacementEnabled = true;
        this.render();
      };
      spRow.appendChild(useCurBtn);
      spField.appendChild(spRow);
      grid.appendChild(spField);
      grid.appendChild(this.makeTextField("\u041D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 *", draft.title, "\u041D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u043F\u0435\u0441\u043D\u0438", (v) => draft.title = v));
      grid.appendChild(this.makeTextField("\u0418\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044C", draft.artist, "\u0418\u043C\u044F \u0438\u0441\u043F\u043E\u043B\u043D\u0438\u0442\u0435\u043B\u044F", (v) => draft.artist = v));
      grid.appendChild(this.makeTextField("\u0410\u043B\u044C\u0431\u043E\u043C", draft.album, "\u041D\u0435\u043E\u0431\u044F\u0437\u0430\u0442\u0435\u043B\u044C\u043D\u043E", (v) => draft.album = v));
      grid.appendChild(
        this.makeTextField("\u0412\u0435\u0440\u0441\u0438\u044F \u0437\u0430\u043F\u0438\u0441\u0438", draft.version, "\u041E\u0440\u0438\u0433\u0438\u043D\u0430\u043B, Remix, Live, Remaster\u2026", (v) => draft.version = v)
      );
      grid.appendChild(this.makeTextField("\u041E\u0431\u043B\u043E\u0436\u043A\u0430 (HTTPS URL)", draft.coverUrl, "https://\u2026", (v) => draft.coverUrl = v));
      grid.appendChild(
        this.makeTextField("\u0421\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u0442\u0435\u043A\u0441\u0442 (.lrc / .json, \u043D\u0435\u043E\u0431\u044F\u0437\u0430\u0442\u0435\u043B\u044C\u043D\u043E)", draft.lyricsUrl, "https://\u2026/track.lrc", (v) => draft.lyricsUrl = v)
      );
      grid.appendChild(
        this.makeTextField("\u0421\u043C\u0435\u0449\u0435\u043D\u0438\u0435 \u0442\u0435\u043A\u0441\u0442\u0430 (\u043C\u0441)", draft.lyricsOffsetMs, "0", (v) => draft.lyricsOffsetMs = v)
      );
      card.appendChild(grid);
      const srcCard = document.createElement("div");
      srcCard.className = "sl-field";
      const srcLabel = document.createElement("span");
      srcLabel.className = "sl-label";
      srcLabel.textContent = "\u0418\u0441\u0442\u043E\u0447\u043D\u0438\u043A \u0430\u0443\u0434\u0438\u043E";
      srcCard.appendChild(srcLabel);
      const srcRow = document.createElement("div");
      srcRow.className = "sl-toolbar";
      const modeSelect = document.createElement("select");
      modeSelect.className = "sl-select";
      modeSelect.setAttribute("aria-label", "\u0422\u0438\u043F \u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A\u0430 \u0430\u0443\u0434\u0438\u043E");
      for (const [val, label] of [
        ["local_handle", "\u041B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0444\u0430\u0439\u043B (\u0441\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u0434\u0438\u0441\u043A)"],
        ["local_blob", "\u041B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0444\u0430\u0439\u043B (\u043A\u043E\u043F\u0438\u044F \u0432 \u0431\u0430\u0437\u0435)"],
        ["https_url", "\u041F\u0440\u044F\u043C\u043E\u0439 HTTPS URL"]
      ]) {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = label;
        opt.selected = draft.sourceType === val;
        modeSelect.appendChild(opt);
      }
      modeSelect.onchange = () => {
        draft.sourceType = modeSelect.value;
        this.render();
      };
      srcRow.appendChild(modeSelect);
      if (draft.sourceType === "https_url") {
        const urlInput = document.createElement("input");
        urlInput.className = "sl-input sl-input-grow";
        urlInput.placeholder = "https://example.com/track.mp3";
        urlInput.value = draft.audioUrl;
        urlInput.oninput = () => draft.audioUrl = urlInput.value;
        srcRow.appendChild(urlInput);
      } else {
        const pickBtn = document.createElement("button");
        pickBtn.type = "button";
        pickBtn.className = "sl-btn";
        pickBtn.textContent = draft.fileName ? `\u0424\u0430\u0439\u043B: ${draft.fileName} (\u0432\u044B\u0431\u0440\u0430\u0442\u044C \u0434\u0440\u0443\u0433\u043E\u0439)` : "\u0412\u044B\u0431\u0440\u0430\u0442\u044C \u0430\u0443\u0434\u0438\u043E\u0444\u0430\u0439\u043B\u2026";
        pickBtn.onclick = async () => {
          const picked = await pickLocalAudioFile(draft.sourceType === "local_blob");
          if (!picked) return;
          draft.sourceType = picked.sourceType;
          draft.mediaKey = picked.mediaKey;
          draft.fileName = picked.fileName;
          draft.mimeType = picked.mimeType;
          if (!draft.title) draft.title = picked.title;
          if (!draft.artist) draft.artist = picked.artist;
          if (!draft.coverUrl && picked.coverDataUrl) draft.coverUrl = picked.coverDataUrl;
          this.render();
        };
        srcRow.appendChild(pickBtn);
      }
      srcCard.appendChild(srcRow);
      card.appendChild(srcCard);
      const flags = document.createElement("div");
      flags.className = "sl-toolbar";
      const libLabel = document.createElement("label");
      libLabel.className = "sl-switch-label";
      const libCb = document.createElement("input");
      libCb.type = "checkbox";
      libCb.checked = draft.inLibrary;
      libCb.onchange = () => draft.inLibrary = libCb.checked;
      libLabel.appendChild(libCb);
      libLabel.appendChild(document.createTextNode("\u041F\u043E\u043A\u0430\u0437\u044B\u0432\u0430\u0442\u044C \u0432 \xAB\u041B\u0438\u0447\u043D\u043E\u0439 \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0435\xBB"));
      flags.appendChild(libLabel);
      const repLabel = document.createElement("label");
      repLabel.className = "sl-switch-label";
      const repCb = document.createElement("input");
      repCb.type = "checkbox";
      repCb.checked = draft.replacementEnabled;
      repCb.onchange = () => draft.replacementEnabled = repCb.checked;
      repLabel.appendChild(repCb);
      repLabel.appendChild(document.createTextNode("\u0412\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u0430\u0432\u0442\u043E\u0437\u0430\u043C\u0435\u043D\u0443 \u0434\u043B\u044F \u0442\u0440\u0435\u043A\u0430 Spotify"));
      flags.appendChild(repLabel);
      card.appendChild(flags);
      const footer = document.createElement("div");
      footer.className = "sl-toolbar";
      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "sl-btn sl-btn-primary";
      saveBtn.textContent = "\u0421\u043E\u0445\u0440\u0430\u043D\u0438\u0442\u044C";
      saveBtn.onclick = () => this.saveDraft(draft);
      footer.appendChild(saveBtn);
      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "sl-btn";
      cancelBtn.textContent = "\u041E\u0442\u043C\u0435\u043D\u0430";
      cancelBtn.onclick = () => {
        this.draft = null;
        this.statusMessage = null;
        this.render();
      };
      footer.appendChild(cancelBtn);
      card.appendChild(footer);
      return card;
    }
    makeTextField(label, value, placeholder, onChange) {
      const field = document.createElement("div");
      field.className = "sl-field";
      const lbl = document.createElement("label");
      lbl.className = "sl-label";
      lbl.textContent = label;
      const input = document.createElement("input");
      input.className = "sl-input";
      input.value = value;
      input.placeholder = placeholder;
      input.oninput = () => onChange(input.value);
      field.appendChild(lbl);
      field.appendChild(input);
      return field;
    }
    saveDraft(draft) {
      const title = draft.title.trim();
      if (!title) {
        this.statusMessage = { ok: false, text: "\u0423\u043A\u0430\u0436\u0438\u0442\u0435 \u043D\u0430\u0437\u0432\u0430\u043D\u0438\u0435 \u043F\u0435\u0441\u043D\u0438." };
        this.render();
        return;
      }
      let spotifyTrackId = null;
      if (draft.spotifyInput.trim()) {
        if (isYandexTrackId(draft.spotifyInput.trim())) {
          this.statusMessage = {
            ok: false,
            text: "\u0427\u0438\u0441\u043B\u043E\u0432\u043E\u0439 ID \u043D\u0435 \u044F\u0432\u043B\u044F\u0435\u0442\u0441\u044F Spotify Track ID. \u0423\u043A\u0430\u0436\u0438\u0442\u0435 22-\u0441\u0438\u043C\u0432\u043E\u043B\u044C\u043D\u044B\u0439 Spotify Track ID, URI \u0438\u043B\u0438 \u0441\u0441\u044B\u043B\u043A\u0443 open.spotify.com/track/\u2026"
          };
          this.render();
          return;
        }
        const parsed = parseSpotifyTrackInput(draft.spotifyInput);
        if (!parsed) {
          this.statusMessage = { ok: false, text: "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u044B\u0439 Spotify URI, ID \u0438\u043B\u0438 \u0441\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u0442\u0440\u0435\u043A." };
          this.render();
          return;
        }
        spotifyTrackId = parsed.id;
      }
      let audioUrl = null;
      if (draft.sourceType === "https_url") {
        const check = validateHttpsAudioUrl(draft.audioUrl);
        if (!check.valid || !check.normalized) {
          this.statusMessage = { ok: false, text: check.error || "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u0430\u044F HTTPS-\u0441\u0441\u044B\u043B\u043A\u0430." };
          this.render();
          return;
        }
        audioUrl = check.normalized;
      } else if (!draft.mediaKey) {
        this.statusMessage = { ok: false, text: "\u0412\u044B\u0431\u0435\u0440\u0438\u0442\u0435 \u043B\u043E\u043A\u0430\u043B\u044C\u043D\u044B\u0439 \u0430\u0443\u0434\u0438\u043E\u0444\u0430\u0439\u043B." };
        this.render();
        return;
      }
      const coverCheck = validateCoverUrl(draft.coverUrl);
      if (!coverCheck.valid) {
        this.statusMessage = { ok: false, text: coverCheck.error || "\u041D\u0435\u043A\u043E\u0440\u0440\u0435\u043A\u0442\u043D\u0430\u044F \u0441\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u043E\u0431\u043B\u043E\u0436\u043A\u0443." };
        this.render();
        return;
      }
      let lyrics = null;
      if (draft.lyricsUrl.trim()) {
        const lCheck = validateHttpsAudioUrl(draft.lyricsUrl);
        if (!lCheck.valid || !lCheck.normalized) {
          this.statusMessage = { ok: false, text: "\u0421\u0441\u044B\u043B\u043A\u0430 \u043D\u0430 \u0442\u0435\u043A\u0441\u0442 \u0434\u043E\u043B\u0436\u043D\u0430 \u0438\u0441\u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u044C HTTPS." };
          this.render();
          return;
        }
        lyrics = {
          url: lCheck.normalized,
          format: draft.lyricsFormat,
          offsetMs: Number(draft.lyricsOffsetMs) || 0
        };
      }
      const payload = {
        spotifyTrackId,
        spotifyMatchStatus: "unverified",
        spotifyMatchManuallyConfirmed: Boolean(spotifyTrackId),
        title,
        artist: draft.artist.trim(),
        album: draft.album.trim() || null,
        version: draft.version.trim(),
        isrc: draft.isrc.trim() || null,
        coverUrl: coverCheck.normalized,
        durationMs: null,
        sourceType: draft.sourceType,
        audioUrl,
        lyrics,
        mediaKey: draft.sourceType === "https_url" ? null : draft.mediaKey,
        fileName: draft.sourceType === "https_url" ? null : draft.fileName,
        mimeType: draft.sourceType === "https_url" ? null : draft.mimeType,
        inLibrary: draft.inLibrary || !spotifyTrackId,
        replacementEnabled: Boolean(spotifyTrackId && draft.replacementEnabled),
        origin: draft.origin,
        originUrl: draft.originUrl || audioUrl
      };
      let savedId;
      if (draft.editingId) {
        this.store.updateTrack(draft.editingId, payload);
        savedId = draft.editingId;
        this.statusMessage = { ok: true, text: `\u0417\u0430\u043F\u0438\u0441\u044C \xAB${title}\xBB \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0430.` };
      } else {
        const created = this.store.addTrack(payload);
        savedId = created.id;
        this.statusMessage = { ok: true, text: `\u0417\u0430\u043F\u0438\u0441\u044C \xAB${title}\xBB \u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D\u0430 \u0432 LibertyDB.` };
      }
      this.draft = null;
      this.render();
      if (spotifyTrackId && payload.replacementEnabled) {
        const snap = readSpicetifyTrackSnapshot();
        if (snap && !snap.isPaused && parseSpotifyTrackInput(snap.uri)?.id === spotifyTrackId) {
          void this.engine.onSpotifySongChange(snap);
        }
        void this.recheckRecord(savedId);
      }
    }
    renderImportExportTab(body) {
      const dbCard = document.createElement("div");
      dbCard.className = "sl-card";
      const dbTitle = document.createElement("strong");
      dbTitle.textContent = "\u0420\u0435\u0437\u0435\u0440\u0432\u043D\u0430\u044F \u043A\u043E\u043F\u0438\u044F LibertyDB (\u0432\u0435\u0440\u0441\u0438\u043E\u043D\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0439 JSON v3, \u0442\u043E\u043B\u044C\u043A\u043E Spotify Track ID)";
      dbCard.appendChild(dbTitle);
      const dbHint = document.createElement("div");
      dbHint.className = "sl-hint";
      dbHint.textContent = "\u042D\u043A\u0441\u043F\u043E\u0440\u0442 \u0441\u043E\u0434\u0435\u0440\u0436\u0438\u0442 \u0432\u0430\u0448\u0438 \u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0435 \u0437\u0430\u043F\u0438\u0441\u0438, \u043B\u0438\u0447\u043D\u0443\u044E \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0443 \u0438 \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u044F \u0431\u0435\u0437 \u0441\u0442\u043E\u0440\u043E\u043D\u043D\u0438\u0445 ID \u0438 \u0431\u0435\u0437 \u0441\u0435\u043A\u0440\u0435\u0442\u043E\u0432. \u0421\u0442\u0430\u0440\u044B\u0435 \u0444\u0430\u0439\u043B\u044B v1/v2 \u043C\u0438\u0433\u0440\u0438\u0440\u0443\u044E\u0442\u0441\u044F \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438.";
      dbCard.appendChild(dbHint);
      const dbRow = document.createElement("div");
      dbRow.className = "sl-toolbar";
      const exportBtn = document.createElement("button");
      exportBtn.type = "button";
      exportBtn.className = "sl-btn sl-btn-primary";
      exportBtn.textContent = "\u042D\u043A\u0441\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u0442\u044C LibertyDB (.json)";
      exportBtn.onclick = () => {
        const snapshot = this.store.exportSnapshot();
        const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `liberty-db-${(/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1e3);
        this.statusMessage = { ok: true, text: `\u042D\u043A\u0441\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u043D\u043E \u0437\u0430\u043F\u0438\u0441\u0435\u0439: ${snapshot.tracks.length}.` };
        this.render();
      };
      dbRow.appendChild(exportBtn);
      const importBtn = document.createElement("button");
      importBtn.type = "button";
      importBtn.className = "sl-btn";
      importBtn.textContent = "\u0418\u043C\u043F\u043E\u0440\u0442\u0438\u0440\u043E\u0432\u0430\u0442\u044C LibertyDB (.json)";
      importBtn.onclick = () => this.pickJsonFile((raw) => {
        const summary = this.store.importSnapshot(raw);
        const errPart = summary.errors.length ? ` \u041E\u0448\u0438\u0431\u043A\u0438: ${summary.errors.slice(0, 3).join("; ")}` : "";
        this.statusMessage = {
          ok: summary.errors.length === 0 || summary.added > 0 || summary.updated > 0,
          text: `\u0418\u043C\u043F\u043E\u0440\u0442 LibertyDB: \u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D\u043E ${summary.added}, \u043E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u043E ${summary.updated}, \u043F\u0440\u043E\u043F\u0443\u0449\u0435\u043D\u043E ${summary.skipped}, \u043C\u0438\u0433\u0440\u0438\u0440\u043E\u0432\u0430\u043D\u043E ${summary.migrated}, \u043E\u0448\u0438\u0431\u043E\u043A ${summary.invalid}.${errPart}`
        };
        this.render();
      });
      dbRow.appendChild(importBtn);
      dbCard.appendChild(dbRow);
      body.appendChild(dbCard);
      const remoteCard = document.createElement("div");
      remoteCard.className = "sl-card";
      const remoteTitle = document.createElement("strong");
      remoteTitle.textContent = "\u0426\u0435\u043D\u0442\u0440\u0430\u043B\u0438\u0437\u043E\u0432\u0430\u043D\u043D\u0430\u044F \u0431\u0430\u0437\u0430 SpotifyLibertyDB";
      remoteCard.appendChild(remoteTitle);
      const remoteHint = document.createElement("div");
      remoteHint.className = "sl-hint";
      remoteHint.textContent = "\u041E\u0441\u043D\u043E\u0432\u043D\u0430\u044F \u0431\u0430\u0437\u0430 \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043D\u044B\u0445 \u0437\u0430\u043C\u0435\u043D \u0437\u0430\u0433\u0440\u0443\u0436\u0430\u0435\u0442\u0441\u044F \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438 \u0438\u0437 SpotifyLibertyDB \u043F\u043E Spotify Track ID. \u0414\u043B\u044F \u043A\u043E\u043D\u0432\u0435\u0440\u0442\u0430\u0446\u0438\u0438 \u0441\u0442\u043E\u0440\u043E\u043D\u043D\u0438\u0445 \u043A\u0430\u0442\u0430\u043B\u043E\u0433\u043E\u0432 \u0438\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0435\u0442\u0441\u044F \u043E\u0442\u0434\u0435\u043B\u044C\u043D\u044B\u0439 \u0441\u043A\u0440\u0438\u043F\u0442 scripts/convert-ym-db.mjs.";
      remoteCard.appendChild(remoteHint);
      body.appendChild(remoteCard);
    }
    pickJsonFile(onLoaded) {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "application/json,.json";
      input.style.display = "none";
      document.body.appendChild(input);
      input.onchange = async () => {
        const file = input.files?.[0];
        input.remove();
        if (!file) return;
        try {
          const text = await file.text();
          onLoaded(JSON.parse(text));
        } catch {
          this.statusMessage = { ok: false, text: "\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0440\u0430\u0437\u043E\u0431\u0440\u0430\u0442\u044C JSON-\u0444\u0430\u0439\u043B." };
          this.render();
        }
      };
      input.click();
    }
    renderSettingsTab(body) {
      const settings = this.store.getSettings();
      const engState = this.engine.getState();
      const card = document.createElement("div");
      card.className = "sl-card";
      const addToggle = (label, checked, onChange) => {
        const lbl = document.createElement("label");
        lbl.className = "sl-switch-label";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = checked;
        cb.onchange = () => onChange(cb.checked);
        lbl.appendChild(cb);
        lbl.appendChild(document.createTextNode(label));
        card.appendChild(lbl);
      };
      addToggle(
        "\u0412\u043A\u043B\u044E\u0447\u0438\u0442\u044C \u0430\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0443\u044E \u0437\u0430\u043C\u0435\u043D\u0443 \u0442\u0440\u0435\u043A\u043E\u0432",
        settings.globalReplacementsEnabled,
        (v) => this.store.updateSettings({ globalReplacementsEnabled: v })
      );
      addToggle(
        "\u0412\u043E\u0441\u0441\u0442\u0430\u043D\u0430\u0432\u043B\u0438\u0432\u0430\u0442\u044C \u0448\u0442\u0430\u0442\u043D\u044B\u0439 \u0442\u0440\u0435\u043A Spotify \u043F\u0440\u0438 \u043E\u0448\u0438\u0431\u043A\u0435 \u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A\u0430",
        settings.fallbackToSpotifyOnError,
        (v) => this.store.updateSettings({ fallbackToSpotifyOnError: v })
      );
      addToggle(
        "\u041F\u043E\u043A\u0430\u0437\u044B\u0432\u0430\u0442\u044C \u0438\u043D\u0434\u0438\u043A\u0430\u0442\u043E\u0440 \u0430\u043A\u0442\u0438\u0432\u043D\u043E\u0439 \u0437\u0430\u043C\u0435\u043D\u044B \u0432 \u0448\u0442\u0430\u0442\u043D\u043E\u043C \u043F\u043B\u0435\u0435\u0440\u0435 Spotify",
        settings.showActiveIndicator,
        (v) => this.store.updateSettings({ showActiveIndicator: v })
      );
      addToggle(
        "\u0421\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0438\u0440\u043E\u0432\u0430\u0442\u044C \u0442\u0435\u043A\u0441\u0442 \u043F\u0435\u0441\u043D\u0438 \u0432 \u0448\u0442\u0430\u0442\u043D\u043E\u043C \u0440\u0430\u0437\u0434\u0435\u043B\u0435 Spotify",
        settings.enableSyncedLyrics,
        (v) => this.store.updateSettings({ enableSyncedLyrics: v })
      );
      addToggle(
        "\u0410\u0432\u0442\u043E\u043C\u0430\u0442\u0438\u0447\u0435\u0441\u043A\u0438 \u043E\u0431\u043D\u043E\u0432\u043B\u044F\u0442\u044C SpotifyLibertyDB \u043F\u0440\u0438 \u0437\u0430\u043F\u0443\u0441\u043A\u0435 (\u0440\u0430\u0437 \u0432 30 \u043C\u0438\u043D)",
        settings.autoRefreshRemoteDb,
        (v) => this.store.updateSettings({ autoRefreshRemoteDb: v })
      );
      const qField = document.createElement("div");
      qField.className = "sl-field";
      const qLbl = document.createElement("label");
      qLbl.className = "sl-label";
      qLbl.textContent = "\u041F\u0440\u0435\u0434\u043F\u043E\u0447\u0442\u0438\u0442\u0435\u043B\u044C\u043D\u043E\u0435 \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u043E \u0430\u0443\u0434\u0438\u043E \u043F\u043E \u0443\u043C\u043E\u043B\u0447\u0430\u043D\u0438\u044E";
      const qSel = document.createElement("select");
      qSel.className = "sl-select";
      for (const key of ["auto", "lossless", "high", "standard", "low"]) {
        const opt = document.createElement("option");
        opt.value = key;
        opt.textContent = QUALITY_LABELS[key];
        opt.selected = settings.preferredAudioQuality === key;
        qSel.appendChild(opt);
      }
      qSel.onchange = () => {
        const pref = qSel.value;
        this.store.updateSettings({ preferredAudioQuality: pref });
        if (this.engine.getState().mode !== "idle") {
          void this.engine.switchQuality(pref);
        }
      };
      qField.appendChild(qLbl);
      qField.appendChild(qSel);
      const qNote = document.createElement("div");
      qNote.className = "sl-hint";
      qNote.textContent = engState.activeQuality ? `\u0422\u0435\u043A\u0443\u0449\u0438\u0439 \u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A: ${engState.activeQuality.variant.label} (${engState.activeQuality.reason})` : "\u0415\u0441\u043B\u0438 \u0443 \u0442\u0440\u0435\u043A\u0430 \u0434\u043E\u0441\u0442\u0443\u043F\u043D\u043E \u043D\u0435\u0441\u043A\u043E\u043B\u044C\u043A\u043E \u0438\u0441\u0442\u043E\u0447\u043D\u0438\u043A\u043E\u0432 \u0440\u0430\u0437\u043D\u043E\u0433\u043E \u043A\u0430\u0447\u0435\u0441\u0442\u0432\u0430, \u0432\u044B\u0431\u0438\u0440\u0430\u0435\u0442\u0441\u044F \u0441\u043E\u043E\u0442\u0432\u0435\u0442\u0441\u0442\u0432\u0443\u044E\u0449\u0438\u0439 \u0432\u0430\u0440\u0438\u0430\u043D\u0442; \u043F\u0440\u0438 \u043E\u0434\u043D\u043E\u043C \u0444\u0430\u0439\u043B\u0435 \u043E\u0442\u043E\u0431\u0440\u0430\u0436\u0430\u044E\u0442\u0441\u044F \u0435\u0433\u043E \u0440\u0435\u0430\u043B\u044C\u043D\u044B\u0435 \u043F\u0430\u0440\u0430\u043C\u0435\u0442\u0440\u044B.";
      qField.appendChild(qNote);
      card.appendChild(qField);
      const offField = document.createElement("div");
      offField.className = "sl-field";
      const offLbl = document.createElement("label");
      offLbl.className = "sl-label";
      offLbl.textContent = `\u0421\u043C\u0435\u0449\u0435\u043D\u0438\u0435 \u0441\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0430\u0446\u0438\u0438 \u0442\u0435\u043A\u0441\u0442\u0430: ${settings.lyricsOffsetMs > 0 ? "+" : ""}${settings.lyricsOffsetMs} \u043C\u0441`;
      const offRange = document.createElement("input");
      offRange.type = "range";
      offRange.min = "-3000";
      offRange.max = "3000";
      offRange.step = "100";
      offRange.value = String(settings.lyricsOffsetMs);
      offRange.onchange = () => this.store.updateSettings({ lyricsOffsetMs: Number(offRange.value) });
      offField.appendChild(offLbl);
      offField.appendChild(offRange);
      card.appendChild(offField);
      card.appendChild(
        this.makeTextField(
          "\u041E\u0441\u043D\u043E\u0432\u043D\u043E\u0439 URL \u0431\u0430\u0437\u044B SpotifyLibertyDB (list.json)",
          settings.remoteLibertyDbUrl,
          "https://raw.githubusercontent.com/wemkk1/SpotifyLibertyDB/main/list.json",
          (v) => {
            if (validateHttpsAudioUrl(v).valid) {
              this.store.updateSettings({ remoteLibertyDbUrl: v.trim() });
            }
          }
        )
      );
      const remoteSt = this.store.getRemoteDb().getState();
      const remoteSyncRow = document.createElement("div");
      remoteSyncRow.className = "sl-row";
      remoteSyncRow.style.marginTop = "8px";
      const remoteMetaText = document.createElement("div");
      remoteMetaText.className = "sl-hint";
      remoteMetaText.style.flex = "1";
      remoteMetaText.textContent = remoteSt.activeCount > 0 ? `\u0411\u0430\u0437\u0430 v${remoteSt.schemaVersion ?? "?"}: ${remoteSt.activeCount} \u0437\u0430\u043C\u0435\u043D \u2022 \u041E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u043E: ${remoteSt.fetchedAt ? new Date(remoteSt.fetchedAt).toLocaleString("ru-RU") : "\u2014"}` : remoteSt.lastError || "\u0411\u0430\u0437\u0430 \u0435\u0449\u0451 \u043D\u0435 \u0437\u0430\u0433\u0440\u0443\u0436\u0435\u043D\u0430.";
      remoteSyncRow.appendChild(remoteMetaText);
      const refreshSettingsBtn = document.createElement("button");
      refreshSettingsBtn.type = "button";
      refreshSettingsBtn.className = "sl-btn sl-btn-primary";
      refreshSettingsBtn.textContent = "\u041E\u0431\u043D\u043E\u0432\u0438\u0442\u044C SpotifyLibertyDB";
      refreshSettingsBtn.disabled = this.busy;
      refreshSettingsBtn.onclick = async () => {
        this.busy = true;
        this.statusMessage = { ok: true, text: "\u041E\u0431\u043D\u043E\u0432\u043B\u0435\u043D\u0438\u0435 SpotifyLibertyDB\u2026" };
        this.render();
        try {
          const res = await this.store.refreshRemoteDb(true);
          this.statusMessage = { ok: res.ok, text: res.message };
        } finally {
          this.busy = false;
          this.render();
        }
      };
      remoteSyncRow.appendChild(refreshSettingsBtn);
      card.appendChild(remoteSyncRow);
      body.appendChild(card);
      const infoCard = document.createElement("div");
      infoCard.className = "sl-card";
      infoCard.innerHTML = `
      <strong>\u0418\u043D\u0442\u0435\u0433\u0440\u0430\u0446\u0438\u044F \u0441\u043E \u0448\u0442\u0430\u0442\u043D\u044B\u043C \u043F\u043B\u0435\u0435\u0440\u043E\u043C, \u0442\u0435\u043A\u0441\u0442\u043E\u043C \u0438 \u0431\u0430\u0437\u043E\u0439</strong>
      <div class="sl-hint">
        \u2022 \u0423\u043F\u0440\u0430\u0432\u043B\u0435\u043D\u0438\u0435 (Play/Pause, \u043F\u0440\u043E\u0431\u0435\u043B, \u043F\u0440\u043E\u0433\u0440\u0435\u0441\u0441 \u0438 \u043F\u0435\u0440\u0435\u043C\u043E\u0442\u043A\u0430, \u0433\u0440\u043E\u043C\u043A\u043E\u0441\u0442\u044C, Next/Prev, \u043F\u043E\u0432\u0442\u043E\u0440, \u043E\u0447\u0435\u0440\u0435\u0434\u044C) \u0438 \u0441\u0438\u043D\u0445\u0440\u043E\u043D\u0438\u0437\u0438\u0440\u043E\u0432\u0430\u043D\u043D\u044B\u0439 \u0442\u0435\u043A\u0441\u0442 \u0440\u0430\u0431\u043E\u0442\u0430\u044E\u0442 \u0432 \u0448\u0442\u0430\u0442\u043D\u043E\u043C \u0438\u043D\u0442\u0435\u0440\u0444\u0435\u0439\u0441\u0435 Spotify.<br/>
        \u2022 \u0420\u0430\u0431\u043E\u0447\u0430\u044F \u0431\u0430\u0437\u0430 \u0438\u0441\u043F\u043E\u043B\u044C\u0437\u0443\u0435\u0442 \u0442\u043E\u043B\u044C\u043A\u043E \u043F\u0440\u043E\u0432\u0435\u0440\u0435\u043D\u043D\u044B\u0435 Spotify Track ID. \u041F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u0442\u0435\u043B\u044C\u0441\u043A\u0438\u0435 \u0437\u0430\u043F\u0438\u0441\u0438 \u0438\u043C\u0435\u044E\u0442 \u043F\u0440\u0438\u043E\u0440\u0438\u0442\u0435\u0442 \u043D\u0430\u0434 \u0443\u0434\u0430\u043B\u0451\u043D\u043D\u043E\u0439 \u0431\u0430\u0437\u043E\u0439 SpotifyLibertyDB.
      </div>
    `;
      body.appendChild(infoCard);
    }
  };

  // src/spotify-liberty/ui/styles.ts
  var STYLE_ELEMENT_ID = "spotify-liberty-styles";
  function injectLibertyStyles() {
    if (document.getElementById(STYLE_ELEMENT_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ELEMENT_ID;
    style.textContent = `
    .sl-overlay {
      position: fixed;
      inset: 0;
      z-index: 9999;
      background: rgba(0, 0, 0, 0.72);
      backdrop-filter: blur(6px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      font-family: var(--sl-font-family, var(--font-family, "Spotify Mix UI", system-ui, -apple-system, sans-serif));
      color: var(--sl-text, var(--spice-text, #ffffff));
    }

    body.sl-no-blur .sl-overlay {
      backdrop-filter: none !important;
    }

    body.sl-no-transitions *,
    body.sl-no-transitions *::before,
    body.sl-no-transitions *::after {
      transition-duration: 0.001ms !important;
      animation-duration: 0.001ms !important;
    }

    .sl-modal {
      width: min(960px, 100%);
      max-height: min(88vh, 800px);
      background: var(--sl-bg, var(--spice-main, #121212));
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 12px;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
    }

    .sl-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 18px;
      background: var(--sl-surface, var(--spice-card, #181818));
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }

    .sl-title-group {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
    }

    .sl-logo {
      width: 24px;
      height: 24px;
      color: var(--sl-accent, var(--spice-button, #1db954));
      flex-shrink: 0;
    }

    .sl-title {
      font-size: 16px;
      font-weight: 700;
      margin: 0;
    }

    .sl-badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      background: color-mix(in srgb, var(--sl-accent, #1db954) 18%, transparent);
      color: var(--sl-accent, var(--spice-button-active, #1ed760));
      white-space: nowrap;
    }

    .sl-badge-muted {
      background: rgba(255, 255, 255, 0.09);
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
    }

    .sl-badge-warn {
      background: rgba(245, 158, 11, 0.18);
      color: #fbbf24;
    }

    .sl-tabs {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      padding: 10px 18px 0;
      background: var(--sl-surface, var(--spice-card, #181818));
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }

    .sl-tab {
      background: transparent;
      border: none;
      border-bottom: 2px solid transparent;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
      padding: 8px 12px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      border-radius: 6px 6px 0 0;
      transition: color 0.15s ease, background 0.15s ease;
    }

    .sl-tab:hover {
      color: var(--sl-text, var(--spice-text, #ffffff));
      background: rgba(255, 255, 255, 0.06);
    }

    .sl-tab[aria-selected="true"] {
      color: var(--sl-text, var(--spice-text, #ffffff));
      border-bottom-color: var(--sl-accent, var(--spice-button, #1db954));
    }

    .sl-body {
      flex: 1;
      overflow-y: auto;
      padding: 16px 18px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .sl-toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }

    .sl-input, .sl-select, .sl-textarea {
      background: rgba(255, 255, 255, 0.07);
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 6px;
      color: var(--sl-text, var(--spice-text, #ffffff));
      padding: 7px 10px;
      font-size: 13px;
      min-height: 34px;
      box-sizing: border-box;
      font-family: inherit;
    }

    .sl-input-grow {
      flex: 1;
      min-width: 180px;
    }

    .sl-select option {
      background: var(--sl-surface, #181818);
      color: var(--sl-text, #ffffff);
    }

    .sl-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      padding: 7px 12px;
      min-height: 34px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(255, 255, 255, 0.08);
      color: var(--sl-text, var(--spice-text, #ffffff));
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      font-family: inherit;
      transition: background 0.15s ease, transform 0.1s ease;
    }

    .sl-btn:hover:not(:disabled) {
      background: rgba(255, 255, 255, 0.16);
    }

    .sl-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .sl-btn-primary {
      background: var(--sl-accent, var(--spice-button, #1db954));
      border-color: transparent;
      color: var(--sl-accent-fg, #000000);
    }

    .sl-btn-primary:hover:not(:disabled) {
      background: var(--sl-accent-hover, var(--spice-button-active, #1ed760));
    }

    .sl-btn-danger {
      background: rgba(239, 68, 68, 0.18);
      border-color: rgba(239, 68, 68, 0.4);
      color: #fca5a5;
    }

    .sl-btn-danger:hover:not(:disabled) {
      background: rgba(239, 68, 68, 0.3);
    }

    .sl-btn-sm {
      padding: 4px 10px;
      min-height: 28px;
      font-size: 11px;
    }

    .sl-overlay button:focus-visible,
    .sl-overlay input:focus-visible,
    .sl-overlay select:focus-visible,
    .sl-overlay textarea:focus-visible,
    .sl-lyric-line:focus-visible {
      outline: 2px solid var(--sl-accent, var(--spice-button-active, #1ed760));
      outline-offset: 2px;
    }

    .sl-card {
      background: var(--sl-surface, var(--spice-card, #181818));
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 8px;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .sl-track-list {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .sl-track-row {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 12px;
      background: rgba(255, 255, 255, 0.04);
      border: 1px solid rgba(255, 255, 255, 0.07);
      border-radius: 8px;
    }

    .sl-track-row.sl-active-row {
      border-color: var(--sl-accent, var(--spice-button, #1db954));
      background: color-mix(in srgb, var(--sl-accent, #1db954) 12%, transparent);
    }

    .sl-cover {
      width: 42px;
      height: 42px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.08);
      object-fit: cover;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 16px;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
      overflow: hidden;
    }

    .sl-cover img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .sl-track-info {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }

    .sl-track-title {
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sl-track-sub {
      font-size: 12px;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .sl-track-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
      margin-top: 2px;
    }

    .sl-track-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
      flex-wrap: wrap;
    }

    .sl-form-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 10px;
    }

    .sl-field {
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .sl-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
    }

    .sl-hint {
      font-size: 11px;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
    }

    .sl-error-box {
      padding: 10px 12px;
      border-radius: 8px;
      background: rgba(239, 68, 68, 0.16);
      border: 1px solid rgba(239, 68, 68, 0.45);
      color: #fecaca;
      font-size: 12px;
    }

    .sl-ok-box {
      padding: 10px 12px;
      border-radius: 8px;
      background: color-mix(in srgb, var(--sl-accent, #1db954) 15%, transparent);
      border: 1px solid color-mix(in srgb, var(--sl-accent, #1db954) 45%, transparent);
      color: var(--sl-text, #ffffff);
      font-size: 12px;
    }

    .sl-empty {
      padding: 28px 16px;
      text-align: center;
      color: var(--sl-subtext, var(--spice-subtext, #b3b3b3));
      font-size: 13px;
      border: 1px dashed rgba(255, 255, 255, 0.12);
      border-radius: 8px;
    }

    .sl-switch-label {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      cursor: pointer;
      user-select: none;
    }

    .sl-swatch {
      width: 24px;
      height: 24px;
      border-radius: 999px;
      border: 2px solid rgba(255, 255, 255, 0.25);
      cursor: pointer;
      padding: 0;
    }

    .sl-swatch[aria-pressed="true"] {
      border-color: #ffffff;
      transform: scale(1.12);
    }

    .sl-preview-box {
      border-radius: 10px;
      padding: 14px 16px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    /* Native Spotify /lyrics synced replacement styles */
    .sl-lyrics-container {
      display: flex;
      flex-direction: column;
      gap: 14px;
      padding: 24px 8px 64px;
      width: 100%;
    }

    .sl-lyric-line {
      font-size: clamp(22px, 2.5vw, 34px);
      font-weight: 700;
      line-height: 1.35;
      letter-spacing: -0.01em;
      transition: color 0.18s ease, opacity 0.18s ease, transform 0.18s ease;
      border-radius: 6px;
      padding: 4px 8px;
    }

    .sl-lyric-passed {
      color: var(--lyrics-color-passed, rgba(255, 255, 255, 0.45));
      cursor: pointer;
    }

    .sl-lyric-active {
      color: var(--lyrics-color-active, #ffffff);
      text-shadow: 0 2px 16px rgba(0, 0, 0, 0.25);
      cursor: pointer;
    }

    .sl-lyric-upcoming {
      color: var(--lyrics-color-inactive, rgba(255, 255, 255, 0.65));
      cursor: pointer;
    }

    .sl-lyric-passed:hover,
    .sl-lyric-upcoming:hover {
      color: var(--lyrics-color-active, #ffffff);
      background: rgba(255, 255, 255, 0.06);
    }

    .sl-lyric-unsynced {
      color: var(--lyrics-color-active, #ffffff);
      opacity: 0.92;
      font-weight: 600;
    }

    .sl-lyrics-footer {
      margin-top: 20px;
      font-size: 12px;
      font-weight: 500;
      opacity: 0.65;
    }
  `;
    document.head.appendChild(style);
  }

  // src/spotify-liberty/index.ts
  var LIBERTY_ICON_SVG = `<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 1L2 4.5v7L8 15l6-3.5v-7L8 1zm0 1.6L12.5 5 8 7.5 3.5 5 8 2.6zM3.2 6.3L7.3 8.6v4.6L3.2 10.8V6.3zm5.5 6.9V8.6l4.1-2.3v4.5l-4.1 2.4z"/></svg>`;
  async function waitForSpicetify() {
    for (let i = 0; i < 150; i++) {
      if (typeof window !== "undefined" && typeof Spicetify !== "undefined" && Spicetify.Player && Spicetify.Player.origin && Spicetify.Topbar?.Button && Spicetify.ContextMenu?.Item) {
        return true;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return false;
  }
  async function bootstrap() {
    const win = window;
    if (win.__SpotifyLibertyInitialized) return;
    win.__SpotifyLibertyInitialized = true;
    const ready = await waitForSpicetify();
    if (!ready) {
      console.error("[SpotifyLiberty] Spicetify APIs did not initialize in time.");
      return;
    }
    injectLibertyStyles();
    const store = new LibertyDbStore();
    const audio = new HtmlAudioAdapter();
    const bridge = new SpicetifyBridge();
    const engine = new PlaybackEngine(
      store,
      audio,
      bridge,
      (record, pref) => resolveRecordToAudioUrl(record, false, pref ?? store.getSettings().preferredAudioQuality)
    );
    const appearance = new AppearanceManager();
    const effects = new EffectsManager();
    const applyVisuals = () => {
      const ap = store.getSettings().appearance;
      void appearance.apply(ap);
      effects.apply(ap);
    };
    applyVisuals();
    const unsubVisuals = store.subscribe(applyVisuals);
    const panel = new LibertyPanel(store, engine);
    const nativePlaybar = new NativePlaybarBridge(engine);
    const nativeLyrics = new NativeLyricsBridge(engine, store);
    try {
      new Spicetify.Topbar.Button(
        "SpotifyLiberty \u2014 \u0417\u0430\u043C\u0435\u043D\u044B, \u043E\u0444\u043E\u0440\u043C\u043B\u0435\u043D\u0438\u0435 \u0438 \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0430",
        LIBERTY_ICON_SVG,
        () => panel.open()
      );
    } catch (err) {
      console.warn("[SpotifyLiberty] Topbar.Button registration failed:", err);
    }
    try {
      if (Spicetify.Playbar?.Widget) {
        const widget = new Spicetify.Playbar.Widget(
          "SpotifyLiberty",
          LIBERTY_ICON_SVG,
          () => panel.open(),
          false,
          false,
          true
        );
        engine.subscribe((st) => {
          const show = store.getSettings().showActiveIndicator;
          widget.active = show && st.mode !== "idle";
          const qLabel = st.activeQuality ? ` \u2022 ${st.activeQuality.variant.label}` : "";
          widget.label = st.mode === "replacement" && st.activeRecord ? `SpotifyLiberty: \u0438\u0433\u0440\u0430\u0435\u0442 \u043E\u0440\u0438\u0433\u0438\u043D\u0430\u043B (${st.activeRecord.title}${qLabel})` : st.mode === "library" && st.activeRecord ? `SpotifyLiberty: \u043B\u0438\u0447\u043D\u0430\u044F \u0431\u0438\u0431\u043B\u0438\u043E\u0442\u0435\u043A\u0430 (${st.activeRecord.title}${qLabel})` : "SpotifyLiberty";
        });
      }
    } catch (err) {
      console.warn("[SpotifyLiberty] Playbar.Widget registration failed:", err);
    }
    try {
      const ctxItem = new Spicetify.ContextMenu.Item(
        "SpotifyLiberty: \u041D\u0430\u0437\u043D\u0430\u0447\u0438\u0442\u044C \u0437\u0430\u043C\u0435\u043D\u0443",
        (uris) => {
          const uri = uris[0];
          if (uri) panel.open("replacements", uri);
        },
        (uris) => uris.length === 1 && parseSpotifyTrackInput(uris[0]) !== null,
        "edit"
      );
      ctxItem.register();
    } catch (err) {
      console.warn("[SpotifyLiberty] ContextMenu.Item registration failed:", err);
    }
    const detach = attachSpicetifyListeners(engine);
    if (store.getSettings().autoRefreshRemoteDb) {
      void store.refreshRemoteDb(false);
    }
    win.__SpotifyLiberty = {
      version: "4.0.0",
      store,
      engine,
      lyricsBridge: nativeLyrics,
      effects,
      openPanel: (tab) => panel.open(tab),
      recheckRecord: (id) => panel.recheckRecord(id),
      recheckAll: () => panel.recheckAllRecords(),
      refreshRemoteDb: (force = true) => store.refreshRemoteDb(force),
      destroy: () => {
        unsubVisuals();
        detach();
        nativeLyrics.destroy();
        nativePlaybar.destroy();
        effects.destroy();
        appearance.destroy();
        panel.close();
      }
    };
    console.info("[SpotifyLiberty] Initialized v4.0.0 (native player, synced lyrics, appearance, quality).");
  }
  void bootstrap();
})();
