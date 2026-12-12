import type { VersionTag } from "./types";

const SPOTIFY_ID_REGEX = /^[A-Za-z0-9]{22}$/;
const SPOTIFY_URI_REGEX = /^spotify:track:([A-Za-z0-9]{22})$/i;
const SPOTIFY_URL_REGEX =
  /^https?:\/\/(?:open|play)\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]{22})(?:[/?#].*)?$/i;
const YANDEX_ID_REGEX = /^\d{4,14}$/;

export interface ParsedSpotifyTrack {
  id: string;
  uri: string;
}

/**
 * Parses a Spotify track reference from:
 * - Spotify URI: spotify:track:4cOdK2wGLETKBW3PvgPWqT
 * - Spotify URL: https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=...
 * - Raw 22-character Base62 Spotify track ID: 4cOdK2wGLETKBW3PvgPWqT
 *
 * Explicitly rejects numeric-only IDs (such as Yandex Music Track IDs).
 */
export function parseSpotifyTrackInput(input: string | null | undefined): ParsedSpotifyTrack | null {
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

/**
 * Checks if a string looks like a Yandex Music Track ID (digits only).
 */
export function isYandexTrackId(value: string | null | undefined): boolean {
  if (!value) return false;
  return YANDEX_ID_REGEX.test(value.trim());
}

/**
 * Validates that a remote audio URL uses HTTPS (strictly rejecting javascript:, file:, http:, etc.).
 */
export function validateHttpsAudioUrl(
  raw: string | null | undefined
): { valid: boolean; normalized?: string; error?: string } {
  if (!raw || !raw.trim()) {
    return { valid: false, error: "Укажите прямую HTTPS-ссылку на аудиофайл." };
  }
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: "Некорректный формат URL." };
  }

  if (parsed.protocol !== "https:") {
    return { valid: false, error: "Поддерживаются только прямые ссылки по протоколу HTTPS." };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (parsed.username || parsed.password || parsed.port || !host.includes(".") ||
      /(?:^|\.)(?:localhost|local|internal|lan)$/.test(host) ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(":")) {
    return { valid: false, error: "Нужен публичный HTTPS-домен без учётных данных и нестандартного порта." };
  }
  if (!parsed.hostname) {
    return { valid: false, error: "В URL отсутствует домен." };
  }

  return { valid: true, normalized: parsed.toString() };
}

/**
 * Validates an optional cover image URL (HTTPS or data:image/*).
 */
export function validateCoverUrl(
  raw: string | null | undefined
): { valid: boolean; normalized: string | null; error?: string } {
  if (!raw || !raw.trim()) {
    return { valid: true, normalized: null };
  }
  const trimmed = raw.trim();
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return { valid: true, normalized: trimmed };
  }
  try {
    const parsed = new URL(trimmed);
    if (validateHttpsAudioUrl(trimmed).valid) {
      return { valid: true, normalized: parsed.toString() };
    }
    return { valid: false, normalized: null, error: "Обложка должна быть HTTPS-ссылкой или data:image." };
  } catch {
    return { valid: false, normalized: null, error: "Некорректный URL обложки." };
  }
}

const VERSION_PATTERNS: Array<{ tag: VersionTag; regex: RegExp }> = [
  { tag: "remix", regex: /\b(remix|ремикс|rmx|bootleg|vip\s*mix|flip)\b/i },
  { tag: "live", regex: /\b(live|лайв|концерт|concert|at\s+the)\b/i },
  { tag: "remaster", regex: /\b(remaster(?:ed)?|ремастер(?:инг)?)\b/i },
  { tag: "acoustic", regex: /\b(acoustic|акустик[аеи]?|unplugged)\b/i },
  { tag: "instrumental", regex: /\b(instrumental|инструментал|minus|минус|karaoke|караоке)\b/i },
  { tag: "slowed", regex: /\b(slowed|reverb|chopped)\b/i },
  { tag: "sped_up", regex: /\b(sped\s*up|speed\s*up|nightcore)\b/i },
  { tag: "radio_edit", regex: /\b(radio\s*edit|radio\s*version|edit)\b/i },
  { tag: "clean", regex: /\b(clean|censored|цензур[а-я]*|без\s*мата)\b/i },
  { tag: "explicit", regex: /\b(explicit|dirty|uncensored|без\s*цензуры)\b/i },
];

/**
 * Extracts explicit version qualifiers from title + version string so normalization
 * preserves meaningful distinctions (original vs remix, live, remaster, clean, explicit, etc.).
 */
export function extractVersionTags(
  title: string,
  versionField?: string | null,
  explicitFlag?: boolean | null
): VersionTag[] {
  const combined = `${title || ""} ${versionField || ""}`;
  const found = new Set<VersionTag>();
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

/**
 * Returns the base title with parenthetical version/feat tags removed for base-name comparison,
 * while extractVersionTags() preserves all version differences separately.
 */
export function normalizeBaseTitle(title: string): string {
  return (title || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\((?:feat\.?|ft\.?|при уч\.?|remix|ремикс|live|remaster(?:ed)?|clean|explicit|acoustic|instrumental|radio edit|slowed|sped up)[^)]*\)/gi, " ")
    .replace(/\[(?:feat\.?|ft\.?|remix|ремикс|live|remaster(?:ed)?|clean|explicit|acoustic|instrumental)[^\]]*\]/gi, " ")
    .replace(/\b(?:feat\.?|ft\.?|при уч\.?)\s+.*$/i, " ")
    .replace(/\s*-\s*(?:remix|ремикс|live|remaster(?:ed)?|clean|explicit|acoustic|instrumental|radio edit).*$/i, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z",
  и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r",
  с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "shch",
  ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
};

/**
 * Normalizes artist names and transliterates Cyrillic to Latin so "Гуф" matches "GUF",
 * "Баста" matches "Basta", "4К" matches "4K", "АК-47" matches "AK-47".
 */
export function normalizeArtistCanonical(name: string): string {
  const lower = (name || "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  let out = "";
  for (const ch of lower) {
    out += CYRILLIC_TO_LATIN[ch] ?? ch;
  }
  return out.replace(/\s+/g, " ").trim();
}

export function splitArtists(artistStr: string): string[] {
  if (!artistStr) return [];
  return artistStr
    .split(/,|&|\bfeat\.?\b|\bft\.?\b|\bпри уч\.?\b|\/|;/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function normalizeTextForMatch(text: string): string {
  return normalizeBaseTitle(text);
}

export function generateRecordId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `lib_${crypto.randomUUID()}`;
  }
  return `lib_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
