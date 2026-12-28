import { searchSpotifyId } from "../../liberty-db/spotify-map";
import { DEFAULT_SETTINGS } from "../../liberty-db/types";
import { getCatalogTrack, isCensoredReplacement } from "../../liberty-db/catalog";
import { trackCover, hasReport } from "./track-cover";
import { checkRecordSource, pickLocalAudioFile } from "../../liberty-db/media-storage";
import { isYandexTrackId, parseSpotifyTrackInput, validateCoverUrl, validateHttpsAudioUrl } from "../../liberty-db/parser";
import { QUALITY_LABELS } from "../../liberty-db/quality";
import {
  SpicetifyCatalogClient,
  verifyTrackRecordAgainstSpotify,
  type RecheckBatchStats,
} from "../../liberty-db/spotify-verifier";
import type { LibertyDbStore } from "../../liberty-db/store";
import type {
  AudioQualityPreference,
  AudioSourceType,
  FontPresetId,
  LibertyTrackRecord,
  LyricsSourceConfig,
  SpotifyMatchStatus,
  ThemePresetId,
} from "../../liberty-db/types";
import type { PlaybackEngine } from "../playback-engine";
import { readSpicetifyTrackSnapshot } from "../sp-bridge";
import {
  ACCENT_SWATCHES,
  computeContrastRatio,
  FONT_PRESETS,
  getPresetById,
  importCustomFontFile,
  isValidHexColor,
  pickReadableForeground,
  THEME_PRESETS,
} from "./appearance-manager";

function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

type PanelTab = "replacements" | "library" | "appearance" | "import_export" | "settings";
type LibrarySort = "newest" | "title" | "artist";

interface FormDraft {
  editingId: string | null;
  spotifyInput: string;
  title: string;
  artist: string;
  album: string;
  version: string;
  isrc: string;
  coverUrl: string;
  sourceType: AudioSourceType;
  audioUrl: string;
  lyricsUrl: string;
  lyricsFormat: "lrc" | "json" | "text";
  lyricsOffsetMs: string;
  mediaKey: string | null;
  fileName: string | null;
  mimeType: string | null;
  inLibrary: boolean;
  replacementEnabled: boolean;
  origin: LibertyTrackRecord["origin"];
  originUrl: string | null;
}

function statusLabel(status: SpotifyMatchStatus): { text: string; cls: string } {
  switch (status) {
    case "verified":
      return { text: "✓ Проверен", cls: "sl-badge" };
    case "ambiguous":
      return { text: "Нужен выбор", cls: "sl-badge sl-badge-warn" };
    case "mismatch":
      return { text: "Несовпадение ID", cls: "sl-badge sl-badge-warn" };
    case "not_found":
      return { text: "Не найден в Spotify", cls: "sl-badge sl-badge-muted" };
    case "error":
      return { text: "Ошибка проверки", cls: "sl-badge sl-badge-warn" };
    default:
      return { text: "Не проверен", cls: "sl-badge sl-badge-muted" };
  }
}

function formatDurationMs(ms: number | null): string {
  if (!ms || !Number.isFinite(ms)) return "—";
  const sec = Math.round(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s}`;
}

function makeEmptyDraft(forLibrary: boolean, presetSpotifyUri?: string): FormDraft {
  return {
    editingId: null,
    spotifyInput: presetSpotifyUri || "",
    title: "",
    artist: "",
    album: "",
    version: "",
    isrc: "",
    coverUrl: "",
    sourceType: "local_handle",
    audioUrl: "",
    lyricsUrl: "",
    lyricsFormat: "lrc",
    lyricsOffsetMs: "0",
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: forLibrary,
    replacementEnabled: Boolean(presetSpotifyUri),
    origin: "manual",
    originUrl: null,
  };
}

function recordToDraft(r: LibertyTrackRecord): FormDraft {
  return {
    editingId: r.id,
    spotifyInput: r.spotifyUri || r.spotifyTrackId || "",
    title: r.title,
    artist: r.artist,
    album: r.album || "",
    version: r.version,
    isrc: r.isrc || "",
    coverUrl: r.coverUrl || "",
    sourceType: r.sourceType,
    audioUrl: r.audioUrl || "",
    lyricsUrl: r.lyrics?.url || "",
    lyricsFormat: r.lyrics?.format || "lrc",
    lyricsOffsetMs: String(r.lyrics?.offsetMs ?? 0),
    mediaKey: r.mediaKey,
    fileName: r.fileName,
    mimeType: r.mimeType,
    inLibrary: r.inLibrary,
    replacementEnabled: r.replacementEnabled,
    origin: r.origin,
    originUrl: r.originUrl,
  };
}

function toggleState(el: HTMLElement): string | boolean | null {
  return el instanceof HTMLInputElement ? el.checked : el.getAttribute(el.classList.contains("sl-tab") ? "aria-selected" : "aria-pressed");
}

function setToggleState(el: HTMLElement, state: string | boolean | null): void {
  if (el instanceof HTMLInputElement) el.checked = Boolean(state);
  else el.setAttribute(el.classList.contains("sl-tab") ? "aria-selected" : "aria-pressed", String(state));
}

export class LibertyPanel {
  private store: LibertyDbStore;
  private engine: PlaybackEngine;
  private spotifyCatalog = new SpicetifyCatalogClient();
  private returnFocus: HTMLElement | null = null;
  private overlay: HTMLDivElement | null = null;
  private activeTab: PanelTab = "replacements";
  private searchQuery = "";
  private markedOnly = false;
  private showSaved = false;
  private replacementPage = 0;
  private renderedTab?: PanelTab;
  private renderedForm = false;
  private renderQueued = false;
  private renderedToggles: Array<string | boolean | null> = [];
  private librarySort: LibrarySort = "newest";
  private draft: FormDraft | null = null;
  private statusMessage: { ok: boolean; text: string } | null = null;
  private busy = false;
  private batchAbort: AbortController | null = null;
  private batchProgress: string | null = null;
  private unsubStore: (() => void) | null = null;
  private unsubEngine: (() => void) | null = null;
  private keyHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(store: LibertyDbStore, engine: PlaybackEngine) {
    this.store = store;
    this.engine = engine;
  }

  private focusables(): HTMLElement[] {
    return Array.from(
      this.overlay?.querySelectorAll<HTMLElement>(
        'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], summary'
      ) ?? []
    ).filter((el) => el.offsetParent !== null);
  }

  /** Ties every visual .sl-label to its control so screen readers announce it. */
  private linkLabels(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>(".sl-field").forEach((field, i) => {
      const label = field.querySelector<HTMLLabelElement>("label.sl-label");
      const control = field.querySelector<HTMLElement>("input, select, textarea");
      if (!label || !control || label.contains(control)) return;
      control.id ||= `sl-field-${i}`;
      label.htmlFor = control.id;
    });
    root.querySelectorAll<HTMLInputElement>('input[type="range"]').forEach((range) => {
      const min = Number(range.min), max = Number(range.max);
      const paint = () => {
        const at = (v: number) => (v - min) / (max - min);
        // The 4px handle travels 4px less than the track; signed ranges fill from zero.
        const css = (r: number) => `calc(${r * 100}% + ${2 - r * 4}px)`;
        const pos = at(Number(range.value)), zero = min < 0 ? at(0) : 0;
        range.style.setProperty("--pos", css(pos));
        range.style.setProperty("--from", css(Math.min(pos, zero)));
        range.style.setProperty("--to", css(Math.max(pos, zero)));
      };
      const label = range.closest(".sl-field")?.querySelector(".sl-label");
      range.addEventListener("input", () => {
        paint();
        // The setting itself is saved on release; the last number in the label follows the handle.
        if (label) label.textContent = label.textContent!.replace(/[-+]?[\d.]+(?=\D*$)/, label.textContent!.endsWith("%") && max <= 1 ? String(Math.round(Number(range.value) * 100)) : range.value);
      });
      paint();
    });
  }

  isOpen(): boolean {
    return this.overlay !== null;
  }

  open(tab?: PanelTab, presetSpotifyUri?: string): void {
    if (tab) this.activeTab = tab;
    if (presetSpotifyUri) {
      const snap = readSpicetifyTrackSnapshot();
      const draft = makeEmptyDraft(false, presetSpotifyUri);
      if (snap && snap.uri === presetSpotifyUri) {
        draft.title = snap.title;
        draft.artist = snap.artist;
      }
      this.draft = draft;
    }

    const opening = !this.overlay;
    if (!this.overlay) {
      this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.overlay = document.createElement("div");
      this.overlay.className = "sl-overlay";
      this.overlay.addEventListener("sl-mark", () => {
        if (this.markedOnly) this.render();
      });
      this.overlay.setAttribute("role", "dialog");
      this.overlay.setAttribute("aria-modal", "true");
      this.overlay.setAttribute("aria-label", "SpotifyLiberty — управление заменами, оформлением и библиотекой");
      this.overlay.addEventListener("click", (e) => {
        // An unsaved form must not vanish because of a stray click.
        if (e.target === this.overlay && !this.draft) this.close();
      });
      document.body.appendChild(this.overlay);

      this.keyHandler = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          if (this.draft) {
            this.draft = null;
            this.statusMessage = null;
            this.render();
          } else {
            this.close();
          }
        } else if (e.key === "Tab" && this.overlay) {
          const items = this.focusables();
          if (!items.length) return;
          const index = items.indexOf(document.activeElement as HTMLElement);
          const leaving = e.shiftKey ? index <= 0 : index === -1 || index === items.length - 1;
          if (leaving) {
            e.preventDefault();
            items[e.shiftKey ? items.length - 1 : 0].focus();
          }
        }
      };
      window.addEventListener("keydown", this.keyHandler);

      this.unsubStore = this.store.subscribe(() => {
        if (!this.draft) this.queueRender();
      });
      let lastStatus = "";
      this.unsubEngine = this.engine.subscribe((state) => {
        const status = JSON.stringify([state.mode,state.isPlaying,state.activeRecord?.id,state.error,state.activeQuality?.variant.url]);
        if (lastStatus === status) return;
        lastStatus = status;
        if (!this.draft && this.activeTab !== "appearance") this.queueRender();
      });
    }

    this.render();
    if (opening) this.overlay.querySelector<HTMLElement>('.sl-tab[aria-selected="true"]')?.focus();
  }

  close(): void {
    this.draft = null;
    this.statusMessage = null;
    this.unsubStore?.();
    this.unsubStore = null;
    this.unsubEngine?.();
    this.unsubEngine = null;
    if (this.keyHandler) {
      window.removeEventListener("keydown", this.keyHandler);
      this.keyHandler = null;
    }
    const overlay = this.overlay;
    this.overlay = null;
    if (overlay && typeof overlay.animate === "function" && !document.body.classList.contains("sl-no-transitions") && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      overlay.inert = true;
      overlay.firstElementChild?.animate({ scale: 0.96 }, 150);
      overlay.animate({ opacity: 0 }, { duration: 150, fill: "forwards" }).onfinish = () => overlay.remove();
    } else {
      overlay?.remove();
    }
    if (this.returnFocus?.isConnected) this.returnFocus.focus();
    this.returnFocus = null;
  }

  async recheckRecord(recordId: string): Promise<void> {
    const rec = this.store.getTrackById(recordId);
    if (!rec) return;
    this.busy = true;
    this.statusMessage = { ok: true, text: `Проверка Spotify ID для «${rec.title}»…` };
    this.render();
    try {
      const res = await verifyTrackRecordAgainstSpotify(rec, this.spotifyCatalog);
      this.store.applyVerificationResult(rec.id, res);
      this.statusMessage = {
        ok: res.spotifyMatchStatus === "verified",
        text: `${rec.title}: ${res.spotifyMatchReason}`,
      };
      if (res.spotifyMatchStatus === "verified") {
        const snap = readSpicetifyTrackSnapshot();
        if (snap && !snap.isPaused) void this.engine.onSpotifySongChange(snap);
      }
    } catch (err: unknown) {
      this.statusMessage = {
        ok: false,
        text: `Ошибка проверки: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      this.busy = false;
      this.render();
    }
  }

  async recheckAllRecords(): Promise<RecheckBatchStats> {
    const targets = this.store.getReplacements();
    const stats: RecheckBatchStats = {
      total: targets.length,
      processed: 0,
      verified: 0,
      ambiguous: 0,
      notFound: 0,
      mismatch: 0,
      errors: 0,
      cancelled: false,
    };
    if (targets.length === 0) {
      this.statusMessage = { ok: true, text: "Нет локальных записей для перепроверки." };
      this.render();
      return stats;
    }

    this.batchAbort?.abort();
    const abort = new AbortController();
    this.batchAbort = abort;
    this.busy = true;
    this.batchProgress = `0 / ${targets.length}`;
    this.render();

    try {
      for (const rec of targets) {
        if (abort.signal.aborted) {
          stats.cancelled = true;
          break;
        }
        const fresh = this.store.getTrackById(rec.id);
        if (!fresh) continue;

        this.batchProgress = `${stats.processed + 1} / ${targets.length}: ${fresh.title}`;
        this.render();

        try {
          const res = await verifyTrackRecordAgainstSpotify(fresh, this.spotifyCatalog, abort.signal);
          this.store.applyVerificationResult(fresh.id, res);
          stats.processed++;
          if (res.spotifyMatchStatus === "verified") stats.verified++;
          else if (res.spotifyMatchStatus === "ambiguous") stats.ambiguous++;
          else if (res.spotifyMatchStatus === "not_found") stats.notFound++;
          else if (res.spotifyMatchStatus === "mismatch") stats.mismatch++;
          else stats.errors++;
        } catch (err: unknown) {
          if (err instanceof Error && err.name === "AbortError") {
            stats.cancelled = true;
            break;
          }
          stats.processed++;
          stats.errors++;
        }
      }
    } finally {
      this.busy = false;
      this.batchAbort = null;
      this.batchProgress = null;
      const prefix = stats.cancelled ? "Проверка остановлена (прогресс сохранён)" : "Перепроверка завершена";
      this.statusMessage = {
        ok: stats.errors === 0 && !stats.cancelled,
        text: `${prefix}: проверено ${stats.processed}/${stats.total} — подтверждено ${stats.verified}, неоднозначных ${stats.ambiguous}, не найдено ${stats.notFound}, несовпадений ${stats.mismatch}, ошибок ${stats.errors}.`,
      };
      this.render();
    }

    return stats;
  }

  /**
   * New nodes have no previous style, so controls enter the page in their old state and then switch.
   * It must happen before focus is restored: focus() computes the style and would cancel the transition.
   */
  private mount(modal: HTMLElement, sameView: boolean): void {
    const tabs = Array.from(modal.querySelectorAll<HTMLElement>(".sl-tab"));
    const items = [...tabs, ...modal.querySelectorAll<HTMLElement>('.sl-btn[aria-pressed], .sl-swatch[aria-pressed], input[type="checkbox"]')];
    // Compared with the previous render, because a clicked checkbox has already changed by now.
    const before = this.overlay!.firstChild ? this.renderedToggles : [];
    this.renderedToggles = items.map(toggleState);
    const count = sameView && items.length === before.length ? items.length : tabs.length;
    const changed = items.slice(0, count)
      .map((el, i) => ({ el, from: before[i], to: toggleState(el) }))
      .filter((c) => c.from !== undefined && c.from !== c.to);
    for (const c of changed) setToggleState(c.el, c.from);
    this.overlay!.replaceChildren(modal);
    if (changed.length) void this.overlay!.offsetWidth;
    for (const c of changed) setToggleState(c.el, c.to);
  }

  /** One setting notifies several times; a second render would cut off the animation of the first. */
  private queueRender(): void {
    if (this.renderQueued) return;
    this.renderQueued = true;
    queueMicrotask(() => { if (this.renderQueued && !this.draft) this.render(); });
  }

  private render(): void {
    this.renderQueued = false;
    if (!this.overlay) return;
    const active = document.activeElement;
    const caret = active instanceof HTMLInputElement && active.type === "search" ? [active.selectionStart, active.selectionEnd] : null;
    const opening = !this.overlay.firstChild;
    const previousTab = this.renderedTab;
    const sameForm = this.renderedForm === Boolean(this.draft);
    this.renderedForm = Boolean(this.draft);
    const prevFocusId =
      document.activeElement instanceof HTMLElement ? document.activeElement.getAttribute("data-sl-focus") : null;

    // Re-rendering replaces the DOM: remember which control had focus by its position.
    const sameView = this.renderedTab === this.activeTab;
    const focusIndex = this.focusables().indexOf(document.activeElement as HTMLElement);

    const scrollTop = this.renderedTab === this.activeTab ? this.overlay.querySelector(".sl-body")?.scrollTop ?? 0 : 0;
    this.renderedTab = this.activeTab;
    const settings = this.store.getSettings();
    const modal = document.createElement("div");
    modal.className = settings.appearance.themePreset === "new-year" ? "sl-modal sl-festive" : "sl-modal";

    const header = document.createElement("div");
    header.className = "sl-header";

    const titleGroup = document.createElement("div");
    titleGroup.className = "sl-title-group";
    titleGroup.innerHTML = `<svg class="sl-logo" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2L3 7v10l9 5 9-5V7l-9-5zm0 2.3L18.7 8 12 11.7 5.3 8 12 4.3zM5 9.8l6 3.3v6.5l-6-3.3V9.8zm8 9.8v-6.5l6-3.3v6.5l-6 3.3z"/></svg>`;
    const h2 = document.createElement("h2");
    h2.className = "sl-title";
    h2.textContent = "SpotifyLiberty";
    titleGroup.appendChild(h2);

    const engState = this.engine.getState();
    const badge = document.createElement("span");
    badge.className = settings.globalReplacementsEnabled ? "sl-badge" : "sl-badge sl-badge-muted";
    badge.textContent =
      engState.isLoading ? "Загружается аудио…" : engState.mode === "replacement"
        ? `Замена играет${engState.activeQuality ? ` • ${engState.activeQuality.variant.label}` : ""}`
        : engState.mode === "library"
          ? "Играет библиотека"
          : settings.globalReplacementsEnabled
            ? "Автозамена вкл."
            : "Автозамена выкл.";
    titleGroup.appendChild(badge);
    header.appendChild(titleGroup);

    const closeBtn = document.createElement("button");
    closeBtn.className = "sl-btn sl-btn-sm";
    closeBtn.type = "button";
    closeBtn.textContent = "Закрыть";
    closeBtn.setAttribute("aria-label", "Закрыть окно SpotifyLiberty");
    closeBtn.onclick = () => this.close();
    header.appendChild(closeBtn);
    modal.appendChild(header);

    const tabs = document.createElement("div");
    tabs.className = "sl-tabs";
    tabs.setAttribute("role", "tablist");
    const localRecords = this.store.getReplacements();
    const extra = localRecords.filter(r => !r.spotifyTrackId || !this.store.getRemoteDb().getBySpotifyTrackId(r.spotifyTrackId));
    const tabDefs: Array<{ id: PanelTab; label: string }> = [
      {
        id: "replacements",
        label: settings.remoteLibertyDbUrl === DEFAULT_SETTINGS.remoteLibertyDbUrl ? "Каталог" : `Замены (${extra.length + this.store.getRemoteDb().getState().activeCount})`,
      },
      { id: "library", label: `Личная библиотека (${this.store.getLibraryTracks().length})` },
      { id: "appearance", label: "Оформление" },
      { id: "import_export", label: "Импорт / Экспорт" },
      { id: "settings", label: "Настройки" },
    ];

    for (const t of tabDefs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sl-tab";
      btn.setAttribute("role", "tab");
      btn.id = `sl-tab-${t.id}`;
      btn.setAttribute("aria-controls", "sl-panel");
      btn.setAttribute("aria-selected", String(this.activeTab === t.id));
      btn.setAttribute("data-sl-focus", `tab-${t.id}`);
      btn.tabIndex = this.activeTab === t.id ? 0 : -1;
      btn.textContent = t.label;
      btn.onclick = () => {
        this.activeTab = t.id;
        this.draft = null;
        this.statusMessage = null;
        this.render();
      };
      tabs.appendChild(btn);
    }
    tabs.onkeydown = (e) => {
      const items = Array.from(tabs.querySelectorAll<HTMLButtonElement>(".sl-tab"));
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 }[e.key];
      if (at < 0 || next === undefined) return;
      e.preventDefault();
      const target = items[(next + items.length) % items.length];
      target.focus();
      target.click();
    };
    modal.appendChild(tabs);

    const body = document.createElement("div");
    body.className = "sl-body";
    body.setAttribute("role", "tabpanel");
    if (opening) {
      modal.classList.add("sl-opening");
    } else if (!sameView || !sameForm) {
      // The new view arrives from the side of its tab; a form opens from the right and closes back.
      const order = tabDefs.map((t) => t.id);
      const forward = sameView ? Boolean(this.draft) : order.indexOf(this.activeTab) > order.indexOf(previousTab!);
      body.classList.add("sl-enter");
      body.style.setProperty("--sl-from", forward ? "32px" : "-32px");
    }
    body.id = "sl-panel";
    body.setAttribute("aria-labelledby", `sl-tab-${this.activeTab}`);
    body.setAttribute("aria-label", tabDefs.find((t) => t.id === this.activeTab)?.label ?? "");

    if (engState.error) {
      const errBox = document.createElement("div");
      errBox.className = "sl-error-box";
      errBox.setAttribute("role", "alert");
      errBox.style.display = "flex";
      errBox.style.justifyContent = "space-between";
      errBox.style.alignItems = "center";
      errBox.style.gap = "8px";
      const span = document.createElement("span");
      span.textContent = `Ошибка воспроизведения: ${engState.error}`;
      errBox.appendChild(span);
      const dismiss = document.createElement("button");
      dismiss.type = "button";
      dismiss.className = "sl-btn sl-btn-sm";
      dismiss.textContent = "Скрыть";
      dismiss.onclick = () => this.engine.clearError();
      errBox.appendChild(dismiss);
      body.appendChild(errBox);
    }

    if (this.batchProgress) {
      const progBox = document.createElement("div");
      progBox.className = "sl-ok-box";
      progBox.style.display = "flex";
      progBox.style.justifyContent = "space-between";
      progBox.style.alignItems = "center";
      progBox.style.gap = "8px";
      const sp = document.createElement("span");
      sp.textContent = `Перепроверка Spotify ID: ${this.batchProgress}`;
      progBox.appendChild(sp);
      const cancelBatch = document.createElement("button");
      cancelBatch.type = "button";
      cancelBatch.className = "sl-btn sl-btn-danger sl-btn-sm";
      cancelBatch.textContent = "Отменить";
      cancelBatch.onclick = () => this.batchAbort?.abort();
      progBox.appendChild(cancelBatch);
      body.appendChild(progBox);
    } else if (this.statusMessage) {
      const box = document.createElement("div");
      box.className = this.statusMessage.ok ? "sl-ok-box" : "sl-error-box";
      box.setAttribute("role", this.statusMessage.ok ? "status" : "alert");
      box.textContent = this.statusMessage.text;
      body.appendChild(box);
    }

    if (this.draft) {
      body.appendChild(this.renderForm(this.draft));
    } else if (this.activeTab === "replacements") {
      this.renderReplacementsTab(body);
    } else if (this.activeTab === "library") {
      this.renderLibraryTab(body);
    } else if (this.activeTab === "appearance") {
      this.renderAppearanceTab(body);
    } else if (this.activeTab === "import_export") {
      this.renderImportExportTab(body);
    } else {
      this.renderSettingsTab(body);
    }

    modal.appendChild(body);
    this.linkLabels(modal);
    this.mount(modal, sameView && sameForm);
    if (!this.draft && prevFocusId === null) body.scrollTop = scrollTop;

    if (prevFocusId) {
      const el = this.overlay.querySelector<HTMLElement>(`[data-sl-focus="${CSS.escape(prevFocusId)}"]`);
      el?.focus({ preventScroll: true });
    } else if (focusIndex >= 0) {
      const items = this.focusables();
      const target = sameView ? items[Math.min(focusIndex, items.length - 1)] : items[0];
      target?.focus({ preventScroll: true });
    }
    const focused = document.activeElement;
    if (caret && focused instanceof HTMLInputElement && focused.type === "search") focused.setSelectionRange(caret[0], caret[1]);
  }

  private renderReplacementsTab(body: HTMLElement): void {
    const settings = this.store.getSettings();
    const engState = this.engine.getState();

    const toolbar = document.createElement("div");
    toolbar.className = "sl-toolbar";

    const globalSwitch = document.createElement("label");
    globalSwitch.className = "sl-switch-label";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = settings.globalReplacementsEnabled;
    cb.onchange = () => this.store.updateSettings({ globalReplacementsEnabled: cb.checked });
    globalSwitch.appendChild(cb);
    globalSwitch.appendChild(document.createTextNode("Автозамена"));
    toolbar.appendChild(globalSwitch);

    const search = document.createElement("input");
    search.type = "search";
    search.className = "sl-input sl-input-grow";
    search.placeholder = "Поиск по названию, исполнителю или Spotify Track ID…";
    search.setAttribute("aria-label", search.placeholder);
    search.value = this.searchQuery;
    search.setAttribute("data-sl-focus", "search-replacements");
    search.oninput = () => {
      this.replacementPage = 0;
      this.searchQuery = search.value;
      this.render();
    };
    toolbar.appendChild(search);
    const marked = document.createElement("button");
    marked.type = "button";
    marked.className = this.markedOnly ? "sl-btn sl-btn-primary" : "sl-btn";
    marked.setAttribute("aria-pressed", String(this.markedOnly));
    marked.textContent = "✎ Отмеченные";
    marked.title = "Показать ваши отметки и замены с известным хешем цензурированной записи";
    marked.onclick = () => {
      this.replacementPage = 0;
      this.markedOnly = !this.markedOnly;
      this.render();
    };
    toolbar.appendChild(marked);

    const recheckAllBtn = document.createElement("button");
    recheckAllBtn.type = "button";
    recheckAllBtn.className = "sl-btn";
    recheckAllBtn.disabled = this.busy;
    recheckAllBtn.textContent = "Сверить ID";
    recheckAllBtn.onclick = () => void this.recheckAllRecords();
    toolbar.appendChild(recheckAllBtn);

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "sl-btn sl-btn-primary";
    addBtn.textContent = "+ Добавить";
    addBtn.onclick = () => {
      this.draft = makeEmptyDraft(false);
      this.statusMessage = null;
      this.render();
    };
    toolbar.appendChild(addBtn);

    const snap = readSpicetifyTrackSnapshot();
    if (snap?.uri && parseSpotifyTrackInput(snap.uri)) {
      const addCurBtn = document.createElement("button");
      addCurBtn.type = "button";
      addCurBtn.className = "sl-btn";
      addCurBtn.textContent = "+ Текущий трек";
      addCurBtn.onclick = () => {
        const d = makeEmptyDraft(false, snap.uri!);
        d.title = snap.title;
        d.artist = snap.artist;
        this.draft = d;
        this.statusMessage = null;
        this.render();
      };
      toolbar.appendChild(addCurBtn);
    }

    body.appendChild(toolbar);

    // Centralized SpotifyLibertyDB status & manual refresh card
    const remoteState = this.store.getRemoteDb().getState();
    const remoteCard = document.createElement("div");
    remoteCard.className = "sl-card";
    const remoteRow = document.createElement("div");
    remoteRow.className = "sl-toolbar";
    remoteRow.style.justifyContent = "space-between";

    const remoteInfo = document.createElement("div");
    remoteInfo.style.display = "flex";
    remoteInfo.style.flexDirection = "column";
    remoteInfo.style.gap = "2px";

    const remoteHead = document.createElement("strong");
    remoteHead.style.fontSize = "13px";
    const official = settings.remoteLibertyDbUrl === DEFAULT_SETTINGS.remoteLibertyDbUrl;
    const catalog = this.store.catalog;
    const indexed = this.store.getRemoteDb().getAllEntries();
    const primary: typeof indexed = [];
    const browse = official && !this.showSaved && !this.markedOnly && catalog.rows.size > 0;
    const cachedTitles = new Map<NonNullable<ReturnType<typeof catalog.lookup>>, typeof indexed[number]>();
    for (const entry of indexed) {
      const row = official && catalog.lookup(entry);
      if (!row) continue;

      if (!cachedTitles.has(row)) cachedTitles.set(row, entry);
      primary.push(entry);
    }
    remoteHead.textContent = official
      ? `F_ckCensor · ${catalog.rows.size.toLocaleString("ru-RU")} записей${catalog.mirror ? " · зеркало GitHub" : ""}`
      : `Сторонняя база · ${indexed.length} записей`;
    remoteInfo.appendChild(remoteHead);

    const remoteSub = document.createElement("div");
    remoteSub.className = "sl-hint";
    const updatedStr = remoteState.fetchedAt
      ? new Date(remoteState.fetchedAt).toLocaleString("ru-RU")
      : "ещё не загружалась";
    remoteSub.textContent = official
      ? `Со Spotify ID — ${[...catalog.rows.values()].filter(r => r.spotifyId).length} · совпадений в кеше ${primary.length} · ${catalog.failed ? "Ошибка обновления" : catalog.updated ? "Обновлено " + new Date(catalog.updated).toLocaleString("ru-RU") : "Каталог ещё не загружен"}`
      : `Обновлено ${updatedStr}`;
    remoteInfo.appendChild(remoteSub);

    if (!official && remoteState.lastError) {
      const errHint = document.createElement("div");
      errHint.className = "sl-hint";
      errHint.style.color = "#fca5a5";
      errHint.textContent = remoteState.lastError;
      remoteInfo.appendChild(errHint);
    }

    remoteRow.appendChild(remoteInfo);

    const refreshDbBtn = document.createElement("button");
    refreshDbBtn.type = "button";
    refreshDbBtn.className = "sl-btn sl-btn-sm";
    refreshDbBtn.disabled = this.busy;
    refreshDbBtn.textContent = "Обновить базу";
    refreshDbBtn.onclick = async () => {
      this.busy = true;
      this.statusMessage = { ok: true, text: "Обновление каталога…" };
      this.render();
      try {
        const res = await this.store.refreshRemoteDb(true);
        this.statusMessage = { ok: res.ok, text: res.message };
      } finally {
        this.busy = false;
        this.render();
      }
    };
    if (official && catalog.rows.size) {
      const switchView = document.createElement("button");
      switchView.className = "sl-btn sl-btn-sm";
      switchView.textContent = browse ? "Замены F_ckCensor" : "Открыть F_ckCensor";
      switchView.onclick = () => {
        this.showSaved = browse;
        this.markedOnly = false;
        this.replacementPage = 0;
        this.render();
      };
      remoteRow.appendChild(switchView);
    }
    remoteRow.appendChild(refreshDbBtn);
    remoteCard.appendChild(remoteRow);
    body.appendChild(remoteCard);

    // Active playback quality banner when replacement is playing
    if (engState.mode === "replacement" && engState.activeQuality) {
      const qCard = document.createElement("div");
      qCard.className = "sl-card";
      const qRow = document.createElement("div");
      qRow.className = "sl-toolbar";
      qRow.style.justifyContent = "space-between";

      const qText = document.createElement("div");
      qText.className = "sl-hint";
      qText.textContent = `Сейчас играет: ${engState.activeRecord?.title || ""} • Фактическое качество: ${engState.activeQuality.variant.label} (${engState.activeQuality.reason})`;
      qRow.appendChild(qText);

      const qSel = document.createElement("select");
      qSel.className = "sl-select";
      qSel.setAttribute("aria-label", "Качество текущего трека");
      for (const key of ["auto", "lossless", "high", "standard", "low"] as AudioQualityPreference[]) {
        const opt = document.createElement("option");
        opt.value = key;
        opt.textContent = QUALITY_LABELS[key];
        opt.selected = settings.preferredAudioQuality === key;
        qSel.appendChild(opt);
      }
      qSel.onchange = () => {
        const nextPref = qSel.value as AudioQualityPreference;
        this.store.updateSettings({ preferredAudioQuality: nextPref });
        void this.engine.switchQuality(nextPref);
      };
      qRow.appendChild(qSel);
      qCard.appendChild(qRow);
      body.appendChild(qCard);
    }

    // Suggestions for currently playing Spotify track
    if (engState.suggestions.length > 0 && engState.currentSpotifyMeta?.spotifyTrackId) {
      const card = document.createElement("div");
      card.className = "sl-card";
      const h = document.createElement("div");
      h.style.fontSize = "13px";
      h.style.fontWeight = "600";
      h.textContent = `Кандидаты для текущего трека «${engState.currentSpotifyMeta.title}» (требуется подтверждение):`;
      card.appendChild(h);

      for (const cand of engState.suggestions) {
        const row = document.createElement("div");
        row.className = "sl-toolbar";
        const info = document.createElement("span");
        info.style.flex = "1";
        info.style.fontSize = "12px";
        info.textContent = `${cand.record.artist ? cand.record.artist + " — " : ""}${cand.record.title} (${cand.reason})`;
        row.appendChild(info);

        const confirmBtn = document.createElement("button");
        confirmBtn.type = "button";
        confirmBtn.className = "sl-btn sl-btn-primary sl-btn-sm";
        confirmBtn.textContent = "Подтвердить привязку";
        confirmBtn.onclick = () => {
          this.store.bindSpotifyId(cand.record.id, engState.currentSpotifyMeta!.spotifyTrackId!, true);
          this.statusMessage = {
            ok: true,
            text: `Запись «${cand.record.title}» привязана к Spotify ID ${engState.currentSpotifyMeta!.spotifyTrackId}.`,
          };
          const freshSnap = readSpicetifyTrackSnapshot();
          if (freshSnap) void this.engine.onSpotifySongChange(freshSnap);
          this.render();
        };
        row.appendChild(confirmBtn);
        card.appendChild(row);
      }
      body.appendChild(card);
    }

    const q = this.searchQuery.trim().toLowerCase();
    const localList = browse ? [] : this.store.getReplacements().filter((r) => {
      if (this.markedOnly && !hasReport(r.spotifyTrackId)) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.artist.toLowerCase().includes(q) ||
        (r.spotifyTrackId && r.spotifyTrackId.toLowerCase().includes(q))
      );
    });

    const localSpIds = new Set(
      this.store
        .getTracks()
        .map((t) => t.spotifyTrackId)
        .filter((x): x is string => Boolean(x))
    );
    const remoteList = browse ? [] : primary
      .filter((e) => !localSpIds.has(e.spotifyTrackId) && (!this.markedOnly || hasReport(e.spotifyTrackId) || (official && isCensoredReplacement(e.spotifyTrackId))))
      .filter((e) => {
        if (!q) return true;
        const row = official ? catalog.lookup(e) : undefined;
        return (
          row?.title.toLowerCase().includes(q) ||
          row?.artists.join(", ").toLowerCase().includes(q) ||
          e.title.toLowerCase().includes(q) ||
          e.artists.join(", ").toLowerCase().includes(q) ||
          e.spotifyTrackId.toLowerCase().includes(q)
        );
      });

    const numericMatch = catalog.rows.get(q);
    const metadataRows = browse ? (numericMatch ? [numericMatch] : [...catalog.rows.values()]).map(row => {
      const cached = cachedTitles.get(row);
      if (cached) {
        row.title ||= cached.title;
        if (!row.artists.length) row.artists = cached.artists;
      }
      return row;
    }).filter(row =>
      (row.title || row.spotifyId || row.editions) && (!q || numericMatch || [row.title, ...row.artists, row.spotifyId, ...(row.editions?.map(t => t.id) ?? [])].join(" ").toLowerCase().includes(q))
    ) : [];
    if (!localList.length && !remoteList.length && !metadataRows.length) {
      const empty = document.createElement("div");
      empty.className = "sl-empty";
      empty.textContent = this.markedOnly && !q ? "Пока нет отметок. Наведите курсор на обложку и нажмите ✎." : q
        ? "По запросу ничего не найдено."
        : "Замен пока нет. Нажмите «Обновить базу» или «+ Добавить».";
      body.appendChild(empty);
      return;
    }

    const listEl = document.createElement("div");
    listEl.className = "sl-track-list";
    const total = localList.length + remoteList.length + metadataRows.length;
    if (browse && !q) remoteSub.prepend(`Доступно в каталоге — ${total} · `);
    const pageSize = 120;
    const pages = Math.ceil(total / pageSize);
    this.replacementPage = Math.min(this.replacementPage, pages - 1);
    const start = this.replacementPage * pageSize;
    const end = Math.min(total, start + pageSize);
    const navigation = () => {
      const row = document.createElement("div");
      row.className = "sl-toolbar sl-pager";
      const label = document.createElement("span");
      label.textContent = `${start + 1}–${end} из ${total.toLocaleString("ru-RU")}`;
      row.appendChild(label);
      for (const step of [-1, 1]) {
        const button = document.createElement("button");
        button.className = "sl-btn sl-btn-sm";
        button.textContent = step === -1 ? "← Назад" : "Дальше →";
        button.disabled = step < 0 ? start === 0 : end === total;
        button.onclick = () => {
          this.replacementPage += step;
          this.render();
          const scroller = this.overlay?.querySelector(".sl-body");
          if (scroller) scroller.scrollTop = 0;
        };
        row.appendChild(button);
      }
      return row;
    };
    if (pages > 1) body.appendChild(navigation());
    for (const row of metadataRows.slice(start, end)) {
      const item = document.createElement("div");
      item.className = "sl-track-row";
      item.append(trackCover(row.spotifyId || null, row.title, null, official));
      const info = document.createElement("div");
      info.className = "sl-track-info";
      const title = document.createElement("div");
      title.className = "sl-track-title";
      title.textContent = row.title || row.spotifyId || "Несколько изданий";
      const sub = document.createElement("div");
      sub.className = "sl-track-sub";
      sub.textContent = [row.artists.join(", "), row.duration ? formatDuration(row.duration) : "",
        row.spotifyId ? "Spotify · " + row.spotifyId : row.editions ? "Несколько изданий" : "Нет Spotify ID"].filter(Boolean).join(" · ");
      info.append(title, sub);
      const attach = document.createElement("button");
      attach.className = "sl-btn sl-btn-sm";
      attach.textContent = "Привязать файл";
      item.append(info);
      const edition = document.createElement("select");
      if (row.editions) {
        edition.className = "sl-select";
        edition.setAttribute("aria-label", "Издание Spotify");
        edition.style.maxWidth = "35%";
        edition.add(new Option("Выбрать издание", ""));
        for (const t of row.editions) {
          edition.add(new Option([t.title, t.durationMs ? formatDuration(t.durationMs) : "", t.id].join(" · "), t.id));
        }
        attach.disabled = true;
        edition.onchange = () => { attach.disabled = !edition.value; };
        item.append(edition);
      }
      attach.onclick = () => {
        const selected = row.editions?.find(t => t.id === edition.value);
        const id = selected?.id || row.spotifyId;
        const draft = makeEmptyDraft(false, id || undefined);
        draft.title = selected?.title || row.title;
        draft.artist = (selected?.artists ?? row.artists).join(", ");
        draft.replacementEnabled = !!id && !localSpIds.has(id);
        this.draft = draft;
        this.statusMessage = null;
        this.render();
      };
      if (!row.editions && !row.spotifyId && row.title && row.artists.length && row.duration) {
        const resolve = document.createElement("button");
        resolve.className = "sl-btn sl-btn-sm";
        resolve.textContent = "Найти в Spotify";
        resolve.disabled = this.busy;
        resolve.onclick = async () => {
          this.busy = true;
          resolve.disabled = true;
          resolve.textContent = "Поиск…";
          try {
            const id = await searchSpotifyId(row, this.spotifyCatalog);
            if (id && [...this.store.catalog.rows.values()].includes(row)) this.store.catalog.indexMatch(row);
            this.statusMessage = { ok: !!id, text: id ? "Найден Spotify ID · " + id : "Нет однозначного совпадения. Проверьте версию трека." };
          } catch {
            this.statusMessage = { ok: false, text: "Поиск Spotify недоступен. Повторите позже." };
          } finally {
            this.busy = false;
            this.render();
          }
        };
        item.append(resolve);
      }
      item.append(attach);
      listEl.append(item);
    }
    const visibleLocal = localList.slice(start, end);
    for (const rec of visibleLocal) {
      listEl.appendChild(this.renderTrackRow(rec, "replacements"));
    }

    const visibleRemote = remoteList.slice(Math.max(0, start - localList.length), Math.max(0, end - localList.length));
    for (const entry of visibleRemote) {
      const rRow = document.createElement("div");
      rRow.className = "sl-track-row";
      rRow.appendChild(trackCover(entry.spotifyTrackId, entry.title, null, official));

      const info = document.createElement("div");
      info.className = "sl-track-info";
      const t = document.createElement("div");
      t.className = "sl-track-title";
      const metadata = official ? catalog.lookup(entry) : undefined;
      t.textContent = metadata?.title || entry.title;
      t.title = entry.spotifyUri;
      info.appendChild(t);

      const s = document.createElement("div");
      s.className = "sl-track-sub";
      s.textContent = (metadata?.artists.length ? metadata.artists : entry.artists).join(", ") + (entry.album ? ` • ${entry.album}` : "");
      info.appendChild(s);

      const meta = document.createElement("div");
      meta.className = "sl-track-meta";
      const b1 = document.createElement("span");
      b1.className = "sl-badge";
      const reference = official ? getCatalogTrack(entry.spotifyTrackId) : undefined;
      if (official && isCensoredReplacement(entry.spotifyTrackId)) {
        b1.textContent = "Цензура в замене";
      } else if (reference?.hash === null) {
        b1.textContent = "Файл недоступен";
      } else if (reference?.alternate) {
        b1.textContent = "Резервный источник";
      } else if (entry.lyrics) {
        b1.textContent = "С текстом";
      }
      if (b1.textContent) meta.appendChild(b1);

      if (entry.durationMs) meta.append(formatDuration(entry.durationMs));

      if (entry.sources[0]?.confirmed) {
        const b3 = document.createElement("span");
        b3.className = "sl-badge sl-badge-muted";
        b3.textContent = entry.sources[0].label;
        meta.appendChild(b3);
      }

      info.appendChild(meta);
      rRow.appendChild(info);

      const acts = document.createElement("div");
      acts.className = "sl-track-actions";
      const disableBtn = document.createElement("button");
      disableBtn.type = "button";
      disableBtn.className = "sl-btn sl-btn-sm";
      disableBtn.textContent = "Отключить";
      disableBtn.title = "Создать пользовательское исключение (имеет приоритет над удалённой базой)";
      disableBtn.onclick = () => {
        this.store.addTrack({
          spotifyTrackId: entry.spotifyTrackId,
          spotifyMatchStatus: "verified",
          spotifyMatchReason: "Отключено пользователем (приоритет над SpotifyLibertyDB).",
          spotifyMatchManuallyConfirmed: true,
          title: entry.title,
          artist: entry.artists.join(", "),
          album: entry.album,
          version: entry.version,
          coverUrl: null,
          durationMs: entry.durationMs,
          sourceType: "https_url",
          audioUrl: entry.audioUrl,
          sources: entry.sources,
          lyrics: entry.lyrics,
          mediaKey: null,
          fileName: null,
          mimeType: null,
          inLibrary: false,
          replacementEnabled: false,
          origin: "spotify-liberty-db",
          originUrl: entry.audioUrl,
        });
      };
      acts.appendChild(disableBtn);
      rRow.appendChild(acts);
      listEl.appendChild(rRow);
    }

    body.appendChild(listEl);

    if (pages > 1) body.appendChild(navigation());
  }

  private renderLibraryTab(body: HTMLElement): void {
    const toolbar = document.createElement("div");
    toolbar.className = "sl-toolbar";

    const search = document.createElement("input");
    search.type = "search";
    search.className = "sl-input sl-input-grow";
    search.placeholder = "Поиск по личной библиотеке…";
    search.setAttribute("aria-label", search.placeholder);
    search.value = this.searchQuery;
    search.setAttribute("data-sl-focus", "search-library");
    search.oninput = () => {
      this.replacementPage = 0;
      this.searchQuery = search.value;
      this.render();
    };
    toolbar.appendChild(search);

    const sortSel = document.createElement("select");
    sortSel.className = "sl-select";
    sortSel.setAttribute("aria-label", "Сортировка библиотеки");
    for (const [val, label] of [
      ["newest", "Сначала новые"],
      ["title", "По названию"],
      ["artist", "По исполнителю"],
    ] as const) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      opt.selected = this.librarySort === val;
      sortSel.appendChild(opt);
    }
    sortSel.onchange = () => {
      this.librarySort = sortSel.value as LibrarySort;
      this.render();
    };
    toolbar.appendChild(sortSel);

    const addLocalBtn = document.createElement("button");
    addLocalBtn.type = "button";
    addLocalBtn.className = "sl-btn sl-btn-primary";
    addLocalBtn.textContent = "+ Локальный файл";
    addLocalBtn.onclick = async () => {
      const picked = await pickLocalAudioFile(false);
      if (!picked) return;
      this.store.addTrack({
        spotifyTrackId: null,
        title: picked.title,
        artist: picked.artist,
        version: "",
        coverUrl: picked.coverDataUrl,
        durationMs: null,
        sourceType: picked.sourceType,
        audioUrl: null,
        mediaKey: picked.mediaKey,
        fileName: picked.fileName,
        mimeType: picked.mimeType,
        inLibrary: true,
        replacementEnabled: false,
        origin: "manual",
        originUrl: null,
      });
      this.statusMessage = { ok: true, text: `Трек «${picked.title}» добавлен в личную библиотеку.` };
      this.render();
    };
    toolbar.appendChild(addLocalBtn);

    const addUrlBtn = document.createElement("button");
    addUrlBtn.type = "button";
    addUrlBtn.className = "sl-btn";
    addUrlBtn.textContent = "+ По HTTPS URL";
    addUrlBtn.onclick = () => {
      const d = makeEmptyDraft(true);
      d.sourceType = "https_url";
      this.draft = d;
      this.statusMessage = null;
      this.render();
    };
    toolbar.appendChild(addUrlBtn);

    const q = this.searchQuery.trim().toLowerCase();
    let list = this.store.getLibraryTracks().filter((r) => {
      if (!q) return true;
      return r.title.toLowerCase().includes(q) || r.artist.toLowerCase().includes(q);
    });

    if (this.librarySort === "title") {
      list = [...list].sort((a, b) => a.title.localeCompare(b.title, "ru"));
    } else if (this.librarySort === "artist") {
      list = [...list].sort((a, b) => a.artist.localeCompare(b.artist, "ru") || a.title.localeCompare(b.title, "ru"));
    }

    if (list.length > 0) {
      const playAllBtn = document.createElement("button");
      playAllBtn.type = "button";
      playAllBtn.className = "sl-btn";
      playAllBtn.textContent = "▶ Играть все";
      playAllBtn.onclick = () => void this.engine.playLibraryTracks(list, 0);
      toolbar.appendChild(playAllBtn);
    }

    body.appendChild(toolbar);

    if (list.length === 0) {
      const empty = document.createElement("div");
      empty.className = "sl-empty";
      empty.textContent = this.markedOnly && !q ? "Пока нет отметок. Наведите курсор на обложку и нажмите ✎." : q
        ? "В библиотеке ничего не найдено."
        : "Личная библиотека пуста. Добавьте локальный аудиофайл (MP3, FLAC, WAV, OGG) или прямую HTTPS-ссылку.";
      body.appendChild(empty);
      return;
    }

    const listEl = document.createElement("div");
    listEl.className = "sl-track-list";
    for (let i = 0; i < list.length; i++) {
      listEl.appendChild(this.renderTrackRow(list[i], "library", list, i));
    }
    body.appendChild(listEl);
  }

  private renderAppearanceTab(body: HTMLElement): void {
    const ap = this.store.getSettings().appearance;
    const p = ap.palette;
    const textContrast = computeContrastRatio(p.text, p.bg);
    const accentFg = pickReadableForeground(p.accent);
    const accentContrast = computeContrastRatio(p.accent, accentFg);

    // 1. Live Preview Card
    const previewCard = document.createElement("div");
    previewCard.className = "sl-preview-box";
    previewCard.style.background = p.surface;
    previewCard.style.color = p.text;
    previewCard.style.fontSize = `${ap.fontSizePx}px`;
    previewCard.style.fontWeight = String(ap.fontWeight);

    const prevHead = document.createElement("div");
    prevHead.style.display = "flex";
    prevHead.style.justifyContent = "space-between";
    prevHead.style.alignItems = "center";
    prevHead.style.gap = "8px";
    const prevTitle = document.createElement("strong");
    prevTitle.textContent = "Предпросмотр • SpotifyLiberty 0123456789";
    prevHead.appendChild(prevTitle);

    const contrastBadge = document.createElement("span");
    contrastBadge.className = textContrast >= 4.5 ? "sl-badge" : "sl-badge sl-badge-warn";
    contrastBadge.textContent = `Контраст текста ${textContrast}:1 ${textContrast >= 4.5 ? "AA ✓" : "⚠"} • Акцент ${accentContrast}:1`;
    prevHead.appendChild(contrastBadge);
    previewCard.appendChild(prevHead);

    const prevSub = document.createElement("div");
    prevSub.style.color = p.subtext;
    prevSub.textContent =
      "Кириллица: Съешь ещё этих мягких французских булок. English: The quick brown fox 320 kbps 44.1 kHz.";
    previewCard.appendChild(prevSub);

    const prevBtns = document.createElement("div");
    prevBtns.className = "sl-toolbar";
    const samplePrimary = document.createElement("button");
    samplePrimary.type = "button";
    samplePrimary.className = "sl-btn sl-btn-primary sl-btn-sm";
    samplePrimary.textContent = "Активная кнопка";
    prevBtns.appendChild(samplePrimary);

    const sampleDisabled = document.createElement("button");
    sampleDisabled.type = "button";
    sampleDisabled.className = "sl-btn sl-btn-sm";
    sampleDisabled.disabled = true;
    sampleDisabled.textContent = "Отключённая";
    prevBtns.appendChild(sampleDisabled);

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "sl-btn sl-btn-danger sl-btn-sm";
    resetBtn.style.marginLeft = "auto";
    resetBtn.textContent = "Сбросить оформление";
    resetBtn.onclick = () => {
      this.store.resetAppearance();
      this.statusMessage = { ok: true, text: "Оформление сброшено к значениям Spotify по умолчанию." };
      this.render();
    };
    prevBtns.appendChild(resetBtn);
    previewCard.appendChild(prevBtns);
    body.appendChild(previewCard);

    // 2. Typography Card
    const fontCard = document.createElement("div");
    fontCard.className = "sl-card";
    const fTitle = document.createElement("strong");
    fTitle.textContent = "Шрифт и типографика";
    fontCard.appendChild(fTitle);

    const fontGrid = document.createElement("div");
    fontGrid.className = "sl-form-grid";

    // Font preset selector
    const fField = document.createElement("div");
    fField.className = "sl-field";
    const fLbl = document.createElement("label");
    fLbl.className = "sl-label";
    fLbl.textContent = "Гарнитура";
    fField.appendChild(fLbl);

    const fSel = document.createElement("select");
    fSel.className = "sl-select";
    for (const fp of FONT_PRESETS) {
      const opt = document.createElement("option");
      opt.value = fp.id;
      opt.textContent = fp.label;
      opt.selected = ap.fontPreset === fp.id;
      fSel.appendChild(opt);
    }
    if (ap.customFontKey) {
      const opt = document.createElement("option");
      opt.value = "custom";
      opt.textContent = `Пользовательский: ${ap.customFontName || "файл"}`;
      opt.selected = ap.fontPreset === "custom";
      fSel.appendChild(opt);
    }
    fSel.onchange = () => {
      const nextId = fSel.value as FontPresetId;
      const meta = getPresetById(nextId);
      const validWeights = meta?.supportedWeights ?? [400, 500, 600, 700];
      const nextWeight = validWeights.includes(ap.fontWeight) ? ap.fontWeight : validWeights[0];
      this.store.updateAppearance({ fontPreset: nextId, fontWeight: nextWeight });
    };
    fField.appendChild(fSel);

    const activeFontMeta = getPresetById(ap.fontPreset);
    const fNote = document.createElement("div");
    fNote.className = "sl-hint";
    fNote.textContent =
      ap.fontPreset === "custom"
        ? `Загруженный пользовательский шрифт «${ap.customFontName || "файл"}» (хранится локально в IndexedDB).`
        : activeFontMeta?.licenseNote || "";
    fField.appendChild(fNote);
    fontGrid.appendChild(fField);

    // Font size slider
    const szField = document.createElement("div");
    szField.className = "sl-field";
    const szLbl = document.createElement("label");
    szLbl.className = "sl-label";
    szLbl.textContent = `Размер текста: ${ap.fontSizePx} px`;
    const szRange = document.createElement("input");
    szRange.type = "range";
    szRange.min = "12";
    szRange.max = "18";
    szRange.step = "1";
    szRange.value = String(ap.fontSizePx);
    szRange.onchange = () => this.store.updateAppearance({ fontSizePx: Number(szRange.value) });
    szField.appendChild(szLbl);
    szField.appendChild(szRange);
    fontGrid.appendChild(szField);

    // Font weight selector (limited to supported weights!)
    const wtField = document.createElement("div");
    wtField.className = "sl-field";
    const wtLbl = document.createElement("label");
    wtLbl.className = "sl-label";
    wtLbl.textContent = "Насыщенность (жирность)";
    const wtSel = document.createElement("select");
    wtSel.className = "sl-select";
    const supported = activeFontMeta?.supportedWeights ?? [300, 400, 500, 600, 700];
    for (const w of supported) {
      const opt = document.createElement("option");
      opt.value = String(w);
      opt.textContent =
        w === 300 ? "300 (Тонкий)" : w === 400 ? "400 (Обычный)" : w === 500 ? "500 (Средний)" : w === 600 ? "600 (Полужирный)" : "700 (Жирный)";
      opt.selected = ap.fontWeight === w;
      wtSel.appendChild(opt);
    }
    wtSel.onchange = () => this.store.updateAppearance({ fontWeight: Number(wtSel.value) });
    wtField.appendChild(wtLbl);
    wtField.appendChild(wtSel);
    fontGrid.appendChild(wtField);

    fontCard.appendChild(fontGrid);

    const fontActions = document.createElement("div");
    fontActions.className = "sl-toolbar";
    const importFontBtn = document.createElement("button");
    importFontBtn.type = "button";
    importFontBtn.className = "sl-btn sl-btn-sm";
    importFontBtn.textContent = "Импортировать свой шрифт (.woff2 / .woff / .ttf)";
    importFontBtn.onclick = async () => {
      const res = await importCustomFontFile();
      if (!res) {
        this.statusMessage = { ok: false, text: "Шрифт не выбран или формат не поддерживается (.woff2, .woff, .ttf)." };
        this.render();
        return;
      }
      this.store.updateAppearance({
        fontPreset: "custom",
        customFontKey: res.key,
        customFontName: res.name,
      });
      this.statusMessage = { ok: true, text: `Пользовательский шрифт «${res.name}» подключён.` };
      this.render();
    };
    fontActions.appendChild(importFontBtn);
    fontCard.appendChild(fontActions);
    body.appendChild(fontCard);

    // Interface style of the Spotify shell
    const styleCard = document.createElement("div");
    styleCard.className = "sl-card";
    const sTitle = document.createElement("strong");
    sTitle.textContent = "Интерфейс Spotify";
    const styleRow = document.createElement("div");
    styleRow.className = "sl-toolbar";
    for (const [id, label] of [["classic", "Классика Spotify"], ["expressive", "Material 3 Expressive"]] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = ap.interfaceStyle === id ? "sl-btn sl-btn-primary sl-btn-sm" : "sl-btn sl-btn-sm";
      b.setAttribute("aria-pressed", String(ap.interfaceStyle === id));
      b.textContent = label;
      b.onclick = () => this.store.updateAppearance({ interfaceStyle: id });
      styleRow.appendChild(b);
    }
    styleCard.append(sTitle, styleRow);
    body.prepend(styleCard);

    // 3. Themes & Accent Color Card
    const themeCard = document.createElement("div");
    themeCard.className = "sl-card";
    const tTitle = document.createElement("strong");
    tTitle.textContent = "Тема и акцентный цвет";
    themeCard.appendChild(tTitle);

    const presetRow = document.createElement("div");
    presetRow.className = "sl-toolbar";
    for (const tp of THEME_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = ap.themePreset === tp.id ? "sl-btn sl-btn-primary sl-btn-sm" : "sl-btn sl-btn-sm";
      b.setAttribute("aria-pressed", String(ap.themePreset === tp.id));
      b.textContent = tp.label;
      b.onclick = () => {
        this.store.updateAppearance({
          themePreset: tp.id,
          palette: { ...tp.palette },
          // The holiday theme brings snow along and takes it away again.
          ...(tp.id === "new-year"
            ? { snow: { ...ap.snow, enabled: true } }
            : ap.themePreset === "new-year"
              ? { snow: { ...ap.snow, enabled: false } }
              : {}),
        });
      };
      presetRow.appendChild(b);
    }
    themeCard.appendChild(presetRow);

    // Quick accent swatches
    const swatchRow = document.createElement("div");
    swatchRow.className = "sl-toolbar";
    const swLbl = document.createElement("span");
    swLbl.className = "sl-label";
    swLbl.textContent = "Быстрый акцент:";
    swatchRow.appendChild(swLbl);
    for (const hex of ACCENT_SWATCHES) {
      const sw = document.createElement("button");
      sw.type = "button";
      sw.className = "sl-swatch";
      sw.style.background = hex;
      sw.setAttribute("aria-label", `Акцент ${hex}`);
      sw.setAttribute("aria-pressed", String(p.accent.toLowerCase() === hex.toLowerCase()));
      sw.onclick = () => {
        this.store.updateAppearance({ themePreset: "custom", palette: { ...p, accent: hex } });
      };
      swatchRow.appendChild(sw);
    }
    themeCard.appendChild(swatchRow);

    // 5 custom color pickers + HEX inputs
    const colorGrid = document.createElement("div");
    colorGrid.className = "sl-form-grid";
    const colorDefs: Array<{ key: keyof typeof p; label: string }> = [
      { key: "bg", label: "Фон" },
      { key: "surface", label: "Фон панелей" },
      { key: "text", label: "Основной текст" },
      { key: "subtext", label: "Вторичный текст" },
      { key: "accent", label: "Акцентный цвет" },
    ];
    for (const cd of colorDefs) {
      const field = document.createElement("div");
      field.className = "sl-field";
      const lbl = document.createElement("label");
      lbl.className = "sl-label";
      lbl.textContent = cd.label;
      const row = document.createElement("div");
      row.className = "sl-toolbar";

      const picker = document.createElement("input");
      picker.type = "color";
      picker.value = p[cd.key];
      picker.style.width = "36px";
      picker.style.height = "34px";
      picker.style.border = "none";
      picker.style.background = "transparent";
      picker.onchange = () => {
        this.store.updateAppearance({
          themePreset: "custom",
          palette: { ...p, [cd.key]: picker.value },
        });
      };

      const hexInput = document.createElement("input");
      hexInput.className = "sl-input sl-input-grow";
      hexInput.value = p[cd.key];
      hexInput.maxLength = 7;
      hexInput.setAttribute("aria-label", `${cd.label} (HEX)`);
      hexInput.onchange = () => {
        const val = hexInput.value.trim();
        if (isValidHexColor(val)) {
          this.store.updateAppearance({
            themePreset: "custom",
            palette: { ...p, [cd.key]: val },
          });
        } else {
          hexInput.value = p[cd.key];
        }
      };

      row.appendChild(picker);
      row.appendChild(hexInput);
      field.appendChild(lbl);
      field.appendChild(row);
      colorGrid.appendChild(field);
    }
    themeCard.appendChild(colorGrid);
    body.appendChild(themeCard);

    // 4. Snow & Visual Effects Card
    const fxCard = document.createElement("div");
    fxCard.className = "sl-card";
    const fxTitle = document.createElement("strong");
    fxTitle.textContent = "Снег и визуальные эффекты";
    fxCard.appendChild(fxTitle);

    const addFxToggle = (label: string, checked: boolean, onChange: (v: boolean) => void) => {
      const lbl = document.createElement("label");
      lbl.className = "sl-switch-label";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = checked;
      cb.onchange = () => onChange(cb.checked);
      lbl.appendChild(cb);
      lbl.appendChild(document.createTextNode(label));
      fxCard.appendChild(lbl);
    };

    addFxToggle("Падающий снег (пропускает клики и прокрутку, пауза при скрытом окне)", ap.snow.enabled, (v) =>
      this.store.updateAppearance({ snow: { ...ap.snow, enabled: v } })
    );
    addFxToggle("Плавные переходы интерфейса", ap.smoothTransitions, (v) =>
      this.store.updateAppearance({ smoothTransitions: v })
    );
    addFxToggle("Размытие фона (backdrop blur)", ap.backdropBlur, (v) =>
      this.store.updateAppearance({ backdropBlur: v })
    );
    addFxToggle("Отключить все эффекты (минимальная нагрузка, учитывает prefers-reduced-motion)", ap.disableAllEffects, (v) =>
      this.store.updateAppearance({ disableAllEffects: v })
    );

    if (ap.snow.enabled && !ap.disableAllEffects) {
      const snowGrid = document.createElement("div");
      snowGrid.className = "sl-form-grid";

      const addSlider = (label: string, min: number, max: number, step: number, val: number, onChange: (n: number) => void) => {
        const f = document.createElement("div");
        f.className = "sl-field";
        const l = document.createElement("label");
        l.className = "sl-label";
        l.textContent = label;
        const r = document.createElement("input");
        r.type = "range";
        r.min = String(min);
        r.max = String(max);
        r.step = String(step);
        r.value = String(val);
        r.onchange = () => onChange(Number(r.value));
        f.appendChild(l);
        f.appendChild(r);
        snowGrid.appendChild(f);
      };

      addSlider(`Интенсивность: ${ap.snow.intensity}`, 10, 150, 5, ap.snow.intensity, (v) =>
        this.store.updateAppearance({ snow: { ...ap.snow, intensity: v } })
      );
      addSlider(`Скорость: ${ap.snow.speed.toFixed(1)}x`, 0.3, 3.0, 0.1, ap.snow.speed, (v) =>
        this.store.updateAppearance({ snow: { ...ap.snow, speed: v } })
      );
      addSlider(`Размер снежинок: ${ap.snow.size.toFixed(1)} px`, 1.5, 7.0, 0.5, ap.snow.size, (v) =>
        this.store.updateAppearance({ snow: { ...ap.snow, size: v } })
      );
      addSlider(`Прозрачность: ${Math.round(ap.snow.opacity * 100)}%`, 0.1, 1.0, 0.05, ap.snow.opacity, (v) =>
        this.store.updateAppearance({ snow: { ...ap.snow, opacity: v } })
      );
      fxCard.appendChild(snowGrid);
    }

    body.appendChild(fxCard);
  }

  private renderTrackRow(
    rec: LibertyTrackRecord,
    context: "replacements" | "library",
    libraryList?: LibertyTrackRecord[],
    libraryIndex?: number
  ): HTMLElement {
    const wrapper = document.createElement("div");
    wrapper.style.display = "flex";
    wrapper.style.flexDirection = "column";
    wrapper.style.gap = "6px";

    const engState = this.engine.getState();
    const isActive = engState.activeRecord?.id === rec.id && engState.mode !== "idle";

    const row = document.createElement("div");
    row.className = isActive ? "sl-track-row sl-active-row" : "sl-track-row";

    row.appendChild(trackCover(rec.spotifyTrackId, rec.title, rec.coverUrl));

    const info = document.createElement("div");
    info.className = "sl-track-info";

    const title = document.createElement("div");
    title.className = "sl-track-title";
    title.textContent = rec.title + (rec.version && !["Оригинал", "YM Liberty"].includes(rec.version) ? ` (${rec.version})` : "");
    info.appendChild(title);

    const sub = document.createElement("div");
    sub.className = "sl-track-sub";
    sub.textContent = rec.artist || "Исполнитель не указан";
    info.appendChild(sub);

    const meta = document.createElement("div");
    meta.className = "sl-track-meta";

    const srcBadge = document.createElement("span");
    srcBadge.className = "sl-badge sl-badge-muted";
    srcBadge.textContent =
      rec.sourceType === "https_url"
        ? rec.sources[0]?.label || "HTTPS"
        : rec.sourceType === "local_handle"
          ? `Файл: ${rec.fileName || "диск"}`
          : `Копия: ${rec.fileName || "база"}`;
    if (rec.sourceType !== "https_url" || rec.sources[0]?.confirmed) meta.appendChild(srcBadge);

    if (context === "replacements" || rec.spotifyTrackId) {
      const st = statusLabel(rec.spotifyMatchStatus);
      const stBadge = document.createElement("span");
      stBadge.className = st.cls;
      stBadge.textContent = st.text;
      if (rec.spotifyMatchReason) stBadge.title = rec.spotifyMatchReason;
      meta.appendChild(stBadge);
    }

    if (rec.spotifyTrackId) {
      title.title = rec.spotifyUri || rec.spotifyTrackId;
    }

    info.appendChild(meta);

    if (rec.spotifyMatchReason && rec.spotifyMatchStatus !== "verified" && context === "replacements") {
      const reasonEl = document.createElement("div");
      reasonEl.className = "sl-hint";
      reasonEl.textContent = rec.spotifyMatchReason;
      info.appendChild(reasonEl);
    }

    row.appendChild(info);

    const actions = document.createElement("div");
    actions.className = "sl-track-actions";

    const playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.className = isActive && engState.isPlaying ? "sl-btn sl-btn-primary sl-btn-sm" : "sl-btn sl-btn-sm";
    playBtn.textContent = isActive && engState.isPlaying ? "⏸" : "▶";
    playBtn.setAttribute("aria-label", `Воспроизвести ${rec.title}`);
    playBtn.onclick = () => {
      if (isActive) {
        this.engine.togglePlay();
      } else if (context === "library" && libraryList && typeof libraryIndex === "number") {
        void this.engine.playLibraryTracks(libraryList, libraryIndex);
      } else {
        void this.engine.playLibraryTracks([rec], 0);
      }
    };
    actions.appendChild(playBtn);

    if (rec.spotifyTrackId) {
      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = rec.replacementEnabled ? "sl-btn sl-btn-primary sl-btn-sm" : "sl-btn sl-btn-sm";
      toggleBtn.textContent = rec.replacementEnabled ? "Вкл" : "Выкл";
      toggleBtn.onclick = () => {
        this.store.updateTrack(rec.id, { replacementEnabled: !rec.replacementEnabled });
      };
      actions.appendChild(toggleBtn);
    }

    if (context === "replacements") {
      const recheckBtn = document.createElement("button");
      recheckBtn.type = "button";
      recheckBtn.className = "sl-btn sl-btn-sm";
      recheckBtn.disabled = this.busy;
      recheckBtn.textContent = "Проверить ID";
      recheckBtn.onclick = () => void this.recheckRecord(rec.id);
      actions.appendChild(recheckBtn);
    } else if (!rec.spotifyTrackId) {
      const bindBtn = document.createElement("button");
      bindBtn.type = "button";
      bindBtn.className = "sl-btn sl-btn-sm";
      bindBtn.textContent = "Назначить заменой";
      bindBtn.onclick = () => {
        const d = recordToDraft(rec);
        const snap = readSpicetifyTrackSnapshot();
        if (snap?.uri && parseSpotifyTrackInput(snap.uri)) {
          d.spotifyInput = snap.uri;
          d.replacementEnabled = true;
        }
        this.draft = d;
        this.statusMessage = null;
        this.render();
      };
      actions.appendChild(bindBtn);
    }

    const checkBtn = document.createElement("button");
    checkBtn.type = "button";
    checkBtn.className = "sl-btn sl-btn-sm";
    checkBtn.textContent = "Источник";
    checkBtn.onclick = async () => {
      checkBtn.disabled = true;
      checkBtn.textContent = "…";
      const res = await checkRecordSource(rec);
      this.statusMessage = { ok: res.ok, text: `${rec.title}: ${res.message}` };
      this.render();
    };
    actions.appendChild(checkBtn);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "sl-btn sl-btn-sm";
    editBtn.textContent = "Изм.";
    editBtn.onclick = () => {
      this.draft = recordToDraft(rec);
      this.statusMessage = null;
      this.render();
    };
    actions.appendChild(editBtn);

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "sl-btn sl-btn-danger sl-btn-sm";
    delBtn.textContent = "Удалить";
    delBtn.onclick = async () => {
      if (isActive) this.engine.stopToIdle();
      await this.store.deleteTrack(rec.id);
      this.statusMessage = {
        ok: true,
        text: `Запись «${rec.title}» удалена из LibertyDB (исходный файл на диске сохранён).`,
      };
      this.render();
    };
    actions.appendChild(delBtn);

    row.appendChild(actions);
    wrapper.appendChild(row);

    if (
      context === "replacements" &&
      (rec.spotifyMatchStatus === "ambiguous" || rec.spotifyMatchStatus === "mismatch") &&
      rec.spotifyMatchCandidates.length > 0
    ) {
      const candCard = document.createElement("div");
      candCard.className = "sl-card";
      candCard.style.marginLeft = "20px";
      const hdr = document.createElement("div");
      hdr.className = "sl-hint";
      hdr.textContent = "Кандидаты в Spotify — выберите подходящий трек для подтверждения:";
      candCard.appendChild(hdr);

      for (const c of rec.spotifyMatchCandidates.slice(0, 4)) {
        const cRow = document.createElement("div");
        cRow.className = "sl-toolbar";
        const cText = document.createElement("span");
        cText.style.flex = "1";
        cText.style.fontSize = "12px";
        const expTag = c.track.explicit === true ? " [E]" : c.track.explicit === false ? " [без отметки E]" : "";
        cText.textContent = `${c.track.artists.join(", ")} — ${c.track.title}${expTag} (${formatDurationMs(c.track.durationMs)}) • ${Math.round(c.score * 100)}% • ${c.reason}`;
        cRow.appendChild(cText);

        const pickBtn = document.createElement("button");
        pickBtn.type = "button";
        pickBtn.className = "sl-btn sl-btn-primary sl-btn-sm";
        pickBtn.textContent = "Подтвердить";
        pickBtn.onclick = () => {
          this.store.bindSpotifyId(rec.id, c.track.id, true, c.track);
          this.statusMessage = {
            ok: true,
            text: `Подтверждён Spotify ID ${c.track.id} (${c.track.artists.join(", ")} — ${c.track.title}).`,
          };
          const freshSnap = readSpicetifyTrackSnapshot();
          if (freshSnap && !freshSnap.isPaused) void this.engine.onSpotifySongChange(freshSnap);
          this.render();
        };
        cRow.appendChild(pickBtn);
        candCard.appendChild(cRow);
      }

      wrapper.appendChild(candCard);
    }

    return wrapper;
  }

  private renderForm(draft: FormDraft): HTMLElement {
    const card = document.createElement("div");
    card.className = "sl-card";

    const heading = document.createElement("div");
    heading.style.display = "flex";
    heading.style.justifyContent = "space-between";
    heading.style.alignItems = "center";
    const h3 = document.createElement("strong");
    h3.textContent = draft.editingId ? "Редактирование записи LibertyDB" : "Новая запись LibertyDB";
    heading.appendChild(h3);

    const cancelTop = document.createElement("button");
    cancelTop.type = "button";
    cancelTop.className = "sl-btn sl-btn-sm";
    cancelTop.textContent = "Назад";
    cancelTop.onclick = () => {
      this.draft = null;
      this.statusMessage = null;
      this.render();
    };
    heading.appendChild(cancelTop);
    card.appendChild(heading);

    const grid = document.createElement("div");
    grid.className = "sl-form-grid";

    const spField = document.createElement("div");
    spField.className = "sl-field";
    const spLabel = document.createElement("label");
    spLabel.className = "sl-label";
    spLabel.textContent = "Spotify Track ID / URI / ссылка";
    spField.appendChild(spLabel);

    const spRow = document.createElement("div");
    spRow.className = "sl-toolbar";
    const spInput = document.createElement("input");
    spInput.className = "sl-input sl-input-grow";
    spInput.placeholder = "spotify:track:... или https://open.spotify.com/track/...";
    spInput.value = draft.spotifyInput;
    spInput.oninput = () => {
      draft.spotifyInput = spInput.value;
      if (parseSpotifyTrackInput(spInput.value)) {
        draft.replacementEnabled = true;
      }
    };
    spRow.appendChild(spInput);
    if (this.store.getSettings().remoteLibertyDbUrl === DEFAULT_SETTINGS.remoteLibertyDbUrl) {
      spInput.placeholder = "Spotify ID, URI, ссылка или числовой ID Яндекса";
      const convert = document.createElement("button");
      convert.className = "sl-btn sl-btn-sm";
      convert.type = "button";
      convert.textContent = "Найти Spotify ID";
      convert.onclick = async () => {
        const key = draft.spotifyInput.trim();
        const row = this.store.catalog.rows.get(key);
        if (!row) {
          this.statusMessage = { ok: false, text: "Укажите числовой ID из загруженного каталога F_ckCensor." };
          this.render();
          return;
        }
        convert.disabled = true;
        try {
          const id = await searchSpotifyId(row, this.spotifyCatalog);
          if (id && this.store.catalog.rows.get(key) === row) this.store.catalog.indexMatch(row);
          if (this.draft !== draft || draft.spotifyInput.trim() !== key) return;
          if (id) {
            draft.spotifyInput = id;
            draft.title ||= row.title;
            draft.artist ||= row.artists.join(", ");
            draft.replacementEnabled = !this.store.getTracks().some(t => t.spotifyTrackId === id);
          }
          this.statusMessage = { ok: !!id, text: id ? "Проверьте привязку перед сохранением · " + id
            : row.editions ? "Несколько изданий. Найдите этот ID в каталоге и выберите издание." : "Однозначное совпадение не найдено." };
        } catch {
          this.statusMessage = { ok: false, text: "Ошибка поиска Spotify." };
        } finally {
          if (this.draft === draft) this.render();
        }
      };
      spRow.append(convert);
    }

    const useCurBtn = document.createElement("button");
    useCurBtn.type = "button";
    useCurBtn.className = "sl-btn sl-btn-sm";
    useCurBtn.textContent = "Текущий";
    useCurBtn.onclick = () => {
      const snap = readSpicetifyTrackSnapshot();
      if (!snap?.uri || !parseSpotifyTrackInput(snap.uri)) {
        this.statusMessage = { ok: false, text: "Сейчас в Spotify не выбран обычный трек." };
        this.render();
        return;
      }
      draft.spotifyInput = snap.uri;
      if (!draft.title) draft.title = snap.title;
      if (!draft.artist) draft.artist = snap.artist;
      draft.replacementEnabled = true;
      this.render();
    };
    spRow.appendChild(useCurBtn);
    spField.appendChild(spRow);
    grid.appendChild(spField);

    grid.appendChild(this.makeTextField("Название *", draft.title, "Название песни", (v) => (draft.title = v)));
    grid.appendChild(this.makeTextField("Исполнитель", draft.artist, "Имя исполнителя", (v) => (draft.artist = v)));
    grid.appendChild(this.makeTextField("Альбом", draft.album, "Необязательно", (v) => (draft.album = v)));
    grid.appendChild(
      this.makeTextField("Версия записи", draft.version, "Оригинал, Remix, Live, Remaster…", (v) => (draft.version = v))
    );
    grid.appendChild(this.makeTextField("Обложка (HTTPS URL)", draft.coverUrl, "https://…", (v) => (draft.coverUrl = v)));
    grid.appendChild(
      this.makeTextField("Ссылка на текст (.lrc / .json, необязательно)", draft.lyricsUrl, "https://…/track.lrc", (v) => (draft.lyricsUrl = v))
    );
    grid.appendChild(
      this.makeTextField("Смещение текста (мс)", draft.lyricsOffsetMs, "0", (v) => (draft.lyricsOffsetMs = v))
    );

    card.appendChild(grid);

    const srcCard = document.createElement("div");
    srcCard.className = "sl-field";
    const srcLabel = document.createElement("span");
    srcLabel.className = "sl-label";
    srcLabel.textContent = "Источник аудио";
    srcCard.appendChild(srcLabel);

    const srcRow = document.createElement("div");
    srcRow.className = "sl-toolbar";

    const modeSelect = document.createElement("select");
    modeSelect.className = "sl-select";
    modeSelect.setAttribute("aria-label", "Тип источника аудио");
    for (const [val, label] of [
      ["local_handle", "Локальный файл (ссылка на диск)"],
      ["local_blob", "Локальный файл (копия в базе)"],
      ["https_url", "Прямой HTTPS URL"],
    ] as const) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      opt.selected = draft.sourceType === val;
      modeSelect.appendChild(opt);
    }
    modeSelect.onchange = () => {
      draft.sourceType = modeSelect.value as AudioSourceType;
      this.render();
    };
    srcRow.appendChild(modeSelect);

    if (draft.sourceType === "https_url") {
      const urlInput = document.createElement("input");
      urlInput.className = "sl-input sl-input-grow";
      urlInput.placeholder = "https://example.com/track.mp3";
      urlInput.value = draft.audioUrl;
      urlInput.oninput = () => (draft.audioUrl = urlInput.value);
      srcRow.appendChild(urlInput);
    } else {
      const pickBtn = document.createElement("button");
      pickBtn.type = "button";
      pickBtn.className = "sl-btn";
      pickBtn.textContent = draft.fileName ? `Файл: ${draft.fileName} (выбрать другой)` : "Выбрать аудиофайл…";
      pickBtn.onclick = async () => {
        const picked = await pickLocalAudioFile(draft.sourceType === "local_blob");
        if (!picked) return;
        draft.sourceType = picked.sourceType;
        draft.mediaKey = picked.mediaKey;
        draft.fileName = picked.fileName;
        draft.mimeType = picked.mimeType;
        if (!draft.title) draft.title = picked.title;
        if (!draft.artist) draft.artist = picked.artist;
        if (!draft.coverUrl && picked.coverDataUrl) draft.coverUrl = picked.coverDataUrl;
        this.render();
      };
      srcRow.appendChild(pickBtn);
    }

    srcCard.appendChild(srcRow);
    card.appendChild(srcCard);

    const flags = document.createElement("div");
    flags.className = "sl-toolbar";

    const libLabel = document.createElement("label");
    libLabel.className = "sl-switch-label";
    const libCb = document.createElement("input");
    libCb.type = "checkbox";
    libCb.checked = draft.inLibrary;
    libCb.onchange = () => (draft.inLibrary = libCb.checked);
    libLabel.appendChild(libCb);
    libLabel.appendChild(document.createTextNode("Показывать в «Личной библиотеке»"));
    flags.appendChild(libLabel);

    const repLabel = document.createElement("label");
    repLabel.className = "sl-switch-label";
    const repCb = document.createElement("input");
    repCb.type = "checkbox";
    repCb.checked = draft.replacementEnabled;
    repCb.onchange = () => (draft.replacementEnabled = repCb.checked);
    repLabel.appendChild(repCb);
    repLabel.appendChild(document.createTextNode("Включить автозамену для трека Spotify"));
    flags.appendChild(repLabel);
    card.appendChild(flags);

    const footer = document.createElement("div");
    footer.className = "sl-toolbar";

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "sl-btn sl-btn-primary";
    saveBtn.textContent = "Сохранить";
    saveBtn.onclick = () => this.saveDraft(draft);
    footer.appendChild(saveBtn);

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "sl-btn";
    cancelBtn.textContent = "Отмена";
    cancelBtn.onclick = () => {
      this.draft = null;
      this.statusMessage = null;
      this.render();
    };
    footer.appendChild(cancelBtn);

    card.appendChild(footer);
    return card;
  }

  private makeTextField(label: string, value: string, placeholder: string, onChange: (v: string) => void): HTMLElement {
    const field = document.createElement("div");
    field.className = "sl-field";
    const lbl = document.createElement("label");
    lbl.className = "sl-label";
    lbl.textContent = label;
    const input = document.createElement("input");
    input.className = "sl-input";
    input.value = value;
    input.placeholder = placeholder;
    input.oninput = () => onChange(input.value);
    field.appendChild(lbl);
    field.appendChild(input);
    return field;
  }

  private saveDraft(draft: FormDraft): void {
    const title = draft.title.trim();
    if (!title) {
      this.statusMessage = { ok: false, text: "Укажите название песни." };
      this.render();
      return;
    }

    let spotifyTrackId: string | null = null;
    if (draft.spotifyInput.trim()) {
      if (isYandexTrackId(draft.spotifyInput.trim())) {
        this.statusMessage = {
          ok: false,
          text: "Сначала сопоставьте числовой ID с треком Spotify или укажите ссылку Spotify.",
        };
        this.render();
        return;
      }
      const parsed = parseSpotifyTrackInput(draft.spotifyInput);
      if (!parsed) {
        this.statusMessage = { ok: false, text: "Некорректный Spotify URI, ID или ссылка на трек." };
        this.render();
        return;
      }
      spotifyTrackId = parsed.id;
    }

    let audioUrl: string | null = null;
    if (draft.sourceType === "https_url") {
      const check = validateHttpsAudioUrl(draft.audioUrl);
      if (!check.valid || !check.normalized) {
        this.statusMessage = { ok: false, text: check.error || "Некорректная HTTPS-ссылка." };
        this.render();
        return;
      }
      audioUrl = check.normalized;
    } else if (!draft.mediaKey) {
      this.statusMessage = { ok: false, text: "Выберите локальный аудиофайл." };
      this.render();
      return;
    }

    const coverCheck = validateCoverUrl(draft.coverUrl);
    if (!coverCheck.valid) {
      this.statusMessage = { ok: false, text: coverCheck.error || "Некорректная ссылка на обложку." };
      this.render();
      return;
    }

    let lyrics: LyricsSourceConfig | null = null;
    if (draft.lyricsUrl.trim()) {
      const lCheck = validateHttpsAudioUrl(draft.lyricsUrl);
      if (!lCheck.valid || !lCheck.normalized) {
        this.statusMessage = { ok: false, text: "Ссылка на текст должна использовать HTTPS." };
        this.render();
        return;
      }
      lyrics = {
        url: lCheck.normalized,
        format: draft.lyricsFormat,
        offsetMs: Number(draft.lyricsOffsetMs) || 0,
      };
    }

    const payload = {
      spotifyTrackId,
      spotifyMatchStatus: "unverified" as const,
      spotifyMatchManuallyConfirmed: Boolean(spotifyTrackId),
      title,
      artist: draft.artist.trim(),
      album: draft.album.trim() || null,
      version: draft.version.trim(),
      isrc: draft.isrc.trim() || null,
      coverUrl: coverCheck.normalized,
      durationMs: null,
      sourceType: draft.sourceType,
      audioUrl,
      lyrics,
      mediaKey: draft.sourceType === "https_url" ? null : draft.mediaKey,
      fileName: draft.sourceType === "https_url" ? null : draft.fileName,
      mimeType: draft.sourceType === "https_url" ? null : draft.mimeType,
      inLibrary: draft.inLibrary || !spotifyTrackId,
      replacementEnabled: Boolean(spotifyTrackId && draft.replacementEnabled),
      origin: draft.origin,
      originUrl: draft.originUrl || audioUrl,
    };

    let savedId: string;
    if (draft.editingId) {
      this.store.updateTrack(draft.editingId, payload);
      savedId = draft.editingId;
      this.statusMessage = { ok: true, text: `Запись «${title}» обновлена.` };
    } else {
      const created = this.store.addTrack(payload);
      savedId = created.id;
      this.statusMessage = { ok: true, text: `Запись «${title}» добавлена в LibertyDB.` };
    }

    this.draft = null;
    this.render();

    if (spotifyTrackId && payload.replacementEnabled) {
      const snap = readSpicetifyTrackSnapshot();
      if (snap && !snap.isPaused && parseSpotifyTrackInput(snap.uri)?.id === spotifyTrackId) {
        void this.engine.onSpotifySongChange(snap);
      }
      void this.recheckRecord(savedId);
    }
  }

  private renderImportExportTab(body: HTMLElement): void {
    const dbCard = document.createElement("div");
    dbCard.className = "sl-card";
    const dbTitle = document.createElement("strong");
    dbTitle.textContent = "Резервная копия LibertyDB (версионированный JSON v3, только Spotify Track ID)";
    dbCard.appendChild(dbTitle);

    const dbHint = document.createElement("div");
    dbHint.className = "sl-hint";
    dbHint.textContent =
      "Экспорт содержит ваши пользовательские записи, личную библиотеку и настройки оформления без сторонних ID и без секретов. Старые файлы v1/v2 мигрируются автоматически.";
    dbCard.appendChild(dbHint);

    const dbRow = document.createElement("div");
    dbRow.className = "sl-toolbar";

    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "sl-btn sl-btn-primary";
    exportBtn.textContent = "Экспортировать LibertyDB (.json)";
    exportBtn.onclick = () => {
      const snapshot = this.store.exportSnapshot();
      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `liberty-db-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.statusMessage = { ok: true, text: `Экспортировано записей: ${snapshot.tracks.length}.` };
      this.render();
    };
    dbRow.appendChild(exportBtn);

    const importBtn = document.createElement("button");
    importBtn.type = "button";
    importBtn.className = "sl-btn";
    importBtn.textContent = "Импортировать LibertyDB (.json)";
    importBtn.onclick = () =>
      this.pickJsonFile((raw) => {
        const summary = this.store.importSnapshot(raw);
        const errPart = summary.errors.length ? ` Ошибки: ${summary.errors.slice(0, 3).join("; ")}` : "";
        this.statusMessage = {
          ok: summary.errors.length === 0 || summary.added > 0 || summary.updated > 0,
          text: `Импорт LibertyDB: добавлено ${summary.added}, обновлено ${summary.updated}, пропущено ${summary.skipped}, мигрировано ${summary.migrated}, ошибок ${summary.invalid}.${errPart}`,
        };
        this.render();
      });
    dbRow.appendChild(importBtn);
    dbCard.appendChild(dbRow);
    body.appendChild(dbCard);

    const remoteCard = document.createElement("div");
    remoteCard.className = "sl-card";
    const remoteTitle = document.createElement("strong");
    remoteTitle.textContent = "Каталог замен";
    remoteCard.appendChild(remoteTitle);
    const remoteHint = document.createElement("div");
    remoteHint.className = "sl-hint";
    remoteHint.textContent =
      "По умолчанию обновляется только F_ckCensor. Для новых замен выберите локальный файл и проверьте Spotify ID. Автозамена и список сохранённых замен ограничены треками F_ckCensor. Для конвертации сторонних каталогов используется отдельный скрипт scripts/convert-ym-db.mjs.";
    remoteCard.appendChild(remoteHint);
    body.appendChild(remoteCard);
  }

  private pickJsonFile(onLoaded: (raw: unknown) => void): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.style.display = "none";
    document.body.appendChild(input);
    input.onchange = async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      try {
        if (file.size > 16 * 1024 * 1024) throw new Error("Максимум 16 МБ");
        const text = await file.text();
        onLoaded(JSON.parse(text));
      } catch {
        this.statusMessage = { ok: false, text: "Не удалось разобрать JSON-файл." };
        this.render();
      }
    };
    input.click();
  }

  private renderSettingsTab(body: HTMLElement): void {
    const settings = this.store.getSettings();
    const engState = this.engine.getState();

    // Playback & Audio Quality card
    const card = document.createElement("div");
    card.className = "sl-card";

    const addToggle = (label: string, checked: boolean, onChange: (v: boolean) => void) => {
      const lbl = document.createElement("label");
      lbl.className = "sl-switch-label";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = checked;
      cb.onchange = () => onChange(cb.checked);
      lbl.appendChild(cb);
      lbl.appendChild(document.createTextNode(label));
      card.appendChild(lbl);
    };

    addToggle("Включить автоматическую замену треков", settings.globalReplacementsEnabled, (v) =>
      this.store.updateSettings({ globalReplacementsEnabled: v })
    );
    addToggle("Восстанавливать штатный трек Spotify при ошибке источника", settings.fallbackToSpotifyOnError, (v) =>
      this.store.updateSettings({ fallbackToSpotifyOnError: v })
    );
    addToggle("Показывать индикатор активной замены в штатном плеере Spotify", settings.showActiveIndicator, (v) =>
      this.store.updateSettings({ showActiveIndicator: v })
    );
    addToggle("Синхронизировать текст песни в штатном разделе Spotify", settings.enableSyncedLyrics, (v) =>
      this.store.updateSettings({ enableSyncedLyrics: v })
    );
    addToggle("Обновлять каталог при запуске", settings.autoRefreshRemoteDb, (v) =>
      this.store.updateSettings({ autoRefreshRemoteDb: v })
    );

    // Preferred audio quality selector
    const qField = document.createElement("div");
    qField.className = "sl-field";
    const qLbl = document.createElement("label");
    qLbl.className = "sl-label";
    qLbl.textContent = "Предпочтительное качество аудио по умолчанию";
    const qSel = document.createElement("select");
    qSel.className = "sl-select";
    for (const key of ["auto", "lossless", "high", "standard", "low"] as AudioQualityPreference[]) {
      const opt = document.createElement("option");
      opt.value = key;
      opt.textContent = QUALITY_LABELS[key];
      opt.selected = settings.preferredAudioQuality === key;
      qSel.appendChild(opt);
    }
    qSel.onchange = () => {
      const pref = qSel.value as AudioQualityPreference;
      this.store.updateSettings({ preferredAudioQuality: pref });
      if (this.engine.getState().mode !== "idle") {
        void this.engine.switchQuality(pref);
      }
    };
    qField.appendChild(qLbl);
    qField.appendChild(qSel);

    const qNote = document.createElement("div");
    qNote.className = "sl-hint";
    qNote.textContent = engState.activeQuality
      ? `Текущий источник: ${engState.activeQuality.variant.label} (${engState.activeQuality.reason})`
      : "Если у трека доступно несколько источников разного качества, выбирается соответствующий вариант; при одном файле отображаются его реальные параметры.";
    qField.appendChild(qNote);
    card.appendChild(qField);

    // Lyrics offset slider
    const offField = document.createElement("div");
    offField.className = "sl-field";
    const offLbl = document.createElement("label");
    offLbl.className = "sl-label";
    offLbl.textContent = `Смещение синхронизации текста: ${settings.lyricsOffsetMs > 0 ? "+" : ""}${settings.lyricsOffsetMs} мс`;
    const offRange = document.createElement("input");
    offRange.type = "range";
    offRange.min = "-3000";
    offRange.max = "3000";
    offRange.step = "100";
    offRange.value = String(settings.lyricsOffsetMs);
    offRange.onchange = () => this.store.updateSettings({ lyricsOffsetMs: Number(offRange.value) });
    offField.appendChild(offLbl);
    offField.appendChild(offRange);
    card.appendChild(offField);

    const remoteSyncRow = document.createElement("div");
    remoteSyncRow.className = "sl-row";
    remoteSyncRow.style.marginTop = "8px";
    const remoteMetaText = document.createElement("div");
    remoteMetaText.className = "sl-hint";
    remoteMetaText.style.flex = "1";
    remoteMetaText.textContent = `F_ckCensor · ${this.store.catalog.rows.size} записей`;
    remoteSyncRow.appendChild(remoteMetaText);

    const refreshSettingsBtn = document.createElement("button");
    refreshSettingsBtn.type = "button";
    refreshSettingsBtn.className = "sl-btn sl-btn-primary";
    refreshSettingsBtn.textContent = "Обновить каталог";
    refreshSettingsBtn.disabled = this.busy;
    refreshSettingsBtn.onclick = async () => {
      this.busy = true;
      this.statusMessage = { ok: true, text: "Обновление каталога…" };
      this.render();
      try {
        const res = await this.store.refreshRemoteDb(true);
        this.statusMessage = { ok: res.ok, text: res.message };
      } finally {
        this.busy = false;
        this.render();
      }
    };
    remoteSyncRow.appendChild(refreshSettingsBtn);
    card.appendChild(remoteSyncRow);
    body.appendChild(card);

    const infoCard = document.createElement("div");
    infoCard.className = "sl-card";
    infoCard.innerHTML = `
      <strong>Интеграция со штатным плеером, текстом и базой</strong>
      <div class="sl-hint">
        • Управление (Play/Pause, пробел, прогресс и перемотка, громкость, Next/Prev, повтор, очередь) и синхронизированный текст работают в штатном интерфейсе Spotify.<br/>
        • Совпадение ID не подтверждает отсутствие цензуры. Пользовательские записи имеют приоритет над удалённой базой SpotifyLibertyDB.
      </div>
    `;
    body.appendChild(infoCard);
  }
}
