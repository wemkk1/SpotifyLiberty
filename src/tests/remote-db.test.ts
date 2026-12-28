import test from "node:test";
import assert from "node:assert/strict";
import { RemoteLibertyDbClient, validateRemoteLibertyDb } from "../liberty-db/remote-db";
import { LibertyDbStore, type StorageBackend } from "../liberty-db/store";

class MemoryStorage implements StorageBackend {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
}

const VALID_REMOTE_DB = {
  schemaVersion: 1,
  dbName: "SpotifyLibertyDB",
  generatedAt: "2026-12-11T19:00:00.000Z",
  tracks: {
    "5p2uCis4ErCQcVJbSXYnw9": {
      spotifyTrackId: "5p2uCis4ErCQcVJbSXYnw9",
      spotifyUri: "spotify:track:5p2uCis4ErCQcVJbSXYnw9",
      yandexTrackId: "48591491",
      title: "ЧП",
      artists: ["Баста", "GUF"],
      album: "Баста / Гуф",
      version: "Оригинал",
      durationMs: 315173,
      audioUrl: "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/48591491.mp3",
      origin: "ym-liberty-db",
      verification: {
        status: "verified",
        score: 1,
        checkedAt: "2026-12-11T19:00:00.000Z",
        reason: "Проверено (100%)",
      },
    },
    "48591491": {
      // Regression: Yandex ID as key/spotifyTrackId must be skipped by validator
      spotifyTrackId: "48591491",
      title: "Invalid Yandex ID",
      artists: ["Test"],
      audioUrl: "https://example.com/bad.mp3",
      verification: { status: "verified", score: 1, checkedAt: "", reason: "" },
    },
  },
};

test("validateRemoteLibertyDb accepts valid entries and skips Yandex ID / unverified / insecure entries", () => {
  const res = validateRemoteLibertyDb(VALID_REMOTE_DB);
  assert.equal(res.valid, true);
  assert.equal(res.activeCount, 1);
  assert.equal(res.invalidSkipped, 1);
  assert.ok(res.payload?.tracks["5p2uCis4ErCQcVJbSXYnw9"]);
  assert.equal(res.payload?.tracks["48591491"], undefined);
});

test("RemoteLibertyDbClient preserves last valid cache on network error or corrupted JSON and respects cooldown", async () => {
  const storage = new MemoryStorage();
  let mode: "ok" | "corrupt" | "network_fail" = "ok";
  let fetchCalls = 0;

  const client = new RemoteLibertyDbClient(storage, async () => {
    fetchCalls++;
    if (mode === "network_fail") throw new Error("Network down");
    if (mode === "corrupt") return { ok: true, status: 200, json: async () => ({ schemaVersion: 999 }) };
    return { ok: true, status: 200, json: async () => VALID_REMOTE_DB };
  });

  const url = "https://raw.githubusercontent.com/wemkk1/SpotifyLibertyDB/main/list.json";

  // 1. Initial load succeeds
  const r1 = await client.refresh(url, false);
  assert.equal(r1.ok, true);
  assert.equal(r1.updated, true);
  assert.equal(client.getState().activeCount, 1);
  assert.equal(fetchCalls, 1);

  // 2. Startup refresh within cooldown skips network call
  const r2 = await client.refresh(url, false, 60_000);
  assert.equal(r2.ok, true);
  assert.equal(r2.updated, false);
  assert.equal(fetchCalls, 1);

  // 3. Corrupted JSON on manual refresh preserves previous valid cache!
  mode = "corrupt";
  const r3 = await client.refresh(url, true);
  assert.equal(r3.ok, false);
  assert.equal(client.getState().activeCount, 1);
  assert.ok(client.getBySpotifyTrackId("5p2uCis4ErCQcVJbSXYnw9"));

  // 4. Network error on manual refresh preserves previous valid cache!
  mode = "network_fail";
  const r4 = await client.refresh(url, true);
  assert.equal(r4.ok, false);
  assert.equal(client.getState().activeCount, 1);
  assert.ok(client.getBySpotifyTrackId("5p2uCis4ErCQcVJbSXYnw9"));
});

test("LibertyDbStore prioritizes user overrides and explicit disables over remote SpotifyLibertyDB", async () => {
  const storage = new MemoryStorage();
  const remote = new RemoteLibertyDbClient(storage, async () => ({
    ok: true,
    status: 200,
    json: async () => VALID_REMOTE_DB,
  }));
  await remote.refresh("https://raw.githubusercontent.com/wemkk1/SpotifyLibertyDB/main/list.json", true);

  const store = new LibertyDbStore(storage, remote);

  assert.equal(store.findReplacementForSpotifyTrack("5p2uCis4ErCQcVJbSXYnw9"), null);
  const match = {spotifyId: "5p2uCis4ErCQcVJbSXYnw9", title: "ЧП", artists: [], duration: 315173};
  store.catalog.rows = new Map([["999", match]]);
  assert.equal(store.findReplacementForSpotifyTrack(match.spotifyId), null);
  store.catalog.rows = new Map([["48591491", match]]);

  // 1. With no user override, resolves directly from remote SpotifyLibertyDB
  const fromRemote = store.findReplacementForSpotifyTrack("spotify:track:5p2uCis4ErCQcVJbSXYnw9");
  assert.ok(fromRemote);
  assert.equal(fromRemote.id, "remote_5p2uCis4ErCQcVJbSXYnw9");

  // 2. User adds custom local override -> takes priority over remote DB
  const custom = store.addTrack({
    spotifyTrackId: "5p2uCis4ErCQcVJbSXYnw9",
    spotifyMatchStatus: "verified",
    spotifyMatchManuallyConfirmed: true,
    title: "ЧП (Мой FLAC)",
    artist: "Баста, Гуф",
    version: "FLAC",
    coverUrl: null,
    durationMs: 315000,
    sourceType: "https_url",
    audioUrl: "https://my-host.example/chp.flac",
    mediaKey: null,
    fileName: null,
    mimeType: null,
    inLibrary: true,
    replacementEnabled: true,
    origin: "manual",
    originUrl: null,
  });

  const fromUser = store.findReplacementForSpotifyTrack("5p2uCis4ErCQcVJbSXYnw9");
  assert.equal(fromUser?.id, custom.id);
  assert.equal(fromUser?.audioUrl, "https://my-host.example/chp.flac");

  // 3. User explicitly disables replacement for this Spotify ID -> MUST NOT fall back to remote DB!
  store.updateTrack(custom.id, { replacementEnabled: false });
  assert.equal(store.findReplacementForSpotifyTrack("5p2uCis4ErCQcVJbSXYnw9"), null);
});

test("failed source switch cannot reactivate the previous database", async () => {
  const client = new RemoteLibertyDbClient(new MemoryStorage(), async url => {
    if (url.startsWith("https://new.example/")) throw Error("offline");
    return { ok: true, status: 200, json: async () => VALID_REMOTE_DB };
  });
  await client.refresh("https://old.example/list");
  assert.equal(client.getAllEntries().length, 1);
  assert.equal((await client.refresh("https://new.example/list")).ok, false);
  assert.equal(client.getAllEntries().length, 0);
});

test("late response from an old source is ignored", async () => {
  let resume!: () => void;
  const wait = new Promise<void>(resolve => { resume = resolve; });
  const client = new RemoteLibertyDbClient(new MemoryStorage(), async url => {
    if (url.startsWith("https://old.example/")) await wait;
    return { ok: true, status: 200, json: async () => VALID_REMOTE_DB };
  });
  const first = client.refresh("https://old.example/list");
  await Promise.resolve();
  await client.refresh("https://new.example/list");
  resume();
  assert.equal((await first).updated, false);
  assert.equal(client.getState().url, "https://new.example/list");
});
