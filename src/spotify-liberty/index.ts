import { resolveRecordToAudioUrl } from "../liberty-db/media-storage";
import { parseSpotifyTrackInput } from "../liberty-db/parser";
import { LibertyDbStore } from "../liberty-db/store";
import { HtmlAudioAdapter, PlaybackEngine } from "./playback-engine";
import { attachSpicetifyListeners, SpicetifyBridge } from "./sp-bridge";
import { LibertyDockBar } from "./ui/dock-bar";
import { LibertyPanel } from "./ui/panel";
import { injectLibertyStyles } from "./ui/styles";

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
  const audio = new HtmlAudioAdapter();
  const bridge = new SpicetifyBridge();
  const engine = new PlaybackEngine(store, audio, bridge, (record) =>
    resolveRecordToAudioUrl(record, false)
  );

  const panel = new LibertyPanel(store, engine);
  const dockBar = new LibertyDockBar(engine, store, () => panel.open());

  // Topbar button to open SpotifyLiberty
  try {
    new Spicetify.Topbar.Button(
      "SpotifyLiberty — Замены и личная библиотека",
      LIBERTY_ICON_SVG,
      () => panel.open()
    );
  } catch (err) {
    console.warn("[SpotifyLiberty] Topbar.Button registration failed:", err);
  }

  // Playbar status widget (highlights when replacement/library is active)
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
        widget.active = st.mode !== "idle";
        widget.label =
          st.mode === "replacement" && st.activeRecord
            ? `SpotifyLiberty: замена (${st.activeRecord.title})`
            : st.mode === "library" && st.activeRecord
              ? `SpotifyLiberty: библиотека (${st.activeRecord.title})`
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

  win.__SpotifyLiberty = {
    version: "2.0.0",
    store,
    engine,
    openPanel: () => panel.open(),
    recheckRecord: (id: string) => panel.recheckRecord(id),
    recheckAll: () => panel.recheckAllRecords(),
    destroy: () => {
      detach();
      dockBar.destroy();
      panel.close();
    },
  };

  console.info("[SpotifyLiberty] Initialized successfully.");
}

void bootstrap();
