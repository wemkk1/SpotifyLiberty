import index from "../../liberty-db/spotify-map.json";
import { normalizeArtistCanonical, parseSpotifyTrackInput } from "./parser";
import type { SpotifyCatalogClient } from "./spotify-verifier";
import type { SpotifyTrackMeta } from "./types";

export type Metadata = { title: string; artists: string[]; spotifyId: string; duration: number; editions?: Candidate[] };
type Candidate = Pick<SpotifyTrackMeta, "id" | "title" | "artists" | "durationMs">;
const titleKey = (s: string) => s.normalize("NFKC").toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ").trim();
const artistsKey = (names: string[]) => names.map(normalizeArtistCanonical).sort().join("|");
const cacheKey = "spotify-liberty:spotify-matches:v1";

export function exactCandidates(row: Metadata, candidates: Candidate[]) {
  const unique = new Map<string, Candidate>();
  for (const t of candidates) {
    if (!t.id || parseSpotifyTrackInput(t.id)?.id !== t.id) continue;
    if (row.spotifyId && row.spotifyId !== t.id) continue;
    if (row.duration && (!t.durationMs || Math.abs(row.duration - t.durationMs) > 2000)) continue;
    if (row.title && titleKey(row.title) !== titleKey(t.title)) continue;
    if (row.artists.length && artistsKey(row.artists) !== artistsKey(t.artists)) continue;
    unique.set(t.id, t);
  }
  return [...unique.values()];
}

const fingerprint = (row: Metadata) => JSON.stringify([row.title, row.artists, row.duration]);

export function mapCatalog(rows: Map<string, Metadata>) {
  const saved = new Map<string, string>();
  try {
    const data = typeof window === "undefined" ? [] : JSON.parse(localStorage.getItem(cacheKey) || "[]");
    for (const [key, id] of data) {
      if (typeof id === "string" && parseSpotifyTrackInput(id)?.id === id) saved.set(key, id);
    }
  } catch { /* Optional local search history. */ }
  for (const [key, row] of rows) {
    const entries = (index as Record<string, unknown>)[key] as [string, string, string[], number][] | undefined;
    if (entries) {
      const matches = exactCandidates(row, entries.map(([id, title, artists, durationMs]) => ({ id, title, artists, durationMs })));
      if (matches.length) {
        const first = matches[0];
        if (!row.title && matches.every(t => t.title === first.title)) row.title = first.title;
        if (!row.artists.length && matches.every(t => artistsKey(t.artists) === artistsKey(first.artists))) row.artists = first.artists;
        if (matches.length === 1) {
          row.spotifyId = first.id;
          row.duration ||= first.durationMs ?? 0;
        } else {
          row.editions = matches;
        }
      }
    }
    if (!row.spotifyId && !row.editions) row.spotifyId = saved.get(fingerprint(row)) ?? "";
  }
}

export async function searchSpotifyId(row: Metadata, client: Pick<SpotifyCatalogClient, "searchTracks">) {
  if (row.editions || row.spotifyId || !row.title || !row.artists.length || !row.duration) return row.spotifyId;
  const found = await client.searchTracks(row.title + " " + row.artists.join(" "), 10);
  const matches = exactCandidates(row, found);
  if (matches.length !== 1) return "";
  row.spotifyId = matches[0].id;
  try {
    const saved = new Map<string, string>(JSON.parse(localStorage.getItem(cacheKey) || "[]"));
    saved.set(fingerprint(row), row.spotifyId);
    localStorage.setItem(cacheKey, JSON.stringify([...saved].slice(-5000)));
  } catch { /* The match is still available in this session. */ }
  return row.spotifyId;
}
