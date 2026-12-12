import { safeAppearance } from "./security";
import { parseRemoteLyrics } from "./remote-db";
import {
  generateRecordId,
  isYandexTrackId,
  parseSpotifyTrackInput,
  validateCoverUrl,
  validateHttpsAudioUrl,
} from "./parser";
import { formatVariantLabel, inferFormatFromUrl, inferTier } from "./quality";
import {
  DEFAULT_APPEARANCE,
  DEFAULT_SETTINGS,
  LIBERTY_DB_SCHEMA_VERSION,
  type AudioSourceVariant,
  type ImportSummary,
  type LibertyDbSnapshot,
  type LibertySettings,
  type LibertyTrackRecord,
  type SpotifyMatchStatus,
} from "./types";

export interface ImportMergeResult {
  tracks: LibertyTrackRecord[];
  settings: LibertySettings;
  summary: ImportSummary;
}

const VALID_MATCH_STATUSES = new Set<SpotifyMatchStatus>([
  "verified",
  "unverified",
  "ambiguous",
  "not_found",
  "mismatch",
  "error",
]);

/**
 * Exports working LibertyDB as a clean, versioned JSON snapshot (v3) using Spotify Track IDs only
 * (zero Yandex/YM IDs and zero secrets).
 */
export function buildLibertyDbExport(
  tracks: readonly LibertyTrackRecord[],
  settings: LibertySettings
): LibertyDbSnapshot {
  const sanitizedTracks: LibertyTrackRecord[] = tracks.map((t) => ({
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
    updatedAt: t.updatedAt,
  }));

  return {
    schemaVersion: LIBERTY_DB_SCHEMA_VERSION,
    app: "SpotifyLiberty",
    dbName: "LibertyDB",
    exportedAt: new Date().toISOString(),
    settings: {
      globalReplacementsEnabled: Boolean(settings.globalReplacementsEnabled),
      fallbackToSpotifyOnError: Boolean(settings.fallbackToSpotifyOnError),
      showActiveIndicator: Boolean(settings.showActiveIndicator),
      remoteLibertyDbUrl: settings.remoteLibertyDbUrl || DEFAULT_SETTINGS.remoteLibertyDbUrl,
      autoRefreshRemoteDb:
        typeof settings.autoRefreshRemoteDb === "boolean"
          ? settings.autoRefreshRemoteDb
          : DEFAULT_SETTINGS.autoRefreshRemoteDb,
      preferredAudioQuality: settings.preferredAudioQuality || DEFAULT_SETTINGS.preferredAudioQuality,
      enableSyncedLyrics:
        typeof settings.enableSyncedLyrics === "boolean"
          ? settings.enableSyncedLyrics
          : DEFAULT_SETTINGS.enableSyncedLyrics,
      lyricsOffsetMs: Number.isFinite(settings.lyricsOffsetMs) ? settings.lyricsOffsetMs : 0,
      appearance: {
        ...DEFAULT_APPEARANCE,
        ...(settings.appearance || {}),
        palette: { ...DEFAULT_APPEARANCE.palette, ...(settings.appearance?.palette || {}) },
        snow: { ...DEFAULT_APPEARANCE.snow, ...(settings.appearance?.snow || {}) },
      },
    },
    tracks: sanitizedTracks,
  };
}

function normalizeSources(rawSources: unknown, primaryUrl: string | null): AudioSourceVariant[] {
  const out: AudioSourceVariant[] = [];
  if (Array.isArray(rawSources)) {
    for (let i = 0; i < rawSources.length; i++) {
      const s = rawSources[i];
      if (!s || typeof s !== "object") continue;
      const rec = s as Record<string, unknown>;
      const check = validateHttpsAudioUrl(typeof rec.url === "string" ? rec.url : null);
      if (!check.valid || !check.normalized) continue;
      const format =
        typeof rec.format === "string" && rec.format.trim()
          ? rec.format.trim().toUpperCase()
          : inferFormatFromUrl(check.normalized);
      const bitrateKbps =
        typeof rec.bitrateKbps === "number" && Number.isFinite(rec.bitrateKbps) ? rec.bitrateKbps : null;
      const sampleRateHz =
        typeof rec.sampleRateHz === "number" && Number.isFinite(rec.sampleRateHz) ? rec.sampleRateHz : null;
      const qualityTier =
        rec.qualityTier === "lossless" ||
        rec.qualityTier === "high" ||
        rec.qualityTier === "standard" ||
        rec.qualityTier === "low"
          ? rec.qualityTier
          : inferTier(format, bitrateKbps);
      const confirmed = Boolean(rec.confirmed);
      out.push({
        id: typeof rec.id === "string" && rec.id ? rec.id : `src_${i}`,
        url: check.normalized,
        format,
        bitrateKbps,
        sampleRateHz,
        qualityTier,
        confirmed,
        label:
          typeof rec.label === "string" && rec.label.trim()
            ? rec.label.trim()
            : formatVariantLabel({ format, bitrateKbps, sampleRateHz, confirmed }),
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
      label: formatVariantLabel({ format, bitrateKbps: null, sampleRateHz: null, confirmed: false }),
    });
  }
  return out;
}

/**
 * Migrates any raw v1, v2, or v3 track record into a clean v3 LibertyTrackRecord (Spotify Track ID only).
 * Preserves audio URLs, sources, metadata, and user settings while removing legacy yandexTrackId fields.
 */
export function migrateRawTrackRecord(
  item: unknown,
  nowIso: string
): { record?: LibertyTrackRecord; migrated: boolean; error?: string } {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    return { migrated: false, error: "Запись не является объектом." };
  }

  const r = item as Record<string, unknown>;
  const sourceType = r.sourceType;
  if (sourceType !== "https_url" && sourceType !== "local_handle" && sourceType !== "local_blob") {
    return { migrated: false, error: "Неизвестный sourceType." };
  }

  let normalizedUrl: string | null = null;
  if (sourceType === "https_url") {
    const urlCheck = validateHttpsAudioUrl(typeof r.audioUrl === "string" ? r.audioUrl : null);
    if (!urlCheck.valid || !urlCheck.normalized) {
      return { migrated: false, error: urlCheck.error ?? "Некорректный audioUrl." };
    }
    normalizedUrl = urlCheck.normalized;
  }

  const hadLegacyFields = r.spotifyId !== undefined || r.yandexTrackId !== undefined;
  const rawSpotify =
    typeof r.spotifyTrackId === "string" && r.spotifyTrackId.trim()
      ? r.spotifyTrackId.trim()
      : typeof r.spotifyId === "string" && r.spotifyId.trim()
        ? r.spotifyId.trim()
        : typeof r.spotifyUri === "string" && r.spotifyUri.trim()
          ? r.spotifyUri.trim()
          : null;

  let spotifyTrackId: string | null = null;
  let spotifyUri: string | null = null;
  let matchStatus: SpotifyMatchStatus = "unverified";
  let matchReason: string | null =
    typeof r.spotifyMatchReason === "string" ? r.spotifyMatchReason : null;
  let migrated = hadLegacyFields;

  if (rawSpotify) {
    if (isYandexTrackId(rawSpotify)) {
      spotifyTrackId = null;
      spotifyUri = null;
      matchStatus = "mismatch";
      matchReason =
        "При миграции обнаружен числовой сторонний ID в поле Spotify — поле очищено, требуется сопоставление со Spotify Track ID.";
      migrated = true;
    } else {
      const parsed = parseSpotifyTrackInput(rawSpotify);
      if (!parsed) {
        return { migrated: false, error: `Некорректный Spotify ID/URI (${rawSpotify}).` };
      }
      spotifyTrackId = parsed.id;
      spotifyUri = parsed.uri;
      if (
        typeof r.spotifyMatchStatus === "string" &&
        VALID_MATCH_STATUSES.has(r.spotifyMatchStatus as SpotifyMatchStatus)
      ) {
        matchStatus = r.spotifyMatchStatus as SpotifyMatchStatus;
      } else {
        matchStatus = "unverified";
        matchReason = matchReason || "Мигрировано из старой схемы — рекомендуется проверка Spotify ID.";
        migrated = true;
      }
    }
  } else {
    if (
      typeof r.spotifyMatchStatus === "string" &&
      VALID_MATCH_STATUSES.has(r.spotifyMatchStatus as SpotifyMatchStatus)
    ) {
      matchStatus = r.spotifyMatchStatus as SpotifyMatchStatus;
    } else {
      matchStatus = "unverified";
      matchReason = matchReason || "Spotify Track ID ещё не назначен.";
    }
  }

  const coverCheck = validateCoverUrl(typeof r.coverUrl === "string" ? r.coverUrl : null);
  const title =
    typeof r.title === "string" && r.title.trim() ? r.title.trim() : "Без названия";
  const artist = typeof r.artist === "string" ? r.artist.trim() : "";
  const version = typeof r.version === "string" ? r.version.trim() : "";

  const record: LibertyTrackRecord = {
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
    sourceMeta:
      r.sourceMeta && typeof r.sourceMeta === "object" && !Array.isArray(r.sourceMeta)
        ? (r.sourceMeta as LibertyTrackRecord["sourceMeta"])
        : null,
    spotifyMeta:
      r.spotifyMeta && typeof r.spotifyMeta === "object" && !Array.isArray(r.spotifyMeta)
        ? (r.spotifyMeta as LibertyTrackRecord["spotifyMeta"])
        : null,
    sourceType,
    audioUrl: normalizedUrl,
    sources: sourceType === "https_url" ? normalizeSources(r.sources, normalizedUrl) : [],
    preferredQuality:
      r.preferredQuality === "auto" ||
      r.preferredQuality === "lossless" ||
      r.preferredQuality === "high" ||
      r.preferredQuality === "standard" ||
      r.preferredQuality === "low"
        ? r.preferredQuality
        : null,
    lyrics: parseRemoteLyrics(r.lyrics),
    mediaKey: typeof r.mediaKey === "string" ? r.mediaKey : null,
    fileName: typeof r.fileName === "string" ? r.fileName : null,
    mimeType: typeof r.mimeType === "string" ? r.mimeType : null,
    inLibrary: typeof r.inLibrary === "boolean" ? r.inLibrary : !spotifyTrackId,
    replacementEnabled:
      typeof r.replacementEnabled === "boolean"
        ? Boolean(r.replacementEnabled && spotifyTrackId)
        : Boolean(spotifyTrackId),
    origin:
      r.origin === "ym-liberty-db" ||
      r.origin === "manual" ||
      r.origin === "liberty-db-import" ||
      r.origin === "spotify-liberty-db"
        ? r.origin
        : "liberty-db-import",
    originUrl: typeof r.originUrl === "string" ? r.originUrl : normalizedUrl,
    createdAt: typeof r.createdAt === "string" ? r.createdAt : nowIso,
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : nowIso,
  };

  return { record, migrated };
}

function findExistingIndex(
  list: readonly LibertyTrackRecord[],
  candidate: {
    id?: string | null;
    spotifyTrackId?: string | null;
    audioUrl?: string | null;
    mediaKey?: string | null;
  }
): number {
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

/**
 * Validates, migrates (v1/v2 -> v3), and merges a LibertyDB JSON snapshot into existing state.
 * Idempotent: re-importing never duplicates existing records.
 */
export function importLibertyDbJson(
  rawJson: unknown,
  existingTracks: readonly LibertyTrackRecord[],
  existingSettings: LibertySettings
): ImportMergeResult {
  const summary: ImportSummary = {
    added: 0,
    updated: 0,
    skipped: 0,
    invalid: 0,
    migrated: 0,
    errors: [],
  };

  if (!rawJson || typeof rawJson !== "object" || Array.isArray(rawJson)) {
    summary.errors.push("Ожидался JSON-объект LibertyDB.");
    return { tracks: [...existingTracks], settings: { ...existingSettings }, summary };
  }

  const obj = rawJson as Record<string, unknown>;
  if (obj.schemaVersion !== 1 && obj.schemaVersion !== 2 && obj.schemaVersion !== LIBERTY_DB_SCHEMA_VERSION) {
    summary.errors.push(
      `Неподдерживаемая версия схемы: ${String(obj.schemaVersion ?? "отсутствует")} (поддерживаются 1, 2 и ${LIBERTY_DB_SCHEMA_VERSION}).`
    );
    return { tracks: [...existingTracks], settings: { ...existingSettings }, summary };
  }

  if (!Array.isArray(obj.tracks) || obj.tracks.length > 20000) {
    summary.errors.push("Поле tracks отсутствует или не является массивом.");
    return { tracks: [...existingTracks], settings: { ...existingSettings }, summary };
  }

  const merged = [...existingTracks];
  const now = new Date().toISOString();

  for (let idx = 0; idx < obj.tracks.length; idx++) {
    const res = migrateRawTrackRecord(obj.tracks[idx], now);
    if (!res.record) {
      summary.invalid++;
      summary.errors.push(`Запись #${idx + 1}: ${res.error ?? "ошибка валидации"}`);
      continue;
    }
    if (res.migrated || obj.schemaVersion !== LIBERTY_DB_SCHEMA_VERSION) summary.migrated++;

    const incoming = res.record;
    // A file cannot authorize sources, supply trusted verification candidates,
    // or attach an arbitrary handle from the local media store.
    incoming.spotifyMatchCandidates = [];
    incoming.spotifyMeta = null;
    if (incoming.sourceMeta && (typeof incoming.sourceMeta.title !== "string" ||
        !Array.isArray(incoming.sourceMeta.artists) ||
        !incoming.sourceMeta.artists.every(artist => typeof artist === "string") ||
        (incoming.sourceMeta.version != null && typeof incoming.sourceMeta.version !== "string") ||
        (incoming.sourceMeta.album != null && typeof incoming.sourceMeta.album !== "string") ||
        (incoming.sourceMeta.isrc != null && typeof incoming.sourceMeta.isrc !== "string"))) {
      incoming.sourceMeta = null;
    }
    incoming.spotifyMatchManuallyConfirmed = false;
    incoming.replacementEnabled = false;
    if (incoming.mediaKey && !existingTracks.some(t => t.id === incoming.id &&
        t.mediaKey === incoming.mediaKey && t.sourceType === incoming.sourceType)) incoming.mediaKey = null;
    if (incoming.spotifyTrackId) {
      incoming.spotifyMatchStatus = "unverified";
      incoming.spotifyMatchCheckedAt = null;
      incoming.spotifyMatchReason = "Подтвердите источник после импорта";
    }
    const existingIdx = findExistingIndex(merged, {
      id: incoming.id,
      spotifyTrackId: incoming.spotifyTrackId,
      audioUrl: incoming.audioUrl,
      mediaKey: incoming.mediaKey,
    });

    if (existingIdx >= 0) {
      const prev = merged[existingIdx];
      const next: LibertyTrackRecord = {
        ...prev,
        spotifyTrackId: incoming.spotifyTrackId ?? prev.spotifyTrackId,
        spotifyUri: incoming.spotifyUri ?? prev.spotifyUri,
        spotifyMatchStatus:
          incoming.spotifyTrackId && incoming.spotifyMatchStatus === "verified"
            ? "verified"
            : prev.spotifyMatchStatus === "verified" && prev.spotifyTrackId
              ? "verified"
              : incoming.spotifyMatchStatus,
        spotifyMatchReason: incoming.spotifyMatchReason ?? prev.spotifyMatchReason,
        spotifyMatchCheckedAt: incoming.spotifyMatchCheckedAt ?? prev.spotifyMatchCheckedAt,
        spotifyMatchManuallyConfirmed:
          incoming.spotifyMatchManuallyConfirmed || prev.spotifyMatchManuallyConfirmed,
        spotifyMatchCandidates:
          incoming.spotifyMatchCandidates.length > 0
            ? incoming.spotifyMatchCandidates
            : prev.spotifyMatchCandidates,
        title: incoming.title || prev.title,
        artist: incoming.artist || prev.artist,
        album: incoming.album ?? prev.album,
        version: incoming.version || prev.version,
        isrc: incoming.isrc ?? prev.isrc,
        coverUrl: incoming.coverUrl ?? prev.coverUrl,
        durationMs: incoming.durationMs ?? prev.durationMs,
        sourceMeta: incoming.sourceMeta ?? prev.sourceMeta,
        spotifyMeta: incoming.spotifyMeta ?? prev.spotifyMeta,
        sourceType:
          prev.sourceType === "local_handle" || prev.sourceType === "local_blob"
            ? prev.sourceType
            : incoming.sourceType,
        audioUrl: incoming.audioUrl ?? prev.audioUrl,
        sources: incoming.sources.length > 0 ? incoming.sources : prev.sources,
        preferredQuality: incoming.preferredQuality ?? prev.preferredQuality,
        lyrics: incoming.lyrics ?? prev.lyrics,
        inLibrary: incoming.inLibrary || prev.inLibrary,
        replacementEnabled: incoming.replacementEnabled,
        originUrl: incoming.originUrl ?? prev.originUrl,
        updatedAt: now,
      };

      const sourceChanged = prev.sourceType !== next.sourceType || prev.audioUrl !== next.audioUrl || prev.spotifyTrackId !== next.spotifyTrackId ||
        JSON.stringify(prev.sources) !== JSON.stringify(next.sources);
      if (sourceChanged) {
        next.spotifyMatchStatus = "unverified";
        next.spotifyMatchManuallyConfirmed = false;
        next.spotifyMatchCheckedAt = null;
        next.spotifyMeta = null;
        next.spotifyMatchCandidates = [];
        next.spotifyMatchReason = "Подтвердите источник после импорта";
        next.replacementEnabled = false;
      } else {
        next.replacementEnabled = prev.replacementEnabled;
        next.spotifyMatchStatus = prev.spotifyMatchStatus;
        next.spotifyMatchReason = prev.spotifyMatchReason;
      }
      const changed = sourceChanged ||
        prev.spotifyTrackId !== next.spotifyTrackId ||
        prev.spotifyMatchStatus !== next.spotifyMatchStatus ||
        prev.title !== next.title ||
        prev.artist !== next.artist ||
        prev.album !== next.album ||
        prev.version !== next.version ||
        prev.coverUrl !== next.coverUrl ||
        prev.audioUrl !== next.audioUrl ||
        prev.inLibrary !== next.inLibrary ||
        prev.replacementEnabled !== next.replacementEnabled;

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
    const s = obj.settings as Record<string, unknown>;
    nextSettings = {
      ...nextSettings,
      showActiveIndicator:
        typeof s.showActiveIndicator === "boolean"
          ? s.showActiveIndicator
          : nextSettings.showActiveIndicator,
      preferredAudioQuality:
        s.preferredAudioQuality === "auto" ||
        s.preferredAudioQuality === "lossless" ||
        s.preferredAudioQuality === "high" ||
        s.preferredAudioQuality === "standard" ||
        s.preferredAudioQuality === "low"
          ? s.preferredAudioQuality
          : nextSettings.preferredAudioQuality,
      enableSyncedLyrics:
        typeof s.enableSyncedLyrics === "boolean"
          ? s.enableSyncedLyrics
          : nextSettings.enableSyncedLyrics,
      lyricsOffsetMs:
        typeof s.lyricsOffsetMs === "number" && Number.isFinite(s.lyricsOffsetMs)
          ? s.lyricsOffsetMs
          : nextSettings.lyricsOffsetMs,
      appearance: s.appearance ? safeAppearance(s.appearance as LibertySettings["appearance"]) : nextSettings.appearance,
    };
  }

  return { tracks: merged, settings: nextSettings, summary };
}
