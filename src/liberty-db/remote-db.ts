import { isYandexTrackId, parseSpotifyTrackInput, validateHttpsAudioUrl } from "./parser";
import type { LibertyTrackRecord } from "./types";

export const REMOTE_LIBERTY_DB_SCHEMA_VERSION = 1 as const;
export const DEFAULT_REMOTE_LIBERTY_DB_URL =
  "https://raw.githubusercontent.com/wemkk1/SpotifyLibertyDB/main/list.json";
export const REMOTE_DB_CACHE_KEY = "spotify-liberty:remote-db-cache:v1";
export const DEFAULT_REFRESH_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes

export interface RemoteDbVerificationInfo {
  status: "verified";
  score: number;
  checkedAt: string;
  reason: string;
}

export interface RemoteDbEntry {
  spotifyTrackId: string;
  spotifyUri: string;
  yandexTrackId: string | null;
  title: string;
  artists: string[];
  album: string | null;
  version: string;
  durationMs: number | null;
  audioUrl: string;
  origin: string;
  verification: RemoteDbVerificationInfo;
}

export interface RemoteDbPayload {
  schemaVersion: typeof REMOTE_LIBERTY_DB_SCHEMA_VERSION;
  dbName: "SpotifyLibertyDB";
  generatedAt: string;
  sourceAttribution?: {
    name: string;
    repository: string;
    license?: string;
  };
  stats?: {
    sourceTotal: number;
    verifiedTracks: number;
    activeSpotifyIds: number;
    ambiguous: number;
    notFound: number;
    errors: number;
  };
  tracks: Record<string, RemoteDbEntry>;
}

export interface RemoteDbCacheState {
  url: string;
  schemaVersion: number | null;
  generatedAt: string | null;
  fetchedAt: string | null;
  activeCount: number;
  invalidSkipped: number;
  lastError: string | null;
  tracks: Record<string, RemoteDbEntry>;
}

export interface RemoteDbValidationResult {
  valid: boolean;
  payload?: RemoteDbPayload;
  activeCount: number;
  invalidSkipped: number;
  error?: string;
}

/**
 * Strictly validates a remote SpotifyLibertyDB JSON document.
 * Rejects malformed or unsupported payloads so the previous valid cache is never overwritten.
 */
export function validateRemoteLibertyDb(raw: unknown): RemoteDbValidationResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, activeCount: 0, invalidSkipped: 0, error: "Ожидался JSON-объект SpotifyLibertyDB." };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== REMOTE_LIBERTY_DB_SCHEMA_VERSION) {
    return {
      valid: false,
      activeCount: 0,
      invalidSkipped: 0,
      error: `Неподдерживаемая версия SpotifyLibertyDB: ${String(obj.schemaVersion ?? "отсутствует")}.`,
    };
  }

  if (obj.dbName !== "SpotifyLibertyDB") {
    return {
      valid: false,
      activeCount: 0,
      invalidSkipped: 0,
      error: `Неожиданное имя базы: ${String(obj.dbName ?? "отсутствует")}.`,
    };
  }

  if (!obj.tracks || typeof obj.tracks !== "object" || Array.isArray(obj.tracks)) {
    return {
      valid: false,
      activeCount: 0,
      invalidSkipped: 0,
      error: "Поле tracks отсутствует или имеет неверный формат.",
    };
  }

  const cleanTracks: Record<string, RemoteDbEntry> = {};
  let invalidSkipped = 0;

  for (const [keyId, val] of Object.entries(obj.tracks as Record<string, unknown>)) {
    if (!val || typeof val !== "object" || Array.isArray(val)) {
      invalidSkipped++;
      continue;
    }
    const r = val as Record<string, unknown>;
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

    const ver = r.verification as Record<string, unknown> | undefined;
    if (!ver || ver.status !== "verified") {
      invalidSkipped++;
      continue;
    }

    const title = typeof r.title === "string" && r.title.trim() ? r.title.trim() : null;
    if (!title) {
      invalidSkipped++;
      continue;
    }

    const artists = Array.isArray(r.artists)
      ? r.artists.map((a) => String(a || "").trim()).filter(Boolean)
      : [];

    cleanTracks[parsedSp.id] = {
      spotifyTrackId: parsedSp.id,
      spotifyUri: parsedSp.uri,
      yandexTrackId:
        typeof r.yandexTrackId === "string" && r.yandexTrackId.trim() ? r.yandexTrackId.trim() : null,
      title,
      artists,
      album: typeof r.album === "string" && r.album.trim() ? r.album.trim() : null,
      version: typeof r.version === "string" ? r.version.trim() : "Оригинал",
      durationMs: typeof r.durationMs === "number" && Number.isFinite(r.durationMs) ? r.durationMs : null,
      audioUrl: urlCheck.normalized,
      origin: typeof r.origin === "string" ? r.origin : "ym-liberty-db",
      verification: {
        status: "verified",
        score: typeof ver.score === "number" ? ver.score : 1,
        checkedAt: typeof ver.checkedAt === "string" ? ver.checkedAt : "",
        reason: typeof ver.reason === "string" ? ver.reason : "Проверено",
      },
    };
  }

  const activeCount = Object.keys(cleanTracks).length;
  if (activeCount === 0 && Object.keys(obj.tracks as Record<string, unknown>).length > 0) {
    return {
      valid: false,
      activeCount: 0,
      invalidSkipped,
      error: "Ни одна запись в удалённой базе не прошла валидацию.",
    };
  }

  return {
    valid: true,
    activeCount,
    invalidSkipped,
    payload: {
      schemaVersion: REMOTE_LIBERTY_DB_SCHEMA_VERSION,
      dbName: "SpotifyLibertyDB",
      generatedAt: typeof obj.generatedAt === "string" ? obj.generatedAt : new Date().toISOString(),
      sourceAttribution: obj.sourceAttribution as RemoteDbPayload["sourceAttribution"],
      stats: obj.stats as RemoteDbPayload["stats"],
      tracks: cleanTracks,
    },
  };
}

/**
 * Converts a verified remote SpotifyLibertyDB entry into a runtime LibertyTrackRecord
 * for PlaybackEngine consumption (without polluting user's personal records).
 */
export function remoteEntryToTrackRecord(entry: RemoteDbEntry): LibertyTrackRecord {
  return {
    id: `remote_${entry.spotifyTrackId}`,
    spotifyTrackId: entry.spotifyTrackId,
    spotifyUri: entry.spotifyUri,
    yandexTrackId: entry.yandexTrackId,
    spotifyMatchStatus: "verified",
    spotifyMatchReason: entry.verification.reason,
    spotifyMatchCheckedAt: entry.verification.checkedAt || null,
    spotifyMatchManuallyConfirmed: false,
    spotifyMatchCandidates: [],
    title: entry.title,
    artist: entry.artists.join(", "),
    album: entry.album,
    version: entry.version || "Оригинал",
    isrc: null,
    coverUrl: null,
    durationMs: entry.durationMs,
    sourceMeta: null,
    spotifyMeta: null,
    sourceType: "https_url",
    audioUrl: entry.audioUrl,
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: false,
    replacementEnabled: true,
    origin: "ym-liberty-db",
    originUrl: entry.audioUrl,
    createdAt: entry.verification.checkedAt || "",
    updatedAt: entry.verification.checkedAt || "",
  };
}

export interface RemoteStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class RemoteLibertyDbClient {
  private storage: RemoteStorageLike;
  private fetcher: FetchLike;
  private state: RemoteDbCacheState;
  private listeners = new Set<() => void>();

  constructor(storage?: RemoteStorageLike, fetcher?: FetchLike) {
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
          // ignore
        }
      },
    };
    this.fetcher = fetcher ?? ((u) => fetch(u));

    this.state = {
      url: DEFAULT_REMOTE_LIBERTY_DB_URL,
      schemaVersion: null,
      generatedAt: null,
      fetchedAt: null,
      activeCount: 0,
      invalidSkipped: 0,
      lastError: null,
      tracks: {},
    };
    this.loadCache();
  }

  private loadCache(): void {
    const raw = this.storage.getItem(REMOTE_DB_CACHE_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Partial<RemoteDbCacheState>;
      if (parsed && parsed.tracks && typeof parsed.tracks === "object") {
        this.state = {
          url: typeof parsed.url === "string" ? parsed.url : DEFAULT_REMOTE_LIBERTY_DB_URL,
          schemaVersion: typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : null,
          generatedAt: typeof parsed.generatedAt === "string" ? parsed.generatedAt : null,
          fetchedAt: typeof parsed.fetchedAt === "string" ? parsed.fetchedAt : null,
          activeCount: Object.keys(parsed.tracks).length,
          invalidSkipped: typeof parsed.invalidSkipped === "number" ? parsed.invalidSkipped : 0,
          lastError: null,
          tracks: parsed.tracks,
        };
      }
    } catch {
      // ignore corrupted cache
    }
  }

  private saveCache(): void {
    this.storage.setItem(REMOTE_DB_CACHE_KEY, JSON.stringify(this.state));
    for (const cb of this.listeners) {
      try {
        cb();
      } catch {
        // ignore
      }
    }
  }

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  getState(): RemoteDbCacheState {
    return { ...this.state };
  }

  getBySpotifyTrackId(spotifyTrackId: string): RemoteDbEntry | null {
    return this.state.tracks[spotifyTrackId] ?? null;
  }

  getAllEntries(): RemoteDbEntry[] {
    return Object.values(this.state.tracks);
  }

  shouldRefreshOnStartup(cooldownMs = DEFAULT_REFRESH_COOLDOWN_MS): boolean {
    if (this.state.activeCount === 0 || !this.state.fetchedAt) return true;
    const age = Date.now() - Date.parse(this.state.fetchedAt);
    return !Number.isFinite(age) || age >= cooldownMs;
  }

  /**
   * Fetches and validates the remote SpotifyLibertyDB JSON.
   * On network failure or corrupted JSON, preserves the last valid cached database untouched.
   */
  async refresh(url: string, force = false, cooldownMs = DEFAULT_REFRESH_COOLDOWN_MS): Promise<{
    ok: boolean;
    updated: boolean;
    message: string;
  }> {
    const urlCheck = validateHttpsAudioUrl(url);
    if (!urlCheck.valid || !urlCheck.normalized) {
      this.state.lastError = urlCheck.error || "Некорректный HTTPS URL удалённой базы.";
      this.saveCache();
      return { ok: false, updated: false, message: this.state.lastError };
    }

    if (!force && this.state.url === urlCheck.normalized && !this.shouldRefreshOnStartup(cooldownMs)) {
      return {
        ok: true,
        updated: false,
        message: `Используется актуальный кеш SpotifyLibertyDB (${this.state.activeCount} замен).`,
      };
    }

    try {
      const sep = urlCheck.normalized.includes("?") ? "&" : "?";
      const resp = await this.fetcher(`${urlCheck.normalized}${sep}t=${Date.now()}`);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const raw = await resp.json();
      const validation = validateRemoteLibertyDb(raw);
      if (!validation.valid || !validation.payload) {
        throw new Error(validation.error || "Некорректная схема JSON.");
      }

      this.state = {
        url: urlCheck.normalized,
        schemaVersion: validation.payload.schemaVersion,
        generatedAt: validation.payload.generatedAt,
        fetchedAt: new Date().toISOString(),
        activeCount: validation.activeCount,
        invalidSkipped: validation.invalidSkipped,
        lastError: null,
        tracks: validation.payload.tracks,
      };
      this.saveCache();
      return {
        ok: true,
        updated: true,
        message: `SpotifyLibertyDB обновлена: ${validation.activeCount} проверенных замен.`,
      };
    } catch (err: unknown) {
      const msg = `Ошибка обновления SpotifyLibertyDB (${err instanceof Error ? err.message : String(err)}). Сохранён последний корректный кеш (${this.state.activeCount} замен).`;
      this.state = { ...this.state, lastError: msg };
      this.saveCache();
      return { ok: false, updated: false, message: msg };
    }
  }
}
