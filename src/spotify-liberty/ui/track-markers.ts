import type { LibertyDbStore } from "../../liberty-db/store";
import { parseSpotifyTrackInput } from "../../liberty-db/parser";

/** Spotify recycles rows while scrolling, so markers are checked against the current URI. */
export class TrackMarkers {
  private observer: MutationObserver;
  private timer: number | null = null;
  private unsubscribe: () => void;

  constructor(private store: LibertyDbStore) {
    this.observer = new MutationObserver(() => this.schedule());
    this.observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["href", "data-uri"] });
    this.unsubscribe = store.subscribe(() => this.schedule());
    this.schedule();
  }

  private schedule(): void {
    if (this.timer !== null) return;
    this.timer = window.setTimeout(() => { this.timer = null; this.update(); }, 100);
  }

  update(): void {
    for (const row of document.querySelectorAll<HTMLElement>('[data-testid="tracklist-row"]')) {
      const link = row.querySelector<HTMLAnchorElement>('a[href*="/track/"], a[href^="spotify:track:"]');
      const id = parseSpotifyTrackInput(link?.href ?? row.dataset.uri)?.id;
      const existing = row.querySelector<HTMLElement>(".sl-track-star");
      const replacement = id ? this.store.findReplacementForSpotifyTrack(id) : null;
      if (!replacement) { existing?.remove(); continue; }
      if (existing?.dataset.trackId === id) continue;
      existing?.remove();
      const title = link ?? row.querySelector<HTMLElement>('[data-testid="internal-track-link"]');
      if (!title) continue;
      const star = document.createElement("span");
      star.className = "sl-track-star";
      star.dataset.trackId = id;
      star.textContent = " ★";
      star.title = "Версия без цензуры";
      star.setAttribute("aria-label", "Версия без цензуры");
      title.insertAdjacentElement("afterend", star);
    }
  }

  destroy(): void {
    this.observer.disconnect();
    this.unsubscribe();
    if (this.timer !== null) window.clearTimeout(this.timer);
    document.querySelectorAll(".sl-track-star").forEach(star => star.remove());
  }
}
