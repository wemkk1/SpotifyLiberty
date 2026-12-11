import test from "node:test";
import assert from "node:assert/strict";
import { buildLibertyDbExport, importLibertyDbJson, importYmLibertyDb } from "../liberty-db/importer";
import { DEFAULT_SETTINGS, LIBERTY_DB_SCHEMA_VERSION } from "../liberty-db/types";

const SAMPLE_YM_RAW = {
  tracks: {
    "48591491": "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/48591491.mp3",
    "48592076": "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/48592076.mp3",
    "48592086": "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/48592086.mp3",
    "63607783": "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/63607783.mp3",
    "63607788": "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/63607788.mp3",
    "83215345": "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/83215345.mp3",
    "97345805": "https://huggingface.co/datasets/naloz/YMliberty/resolve/main/tracks/97345805.mp3",
    "99999999": "http://insecure.example.com/bad.mp3",
  },
};

test("importYmLibertyDb imports entries with unverified status, separate yandexTrackId, never sets spotifyTrackId, and is idempotent", () => {
  const first = importYmLibertyDb(SAMPLE_YM_RAW, [], {
    metadataHints: {
      "48591491": { title: "ЧП", artist: "Баста, GUF", album: "Баста / Гуф", durationMs: 315170 },
    },
  });

  assert.equal(first.summary.added, 7);
  assert.equal(first.summary.invalid, 1);

  const chp = first.tracks.find((t) => t.yandexTrackId === "48591491");
  assert.ok(chp);
  assert.equal(chp.title, "ЧП");
  assert.equal(chp.artist, "Баста, GUF");
  assert.equal(chp.spotifyTrackId, null);
  assert.equal(chp.spotifyMatchStatus, "unverified");
  assert.equal(chp.origin, "ym-liberty-db");
  assert.equal(chp.originUrl, SAMPLE_YM_RAW.tracks["48591491"]);

  const second = importYmLibertyDb(SAMPLE_YM_RAW, first.tracks);
  assert.equal(second.summary.added, 0);
  assert.equal(second.summary.skipped, 7);
  assert.equal(second.tracks.length, 7);
});

test("importLibertyDbJson migrates v1 snapshot losslessly and catches Yandex ID mistakenly placed in spotifyId", () => {
  const legacyV1 = {
    schemaVersion: 1,
    app: "SpotifyLiberty",
    dbName: "LibertyDB",
    exportedAt: "2026-01-01T00:00:00.000Z",
    settings: DEFAULT_SETTINGS,
    tracks: [
      {
        id: "old_valid",
        spotifyId: "4cOdK2wGLETKBW3PvgPWqT",
        yandexTrackId: "48591491",
        title: "ЧП",
        artist: "Баста, GUF",
        version: "Оригинал",
        sourceType: "https_url",
        audioUrl: "https://example.com/chp.mp3",
        inLibrary: false,
        replacementEnabled: true,
        origin: "ym-liberty-db",
        originUrl: "https://example.com/chp.mp3",
      },
      {
        id: "old_mixed_id",
        spotifyId: "63607783", // Regression: Yandex ID mistakenly stored in spotifyId!
        yandexTrackId: null,
        title: "Если чё",
        artist: "4К",
        version: "",
        sourceType: "https_url",
        audioUrl: "https://example.com/63607783.mp3",
        inLibrary: false,
        replacementEnabled: true,
        origin: "ym-liberty-db",
        originUrl: "https://example.com/63607783.mp3",
      },
    ],
  };

  const res = importLibertyDbJson(legacyV1, [], DEFAULT_SETTINGS);
  assert.equal(res.summary.added, 2);
  assert.equal(res.summary.migrated, 2);
  assert.equal(res.summary.invalid, 0);

  const validRec = res.tracks.find((t) => t.id === "old_valid")!;
  assert.equal(validRec.spotifyTrackId, "4cOdK2wGLETKBW3PvgPWqT");
  assert.equal(validRec.yandexTrackId, "48591491");
  assert.equal(validRec.spotifyMatchStatus, "unverified");

  // Mixed-up Yandex ID must be moved to yandexTrackId, cleared from spotifyTrackId, and marked mismatch!
  const mixedRec = res.tracks.find((t) => t.id === "old_mixed_id")!;
  assert.equal(mixedRec.spotifyTrackId, null);
  assert.equal(mixedRec.yandexTrackId, "63607783");
  assert.equal(mixedRec.spotifyMatchStatus, "mismatch");
  assert.equal(mixedRec.replacementEnabled, false);
});

test("buildLibertyDbExport + importLibertyDbJson v2 round-trips cleanly and deduplicates on re-import", () => {
  const ym = importYmLibertyDb(SAMPLE_YM_RAW, []);
  const exported = buildLibertyDbExport(ym.tracks, DEFAULT_SETTINGS);

  assert.equal(exported.schemaVersion, LIBERTY_DB_SCHEMA_VERSION);
  assert.equal(exported.app, "SpotifyLiberty");
  assert.equal(exported.dbName, "LibertyDB");

  const reimport1 = importLibertyDbJson(exported, [], DEFAULT_SETTINGS);
  assert.equal(reimport1.summary.added, 7);
  assert.equal(reimport1.summary.invalid, 0);

  const reimport2 = importLibertyDbJson(exported, reimport1.tracks, reimport1.settings);
  assert.equal(reimport2.summary.added, 0);
  assert.equal(reimport2.summary.skipped, 7);
  assert.equal(reimport2.tracks.length, 7);
});
