export const LIBERTY_DB_SCHEMA_VERSION = 2 as const;
export const DEFAULT_YM_LIBERTY_DB_URL =
  "https://raw.githubusercontent.com/gagayhhad-tech/ym-liberty-db/refs/heads/main/list.json";

export type AudioSourceType = "local_handle" | "local_blob" | "https_url";

export type RecordOrigin = "manual" | "ym-liberty-db" | "liberty-db-import";

export type SpotifyMatchStatus =
  | "verified"
  | "unverified"
  | "ambiguous"
  | "not_found"
  | "mismatch"
  | "error";

export type VersionTag =
  | "remix"
  | "live"
  | "remaster"
  | "acoustic"
  | "instrumental"
  | "slowed"
  | "sped_up"
  | "radio_edit"
  | "clean"
  | "explicit";

export interface SourceTrackMeta {
  title: string;
  artists: string[];
  album: string | null;
  durationMs: number | null;
  isrc: string | null;
  version: string | null;
  explicit: boolean | null;
}

export interface SpotifyTrackMeta {
  id: string;
  uri: string;
  title: string;
  artists: string[];
  album: string | null;
  durationMs: number | null;
  isrc: string | null;
  explicit: boolean | null;
  url: string;
}

export interface SpotifyTrackCandidate {
  track: SpotifyTrackMeta;
  score: number;
  reason: string;
  versionConflict: boolean;
  isReplacementVersionPair: boolean;
}

export interface LibertyTrackRecord {
  id: string;
  /** Verified or candidate 22-char Base62 Spotify Track ID (strictly separate from yandexTrackId) */
  spotifyTrackId: string | null;
  /** Canonical spotify:track:<id> URI derived from spotifyTrackId */
  spotifyUri: string | null;
  /** Original Yandex Music Track ID (string), preserved separately */
  yandexTrackId: string | null;

  /** Explicit verification state of spotifyTrackId */
  spotifyMatchStatus: SpotifyMatchStatus;
  spotifyMatchReason: string | null;
  spotifyMatchCheckedAt: string | null;
  /** True when user explicitly confirmed binding (e.g. original audio -> censored Spotify version) */
  spotifyMatchManuallyConfirmed: boolean;
  spotifyMatchCandidates: SpotifyTrackCandidate[];

  title: string;
  artist: string;
  album: string | null;
  version: string;
  isrc: string | null;
  coverUrl: string | null;
  durationMs: number | null;

  sourceMeta: SourceTrackMeta | null;
  spotifyMeta: SpotifyTrackMeta | null;

  sourceType: AudioSourceType;
  /** Direct HTTPS audio URL when sourceType === "https_url" */
  audioUrl: string | null;
  /** Key in IndexedDB media store when sourceType is local_handle or local_blob */
  mediaKey: string | null;
  /** Original file name for display */
  fileName: string | null;
  mimeType: string | null;

  /** Whether this record is shown in "Личная библиотека" */
  inLibrary: boolean;
  /** Whether automatic replacement is enabled for this record */
  replacementEnabled: boolean;

  origin: RecordOrigin;
  originUrl: string | null;

  createdAt: string;
  updatedAt: string;
}

export interface LibertySettings {
  globalReplacementsEnabled: boolean;
  fallbackToSpotifyOnError: boolean;
  showActiveIndicator: boolean;
  remoteLibertyDbUrl: string;
  autoRefreshRemoteDb: boolean;
  ymLibertyDbUrl: string;
}

export interface LibertyDbSnapshot {
  schemaVersion: typeof LIBERTY_DB_SCHEMA_VERSION;
  app: "SpotifyLiberty";
  dbName: "LibertyDB";
  exportedAt: string;
  settings: LibertySettings;
  tracks: LibertyTrackRecord[];
}

export interface YmLibertyRawDb {
  tracks: Record<string, string>;
}

export interface ImportSummary {
  added: number;
  updated: number;
  skipped: number;
  invalid: number;
  migrated: number;
  errors: string[];
}

export interface MatchCandidate {
  record: LibertyTrackRecord;
  score: number;
  reason: string;
}

export interface PlaybackTrackMeta {
  spotifyTrackId: string | null;
  spotifyUri: string | null;
  title: string;
  artist: string;
  durationMs?: number;
}

export const DEFAULT_REMOTE_LIBERTY_DB_URL =
  "https://raw.githubusercontent.com/wemkk1/SpotifyLibertyDB/main/list.json";

export const DEFAULT_SETTINGS: LibertySettings = {
  globalReplacementsEnabled: true,
  fallbackToSpotifyOnError: true,
  showActiveIndicator: true,
  remoteLibertyDbUrl: DEFAULT_REMOTE_LIBERTY_DB_URL,
  autoRefreshRemoteDb: true,
  ymLibertyDbUrl: DEFAULT_YM_LIBERTY_DB_URL,
};
