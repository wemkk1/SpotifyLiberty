import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const raw = readFileSync(process.argv[2] ?? ".catalog-audit/list.json");
const manifest = JSON.parse(readFileSync("liberty-db/catalog.json", "utf8"));
if (createHash("sha256").update(raw).digest("hex") !== manifest.sha256) throw Error("Unexpected index digest");
const rows = {};
for (const [id, t] of Object.entries(JSON.parse(raw).tracks)) {
  const key = new URL(t.audioUrl).pathname.match(/\/tracks\/(\d+)(?:\.mp3)?$/)?.[1];
  if (!key || !Object.hasOwn(manifest.tracks, id) || t.spotifyTrackId !== id || t.verification?.status !== "verified") continue;
  (rows[key] ??= []).push([id, t.title, t.artists, t.durationMs]);
}
writeFileSync("liberty-db/spotify-map.json", JSON.stringify(rows) + "\n");
console.log(Object.keys(rows).length, "source IDs");
