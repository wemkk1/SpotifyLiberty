import { resolveRecordToAudioUrl } from "../liberty-db/media-storage";
import { parseSpotifyTrackInput } from "../liberty-db/parser";
import { LibertyDbStore } from "../liberty-db/store";
import { HtmlAudioAdapter, PlaybackEngine } from "./playback-engine";
import { attachSpicetifyListeners, SpicetifyBridge } from "./sp-bridge";
import { AppearanceManager } from "./ui/appearance-manager";
import { EffectsManager } from "./ui/effects-manager";
import { NativeLyricsBridge } from "./ui/native-lyrics-bridge";
import { NativePlaybarBridge } from "./ui/native-playbar-bridge";
import { TrackMarkers } from "./ui/track-markers";
import { LibertyPanel } from "./ui/panel";
import { injectLibertyStyles } from "./ui/styles";
import pkg from "../../package.json";

const VERSION = pkg.version;

const LIBERTY_ICON_SVG = `<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 1L2 4.5v7L8 15l6-3.5v-7L8 1zm0 1.6L12.5 5 8 7.5 3.5 5 8 2.6zM3.2 6.3L7.3 8.6v4.6L3.2 10.8V6.3zm5.5 6.9V8.6l4.1-2.3v4.5l-4.1 2.4z"/></svg>`;

async function waitForSpicetify(): Promise<boolean> {
  for (let i = 0; i < 150; i++) {
    if (
      typeof window !== "undefined" &&
      typeof Spicetify !== "undefined" &&
      Spicetify.Player &&
      Spicetify.Player.origin &&
      Spicetify.Topbar?.Button &&
      Spicetify.ContextMenu?.Item
    ) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function bootstrap(): Promise<void> {
  const win = window as unknown as Record<string, unknown>;
  if (win.__SpotifyLibertyInitialized) return;
  win.__SpotifyLibertyInitialized = true;

  const ready = await waitForSpicetify();
  if (!ready) {
    console.error("[SpotifyLiberty] Spicetify APIs did not initialize in time.");
    return;
  }

  injectLibertyStyles();

  const store = new LibertyDbStore();
  const trackMarkers = new TrackMarkers(store);
  const audio = new HtmlAudioAdapter();
  const bridge = new SpicetifyBridge();
  const engine = new PlaybackEngine(store, audio, bridge, (record, pref) =>
    resolveRecordToAudioUrl(record, false, pref ?? store.getSettings().preferredAudioQuality)
  );

  const appearance = new AppearanceManager();
  const effects = new EffectsManager();

  const applyVisuals = () => {
    const ap = store.getSettings().appearance;
    void appearance.apply(ap);
    effects.apply(ap);
  };
  applyVisuals();
  const unsubVisuals = store.subscribe(applyVisuals);

  // Drives the playing state of the Expressive player (wave and button shape)
  const syncPlaying = () => {
    const st = engine.getState();
    document.body.classList.toggle("sl-playing", st.mode === "idle" ? Spicetify.Player.isPlaying() : st.isPlaying);
  };
  Spicetify.Player.addEventListener("onplaypause", syncPlaying);
  const unsubPlaying = engine.subscribe(syncPlaying);
  syncPlaying();

  const panel = new LibertyPanel(store, engine);
  const nativePlaybar = new NativePlaybarBridge(engine);
  const nativeLyrics = new NativeLyricsBridge(engine, store);
  const sidebarLyrics = new NativeLyricsBridge(engine, store, true);

  // Topbar button to open SpotifyLiberty
  try {
    new Spicetify.Topbar.Button(
      "SpotifyLiberty — Замены, оформление и библиотека",
      LIBERTY_ICON_SVG,
      () => panel.open()
    );
  } catch (err) {
    console.warn("[SpotifyLiberty] Topbar.Button registration failed:", err);
  }

  // Native Playbar status widget next to track info
  try {
    if (Spicetify.Playbar?.Widget) {
      const widget = new Spicetify.Playbar.Widget(
        "SpotifyLiberty",
        LIBERTY_ICON_SVG,
        () => panel.open(),
        false,
        false,
        true
      );
      engine.subscribe((st) => {
        const show = store.getSettings().showActiveIndicator;
        widget.active = show && st.mode !== "idle";
        const qLabel = st.activeQuality ? ` • ${st.activeQuality.variant.label}` : "";
        widget.label = st.isLoading ? "SpotifyLiberty: загружается аудио…" :
          st.mode === "replacement" && st.activeRecord
            ? `SpotifyLiberty: играет оригинал (${st.activeRecord.title}${qLabel})`
            : st.mode === "library" && st.activeRecord
              ? `SpotifyLiberty: личная библиотека (${st.activeRecord.title}${qLabel})`
              : "SpotifyLiberty";
      });
    }
  } catch (err) {
    console.warn("[SpotifyLiberty] Playbar.Widget registration failed:", err);
  }

  // ContextMenu item on Spotify tracks
  try {
    const ctxItem = new Spicetify.ContextMenu.Item(
      "SpotifyLiberty: Назначить замену",
      (uris: string[]) => {
        const uri = uris[0];
        if (uri) panel.open("replacements", uri);
      },
      (uris: string[]) => uris.length === 1 && parseSpotifyTrackInput(uris[0]) !== null,
      "edit"
    );
    ctxItem.register();
  } catch (err) {
    console.warn("[SpotifyLiberty] ContextMenu.Item registration failed:", err);
  }

  const detach = attachSpicetifyListeners(engine);

  if (store.getSettings().autoRefreshRemoteDb) {
    void store.refreshRemoteDb(false);
  }

  win.__SpotifyLiberty = {
    version: VERSION,
    openPanel: (tab?: string) => panel.open(tab as never),
    destroy: () => {
      unsubVisuals();
      unsubPlaying();
      Spicetify.Player.removeEventListener("onplaypause", syncPlaying);
      document.body.classList.remove("sl-playing");
      detach();
      nativeLyrics.destroy();
      sidebarLyrics.destroy();
      nativePlaybar.destroy();
      trackMarkers.destroy();
      effects.destroy();
      appearance.destroy();
      panel.close();
      win.__SpotifyLibertyInitialized = false;
    },
  };

  console.info(`[SpotifyLiberty] Initialized v${VERSION} (native player, synced lyrics, appearance, quality).`);
}

void bootstrap();
