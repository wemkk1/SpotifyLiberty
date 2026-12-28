import { getCatalogTrack } from "./catalog";
import { FckCatalog } from "./fck-catalog";
import { safeAppearance } from "./security";
import { buildLibertyDbExport, importLibertyDbJson, migrateRawTrackRecord } from "./importer";
import { findExplicitReplacement, findMatchSuggestions } from "./matcher";
import { deleteStoredMedia } from "./media-storage";
import { generateRecordId, parseSpotifyTrackInput } from "./parser";
import { DEFAULT_REMOTE_LIBERTY_DB_URL as legacyIndex, RemoteLibertyDbClient, remoteEntryToTrackRecord } from "./remote-db";
import type { VerificationResult } from "./spotify-verifier";
import {
  DEFAULT_APPEARANCE,
  DEFAULT_SETTINGS,
  LIBERTY_DB_SCHEMA_VERSION,
  type AppearanceSettings,
  type ImportSummary,
  type LibertyDbSnapshot,
  type LibertySettings,
  type LibertyTrackRecord,
  type MatchCandidate,
  type PlaybackTrackMeta,
  type SpotifyTrackMeta,
} from "./types";

const STORAGE_KEY_V3 = "spotify-liberty:liberty-db:v3";
const STORAGE_KEY_V2 = "spotify-liberty:liberty-db:v2";
const STORAGE_KEY_V1 = "spotify-liberty:liberty-db:v1";

export type StoreListener = () => void;

export interface StorageBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStorage(): StorageBackend {
  return {
    getItem(key: string) {
      try {
        if (typeof localStorage !== "undefined") {
          const val = localStorage.getItem(key);
          if (val !== null) return val;
        }
      } catch {
        // ignore
      }
      try {
        if (typeof Spicetify !== "undefined" && Spicetify.LocalStorage) {
          return Spicetify.LocalStorage.get(key);
        }
      } catch {
        // ignore
      }
      return null;
    },
    setItem(key: string, value: string) {
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.setItem(key, value);
          return;
        }
      } catch {
        // ignore
      }
      try {
        if (typeof Spicetify !== "undefined" && Spicetify.LocalStorage) {
          Spicetify.LocalStorage.set(key, value);
          return;
        }
      } catch {
        // ignore
      }
      throw new Error("Не удалось сохранить LibertyDB. Проверьте свободное место.");
    },
  };
}

export type NewTrackInput = Omit<
  LibertyTrackRecord,
  | "id"
  | "spotifyUri"
  | "createdAt"
  | "updatedAt"
  | "spotifyMatchStatus"
  | "spotifyMatchReason"
  | "spotifyMatchCheckedAt"
  | "spotifyMatchManuallyConfirmed"
  | "spotifyMatchCandidates"
  | "album"
  | "isrc"
  | "sourceMeta"
  | "spotifyMeta"
  | "sources"
  | "preferredQuality"
  | "lyrics"
> & {
  id?: string;
  album?: string | null;
  isrc?: string | null;
  sourceMeta?: LibertyTrackRecord["sourceMeta"];
  spotifyMeta?: LibertyTrackRecord["spotifyMeta"];
  sources?: LibertyTrackRecord["sources"];
  preferredQuality?: LibertyTrackRecord["preferredQuality"];
  lyrics?: LibertyTrackRecord["lyrics"];
  spotifyMatchStatus?: LibertyTrackRecord["spotifyMatchStatus"];
  spotifyMatchReason?: string | null;
  spotifyMatchCheckedAt?: string | null;
  spotifyMatchManuallyConfirmed?: boolean;
  spotifyMatchCandidates?: LibertyTrackRecord["spotifyMatchCandidates"];
};

export class LibertyDbStore {
  private tracks: LibertyTrackRecord[] = [];
  private settings: LibertySettings = {
    ...DEFAULT_SETTINGS,
    appearance: {
      ...DEFAULT_APPEARANCE,
      palette: { ...DEFAULT_APPEARANCE.palette },
      snow: { ...DEFAULT_APPEARANCE.snow },
    },
  };
  private savedTracks = this.tracks;
  private savedSettings = this.settings;
  private listeners = new Set<StoreListener>();
  private storage: StorageBackend;
  private remoteDb: RemoteLibertyDbClient;
  readonly catalog = new FckCatalog();

  constructor(storage?: StorageBackend, remoteDb?: RemoteLibertyDbClient) {
    this.storage = storage ?? getDefaultStorage();
    this.remoteDb = remoteDb ?? new RemoteLibertyDbClient(storage ? this.storage : undefined);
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
    this.remoteDb.select(legacyIndex);
  }

  getRemoteDb(): RemoteLibertyDbClient {
    return this.remoteDb;
  }

  async refreshRemoteDb(force = false): Promise<{ ok: boolean; updated: boolean; message: string }> {
    const previous = this.catalog.updated;
    await this.catalog.refresh(force);
    this.notifyListeners();
    return {
      ok: !this.catalog.failed,
      updated: previous !== this.catalog.updated,
      message: this.catalog.failed ? "F_ckCensor недоступен. Доступны только треки из последнего загруженного каталога."
        : "F_ckCensor · " + this.catalog.rows.size + " записей",
    };
  }

  private load(): void {
    const rawV3 = this.storage.getItem(STORAGE_KEY_V3);
    const rawV2 = rawV3 ? null : this.storage.getItem(STORAGE_KEY_V2);
    const rawV1 = rawV3 || rawV2 ? null : this.storage.getItem(STORAGE_KEY_V1);
    const raw = rawV3 ?? rawV2 ?? rawV1;
    if (!raw) return;

    try {
      const parsed = JSON.parse(raw) as Partial<LibertyDbSnapshot> & {
        schemaVersion?: number;
        tracks?: unknown[];
      };
      if (!parsed || !Array.isArray(parsed.tracks)) return;

      const now = new Date().toISOString();
      const loaded: LibertyTrackRecord[] = [];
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
        const ps = parsed.settings as Partial<LibertySettings>;
        this.settings = {
          ...DEFAULT_SETTINGS,
          ...ps,
          remoteLibertyDbUrl: DEFAULT_SETTINGS.remoteLibertyDbUrl,
          appearance: safeAppearance(ps.appearance),
        };
      }

      this.savedTracks = this.tracks;
      this.savedSettings = this.settings;
      if (needsPersistMigration) {
        this.persist();
      }
    } catch (err) {
      console.error("[SpotifyLiberty] Failed to parse saved LibertyDB:", err);
    }
  }

  private persist(): void {
    try {
      const snapshot = buildLibertyDbExport(this.tracks, this.settings);
      this.storage.setItem(STORAGE_KEY_V3, JSON.stringify(snapshot));
      this.savedTracks = this.tracks;
      this.savedSettings = this.settings;
    } catch (error) {
      this.tracks = this.savedTracks;
      this.settings = this.savedSettings;
      if (typeof Spicetify !== "undefined") Spicetify.showNotification("Изменения не сохранены. Освободите место и повторите.", true);
      throw error;
    }
    this.remoteDb.select(legacyIndex);
    this.notifyListeners();
  }

  private notifyListeners(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error("[SpotifyLiberty] Store listener error:", err);
      }
    }
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getTracks(): readonly LibertyTrackRecord[] {
    return this.tracks;
  }

  getTrackById(id: string): LibertyTrackRecord | undefined {
    return this.tracks.find((t) => t.id === id);
  }

  getReplacements(): LibertyTrackRecord[] {
    return this.tracks.filter(t => this.catalog.includes(t.spotifyTrackId));
  }

  getLibraryTracks(): LibertyTrackRecord[] {
    return this.tracks.filter((t) => t.inLibrary);
  }

  getSettings(): LibertySettings {
    return {
      ...this.settings,
      appearance: {
        ...this.settings.appearance,
        palette: { ...this.settings.appearance.palette },
        snow: { ...this.settings.appearance.snow },
      },
    };
  }

  updateSettings(patch: Partial<LibertySettings>): void {
    this.settings = {
      ...this.settings,
      ...patch,
      remoteLibertyDbUrl: DEFAULT_SETTINGS.remoteLibertyDbUrl,
      appearance: patch.appearance
        ? {
            ...this.settings.appearance,
            ...patch.appearance,
            palette: { ...this.settings.appearance.palette, ...(patch.appearance.palette || {}) },
            snow: { ...this.settings.appearance.snow, ...(patch.appearance.snow || {}) },
          }
        : this.settings.appearance,
    };
    this.persist();
  }

  updateAppearance(patch: Partial<AppearanceSettings>): void {
    this.updateSettings({
      appearance: {
        ...this.settings.appearance,
        ...patch,
        palette: { ...this.settings.appearance.palette, ...(patch.palette || {}) },
        snow: { ...this.settings.appearance.snow, ...(patch.snow || {}) },
      },
    });
  }

  resetAppearance(): void {
    this.updateSettings({
      appearance: {
        ...DEFAULT_APPEARANCE,
        palette: { ...DEFAULT_APPEARANCE.palette },
        snow: { ...DEFAULT_APPEARANCE.snow },
      },
    });
  }

  addTrack(input: NewTrackInput): LibertyTrackRecord {
    const now = new Date().toISOString();
    const parsedSpotify = input.spotifyTrackId ? parseSpotifyTrackInput(input.spotifyTrackId) : null;

    if (parsedSpotify && input.replacementEnabled) {
      this.tracks = this.tracks.map((t) =>
        t.spotifyTrackId === parsedSpotify.id ? { ...t, replacementEnabled: false, updatedAt: now } : t
      );
    }

    const record: LibertyTrackRecord = {
      id: input.id || generateRecordId(),
      spotifyTrackId: parsedSpotify?.id ?? null,
      spotifyUri: parsedSpotify?.uri ?? null,
      spotifyMatchStatus:
        input.spotifyMatchStatus ??
        (parsedSpotify ? (input.spotifyMatchManuallyConfirmed ? "verified" : "unverified") : "unverified"),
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
      updatedAt: now,
    };

    this.tracks = [record, ...this.tracks];
    this.persist();
    return record;
  }

  updateTrack(
    id: string,
    patch: Partial<Omit<LibertyTrackRecord, "id" | "createdAt">>
  ): LibertyTrackRecord | null {
    const idx = this.tracks.findIndex((t) => t.id === id);
    if (idx < 0) return null;

    const now = new Date().toISOString();
    const prev = this.tracks[idx];
    let spotifyTrackId = prev.spotifyTrackId;
    let spotifyUri = prev.spotifyUri;

    if (patch.spotifyTrackId !== undefined) {
      const parsed = patch.spotifyTrackId ? parseSpotifyTrackInput(patch.spotifyTrackId) : null;
      spotifyTrackId = parsed?.id ?? null;
      spotifyUri = parsed?.uri ?? null;
    }

    const replacementEnabled =
      patch.replacementEnabled !== undefined
        ? Boolean(patch.replacementEnabled && spotifyTrackId)
        : Boolean(prev.replacementEnabled && spotifyTrackId);

    if (spotifyTrackId && replacementEnabled) {
      this.tracks = this.tracks.map((t) =>
        t.id !== id && t.spotifyTrackId === spotifyTrackId
          ? { ...t, replacementEnabled: false, updatedAt: now }
          : t
      );
    }

    const updated: LibertyTrackRecord = {
      ...prev,
      ...patch,
      spotifyTrackId,
      spotifyUri,
      replacementEnabled,
      updatedAt: now,
    };

    if (updated.audioUrl !== prev.audioUrl || updated.mediaKey !== prev.mediaKey || updated.sourceType !== prev.sourceType ||
        (patch.sources && JSON.stringify(patch.sources) !== JSON.stringify(prev.sources))) {
      updated.sources = patch.sources ?? [];
      updated.spotifyMatchStatus = "unverified";
      updated.spotifyMatchReason = null;
      updated.spotifyMatchCheckedAt = null;
      updated.spotifyMatchManuallyConfirmed = patch.spotifyMatchManuallyConfirmed === true;
      if (!updated.spotifyMatchManuallyConfirmed) updated.replacementEnabled = false;
    }
    const nextList = [...this.tracks];
    nextList[idx] = updated;
    this.tracks = nextList;
    this.persist();
    return updated;
  }

  async deleteTrack(id: string): Promise<boolean> {
    const existing = this.tracks.find((t) => t.id === id);
    if (!existing) return false;
    this.tracks = this.tracks.filter((t) => t.id !== id);
    this.persist();
    await deleteStoredMedia(existing.mediaKey, existing.sourceType);
    return true;
  }

  bindSpotifyId(
    recordId: string,
    spotifyInput: string,
    enableReplacement = true,
    spotifyMeta?: SpotifyTrackMeta | null
  ): LibertyTrackRecord | null {
    const parsed = parseSpotifyTrackInput(spotifyInput);
    if (!parsed) return null;
    const now = new Date().toISOString();
    return this.updateTrack(recordId, {
      spotifyTrackId: parsed.id,
      spotifyMatchStatus: "verified",
      spotifyMatchReason: spotifyMeta
        ? `Подтверждено вручную: ${spotifyMeta.artists.join(", ")} — ${spotifyMeta.title}`
        : "Подтверждено вручную пользователем.",
      spotifyMatchCheckedAt: now,
      spotifyMatchManuallyConfirmed: true,
      spotifyMeta: spotifyMeta ?? undefined,
      replacementEnabled: enableReplacement,
    });
  }

  applyVerificationResult(recordId: string, result: VerificationResult): LibertyTrackRecord | null {
    const prev = this.getTrackById(recordId);
    if (!prev) return null;

    // A metadata match says nothing about whether the audio URL is trusted.
    const keepEnabled = prev.replacementEnabled && prev.spotifyTrackId === result.spotifyTrackId;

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
      album: result.enrichedAlbum !== undefined ? result.enrichedAlbum : prev.album,
      durationMs: result.enrichedDurationMs !== undefined ? result.enrichedDurationMs : prev.durationMs,
      isrc: result.enrichedIsrc !== undefined ? result.enrichedIsrc : prev.isrc,
      replacementEnabled:
        result.spotifyMatchStatus === "mismatch"
          ? false
          : keepEnabled,
    });
  }

  /**
   * Resolves active replacement strictly by Spotify Track ID:
   * 1. User's local LibertyDB record/override takes absolute priority (including explicit disable).
   * 2. Verified entry from centralized SpotifyLibertyDB cache.
   */
  findReplacementForSpotifyTrack(spotifyIdOrUri: string | null | undefined): LibertyTrackRecord | null {
    if (!this.settings.globalReplacementsEnabled || !spotifyIdOrUri) return null;
    const parsed = parseSpotifyTrackInput(spotifyIdOrUri);
    if (!parsed || !this.catalog.includes(parsed.id)) return null;

    const userOverride = this.tracks.find((t) => t.spotifyTrackId === parsed.id);
    const cached = this.remoteDb.getBySpotifyTrackId(parsed.id);
    const remoteEntry = cached && this.catalog.lookup(cached) ? cached : null;
    if (userOverride) {
      const resolved = findExplicitReplacement([userOverride], parsed.id, true);
      if (!resolved) return null;
      // Enrich migrated/legacy local records with confirmed source specs & lyrics from SpotifyLibertyDB when pointing to the same audioUrl
      if (remoteEntry) {
        const hasConfirmedLocal = resolved.sources.some((s) => s.confirmed);
        const sameAudio = resolved.audioUrl && resolved.audioUrl === remoteEntry.audioUrl;
        if (!hasConfirmedLocal && sameAudio && remoteEntry.sources.some((s) => s.confirmed)) {
          return {
            ...resolved,
            sources: remoteEntry.sources,
            lyrics: resolved.lyrics ?? remoteEntry.lyrics,
          };
        }
      }
      return resolved;
    }

    if (remoteEntry) {
      if (this.remoteDb.getState().url === legacyIndex && getCatalogTrack(parsed.id)?.hash === null) return null;
      return remoteEntryToTrackRecord(remoteEntry);
    }

    return null;
  }

  findSuggestionsForTrack(meta: PlaybackTrackMeta): MatchCandidate[] {
    return this.catalog.includes(meta.spotifyTrackId) ? findMatchSuggestions(this.getReplacements(), meta) : [];
  }

  exportSnapshot(): LibertyDbSnapshot {
    return buildLibertyDbExport(this.tracks, this.settings);
  }

  importSnapshot(rawJson: unknown): ImportSummary {
    const res = importLibertyDbJson(rawJson, this.tracks, this.settings);
    this.tracks = res.tracks;
    this.settings = res.settings;
    this.persist();
    return res.summary;
  }
}
