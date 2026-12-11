import type { PlaybackEngine, PlaybackEngineState } from "../playback-engine";

function formatTimeSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${rem < 10 ? "0" : ""}${rem}`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function setTextPreservingLeaf(el: HTMLElement | null, text: string): void {
  if (!el) return;
  const leaf = el.querySelector<HTMLElement>("span, a") ?? el;
  if (leaf.textContent !== text) {
    leaf.textContent = text;
  }
}

interface SavedNowPlayingDom {
  titleEl: HTMLElement | null;
  titleText: string;
  artistEl: HTMLElement | null;
  artistText: string;
  coverEl: HTMLImageElement | null;
  coverSrc: string;
}

/**
 * Integrates PlaybackEngine directly into Spotify Desktop's native bottom Playbar:
 * - Play/Pause button + Spacebar
 * - Native progress bar (live elapsed/duration text, fill transform, click & drag seek)
 * - Skip Next / Skip Back buttons (including >3s restart on Previous)
 * - Instant Volume & Mute sync
 * - Native Now Playing title/artist/cover mirroring for Personal Library tracks
 *
 * Eliminates the need for any separate floating playback bar.
 */
export class NativePlaybarBridge {
  private engine: PlaybackEngine;
  private unsub: (() => void) | null = null;
  private rafTimer: number | null = null;
  private dragging = false;
  private dragRatio = 0;
  private patchedProgress = false;
  private patchedPlayBtn = false;
  private savedNowPlaying: SavedNowPlayingDom | null = null;

  private onDocClickCapture: (e: MouseEvent) => void;
  private onDocPointerDownCapture: (e: PointerEvent) => void;
  private onDocMouseDownCapture: (e: MouseEvent) => void;
  private onWinPointerMove: (e: PointerEvent) => void;
  private onWinPointerUp: (e: PointerEvent) => void;
  private onWinKeyDownCapture: (e: KeyboardEvent) => void;
  private onVolumeInteract: (e: Event) => void;

  constructor(engine: PlaybackEngine) {
    this.engine = engine;

    this.onDocClickCapture = (e: MouseEvent) => this.handleClickCapture(e);
    this.onDocPointerDownCapture = (e: PointerEvent) => this.handlePointerDownCapture(e);
    this.onDocMouseDownCapture = (e: MouseEvent) => this.handleMouseDownCapture(e);
    this.onWinPointerMove = (e: PointerEvent) => this.handlePointerMove(e);
    this.onWinPointerUp = (e: PointerEvent) => this.handlePointerUp(e);
    this.onWinKeyDownCapture = (e: KeyboardEvent) => this.handleKeyDownCapture(e);
    this.onVolumeInteract = (e: Event) => this.handleVolumeInteract(e);

    document.addEventListener("click", this.onDocClickCapture, { capture: true });
    document.addEventListener("pointerdown", this.onDocPointerDownCapture, { capture: true });
    document.addEventListener("mousedown", this.onDocMouseDownCapture, { capture: true });
    window.addEventListener("pointermove", this.onWinPointerMove, { capture: true });
    window.addEventListener("pointerup", this.onWinPointerUp, { capture: true });
    window.addEventListener("keydown", this.onWinKeyDownCapture, { capture: true });
    document.addEventListener("input", this.onVolumeInteract, { capture: true, passive: true });
    document.addEventListener("pointerup", this.onVolumeInteract, { capture: true, passive: true });

    this.unsub = this.engine.subscribe((st) => this.syncDom(st));

    // Keep native progress bar & play/pause icon strictly locked even if Spotify React re-renders
    this.rafTimer = window.setInterval(() => {
      const st = this.engine.getState();
      if (st.mode !== "idle") {
        this.syncDom(st);
      }
    }, 120);
  }

  private getProgressBarEl(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-testid="playback-progressbar"]');
  }

  private getPlayPauseBtn(): HTMLButtonElement | null {
    return document.querySelector<HTMLButtonElement>('[data-testid="control-button-playpause"]');
  }

  private computeRatioFromClientX(bar: HTMLElement, clientX: number): number {
    const track = bar.querySelector<HTMLElement>(".x-progressBar-progressBarBg, .progress-bar") ?? bar;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return clamp((clientX - rect.left) / rect.width, 0, 1);
  }

  private handleClickCapture(e: MouseEvent): void {
    const st = this.engine.getState();
    if (st.mode === "idle") return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    if (target.closest('[data-testid="control-button-playpause"]')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.engine.togglePlay();
      return;
    }

    if (target.closest('[data-testid="control-button-skip-forward"]')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.engine.next();
      return;
    }

    if (target.closest('[data-testid="control-button-skip-back"]')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.engine.previous();
      return;
    }

    // Block Spotify's own click handler on playback progressbar
    const bar = target.closest<HTMLElement>('[data-testid="playback-progressbar"]');
    if (bar && st.durationSec > 0) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const ratio = this.computeRatioFromClientX(bar, e.clientX);
      this.engine.seek(ratio * st.durationSec);
      this.syncDom(this.engine.getState());
    }
  }

  private handleMouseDownCapture(e: MouseEvent): void {
    const st = this.engine.getState();
    if (st.mode === "idle") return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    if (target.closest('[data-testid="playback-progressbar"]')) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }

  private handlePointerDownCapture(e: PointerEvent): void {
    const st = this.engine.getState();
    if (st.mode === "idle" || st.durationSec <= 0) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    const bar = target.closest<HTMLElement>('[data-testid="playback-progressbar"]');
    if (!bar) return;

    e.preventDefault();
    e.stopImmediatePropagation();
    this.dragging = true;
    this.dragRatio = this.computeRatioFromClientX(bar, e.clientX);
    this.applyProgressVisual(this.dragRatio * st.durationSec, st.durationSec);
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.dragging) return;
    const st = this.engine.getState();
    if (st.mode === "idle" || st.durationSec <= 0) {
      this.dragging = false;
      return;
    }
    const bar = this.getProgressBarEl();
    if (!bar) return;
    this.dragRatio = this.computeRatioFromClientX(bar, e.clientX);
    this.applyProgressVisual(this.dragRatio * st.durationSec, st.durationSec);
  }

  private handlePointerUp(e: PointerEvent): void {
    if (!this.dragging) return;
    this.dragging = false;
    const st = this.engine.getState();
    if (st.mode === "idle" || st.durationSec <= 0) return;
    const bar = this.getProgressBarEl();
    const ratio = bar ? this.computeRatioFromClientX(bar, e.clientX) : this.dragRatio;
    this.engine.seek(ratio * st.durationSec);
    this.syncDom(this.engine.getState());
  }

  private handleKeyDownCapture(e: KeyboardEvent): void {
    const st = this.engine.getState();
    if (st.mode === "idle") return;
    if (e.code !== "Space" && e.key !== " ") return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;

    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLTextAreaElement ||
      active instanceof HTMLSelectElement ||
      (active instanceof HTMLElement && active.isContentEditable)
    ) {
      return;
    }

    e.preventDefault();
    e.stopImmediatePropagation();
    this.engine.togglePlay();
  }

  private handleVolumeInteract(e: Event): void {
    if (this.engine.getState().mode === "idle") return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    if (
      target.closest(".volume-bar") ||
      target.closest('[data-testid="volume-bar"]') ||
      target.closest('[data-testid="volume-bar-toggle-mute-button"]')
    ) {
      this.engine.syncVolume();
      setTimeout(() => this.engine.syncVolume(), 40);
    }
  }

  private applyProgressVisual(currentSec: number, durationSec: number): void {
    const pct = durationSec > 0 ? clamp((currentSec / durationSec) * 100, 0, 100) : 0;
    const pctStr = `${pct.toFixed(2)}%`;

    const bar = this.getProgressBarEl();
    if (bar) {
      this.patchedProgress = true;
      bar.style.setProperty("--progress-bar-transform", pctStr);
      bar.style.setProperty("--progress-bar-duration", "0ms");
      const inner = bar.querySelector<HTMLElement>(".progress-bar, [data-testid='progress-bar']");
      if (inner) {
        inner.style.setProperty("--progress-bar-transform", pctStr);
        inner.style.setProperty("--progress-bar-duration", "0ms");
      }
      const range = bar.querySelector<HTMLInputElement>('input[type="range"]');
      if (range) {
        range.max = String(Math.max(1, Math.round(durationSec * 1000)));
        range.value = String(Math.round(currentSec * 1000));
      }
    }

    const posEl = document.querySelector<HTMLElement>('[data-testid="playback-position"]');
    setTextPreservingLeaf(posEl, formatTimeSec(currentSec));

    if (durationSec > 0) {
      const durEl = document.querySelector<HTMLElement>('[data-testid="playback-duration"]');
      setTextPreservingLeaf(durEl, formatTimeSec(durationSec));
    }
  }

  private syncPlayPauseVisual(isPlaying: boolean): void {
    const btn = this.getPlayPauseBtn();
    if (!btn) return;
    this.patchedPlayBtn = true;
    const desiredLabel = isPlaying ? "Пауза" : "Воспроизвести";
    if (btn.getAttribute("aria-label") !== desiredLabel) {
      btn.setAttribute("aria-label", desiredLabel);
    }

    const svg = btn.querySelector("svg");
    if (svg && typeof Spicetify !== "undefined" && Spicetify.SVGIcons) {
      const iconMarkup = isPlaying ? Spicetify.SVGIcons.pause : Spicetify.SVGIcons.play;
      if (iconMarkup && svg.getAttribute("data-sl-icon") !== (isPlaying ? "pause" : "play")) {
        svg.innerHTML = iconMarkup;
        svg.setAttribute("viewBox", "0 0 16 16");
        svg.setAttribute("data-sl-icon", isPlaying ? "pause" : "play");
      }
    }
  }

  private mirrorLibraryNowPlaying(state: PlaybackEngineState): void {
    if (state.mode !== "library" || !state.activeRecord) {
      this.restoreLibraryNowPlaying();
      return;
    }

    const rec = state.activeRecord;
    const titleEl = document.querySelector<HTMLElement>('[data-testid="context-item-info-title"]');
    const artistEl = document.querySelector<HTMLElement>(
      '[data-testid="now-playing-widget-v2-byline"], [data-testid="context-item-info-subtitles"]'
    );
    const coverEl = document.querySelector<HTMLImageElement>(
      'footer [data-testid="cover-art-image"], [data-testid="now-playing-widget"] [data-testid="cover-art-image"]'
    );

    if (!this.savedNowPlaying) {
      this.savedNowPlaying = {
        titleEl,
        titleText: titleEl?.textContent || "",
        artistEl,
        artistText: artistEl?.textContent || "",
        coverEl,
        coverSrc: coverEl?.src || "",
      };
    }

    setTextPreservingLeaf(titleEl, rec.title + (rec.version ? ` (${rec.version})` : ""));
    setTextPreservingLeaf(artistEl, rec.artist || "Личная библиотека SpotifyLiberty");
    if (coverEl && rec.coverUrl && coverEl.src !== rec.coverUrl) {
      coverEl.src = rec.coverUrl;
    }
  }

  private restoreLibraryNowPlaying(): void {
    if (!this.savedNowPlaying) return;
    const saved = this.savedNowPlaying;
    this.savedNowPlaying = null;
    if (saved.titleEl && saved.titleText) setTextPreservingLeaf(saved.titleEl, saved.titleText);
    if (saved.artistEl && saved.artistText) setTextPreservingLeaf(saved.artistEl, saved.artistText);
    if (saved.coverEl && saved.coverSrc) saved.coverEl.src = saved.coverSrc;
  }

  private clearNativeOverrides(): void {
    this.dragging = false;
    this.restoreLibraryNowPlaying();

    if (this.patchedProgress) {
      this.patchedProgress = false;
      const bar = this.getProgressBarEl();
      if (bar) {
        bar.style.removeProperty("--progress-bar-transform");
        bar.style.removeProperty("--progress-bar-duration");
        const inner = bar.querySelector<HTMLElement>(".progress-bar, [data-testid='progress-bar']");
        if (inner) {
          inner.style.removeProperty("--progress-bar-transform");
          inner.style.removeProperty("--progress-bar-duration");
        }
      }
    }

    if (this.patchedPlayBtn) {
      this.patchedPlayBtn = false;
      const btn = this.getPlayPauseBtn();
      const svg = btn?.querySelector("svg");
      if (svg) {
        svg.removeAttribute("data-sl-icon");
      }
    }
  }

  private syncDom(state: PlaybackEngineState): void {
    if (state.mode === "idle") {
      this.clearNativeOverrides();
      return;
    }

    this.syncPlayPauseVisual(state.isPlaying);
    if (!this.dragging) {
      this.applyProgressVisual(state.currentTimeSec, state.durationSec);
    }
    this.mirrorLibraryNowPlaying(state);
  }

  destroy(): void {
    this.unsub?.();
    if (this.rafTimer !== null) {
      window.clearInterval(this.rafTimer);
      this.rafTimer = null;
    }
    this.clearNativeOverrides();
    document.removeEventListener("click", this.onDocClickCapture, { capture: true });
    document.removeEventListener("pointerdown", this.onDocPointerDownCapture, { capture: true });
    document.removeEventListener("mousedown", this.onDocMouseDownCapture, { capture: true });
    window.removeEventListener("pointermove", this.onWinPointerMove, { capture: true });
    window.removeEventListener("pointerup", this.onWinPointerUp, { capture: true });
    window.removeEventListener("keydown", this.onWinKeyDownCapture, { capture: true });
    document.removeEventListener("input", this.onVolumeInteract, { capture: true });
    document.removeEventListener("pointerup", this.onVolumeInteract, { capture: true });
  }
}
