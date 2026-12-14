import {
  findActiveLyricIndex,
  resolveLyricsForTrack,
  type ParsedLyricsDocument,
} from "../../liberty-db/lyrics";
import type { LibertyDbStore } from "../../liberty-db/store";
import type { PlaybackEngine, PlaybackEngineState } from "../playback-engine";

const INJECTED_WRAPPER_ID = "sl-native-lyrics-overlay";

/**
 * Integrates replacement-synced lyrics directly into Spotify's native /lyrics page:
 * - Highlights active line and smoothly scrolls by actual replacement audio time
 * - Syncs immediately after pause, resume, and seek
 * - Click on any synced lyric line seeks the replacement audio to that timestamp
 * - Displays plain unsynced lyrics cleanly without fabricating fake timestamps
 * - Restores Spotify's native lyrics view immediately on normal tracks (mode === "idle")
 */
export class NativeLyricsBridge {
  private engine: PlaybackEngine;
  private store: LibertyDbStore;
  private unsubEngine: (() => void) | null = null;
  private unsubStore: (() => void) | null = null;
  private observer: MutationObserver | null = null;
  private syncTimer: number | null = null;

  private loadGen = 0;
  private currentTrackKey: string | null = null;
  private currentDoc: ParsedLyricsDocument | null = null;
  private lastActiveIndex = -2;
  private hiddenNativeSiblings: HTMLElement[] = [];
  private injectedEl: HTMLDivElement | null = null;
  private userScrollPauseUntil = 0;
  private lyricsPending = false;
  private readonly wrapperId: string;

  constructor(engine: PlaybackEngine, store: LibertyDbStore, private sidebar = false) {
    this.engine = engine;
    this.store = store;
    this.wrapperId = INJECTED_WRAPPER_ID + (sidebar ? "-sidebar" : "");

    this.unsubEngine = this.engine.subscribe((st) => this.handleEngineState(st));
    this.unsubStore = this.store.subscribe(() => {
      const st = this.engine.getState();
      if (st.mode !== "idle") {
        this.applyGlobalOffset();
        this.syncHighlightAndScroll(st);
      }
    });

    this.observer = new MutationObserver(() => {
      const st = this.engine.getState();
      if (st.mode !== "idle" && this.store.getSettings().enableSyncedLyrics) {
        this.ensureMounted(st);
      }
    });
    this.observer.observe(document.body, { childList: true, subtree: true });

    // Smooth 100ms highlight sync loop while replacement/library is active
    this.syncTimer = window.setInterval(() => {
      const st = this.engine.getState();
      if (st.mode !== "idle" && this.store.getSettings().enableSyncedLyrics) {
        this.ensureMounted(st);
        this.syncHighlightAndScroll(st);
      }
    }, 100);
  }

  getActiveLyricsInfo(): {
    loaded: boolean;
    syncType: "LINE_SYNCED" | "UNSYNCED" | null;
    provider: string | null;
    lineCount: number;
    activeLineIndex: number;
    mountedInNativeView: boolean;
  } {
    return {
      loaded: this.currentDoc !== null,
      syncType: this.currentDoc?.syncType ?? null,
      provider: this.currentDoc?.providerLabel ?? null,
      lineCount: this.currentDoc?.lines.length ?? 0,
      activeLineIndex: this.lastActiveIndex,
      mountedInNativeView: Boolean(this.injectedEl && document.contains(this.injectedEl)),
    };
  }

  private applyGlobalOffset(): void {
    if (!this.currentDoc || this.currentDoc.syncType !== "LINE_SYNCED") return;
    const st = this.engine.getState();
    const trackOffset = st.activeRecord?.lyrics?.offsetMs ?? 0;
    const globalOffset = this.store.getSettings().lyricsOffsetMs || 0;
    this.currentDoc.offsetMs = trackOffset + globalOffset;
  }

  private handleEngineState(st: PlaybackEngineState): void {
    if (st.mode === "idle" || !st.activeRecord || !this.store.getSettings().enableSyncedLyrics) {
      this.loadGen++;
      this.currentTrackKey = null;
      this.currentDoc = null;
      this.lastActiveIndex = -2;
      this.unmountAndRestoreNative();
      return;
    }

    const trackKey = `${st.activeRecord.id}:${st.replacedSpotifyId || ""}`;
    if (trackKey !== this.currentTrackKey) {
      this.unmountAndRestoreNative();
      this.currentTrackKey = trackKey;
      this.currentDoc = null;
      this.lyricsPending = true;
      this.lastActiveIndex = -2;
      this.ensureMounted(st);
      void this.loadLyricsForActive(st);
    } else {
      this.ensureMounted(st);
      this.syncHighlightAndScroll(st);
    }
  }

  private async loadLyricsForActive(st: PlaybackEngineState): Promise<void> {
    const rec = st.activeRecord;
    if (!rec) return;
    const gen = ++this.loadGen;
    const globalOffsetMs = this.store.getSettings().lyricsOffsetMs || 0;

    const doc = await resolveLyricsForTrack({
      spotifyTrackId: st.replacedSpotifyId ?? rec.spotifyTrackId,
      title: rec.title,
      artist: rec.artist,
      durationSec: st.durationSec > 0 ? st.durationSec : rec.durationMs ? rec.durationMs / 1000 : null,
      customLyrics: rec.lyrics,
      localOnly: rec.sourceType !== "https_url" || rec.inLibrary,
      globalOffsetMs,
    });

    if (gen !== this.loadGen) return;
    if (this.engine.getState().mode === "idle") return;

    this.currentDoc = doc;
    this.lyricsPending = false;
    this.lastActiveIndex = -2;
    this.rebuildInjectedList();
    this.ensureMounted(this.engine.getState());
    this.syncHighlightAndScroll(this.engine.getState());
  }

  private findNativeLyricsHost(): HTMLElement | null {
    if (this.sidebar) {
      const sidebar = document.querySelector<HTMLElement>('.Root__right-sidebar, [data-testid="now-playing-view"], [data-testid="NPV_Panel_OpenDiv"]');
      if (!sidebar) return null;
      const explicit = sidebar.querySelector<HTMLElement>('[data-testid="lyrics-container"], [data-testid="lyrics-card"], .main-nowPlayingView-lyricsContent');
      if (explicit) return explicit;
      for (const heading of sidebar.querySelectorAll<HTMLElement>("h2,h3")) {
        if (/^(Текст|Текст песни|Lyrics)$/i.test(heading.textContent?.trim() ?? "")) {
          return heading.closest("section") ?? heading.parentElement?.parentElement ?? null;
        }
      }
      return null;
    }
    // Spotify native /lyrics page containers across 1.2.x and 1.3.x
    const existingLine = document.querySelector<HTMLElement>(".lyrics-lyricsContent-text");
    if (existingLine) {
      // Walk up to the list container holding all lyric line divs
      const lineRow = existingLine.parentElement;
      const listContainer = lineRow?.parentElement;
      if (listContainer && listContainer.id !== this.wrapperId && !existingLine.closest(".Root__right-sidebar")) {
        return listContainer;
      }
    }

    // Fallback: explicit lyrics content wrapper even if Spotify says "No lyrics"
    const contentWrapper = document.querySelector<HTMLElement>(
      '.lyrics-lyrics-contentWrapper, [data-testid="lyrics-page"], main [class*="lyrics-lyrics-container"]'
    );
    return contentWrapper;
  }

  private ensureMounted(st: PlaybackEngineState): void {
    if (st.mode === "idle") return;
    if (this.injectedEl && document.contains(this.injectedEl)) return;

    const host = this.findNativeLyricsHost();
    if (!host) return;

    this.unmountAndRestoreNative();

    // Hide Spotify's native lyric rows (which are frozen at 0:00 while Spotify is paused)
    const siblings = Array.from(host.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el.id !== this.wrapperId
    );
    this.hiddenNativeSiblings = siblings;
    for (const sib of siblings) {
      sib.setAttribute("data-sl-prev-display", sib.style.display || "");
      sib.style.display = "none";
    }

    if (!this.injectedEl) {
      this.rebuildInjectedList();
    }
    if (this.injectedEl) {
      host.appendChild(this.injectedEl);
      this.lastActiveIndex = -2;
      this.syncHighlightAndScroll(st);
    }
  }

  private rebuildInjectedList(): void {
    if (!this.currentDoc) {
      const status = document.createElement("div");
      status.id = this.wrapperId;
      status.className = "sl-lyrics-container";
      status.setAttribute("role", "status");
      status.textContent = this.lyricsPending ? "Загружается текст замены…" : "Текст замены недоступен";
      this.injectedEl?.replaceWith(status);
      this.injectedEl = status;
      return;
    }

    const wrap = document.createElement("div");
    wrap.id = this.wrapperId;
    wrap.className = "sl-lyrics-container";
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", "Текст песни (синхронизировано со SpotifyLiberty)");

    wrap.addEventListener(
      "wheel",
      () => {
        this.userScrollPauseUntil = Date.now() + 3000;
      },
      { passive: true }
    );

    const isSynced = this.currentDoc.syncType === "LINE_SYNCED";

    this.currentDoc.lines.forEach((line, idx) => {
      const row = document.createElement("div");
      row.className = isSynced ? "sl-lyric-line sl-lyric-upcoming" : "sl-lyric-line sl-lyric-unsynced";
      row.setAttribute("data-sl-lyric-idx", String(idx));
      row.setAttribute("dir", "auto");
      row.textContent = line.words || "♪";

      if (isSynced && line.startTimeMs !== null) {
        row.setAttribute("role", "button");
        row.setAttribute("tabindex", "0");
        const seekToLine = () => {
          const offset = this.currentDoc?.offsetMs ?? 0;
          const targetSec = Math.max(0, (line.startTimeMs! - offset) / 1000);
          this.userScrollPauseUntil = 0;
          this.engine.seek(targetSec);
          this.syncHighlightAndScroll(this.engine.getState());
        };
        row.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          seekToLine();
        });
        row.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            seekToLine();
          }
        });
      }

      wrap.appendChild(row);
    });

    const footer = document.createElement("div");
    footer.className = "sl-lyrics-footer";
    footer.textContent = isSynced
      ? `Текст: ${this.currentDoc.providerLabel} • Нажмите на строку для перехода`
      : `Текст: ${this.currentDoc.providerLabel} • Без таймкодов`;
    wrap.appendChild(footer);

    if (this.injectedEl && this.injectedEl.parentElement) {
      this.injectedEl.parentElement.replaceChild(wrap, this.injectedEl);
    }
    this.injectedEl = wrap;
  }

  private syncHighlightAndScroll(st: PlaybackEngineState): void {
    if (!this.currentDoc || !this.injectedEl || this.currentDoc.syncType !== "LINE_SYNCED") return;

    const posMs = st.currentTimeSec * 1000;
    const activeIdx = findActiveLyricIndex(this.currentDoc, posMs);
    if (activeIdx === this.lastActiveIndex) return;
    this.lastActiveIndex = activeIdx;

    const rows = this.injectedEl.querySelectorAll<HTMLElement>("[data-sl-lyric-idx]");
    let activeEl: HTMLElement | null = null;

    rows.forEach((row, i) => {
      row.classList.remove("sl-lyric-passed", "sl-lyric-active", "sl-lyric-upcoming");
      if (activeIdx >= 0 && i < activeIdx) {
        row.classList.add("sl-lyric-passed");
      } else if (i === activeIdx) {
        row.classList.add("sl-lyric-active");
        activeEl = row;
      } else {
        row.classList.add("sl-lyric-upcoming");
      }
    });

    if (
      activeEl &&
      document.visibilityState === "visible" &&
      Date.now() >= this.userScrollPauseUntil
    ) {
      const reducedMotion =
        this.store.getSettings().appearance.disableAllEffects ||
        !this.store.getSettings().appearance.smoothTransitions ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      (activeEl as HTMLElement).scrollIntoView({
        behavior: reducedMotion ? "auto" : "smooth",
        block: "center",
      });
    }
  }

  private unmountAndRestoreNative(): void {
    if (this.injectedEl) {
      this.injectedEl.remove();
      this.injectedEl = null;
    }
    for (const sib of this.hiddenNativeSiblings) {
      if (document.contains(sib)) {
        const prev = sib.getAttribute("data-sl-prev-display") ?? "";
        sib.style.display = prev;
        sib.removeAttribute("data-sl-prev-display");
      }
    }
    this.hiddenNativeSiblings = [];
  }

  destroy(): void {
    this.loadGen++;
    this.unsubEngine?.();
    this.unsubStore?.();
    this.observer?.disconnect();
    if (this.syncTimer !== null) {
      window.clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    this.unmountAndRestoreNative();
  }
}
