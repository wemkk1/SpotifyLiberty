import censoredHashes from "../../liberty-db/censored-hashes.json";
import manifest from "../../liberty-db/catalog.json";
import spotifyCovers from "../../liberty-db/spotify-covers.json";

export const catalogDigest = manifest.sha256;
interface CatalogTrack {
  hash: string | null;
  cover: string | null;
  catalogs: string[];
  alternate?: string;
}
const entries: Record<string, CatalogTrack> = manifest.tracks;
const covers: Record<string, string> = spotifyCovers;

export function getCatalogTrack(id: string | null): CatalogTrack | undefined {
  if (!id || !Object.hasOwn(entries, id)) return undefined;
  const entry = entries[id];
  return entry.cover ? entry : { ...entry, cover: covers[id] ?? null };
}

const censored = new Set<string>(censoredHashes);

// The label applies to the indexed file, never to Spotify's stream or a local override.
export function isCensoredReplacement(id: string | null): boolean {
  const hash = getCatalogTrack(id)?.hash;
  return !!hash && censored.has(hash);
}
