import test from "node:test";
import assert from "node:assert/strict";
import { FckCatalog, parseCatalog } from "../liberty-db/fck-catalog";
import type { RemoteDbEntry } from "../liberty-db/remote-db";

const fixture = { sources: [
  { tracks: { 12: { title: "Test", artists: [{ name: "Singer" }] } } },
  { tracksStorages: [{ tracks: { 12: { url: "https://untrusted.example/file", durationMs: 30000 } }, trackIds: [15] }] },
] };

test("metadata merges across sources and never imports community URLs", () => {
  const rows = parseCatalog(fixture);
  assert.equal(rows.size, 2);
  assert.deepEqual(rows.get("12"), { title: "Test", artists: ["Singer"], spotifyId: "", duration: 30000 });
  assert.throws(() => parseCatalog({ sources: [] }));
});

test("fallback to mirror and last good session snapshot", async () => {
  const catalog = new FckCatalog();
  await catalog.refresh(true, async url => url.includes("githubusercontent") ? JSON.stringify(fixture) : "{}");
  assert.equal(catalog.mirror, true);
  assert.equal(catalog.failed, false);
  await catalog.refresh(true, async () => "invalid");
  assert.equal(catalog.failed, true);
  assert.equal(catalog.rows.size, 2);
});

test("conflicting IDs and durations do not override the Spotify index", () => {
  const catalog = new FckCatalog();
  catalog.rows = parseCatalog(fixture);
  const entry = { audioUrl: "https://example.com/tracks/12.mp3", durationMs: 31000, spotifyTrackId: "a".repeat(22) } as RemoteDbEntry;
  assert.equal(catalog.lookup(entry), undefined);
  catalog.rows.get("12")!.spotifyId = entry.spotifyTrackId;
  assert.equal(catalog.lookup(entry)?.title, "Test");
  assert.equal(catalog.lookup({...entry, durationMs: 35000}), undefined);
  catalog.rows.get("12")!.spotifyId = "b".repeat(22);
  assert.equal(catalog.lookup(entry), undefined);
});

test("known numeric key maps to the Spotify ID, never to an audio URL", () => {
  const rows = parseCatalog({sources:[{tracksStorages:[{trackIds:[48591491]}]}]});
  const track = rows.get("48591491")!;
  assert.equal(track.spotifyId, "5p2uCis4ErCQcVJbSXYnw9");
  assert.equal(track.title, "ЧП");
  assert.equal("audioUrl" in track, false);
});

test("incompatible metadata cannot reuse a numeric key", () => {
  const rows = parseCatalog({sources:[{tracks:{48591491:{title:"Different (Live)"}},tracksStorages:[{trackIds:[48591491]}]}]});
  assert.equal(rows.get("48591491")?.spotifyId, "");
});
