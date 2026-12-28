import test from "node:test";
import assert from "node:assert/strict";
import { LibertyDbStore } from "../liberty-db/store";
import manifest from "../../liberty-db/catalog.json";
import { getCatalogTrack } from "../liberty-db/catalog";
import { importLibertyDbJson } from "../liberty-db/importer";
import { validateHttpsAudioUrl, validateCoverUrl } from "../liberty-db/parser";
import { DEFAULT_REMOTE_LIBERTY_DB_URL, RemoteLibertyDbClient } from "../liberty-db/remote-db";
import { boundedText, safeAppearance } from "../liberty-db/security";
import { DEFAULT_SETTINGS } from "../liberty-db/types";

test("every indexed Spotify ID resolves to approved artwork and a valid reference or explicit gap", () => {
  for (const id of Object.keys(manifest.tracks)) {
    assert.match(id, /^[A-Za-z0-9]{22}$/);
    const row = getCatalogTrack(id)!;
    assert.ok(row.cover && validateCoverUrl(row.cover).valid);
    assert.match(row.cover, /^https:\/\/(avatars\.yandex\.net|raw\.githubusercontent\.com|i\.scdn\.co|image-cdn-[a-z0-9-]+\.spotifycdn\.com)\//);
    if (row.hash !== null) assert.match(row.hash, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
    if (row.alternate) assert.ok(row.hash && validateHttpsAudioUrl(row.alternate).valid);
  }
  assert.equal(getCatalogTrack("constructor"), undefined);
});

test("reject private hosts, literals, credentials and arbitrary ports for media", () => {
  for (const host of ["127.1", "localhost.", "[::1]", "device.lan", "x.local", "a@a.org", "example.org:9000"]) {
    assert.equal(validateHttpsAudioUrl("https://" + host).valid, false);
    assert.equal(validateCoverUrl("https://" + host).valid, false);
  }
  assert.equal(validateCoverUrl("data:image/svg+xml;base64,AAAA").valid, false);
});

test("JSON cannot select a new remote database, inject CSS or authorize playback", () => {
  const appearance = DEFAULT_SETTINGS.appearance;
  const result = importLibertyDbJson({
    schemaVersion: 3,
    settings: { remoteLibertyDbUrl: "https://other.example/", autoRefreshRemoteDb: false },
    tracks: [{
      title: "Test", artist: "Sample", spotifyTrackId: "5p2uCis4ErCQcVJbSXYnw9",
      sourceType: "https_url", audioUrl: "https://example.org/song",
      spotifyMatchStatus: "verified", spotifyMatchManuallyConfirmed: true, replacementEnabled: true,
    }],
  }, [], DEFAULT_SETTINGS);
  assert.equal(result.settings.remoteLibertyDbUrl, DEFAULT_SETTINGS.remoteLibertyDbUrl);
  assert.equal(result.settings.autoRefreshRemoteDb, DEFAULT_SETTINGS.autoRefreshRemoteDb);
  assert.equal(result.tracks[0].replacementEnabled, false);
  assert.equal(result.tracks[0].spotifyMatchStatus, "unverified");
  assert.equal(result.tracks[0].spotifyMatchManuallyConfirmed, false);
  const clean = safeAppearance({ palette: { ...appearance.palette, bg: "url(https://other.example)" }, fontSizePx: 900 });
  assert.equal(clean.palette.bg, appearance.palette.bg);
  assert.equal(clean.fontSizePx, 18);
});

test("bounded remote reads reject oversized data and a changed official manifest", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response("wrong digest"));
  await assert.rejects(boundedText("https://example.org/", 4), /размер/);
  const db = new RemoteLibertyDbClient();
  const result = await db.refresh(DEFAULT_REMOTE_LIBERTY_DB_URL, true);
  assert.equal(result.ok, false);
  assert.match(result.message, /Хеш базы/);
  assert.equal(db.getState().activeCount, 0);
});

test("failed persistence rolls back changes to settings and imported tracks", () => {
  const store = new LibertyDbStore({
    getItem: () => null,
    setItem: () => { throw new Error("quota"); },
  });
  const before = store.exportSnapshot();
  assert.throws(() => store.updateSettings({ globalReplacementsEnabled: !before.settings.globalReplacementsEnabled }), /quota/);
  assert.deepEqual(store.exportSnapshot().settings, before.settings);
  assert.throws(() => store.importSnapshot({
    schemaVersion: 3,
    tracks: [{ title: "Test", sourceType: "https_url", audioUrl: "https://example.org/song" }],
  }), /quota/);
  assert.deepEqual(store.getTracks(), []);
});

test("default and migrated settings refresh F_ckCensor without requesting the legacy index", async t => {
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    calls.push(url);
    return new Response(JSON.stringify({ sources: [{ tracksStorages: [{ trackIds: [1] }] }] }));
  });
  for (const previous of [null, DEFAULT_REMOTE_LIBERTY_DB_URL]) {
    const store = new LibertyDbStore({
      getItem: key => previous && key === "spotify-liberty:liberty-db:v3"
        ? JSON.stringify({ schemaVersion: 3, tracks: [], settings: { remoteLibertyDbUrl: previous } }) : null,
      setItem: () => {},
    });
    assert.equal(store.getSettings().remoteLibertyDbUrl, DEFAULT_SETTINGS.remoteLibertyDbUrl);
    assert.equal((await store.refreshRemoteDb(true)).ok, true);
    assert.equal(store.catalog.rows.size, 1);
  }
  assert.deepEqual(calls, Array(2).fill("https://s3.spb.sprinthost.ru/s3-1030490/list_v2.json"));
});
