import { boundedText } from "./security";
import { validateHttpsAudioUrl } from "./parser";
import type { LyricsSourceConfig } from "./types";

export interface LyricLine {
  /** Timestamp in milliseconds (null when lyrics are unsynced — NEVER fabricated!) */
  startTimeMs: number | null;
  words: string;
}

export interface ParsedLyricsDocument {
  syncType: "LINE_SYNCED" | "UNSYNCED";
  lines: LyricLine[];
  providerLabel: string;
  offsetMs: number;
}

const LRC_TIMESTAMP_REGEX = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const LRC_OFFSET_REGEX = /^\[offset:\s*([+-]?\d+)\s*\]$/i;

/**
 * Parses standard LRC format (`[mm:ss.xx] line`), supporting multiple timestamps per line and [offset:ms].
 * If no valid timestamps exist, falls back cleanly to UNSYNCED plain text without inventing timestamps.
 */
export function parseLrcText(raw: string, extraOffsetMs = 0, providerLabel = "LRC"): ParsedLyricsDocument {
  const rawLines = (raw || "").replace(/\r\n/g, "\n").split("\n");
  let lrcOffsetMs = 0;
  const synced: LyricLine[] = [];
  const plain: LyricLine[] = [];

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const offsetMatch = trimmed.match(LRC_OFFSET_REGEX);
    if (offsetMatch) {
      lrcOffsetMs = Number(offsetMatch[1]) || 0;
      continue;
    }

    // Skip metadata tags like [ar:...], [ti:...], [al:...], [by:...]
    if (/^\[(ar|ti|al|au|by|re|ve|length):/i.test(trimmed)) {
      continue;
    }

    const timestamps: number[] = [];
    LRC_TIMESTAMP_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = LRC_TIMESTAMP_REGEX.exec(trimmed)) !== null) {
      const mins = Number(m[1]);
      const secs = Number(m[2]);
      const fracRaw = m[3] || "0";
      const fracMs =
        fracRaw.length === 1
          ? Number(fracRaw) * 100
          : fracRaw.length === 2
            ? Number(fracRaw) * 10
            : Number(fracRaw.slice(0, 3));
      timestamps.push(mins * 60000 + secs * 1000 + fracMs);
    }

    const text = trimmed.replace(LRC_TIMESTAMP_REGEX, "").trim();
    if (timestamps.length > 0) {
      for (const ts of timestamps) {
        synced.push({ startTimeMs: ts, words: text || "♪" });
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
      offsetMs: lrcOffsetMs + extraOffsetMs,
    };
  }

  return {
    syncType: "UNSYNCED",
    lines: plain,
    providerLabel,
    offsetMs: 0,
  };
}

/**
 * Parses JSON lyrics payloads (Spotify color-lyrics format or custom `{ lines: [{ startTimeMs, words }] }`).
 */
export function parseJsonLyrics(raw: unknown, extraOffsetMs = 0, providerLabel = "Spotify"): ParsedLyricsDocument | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const root = (obj.lyrics && typeof obj.lyrics === "object" ? obj.lyrics : obj) as Record<string, unknown>;
  const rawLines = Array.isArray(root.lines) ? root.lines : null;
  if (!rawLines || rawLines.length === 0) return null;

  const isSynced = root.syncType === "LINE_SYNCED";
  const lines: LyricLine[] = [];
  let hasValidTimes = false;

  for (const item of rawLines) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const words = typeof rec.words === "string" ? rec.words : typeof rec.text === "string" ? rec.text : "";
    const rawMs = rec.startTimeMs ?? rec.start;
    const ms = rawMs !== undefined && rawMs !== null && rawMs !== "" ? Number(rawMs) : NaN;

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
    offsetMs: isSynced && hasValidTimes ? extraOffsetMs : 0,
  };
}

/**
 * Computes the active lyric line index for a given playback position in milliseconds.
 * Returns -1 for unsynced lyrics or before the first timestamp.
 */
export function findActiveLyricIndex(doc: ParsedLyricsDocument | null, positionMs: number): number {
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

/**
 * Resolves lyrics for a track using priority order:
 * 1. Explicit replacement lyrics (inline or URL in SpotifyLibertyDB / user record)
 * 2. Spotify native color-lyrics/v2 (if LINE_SYNCED and not heavily censored/missing)
 * 3. Public LRCLIB synced LRC matching title/artist/duration (ideal for uncensored original versions!)
 * 4. Plain unsynced fallback (never fabricates fake timestamps!)
 */
export async function resolveLyricsForTrack(params: {
  localOnly?: boolean;
  spotifyTrackId: string | null;
  title: string;
  artist: string;
  durationSec?: number | null;
  customLyrics?: LyricsSourceConfig | null;
  globalOffsetMs?: number;
}): Promise<ParsedLyricsDocument | null> {
  const baseOffset = (params.globalOffsetMs ?? 0) + (params.customLyrics?.offsetMs ?? 0);

  // Tier 1: Explicit replacement lyrics (inline or URL)
  if (params.customLyrics?.inlineText && params.customLyrics.inlineText.trim()) {
    const fmt = params.customLyrics.format || "lrc";
    if (fmt === "text") {
      return {
        syncType: "UNSYNCED",
        lines: params.customLyrics.inlineText
          .split(/\r?\n/)
          .map((w) => w.trim())
          .filter(Boolean)
          .map((words) => ({ startTimeMs: null, words })),
        providerLabel: "SpotifyLiberty (пользовательский текст)",
        offsetMs: 0,
      };
    }
    return parseLrcText(params.customLyrics.inlineText, baseOffset, "SpotifyLiberty (синхр. с оригиналом)");
  }

  if (params.customLyrics?.url) {
    try {
      if (validateHttpsAudioUrl(params.customLyrics.url).valid) {
        const text = await boundedText(params.customLyrics.url, 512 * 1024);
        const fmt = params.customLyrics.format || (params.customLyrics.url.endsWith(".json") ? "json" : "lrc");
        if (fmt === "json") {
          const parsed = parseJsonLyrics(JSON.parse(text), baseOffset, "SpotifyLibertyDB (синхр. с оригиналом)");
          if (parsed) return parsed;
        } else {

          if (fmt === "text") {
            return {
              syncType: "UNSYNCED",
              lines: text
                .split(/\r?\n/)
                .map((w) => w.trim())
                .filter(Boolean)
                .map((words) => ({ startTimeMs: null, words })),
              providerLabel: "SpotifyLibertyDB (текст без таймкодов)",
              offsetMs: 0,
            };
          }
          return parseLrcText(text, baseOffset, "SpotifyLibertyDB (синхр. с оригиналом)");
        }
      }
    } catch {
      // Fall through to next tier
    }
  }

  // Tier 2: Check LRCLIB for uncensored synced LRC matching exact duration (for Russian/censored originals)
  let lrclibPlainFallback: ParsedLyricsDocument | null = null;
  if (params.title && !params.localOnly) {
    try {
      const q = encodeURIComponent(`${params.artist || ""} ${params.title}`.trim());
      const text = await boundedText(`https://lrclib.net/api/search?q=${q}`, 2 * 1024 * 1024);
      {
        const items = JSON.parse(text) as Array<{
          trackName?: string;
          artistName?: string;
          duration?: number;
          syncedLyrics?: string | null;
          plainLyrics?: string | null;
        }>;
        if (Array.isArray(items) && items.length > 0) {
          const durSec = params.durationSec && params.durationSec > 0 ? params.durationSec : null;
          const matching = items.filter(
            (x) => !durSec || !x.duration || Math.abs(x.duration - durSec) <= 6
          );
          const syncedHit = matching.find((x) => x.syncedLyrics && x.syncedLyrics.trim().length > 20);
          if (syncedHit?.syncedLyrics) {
            return parseLrcText(syncedHit.syncedLyrics, baseOffset, "LRCLIB (синхр. с оригиналом)");
          }
          const plainHit = matching.find((x) => x.plainLyrics && x.plainLyrics.trim().length > 20);
          if (plainHit?.plainLyrics) {
            lrclibPlainFallback = {
              syncType: "UNSYNCED",
              lines: plainHit.plainLyrics
                .split(/\r?\n/)
                .map((w) => w.trim())
                .filter(Boolean)
                .map((words) => ({ startTimeMs: null, words })),
              providerLabel: "LRCLIB (без таймкодов)",
              offsetMs: 0,
            };
          }
        }
      }
    } catch {
      // Fall through to Spotify native lyrics
    }
  }

  // Tier 3: Spotify native color-lyrics/v2 API (when available inside Spicetify)
  if (params.spotifyTrackId && typeof Spicetify !== "undefined" && Spicetify.CosmosAsync) {
    try {
      const spResp = await Spicetify.CosmosAsync.get(
        `https://spclient.wg.spotify.com/color-lyrics/v2/track/${encodeURIComponent(params.spotifyTrackId)}?format=json&vocalRemoval=false&market=from_token`
      );
      const parsed = parseJsonLyrics(spResp, baseOffset, "Spotify (синхр. с заменой)");
      if (parsed && parsed.syncType === "LINE_SYNCED") {
        return parsed;
      }
      if (parsed && !lrclibPlainFallback) {
        return parsed;
      }
    } catch {
      // Spotify may return 404 for tracks without lyrics
    }
  }

  return lrclibPlainFallback;
}
