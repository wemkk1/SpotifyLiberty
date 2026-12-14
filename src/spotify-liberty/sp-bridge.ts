import type { PlaybackEngine, SpotifyPlayerAdapter, SpotifyTrackSnapshot } from "./playback-engine";

export function readSpicetifyTrackSnapshot(): SpotifyTrackSnapshot | null {
  try {
    const data = Spicetify.Player?.data;
    const item = data?.item;
    if (!item || !item.uri) return null;

    const artists = Array.isArray(item.artists)
      ? item.artists.map((a: { name?: string }) => a?.name).filter(Boolean).join(", ")
      : item.metadata?.artist_name || "";

    return {
      uri: item.uri,
      playbackId: data.playbackId ?? null,
      title: item.name || item.metadata?.title || "",
      artist: artists,
      durationMs: item.duration?.milliseconds ?? (Number(item.metadata?.duration) || undefined),
      isPaused: typeof data.isPaused === "boolean" ? data.isPaused : !Spicetify.Player.isPlaying(),
      isLocal: Boolean(item.isLocal || item.uri.startsWith("spotify:local:")),
    };
  } catch {
    return null;
  }
}

export class SpicetifyBridge implements SpotifyPlayerAdapter {
  private restoreVolume: (() => void) | null = null;
  private readonly recoveryKey = "spotify-liberty:native-volume";

  constructor() {
    try {
      const saved = localStorage.getItem(this.recoveryKey);
      if (saved !== null) {
        const volume = Number(saved);
        if (Number.isFinite(volume) && volume >= 0 && volume <= 1) Spicetify.Player.setVolume(volume);
        localStorage.removeItem(this.recoveryKey);
      }
    } catch { /* Storage may be unavailable. */ }
  }

  private saveVolume(volume: number | null): void {
    try {
      if (volume === null) localStorage.removeItem(this.recoveryKey);
      else localStorage.setItem(this.recoveryKey, String(volume));
    } catch { /* Playback can continue without recovery storage. */ }
  }

  beginSilentPlayback(): boolean {
    if (this.restoreVolume) return true;
    const api = Spicetify.Platform.PlaybackAPI;
    if (!api || typeof api.setVolume !== "function") return false;
    const originalSet = api.setVolume;
    const originalGet = Spicetify.Player.getVolume;
    let volume = originalGet();
    if (!Number.isFinite(volume)) return false;
    this.saveVolume(volume);
    const setSilentVolume = (level: number) => {
      if (!Number.isFinite(level)) return;
      volume = Math.max(0, Math.min(1, level));
      this.saveVolume(volume);
      originalSet.call(api, 0);
    };
    try {
      api.setVolume = setSilentVolume;
      Spicetify.Player.getVolume = () => volume;
      originalSet.call(api, 0);
    } catch {
      api.setVolume = originalSet;
      Spicetify.Player.getVolume = originalGet;
      originalSet.call(api, volume);
      this.saveVolume(null);
      return false;
    }
    this.restoreVolume = () => {
      if (api.setVolume === setSilentVolume) api.setVolume = originalSet;
      Spicetify.Player.getVolume = originalGet;
      originalSet.call(api, volume);
      this.saveVolume(null);
    };
    return true;
  }

  endSilentPlayback(): void {
    const restore = this.restoreVolume;
    this.restoreVolume = null;
    restore?.();
  }

  seek(seconds: number): void {
    Spicetify.Player.seek(Math.round(seconds * 1000));
  }

  getProgress(): number {
    return Spicetify.Player.getProgress() / 1000;
  }
  getCurrentTrack(): SpotifyTrackSnapshot | null {
    return readSpicetifyTrackSnapshot();
  }

  pause(): void {
    try {
      Spicetify.Player?.pause();
    } catch {
      // ignore
    }
  }

  play(): void {
    try {
      Spicetify.Player?.play();
    } catch {
      // ignore
    }
  }

  next(): void {
    try {
      Spicetify.Player?.next();
    } catch {
      // ignore
    }
  }

  back(): void {
    try {
      Spicetify.Player?.back();
    } catch {
      // ignore
    }
  }

  getVolume(): number {
    try {
      const v = Spicetify.Player?.getVolume();
      if (typeof v === "number" && Number.isFinite(v)) {
        return Math.max(0, Math.min(1, v));
      }
    } catch {
      // ignore
    }
    return 1;
  }

  getMute(): boolean {
    try {
      return Boolean(Spicetify.Player?.getMute());
    } catch {
      return false;
    }
  }

  getRepeat(): number {
    try {
      const r = Spicetify.Player?.getRepeat();
      return typeof r === "number" ? r : 0;
    } catch {
      return 0;
    }
  }

  notify(message: string, isError = false): void {
    try {
      Spicetify.showNotification(message, isError, isError ? 5000 : 3000);
    } catch {
      console.log("[SpotifyLiberty]", message);
    }
  }
}

/**
 * Wires Spicetify.Player events, periodic volume sync, and navigator.mediaSession to PlaybackEngine.
 */
export function attachSpicetifyListeners(engine: PlaybackEngine): () => void {
  const onUnload = () => engine.stopToIdle();
  window.addEventListener("beforeunload", onUnload);
  const onSongChange = () => {
    void engine.onSpotifySongChange(readSpicetifyTrackSnapshot());
  };

  const onPlayPause = () => {
    engine.onSpotifyPlayPause(readSpicetifyTrackSnapshot());
  };

  Spicetify.Player.addEventListener("songchange", onSongChange);
  Spicetify.Player.addEventListener("onplaypause", onPlayPause);

  // Volume & zero-double-audio watchdog timer (active only when Liberty audio is running)
  const volumeTimer = window.setInterval(() => {
    const st = engine.getState();
    if (st.mode !== "idle") {
      engine.syncVolume();
      if (!engine.keepsSpotifyPlaying() && (st.isPlaying || st.isLoading)) {
        try {
          if (Spicetify.Player?.isPlaying()) {
            Spicetify.Player.pause();
          }
        } catch {
          // ignore
        }
      }
    }
  }, 200);

  // Sync MediaSession metadata & handlers when Liberty audio is active
  const unsubEngine = engine.subscribe((st) => {
    if (typeof navigator === "undefined" || !navigator.mediaSession) return;
    if (st.mode === "idle" || !st.activeRecord) return;

    try {
      if (typeof MediaMetadata !== "undefined") {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: st.activeRecord.title,
          artist: st.activeRecord.artist || "SpotifyLiberty",
          album: st.activeRecord.version || (st.mode === "replacement" ? "Замена SpotifyLiberty" : "Личная библиотека"),
          artwork: st.activeRecord.coverUrl
            ? [{ src: st.activeRecord.coverUrl, sizes: "512x512" }]
            : [],
        });
      }
      navigator.mediaSession.playbackState = st.isPlaying ? "playing" : "paused";
      navigator.mediaSession.setActionHandler("play", () => {
        if (!engine.getState().isPlaying) engine.togglePlay();
      });
      navigator.mediaSession.setActionHandler("pause", () => {
        if (engine.getState().isPlaying) engine.togglePlay();
      });
      navigator.mediaSession.setActionHandler("nexttrack", () => engine.next());
      navigator.mediaSession.setActionHandler("previoustrack", () => engine.previous());
      navigator.mediaSession.setActionHandler("seekto", (details) => {
        if (typeof details.seekTime === "number") {
          engine.seek(details.seekTime);
        }
      });
    } catch {
      // Some mediaSession features may not be supported in CEF
    }
  });

  // Initial snapshot sync (do not auto-replace if Spotify is already paused on startup)
  const initial = readSpicetifyTrackSnapshot();
  if (initial && !initial.isPaused) {
    void engine.onSpotifySongChange(initial);
  }

  return () => {
    engine.stopToIdle();
    window.removeEventListener("beforeunload", onUnload);
    Spicetify.Player.removeEventListener("songchange", onSongChange);
    Spicetify.Player.removeEventListener("onplaypause", onPlayPause);
    window.clearInterval(volumeTimer);
    unsubEngine();
  };
}
