import { mapCatalog, type Metadata } from "./spotify-map";
import { DEFAULT_REMOTE_LIBERTY_DB_URL } from "./types";
import { boundedText } from "./security";
import type { RemoteDbEntry } from "./remote-db";

export const endpoints = [
  DEFAULT_REMOTE_LIBERTY_DB_URL,
  "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json",
];
type Dict = Record<string, unknown>;
const dict = (v: unknown): Dict => v && typeof v === "object" && !Array.isArray(v) ? v as Dict : {};
const clean = (v: unknown) => typeof v === "string" ? v.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 180) : "";

// Only descriptive fields are accepted. Community URLs never enter the player.
export function parseCatalog(raw: unknown) {
  const sources = dict(raw).sources;
  if (!Array.isArray(sources)) throw Error("Нет источников");
  const metadata = new Map<string, Dict>();
  const rows = new Map<string, Metadata>();
  for (const source of sources) {
    for (const [id, info] of Object.entries(dict(dict(source).tracks))) {
      if (!metadata.has(id)) metadata.set(id, dict(info));
    }
  }
  for (const source of [...sources].reverse()) {
    const stores = dict(source).tracksStorages;
    if (!Array.isArray(stores)) continue;
    for (const store of stores) {
      const { tracks, trackIds } = dict(store);
      const add = (id: unknown, value: unknown) => {
        if (typeof id !== "number" && typeof id !== "string") return;
        const key = String(id);
        if (!/^\d{1,16}$/.test(key) || rows.has(key)) return;
        const meta = metadata.get(key) ?? {};
        const { spotify_id, durationMs } = dict(value);
        rows.set(key, {
          title: clean(meta.title),
          artists: Array.isArray(meta.artists) ? meta.artists.slice(0, 12).map(a => clean(dict(a).name)).filter(Boolean) : [],
          spotifyId: typeof spotify_id === "string" && /^[A-Za-z0-9]{22}$/.test(spotify_id) ? spotify_id : "",
          duration: typeof durationMs === "number" && Number.isSafeInteger(durationMs) && durationMs > 0 ? durationMs : 0,
        });
        if (rows.size > 50000) throw Error("Слишком много записей");
      };
      for (const [id, value] of Object.entries(dict(tracks))) add(id, value);
      if (Array.isArray(trackIds)) for (const item of trackIds) add(dict(item).id ?? item, item);
    }
  }
  if (!rows.size) throw Error("Пустая база");
  mapCatalog(rows);
  return rows;
}

export class FckCatalog {
  private current = new Map<string, Metadata>();
  private ids = new Set<string>();

  get rows() { return this.current; }
  set rows(rows: Map<string, Metadata>) {
    this.current = rows;
    this.ids.clear();
    for (const row of rows.values()) this.indexMatch(row);
  }

  indexMatch(row: Metadata) {
    if (row.spotifyId) this.ids.add(row.spotifyId);
    for (const edition of row.editions ?? []) this.ids.add(edition.id);
  }

  includes(id: string | null | undefined) {
    return !!id && this.ids.has(id);
  }
  updated = 0;
  mirror = false;
  failed = false;
  private pending?: Promise<void>;

  refresh(force: boolean, read = boundedText): Promise<void> {
    if (this.pending) return this.pending;
    if (!force && this.updated && Date.now() - this.updated < 1800000) return Promise.resolve();
    this.pending = this.load(read).finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async load(read: typeof boundedText) {
    for (const url of endpoints) {
      try {
        this.rows = parseCatalog(JSON.parse(await read(url, 6 * 1024 * 1024)));
        this.updated = Date.now();
        this.mirror = url !== endpoints[0];
        this.failed = false;
        return;
      } catch { /* Try mirror, then keep the last valid snapshot. */ }
    }
    this.failed = true;
  }

  lookup(entry: RemoteDbEntry) {
    const key = entry.audioUrl.match(/\/tracks\/(\d+)(?:\.mp3)?(?:[?#]|$)/)?.[1];
    const row = key && this.rows.get(key);
    if (!row || (row.spotifyId !== entry.spotifyTrackId && !row.editions?.some(t => t.id === entry.spotifyTrackId))) return;
    if (row.duration && entry.durationMs && Math.abs(row.duration - entry.durationMs) > 2000) return;
    return row;
  }
}
