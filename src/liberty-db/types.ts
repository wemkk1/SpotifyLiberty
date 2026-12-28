export const LIBERTY_DB_SCHEMA_VERSION = 3 as const;
export const DEFAULT_REMOTE_LIBERTY_DB_URL =
  "https://s3.spb.sprinthost.ru/s3-1030490/list_v2.json";

export type AudioSourceType = "local_handle" | "local_blob" | "https_url";

export type RecordOrigin = "manual" | "ym-liberty-db" | "liberty-db-import" | "spotify-liberty-db";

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

export type AudioQualityPreference = "auto" | "lossless" | "high" | "standard" | "low";

export type AudioQualityTier = "lossless" | "high" | "standard" | "low";

export interface AudioSourceVariant {
  id: string;
  url: string;
  format: string; // e.g. "FLAC", "MP3", "OGG", "WAV", "M4A"
  bitrateKbps: number | null;
  sampleRateHz: number | null;
  qualityTier: AudioQualityTier;
  /** True when codec/bitrate/sample rate were empirically verified from headers/metadata */
  confirmed: boolean;
  label: string;
}

export interface LyricsSourceConfig {
  url?: string | null;
  format?: "lrc" | "json" | "text" | null;
  offsetMs?: number;
  inlineText?: string | null;
}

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
  /** Verified or candidate 22-char Base62 Spotify Track ID */
  spotifyTrackId: string | null;
  /** Canonical spotify:track:<id> URI derived from spotifyTrackId */
  spotifyUri: string | null;

  /** Explicit verification state of spotifyTrackId */
  spotifyMatchStatus: SpotifyMatchStatus;
  spotifyMatchReason: string | null;
  spotifyMatchCheckedAt: string | null;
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
  /** Primary HTTPS audio URL when sourceType === "https_url" */
  audioUrl: string | null;
  /** Optional multi-quality HTTPS sources for this track */
  sources: AudioSourceVariant[];
  /** Optional per-track quality override (null = use global preference) */
  preferredQuality: AudioQualityPreference | null;
  /** Optional replacement-specific synced or plain lyrics config */
  lyrics: LyricsSourceConfig | null;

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

export type FontPresetId =
  | "default"
  | "unbounded"
  | "google-sans-flex"
  | "rubik"
  | "inter"
  | "lato"
  | "minecraft-pixel"
  | "jetbrains-mono"
  | "custom";

export type ThemePresetId =
  | "spotify-default"
  | "amoled-dark"
  | "midnight-blue"
  | "graphite"
  | "warm-charcoal"
  | "light"
  | "new-year"
  | "custom";

export interface ThemePalette {
  bg: string;
  surface: string;
  text: string;
  subtext: string;
  accent: string;
}

export interface SnowSettings {
  enabled: boolean;
  intensity: number; // 10..150 flakes
  speed: number; // 0.3..3.0
  size: number; // 1.5..7 px
  opacity: number; // 0.1..1.0
}

export type InterfaceStyle = "classic" | "expressive";

export interface AppearanceSettings {
  /** Look of the Spotify shell itself; colours come from the palette. */
  interfaceStyle: InterfaceStyle;
  fontPreset: FontPresetId;
  customFontName: string | null;
  customFontKey: string | null;
  fontSizePx: number; // 12..18
  fontWeight: number; // 300..700
  themePreset: ThemePresetId;
  palette: ThemePalette;
  snow: SnowSettings;
  smoothTransitions: boolean;
  backdropBlur: boolean;
  disableAllEffects: boolean;
}

export interface LibertySettings {
  globalReplacementsEnabled: boolean;
  fallbackToSpotifyOnError: boolean;
  showActiveIndicator: boolean;
  remoteLibertyDbUrl: string;
  autoRefreshRemoteDb: boolean;
  preferredAudioQuality: AudioQualityPreference;
  enableSyncedLyrics: boolean;
  lyricsOffsetMs: number;
  appearance: AppearanceSettings;
}

export interface LibertyDbSnapshot {
  schemaVersion: typeof LIBERTY_DB_SCHEMA_VERSION;
  app: "SpotifyLiberty";
  dbName: "LibertyDB";
  exportedAt: string;
  settings: LibertySettings;
  tracks: LibertyTrackRecord[];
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

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  interfaceStyle: "classic",
  fontPreset: "default",
  customFontName: null,
  customFontKey: null,
  fontSizePx: 14,
  fontWeight: 400,
  themePreset: "spotify-default",
  palette: {
    bg: "#121212",
    surface: "#181818",
    text: "#ffffff",
    subtext: "#b3b3b3",
    accent: "#1db954",
  },
  snow: {
    enabled: false,
    intensity: 45,
    speed: 1.0,
    size: 3.0,
    opacity: 0.55,
  },
  smoothTransitions: true,
  backdropBlur: true,
  disableAllEffects: false,
};

export const DEFAULT_SETTINGS: LibertySettings = {
  globalReplacementsEnabled: true,
  fallbackToSpotifyOnError: true,
  showActiveIndicator: true,
  remoteLibertyDbUrl: DEFAULT_REMOTE_LIBERTY_DB_URL,
  autoRefreshRemoteDb: true,
  preferredAudioQuality: "auto",
  enableSyncedLyrics: true,
  lyricsOffsetMs: 0,
  appearance: DEFAULT_APPEARANCE,
};
