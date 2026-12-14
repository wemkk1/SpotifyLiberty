import type { SelectedAudioSource } from "../liberty-db/quality";
import type { LibertyDbStore } from "../liberty-db/store";
import { parseSpotifyTrackInput } from "../liberty-db/parser";
import type { AudioQualityPreference, LibertyTrackRecord, MatchCandidate, PlaybackTrackMeta } from "../liberty-db/types";

export interface ResolvedSource {
  url: string;
  fallbackUrls?: string[];
  selectedQuality?: SelectedAudioSource | null;
  revoke: () => void;
}

export type SourceResolver = (
  record: LibertyTrackRecord,
  preferredQuality?: AudioQualityPreference
) => Promise<ResolvedSource>;

export interface AudioAdapter {
  readonly currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  volume: number;
  muted: boolean;
  loadAndPlay(url: string): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  seek(seconds: number): void;
  stop(): void;
  onTimeUpdate(cb: (currentTime: number, duration: number) => void): () => void;
  onEnded(cb: () => void): () => void;
  onError(cb: (message: string) => void): () => void;
  onStateChange(cb: (paused: boolean) => void): () => void;
}

export interface SpotifyTrackSnapshot {
  uri: string | null;
  playbackId?: string | null;
  title: string;
  artist: string;
  durationMs?: number;
  isPaused: boolean;
  isLocal?: boolean;
}

export interface SpotifyPlayerAdapter {
  getCurrentTrack(): SpotifyTrackSnapshot | null;
  pause(): void;
  play(): void;
  next(): void;
  back(): void;
  getVolume(): number;
  getMute(): boolean;
  getRepeat(): number; // 0 = off, 1 = context, 2 = track
  beginSilentPlayback?(): boolean;
  endSilentPlayback?(): void;
  seek?(seconds: number): void;
  getProgress?(): number;
  notify(message: string, isError?: boolean): void;
}

export type EngineMode = "idle" | "replacement" | "library";

export interface PlaybackEngineState {
  mode: EngineMode;
  activeRecord: LibertyTrackRecord | null;
  activeQuality: SelectedAudioSource | null;
  replacedSpotifyId: string | null;
  isLoading: boolean;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  error: string | null;
  libraryQueue: LibertyTrackRecord[];
  libraryQueueIndex: number;
  suggestions: MatchCandidate[];
  currentSpotifyMeta: PlaybackTrackMeta | null;
}

export type EngineListener = (state: PlaybackEngineState) => void;

export class HtmlAudioAdapter implements AudioAdapter {
  private audio: HTMLAudioElement;
  private timeListeners = new Set<(t: number, d: number) => void>();
  private endedListeners = new Set<() => void>();
  private errorListeners = new Set<(msg: string) => void>();
  private stateListeners = new Set<(paused: boolean) => void>();
  private ignoreErrors = false;

  constructor() {
    this.audio = new Audio();
    this.audio.preload = "auto";

    this.audio.addEventListener("timeupdate", () => {
      const d = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
      for (const cb of this.timeListeners) cb(this.audio.currentTime || 0, d);
    });
    this.audio.addEventListener("loadedmetadata", () => {
      const d = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
      for (const cb of this.timeListeners) cb(this.audio.currentTime || 0, d);
    });
    this.audio.addEventListener("ended", () => {
      for (const cb of this.endedListeners) cb();
    });
    this.audio.addEventListener("play", () => {
      for (const cb of this.stateListeners) cb(false);
    });
    this.audio.addEventListener("pause", () => {
      for (const cb of this.stateListeners) cb(true);
    });
    this.audio.addEventListener("error", () => {
      if (this.ignoreErrors || !this.audio.src) return;
      const code = this.audio.error?.code;
      const reason =
        code === 2
          ? "Ошибка сети при загрузке аудио."
          : code === 3
            ? "Ошибка декодирования аудиофайла."
            : code === 4
              ? "Аудиоисточник недоступен или формат не поддерживается."
              : "Не удалось воспроизвести аудио.";
      for (const cb of this.errorListeners) cb(reason);
    });
  }

  get currentTime(): number {
    return this.audio.currentTime || 0;
  }

  get duration(): number {
    return Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
  }

  get paused(): boolean {
    return this.audio.paused;
  }

  get volume(): number {
    return this.audio.volume;
  }

  set volume(v: number) {
    this.audio.volume = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 1));
  }

  get muted(): boolean {
    return this.audio.muted;
  }

  set muted(m: boolean) {
    this.audio.muted = Boolean(m);
  }

  async loadAndPlay(url: string, timeoutMs = 4500): Promise<void> {
    this.ignoreErrors = false;
    this.audio.pause();
    this.audio.src = url;

    // Setting audio.src already initiates loading in HTML5; wait for canplay/loadeddata within timeoutMs
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        this.audio.removeEventListener("canplay", onReady);
        this.audio.removeEventListener("loadeddata", onReady);
        this.audio.removeEventListener("error", onErr);
      };
      const onReady = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve();
      };
      const onErr = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("Аудиоисточник недоступен или формат не поддерживается."));
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error("Превышено время ожидания загрузки аудио (таймаут)."));
      }, timeoutMs);

      this.audio.addEventListener("canplay", onReady);
      this.audio.addEventListener("loadeddata", onReady);
      this.audio.addEventListener("error", onErr);
    });

    await this.audio.play();
  }

  async play(): Promise<void> {
    await this.audio.play();
  }

  pause(): void {
    this.audio.pause();
  }

  seek(seconds: number): void {
    const dur = this.duration;
    const clamped = Math.max(0, dur > 0 ? Math.min(seconds, dur) : seconds);
    this.audio.currentTime = clamped;
  }

  stop(): void {
    this.ignoreErrors = true;
    try {
      this.audio.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
    } catch {
      // ignore
    }
  }

  onTimeUpdate(cb: (currentTime: number, duration: number) => void): () => void {
    this.timeListeners.add(cb);
    return () => this.timeListeners.delete(cb);
  }

  onEnded(cb: () => void): () => void {
    this.endedListeners.add(cb);
    return () => this.endedListeners.delete(cb);
  }

  onError(cb: (message: string) => void): () => void {
    this.errorListeners.add(cb);
    return () => this.errorListeners.delete(cb);
  }

  onStateChange(cb: (paused: boolean) => void): () => void {
    this.stateListeners.add(cb);
    return () => this.stateListeners.delete(cb);
  }
}

export class PlaybackEngine {
  private store: LibertyDbStore;
  private audio: AudioAdapter;
  private spotify: SpotifyPlayerAdapter;
  private resolveSource: SourceResolver;
  private listeners = new Set<EngineListener>();

  private generationId = 0;
  private activeRevoke: (() => void) | null = null;
  private bypassedTrackKey: string | null = null;
  private lastSpotifyPauseIssuedAt = 0;
  private lastHandledSpotifyKey: string | null = null;

  private activeLoadedUrl: string | null = null;
  private parallelPlayback = false;

  keepsSpotifyPlaying(): boolean {
    return this.parallelPlayback && this.state.mode === "replacement";
  }

  private releaseSilentPlayback(): void {
    if (!this.parallelPlayback) return;
    this.parallelPlayback = false;
    this.spotify.endSilentPlayback?.();
  }
  private state: PlaybackEngineState = {
    mode: "idle",
    activeRecord: null,
    activeQuality: null,
    replacedSpotifyId: null,
    isLoading: false,
    isPlaying: false,
    currentTimeSec: 0,
    durationSec: 0,
    error: null,
    libraryQueue: [],
    libraryQueueIndex: -1,
    suggestions: [],
    currentSpotifyMeta: null,
  };

  constructor(
    store: LibertyDbStore,
    audio: AudioAdapter,
    spotify: SpotifyPlayerAdapter,
    resolveSource: SourceResolver
  ) {
    this.store = store;
    this.audio = audio;
    this.spotify = spotify;
    this.resolveSource = resolveSource;

    this.audio.onTimeUpdate((currentTimeSec, durationSec) => {
      if (this.state.mode === "idle") return;
      this.setState({ currentTimeSec, durationSec });
    });

    this.audio.onStateChange((paused) => {
      if (this.state.mode === "idle") return;
      this.setState({ isPlaying: !paused });
    });

    this.audio.onEnded(() => {
      this.handleAudioEnded();
    });

    this.audio.onError((msg) => {
      if (this.state.mode === "idle") return;
      this.handlePlaybackFailure(this.generationId, msg);
    });

    this.store.subscribe(() => {
      this.handleStoreChanged();
    });
  }

  getState(): PlaybackEngineState {
    return { ...this.state };
  }

  subscribe(listener: EngineListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  private setState(patch: Partial<PlaybackEngineState>): void {
    this.state = { ...this.state, ...patch };
    const snap = this.getState();
    for (const cb of this.listeners) {
      try {
        cb(snap);
      } catch (err) {
        console.error("[SpotifyLiberty] Engine listener error:", err);
      }
    }
  }

  private makeTrackKey(snap: SpotifyTrackSnapshot): string {
    const parsed = parseSpotifyTrackInput(snap.uri);
    const id = parsed?.id ?? snap.uri ?? "unknown";
    return snap.playbackId ? `${id}:${snap.playbackId}` : id;
  }

  private issueSpotifyPause(): void {
    this.lastSpotifyPauseIssuedAt = Date.now();
    this.spotify.pause();
  }

  private stopAudioInternal(): void {
    this.audio.stop();
    if (this.activeRevoke) {
      try {
        this.activeRevoke();
      } catch {
        // ignore
      }
      this.activeRevoke = null;
    }
  }

  private syncVolumeFromSpotify(): void {
    this.audio.volume = this.spotify.getVolume();
    this.audio.muted = this.spotify.getMute();
  }

  /**
   * Call periodically or on volume changes to keep HTMLAudioElement synced with Spotify's volume bar.
   */
  syncVolume(): void {
    this.syncVolumeFromSpotify();
    if (this.keepsSpotifyPlaying() && !this.state.isLoading) {
      const snap = this.spotify.getCurrentTrack();
      if (parseSpotifyTrackInput(snap?.uri)?.id !== this.state.replacedSpotifyId) return;
      const progress = this.spotify.getProgress?.();
      if (progress !== undefined && Number.isFinite(progress) && Math.abs(progress - this.audio.currentTime) > 1.5) {
        this.audio.seek(progress);
      }
    }
  }

  /**
   * Called on Spicetify.Player "songchange".
   */
  async onSpotifySongChange(snap: SpotifyTrackSnapshot | null): Promise<void> {
    if (!snap || !snap.uri) {
      if (this.state.mode === "replacement") {
        this.stopToIdle();
      }
      this.setState({ currentSpotifyMeta: null, suggestions: [] });
      return;
    }

    const parsed = parseSpotifyTrackInput(snap.uri);
    const spotifyId = parsed?.id ?? null;
    const trackKey = this.makeTrackKey(snap);

    const meta: PlaybackTrackMeta = {
      spotifyTrackId: spotifyId,
      spotifyUri: parsed?.uri ?? snap.uri,
      title: snap.title || "",
      artist: snap.artist || "",
      durationMs: snap.durationMs,
    };

    // Clear bypass when track changes to a different Spotify track
    if (this.bypassedTrackKey && this.bypassedTrackKey !== trackKey) {
      this.bypassedTrackKey = null;
    }

    const suggestions = this.store.findSuggestionsForTrack(meta);

    // If user was playing personal library and triggered a Spotify track change (and Spotify isn't paused),
    // stop personal library so two audio sources never play simultaneously.
    if (this.state.mode === "library" && !snap.isPaused) {
      this.generationId++;
      this.stopAudioInternal();
      this.setState({
        mode: "idle",
        activeRecord: null,
        replacedSpotifyId: null,
        isLoading: false,
        isPlaying: false,
        currentTimeSec: 0,
        durationSec: 0,
        libraryQueue: [],
        libraryQueueIndex: -1,
      });
    }

    this.setState({ currentSpotifyMeta: meta, suggestions });

    // Never replace local tracks or non-track URIs
    if (!spotifyId || snap.isLocal) {
      if (this.state.mode === "replacement") {
        this.stopToIdle();
      }
      this.lastHandledSpotifyKey = trackKey;
      return;
    }

    // Bypass guard (prevents infinite loops on error or manual temporary disable)
    if (this.bypassedTrackKey === trackKey) {
      if (this.state.mode === "replacement") {
        this.stopToIdle();
      }
      this.lastHandledSpotifyKey = trackKey;
      return;
    }

    const replacement = this.store.findReplacementForSpotifyTrack(spotifyId);
    if (!replacement) {
      // Transition from replaced track to normal Spotify track
      if (this.state.mode === "replacement") {
        this.stopToIdle();
      }
      this.lastHandledSpotifyKey = trackKey;
      return;
    }

    // If Spotify switched tracks while paused, wait until playback actually starts (onplaypause)
    if (snap.isPaused && this.state.mode === "idle") {
      this.lastHandledSpotifyKey = trackKey;
      return;
    }

    // Prevent duplicate re-triggering for the same Spotify track (even if Spotify updates playbackId mid-start)
    if (
      this.state.mode === "replacement" &&
      this.state.replacedSpotifyId === spotifyId &&
      this.state.activeRecord?.id === replacement.id &&
      (this.state.isPlaying || this.state.isLoading)
    ) {
      this.lastHandledSpotifyKey = trackKey;
      return;
    }

    this.lastHandledSpotifyKey = trackKey;
    await this.startReplacement(replacement, spotifyId, trackKey);
  }

  /**
   * Called on Spicetify.Player "onplaypause".
   */
  onSpotifyPlayPause(snap: SpotifyTrackSnapshot | null): void {
    if (!snap) return;

    if (this.keepsSpotifyPlaying()) {
      if (parseSpotifyTrackInput(snap.uri)?.id !== this.state.replacedSpotifyId) {
        this.stopToIdle();
      } else if (!this.state.isLoading) {
        if (snap.isPaused) this.audio.pause();
        else if (this.audio.paused) void this.audio.play().catch(err => {
          this.handlePlaybackFailure(this.generationId, String(err));
        });
      }
      return;
    }

    // Ignore events immediately following our own spotify.pause() call
    if (snap.isPaused && Date.now() - this.lastSpotifyPauseIssuedAt < 350) {
      return;
    }

    // If user pressed Play in Spotify while idle on a track with an active replacement -> trigger replacement!
    if (this.state.mode === "idle" && !snap.isPaused && snap.uri && !snap.isLocal) {
      const parsed = parseSpotifyTrackInput(snap.uri);
      const trackKey = this.makeTrackKey(snap);
      if (parsed && this.bypassedTrackKey !== trackKey) {
        const replacement = this.store.findReplacementForSpotifyTrack(parsed.id);
        if (replacement) {
          this.lastHandledSpotifyKey = trackKey;
          void this.startReplacement(replacement, parsed.id, trackKey);
          return;
        }
      }
    }

    // If user pressed Play in Spotify while personal library is playing -> stop library, let Spotify play!
    if (this.state.mode === "library" && !snap.isPaused) {
      this.stopToIdle();
      return;
    }

    // If replacement is active and user clicked Play in Spotify's playbar -> prevent double audio!
    if (this.state.mode === "replacement" && !snap.isPaused) {
      const parsed = parseSpotifyTrackInput(snap.uri);
      if (parsed?.id && parsed.id === this.state.replacedSpotifyId) {
        // Keep Spotify paused so two sources never play simultaneously.
        // Only toggle our audio if it finished loading (never interrupt an in-flight load!).
        this.issueSpotifyPause();
        if (!this.state.isLoading) {
          this.togglePlay();
        }
      } else {
        // Different track started playing in Spotify -> stop replacement immediately
        this.stopToIdle();
      }
    }
  }

  private async startReplacement(
    record: LibertyTrackRecord,
    spotifyId: string,
    trackKey: string
  ): Promise<void> {
    const gen = ++this.generationId;
    this.stopAudioInternal();
    this.syncVolumeFromSpotify();

    this.parallelPlayback = this.spotify.beginSilentPlayback?.() ?? false;
    if (!this.parallelPlayback) this.issueSpotifyPause();

    this.setState({
      mode: "replacement",
      activeRecord: record,
      replacedSpotifyId: spotifyId,
      isLoading: true,
      isPlaying: false,
      currentTimeSec: 0,
      durationSec: 0,
      error: null,
      libraryQueue: [],
      libraryQueueIndex: -1,
    });

    try {
      const pref = this.store.getSettings().preferredAudioQuality;
      const resolved = await this.resolveSource(record, pref);
      if (gen !== this.generationId) {
        resolved.revoke();
        return;
      }

      this.activeRevoke = resolved.revoke;
      this.activeLoadedUrl = resolved.url;
      if (!this.parallelPlayback) this.issueSpotifyPause();
      this.syncVolumeFromSpotify();
      await this.loadWithFallbacks(resolved, gen);

      if (gen !== this.generationId) {
        this.stopAudioInternal();
        return;
      }

      if (this.parallelPlayback) {
        this.spotify.seek?.(this.audio.currentTime);
        this.spotify.play();
      } else this.issueSpotifyPause();
      this.setState({
        isLoading: false,
        isPlaying: !this.audio.paused,
        durationSec: this.audio.duration,
        activeQuality: resolved.selectedQuality ?? null,
        error: null,
      });
    } catch (err: unknown) {
      if (gen !== this.generationId) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.bypassedTrackKey = trackKey;
      this.handlePlaybackFailure(gen, msg);
    }
  }

  /**
   * Starts playing one or more tracks sequentially from the personal library.
   */
  async playLibraryTracks(queue: LibertyTrackRecord[], startIndex = 0): Promise<void> {
    if (queue.length === 0) return;
    const idx = Math.max(0, Math.min(startIndex, queue.length - 1));
    const record = queue[idx];
    const gen = ++this.generationId;

    this.stopAudioInternal();
    this.issueSpotifyPause();
    this.releaseSilentPlayback();
    this.syncVolumeFromSpotify();

    this.setState({
      mode: "library",
      activeRecord: record,
      replacedSpotifyId: null,
      isLoading: true,
      isPlaying: false,
      currentTimeSec: 0,
      durationSec: 0,
      error: null,
      libraryQueue: [...queue],
      libraryQueueIndex: idx,
    });

    try {
      const pref = this.store.getSettings().preferredAudioQuality;
      const resolved = await this.resolveSource(record, pref);
      if (gen !== this.generationId) {
        resolved.revoke();
        return;
      }

      this.activeRevoke = resolved.revoke;
      this.activeLoadedUrl = resolved.url;
      this.issueSpotifyPause();
      this.syncVolumeFromSpotify();
      await this.loadWithFallbacks(resolved, gen);

      if (gen !== this.generationId) {
        this.stopAudioInternal();
        return;
      }

      this.setState({
        isLoading: false,
        isPlaying: !this.audio.paused,
        durationSec: this.audio.duration,
        activeQuality: resolved.selectedQuality ?? null,
        error: null,
      });
    } catch (err: unknown) {
      if (gen !== this.generationId) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.handlePlaybackFailure(gen, msg);
    }
  }

  private async loadWithFallbacks(resolved: ResolvedSource, gen: number): Promise<void> {
    const urls = [resolved.url, ...(resolved.fallbackUrls ?? [])];
    let lastErr: unknown = null;
    for (let i = 0; i < urls.length; i++) {
      if (gen !== this.generationId) return;
      try {
        await this.audio.loadAndPlay(urls[i]);
        return;
      } catch (err) {
        lastErr = err;
        if (i + 1 < urls.length) {
          this.audio.stop();
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error("Не удалось загрузить аудиоисточник.");
  }

  private handlePlaybackFailure(gen: number, message: string): void {
    if (gen !== this.generationId) return;
    const wasReplacement = this.state.mode === "replacement";
    const snap = this.spotify.getCurrentTrack();
    if (wasReplacement && snap) {
      this.bypassedTrackKey = this.makeTrackKey(snap);
    }

    this.stopAudioInternal();
    if (this.keepsSpotifyPlaying() && !this.store.getSettings().fallbackToSpotifyOnError) this.spotify.pause();
    this.releaseSilentPlayback();
    this.setState({
      mode: "idle",
      activeRecord: null,
      replacedSpotifyId: null,
      isLoading: false,
      isPlaying: false,
      currentTimeSec: 0,
      durationSec: 0,
      error: message,
    });

    this.spotify.notify(`SpotifyLiberty: ${message}`, true);

    if (wasReplacement && this.store.getSettings().fallbackToSpotifyOnError) {
      this.spotify.play();
    }
  }

  private handleAudioEnded(): void {
    const gen = this.generationId;
    if (this.state.mode === "replacement") {
      const repeat = this.spotify.getRepeat();
      if (repeat === 2) {
        // Repeat One: replay our replacement track from 0
        this.audio.seek(0);
        if (this.keepsSpotifyPlaying()) this.spotify.seek?.(0);
        this.audio.play().catch((err) => {
          this.handlePlaybackFailure(gen, err instanceof Error ? err.message : String(err));
        });
        return;
      }
      // Advance to next track in Spotify's playlist / queue / shuffle
      this.stopToIdle();
      this.spotify.next();
      return;
    }

    if (this.state.mode === "library") {
      const nextIdx = this.state.libraryQueueIndex + 1;
      if (nextIdx < this.state.libraryQueue.length) {
        void this.playLibraryTracks(this.state.libraryQueue, nextIdx);
      } else {
        this.setState({ isPlaying: false, currentTimeSec: this.state.durationSec });
      }
    }
  }

  private handleStoreChanged(): void {
    if (this.state.mode !== "replacement" || !this.state.activeRecord || !this.state.replacedSpotifyId) return;
    const resolved = this.store.findReplacementForSpotifyTrack(this.state.replacedSpotifyId);

    if (!resolved) {
      // Replacement was disabled or deleted during playback -> restore native Spotify playback cleanly
      this.disableCurrentReplacementAndResumeSpotify();
    } else {
      this.setState({ activeRecord: resolved });
    }
  }

  /**
   * Disables replacement for the currently playing track instance and resumes Spotify playback.
   */
  disableCurrentReplacementAndResumeSpotify(): void {
    const snap = this.spotify.getCurrentTrack();
    if (snap) {
      this.bypassedTrackKey = this.makeTrackKey(snap);
    }
    this.stopToIdle();
    this.spotify.play();
  }

  togglePlay(): void {
    if (this.state.mode === "idle") return;
    if (this.keepsSpotifyPlaying()) {
      if (this.state.isLoading) return;
      if (this.audio.paused) {
        this.spotify.play();
        void this.audio.play().catch(err => this.handlePlaybackFailure(this.generationId, String(err)));
      } else {
        this.audio.pause();
        this.spotify.pause();
      }
      return;
    }
    if (this.audio.paused) {
      this.issueSpotifyPause();
      this.syncVolumeFromSpotify();
      this.audio.play().catch((err) => {
        this.handlePlaybackFailure(this.generationId, err instanceof Error ? err.message : String(err));
      });
    } else {
      this.audio.pause();
    }
  }

  seek(seconds: number): void {
    if (this.state.mode === "idle") return;
    this.audio.seek(seconds);
    if (this.keepsSpotifyPlaying()) this.spotify.seek?.(this.audio.currentTime);
    this.setState({ currentTimeSec: this.audio.currentTime });
  }

  next(): void {
    if (this.state.mode === "library") {
      const nextIdx = this.state.libraryQueueIndex + 1;
      if (nextIdx < this.state.libraryQueue.length) {
        void this.playLibraryTracks(this.state.libraryQueue, nextIdx);
      }
      return;
    }
    if (this.state.mode === "replacement") {
      this.stopToIdle();
      this.spotify.next();
    }
  }

  previous(): void {
    if (this.state.mode === "library") {
      if (this.audio.currentTime > 3) {
        this.seek(0);
        return;
      }
      const prevIdx = this.state.libraryQueueIndex - 1;
      if (prevIdx >= 0) {
        void this.playLibraryTracks(this.state.libraryQueue, prevIdx);
      } else {
        this.seek(0);
      }
      return;
    }
    if (this.state.mode === "replacement") {
      if (this.audio.currentTime > 3) {
        this.seek(0);
        return;
      }
      this.stopToIdle();
      this.spotify.back();
    }
  }

  /**
   * Switches audio quality during active playback while preserving position and play/pause state.
   * Uses generationId guard to prevent double audio or stale loads.
   */
  async switchQuality(preference: AudioQualityPreference): Promise<void> {
    if (this.state.mode === "idle" || !this.state.activeRecord) return;
    const record = this.state.activeRecord;
    const resumeSec = this.audio.currentTime || this.state.currentTimeSec || 0;
    const wasPlaying = !this.audio.paused && this.state.isPlaying;
    const gen = ++this.generationId;

    try {
      const resolved = await this.resolveSource(record, preference);
      if (gen !== this.generationId) {
        resolved.revoke();
        return;
      }

      // If the resolved URL is unchanged (e.g. track only has 1 available source), just update metadata cleanly!
      if (resolved.url === this.activeLoadedUrl) {
        resolved.revoke();
        this.setState({ activeQuality: resolved.selectedQuality ?? null });
        return;
      }

      this.stopAudioInternal();
      this.activeRevoke = resolved.revoke;
      this.activeLoadedUrl = resolved.url;
      if (!this.keepsSpotifyPlaying()) this.issueSpotifyPause();
      this.syncVolumeFromSpotify();
      this.setState({ isLoading: true, activeQuality: resolved.selectedQuality ?? null });

      await this.loadWithFallbacks(resolved, gen);
      if (gen !== this.generationId) {
        this.stopAudioInternal();
        return;
      }

      if (resumeSec > 0.2) {
        this.audio.seek(resumeSec);
      }
      if (!wasPlaying) {
        this.audio.pause();
      }
      if (this.keepsSpotifyPlaying()) {
        this.spotify.seek?.(this.audio.currentTime);
        if (wasPlaying) this.spotify.play();
      } else this.issueSpotifyPause();
      this.setState({
        isLoading: false,
        isPlaying: wasPlaying && !this.audio.paused,
        currentTimeSec: this.audio.currentTime,
        durationSec: this.audio.duration,
        activeQuality: resolved.selectedQuality ?? null,
        error: null,
      });
    } catch (err: unknown) {
      if (gen !== this.generationId) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.handlePlaybackFailure(gen, `Ошибка переключения качества: ${msg}`);
    }
  }

  stopToIdle(): void {
    this.generationId++;
    this.activeLoadedUrl = null;
    this.stopAudioInternal();
    if (this.keepsSpotifyPlaying() &&
        parseSpotifyTrackInput(this.spotify.getCurrentTrack()?.uri)?.id === this.state.replacedSpotifyId) {
      this.spotify.pause();
    }
    this.releaseSilentPlayback();
    this.setState({
      mode: "idle",
      activeRecord: null,
      activeQuality: null,
      replacedSpotifyId: null,
      isLoading: false,
      isPlaying: false,
      currentTimeSec: 0,
      durationSec: 0,
      libraryQueue: [],
      libraryQueueIndex: -1,
    });
  }

  clearError(): void {
    this.setState({ error: null });
  }
}
