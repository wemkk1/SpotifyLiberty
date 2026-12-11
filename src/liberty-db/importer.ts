import {
  generateRecordId,
  isYandexTrackId,
  parseSpotifyTrackInput,
  validateCoverUrl,
  validateHttpsAudioUrl,
} from "./parser";
import {
  DEFAULT_SETTINGS,
  LIBERTY_DB_SCHEMA_VERSION,
  type ImportSummary,
  type LibertyDbSnapshot,
  type LibertySettings,
  type LibertyTrackRecord,
  type SpotifyMatchStatus,
  type YmLibertyRawDb,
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
 * Exports LibertyDB as a clean, versioned JSON snapshot (v2) without secrets.
 */
export function buildLibertyDbExport(
  tracks: readonly LibertyTrackRecord[],
  settings: LibertySettings
): LibertyDbSnapshot {
  const sanitizedTracks: LibertyTrackRecord[] = tracks.map((t) => ({
    id: t.id,
    spotifyTrackId: t.spotifyTrackId,
    spotifyUri: t.spotifyTrackId ? `spotify:track:${t.spotifyTrackId}` : null,
    yandexTrackId: t.yandexTrackId,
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
      ymLibertyDbUrl: settings.ymLibertyDbUrl || DEFAULT_SETTINGS.ymLibertyDbUrl,
    },
    tracks: sanitizedTracks,
  };
}

/**
 * Migrates a single raw v1 or v2 track object into a normalized v2 LibertyTrackRecord
 * without losing any data. Rejects Yandex IDs mistakenly placed in spotifyTrackId/spotifyId.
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

  let yandexTrackId: string | null =
    typeof r.yandexTrackId === "string" && r.yandexTrackId.trim() ? r.yandexTrackId.trim() : null;

  // Support both v2 `spotifyTrackId` and legacy v1 `spotifyId` / `spotifyUri`
  const hadLegacyField = r.spotifyTrackId === undefined && r.spotifyId !== undefined;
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
  let migrated = hadLegacyField;

  if (rawSpotify) {
    // Guard against Yandex ID accidentally stored in Spotify ID field
    if (isYandexTrackId(rawSpotify) || (yandexTrackId && rawSpotify === yandexTrackId)) {
      if (!yandexTrackId && isYandexTrackId(rawSpotify)) {
        yandexTrackId = rawSpotify;
      }
      spotifyTrackId = null;
      spotifyUri = null;
      matchStatus = "mismatch";
      matchReason =
        "При миграции обнаружен Яндекс ID в поле Spotify ID — перенесён в yandexTrackId, требуется сопоставление со Spotify.";
      migrated = true;
    } else {
      const parsed = parseSpotifyTrackInput(rawSpotify);
      if (!parsed) {
        return { migrated: false, error: `Некорректный Spotify ID/URI (${rawSpotify}).` };
      }
      spotifyTrackId = parsed.id;
      spotifyUri = parsed.uri;
      if (typeof r.spotifyMatchStatus === "string" && VALID_MATCH_STATUSES.has(r.spotifyMatchStatus as SpotifyMatchStatus)) {
        matchStatus = r.spotifyMatchStatus as SpotifyMatchStatus;
      } else {
        matchStatus = "unverified";
        matchReason = matchReason || "Мигрировано из v1 — требуется проверка Spotify ID.";
        migrated = true;
      }
    }
  } else {
    if (typeof r.spotifyMatchStatus === "string" && VALID_MATCH_STATUSES.has(r.spotifyMatchStatus as SpotifyMatchStatus)) {
      matchStatus = r.spotifyMatchStatus as SpotifyMatchStatus;
    } else {
      matchStatus = "unverified";
      matchReason = matchReason || "Spotify Track ID ещё не назначен.";
    }
  }

  const coverCheck = validateCoverUrl(typeof r.coverUrl === "string" ? r.coverUrl : null);
  const title =
    typeof r.title === "string" && r.title.trim()
      ? r.title.trim()
      : yandexTrackId
        ? `Яндекс ID ${yandexTrackId}`
        : "Без названия";
  const artist = typeof r.artist === "string" ? r.artist.trim() : "";
  const version = typeof r.version === "string" ? r.version.trim() : "";

  const record: LibertyTrackRecord = {
    id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : generateRecordId(),
    spotifyTrackId,
    spotifyUri,
    yandexTrackId,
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
    mediaKey: typeof r.mediaKey === "string" ? r.mediaKey : null,
    fileName: typeof r.fileName === "string" ? r.fileName : null,
    mimeType: typeof r.mimeType === "string" ? r.mimeType : null,
    inLibrary: typeof r.inLibrary === "boolean" ? r.inLibrary : !spotifyTrackId,
    replacementEnabled:
      typeof r.replacementEnabled === "boolean"
        ? Boolean(r.replacementEnabled && spotifyTrackId)
        : Boolean(spotifyTrackId),
    origin:
      r.origin === "ym-liberty-db" || r.origin === "manual" || r.origin === "liberty-db-import"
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
    yandexTrackId?: string | null;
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
  if (candidate.yandexTrackId) {
    const byYm = list.findIndex((t) => t.yandexTrackId === candidate.yandexTrackId);
    if (byYm >= 0) return byYm;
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
 * Validates, migrates (v1 -> v2), and merges a LibertyDB JSON snapshot into existing state.
 * Idempotent: re-importing the same file updates/skips existing records instead of duplicating them.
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
  if (obj.schemaVersion !== 1 && obj.schemaVersion !== LIBERTY_DB_SCHEMA_VERSION) {
    summary.errors.push(
      `Неподдерживаемая версия схемы: ${String(obj.schemaVersion ?? "отсутствует")} (поддерживаются 1 и ${LIBERTY_DB_SCHEMA_VERSION}).`
    );
    return { tracks: [...existingTracks], settings: { ...existingSettings }, summary };
  }

  if (!Array.isArray(obj.tracks)) {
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
    if (res.migrated) summary.migrated++;

    const incoming = res.record;
    const existingIdx = findExistingIndex(merged, {
      id: incoming.id,
      spotifyTrackId: incoming.spotifyTrackId,
      yandexTrackId: incoming.yandexTrackId,
      audioUrl: incoming.audioUrl,
      mediaKey: incoming.mediaKey,
    });

    if (existingIdx >= 0) {
      const prev = merged[existingIdx];
      const next: LibertyTrackRecord = {
        ...prev,
        spotifyTrackId: incoming.spotifyTrackId ?? prev.spotifyTrackId,
        spotifyUri: incoming.spotifyUri ?? prev.spotifyUri,
        yandexTrackId: incoming.yandexTrackId ?? prev.yandexTrackId,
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
        inLibrary: incoming.inLibrary || prev.inLibrary,
        replacementEnabled: incoming.replacementEnabled,
        originUrl: incoming.originUrl ?? prev.originUrl,
        updatedAt: now,
      };

      const changed =
        prev.spotifyTrackId !== next.spotifyTrackId ||
        prev.yandexTrackId !== next.yandexTrackId ||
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
      globalReplacementsEnabled:
        typeof s.globalReplacementsEnabled === "boolean"
          ? s.globalReplacementsEnabled
          : nextSettings.globalReplacementsEnabled,
      fallbackToSpotifyOnError:
        typeof s.fallbackToSpotifyOnError === "boolean"
          ? s.fallbackToSpotifyOnError
          : nextSettings.fallbackToSpotifyOnError,
      showActiveIndicator:
        typeof s.showActiveIndicator === "boolean"
          ? s.showActiveIndicator
          : nextSettings.showActiveIndicator,
      remoteLibertyDbUrl:
        typeof s.remoteLibertyDbUrl === "string" && validateHttpsAudioUrl(s.remoteLibertyDbUrl).valid
          ? s.remoteLibertyDbUrl.trim()
          : nextSettings.remoteLibertyDbUrl,
      autoRefreshRemoteDb:
        typeof s.autoRefreshRemoteDb === "boolean"
          ? s.autoRefreshRemoteDb
          : nextSettings.autoRefreshRemoteDb,
      ymLibertyDbUrl:
        typeof s.ymLibertyDbUrl === "string" && validateHttpsAudioUrl(s.ymLibertyDbUrl).valid
          ? s.ymLibertyDbUrl.trim()
          : nextSettings.ymLibertyDbUrl,
    };
  }

  return { tracks: merged, settings: nextSettings, summary };
}

export interface YmImportOptions {
  filterIds?: string[];
  metadataHints?: Record<string, { title: string; artist: string; album?: string; durationMs?: number; version?: string }>;
  addToLibrary?: boolean;
}

/**
 * Imports YM Liberty `list.json` (`{ "tracks": { "YANDEX_TRACK_ID": "AUDIO_URL" } }`).
 * Preserves yandexTrackId, origin = "ym-liberty-db", and originUrl.
 * Never writes Yandex ID to spotifyTrackId; marks status as "unverified" until Spotify matching runs.
 */
export function importYmLibertyDb(
  rawJson: unknown,
  existingTracks: readonly LibertyTrackRecord[],
  options: YmImportOptions = {}
): { tracks: LibertyTrackRecord[]; summary: ImportSummary } {
  const summary: ImportSummary = {
    added: 0,
    updated: 0,
    skipped: 0,
    invalid: 0,
    migrated: 0,
    errors: [],
  };

  if (!rawJson || typeof rawJson !== "object" || Array.isArray(rawJson)) {
    summary.errors.push("Ожидался JSON-объект базы YM Liberty с полем tracks.");
    return { tracks: [...existingTracks], summary };
  }

  const rawTracks = (rawJson as Partial<YmLibertyRawDb>).tracks;
  if (!rawTracks || typeof rawTracks !== "object" || Array.isArray(rawTracks)) {
    summary.errors.push("В файле YM Liberty отсутствует объект tracks.");
    return { tracks: [...existingTracks], summary };
  }

  const filterSet = options.filterIds ? new Set(options.filterIds.map((id) => String(id).trim())) : null;
  const hints = options.metadataHints ?? {};
  const merged = [...existingTracks];
  const now = new Date().toISOString();

  for (const [rawId, rawUrl] of Object.entries(rawTracks)) {
    const ymId = String(rawId).trim();
    if (!ymId) {
      summary.invalid++;
      continue;
    }
    if (filterSet && !filterSet.has(ymId)) {
      continue;
    }

    const urlCheck = validateHttpsAudioUrl(typeof rawUrl === "string" ? rawUrl : null);
    if (!urlCheck.valid || !urlCheck.normalized) {
      summary.invalid++;
      summary.errors.push(`Яндекс ID ${ymId}: ${urlCheck.error ?? "некорректный URL"}`);
      continue;
    }

    const hint = hints[ymId];
    const existingIdx = merged.findIndex((t) => t.yandexTrackId === ymId);

    if (existingIdx >= 0) {
      const prev = merged[existingIdx];
      let changed = false;
      const next = { ...prev };

      if (prev.sourceType === "https_url" && prev.audioUrl !== urlCheck.normalized) {
        next.audioUrl = urlCheck.normalized;
        changed = true;
      }
      if (prev.originUrl !== urlCheck.normalized) {
        next.originUrl = urlCheck.normalized;
        changed = true;
      }
      if (hint && prev.title === `Яндекс ID ${ymId}` && hint.title) {
        next.title = hint.title;
        next.artist = hint.artist || prev.artist;
        if (hint.album) next.album = hint.album;
        if (hint.durationMs) next.durationMs = hint.durationMs;
        if (hint.version) next.version = hint.version;
        changed = true;
      }

      if (changed) {
        next.updatedAt = now;
        merged[existingIdx] = next;
        summary.updated++;
      } else {
        summary.skipped++;
      }
    } else {
      const record: LibertyTrackRecord = {
        id: `ym_${ymId}`,
        spotifyTrackId: null,
        spotifyUri: null,
        yandexTrackId: ymId,
        spotifyMatchStatus: "unverified",
        spotifyMatchReason: "Импортировано из YM Liberty — требуется сопоставление со Spotify Track ID.",
        spotifyMatchCheckedAt: null,
        spotifyMatchManuallyConfirmed: false,
        spotifyMatchCandidates: [],
        title: hint?.title || `Яндекс ID ${ymId}`,
        artist: hint?.artist || "",
        album: hint?.album ?? null,
        version: hint?.version || "YM Liberty",
        isrc: null,
        coverUrl: null,
        durationMs: hint?.durationMs ?? null,
        sourceMeta: null,
        spotifyMeta: null,
        sourceType: "https_url",
        audioUrl: urlCheck.normalized,
        mediaKey: null,
        fileName: null,
        mimeType: null,
        inLibrary: Boolean(options.addToLibrary),
        replacementEnabled: false,
        origin: "ym-liberty-db",
        originUrl: urlCheck.normalized,
        createdAt: now,
        updatedAt: now,
      };
      merged.push(record);
      summary.added++;
    }
  }

  return { tracks: merged, summary };
}
