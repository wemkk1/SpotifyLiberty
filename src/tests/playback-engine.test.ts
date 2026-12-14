import test from "node:test";
import assert from "node:assert/strict";
import { LibertyDbStore, type StorageBackend } from "../liberty-db/store";
import {
  PlaybackEngine,
  type AudioAdapter,
  type ResolvedSource,
  type SpotifyPlayerAdapter,
  type SpotifyTrackSnapshot,
} from "../spotify-liberty/playback-engine";

class MemoryStorage implements StorageBackend {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

class MockAudio implements AudioAdapter {
  currentTime = 0;
  duration = 180;
  paused = true;
  volume = 1;
  muted = false;
  loadedUrl: string | null = null;
  playCount = 0;
  stopCount = 0;

  private endedCbs = new Set<() => void>();
  private errorCbs = new Set<(m: string) => void>();
  private stateCbs = new Set<(p: boolean) => void>();

  async loadAndPlay(url: string): Promise<void> {
    this.loadedUrl = url;
    this.currentTime = 0;
    this.paused = false;
    this.playCount++;
    for (const cb of this.stateCbs) cb(false);
  }
  async play(): Promise<void> {
    this.paused = false;
    this.playCount++;
    for (const cb of this.stateCbs) cb(false);
  }
  pause(): void {
    this.paused = true;
    for (const cb of this.stateCbs) cb(true);
  }
  seek(s: number): void {
    this.currentTime = s;
  }
  stop(): void {
    this.paused = true;
    this.loadedUrl = null;
    this.stopCount++;
  }
  onTimeUpdate(): () => void {
    return () => {};
  }
  onEnded(cb: () => void): () => void {
    this.endedCbs.add(cb);
    return () => this.endedCbs.delete(cb);
  }
  onError(cb: (m: string) => void): () => void {
    this.errorCbs.add(cb);
    return () => this.errorCbs.delete(cb);
  }
  onStateChange(cb: (p: boolean) => void): () => void {
    this.stateCbs.add(cb);
    return () => this.stateCbs.delete(cb);
  }

  emitEnded(): void {
    for (const cb of this.endedCbs) cb();
  }
  emitError(msg: string): void {
    for (const cb of this.errorCbs) cb(msg);
  }
}

class MockSpotify implements SpotifyPlayerAdapter {
  track: SpotifyTrackSnapshot | null = null;
  paused = false;
  volume = 0.7;
  muted = false;
  repeat = 0;
  nextCount = 0;
  backCount = 0;
  pauseCount = 0;
  playCount = 0;
  notifications: Array<{ message: string; isError: boolean }> = [];

  getCurrentTrack() {
    return this.track;
  }
  pause() {
    this.paused = true;
    this.pauseCount++;
  }
  play() {
    this.paused = false;
    this.playCount++;
  }
  next() {
    this.nextCount++;
  }
  back() {
    this.backCount++;
  }
  getVolume() {
    return this.volume;
  }
  getMute() {
    return this.muted;
  }
  getRepeat() {
    return this.repeat;
  }
  notify(message: string, isError = false) {
    this.notifications.push({ message, isError });
  }
}

const SP_ID_A = "4cOdK2wGLETKBW3PvgPWqT";
const SP_ID_B = "111111111111111111111a";

test("parallel replacement follows native playback and releases mute on track changes", async () => {
  const store = new LibertyDbStore(new MemoryStorage());
  store.importSnapshot({ schemaVersion: 3, tracks: [{
    id: "parallel", title: "Sample", artist: "Artist", sourceType: "https_url",
    audioUrl: "https://example.com/audio.mp3", spotifyTrackId: SP_ID_A,
  }] });
  store.bindSpotifyId("parallel", SP_ID_A, true);
  class ParallelSpotify extends MockSpotify {
    silent = false;
    position = 0;
    beginSilentPlayback() { this.silent = true; return true; }
    endSilentPlayback() { this.silent = false; }
    seek(seconds: number) { this.position = seconds; }
    getProgress() { return this.position; }
  }
  const spotify = new ParallelSpotify();
  const audio = new MockAudio();
  const engine = new PlaybackEngine(store, audio, spotify, async () => ({ url: "https://example.com/audio.mp3", revoke() {} }));
  spotify.track = { uri: `spotify:track:${SP_ID_A}`, title: "Sample", artist: "Artist", isPaused: false };
  await engine.onSpotifySongChange(spotify.track);
  assert.equal(spotify.silent, true);
  assert.equal(spotify.paused, false);
  assert.equal(engine.keepsSpotifyPlaying(), true);
  assert.equal(spotify.pauseCount, 0, "parallel startup must not enqueue native pause events that stop replacement audio later");
  engine.togglePlay();
  assert.equal(audio.paused, true);
  assert.equal(spotify.paused, true);
  engine.togglePlay();
  assert.equal(audio.paused, false);
  assert.equal(spotify.paused, false);
  engine.seek(42);
  assert.equal(spotify.position, 42);
  spotify.position = 60;
  engine.syncVolume();
  assert.equal(audio.currentTime, 60);
  engine.onSpotifyPlayPause({ ...spotify.track, isPaused: true });
  assert.equal(audio.paused, true);
  engine.onSpotifyPlayPause(spotify.track);
  await Promise.resolve();
  assert.equal(audio.paused, false);
  spotify.track = { ...spotify.track, uri: `spotify:track:${SP_ID_B}` };
  await engine.onSpotifySongChange(spotify.track);
  assert.equal(spotify.silent, false);
  assert.equal(spotify.paused, false);
  assert.equal(engine.getState().mode, "idle");
});

test("parallel source failure restores native playback and releases mute", async () => {
  const store = new LibertyDbStore(new MemoryStorage());
  store.importSnapshot({ schemaVersion: 3, tracks: [{
    id: "failure", title: "Sample", sourceType: "https_url",
    audioUrl: "https://example.com/audio.mp3", spotifyTrackId: SP_ID_A,
  }] });
  store.bindSpotifyId("failure", SP_ID_A, true);
  const spotify = Object.assign(new MockSpotify(), {
    silent: false,
    beginSilentPlayback() { this.silent = true; return true; },
    endSilentPlayback() { this.silent = false; },
  });
  const engine = new PlaybackEngine(store, new MockAudio(), spotify, async () => { throw new Error("offline"); });
  spotify.track = { uri: `spotify:track:${SP_ID_A}`, title: "Sample", artist: "Artist", isPaused: false };
  await engine.onSpotifySongChange(spotify.track);
  assert.equal(spotify.silent, false);
  assert.equal(spotify.paused, false);
  assert.equal(engine.getState().mode, "idle");
});

test("rapid track switch cancels stale async replacement load and prevents double audio", async () => {
  const store = new LibertyDbStore(new MemoryStorage());
  store.addTrack({
    spotifyTrackId: SP_ID_A,
    title: "Track A",
    artist: "Artist A",
    version: "Orig",
    coverUrl: null,
    durationMs: null,
    sourceType: "https_url",
    audioUrl: "https://example.com/a.mp3",
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: false,
    replacementEnabled: true,
    origin: "manual",
    originUrl: null,
  });

  const audio = new MockAudio();
  const spotify = new MockSpotify();

  let resolveSlowA!: (v: ResolvedSource) => void;
  let revokedA = false;

  const engine = new PlaybackEngine(store, audio, spotify, async () => {
    return new Promise<ResolvedSource>((resolve) => {
      resolveSlowA = resolve;
    });
  });

  // Start Track A (replaced), slow async source resolution starts
  spotify.track = { uri: `spotify:track:${SP_ID_A}`, playbackId: "p1", title: "Track A", artist: "Artist A", isPaused: false };
  const pendingA = engine.onSpotifySongChange(spotify.track);

  // Before Track A resolves, user rapidly skips to normal Track B
  spotify.track = { uri: `spotify:track:${SP_ID_B}`, playbackId: "p2", title: "Track B", artist: "Artist B", isPaused: false };
  await engine.onSpotifySongChange(spotify.track);

  // Now stale Track A resolves — MUST be discarded and revoked!
  resolveSlowA({ url: "blob:track-a", revoke: () => (revokedA = true) });
  await pendingA;

  assert.equal(revokedA, true);
  assert.equal(audio.paused, true);
  assert.equal(audio.loadedUrl, null);
  assert.equal(engine.getState().mode, "idle");
});

test("natural end respects Repeat One and advances Spotify otherwise", async () => {
  const store = new LibertyDbStore(new MemoryStorage());
  store.addTrack({
    spotifyTrackId: SP_ID_A,
    title: "Track A",
    artist: "Artist A",
    version: "Orig",
    coverUrl: null,
    durationMs: null,
    sourceType: "https_url",
    audioUrl: "https://example.com/a.mp3",
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: false,
    replacementEnabled: true,
    origin: "manual",
    originUrl: null,
  });

  const audio = new MockAudio();
  const spotify = new MockSpotify();
  const engine = new PlaybackEngine(store, audio, spotify, async (r) => ({
    url: r.audioUrl!,
    revoke: () => {},
  }));

  spotify.track = { uri: `spotify:track:${SP_ID_A}`, playbackId: "p1", title: "Track A", artist: "Artist A", isPaused: false };
  await engine.onSpotifySongChange(spotify.track);

  assert.equal(spotify.paused, true);
  assert.equal(audio.paused, false);
  assert.equal(audio.volume, 0.7);

  // Repeat One -> replays from 0 without skipping Spotify
  spotify.repeat = 2;
  audio.currentTime = 179;
  audio.emitEnded();
  assert.equal(audio.currentTime, 0);
  assert.equal(spotify.nextCount, 0);

  // Repeat Off -> stops replacement and skips Spotify to next track
  spotify.repeat = 0;
  audio.emitEnded();
  assert.equal(engine.getState().mode, "idle");
  assert.equal(spotify.nextCount, 1);
});

test("source error falls back to Spotify without infinite retry loop", async () => {
  const store = new LibertyDbStore(new MemoryStorage());
  store.addTrack({
    spotifyTrackId: SP_ID_A,
    title: "Missing File",
    artist: "Artist",
    version: "",
    coverUrl: null,
    durationMs: null,
    sourceType: "local_handle",
    audioUrl: null,
    mediaKey: "missing_key",
    fileName: "deleted.mp3",
    mimeType: "audio/mpeg",
    inLibrary: false,
    replacementEnabled: true,
    origin: "manual",
    originUrl: null,
  });

  const audio = new MockAudio();
  const spotify = new MockSpotify();
  let resolveAttempts = 0;
  const engine = new PlaybackEngine(store, audio, spotify, async () => {
    resolveAttempts++;
    throw new Error("Локальный файл «deleted.mp3» был удалён или перемещён.");
  });

  spotify.track = { uri: `spotify:track:${SP_ID_A}`, playbackId: "p1", title: "Missing", artist: "Artist", isPaused: false };
  await engine.onSpotifySongChange(spotify.track);

  assert.equal(resolveAttempts, 1);
  assert.equal(engine.getState().mode, "idle");
  assert.ok(engine.getState().error?.includes("удалён"));
  assert.equal(spotify.paused, false); // Fell back to Spotify playback
  assert.equal(spotify.notifications.length, 1);

  // Firing songchange again for the same playback instance must NOT retry endlessly
  await engine.onSpotifySongChange(spotify.track);
  assert.equal(resolveAttempts, 1);
});

test("disabling replacement mid-playback stops custom audio and resumes Spotify", async () => {
  const store = new LibertyDbStore(new MemoryStorage());
  const rec = store.addTrack({
    spotifyTrackId: SP_ID_A,
    title: "Track A",
    artist: "Artist A",
    version: "",
    coverUrl: null,
    durationMs: null,
    sourceType: "https_url",
    audioUrl: "https://example.com/a.mp3",
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: false,
    replacementEnabled: true,
    origin: "manual",
    originUrl: null,
  });

  const audio = new MockAudio();
  const spotify = new MockSpotify();
  const engine = new PlaybackEngine(store, audio, spotify, async (r) => ({
    url: r.audioUrl!,
    revoke: () => {},
  }));

  spotify.track = { uri: `spotify:track:${SP_ID_A}`, playbackId: "p1", title: "Track A", artist: "Artist A", isPaused: false };
  await engine.onSpotifySongChange(spotify.track);
  assert.equal(audio.paused, false);
  assert.equal(spotify.paused, true);

  // Disable replacement while playing
  store.updateTrack(rec.id, { replacementEnabled: false });

  assert.equal(audio.paused, true);
  assert.equal(engine.getState().mode, "idle");
  assert.equal(spotify.paused, false);
});

test("personal library plays tracks sequentially and yields if Spotify resumes", async () => {
  const store = new LibertyDbStore(new MemoryStorage());
  const t1 = store.addTrack({
    spotifyTrackId: null,
    title: "Song 1",
    artist: "Оля Лукина",
    version: "",
    coverUrl: null,
    durationMs: null,
    sourceType: "https_url",
    audioUrl: "https://example.com/1.mp3",
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: true,
    replacementEnabled: false,
    origin: "manual",
    originUrl: null,
  });
  const t2 = store.addTrack({
    spotifyTrackId: null,
    title: "Song 2",
    artist: "Оля Лукина",
    version: "",
    coverUrl: null,
    durationMs: null,
    sourceType: "https_url",
    audioUrl: "https://example.com/2.mp3",
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: true,
    replacementEnabled: false,
    origin: "manual",
    originUrl: null,
  });

  const audio = new MockAudio();
  const spotify = new MockSpotify();
  const engine = new PlaybackEngine(store, audio, spotify, async (r) => ({
    url: r.audioUrl!,
    revoke: () => {},
  }));

  await engine.playLibraryTracks([t1, t2], 0);
  assert.equal(spotify.paused, true);
  assert.equal(engine.getState().mode, "library");
  assert.equal(engine.getState().activeRecord?.id, t1.id);

  // Track 1 ends -> Track 2 starts automatically
  audio.emitEnded();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(engine.getState().activeRecord?.id, t2.id);
  assert.equal(audio.loadedUrl, "https://example.com/2.mp3");

  // User presses Play in Spotify -> library audio stops immediately (zero double audio)
  engine.onSpotifyPlayPause({
    uri: `spotify:track:${SP_ID_B}`,
    title: "Normal",
    artist: "Other",
    isPaused: false,
  });
  assert.equal(engine.getState().mode, "idle");
  assert.equal(audio.paused, true);
});

test("pressing Play on a paused replaced track triggers replacement via onSpotifyPlayPause without double audio", async () => {
  const store = new LibertyDbStore(new MemoryStorage());
  store.addTrack({
    spotifyTrackId: SP_ID_A,
    spotifyMatchStatus: "verified",
    title: "ЧП",
    artist: "Баста, Гуф",
    version: "Оригинал",
    coverUrl: null,
    durationMs: 315170,
    sourceType: "https_url",
    audioUrl: "https://example.com/chp.mp3",
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: false,
    replacementEnabled: true,
    origin: "ym-liberty-db",
    originUrl: "https://example.com/chp.mp3",
  });

  const audio = new MockAudio();
  const spotify = new MockSpotify();
  const engine = new PlaybackEngine(store, audio, spotify, async (r) => ({
    url: r.audioUrl!,
    revoke: () => {},
  }));

  // Track loaded in paused state -> should not start playing yet
  spotify.track = { uri: `spotify:track:${SP_ID_A}`, playbackId: "p1", title: "ЧП", artist: "Баста, Гуф", isPaused: true };
  await engine.onSpotifySongChange(spotify.track);
  assert.equal(engine.getState().mode, "idle");
  assert.equal(audio.paused, true);

  // User clicks Play -> onplaypause fires with isPaused: false -> replacement starts immediately!
  spotify.track = { ...spotify.track, isPaused: false };
  engine.onSpotifyPlayPause(spotify.track);
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(engine.getState().mode, "replacement");
  assert.equal(spotify.paused, true);
  assert.equal(audio.paused, false);
  assert.equal(audio.loadedUrl, "https://example.com/chp.mp3");
});

test("switchQuality switches source mid-playback preserving position and pause state without double audio", async () => {
  const store = new LibertyDbStore(new MemoryStorage());
  store.addTrack({
    spotifyTrackId: SP_ID_A,
    spotifyMatchStatus: "verified",
    title: "ЧП",
    artist: "Баста, Гуф",
    version: "Оригинал",
    coverUrl: null,
    durationMs: 315000,
    sourceType: "https_url",
    audioUrl: "https://example.com/chp-320.mp3",
    sources: [
      { id: "high", url: "https://example.com/chp-320.mp3", format: "MP3", bitrateKbps: 320, sampleRateHz: 44100, qualityTier: "high", confirmed: true, label: "MP3 • 320 kbps" },
      { id: "lossless", url: "https://example.com/chp.flac", format: "FLAC", bitrateKbps: 950, sampleRateHz: 44100, qualityTier: "lossless", confirmed: true, label: "FLAC • 44.1 kHz" },
    ],
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: false,
    replacementEnabled: true,
    origin: "manual",
    originUrl: null,
  });

  const audio = new MockAudio();
  const spotify = new MockSpotify();
  const engine = new PlaybackEngine(store, audio, spotify, async (r, pref) => {
    const src = pref === "lossless" ? r.sources[1] : r.sources[0];
    return { url: src.url, revoke: () => {} };
  });

  store.updateSettings({ preferredAudioQuality: "high" });
  spotify.track = { uri: `spotify:track:${SP_ID_A}`, playbackId: "p1", title: "ЧП", artist: "Баста, Гуф", isPaused: false };
  await engine.onSpotifySongChange(spotify.track);
  audio.seek(77);
  assert.equal(audio.loadedUrl, "https://example.com/chp-320.mp3");

  // Switch quality to lossless mid-playback -> preserves position 77s and playing state, Spotify stays paused!
  await engine.switchQuality("lossless");
  assert.equal(audio.loadedUrl, "https://example.com/chp.flac");
  assert.equal(audio.currentTime, 77);
  assert.equal(audio.paused, false);
  assert.equal(spotify.paused, true);

  // Pause then switch back to high -> preserves paused state!
  engine.togglePlay();
  assert.equal(audio.paused, true);
  await engine.switchQuality("high");
  assert.equal(audio.loadedUrl, "https://example.com/chp-320.mp3");
  assert.equal(audio.currentTime, 77);
  assert.equal(audio.paused, true);
});
