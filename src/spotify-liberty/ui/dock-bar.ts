import type { LibertyDbStore } from "../../liberty-db/store";
import type { PlaybackEngine, PlaybackEngineState } from "../playback-engine";

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${rem < 10 ? "0" : ""}${rem}`;
}

function sourceLabel(type: string): string {
  if (type === "https_url") return "HTTPS";
  if (type === "local_handle") return "Локальный файл";
  return "Локальная копия";
}

export class LibertyDockBar {
  private root: HTMLDivElement;
  private engine: PlaybackEngine;
  private store: LibertyDbStore;
  private onOpenPanel: () => void;
  private isSeeking = false;
  private unsubEngine: (() => void) | null = null;
  private unsubStore: (() => void) | null = null;

  constructor(engine: PlaybackEngine, store: LibertyDbStore, onOpenPanel: () => void) {
    this.engine = engine;
    this.store = store;
    this.onOpenPanel = onOpenPanel;

    this.root = document.createElement("div");
    this.root.className = "sl-dock";
    this.root.setAttribute("role", "region");
    this.root.setAttribute("aria-label", "Плеер SpotifyLiberty");
    this.root.style.display = "none";
    document.body.appendChild(this.root);

    this.unsubEngine = this.engine.subscribe((st) => this.render(st));
    this.unsubStore = this.store.subscribe(() => this.render(this.engine.getState()));
  }

  private render(state: PlaybackEngineState): void {
    const settings = this.store.getSettings();
    const showActive = state.mode !== "idle" && state.activeRecord && settings.showActiveIndicator;

    if (!showActive) {
      this.root.style.display = "none";
      return;
    }

    const rec = state.activeRecord!;
    this.root.style.display = "flex";

    // Avoid destroying the range input mid-drag
    if (this.isSeeking) {
      const timeEl = this.root.querySelector<HTMLElement>("[data-sl-cur]");
      if (timeEl) timeEl.textContent = formatSec(state.currentTimeSec);
      return;
    }

    this.root.innerHTML = "";

    const top = document.createElement("div");
    top.className = "sl-dock-top";

    const left = document.createElement("div");
    left.style.display = "flex";
    left.style.alignItems = "center";
    left.style.gap = "10px";
    left.style.minWidth = "0";
    left.style.flex = "1";

    const cover = document.createElement("div");
    cover.className = "sl-cover";
    if (rec.coverUrl) {
      const img = document.createElement("img");
      img.src = rec.coverUrl;
      img.alt = "";
      cover.appendChild(img);
    } else {
      cover.textContent = "♪";
    }
    left.appendChild(cover);

    const info = document.createElement("div");
    info.className = "sl-track-info";

    const title = document.createElement("div");
    title.className = "sl-track-title";
    title.textContent = rec.title + (rec.version ? ` (${rec.version})` : "");
    info.appendChild(title);

    const sub = document.createElement("div");
    sub.className = "sl-track-sub";
    const modeBadge =
      state.mode === "replacement"
        ? "Замена активна"
        : `Библиотека (${state.libraryQueueIndex + 1}/${Math.max(1, state.libraryQueue.length)})`;
    sub.textContent = `${rec.artist || "Неизвестный исполнитель"} • ${modeBadge} • ${sourceLabel(rec.sourceType)}`;
    info.appendChild(sub);

    left.appendChild(info);
    top.appendChild(left);

    const controls = document.createElement("div");
    controls.className = "sl-dock-controls";

    const prevBtn = document.createElement("button");
    prevBtn.className = "sl-btn sl-btn-sm";
    prevBtn.type = "button";
    prevBtn.textContent = "⏮";
    prevBtn.setAttribute("aria-label", "Предыдущий трек");
    prevBtn.onclick = () => this.engine.previous();
    controls.appendChild(prevBtn);

    const playBtn = document.createElement("button");
    playBtn.className = "sl-btn sl-btn-primary sl-btn-sm";
    playBtn.type = "button";
    playBtn.textContent = state.isLoading ? "…" : state.isPlaying ? "⏸ Пауза" : "▶ Играть";
    playBtn.disabled = state.isLoading;
    playBtn.setAttribute("aria-label", state.isPlaying ? "Пауза" : "Воспроизвести");
    playBtn.onclick = () => this.engine.togglePlay();
    controls.appendChild(playBtn);

    const nextBtn = document.createElement("button");
    nextBtn.className = "sl-btn sl-btn-sm";
    nextBtn.type = "button";
    nextBtn.textContent = "⏭";
    nextBtn.setAttribute("aria-label", "Следующий трек");
    nextBtn.onclick = () => this.engine.next();
    controls.appendChild(nextBtn);

    if (state.mode === "replacement") {
      const revertBtn = document.createElement("button");
      revertBtn.className = "sl-btn sl-btn-sm";
      revertBtn.type = "button";
      revertBtn.textContent = "Вернуть Spotify";
      revertBtn.title = "Отключить замену для этого запуска и продолжить штатный трек Spotify";
      revertBtn.onclick = () => this.engine.disableCurrentReplacementAndResumeSpotify();
      controls.appendChild(revertBtn);
    } else {
      const stopBtn = document.createElement("button");
      stopBtn.className = "sl-btn sl-btn-sm";
      stopBtn.type = "button";
      stopBtn.textContent = "Стоп";
      stopBtn.onclick = () => this.engine.stopToIdle();
      controls.appendChild(stopBtn);
    }

    const openBtn = document.createElement("button");
    openBtn.className = "sl-btn sl-btn-sm";
    openBtn.type = "button";
    openBtn.textContent = "Liberty";
    openBtn.onclick = () => this.onOpenPanel();
    controls.appendChild(openBtn);

    top.appendChild(controls);
    this.root.appendChild(top);

    const progress = document.createElement("div");
    progress.className = "sl-dock-progress";

    const curSpan = document.createElement("span");
    curSpan.setAttribute("data-sl-cur", "1");
    curSpan.textContent = formatSec(state.currentTimeSec);
    progress.appendChild(curSpan);

    const range = document.createElement("input");
    range.type = "range";
    range.className = "sl-dock-range";
    range.min = "0";
    range.max = String(Math.max(1, Math.floor(state.durationSec || 0)));
    range.step = "0.5";
    range.value = String(Math.min(state.currentTimeSec, state.durationSec || 1));
    range.setAttribute("aria-label", "Перемотка трека");
    range.addEventListener("pointerdown", () => {
      this.isSeeking = true;
    });
    range.addEventListener("input", () => {
      curSpan.textContent = formatSec(Number(range.value));
    });
    range.addEventListener("change", () => {
      this.isSeeking = false;
      this.engine.seek(Number(range.value));
    });
    range.addEventListener("pointerup", () => {
      this.isSeeking = false;
    });
    progress.appendChild(range);

    const durSpan = document.createElement("span");
    durSpan.textContent = formatSec(state.durationSec);
    progress.appendChild(durSpan);

    this.root.appendChild(progress);
  }

  destroy(): void {
    this.unsubEngine?.();
    this.unsubStore?.();
    this.root.remove();
  }
}
