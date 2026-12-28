import type { LibertyDbStore } from "../../liberty-db/store";
import { parseSpotifyTrackInput } from "../../liberty-db/parser";

const LABEL = "Доступна замена SpotifyLiberty";

interface RowFiber {
  memoizedProps?: { uri?: unknown; dragMetadata?: { name?: unknown } } | null;
  alternate?: RowFiber | null;
  return?: RowFiber | null;
}

/** Desktop rows carry no link or URI in the DOM, only in the React props of the row component. */
function trackUriFromReact(row: HTMLElement, title: string): string | null {
  const key = Object.keys(row).find((k) => k.startsWith("__reactFiber$"));
  let fiber = key ? (row as unknown as Record<string, RowFiber>)[key] : null;
  for (let depth = 0; fiber && depth < 15; depth++, fiber = fiber.return ?? null) {
    const found = [fiber, fiber.alternate].filter((f) => /^spotify:track:/.test(String(f?.memoizedProps?.uri)));
    if (!found.length) continue;
    // React keeps the previous render as the alternate; the visible title tells which one is current.
    const current = found.find((f) => f?.memoizedProps?.dragMetadata?.name === title) ?? found[0];
    return String(current?.memoizedProps?.uri);
  }
  return null;
}

/** Spotify recycles rows while scrolling, so markers are checked against the current URI. */
export class TrackMarkers {
  private observer: MutationObserver;
  private timer: number | null = null;
  private unsubscribe: () => void;

  constructor(private store: LibertyDbStore) {
    this.observer = new MutationObserver(() => this.schedule());
    this.observer.observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["href", "data-uri"] });
    this.unsubscribe = store.subscribe(() => this.schedule());
    this.schedule();
  }

  private schedule(): void {
    if (this.timer !== null) return;
    this.timer = window.setTimeout(() => { this.timer = null; this.update(); }, 100);
  }

  update(): void {
    // Spicetify strips some data-testid attributes, so rows are matched by class as well.
    for (const row of document.querySelectorAll<HTMLElement>('[data-testid="tracklist-row"], .main-trackList-trackListRow')) {
      const title = row.querySelector<HTMLElement>(".main-trackList-rowMainContentTitle, [data-testid=\"internal-track-link\"]")
        ?? row.querySelector<HTMLElement>('a[href*="/track/"]');
      const link = row.querySelector<HTMLAnchorElement>('a[href*="/track/"], a[href^="spotify:track:"]');
      // Spotify Desktop serves its pages from xpui.app.spotify.com, so the host is ignored.
      const id = link?.getAttribute("href")?.match(/track[/:]([A-Za-z0-9]{22})/)?.[1]
        ?? parseSpotifyTrackInput(row.dataset.uri ?? trackUriFromReact(row, title?.firstChild?.textContent ?? ""))?.id;
      const existing = row.querySelector<HTMLElement>(".sl-track-pencil");
      const replacement = id ? this.store.findReplacementForSpotifyTrack(id) : null;
      if (!replacement) { existing?.remove(); continue; }
      if (existing?.dataset.trackId === id) continue;
      existing?.remove();
      if (!title) continue;
      const pencil = document.createElement("span");
      pencil.className = "sl-track-pencil";
      pencil.dataset.trackId = id;
      pencil.textContent = "★";
      pencil.title = LABEL;
      pencil.setAttribute("role", "img");
      pencil.setAttribute("aria-label", LABEL);
      title.append(pencil);
    }
  }

  destroy(): void {
    this.observer.disconnect();
    this.unsubscribe();
    if (this.timer !== null) window.clearTimeout(this.timer);
    document.querySelectorAll(".sl-track-pencil").forEach(pencil => pencil.remove());
  }
}
