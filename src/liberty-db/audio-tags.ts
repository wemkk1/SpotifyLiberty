export interface ParsedAudioTags {
  title?: string;
  artist?: string;
  album?: string;
  coverDataUrl?: string;
}

function decodeTextFrame(bytes: Uint8Array, encoding: number): string {
  if (bytes.length === 0) return "";
  try {
    if (encoding === 0) {
      // ISO-8859-1 / Latin-1 (strip trailing nulls)
      let end = bytes.length;
      while (end > 0 && bytes[end - 1] === 0) end--;
      return new TextDecoder("latin1").decode(bytes.subarray(0, end)).trim();
    }
    if (encoding === 1) {
      // UTF-16 with BOM
      let end = bytes.length;
      while (end > 1 && bytes[end - 1] === 0 && bytes[end - 2] === 0) end -= 2;
      const sliced = bytes.subarray(0, end);
      if (sliced.length >= 2 && sliced[0] === 0xfe && sliced[1] === 0xff) {
        return new TextDecoder("utf-16be").decode(sliced.subarray(2)).trim();
      }
      const start = sliced.length >= 2 && sliced[0] === 0xff && sliced[1] === 0xfe ? 2 : 0;
      return new TextDecoder("utf-16le").decode(sliced.subarray(start)).trim();
    }
    if (encoding === 2) {
      return new TextDecoder("utf-16be").decode(bytes).replace(/\0+$/, "").trim();
    }
    // encoding === 3: UTF-8
    return new TextDecoder("utf-8").decode(bytes).replace(/\0+$/, "").trim();
  } catch {
    return "";
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function parseApicFrame(payload: Uint8Array): string | undefined {
  if (payload.length < 10) return undefined;
  const encoding = payload[0];
  let idx = 1;
  while (idx < payload.length && payload[idx] !== 0) idx++;
  const mime = new TextDecoder("latin1").decode(payload.subarray(1, idx)).trim() || "image/jpeg";
  idx++; // skip null
  if (idx >= payload.length) return undefined;
  idx++; // skip picture type byte

  // Skip description (null-terminated, 2 bytes for UTF-16)
  if (encoding === 1 || encoding === 2) {
    while (idx + 1 < payload.length && !(payload[idx] === 0 && payload[idx + 1] === 0)) {
      idx += 2;
    }
    idx += 2;
  } else {
    while (idx < payload.length && payload[idx] !== 0) idx++;
    idx++;
  }

  if (idx >= payload.length) return undefined;
  const imageBytes = payload.subarray(idx);
  // Skip absurdly large embedded covers (> 1.5 MB) to keep LocalStorage/DB fast
  if (imageBytes.length === 0 || imageBytes.length > 1_500_000) return undefined;
  if (!/^image\/(jpeg|jpg|png|webp|gif)$/i.test(mime)) return undefined;
  return `data:${mime};base64,${uint8ToBase64(imageBytes)}`;
}

function parseId3v2(buf: Uint8Array): ParsedAudioTags | null {
  if (buf.length < 10 || buf[0] !== 0x49 || buf[1] !== 0x44 || buf[2] !== 0x33) {
    return null;
  }
  const version = buf[3]; // 3 or 4
  if (version !== 3 && version !== 4) return null;

  const tagSize =
    ((buf[6] & 0x7f) << 21) |
    ((buf[7] & 0x7f) << 14) |
    ((buf[8] & 0x7f) << 7) |
    (buf[9] & 0x7f);

  const end = Math.min(buf.length, 10 + tagSize);
  let offset = 10;
  const tags: ParsedAudioTags = {};

  while (offset + 10 <= end) {
    const frameId = String.fromCharCode(buf[offset], buf[offset + 1], buf[offset + 2], buf[offset + 3]);
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

    const frameSize =
      version === 4
        ? ((buf[offset + 4] & 0x7f) << 21) |
          ((buf[offset + 5] & 0x7f) << 14) |
          ((buf[offset + 6] & 0x7f) << 7) |
          (buf[offset + 7] & 0x7f)
        : (buf[offset + 4] << 24) |
          (buf[offset + 5] << 16) |
          (buf[offset + 6] << 8) |
          buf[offset + 7];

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

function parseId3v1(buf: Uint8Array): ParsedAudioTags | null {
  if (buf.length < 128) return null;
  const start = buf.length - 128;
  if (buf[start] !== 0x54 || buf[start + 1] !== 0x41 || buf[start + 2] !== 0x47) {
    return null;
  }
  const dec = new TextDecoder("latin1");
  const clean = (s: string) => s.replace(/\0+$/, "").trim();
  const title = clean(dec.decode(buf.subarray(start + 3, start + 33)));
  const artist = clean(dec.decode(buf.subarray(start + 33, start + 63)));
  const album = clean(dec.decode(buf.subarray(start + 63, start + 93)));
  return {
    title: title || undefined,
    artist: artist || undefined,
    album: album || undefined,
  };
}

function parseFlacVorbis(buf: Uint8Array): ParsedAudioTags | null {
  if (buf.length < 12 || buf[0] !== 0x66 || buf[1] !== 0x4c || buf[2] !== 0x61 || buf[3] !== 0x43) {
    return null;
  }
  let offset = 4;
  const tags: ParsedAudioTags = {};
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

  while (offset + 4 <= buf.length) {
    const header = buf[offset];
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const blockLength = (buf[offset + 1] << 16) | (buf[offset + 2] << 8) | buf[offset + 3];
    offset += 4;
    if (offset + blockLength > buf.length) break;

    if (blockType === 4) {
      // VORBIS_COMMENT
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

/**
 * Parses basic audio metadata (ID3v2, ID3v1, FLAC Vorbis comments) from raw bytes.
 */
export function parseAudioTagsFromBuffer(buffer: ArrayBuffer): ParsedAudioTags {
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

/**
 * Fallback parser from filename: "Artist - Title.mp3" -> { artist, title }.
 */
export function inferMetaFromFileName(fileName: string): { title: string; artist: string } {
  const base = fileName.replace(/\.[^.]+$/, "").trim();
  const dash = base.match(/^(.+?)\s+[-—–]\s+(.+)$/);
  if (dash) {
    return { artist: dash[1].trim(), title: dash[2].trim() };
  }
  return { artist: "", title: base || "Локальный трек" };
}
