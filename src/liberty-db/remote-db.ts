import { catalogDigest, getCatalogTrack } from "./catalog";
import { boundedText } from "./security";
import { isYandexTrackId, parseSpotifyTrackInput, validateHttpsAudioUrl } from "./parser";
import { formatVariantLabel, inferFormatFromUrl, inferTier } from "./quality";
import type { AudioSourceVariant, LibertyTrackRecord, LyricsSourceConfig } from "./types";

export const REMOTE_LIBERTY_DB_SCHEMA_VERSION = 2 as const;
export const DEFAULT_REMOTE_LIBERTY_DB_URL =
  "https://raw.githubusercontent.com/wemkk1/SpotifyLibertyDB/main/list.json";
export const REMOTE_DB_CACHE_KEY = "spotify-liberty:remote-db-cache:v2";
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
  title: string;
  artists: string[];
  album: string | null;
  version: string;
  durationMs: number | null;
  audioUrl: string;
  sources: AudioSourceVariant[];
  lyrics: LyricsSourceConfig | null;
  origin: string;
  verification: RemoteDbVerificationInfo;
}

export interface RemoteDbPayload {
  schemaVersion: 1 | 2;
  dbName: "SpotifyLibertyDB";
  generatedAt: string;
  sourceAttribution?: {
    name: string;
    repository: string;
    license?: string;
  };
  stats?: {
    sourceTotal: number;
    verifiedSourceTracks?: number;
    verifiedTracks?: number;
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

function parseRemoteSources(rawSources: unknown, primaryUrl: string): AudioSourceVariant[] {
  const out: AudioSourceVariant[] = [];
  if (Array.isArray(rawSources)) {
    for (let i = 0; i < rawSources.length; i++) {
      const s = rawSources[i];
      if (!s || typeof s !== "object") continue;
      const rec = s as Record<string, unknown>;
      const urlCheck = validateHttpsAudioUrl(typeof rec.url === "string" ? rec.url : null);
      if (!urlCheck.valid || !urlCheck.normalized) continue;
      const format =
        typeof rec.format === "string" && rec.format.trim()
          ? rec.format.trim().toUpperCase()
          : inferFormatFromUrl(urlCheck.normalized);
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
        url: urlCheck.normalized,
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
      label: formatVariantLabel({ format, bitrateKbps: null, sampleRateHz: null, confirmed: false }),
    });
  }
  return out;
}

export function parseRemoteLyrics(raw: unknown): LyricsSourceConfig | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  let url: string | null = null;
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

/**
 * Strictly validates a remote SpotifyLibertyDB JSON document (v1 or v2, Spotify Track ID only).
 * Rejects malformed or unsupported payloads so the previous valid cache is never overwritten.
 */
export function validateRemoteLibertyDb(raw: unknown): RemoteDbValidationResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, activeCount: 0, invalidSkipped: 0, error: "Ожидался JSON-объект SpotifyLibertyDB." };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1 && obj.schemaVersion !== REMOTE_LIBERTY_DB_SCHEMA_VERSION) {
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
    if (!parsedSp || keyId !== parsedSp.id || isYandexTrackId(rawSpId)) {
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

    const sources = parseRemoteSources(r.sources, urlCheck.normalized);
    const lyrics = parseRemoteLyrics(r.lyrics);

    cleanTracks[parsedSp.id] = {
      spotifyTrackId: parsedSp.id,
      spotifyUri: parsedSp.uri,
      title,
      artists,
      album: typeof r.album === "string" && r.album.trim() ? r.album.trim() : null,
      version: typeof r.version === "string" ? r.version.trim() : "Оригинал",
      durationMs: typeof r.durationMs === "number" && Number.isFinite(r.durationMs) ? r.durationMs : null,
      audioUrl: urlCheck.normalized,
      sources,
      lyrics,
      origin: typeof r.origin === "string" ? r.origin : "spotify-liberty-db",
      verification: {
        status: "verified",
        score: typeof ver.score === "number" ? ver.score : 1,
        checkedAt: typeof ver.checkedAt === "string" ? ver.checkedAt : "",
        reason: typeof ver.reason === "string" ? ver.reason : "Проверено",
      },
    };
  }

  const activeCount = Object.keys(cleanTracks).length;
  if (activeCount === 0 || activeCount > 20000) {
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
      schemaVersion: obj.schemaVersion as 1 | 2,
      dbName: "SpotifyLibertyDB",
      generatedAt: typeof obj.generatedAt === "string" ? obj.generatedAt : new Date().toISOString(),
      sourceAttribution: obj.sourceAttribution as RemoteDbPayload["sourceAttribution"],
      stats: obj.stats as RemoteDbPayload["stats"],
      tracks: cleanTracks,
    },
  };
}

export function remoteEntryToTrackRecord(entry: RemoteDbEntry): LibertyTrackRecord {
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
    version: entry.version || "Оригинал",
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
    updatedAt: entry.verification.checkedAt || "",
  };
}

export interface RemoteStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type FetchLike = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const REMOTE_IDB_NAME = "spotify-liberty-remote-db";
const REMOTE_IDB_STORE = "cache";
const REMOTE_IDB_KEY = "latest";

let remoteIdbPromise: Promise<IDBDatabase> | null = null;
function openRemoteIdb(): Promise<IDBDatabase> {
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

async function idbReadRemoteCache(): Promise<Partial<RemoteDbCacheState> | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    const db = await openRemoteIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(REMOTE_IDB_STORE, "readonly");
      const req = tx.objectStore(REMOTE_IDB_STORE).get(REMOTE_IDB_KEY);
      req.onsuccess = () => resolve((req.result as Partial<RemoteDbCacheState>) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbWriteRemoteCache(state: RemoteDbCacheState): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false;
  try {
    const db = await openRemoteIdb();
    await new Promise<void>((resolve, reject) => {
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

export class RemoteLibertyDbClient {
  private storage: RemoteStorageLike;
  private useIndexedDb: boolean;
  private fetcher: FetchLike;
  private state: RemoteDbCacheState;
  private listeners = new Set<() => void>();
  private hydrationPromise: Promise<void>;
  private selected?: string;
  private generation = 0;

  select(url: string): void {
    if (this.selected === url) return;
    this.selected = url;
    this.generation++;
    if (this.state.url !== url) {
      this.state = { url, schemaVersion: null, generatedAt: null, fetchedAt: null,
        activeCount: 0, invalidSkipped: 0, lastError: null, tracks: {} };
      this.notify();
    }
  }

  constructor(storage?: RemoteStorageLike, fetcher?: FetchLike) {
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
          // ignore quota errors when IndexedDB is primary
        }
      },
    };
    this.fetcher = fetcher ?? (async (url) => {
      const body = await boundedText(url, 12 * 1024 * 1024);
      const target = new URL(url);
      const official = url.split("?")[0] === DEFAULT_REMOTE_LIBERTY_DB_URL ||
        target.href.startsWith("https://cdn.jsdelivr.net/gh/wemkk1/SpotifyLibertyDB@main/list.json?");
      if (official) {
        const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
        const digest = Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
        if (digest !== catalogDigest) throw new Error("Хеш базы изменился. Обновите проверенный индекс расширения.");
      }
      return { ok: true, status: 200, json: async () => JSON.parse(body) };
    });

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
    this.hydrationPromise = this.useIndexedDb ? this.hydrateFromIdb() : Promise.resolve();
  }

  private toCompactStoragePayload(): Record<string, unknown> {
    // Strip redundant verbose strings (spotifyUri, default unconfirmed source labels, verbose verification reasons)
    // Reduces 3,611 tracks from ~3.1 MB down to ~0.75 MB so both IndexedDB and localStorage store it effortlessly!
    const compactTracks: Record<string, unknown> = {};
    for (const [id, t] of Object.entries(this.state.tracks)) {
      const hasCustomSources = t.sources.length > 1 || t.sources.some((s) => s.confirmed);
      compactTracks[id] = [
        t.title,
        t.artists,
        t.audioUrl,
        t.album,
        t.durationMs,
        t.lyrics,
        hasCustomSources ? t.sources : null,
        t.origin,
        t.version,
        t.verification,
      ];
    }
    return {
      compact: 1,
      url: this.state.url,
      revision: catalogDigest,
      schemaVersion: this.state.schemaVersion,
      generatedAt: this.state.generatedAt,
      fetchedAt: this.state.fetchedAt,
      activeCount: this.state.activeCount,
      invalidSkipped: this.state.invalidSkipped,
      compactTracks,
    };
  }

  private expandCompactTracks(raw: Record<string, unknown>): Record<string, RemoteDbEntry> {
    const out: Record<string, RemoteDbEntry> = {};
    for (const [id, val] of Object.entries(raw)) {
      if (!Array.isArray(val) || val.length < 3) continue;
      const [title, artists, audioUrl, album, durationMs, lyricsUrl, customSources, origin, version, verification] = val;
      if (typeof title !== "string" || typeof audioUrl !== "string") continue;
      const sources = Array.isArray(customSources)
        ? (customSources as AudioSourceVariant[])
        : parseRemoteSources(null, audioUrl);
      out[id] = {
        spotifyTrackId: id,
        spotifyUri: `spotify:track:${id}`,
        title,
        artists: Array.isArray(artists) ? (artists as string[]) : [],
        album: typeof album === "string" ? album : null,
        version: typeof version === "string" ? version : "Оригинал",
        durationMs: typeof durationMs === "number" ? durationMs : null,
        audioUrl,
        sources,
        lyrics: parseRemoteLyrics(typeof lyricsUrl === "string" ? { url: lyricsUrl } : lyricsUrl),
        origin: typeof origin === "string" ? origin : "spotify-liberty-db",
        verification: verification ? verification as RemoteDbVerificationInfo : { status: "verified", score: 0, checkedAt: "", reason: "Старый кеш" },
      };
    }
    return out;
  }

  private applyParsedCache(parsed: (Partial<RemoteDbCacheState> & { compact?: number; compactTracks?: Record<string, unknown> }) | null): void {
    if (!parsed || (this.selected && parsed.url !== this.selected) || (parsed as { revision?: string }).revision !== catalogDigest) return;
    let tracks: Record<string, RemoteDbEntry> | null = null;
    if (parsed.compact === 1 && parsed.compactTracks && typeof parsed.compactTracks === "object") {
      tracks = this.expandCompactTracks(parsed.compactTracks);
    } else if (parsed.tracks && typeof parsed.tracks === "object") {
      tracks = parsed.tracks;
    }
    if (!tracks) return;
    const validated = validateRemoteLibertyDb({ dbName: "SpotifyLibertyDB", schemaVersion: parsed.schemaVersion, tracks });
    if (!validated.payload) return;
    tracks = validated.payload.tracks;
    this.state = {
      url: typeof parsed.url === "string" ? parsed.url : DEFAULT_REMOTE_LIBERTY_DB_URL,
      schemaVersion: typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : null,
      generatedAt: typeof parsed.generatedAt === "string" ? parsed.generatedAt : null,
      fetchedAt: typeof parsed.fetchedAt === "string" ? parsed.fetchedAt : null,
      activeCount: Object.keys(tracks).length,
      invalidSkipped: typeof parsed.invalidSkipped === "number" ? parsed.invalidSkipped : 0,
      lastError: null,
      tracks,
    };
  }

  private loadCache(): void {
    const raw = this.storage.getItem(REMOTE_DB_CACHE_KEY);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as Partial<RemoteDbCacheState> & {
        compact?: number;
        compactTracks?: Record<string, unknown>;
      };
      this.applyParsedCache(parsed);
    } catch {
      // ignore corrupted cache
    }
  }

  private async hydrateFromIdb(): Promise<void> {
    const cached = (await idbReadRemoteCache()) as
      | (Partial<RemoteDbCacheState> & { compact?: number; compactTracks?: Record<string, unknown> })
      | null;
    if (!cached || (!cached.tracks && !cached.compactTracks)) return;
    const cachedTs = cached.fetchedAt ? Date.parse(cached.fetchedAt) : 0;
    const currentTs = this.state.fetchedAt ? Date.parse(this.state.fetchedAt) : 0;
    if (this.state.activeCount === 0 || cachedTs >= currentTs) {
      this.applyParsedCache(cached);
      this.notify();
    }
  }

  private notify(): void {
    for (const cb of this.listeners) {
      try {
        cb();
      } catch {
        // ignore
      }
    }
  }

  private async saveCache(): Promise<void> {
    const compactPayload = this.toCompactStoragePayload();
    let savedToIdb = false;
    if (this.useIndexedDb) {
      savedToIdb = await idbWriteRemoteCache(compactPayload as unknown as RemoteDbCacheState);
    }
    if (savedToIdb) {
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.removeItem(REMOTE_DB_CACHE_KEY);
        }
      } catch {
        // ignore
      }
    } else {
      // Compact fallback (~0.75 MB for 3,611 tracks — well within 5 MB localStorage quota)
      this.storage.setItem(REMOTE_DB_CACHE_KEY, JSON.stringify(compactPayload));
    }
    this.notify();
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
    return !Number.isFinite(age) || age < 0 || age >= cooldownMs;
  }

  async refresh(
    url: string,
    force = false,
    cooldownMs = DEFAULT_REFRESH_COOLDOWN_MS
  ): Promise<{
    ok: boolean;
    updated: boolean;
    message: string;
  }> {
    const urlCheck = validateHttpsAudioUrl(url);
    this.select(urlCheck.normalized ?? url);
    const generation = ++this.generation;
    const stale = { ok: false, updated: false, message: "Запрос заменён новым." };
    await this.hydrationPromise;
    if (generation !== this.generation) return stale;
    if (!urlCheck.valid || !urlCheck.normalized) {
      this.state.lastError = urlCheck.error || "Некорректный HTTPS URL удалённой базы.";
      await this.saveCache();
      return { ok: false, updated: false, message: this.state.lastError };
    }

    if (!force && this.state.url === urlCheck.normalized && !this.shouldRefreshOnStartup(cooldownMs)) {
      return {
        ok: true,
        updated: false,
        message: `Используется актуальный кеш SpotifyLibertyDB (${this.state.activeCount} замен).`,
      };
    }

    const candidates: string[] = [urlCheck.normalized];
    const ghRawMatch = urlCheck.normalized.match(
      /^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/(?:refs\/heads\/)?([^/]+)\/(.+)$/
    );
    if (ghRawMatch && urlCheck.normalized === DEFAULT_REMOTE_LIBERTY_DB_URL) {
      const [, owner, repo, branch, filePath] = ghRawMatch;
      candidates.push(`https://cdn.jsdelivr.net/gh/${owner}/${repo}@${branch}/${filePath}`);
    }

    let lastErr: unknown = null;
    for (const candidateUrl of candidates) {
      try {
        const sep = candidateUrl.includes("?") ? "&" : "?";
        const resp = await this.fetcher(`${candidateUrl}${sep}t=${Date.now()}`);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const raw = await resp.json();
        if (generation !== this.generation) return stale;
        const validation = validateRemoteLibertyDb(raw);
        if (!validation.valid || !validation.payload) {
          throw new Error(validation.error || "Некорректная схема JSON.");
        }

        if (urlCheck.normalized === DEFAULT_REMOTE_LIBERTY_DB_URL) {
          for (const entry of Object.values(validation.payload.tracks)) {
            const reference = getCatalogTrack(entry.spotifyTrackId);
            if (reference?.alternate) {
              entry.audioUrl = reference.alternate;
              entry.sources = parseRemoteSources(null, entry.audioUrl);
            }
          }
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
        await this.saveCache();
        return {
          ok: true,
          updated: true,
          message: `SpotifyLibertyDB v${validation.payload.schemaVersion} обновлена: ${validation.activeCount} проверенных замен.`,
        };
      } catch (err: unknown) {
        if (generation !== this.generation) return stale;
        lastErr = err;
      }
    }

    const msg = `Ошибка обновления SpotifyLibertyDB (${lastErr instanceof Error ? lastErr.message : String(lastErr)}). Сохранён последний корректный кеш (${this.state.activeCount} замен).`;
    this.state = { ...this.state, lastError: msg };
    await this.saveCache();
    return { ok: false, updated: false, message: msg };
  }
}
