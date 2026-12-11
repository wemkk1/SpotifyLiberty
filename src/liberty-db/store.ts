import {
  buildLibertyDbExport,
  importLibertyDbJson,
  importYmLibertyDb,
  migrateRawTrackRecord,
  type YmImportOptions,
} from "./importer";
import { findExplicitReplacement, findMatchSuggestions } from "./matcher";
import { deleteStoredMedia } from "./media-storage";
import { generateRecordId, parseSpotifyTrackInput } from "./parser";
import { RemoteLibertyDbClient, remoteEntryToTrackRecord } from "./remote-db";
import type { VerificationResult } from "./spotify-verifier";
import {
  DEFAULT_SETTINGS,
  LIBERTY_DB_SCHEMA_VERSION,
  type ImportSummary,
  type LibertyDbSnapshot,
  type LibertySettings,
  type LibertyTrackRecord,
  type MatchCandidate,
  type PlaybackTrackMeta,
  type SpotifyTrackMeta,
} from "./types";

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
        }
      } catch {
        // ignore
      }
      try {
        if (typeof Spicetify !== "undefined" && Spicetify.LocalStorage) {
          Spicetify.LocalStorage.set(key, value);
        }
      } catch {
        // ignore
      }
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
> & {
  id?: string;
  album?: string | null;
  isrc?: string | null;
  sourceMeta?: LibertyTrackRecord["sourceMeta"];
  spotifyMeta?: LibertyTrackRecord["spotifyMeta"];
  spotifyMatchStatus?: LibertyTrackRecord["spotifyMatchStatus"];
  spotifyMatchReason?: string | null;
  spotifyMatchCheckedAt?: string | null;
  spotifyMatchManuallyConfirmed?: boolean;
  spotifyMatchCandidates?: LibertyTrackRecord["spotifyMatchCandidates"];
};

export class LibertyDbStore {
  private tracks: LibertyTrackRecord[] = [];
  private settings: LibertySettings = { ...DEFAULT_SETTINGS };
  private listeners = new Set<StoreListener>();
  private storage: StorageBackend;
  private remoteDb: RemoteLibertyDbClient;

  constructor(storage?: StorageBackend, remoteDb?: RemoteLibertyDbClient) {
    this.storage = storage ?? getDefaultStorage();
    this.remoteDb = remoteDb ?? new RemoteLibertyDbClient(this.storage);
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

  getRemoteDb(): RemoteLibertyDbClient {
    return this.remoteDb;
  }

  async refreshRemoteDb(force = false): Promise<{ ok: boolean; updated: boolean; message: string }> {
    return this.remoteDb.refresh(this.settings.remoteLibertyDbUrl, force);
  }

  private load(): void {
    const rawV2 = this.storage.getItem(STORAGE_KEY_V2);
    const rawV1 = rawV2 ? null : this.storage.getItem(STORAGE_KEY_V1);
    const raw = rawV2 ?? rawV1;
    if (!raw) return;

    try {
      const parsed = JSON.parse(raw) as Partial<LibertyDbSnapshot> & { schemaVersion?: number; tracks?: unknown[] };
      if (!parsed || !Array.isArray(parsed.tracks)) return;

      const now = new Date().toISOString();
      const loaded: LibertyTrackRecord[] = [];
      let needsPersistMigration = Boolean(rawV1) || parsed.schemaVersion !== LIBERTY_DB_SCHEMA_VERSION;

      for (const item of parsed.tracks) {
        const res = migrateRawTrackRecord(item, now);
        if (res.record) {
          loaded.push(res.record);
          if (res.migrated) needsPersistMigration = true;
        }
      }

      this.tracks = loaded;
      if (parsed.settings && typeof parsed.settings === "object") {
        this.settings = { ...DEFAULT_SETTINGS, ...parsed.settings };
      }

      if (needsPersistMigration) {
        this.persist();
      }
    } catch (err) {
      console.error("[SpotifyLiberty] Failed to parse saved LibertyDB:", err);
    }
  }

  private persist(): void {
    const snapshot = buildLibertyDbExport(this.tracks, this.settings);
    this.storage.setItem(STORAGE_KEY_V2, JSON.stringify(snapshot));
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
    return this.tracks.filter(
      (t) => t.spotifyTrackId !== null || t.yandexTrackId !== null || t.origin === "ym-liberty-db"
    );
  }

  getLibraryTracks(): LibertyTrackRecord[] {
    return this.tracks.filter((t) => t.inLibrary);
  }

  getSettings(): LibertySettings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<LibertySettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.persist();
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
      yandexTrackId: input.yandexTrackId ?? null,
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

  /**
   * Explicitly binds a Spotify Track ID (manual user confirmation).
   */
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

  /**
   * Applies the output of verifyTrackRecordAgainstSpotify() to an existing record.
   */
  applyVerificationResult(recordId: string, result: VerificationResult): LibertyTrackRecord | null {
    const prev = this.getTrackById(recordId);
    if (!prev) return null;

    const shouldAutoEnable =
      result.spotifyMatchStatus === "verified" && Boolean(result.spotifyTrackId);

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
          : prev.replacementEnabled || shouldAutoEnable,
    });
  }

  /**
   * Resolves active replacement by Spotify Track ID with explicit priority:
   * 1. User's local LibertyDB record (if present & enabled -> plays user's record;
   *    if present & explicitly disabled -> suppresses remote DB for this track!).
   * 2. Cached verified entry from remote SpotifyLibertyDB.
   */
  findReplacementForSpotifyTrack(spotifyIdOrUri: string | null | undefined): LibertyTrackRecord | null {
    if (!this.settings.globalReplacementsEnabled || !spotifyIdOrUri) return null;
    const parsed = parseSpotifyTrackInput(spotifyIdOrUri);
    if (!parsed) return null;

    // Priority 1: User's own records / overrides
    const userOverride = this.tracks.find((t) => t.spotifyTrackId === parsed.id);
    if (userOverride) {
      return findExplicitReplacement([userOverride], parsed.id, true);
    }

    // Priority 2: Remote SpotifyLibertyDB verified entry
    const remoteEntry = this.remoteDb.getBySpotifyTrackId(parsed.id);
    if (remoteEntry) {
      return remoteEntryToTrackRecord(remoteEntry);
    }

    return null;
  }

  findSuggestionsForTrack(meta: PlaybackTrackMeta): MatchCandidate[] {
    return findMatchSuggestions(this.tracks, meta);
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

  importYmLiberty(rawJson: unknown, options?: YmImportOptions): ImportSummary {
    const res = importYmLibertyDb(rawJson, this.tracks, options);
    this.tracks = res.tracks;
    this.persist();
    return res.summary;
  }
}
